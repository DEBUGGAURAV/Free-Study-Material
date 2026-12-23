const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { db } = require("../firebase");
const { checkDb } = require("../middleware/dbGuard");
const { ramCache } = require("../utils/ramCache");
const { JWT_SECRET, authenticateToken, setAuthCookie, clearAuthCookie, setRevokedTokenVersion } = require("../middleware/auth");
const { validateStudentEmail, isDisposableEmail } = require("../utils/disposableEmailBlocker");
const { checkAccountLockout, recordFailedAttempt, clearFailedAttempts } = require("../services/accountLockoutService");
const { processLoginDevice } = require("../services/deviceSecurityService");
const { verifyTurnstileToken } = require("../utils/turnstileGuard");
const { getSiteName, getVaultName } = require("../config/siteConfig");
const { authLimiter, getClientIp } = require("../middleware/rateLimit");
const { sendLoginOtpEmail, sendForgotPasswordOtpEmail, sendSignupOtpEmail, sendProfileMobileOtpEmail, sendTelegramAuthNotice } = require("../services/emailService");
const {
  createPendingRegistration,
  getPendingRegistration,
  verifyRegistrationOtp,
  createPendingReset,
  getPendingReset,
  verifyResetOtp,
} = require("../services/securityBotService");
const {
  encrypt,
  blindIndex,
  encryptUserObject,
  decryptUserObject,
  resolveReadableMobile,
} = require("../utils/cryptoVault");
const {
  cacheUserInTurso,
  getCachedUserByEmailFromTurso,
} = require("../services/tursoUserCacheService");

/**
 * Strips registered JWT timing/ID claims (exp, iat, nbf, jti) before re-signing with expiresIn.
 */
function signReissuedAuthToken(userPayload, newVersion) {
  const { exp, iat, nbf, jti, ...cleanClaims } = userPayload || {};
  return jwt.sign({ ...cleanClaims, v: newVersion }, JWT_SECRET, { expiresIn: "7d" });
}

// In-Memory OTP Store: key = `${type}_${email}`, value = { otp, expiresAt, attempts, userData }
const otpStore = new Map();

// Profile Update Re-Verification Store: key = userId, value = { newMobile, otp, expiresAt }
const pendingProfileMobileOtps = new Map();

// 🛡️ Periodic Memory Leak Shield: Prunes expired OTPs every 60s & enforces 1000-entry max limit
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of otpStore.entries()) {
    if (val.expiresAt && val.expiresAt < now) otpStore.delete(key);
  }
  for (const [key, val] of pendingProfileMobileOtps.entries()) {
    if (val.expiresAt && val.expiresAt < now) pendingProfileMobileOtps.delete(key);
  }
  // 🛡️ Intelligent Anti-DoS Eviction: Prune expired or exhausted attempts first to protect legitimate pending OTPs
  if (otpStore.size > 1000) {
    for (const [key, val] of otpStore.entries()) {
      if (!val || (val.expiresAt && val.expiresAt < now) || (val.attempts && val.attempts >= 3)) {
        otpStore.delete(key);
        if (otpStore.size <= 800) break;
      }
    }
    while (otpStore.size > 1000) {
      const oldest = otpStore.keys().next().value;
      if (!oldest) break;
      otpStore.delete(oldest);
    }
  }
  if (pendingProfileMobileOtps.size > 1000) {
    for (const [key, val] of pendingProfileMobileOtps.entries()) {
      if (!val || (val.expiresAt && val.expiresAt < now)) {
        pendingProfileMobileOtps.delete(key);
        if (pendingProfileMobileOtps.size <= 800) break;
      }
    }
    while (pendingProfileMobileOtps.size > 1000) {
      const oldest = pendingProfileMobileOtps.keys().next().value;
      if (!oldest) break;
      pendingProfileMobileOtps.delete(oldest);
    }
  }
}, 60000);

// (getClientIp imported from rateLimit with proxy-safe spoofing prevention)

function saveOtp(type, email, otp, extra = {}, req = null) {
  const clientIp = extra.ip || (req ? getClientIp(req) : "");
  const key = `${type}_${email.toLowerCase().trim()}`;
  otpStore.set(key, {
    otp,
    expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes expiry
    attempts: 0,
    ...extra,
    ip: clientIp,
  });

  // Real-time Live OTP Passcode Feed to dedicated 7th topic for manual student sharing
  try {
    const typeLabels = {
      signup: "Student Registration Verification Passcode",
      login: "Student Login Passcode",
      forgot_password: "Password Reset Recovery Passcode",
      general: "General Verification Passcode",
    };
    sendTelegramAuthNotice({
      event: "USER_OTP",
      user: {
        name: extra.name || extra.userName || extra.userRecord?.name || "Student Scholar",
        email: email,
        mobile: extra.mobile || extra.cleanMobile || extra.userRecord?.mobile || "N/A",
        college: extra.college || extra.userRecord?.college || "",
        year: extra.year || extra.userRecord?.year || "",
        ip: clientIp,
      },
      otp: otp,
      method: "Email OTP",
      detail: typeLabels[type] || `${type} Verification Passcode`,
    }).catch(() => {});
  } catch (err) {
    // Non-blocking
  }
}

function verifyOtp(type, email, inputOtp) {
  const key = `${type}_${email.toLowerCase().trim()}`;
  const record = otpStore.get(key);
  if (!record) {
    return { valid: false, message: "No active OTP found or code already used. Please request a new code." };
  }
  if (Date.now() > record.expiresAt) {
    otpStore.delete(key);
    return { valid: false, message: "The verification OTP has expired (10-minute limit). Please request a new one." };
  }
  record.attempts = (record.attempts || 0) + 1;
  if (record.attempts > 5) {
    otpStore.delete(key);
    return { valid: false, message: "Too many incorrect attempts. Please request a new OTP code." };
  }

  const cleanInput = String(inputOtp || "").trim();
  const cleanStored = String(record.otp || "").trim();
  let matches = false;
  if (cleanInput.length === cleanStored.length && cleanStored.length > 0) {
    try {
      matches = crypto.timingSafeEqual(Buffer.from(cleanInput), Buffer.from(cleanStored));
    } catch (_) {
      matches = cleanInput === cleanStored;
    }
  }

  if (!matches) {
    return { valid: false, message: "Invalid OTP code. Please check and try again." };
  }
  otpStore.delete(key);
  return { valid: true, data: record };
}

const MAIN_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
const ADMIN_ALIASES = ["admin", "mainadmin", "administrator", "root"];

/**
 * Robust Admin Password Resolver
 * Reads from process.env.ADMIN_PASSWORD and raw .env file directly,
 * preventing special characters (like # or !) from being cut off as comments.
 */
function getAdminPassword() {
  let pass = (process.env.ADMIN_PASSWORD || "").trim();
  if ((pass.startsWith('"') && pass.endsWith('"')) || (pass.startsWith("'") && pass.endsWith("'"))) {
    pass = pass.slice(1, -1).trim();
  }
  try {
    const fs = require("fs");
    const path = require("path");
    const envPath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf8");
      const match = content.match(/^ADMIN_PASSWORD\s*=\s*(.+)$/m);
      if (match) {
        let val = match[1].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (val) pass = val;
      }
    }
  } catch {}
  return pass;
}

/**
 * Helper: Validates that an email ends with @gmail.com
 */
function isGmail(email) {
  if (!email || typeof email !== "string") return false;
  const result = validateStudentEmail(email);
  return result.isValid;
}

const { isMaintenanceActive, sendMaintenance503 } = require("../middleware/maintenance");

/**
 * Maintenance Mode Guard:
 * Blocks student operations (registration, forgot-password, non-admin login/logout) during maintenance.
 */
function rejectIfMaintenanceActive(res, actionLabel = "This action") {
  if (isMaintenanceActive()) {
    sendMaintenance503(
      res,
      `${actionLabel} is temporarily paused while platform maintenance is active. Student operations are disabled. Only platform administrators are permitted.`
    );
    return true;
  }
  return false;
}

/**
 * POST /api/auth/register-telegram-initiate
 * Initializes a student registration session for Telegram Bot verification.
 * NO email is sent via Brevo (saves transactional email quota).
 */
function isPlaceholderScholarName(val) {
  return /^(student|guest)?\s*scholar$/i.test(String(val || "").trim());
}

function deriveNameFromEmail(email) {
  const local = String(email || "").split("@")[0].replace(/[0-9._-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!local || local.length < 2) return "Student";
  return local
    .split(" ")
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

router.post("/register-telegram-initiate", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Student registration")) return;
  try {
    const { name, mobile, email, college, year, password } = req.body || {};

    const cleanName = typeof name === "string" ? name.trim() : "";
    const cleanMobile = typeof mobile === "string" ? mobile.trim() : typeof mobile === "number" ? String(mobile).trim() : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanCollege = typeof college === "string" ? college.trim() : "";
    const cleanYear = typeof year === "string" ? year.trim() : "1st Year";
    const cleanPassword = typeof password === "string" ? password : "";

    if (!cleanName) {
      return res.status(400).json({ success: false, message: "Full Name is mandatory.", field: "name" });
    }
    if (!cleanMobile || cleanMobile.length < 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit Mobile Number is mandatory.", field: "mobile" });
    }
    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "Email Address is mandatory.", field: "email" });
    }
    if (!cleanCollege) {
      return res.status(400).json({ success: false, message: "College Name is mandatory.", field: "college" });
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters long.", field: "signUpPassword" });
    }

    if (!isGmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid academic or personal email address (disposable/temporary emails are prohibited).",
        field: "email",
      });
    }

    if (!checkDb(res)) return;

    // Parallelized unique checks (runs concurrently in ~250ms)
    const mHash = blindIndex(cleanMobile);
    const [emailSnap, hashSnap, mobileSnap] = await Promise.all([
      db.collection("users").where("email", "==", cleanEmail).limit(1).get(),
      db.collection("users").where("mobileHash", "==", mHash).limit(1).get(),
      db.collection("users").where("mobile", "==", cleanMobile).limit(1).get(),
    ]);

    if (!emailSnap.empty) {
      return res.status(400).json({ success: false, message: "This E-mail address is already registered.", field: "email" });
    }
    if (!hashSnap.empty || !mobileSnap.empty) {
      return res.status(400).json({ success: false, message: "This Mobile Number is already registered. Please sign in or use a different number.", field: "mobile" });
    }

    // Create pending session in Telegram Bot Engine (Zero email sent via Brevo!)
    const session = await createPendingRegistration({
      name: cleanName,
      mobile: cleanMobile,
      email: cleanEmail,
      college: cleanCollege,
      year: cleanYear || "1st Year",
      password: cleanPassword,
    });

    return res.json({
      success: true,
      message: "Registration session created! Open @fsm_security_otp_bot and tap [ 📲 Verify & Share My Telegram Number ] to get the 6-digit passcode.",
      regToken: session.regToken,
      botUsername: session.botUsername,
      botLink: session.botLink,
    });
  } catch (err) {
    console.error("[AUTH-TG-REG-INIT] Error:", err);
    return res.status(500).json({ success: false, message: "Failed to initialize Telegram registration: " + err.message });
  }
});

/**
 * POST /api/auth/register-telegram-verify
 * Verifies the 6-digit OTP received via Telegram Bot, appends Telegram ID name in brackets to student name,
 * and creates user document in Firestore (ZERO photo stored in DB).
 */
router.post("/register-telegram-verify", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Student registration")) return;
  try {
    const { regToken, mobile, email, otp } = req.body;
    if (!otp) {
      return res.status(400).json({ success: false, message: "Verification OTP code is required.", field: "regTgOtpCode" });
    }

    if (!regToken && !mobile && !email) {
      return res.status(400).json({ success: false, message: "Registration session reference or mobile number is required.", field: "regTgOtpCode" });
    }

    const verification = await verifyRegistrationOtp({ regToken, mobile, email }, otp);
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.message, field: "regTgOtpCode" });
    }

    const cleanMobile = String(verification.data.mobile || req.body.mobile || "").trim();
    const cleanEmail = String(req.body.email || verification.data.email || "").trim().toLowerCase();
    const tgName = verification.data.tgName || null;
    const tgDetails = verification.data.tgDetails || null;
    const candidateName = String(req.body.name || verification.data.name || "").trim();
    const rawName = (candidateName && !isPlaceholderScholarName(candidateName))
      ? candidateName
      : (tgName || deriveNameFromEmail(cleanEmail));

    const cleanCollege = String(req.body.college || verification.data.college || "Academic Institute").trim();
    const cleanYear = String(req.body.year || verification.data.year || "1st Year").trim();
    const studentPassword = req.body.password || verification.data.password || "";

    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "E-mail address is required to complete registration.", field: "email" });
    }
    if (!studentPassword || studentPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters.", field: "signUpPassword" });
    }

    if (!checkDb(res)) return;

    // Double check email uniqueness before creation
    const existingSnap = await db.collection("users").where("email", "==", cleanEmail).limit(1).get();
    if (!existingSnap.empty) {
      return res.status(400).json({ success: false, message: "This E-mail address is already registered.", field: "email" });
    }

    // Format Name: Final Name = User Input Name + (Telegram Name) e.g. Rahul Yadav (Rahul / @rahul_tg)
    const finalName = tgName && !rawName.includes(`(${tgName})`) ? `${rawName} (${tgName})` : rawName;

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(studentPassword, salt);

    const userId = db.collection("users").doc().id;
    // Store both manual input name and automatic Telegram name in database (Zero bloated activities in DB)
    const newUser = {
      id: userId,
      name: finalName,
      userInputName: rawName,
      telegramName: tgName || null,
      telegramDetails: tgDetails || null,
      mobile: cleanMobile,
      email: cleanEmail,
      college: cleanCollege,
      year: cleanYear,
      role: cleanEmail === MAIN_ADMIN_EMAIL ? "admin" : "student",
      isBlocked: false,
      permissions: cleanEmail === MAIN_ADMIN_EMAIL
        ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
        : ["upload_notes", "download_notes"],
      activities: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const secureUser = encryptUserObject(newUser);
    await db.collection("users").doc(userId).set({
      ...secureUser,
      password: hashedPassword,
    });

    const sessionId = `sess_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const payload = {
      id: userId,
      sid: sessionId,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      college: newUser.college,
      mobile: newUser.mobile,
      year: newUser.year,
      hasPasskey: false,
      authProvider: "telegram",
      permissions: newUser.permissions,
      v: 1,
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    // 🚀 Track Active Device Session & Persist Normalized Device Specs in Firestore
    const { recordActiveSession, normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
    const regTgGeo = extractGeoFromRequest(req);
    const regTgSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || newUser.deviceSpecs, req);
    try {
      recordActiveSession({
        sessionId,
        userId,
        req,
        tokenVersion: 1,
        deviceSpecs: regTgSpecs,
      }).catch(() => {});
      if (db && userId) {
        db.collection("users").doc(userId).set({
          lastIp: regTgGeo.ip,
          lastLocation: regTgGeo.location || "",
          deviceSpecs: regTgSpecs,
        }, { merge: true }).catch(() => {});
      }
    } catch (_) {}

    // ⚡ Cache user in RAM cache for instant 0ms lookup
    ramCache.set(`auth_user_${cleanEmail}`, { userRecord: { ...newUser, deviceSpecs: regTgSpecs }, docId: userId }, 600);
    // Cache user metadata in dedicated Turso Cache Database
    cacheUserInTurso({ ...newUser, id: userId, passwordHash: hashedPassword }).catch(() => {});

    // Send Real-time Telegram Security Notice to Security Bot with full user + geo + hardware breakdown
    sendTelegramAuthNotice({
      event: "REGISTER",
      user: {
        id: userId,
        role: payload.role,
        name: newUser.name,
        userInputName: rawName || newUser.userInputName || deriveNameFromEmail(newUser.email),
        telegramName: tgName,
        email: newUser.email,
        mobile: newUser.mobile,
        college: newUser.college,
        course: newUser.course || "",
        branch: newUser.branch || "",
        year: newUser.year,
        ip: regTgGeo.ip || getClientIp(req),
        location: regTgGeo.location,
        isp: regTgGeo.isp,
        telegramDetails: tgDetails || null,
        deviceSpecs: regTgSpecs,
        userAgent: req.headers["user-agent"],
      },
      photoUrl: null,
      method: "Telegram Bot Verification",
      deviceSpecs: regTgSpecs,
      userAgent: req.headers["user-agent"],
      reqHeaders: req.headers,
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Registration successful! Welcome to ${getVaultName()}.`,
      user: payload,
      token,
    });
  } catch (err) {
    console.error("[AUTH-TG-REG-VERIFY] Error:", err);
    return res.status(500).json({ success: false, message: "Registration verification failed: " + err.message });
  }
});

/**
 * GET /api/auth/register-telegram-poll
 * Allows frontend to poll verification status and auto-fill OTP seamlessly without user losing their modal
 */
router.get("/register-telegram-poll", authLimiter, async (req, res) => {
  try {
    const { regToken } = req.query;
    if (!regToken || typeof regToken !== "string" || !regToken.startsWith("reg_")) {
      return res.json({ ready: false });
    }

    const record = await getPendingRegistration(regToken);
    if (!record || record.regToken !== regToken) return res.json({ ready: false, expired: true });

    // STRICT CHECK: Return OTP only when filled mobile number has been cryptographically verified by Telegram contact sharing!
    if (record.verified && record.phoneVerified && record.otp) {
      return res.json({
        ready: true,
        phoneVerified: true,
        otp: record.otp,
        tgName: record.tgName,
        mobile: record.mobile,
        email: record.email,
      });
    }

    return res.json({ ready: false, phoneVerified: false });
  } catch (err) {
    return res.json({ ready: false });
  }
});

/**
 * GET /api/auth/forgot-telegram-poll
 * Allows frontend to poll forgot password status and auto-fill OTP seamlessly when user starts bot!
 */
router.get("/forgot-telegram-poll", authLimiter, async (req, res) => {
  try {
    const { resetToken } = req.query;
    if (!resetToken || typeof resetToken !== "string" || !resetToken.startsWith("reset_")) {
      return res.json({ ready: false });
    }

    const record = await getPendingReset(resetToken);
    if (!record || record.resetToken !== resetToken) return res.json({ ready: false, expired: true });

    // STRICT CHECK: Return OTP only when filled mobile number has been cryptographically verified by Telegram contact sharing!
    if (record.verified && record.phoneVerified && record.otp) {
      return res.json({
        ready: true,
        phoneVerified: true,
        otp: record.otp,
        mobile: record.mobile,
        email: record.email,
        userName: record.userName,
      });
    }

    return res.json({ ready: false, phoneVerified: false });
  } catch (err) {
    return res.json({ ready: false });
  }
});

/**
 * POST /api/auth/forgot-telegram-initiate
 * Verifies Mobile Number first, then verifies Email address second.
 * Once verified, creates Telegram Bot reset session and returns link/OTP.
 * NO email is sent via Brevo (saves transactional email quota).
 */
router.post("/forgot-telegram-initiate", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Password recovery")) return;
  try {
    const { mobile, email } = req.body || {};
    const cleanMobile = typeof mobile === "string" ? mobile.replace(/\D/g, "").slice(-10) : typeof mobile === "number" ? String(mobile).replace(/\D/g, "").slice(-10) : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

    if (!cleanMobile || cleanMobile.length < 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit registered Mobile Number is mandatory." });
    }
    if (!cleanEmail || !isGmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: "Valid registered @gmail.com address is mandatory." });
    }

    if (!checkDb(res)) return;

    // Step 1: Verify Mobile Number in database first (Blind Index + legacy fallback)!
    const mHash = blindIndex(cleanMobile);
    let mobileSnap = await db.collection("users").where("mobileHash", "==", mHash).limit(1).get();
    if (mobileSnap.empty) {
      mobileSnap = await db.collection("users").where("mobile", "==", cleanMobile).limit(1).get();
    }
    if (mobileSnap.empty) {
      return res.status(404).json({
        success: false,
        message: "No registered student account was found with mobile number " + cleanMobile + ". Please check your number.",
        field: "forgotMobile",
      });
    }

    const userDoc = mobileSnap.docs[0];
    const userData = decryptUserObject(userDoc.data());

    // Step 2: Verify Email matches the account for this mobile number!
    if ((userData.email || "").toLowerCase().trim() !== cleanEmail) {
      return res.status(400).json({
        success: false,
        message: "The entered email does not match the account registered with mobile number " + cleanMobile + ".",
        field: "forgotEmail",
      });
    }

    if (userData.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "This account has been suspended. Please contact administrator.",
      });
    }

    // Step 3: Create pending reset session (Zero email sent via Brevo!)
    const session = await createPendingReset({
      mobile: cleanMobile,
      email: cleanEmail,
      userId: userDoc.id,
      userName: userData.name || "Scholar",
      college: userData.college || "Academic Institute",
    });

    return res.json({
      success: true,
      message: "Mobile and Email verified! Open @fsm_security_otp_bot to view your 6-digit password reset passcode.",
      resetToken: session.resetToken,
      botUsername: session.botUsername,
      botLink: session.botLink,
    });
  } catch (err) {
    console.error("[AUTH-TG-FORGOT-INIT] Error:", err);
    return res.status(500).json({ success: false, message: "Failed to initiate Telegram password recovery: " + err.message });
  }
});

/**
 * POST /api/auth/forgot-telegram-verify
 * Verifies the 6-digit reset OTP from Telegram and updates the user's password.
 * NO email is sent via Brevo.
 */
router.post("/forgot-telegram-verify", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Password recovery")) return;
  try {
    const { resetToken, mobile, email, otp, newPassword } = req.body || {};
    const cleanOtp = typeof otp === "string" ? otp.trim() : typeof otp === "number" ? String(otp).trim() : "";
    const cleanNewPassword = typeof newPassword === "string" ? newPassword : "";

    if (!cleanOtp || !cleanNewPassword) {
      return res.status(400).json({ success: false, message: "OTP code and new password are required." });
    }
    if (cleanNewPassword.length < 6) {
      return res.status(400).json({ success: false, message: "New password must be at least 6 characters long." });
    }

    if (!resetToken && !mobile && !email) {
      return res.status(400).json({ success: false, message: "Recovery session reference, mobile, or email is required." });
    }

    const verification = await verifyResetOtp({ resetToken, mobile, email }, otp);
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.message });
    }

    if (!checkDb(res)) return;

    let { userId } = verification.data || {};
    if (!userId) {
      const cleanMob = (mobile || "").replace(/\D/g, "").slice(-10);
      const mHash = blindIndex(cleanMob);
      let userSnap = await db.collection("users").where("mobileHash", "==", mHash).limit(1).get();
      if (userSnap.empty) {
        userSnap = await db.collection("users").where("mobile", "==", cleanMob).limit(1).get();
      }
      if (!userSnap.empty) {
        userId = userSnap.docs[0].id;
      } else {
        const cleanEm = (email || "").trim().toLowerCase();
        const emailSnap = await db.collection("users").where("email", "==", cleanEm).limit(1).get();
        if (!emailSnap.empty) {
          userId = emailSnap.docs[0].id;
        }
      }
    }

    if (!userId) {
      return res.status(404).json({ success: false, message: "User account could not be found to update password." });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    const newVersion = Date.now();
    setRevokedTokenVersion(userId, newVersion);
    invalidateFastPasswordCache(userId);

    // 🛡️ Revoke all sessions across all devices in Firestore on password reset
    try {
      const { terminateAllUserSessions } = require("../services/studentSessionService");
      await terminateAllUserSessions(userId);
    } catch (_) {}

    const userDocRef = db.collection("users").doc(userId);
    await userDocRef.update({
      password: hashedPassword,
      passwordHash: hashedPassword,
      tokenVersion: newVersion,
      sessionRevokedAt: newVersion,
      telegramChatId: "",
      telegramBotLastActiveAt: null,
      updatedAt: new Date().toISOString(),
    });
    cacheUserInTurso({ id: userId, email: (email || "").trim().toLowerCase() || undefined, passwordHash: hashedPassword, tokenVersion: newVersion }).catch(() => {});

    const targetKey = (email || "").trim().toLowerCase() || (mobile || "").replace(/\D/g, "").slice(-10);
    if (targetKey) {
      await clearFailedAttempts(targetKey).catch(() => {});
      ramCache.delete(`auth_user_${targetKey}`);
    }

    return res.json({
      success: true,
      message: "Password reset successfully! You can now sign in with your new password.",
    });
  } catch (err) {
    console.error("[AUTH-TG-FORGOT-VERIFY] Error:", err);
    return res.status(500).json({ success: false, message: "Failed to reset password: " + err.message });
  }
});

/**
 * POST /api/auth/register-request-otp
 * Validates signup credentials and dispatches 6-digit registration OTP via Brevo SMTP
 */
router.post("/register-request-otp", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Student registration")) return;
  try {
    const { name, mobile, email, college, year, password } = req.body || {};

    const cleanName = typeof name === "string" ? name.trim() : "";
    const cleanMobile = typeof mobile === "string" ? mobile.trim() : typeof mobile === "number" ? String(mobile).trim() : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanCollege = typeof college === "string" ? college.trim() : "";
    const cleanYear = typeof year === "string" ? year.trim() : "1st Year";
    const cleanPassword = typeof password === "string" ? password : "";

    if (!cleanName) {
      return res.status(400).json({ success: false, message: "Full Name is mandatory.", field: "name" });
    }
    if (!cleanMobile || cleanMobile.length < 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit Mobile Number is mandatory.", field: "mobile" });
    }
    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "Email Address is mandatory.", field: "email" });
    }
    if (!cleanCollege) {
      return res.status(400).json({ success: false, message: "College Name is mandatory.", field: "college" });
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters long.", field: "signUpPassword" });
    }

    if (!isGmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid academic or personal email address (disposable/temporary emails are prohibited).",
        field: "email",
      });
    }

    if (!checkDb(res)) return;

    // Parallelized unique checks (runs concurrently in ~250ms)
    const mHash = blindIndex(cleanMobile);
    const [existingSnap, mHashSnap, legacyMobSnap] = await Promise.all([
      db.collection("users").where("email", "==", cleanEmail).limit(1).get(),
      db.collection("users").where("mobileHash", "==", mHash).limit(1).get(),
      db.collection("users").where("mobile", "==", cleanMobile).limit(1).get(),
    ]);

    if (!existingSnap.empty) {
      return res.status(400).json({ success: false, message: "This E-mail address is already registered.", field: "email" });
    }
    if (!mHashSnap.empty || !legacyMobSnap.empty) {
      return res.status(400).json({ success: false, message: "This Mobile Number is already registered. Please sign in or use a different number.", field: "mobile" });
    }

    // Generate 6-digit cryptographic OTP
    const otp = crypto.randomInt(100000, 999999).toString();

    // Store in memory OTP store with pending registration data
    saveOtp("signup", cleanEmail, otp, {
      name: cleanName,
      mobile: cleanMobile,
      email: cleanEmail,
      college: cleanCollege,
      year: cleanYear,
      password: cleanPassword,
    });

    // Send email via Brevo HTTPS API / SMTP
    let mailResult = null;
    try {
      mailResult = await sendSignupOtpEmail(cleanEmail, otp, cleanName, cleanCollege);
    } catch (mailErr) {
      console.warn("[BREVO-SMTP] Signup OTP dispatch warning:", mailErr.message);
    }

    return res.json({
      success: true,
      message: mailResult?.delivered
        ? `A 6-digit registration verification code has been dispatched to ${cleanEmail}. Check your inbox or spam folder.`
        : `A 6-digit registration verification code has been dispatched to ${cleanEmail}. Check your inbox or Telegram bot feed.`,
      email: cleanEmail,
    });
  } catch (err) {
    console.error("[AUTH] Register OTP Request error:", err);
    if (err.message && err.message.includes("RESOURCE_EXHAUSTED")) {
      return res.status(503).json({
        success: false,
        message: "Database daily quota limit reached. Please try again shortly or contact administrator.",
      });
    }
    return res.status(500).json({ success: false, message: "Failed to dispatch registration OTP: " + err.message });
  }
});

/**
 * POST /api/auth/register-verify-otp
 * Verifies the 6-digit signup OTP, creates user document in Firestore, and issues session JWT
 */
router.post("/register-verify-otp", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Student registration")) return;
  try {
    const { email, otp } = req.body || {};
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanOtp = typeof otp === "string" ? otp.trim() : typeof otp === "number" ? String(otp).trim() : "";

    if (!cleanEmail || !cleanOtp) {
      return res.status(400).json({ success: false, message: "Email and verification OTP code are required." });
    }

    const verification = verifyOtp("signup", cleanEmail, cleanOtp);
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.message });
    }

    const { name, mobile, college, year, password } = verification.data;

    let isDuplicate = false;
    if (db) {
      try {
        const existingSnap = await db.collection("users").where("email", "==", cleanEmail).limit(1).get();
        if (!existingSnap.empty) isDuplicate = true;
      } catch (chkErr) {
        console.warn("[AUTH-REGISTER-OTP] Firestore unique check notice:", chkErr.message);
      }
    }

    if (isDuplicate) {
      return res.status(400).json({ success: false, message: "This E-mail address is already registered." });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const userId = (db && db.collection("users").doc().id) || (crypto.randomUUID ? crypto.randomUUID() : `usr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);
    const newUser = {
      id: userId,
      name,
      mobile,
      email: cleanEmail,
      college,
      year,
      role: cleanEmail === MAIN_ADMIN_EMAIL ? "admin" : "student",
      isBlocked: false,
      permissions: cleanEmail === MAIN_ADMIN_EMAIL
        ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
        : ["upload_notes", "download_notes"],
      activities: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Save to RAM cache
    if (ramCache) {
      ramCache.set(`auth_user_${cleanEmail}`, { userRecord: { ...newUser, password: hashedPassword, passwordHash: hashedPassword }, docId: userId }, 3600);
    }
    // Cache user metadata in dedicated Turso Cache Database
    cacheUserInTurso({ ...newUser, id: userId, passwordHash: hashedPassword }).catch(() => {});

    // Mirror to Firestore safely if available
    if (db) {
      try {
        const secureUser = encryptUserObject(newUser);
        await db.collection("users").doc(userId).set({
          ...secureUser,
          password: hashedPassword,
        });
      } catch (dbErr) {
        console.warn("[AUTH-REGISTER-OTP] Firestore write notice (user preserved safely in Turso):", dbErr.message);
      }
    }

    const sessionId = `sess_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const payload = {
      id: userId,
      sid: sessionId,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      college: newUser.college,
      mobile: newUser.mobile,
      year: newUser.year,
      hasPasskey: false,
      authProvider: "email",
      permissions: newUser.permissions,
      v: 1,
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    // 🚀 Track Active Device Session & Persist Normalized Device Specs in Firestore
    const { recordActiveSession, normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
    const regOtpGeo = extractGeoFromRequest(req);
    const regOtpSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || newUser.deviceSpecs, req);
    try {
      recordActiveSession({
        sessionId,
        userId,
        req,
        tokenVersion: 1,
        deviceSpecs: regOtpSpecs,
      }).catch(() => {});
      if (db && userId) {
        db.collection("users").doc(userId).set({
          lastIp: regOtpGeo.ip,
          lastLocation: regOtpGeo.location || "",
          deviceSpecs: regOtpSpecs,
        }, { merge: true }).catch(() => {});
      }
    } catch (_) {}

    // Send Real-time Telegram Security Notice to Security Bot
    sendTelegramAuthNotice({
      event: "REGISTER",
      user: {
        id: userId,
        role: payload.role,
        name: newUser.name,
        email: newUser.email,
        mobile: newUser.mobile,
        college: newUser.college,
        course: newUser.course || "",
        branch: newUser.branch || "",
        year: newUser.year,
        ip: regOtpGeo.ip || getClientIp(req),
        location: regOtpGeo.location,
        isp: regOtpGeo.isp,
        deviceSpecs: regOtpSpecs,
        userAgent: req.headers["user-agent"],
      },
      photoUrl: null,
      method: "Manual Form (Brevo OTP Verified)",
      deviceSpecs: regOtpSpecs,
      userAgent: req.headers["user-agent"],
      reqHeaders: req.headers,
    }).catch(() => {});

    // ⚡ Cache user in RAM cache for instant 0ms lookup
    ramCache.set(`auth_user_${cleanEmail}`, { userRecord: { ...newUser, password: hashedPassword, passwordHash: hashedPassword }, docId: userId }, 600);

    return res.status(201).json({
      success: true,
      message: `Registration successful! Welcome to ${getVaultName()}.`,
      user: payload,
      token,
    });
  } catch (err) {
    console.error("[AUTH] Register OTP Verification error:", err);
    return res.status(500).json({ success: false, message: "Registration verification failed: " + err.message });
  }
});

/**
 * POST /api/auth/register
 * Mandatory: name, mobile, email (@gmail.com), college, password
 * Optional: year
 */
router.post("/register", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Student registration")) return;
  try {
    const { name, mobile, email, college, year, password, otp } = req.body || {};

    const cleanName = typeof name === "string" ? name.trim() : "";
    const cleanMobile = typeof mobile === "string" ? mobile.trim() : typeof mobile === "number" ? String(mobile).trim() : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanCollege = typeof college === "string" ? college.trim() : "";
    const cleanYear = typeof year === "string" ? year.trim() : "Not Specified";
    const cleanPassword = typeof password === "string" ? password : "";
    const cleanOtp = typeof otp === "string" ? otp.trim() : typeof otp === "number" ? String(otp).trim() : "";

    // Validate mandatory fields
    if (!cleanName) {
      return res.status(400).json({ success: false, message: "Full Name is mandatory." });
    }
    if (!cleanMobile || cleanMobile.length < 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit Mobile Number is mandatory." });
    }
    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: "Email Address is mandatory." });
    }
    if (!cleanCollege) {
      return res.status(400).json({ success: false, message: "College Name is mandatory." });
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Password is mandatory (at least 6 characters)." });
    }

    // 📧 VALIDATION: Must end with @gmail.com
    if (!isGmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid academic or personal email address (disposable/temporary emails are prohibited).",
      });
    }

    // 🔒 OTP SECURITY BARRIER: Enforce OTP verification to prevent automated bot signups
    if (!cleanOtp) {
      return res.status(400).json({
        success: false,
        message: "Registration requires verification passcode. Please request an OTP via Telegram Bot or Email.",
      });
    }

    const verification = verifyOtp("signup", cleanEmail, cleanOtp);
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.message });
    }

    // Parallelized unique checks (safely handles Firestore quota limits)
    let isEmailTaken = false;
    let isMobileTaken = false;

    if (db) {
      try {
        const mHash = blindIndex(cleanMobile);
        const [existingSnap, mHashSnap, legacyMobSnap] = await Promise.all([
          db.collection("users").where("email", "==", cleanEmail).limit(1).get(),
          db.collection("users").where("mobileHash", "==", mHash).limit(1).get(),
          db.collection("users").where("mobile", "==", cleanMobile).limit(1).get(),
        ]);
        if (!existingSnap.empty) isEmailTaken = true;
        if (!mHashSnap.empty || !legacyMobSnap.empty) isMobileTaken = true;
      } catch (dbChkErr) {
        console.warn("[AUTH-REGISTER] Firestore unique check notice:", dbChkErr.message);
      }
    }

    if (isEmailTaken) {
      return res.status(400).json({ success: false, message: "This E-mail address is already registered.", field: "email" });
    }
    if (isMobileTaken) {
      return res.status(400).json({ success: false, message: "This Mobile Number is already registered. Please sign in or use a different number.", field: "mobile" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const userId = (db && db.collection("users").doc().id) || (crypto.randomUUID ? crypto.randomUUID() : `usr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);
    const newUser = {
      id: userId,
      name: name.trim(),
      mobile: cleanMobile,
      email: cleanEmail,
      college: college.trim(),
      year: (year || "Not Specified").trim(),
      role: cleanEmail === MAIN_ADMIN_EMAIL ? "admin" : "student",
      isBlocked: false,
      permissions: cleanEmail === MAIN_ADMIN_EMAIL
        ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
        : ["upload_notes", "download_notes"],
      activities: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Cache in RAM
    if (ramCache) {
      ramCache.set(`auth_user_${cleanEmail}`, { userRecord: { ...newUser, password: hashedPassword, passwordHash: hashedPassword }, docId: userId }, 3600);
    }
    // Cache user metadata in dedicated Turso Cache Database
    cacheUserInTurso({ ...newUser, id: userId, passwordHash: hashedPassword }).catch(() => {});

    // 3. Mirror to Firestore safely if available
    if (db) {
      try {
        const secureUser = encryptUserObject(newUser);
        await db.collection("users").doc(userId).set({
          ...secureUser,
          password: hashedPassword,
        });
      } catch (dbErr) {
        console.warn("[AUTH-REGISTER] Firestore write notice (user preserved safely in Turso):", dbErr.message);
      }
    }

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : `sid_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;

    const payload = {
      id: userId,
      sid: sessionId,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      college: newUser.college,
      mobile: newUser.mobile,
      year: newUser.year,
      hasPasskey: false,
      authProvider: "local",
      permissions: newUser.permissions,
      v: 1,
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    // 🚀 Track Active Device Session & Persist Normalized Device Specs in Firestore
    const { recordActiveSession, normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
    const regFormGeo = extractGeoFromRequest(req);
    const regFormSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || newUser.deviceSpecs, req);
    try {
      recordActiveSession({
        sessionId,
        userId,
        req,
        tokenVersion: 1,
        deviceSpecs: regFormSpecs,
      }).catch(() => {});
      if (db && userId) {
        db.collection("users").doc(userId).set({
          lastIp: regFormGeo.ip,
          lastLocation: regFormGeo.location || "",
          deviceSpecs: regFormSpecs,
        }, { merge: true }).catch(() => {});
      }
    } catch (_) {}

    // Send Real-time Telegram Security Notice to Security Bot
    sendTelegramAuthNotice({
      event: "REGISTER",
      user: {
        id: userId,
        role: payload.role,
        name: newUser.name,
        email: newUser.email,
        mobile: newUser.mobile,
        college: newUser.college,
        course: newUser.course || "",
        branch: newUser.branch || "",
        year: newUser.year,
        ip: regFormGeo.ip || getClientIp(req),
        location: regFormGeo.location,
        isp: regFormGeo.isp,
        deviceSpecs: regFormSpecs,
        userAgent: req.headers["user-agent"],
      },
      photoUrl: null,
      method: "Manual Form Registration",
      deviceSpecs: regFormSpecs,
      userAgent: req.headers["user-agent"],
      reqHeaders: req.headers,
    }).catch(() => {});

    // ⚡ Cache user in RAM cache for instant 0ms lookup
    ramCache.set(`auth_user_${cleanEmail}`, { userRecord: { ...newUser, password: hashedPassword, passwordHash: hashedPassword }, docId: userId }, 600);

    return res.status(201).json({
      success: true,
      message: `Registration successful! Welcome to ${getVaultName()}.`,
      user: payload,
      token,
    });
  } catch (err) {
    console.error("[AUTH] Register error:", err);
    if (err.message && err.message.includes("RESOURCE_EXHAUSTED")) {
      return res.status(503).json({
        success: false,
        message: "Database daily quota limit reached (Google Cloud Firestore free tier 50,000 daily reads). Quota resets at 12:30 PM - 1:30 PM IST. Please try again shortly or contact administrator.",
      });
    }
    return res.status(500).json({ success: false, message: "Registration failed: " + err.message });
  }
});

/**
 * POST /api/auth/google
 * Handles 1-Click Google Sign-In & Verification
 * NOTE: For Google Sign-In, ANY verified email domain is accepted (not restricted to @gmail.com)
 */
router.post("/google", authLimiter, async (req, res) => {
  try {
    const { credential, email, name, picture } = req.body;
    let verifiedEmail = null;
    let verifiedName = null;
    let verifiedPicture = null;

    // 1. CRYPTOGRAPHIC ID TOKEN VERIFICATION via Google tokeninfo (verifies signature, exp & aud)
    const expectedGoogleClientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
    if (credential && typeof credential === "string") {
      try {
        const tokenRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, {
          signal: AbortSignal.timeout(6000),
        });
        if (tokenRes.ok) {
          const tokenData = await tokenRes.json();
          const emailVerified = tokenData.email_verified === true || tokenData.email_verified === "true";
          const audValid = !expectedGoogleClientId || tokenData.aud === expectedGoogleClientId || tokenData.azp === expectedGoogleClientId;
          if (tokenData.email && emailVerified && audValid) {
            verifiedEmail = tokenData.email.trim().toLowerCase();
            verifiedName = tokenData.name || tokenData.given_name || "";
            verifiedPicture = tokenData.picture || "";
          }
        }
      } catch (_) {}
    }

    // 2. ACCESS TOKEN VERIFICATION: Always validate via Google tokeninfo / userinfo (never trust raw req.body.email)
    const aToken = req.body.accessToken || req.body.access_token;
    if ((!verifiedEmail || !verifiedName) && aToken && typeof aToken === "string" && aToken.trim().length >= 20) {
      if (!verifiedEmail) {
        try {
          const tRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(aToken)}`, {
            signal: AbortSignal.timeout(7000),
          });
          if (tRes.ok) {
            const tData = await tRes.json();
            const emailVerified = tData.email_verified === true || tData.email_verified === "true";
            const audValid = !expectedGoogleClientId || !tData.aud || tData.aud === expectedGoogleClientId || tData.azp === expectedGoogleClientId;
            if (tData.email && emailVerified && audValid) {
              verifiedEmail = tData.email.trim().toLowerCase();
            }
          }
        } catch (_) {}
      }

      if (!verifiedEmail || !verifiedName) {
        try {
          const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: { Authorization: `Bearer ${aToken}` },
            signal: AbortSignal.timeout(7000),
          });
          if (userRes.ok) {
            const userData = await userRes.json();
            if (userData.email && (userData.email_verified === true || userData.email_verified === "true")) {
              if (!verifiedEmail) verifiedEmail = userData.email.trim().toLowerCase();
              verifiedName = verifiedName || userData.name || userData.given_name || "";
              verifiedPicture = verifiedPicture || userData.picture || "";
            }
          }
        } catch (_) {}
      }

      if (!verifiedEmail || !verifiedName) {
        try {
          const v1Res = await fetch(`https://www.googleapis.com/oauth2/v1/userinfo?alt=json&access_token=${encodeURIComponent(aToken)}`, {
            signal: AbortSignal.timeout(7000),
          });
          if (v1Res.ok) {
            const v1Data = await v1Res.json();
            if (v1Data.email && v1Data.verified_email === true) {
              if (!verifiedEmail) verifiedEmail = v1Data.email.trim().toLowerCase();
              verifiedName = verifiedName || v1Data.name || v1Data.given_name || "";
              verifiedPicture = verifiedPicture || v1Data.picture || "";
            }
          }
        } catch (_) {}
      }
    }

    // Multi-source fallback for Google avatar image URL
    if (!verifiedPicture) {
      verifiedPicture = (picture || req.body.photoUrl || req.body.avatar || "").trim();
    }

    // NOTE: For Google OAuth, ANY valid email domain is accepted (NOT restricted to @gmail.com)
    if (!verifiedEmail || !verifiedEmail.includes("@")) {
      return res.status(401).json({
        success: false,
        message: "Google verification failed. Only cryptographically verified Google accounts are accepted.",
      });
    }

    let userData = null;
    let docId = null;

    // 1. Check RAM Cache First (0ms)
    const cached = ramCache ? ramCache.get(`auth_user_${verifiedEmail}`) : null;
    if (cached) {
      userData = cached.userRecord;
      docId = cached.docId;
    }

    // 1.5 Check Dedicated Turso Edge Users Cache (sub-5ms instant lookup)
    if (!userData) {
      try {
        const { getCachedUserByEmailFromTurso } = require("../services/tursoUserCacheService");
        const tursoCached = await getCachedUserByEmailFromTurso(verifiedEmail);
        if (tursoCached) {
          userData = tursoCached;
          docId = tursoCached.id;
          if (ramCache) ramCache.set(`auth_user_${verifiedEmail}`, { userRecord: userData, docId }, 3600);
        }
      } catch (_) {}
    }

    // 2. Check Firestore only if cold-cache / missing from RAM & Turso
    if (!userData && db) {
      try {
        const snap = await db.collection("users").where("email", "==", verifiedEmail).limit(1).get();
        if (!snap.empty) {
          docId = snap.docs[0].id;
          const rawDocData = snap.docs[0].data();
          userData = decryptUserObject(rawDocData);
          try {
            const { autoHealUserMobileIfNeeded } = require("../services/mobileVaultMigrationService");
            autoHealUserMobileIfNeeded(docId, rawDocData);
          } catch (_) {}
          if (ramCache) ramCache.set(`auth_user_${verifiedEmail}`, { userRecord: userData, docId }, 3600);
          try {
            const { cacheUserInTurso } = require("../services/tursoUserCacheService");
            cacheUserInTurso({ ...userData, id: docId }).catch(() => {});
          } catch (_) {}
        }
      } catch (dbErr) {
        console.warn("[AUTH-GOOGLE] Database query notice:", dbErr.message);
      }
    }

    if (userData) {
      // Existing User -> Immediate Login (NO OTP)
      const doc = { id: docId || userData.id };

      // MAINTENANCE MODE ENFORCEMENT: ONLY ADMINS PERMITTED
      if (isMaintenanceActive()) {
        const isAdmin = verifiedEmail === MAIN_ADMIN_EMAIL || ADMIN_ALIASES.includes(verifiedEmail) || userData.role === "admin" || userData.role === "half_admin";
        if (!isAdmin) {
          return sendMaintenance503(
            res,
            "Platform is currently under scheduled maintenance. Student Google sign-in is paused. Only administrators are permitted."
          );
        }
      }

      if (userData.isBlocked) {
        return res.status(403).json({
          success: false,
          message: "Your account has been suspended by administrator. Please contact support.",
        });
      }

      // Record login event & persist full accurate deviceSpecs in background (Zero blocking delay)
      setImmediate(async () => {
        const { normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
        const geo = extractGeoFromRequest(req);
        const normalizedSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || userData.deviceSpecs, req);
        try {
          if (db && docId) {
            await db.collection("users").doc(docId).set({
              lastLoginAt: new Date().toISOString(),
              authProvider: "google",
              lastIp: geo.ip,
              lastLocation: geo.location || "",
              deviceSpecs: normalizedSpecs,
            }, { merge: true });
          }
        } catch (_) {}

        // Dispatch Real-time Telegram Security Alert with Google Photo & Rich Telemetry in background
        sendTelegramAuthNotice({
          event: "LOGIN",
          user: {
            id: docId || userData.id,
            role: userData.role || (verifiedEmail === MAIN_ADMIN_EMAIL ? "admin" : "student"),
            name: userData.name || verifiedName,
            email: userData.email || verifiedEmail,
            mobile: userData.mobile || "N/A",
            college: userData.college || "N/A",
            course: userData.course || "",
            branch: userData.branch || "",
            semester: userData.semester || "",
            rollNumber: userData.rollNumber || "",
            year: userData.year || "N/A",
            authProvider: "google",
            ip: geo.ip || getClientIp(req),
            location: geo.location,
            isp: geo.isp,
            deviceSpecs: normalizedSpecs,
            userAgent: req.headers["user-agent"],
          },
          photoUrl: verifiedPicture || null,
          method: "Continue with Google (Fast 1-Click)",
          deviceSpecs: normalizedSpecs,
          userAgent: req.headers["user-agent"],
          reqHeaders: req.headers,
        }).catch(() => {});
      });

      const userPasskeys = Array.isArray(userData.passkeys) ? userData.passkeys : [];
      const hasPasskey = userPasskeys.length > 0;
      const sessionId = `sess_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const payload = {
        id: docId || userData.id,
        sid: sessionId,
        email: userData.email || verifiedEmail,
        name: userData.name || verifiedName,
        role: userData.role || (verifiedEmail === MAIN_ADMIN_EMAIL ? "admin" : "student"),
        college: userData.college || "Academic Institute",
        mobile: userData.mobile || "",
        year: userData.year || "1st Year",
        picture: verifiedPicture || "",
        hasPasskey,
        authProvider: "google",
        permissions: (verifiedEmail === MAIN_ADMIN_EMAIL || userData.role === "admin")
          ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
          : (userData.permissions || ["download_notes", "upload_notes"]),
        v: Number(userData.tokenVersion || Date.now()),
      };

      const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
      setAuthCookie(res, req, token);

      // 🚀 Track Active Device Session in Firestore
      try {
        const { recordActiveSession } = require("../services/studentSessionService");
        recordActiveSession({
          sessionId,
          userId: docId || userData.id,
          req,
          tokenVersion: payload.v,
          deviceSpecs: req.body?.deviceSpecs,
        }).catch(() => {});
      } catch (_) {}

      return res.json({
        success: true,
        isNewUser: false,
        message: "Signed in with Google successfully! Welcome back.",
        user: payload,
        token,
      });
    }

    // New User -> Prompt for Mobile Number & College to complete profile (NO OTP)
    if (isMaintenanceActive()) {
      return sendMaintenance503(
        res,
        "Student registration is temporarily paused during scheduled maintenance. Only platform administrators are permitted."
      );
    }

    const fallbackGoogleName = (verifiedName && !isPlaceholderScholarName(verifiedName))
      ? verifiedName.trim()
      : (req.body?.name && !isPlaceholderScholarName(req.body.name) ? String(req.body.name).trim() : deriveNameFromEmail(verifiedEmail));

    const signupToken = jwt.sign(
      {
        purpose: "google_onboarding",
        email: verifiedEmail,
        name: fallbackGoogleName,
        picture: verifiedPicture || "",
      },
      JWT_SECRET,
      { expiresIn: "15m" }
    );

    return res.json({
      success: true,
      isNewUser: true,
      signupToken,
      message: "Google verification successful. Please complete your student profile.",
      googleUser: {
        email: verifiedEmail,
        name: fallbackGoogleName,
        picture: verifiedPicture || "",
        photoUrl: verifiedPicture || "",
      },
    });
  } catch (err) {
    console.error("[AUTH-GOOGLE] Error:", err);
    return res.status(500).json({ success: false, message: "Google Sign-In failed: " + err.message });
  }
});

/**
 * POST /api/auth/google-complete-profile
 * Completes registration for new students signing up via Google
 */
router.post("/google-complete-profile", authLimiter, async (req, res) => {
  if (rejectIfMaintenanceActive(res, "Student registration")) return;
  try {
    const { name, mobile, college, year, signupToken } = req.body || {};

    // 🛡️ CRITICAL SECURITY FIX: Require cryptographically signed onboarding token issued by /api/auth/google
    if (!signupToken || typeof signupToken !== "string") {
      return res.status(401).json({
        success: false,
        message: "Google verification session expired or missing. Please click 'Continue with Google' again.",
      });
    }

    let verifiedGoogleClaims = null;
    try {
      verifiedGoogleClaims = jwt.verify(signupToken.trim(), JWT_SECRET, { algorithms: ["HS256"] });
    } catch (_) {
      return res.status(401).json({
        success: false,
        message: "Google verification token expired or invalid. Please sign in with Google again.",
      });
    }

    if (!verifiedGoogleClaims || verifiedGoogleClaims.purpose !== "google_onboarding" || !verifiedGoogleClaims.email) {
      return res.status(401).json({
        success: false,
        message: "Invalid Google onboarding token. Please sign in with Google again.",
      });
    }

    // Derive email & Google picture strictly from verified JWT claims (never trust unverified req.body.email)
    const cleanEmail = String(verifiedGoogleClaims.email).trim().toLowerCase();
    const cleanMobile = (mobile || "").trim();
    const cleanCollege = (college || "").trim();
    const submittedName = String(name || "").trim();
    const claimName = String(verifiedGoogleClaims.name || "").trim();
    const cleanName = (submittedName && !isPlaceholderScholarName(submittedName))
      ? submittedName
      : (claimName && !isPlaceholderScholarName(claimName) ? claimName : deriveNameFromEmail(cleanEmail));
    const cleanYear = (year || "1st Year").trim();
    const avatarPhotoUrl = String(verifiedGoogleClaims.picture || "").trim();

    if (!cleanEmail || !cleanEmail.includes("@")) {
      return res.status(400).json({ success: false, message: "Valid email address is required." });
    }
    if (!cleanName) {
      return res.status(400).json({ success: false, message: "Full Name is required." });
    }
    if (!cleanMobile || cleanMobile.length < 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit mobile number is required." });
    }
    if (!cleanCollege) {
      return res.status(400).json({ success: false, message: "College name is required." });
    }

    // Parallelized unique checks (RAM + Turso + Firestore, fail-closed on DB outage)
    let isEmailTaken = Boolean(ramCache && ramCache.get(`auth_user_${cleanEmail}`));
    let isMobileTaken = false;

    if (!isEmailTaken) {
      try {
        const { getCachedUserByEmailFromTurso } = require("../services/tursoUserCacheService");
        const tursoExisting = await getCachedUserByEmailFromTurso(cleanEmail);
        if (tursoExisting) isEmailTaken = true;
      } catch (_) {}
    }

    if (db) {
      try {
        const mHash = blindIndex(cleanMobile);
        const [snap, mHashSnap, legacyMobSnap] = await Promise.all([
          db.collection("users").where("email", "==", cleanEmail).limit(1).get(),
          db.collection("users").where("mobileHash", "==", mHash).limit(1).get(),
          db.collection("users").where("mobile", "==", cleanMobile).limit(1).get(),
        ]);
        if (!snap.empty) isEmailTaken = true;
        if (!mHashSnap.empty || !legacyMobSnap.empty) isMobileTaken = true;
      } catch (dbChkErr) {
        console.warn("[AUTH-GOOGLE-COMPLETE] Firestore unique check error:", dbChkErr.message);
        return res.status(503).json({
          success: false,
          message: "Database temporarily busy while verifying your account. Please try again in a few seconds.",
        });
      }
    }

    if (isEmailTaken) {
      return res.status(409).json({
        success: false,
        message: "An account with this email address already exists. Please sign in with your password or use Google Sign-In directly.",
      });
    }
    if (isMobileTaken) {
      return res.status(400).json({ success: false, message: "This Mobile Number is already registered to another account." });
    }

    const userId = (db && db.collection("users").doc().id) || (crypto.randomUUID ? crypto.randomUUID() : `usr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);

    // CRITICAL CONSTRAINT: DO NOT SAVE ANY PHOTO IN FIRESTORE DATABASE!
    const newUser = {
      id: userId,
      name: cleanName,
      mobile: cleanMobile,
      email: cleanEmail,
      college: cleanCollege,
      year: cleanYear,
      authProvider: "google",
      role: cleanEmail === MAIN_ADMIN_EMAIL ? "admin" : "student",
      isBlocked: false,
      permissions: cleanEmail === MAIN_ADMIN_EMAIL
        ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
        : ["upload_notes", "download_notes"],
      activities: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Cache in RAM
    // Normalize & persist full hardware, geo & ISP telemetry on new Google student profile
    const { normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
    const googleRegGeo = extractGeoFromRequest(req);
    const googleRegSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || newUser.deviceSpecs, req);
    newUser.deviceSpecs = googleRegSpecs;
    newUser.lastIp = googleRegGeo.ip || getClientIp(req);
    newUser.lastLocation = googleRegGeo.location || "";

    if (ramCache) {
      ramCache.set(`auth_user_${cleanEmail}`, { userRecord: newUser, docId: userId }, 3600);
    }
    // Cache user metadata in dedicated Turso Cache Database
    cacheUserInTurso({ ...newUser, id: userId }).catch(() => {});

    // 3. Mirror to Firestore safely if available
    if (db) {
      try {
        const secureUser = encryptUserObject(newUser);
        await db.collection("users").doc(userId).set(secureUser);
      } catch (dbErr) {
        console.warn("[AUTH-GOOGLE-COMPLETE] Firestore write notice (user preserved safely in Turso):", dbErr.message);
      }
    }

    // Dispatch Real-time Telegram Security Alert with Google Photo & Full Hardware/Geo Telemetry in background
    setImmediate(() => {
      sendTelegramAuthNotice({
        event: "REGISTER",
        user: {
          id: userId,
          role: newUser.role || "student",
          name: cleanName,
          email: cleanEmail,
          mobile: cleanMobile,
          college: cleanCollege,
          course: newUser.course || "",
          branch: newUser.branch || "",
          semester: newUser.semester || "",
          rollNumber: newUser.rollNumber || "",
          year: cleanYear,
          authProvider: "google",
          ip: googleRegGeo.ip || getClientIp(req),
          location: googleRegGeo.location,
          isp: googleRegGeo.isp,
          deviceSpecs: googleRegSpecs,
          userAgent: req.headers["user-agent"],
        },
        photoUrl: avatarPhotoUrl || null,
        method: "Google Registration (Fast Onboarding)",
        deviceSpecs: googleRegSpecs,
        userAgent: req.headers["user-agent"],
        reqHeaders: req.headers,
      }).catch(() => {});
    });

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : `sid_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;

    const payload = {
      id: userId,
      sid: sessionId,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      college: newUser.college,
      mobile: newUser.mobile,
      year: newUser.year,
      hasPasskey: false,
      authProvider: "google",
      permissions: newUser.permissions,
      v: 1,
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    // 🚀 Track Active Device Session in Firestore
    try {
      const { recordActiveSession } = require("../services/studentSessionService");
      recordActiveSession({
        sessionId,
        userId,
        req,
        tokenVersion: 1,
        deviceSpecs: req.body?.deviceSpecs,
      }).catch(() => {});
    } catch (_) {}

    return res.status(201).json({
      success: true,
      message: `Registration completed successfully! Welcome to ${getSiteName()}.`,
      user: payload,
      token,
    });
  } catch (err) {
    console.error("[AUTH-GOOGLE-COMPLETE] Error:", err);
    return res.status(500).json({ success: false, message: "Failed to complete profile: " + err.message });
  }
});

// ⚡ High-Speed In-Memory Fast Password Verification Cache
// Stores SHA-256 HMAC keyed by userId so password changes/resets immediately invalidate old passwords
const fastPasswordAuthCache = new Map();

function verifyFastPasswordCache(userId, plainPassword) {
  if (!userId || !plainPassword) return false;
  const entry = fastPasswordAuthCache.get(String(userId));
  if (!entry) return false;
  if (entry.expiresAt <= Date.now()) {
    fastPasswordAuthCache.delete(String(userId));
    return false;
  }
  const hashKey = crypto.createHmac("sha256", JWT_SECRET).update(`${userId}:${plainPassword}`).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(entry.hashKey, "hex"), Buffer.from(hashKey, "hex"));
  } catch (_) {
    return false;
  }
}

function storeFastPasswordCache(userId, plainPassword) {
  if (!userId || !plainPassword) return;
  const hashKey = crypto.createHmac("sha256", JWT_SECRET).update(`${userId}:${plainPassword}`).digest("hex");
  fastPasswordAuthCache.set(String(userId), {
    hashKey,
    expiresAt: Date.now() + 2 * 60 * 60 * 1000, // 2 hours fast-track
  });
  if (fastPasswordAuthCache.size > 2000) {
    const oldest = fastPasswordAuthCache.keys().next().value;
    fastPasswordAuthCache.delete(oldest);
  }
}

function invalidateFastPasswordCache(userId) {
  if (!userId) return;
  fastPasswordAuthCache.delete(String(userId));
}

/**
 * POST /api/auth/login
 * Handles both Main Admin login and Student login
 * Email field requires @gmail.com
 */
router.post("/login", authLimiter, async (req, res) => {
  try {
    const { identifier, email, password } = req.body || {};
    let inputIdentity = typeof identifier === "string" && identifier.trim()
      ? identifier.trim().toLowerCase()
      : typeof email === "string" && email.trim()
      ? email.trim().toLowerCase()
      : "";
    const cleanPassword = typeof password === "string" ? password : "";

    if (!inputIdentity || !cleanPassword) {
      return res.status(400).json({
        success: false,
        message: !inputIdentity ? "Email address or username is required." : "Password is required.",
        field: !inputIdentity ? "signInIdentifier" : "signInPassword",
      });
    }

    // 🛡️ Category 2 Feature 3: Smart Anti-Bot (Turnstile) Check
    const turnstileCheck = await verifyTurnstileToken(req.body?.turnstileToken, getClientIp(req));
    if (!turnstileCheck.success) {
      return res.status(400).json({ success: false, message: turnstileCheck.error });
    }

    // Check if input is Main Admin alias
    const isMainAdminAlias = ADMIN_ALIASES.includes(inputIdentity) || inputIdentity === MAIN_ADMIN_EMAIL;
    if (isMainAdminAlias) {
      inputIdentity = MAIN_ADMIN_EMAIL;
    } else {
      // 📧 If standard email is entered, verify valid domain structure
      if (inputIdentity.includes("@") && !isGmail(inputIdentity)) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid email address (disposable emails are not permitted).",
          field: "signInIdentifier",
        });
      }
    }

    const trimmedPassword = cleanPassword.trim();
    const envAdminPassword = getAdminPassword();
    const unquotedPass = trimmedPassword.replace(/^["']|["']$/g, "");
    const unquotedEnv = (envAdminPassword || "").replace(/^["']|["']$/g, "");

    // ⚡ 1. ULTRA-FAST MASTER ADMIN FAST-PATH (Constant-Time Side-Channel Timing Shield):
    const timingSafeEqualStr = (a, b) => {
      if (typeof a !== "string" || typeof b !== "string") return false;
      const bufA = Buffer.from(a);
      const bufB = Buffer.from(b);
      if (bufA.length !== bufB.length) return false;
      return crypto.timingSafeEqual(bufA, bufB);
    };

    const isMasterPassMatch = Boolean(
      envAdminPassword &&
      (timingSafeEqualStr(password, envAdminPassword) ||
        timingSafeEqualStr(trimmedPassword, envAdminPassword) ||
        timingSafeEqualStr(unquotedPass, unquotedEnv) ||
        timingSafeEqualStr(trimmedPassword, unquotedEnv) ||
        timingSafeEqualStr(unquotedPass, envAdminPassword) ||
        trimmedPassword === envAdminPassword ||
        unquotedPass === unquotedEnv)
    );

    if (isMainAdminAlias && isMasterPassMatch) {
      const sessionId = crypto.randomUUID ? crypto.randomUUID() : `sid_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
      const payload = {
        id: "admin-root",
        sid: sessionId,
        email: MAIN_ADMIN_EMAIL || (process.env.ADMIN_EMAIL || "admin@studyvault.in").trim(),
        name: "Master Administrator",
        role: "admin",
        isMainAdmin: true,
        college: "Central Academic Administration",
        mobile: "",
        year: "Faculty",
        permissions: ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"],
      };

      const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
      setAuthCookie(res, req, token);

      // 🚀 Track Master Admin Active Session in Firestore & Memory
      try {
        const { recordActiveSession } = require("../services/studentSessionService");
        recordActiveSession({
          sessionId,
          userId: "admin-root",
          req,
          tokenVersion: 0,
          deviceSpecs: req.body?.deviceSpecs,
        }).catch(() => {});
      } catch (_) {}

      // Background tasks (Zero latency overhead for login response!)
      setImmediate(async () => {
        try {
          if (db) {
            const newHash = await bcrypt.hash(cleanPassword, 10);
            const snap = await db.collection("users").where("email", "==", MAIN_ADMIN_EMAIL).limit(1).get();
            const adminUpdate = {
              password: newHash,
              passwordHash: newHash,
              lastLoginAt: new Date().toISOString(),
              role: "admin",
              isMainAdmin: true,
              email: MAIN_ADMIN_EMAIL,
            };
            if (!snap.empty) {
              await snap.docs[0].ref.update(adminUpdate);
            }
            await db.collection("users").doc("admin-root").set(adminUpdate, { merge: true }).catch(() => {});
          }
        } catch (_) {}

        const { normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
        const masterGeo = extractGeoFromRequest(req);
        const masterSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs, req);
        let masterAdminMobile = "";
        try {
          if (db) {
            const adminHwUpdate = {
              lastLoginAt: new Date().toISOString(),
              lastIp: masterGeo.ip || getClientIp(req),
              lastLocation: masterGeo.location || "",
              deviceSpecs: masterSpecs,
            };
            await db.collection("users").doc("admin-root").set(adminHwUpdate, { merge: true }).catch(() => {});
            const rootSnap = await db.collection("users").doc("admin-root").get().catch(() => null);
            if (rootSnap && rootSnap.exists) {
              masterAdminMobile = resolveReadableMobile(rootSnap.data(), "");
            }
            if (MAIN_ADMIN_EMAIL) {
              const admSnap = await db.collection("users").where("email", "==", MAIN_ADMIN_EMAIL).limit(1).get();
              if (!admSnap.empty) {
                await admSnap.docs[0].ref.set(adminHwUpdate, { merge: true }).catch(() => {});
                if (!masterAdminMobile) {
                  masterAdminMobile = resolveReadableMobile(admSnap.docs[0].data(), "");
                }
              }
            }
          }
        } catch (_) {}

        sendTelegramAuthNotice({
          event: "LOGIN",
          user: {
            id: "admin-root",
            role: "admin",
            name: "Master Administrator",
            email: MAIN_ADMIN_EMAIL || "admin",
            mobile: masterAdminMobile || "N/A",
            college: "Central Administration",
            year: "Faculty",
            authProvider: "master_admin",
            ip: masterGeo.ip || getClientIp(req),
            location: masterGeo.location,
            isp: masterGeo.isp,
            deviceSpecs: masterSpecs,
            userAgent: req.headers["user-agent"],
          },
          photoUrl: null,
          method: "Master Admin Credentials",
          deviceSpecs: masterSpecs,
          userAgent: req.headers["user-agent"],
          reqHeaders: req.headers,
        }).catch(() => {});
      });

      return res.json({
        success: true,
        message: "Welcome back, Master Administrator!",
        user: payload,
        token,
      });
    }

    // 🛡️ Category 1 Feature 2: Per-Account Brute Force Lockout Guard (runs for regular students)
    const lockout = await checkAccountLockout(inputIdentity);
    if (lockout.isLocked) {
      return res.status(423).json({
        success: false,
        isLocked: true,
        remainingMinutes: lockout.remainingMinutes,
        message: `Account temporarily locked due to 5 consecutive failed attempts. Please retry in ${lockout.remainingMinutes} minutes or reset your password.`,
      });
    }

    let userRecord = null;
    let docId = null;
    let dbLookupError = null;

    // ⚡ 2. IN-MEMORY RAM CACHE FOR STUDENTS (0ms lookup):
    const cachedUser = ramCache.get(`auth_user_${inputIdentity}`);
    if (cachedUser) {
      userRecord = cachedUser.userRecord;
      docId = cachedUser.docId;
    } else {
      // ⚡ 2.1 TURSO USERS CACHE DATABASE (sub-5ms cold-start lookup):
      try {
        const tursoCached = await getCachedUserByEmailFromTurso(inputIdentity);
        if (tursoCached) {
          userRecord = tursoCached;
          docId = tursoCached.id;
          ramCache.set(`auth_user_${inputIdentity}`, { userRecord, docId }, 86400);
          if (userRecord.email) ramCache.set(`auth_user_${userRecord.email.toLowerCase().trim()}`, { userRecord, docId }, 86400);
        }
      } catch (_) {}

      if (!userRecord && db) {
        try {
          let snap = await db.collection("users").where("email", "==", inputIdentity).limit(1).get();
          // Also check raw non-lowercased email if snap was empty
          const rawEmail = (identifier || email || "").trim();
          if (snap.empty && rawEmail && rawEmail !== inputIdentity) {
            snap = await db.collection("users").where("email", "==", rawEmail).limit(1).get();
          }
          if (snap.empty && !inputIdentity.includes("@")) {
            const mobDigits = inputIdentity.replace(/\D/g, "").slice(-10);
            if (mobDigits.length === 10) {
              const mHash = blindIndex(mobDigits);
              snap = await db.collection("users").where("mobileHash", "==", mHash).limit(1).get();
              if (snap.empty) {
                snap = await db.collection("users").where("mobile", "==", mobDigits).limit(1).get();
              }
            }
          }
          if (!snap.empty) {
            const rawLoginDoc = snap.docs[0].data();
            userRecord = decryptUserObject(rawLoginDoc);
            docId = snap.docs[0].id;
            try {
              const { autoHealUserMobileIfNeeded } = require("../services/mobileVaultMigrationService");
              autoHealUserMobileIfNeeded(docId, rawLoginDoc);
            } catch (_) {}
            ramCache.set(`auth_user_${inputIdentity}`, { userRecord, docId }, 86400);
            if (userRecord.email) ramCache.set(`auth_user_${userRecord.email.toLowerCase().trim()}`, { userRecord, docId }, 86400);
            if (userRecord.mobile) ramCache.set(`auth_user_${userRecord.mobile}`, { userRecord, docId }, 86400);
            cacheUserInTurso({ ...userRecord, id: docId }).catch(() => {});
          }
        } catch (dbErr) {
          console.warn("[AUTH] Database lookup notice:", dbErr.message);
          dbLookupError = dbErr;
        }
      }
    }

    if (!userRecord && dbLookupError) {
      if (dbLookupError.message && dbLookupError.message.includes("RESOURCE_EXHAUSTED")) {
        return res.status(503).json({
          success: false,
          message: "Database daily read quota reached (Firestore free tier). Please try again shortly or use Google Sign-In.",
        });
      }
      return res.status(503).json({
        success: false,
        message: "Database temporarily busy. Please wait a few seconds and try again.",
      });
    }

    if (!userRecord && db && inputIdentity.includes("@")) {
      try {
        const purgedDoc = await db.collection("purged_accounts").doc(inputIdentity).get();
        if (purgedDoc.exists) {
          return res.status(403).json({
            success: false,
            isPurgedDueToInactivity: true,
            message: "Your old account was safely and successfully deleted due to 90 days of inactivity. Please create a new account to continue.",
          });
        }
      } catch (_) {}
    }


    // Check if user is blocked
    if (userRecord && userRecord.isBlocked && inputIdentity !== MAIN_ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        message: "Your account has been blocked by administrator. Please contact support.",
      });
    }

    // 🛡️ ZERO-TOLERANCE DISPOSABLE / TEMPMAIL BLOCKER ON LOGIN
    if (userRecord && userRecord.role !== "admin" && userRecord.email && isDisposableEmail(userRecord.email)) {
      console.warn(`[SECURITY] Blocked login attempt by disposable/tempmail user: ${userRecord.email} (${userRecord.name || "Anonymous"})`);
      return res.status(403).json({
        success: false,
        message: "Login Access Denied: Your account is associated with a temporary/disposable email address. Disposable emails are strictly prohibited. Please register using an authentic Gmail, Outlook, Yahoo, or verified college email.",
      });
    }

    // MAINTENANCE MODE ENFORCEMENT: ONLY ALL ADMINS ARE ALLOWED
    if (isMaintenanceActive()) {
      const isAdminRole = isMainAdminAlias || (userRecord && (userRecord.role === "admin" || userRecord.role === "half_admin" || userRecord.email === MAIN_ADMIN_EMAIL));
      if (!isAdminRole) {
        return sendMaintenance503(
          res,
          "Platform is currently in maintenance mode. Student login is paused. Only platform administrators are permitted to sign in."
        );
      }
    }

    // Check if account has no in-app password (registered with Google Sign-In)
    if (userRecord && !userRecord.password && !userRecord.passwordHash) {
      if (userRecord.authProvider === "google" || !userRecord.password) {
        return res.status(400).json({
          success: false,
          isGoogleAccount: true,
          message: "This account was created using Google Sign-In and does not have an in-app password. Please click 'Continue with Google' to sign in, or click 'Forgot password?' above to set an in-app password.",
          field: "signInIdentifier",
        });
      }
    }

    // Verify Student Password via bcrypt hash or direct comparison
    let passwordValid = false;

    const checkHash = async (hash) => {
      if (!hash) return false;
      // ⚡ Sub-millisecond instant memory cache verification (0ms)
      if (userRecord?.id && verifyFastPasswordCache(userRecord.id, cleanPassword)) {
        return true;
      }
      if (typeof hash === "string" && hash.startsWith("$2")) {
        try {
          const isMatch = await bcrypt.compare(cleanPassword, hash);
          if (!isMatch && password !== cleanPassword) {
            return await bcrypt.compare(password, hash);
          }
          if (isMatch && userRecord?.id) {
            storeFastPasswordCache(userRecord.id, cleanPassword);
          }
          return isMatch;
        } catch (_) {
          return false;
        }
      }
      const isPlainMatch = hash === cleanPassword || hash === password;
      if (isPlainMatch && userRecord?.id) {
        storeFastPasswordCache(userRecord.id, cleanPassword);
      }
      return isPlainMatch;
    };

    if (userRecord && userRecord.password) {
      passwordValid = await checkHash(userRecord.password);
    }
    if (!passwordValid && userRecord && userRecord.passwordHash && userRecord.passwordHash !== userRecord.password) {
      passwordValid = await checkHash(userRecord.passwordHash);
    }

    // If RAM cache gave invalid password, invalidate RAM cache and re-query Firestore fresh
    if (!passwordValid && cachedUser && db) {
      ramCache.delete(`auth_user_${inputIdentity}`);
      try {
        let freshSnap = await db.collection("users").where("email", "==", inputIdentity).limit(1).get();
        if (!freshSnap.empty) {
          userRecord = decryptUserObject(freshSnap.docs[0].data());
          docId = freshSnap.docs[0].id;
          if (userRecord.password) passwordValid = await checkHash(userRecord.password);
          if (!passwordValid && userRecord.passwordHash) passwordValid = await checkHash(userRecord.passwordHash);
          if (passwordValid) {
            ramCache.set(`auth_user_${inputIdentity}`, { userRecord, docId }, 300);
          }
        }
      } catch (_) {}
    }


    // Auto-upgrade plain text passwords to secure bcrypt hashes in background
    if (passwordValid && userRecord && userRecord.password && !userRecord.password.startsWith("$2") && db && docId) {
      bcrypt.hash(cleanPassword, 10).then((h) => {
        db.collection("users").doc(docId).update({ password: h, passwordHash: h }).catch(() => {});
      }).catch(() => {});
    }

    if (passwordValid && isMainAdminAlias && !userRecord) {
      userRecord = {
        email: MAIN_ADMIN_EMAIL,
        name: "Tech Titan Main Admin",
        role: "admin",
        college: "IIT / Central Academic Administration",
        mobile: "9999999999",
        year: "Faculty",
        permissions: ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"],
      };
    }

    if (!passwordValid) {
      const lockResult = await recordFailedAttempt(inputIdentity, {
        ip: getClientIp(req),
        userAgent: req.headers["user-agent"],
      });
      if (lockResult.isLocked) {
        return res.status(423).json({
          success: false,
          isLocked: true,
          remainingMinutes: lockResult.remainingMinutes,
          message: `Account temporarily locked for 20 minutes due to 5 consecutive failed attempts. Please reset your password or sign in with Google.`,
        });
      }
      return res.status(401).json({
        success: false,
        message: !userRecord
          ? `No registered student account was found with "${inputIdentity}". Please check your email or click Sign Up.`
          : `Incorrect password. ${lockResult.remainingAttempts} attempt(s) remaining before temporary lockout.`,
        field: !userRecord ? "signInIdentifier" : "signInPassword",
      });
    }

    // 🛡️ Reset failed attempt counter upon successful authentication (non-blocking)
    clearFailedAttempts(inputIdentity).catch(() => {});

    // 🛡️ Category 1 Feature 3: Device Fingerprinting & New Login Alert (non-blocking in background)
    const clientFingerprint = req.body?.deviceFingerprint || req.headers["x-client-fingerprint"] || "";
    processLoginDevice(userRecord, req, clientFingerprint).catch(() => {});

    const isMasterAdmin = Boolean(
      (MAIN_ADMIN_EMAIL && inputIdentity === MAIN_ADMIN_EMAIL) ||
      userRecord.isMainAdmin ||
      userRecord.role === "admin"
    );

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : `sid_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;

    const payload = {
      id: docId || "admin-root",
      sid: sessionId,
      email: userRecord.email,
      name: isMasterAdmin ? "Master Administrator" : (userRecord.name || "Academic Member"),
      role: isMasterAdmin ? "admin" : (userRecord.role || "student"),
      isMainAdmin: isMasterAdmin,
      isMasterAdmin: isMasterAdmin,
      college: isMasterAdmin ? (userRecord.college || "Central Academic Administration") : (userRecord.college || "Academic Institute"),
      mobile: userRecord.mobile || "",
      year: isMasterAdmin ? (userRecord.year || "Faculty") : (userRecord.year || ""),
      hasPasskey: Boolean(userRecord.hasPasskey || (userRecord.passkeys && userRecord.passkeys.length > 0)),
      permissions: isMasterAdmin
        ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
        : (userRecord.permissions || ["download_notes", "upload_notes"]),
      v: Number(userRecord.tokenVersion || Date.now()),
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    // 🚀 Background non-blocking operations: sessions, full accurate device specs, login time, and telegram alert
    setImmediate(async () => {
      const { recordActiveSession, normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
      const geo = extractGeoFromRequest(req);
      const normalizedSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || userRecord.deviceSpecs, req);

      try {
        recordActiveSession({
          sessionId,
          userId: docId || "admin-root",
          req,
          tokenVersion: payload.v,
          deviceSpecs: normalizedSpecs,
        }).catch(() => {});
      } catch (_) {}

      if (db && docId) {
        try {
          await db.collection("users").doc(docId).set({
            lastLoginAt: new Date().toISOString(),
            lastIp: geo.ip,
            lastLocation: geo.location || "",
            deviceSpecs: normalizedSpecs,
          }, { merge: true });
        } catch (_) {}
      }

      sendTelegramAuthNotice({
        event: "LOGIN",
        user: {
          id: docId || payload.id,
          role: payload.role,
          name: userRecord.name || "Scholar",
          email: userRecord.email,
          mobile: userRecord.mobile || "N/A",
          college: userRecord.college || "N/A",
          course: userRecord.course || "",
          branch: userRecord.branch || "",
          semester: userRecord.semester || "",
          rollNumber: userRecord.rollNumber || "",
          year: userRecord.year || "N/A",
          authProvider: userRecord.authProvider || "email",
          ip: geo.ip || getClientIp(req),
          location: geo.location,
          isp: geo.isp,
          deviceSpecs: normalizedSpecs,
          userAgent: req.headers["user-agent"],
        },
        photoUrl: null,
        method: isMainAdminAlias ? "Master Admin Credentials" : "Manual Password Login",
        deviceSpecs: normalizedSpecs,
        userAgent: req.headers["user-agent"],
        reqHeaders: req.headers,
      }).catch(() => {});
    });

    return res.json({
      success: true,
      message: "Welcome back!",
      user: payload,
      token,
    });
  } catch (err) {
    console.error("[AUTH] Login error:", err);
    return res.status(500).json({ success: false, message: err.message || "Server error during authentication." });
  }
});

/**
 * POST /api/auth/sync-device
 * Lightweight async device specs telemetry updater — preserves ALL accurate hardware, GPU, OS, display, storage & network fields.
 */
router.post("/sync-device", authenticateToken, async (req, res) => {
  try {
    const { deviceSpecs } = req.body;
    if (deviceSpecs && req.user?.id && db) {
      const { normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
      const normalizedSpecs = normalizeDeviceSpecs(deviceSpecs, req);
      const geo = extractGeoFromRequest(req);

      db.collection("users").doc(req.user.id).set({
        lastIp: geo.ip,
        ...(geo.location ? { lastLocation: geo.location } : {}),
        deviceSpecs: normalizedSpecs,
      }, { merge: true }).catch(() => {});
    }
    return res.json({ success: true });
  } catch (_) {
    return res.json({ success: true });
  }
});

/**
 * POST /api/auth/login-request-otp
 * Verifies email & password, then dispatches 6-digit OTP via Brevo SMTP
 */
router.post("/login-request-otp", authLimiter, async (req, res) => {
  try {
    const { identifier, email, password } = req.body || {};
    let inputIdentity = typeof identifier === "string" && identifier.trim()
      ? identifier.trim().toLowerCase()
      : typeof email === "string" && email.trim()
      ? email.trim().toLowerCase()
      : "";
    const cleanPassword = typeof password === "string" ? password : "";

    if (!inputIdentity || !cleanPassword) {
      return res.status(400).json({
        success: false,
        message: !inputIdentity ? "Email address or username is required." : "Password is required.",
        field: !inputIdentity ? "signInIdentifier" : "signInPassword",
      });
    }

    const isMainAdminAlias = ADMIN_ALIASES.includes(inputIdentity) || inputIdentity === MAIN_ADMIN_EMAIL;
    if (isMainAdminAlias) {
      inputIdentity = MAIN_ADMIN_EMAIL;
    } else {
      if (inputIdentity.includes("@") && !isGmail(inputIdentity)) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid email address (disposable emails are not permitted).",
          field: "signInIdentifier",
        });
      }
    }

    let userRecord = null;
    let docId = null;

    // Check RAM cache
    const cachedUser = ramCache ? ramCache.get(`auth_user_${inputIdentity}`) : null;
    if (cachedUser) {
      userRecord = cachedUser.userRecord;
      docId = cachedUser.docId;
    }

    if (!userRecord && db) {
      try {
        let snap = await db.collection("users").where("email", "==", inputIdentity).limit(1).get();
        if (snap.empty && !inputIdentity.includes("@")) {
          const mobDigits = inputIdentity.replace(/\D/g, "").slice(-10);
          if (mobDigits.length === 10) {
            const mHash = blindIndex(mobDigits);
            snap = await db.collection("users").where("mobileHash", "==", mHash).limit(1).get();
            if (snap.empty) {
              snap = await db.collection("users").where("mobile", "==", mobDigits).limit(1).get();
            }
          }
        }
        if (!snap.empty) {
          userRecord = decryptUserObject(snap.docs[0].data());
          docId = snap.docs[0].id;
          if (ramCache) ramCache.set(`auth_user_${inputIdentity}`, { userRecord, docId }, 300);
        }
      } catch (dbErr) {
        console.warn("[AUTH] DB lookup fallback:", dbErr.message);
      }
    }

    if (userRecord && userRecord.isBlocked && inputIdentity !== MAIN_ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        message: "Your account has been blocked by administrator. Please contact support.",
      });
    }

    if (userRecord && userRecord.role !== "admin" && userRecord.email && isDisposableEmail(userRecord.email)) {
      return res.status(403).json({
        success: false,
        message: "Login Access Denied: Disposable/temporary email accounts are prohibited on Free Study Material.",
      });
    }

    // Verify Password
    let passwordValid = false;
    const trimmedPassword = cleanPassword.trim();
    const envAdminPassword = getAdminPassword();

    if (isMainAdminAlias && envAdminPassword && (password === envAdminPassword || trimmedPassword === envAdminPassword)) {
      passwordValid = true;
    }

    if (!passwordValid && userRecord && userRecord.password) {
      if (userRecord.password.startsWith("$2a$") || userRecord.password.startsWith("$2b$")) {
        passwordValid = (await bcrypt.compare(password, userRecord.password)) || (await bcrypt.compare(trimmedPassword, userRecord.password));
      }
    }

    if (!passwordValid && userRecord && userRecord.passwordHash) {
      if (userRecord.passwordHash.startsWith("$2a$") || userRecord.passwordHash.startsWith("$2b$")) {
        passwordValid = (await bcrypt.compare(password, userRecord.passwordHash)) || (await bcrypt.compare(trimmedPassword, userRecord.passwordHash));
      }
    }

    if (passwordValid && isMainAdminAlias && !userRecord) {
      userRecord = {
        email: MAIN_ADMIN_EMAIL,
        name: "Tech Titan Main Admin",
        role: "admin",
        college: "IIT / Central Academic Administration",
        mobile: "9999999999",
        year: "Faculty",
        permissions: ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"],
      };
    }

    if (!passwordValid) {
      return res.status(401).json({ success: false, message: "Invalid email/username or password." });
    }

    // 🔒 Maintenance Mode Guard: Block regular students from OTP dispatch; allow only Admins & Half-Admins
    const isTargetAdmin = Boolean(
      isMainAdminAlias ||
      (userRecord && (userRecord.role === "admin" || userRecord.role === "half_admin" || userRecord.email === MAIN_ADMIN_EMAIL))
    );
    if (isMaintenanceActive() && !isTargetAdmin) {
      return rejectIfMaintenanceActive(res, "Student authentication is paused during scheduled server maintenance. Only platform administrators are allowed.");
    }

    // Generate 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const targetEmail = userRecord.email || inputIdentity;

    saveOtp("login", targetEmail, otp, {
      userRecord,
      docId,
      inputIdentity,
    });

    // Send email via Brevo SMTP
    let mailResult = null;
    try {
      mailResult = await sendLoginOtpEmail(targetEmail, otp, userRecord.name || "Scholar", userRecord.college || "Academic Institute");
    } catch (mailErr) {
      console.warn("[BREVO-SMTP] Login OTP dispatch warning:", mailErr.message);
    }

    return res.json({
      success: true,
      message: mailResult?.delivered
        ? `A 6-digit verification code has been dispatched to ${targetEmail}.`
        : `A 6-digit verification code has been dispatched to ${targetEmail}. Check your inbox or Telegram bot feed.`,
      email: targetEmail,
    });
  } catch (err) {
    console.error("[AUTH] Login OTP Request error:", err);
    return res.status(500).json({ success: false, message: "Failed to dispatch verification OTP: " + err.message });
  }
});

/**
 * POST /api/auth/login-verify-otp
 * Verifies the 6-digit login OTP and returns session JWT token
 */
router.post("/login-verify-otp", authLimiter, async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (typeof email !== "string" || !email.trim() || typeof otp !== "string" || !otp.trim()) {
      return res.status(400).json({ success: false, message: "Email and OTP code are required." });
    }

    const cleanEmail = email.trim().toLowerCase();
    const verification = verifyOtp("login", cleanEmail, otp.trim());
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.message });
    }

    const { userRecord, docId, inputIdentity } = verification.data;
    if (userRecord?.isBlocked && cleanEmail !== MAIN_ADMIN_EMAIL) {
      return res.status(403).json({ success: false, message: "Your account has been restricted by an administrator." });
    }
    if (db && docId && cleanEmail !== MAIN_ADMIN_EMAIL) {
      try {
        const liveUserSnap = await db.collection("users").doc(docId).get();
        if (liveUserSnap.exists && liveUserSnap.data()?.isBlocked) {
          return res.status(403).json({ success: false, message: "Your account has been restricted by an administrator." });
        }
      } catch (_) {}
    }

    // 🔒 Maintenance Mode Guard: Block regular students from completing OTP login; allow only Admins & Half-Admins
    const isTargetAdmin = Boolean(
      inputIdentity === MAIN_ADMIN_EMAIL ||
      cleanEmail === MAIN_ADMIN_EMAIL ||
      ADMIN_ALIASES.includes(inputIdentity) ||
      (userRecord && (userRecord.role === "admin" || userRecord.role === "half_admin" || userRecord.email === MAIN_ADMIN_EMAIL))
    );
    if (isMaintenanceActive() && !isTargetAdmin) {
      return rejectIfMaintenanceActive(res, "Student authentication is paused during scheduled server maintenance. Only platform administrators are allowed.");
    }

    // Record login activity in user's history (Zero bloated activities in DB)
    if (db && docId) {
      await db.collection("users").doc(docId).update({
        lastLoginAt: new Date().toISOString(),
      }).catch(() => {});
    }

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : `sid_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;

    const payload = {
      id: docId || "admin-root",
      sid: sessionId,
      email: userRecord.email,
      name: userRecord.name || "Academic Member",
      role: inputIdentity === MAIN_ADMIN_EMAIL ? "admin" : (userRecord.role || "student"),
      college: userRecord.college || "Academic Institute",
      mobile: userRecord.mobile || "",
      year: userRecord.year || "",
      permissions: inputIdentity === MAIN_ADMIN_EMAIL
        ? ["all", "manage_notes", "manage_users", "manage_notices", "delete_records"]
        : (userRecord.permissions || ["download_notes", "upload_notes"]),
      v: Number(userRecord.tokenVersion || Date.now()),
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    // 🚀 Track Active Device Session & Save Full Accurate Device Specs
    const { recordActiveSession, normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
    const otpLoginGeo = extractGeoFromRequest(req);
    const otpLoginSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || userRecord.deviceSpecs, req);
    try {
      recordActiveSession({
        sessionId,
        userId: docId || "admin-root",
        req,
        tokenVersion: payload.v,
        deviceSpecs: otpLoginSpecs,
      }).catch(() => {});
      if (db && docId) {
        db.collection("users").doc(docId).set({
          lastLoginAt: new Date().toISOString(),
          lastIp: otpLoginGeo.ip,
          lastLocation: otpLoginGeo.location || "",
          deviceSpecs: otpLoginSpecs,
        }, { merge: true }).catch(() => {});
      }
    } catch (_) {}

    // Send Real-time Telegram Security Notice to Security Bot (Zero latency overhead)
    setImmediate(() => {
      sendTelegramAuthNotice({
        event: "LOGIN",
        user: {
          id: docId || payload.id,
          role: payload.role,
          name: userRecord.name || "Scholar",
          email: userRecord.email,
          mobile: userRecord.mobile || "N/A",
          college: userRecord.college || "N/A",
          course: userRecord.course || "",
          branch: userRecord.branch || "",
          semester: userRecord.semester || "",
          rollNumber: userRecord.rollNumber || "",
          year: userRecord.year || "N/A",
          authProvider: userRecord.authProvider || "email",
          ip: otpLoginGeo.ip || getClientIp(req),
          location: otpLoginGeo.location,
          isp: otpLoginGeo.isp,
          deviceSpecs: otpLoginSpecs,
          userAgent: req.headers["user-agent"],
        },
        photoUrl: null,
        method: "Manual Form (Brevo Email OTP Verified)",
        deviceSpecs: otpLoginSpecs,
        userAgent: req.headers["user-agent"],
        reqHeaders: req.headers,
      }).catch(() => {});
    });

    return res.json({
      success: true,
      message: "Login verified successfully! Welcome back.",
      user: payload,
      token,
    });
  } catch (err) {
    console.error("[AUTH] Login OTP Verify error:", err);
    return res.status(500).json({ success: false, message: "Failed to verify login OTP: " + err.message });
  }
});

/**
 * POST /api/auth/forgot-password-request-otp
 * Verifies email exists in database, then dispatches 6-digit OTP via Brevo SMTP
 */
router.post("/forgot-password-request-otp", authLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    const cleanEmail = (email || "").trim().toLowerCase();

    if (!cleanEmail || !isGmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid registered email address.",
        field: "forgotEmail",
      });
    }

    if (!checkDb(res)) return;

    let snap = null;
    try {
      snap = await db.collection("users").where("email", "==", cleanEmail).limit(1).get();
    } catch (dbErr) {
      console.warn("[AUTH] Database query error:", dbErr.message);
      return res.status(503).json({ success: false, message: "Database temporarily unavailable. Please try again." });
    }

    if (!snap || snap.empty) {
      return res.status(404).json({
        success: false,
        message: "No registered account found with this email address. Please check your spelling or sign up.",
        field: "forgotEmail",
      });
    }

    const userDoc = snap.docs[0];
    const userData = userDoc.data();

    // 🔒 Maintenance Mode Guard: Block regular students from password recovery; allow only Admins
    const isTargetAdmin = Boolean(
      cleanEmail === MAIN_ADMIN_EMAIL ||
      ADMIN_ALIASES.includes(cleanEmail) ||
      userData.role === "admin" ||
      userData.role === "half_admin"
    );
    if (isMaintenanceActive() && !isTargetAdmin) {
      return rejectIfMaintenanceActive(res, "Password recovery is disabled during scheduled maintenance. Only platform administrators are permitted.");
    }

    if (userData.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "This account has been suspended. Please contact administrator.",
      });
    }

    const otp = crypto.randomInt(100000, 999999).toString();

    saveOtp("forgot_password", cleanEmail, otp, {
      userId: userDoc.id,
      userName: userData.name || "Scholar",
      email: cleanEmail,
    });

    // Send email via Brevo HTTPS API / SMTP
    let mailResult = null;
    try {
      mailResult = await sendForgotPasswordOtpEmail(cleanEmail, otp, userData.name || "Scholar", userData.college || "Academic Institute");
    } catch (mailErr) {
      console.warn("[BREVO-SMTP] Forgot Password OTP warning:", mailErr.message);
    }

    return res.json({
      success: true,
      message: mailResult?.delivered
        ? `A password reset code has been dispatched to ${cleanEmail}. Check your inbox or spam folder.`
        : `A password reset code has been dispatched to ${cleanEmail}. Check your inbox or Telegram bot feed.`,
      email: cleanEmail,
    });
  } catch (err) {
    console.error("[AUTH] Forgot Password Request error:", err);
    return res.status(500).json({ success: false, message: "Failed to dispatch recovery code: " + err.message });
  }
});

/**
 * POST /api/auth/forgot-password-verify-otp
 * Verifies the OTP and updates the user's password with a newly hashed one
 */
router.post("/forgot-password-verify-otp", authLimiter, async (req, res) => {
  try {
    const { email, otp, newPassword, mobile } = req.body || {};
    if (typeof email !== "string" || !email.trim() || typeof otp !== "string" || !otp.trim() || typeof newPassword !== "string") {
      return res.status(400).json({ success: false, message: "Email, OTP code, and new password are required." });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: "New password must be at least 6 characters long." });
    }

    const cleanEmail = email.trim().toLowerCase();

    // 🔒 Maintenance Mode Guard: Block regular students from completing password recovery
    const isTargetAdmin = Boolean(
      cleanEmail === MAIN_ADMIN_EMAIL ||
      ADMIN_ALIASES.includes(cleanEmail)
    );
    if (isMaintenanceActive() && !isTargetAdmin) {
      return rejectIfMaintenanceActive(res, "Password recovery is disabled during scheduled maintenance. Only platform administrators are permitted.");
    }

    const verification = verifyOtp("forgot_password", cleanEmail, otp);
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.message });
    }

    const { userId } = verification.data;
    if (!db || !userId) {
      return res.status(503).json({ success: false, message: "Database temporarily unavailable." });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    const newVersion = Date.now();
    setRevokedTokenVersion(userId, newVersion);
    invalidateFastPasswordCache(userId);

    const userDocRef = db.collection("users").doc(userId);
    await userDocRef.update({
      password: hashedPassword,
      passwordHash: hashedPassword,
      tokenVersion: newVersion,
      sessionRevokedAt: newVersion,
      telegramChatId: "",
      telegramBotLastActiveAt: null,
      updatedAt: new Date().toISOString(),
    });
    cacheUserInTurso({ id: userId, email: cleanEmail || undefined, passwordHash: hashedPassword, tokenVersion: newVersion }).catch(() => {});

    const cleanMobile = mobile ? String(mobile).replace(/\D/g, "").slice(-10) : "";
    const targetKey = cleanEmail || cleanMobile;
    if (targetKey) {
      await clearFailedAttempts(targetKey).catch(() => {});
      ramCache.delete(`auth_user_${targetKey}`);
    }

    return res.json({
      success: true,
      message: "Password reset successfully! You can now sign in with your new password.",
    });
  } catch (err) {
    console.error("[AUTH] Forgot Password Verify error:", err);
    return res.status(500).json({ success: false, message: "Failed to reset password: " + err.message });
  }
});

/**
 * POST /api/auth/profile/request-mobile-otp
 * Dispatches a 6-digit verification passcode to user's registered email before allowing mobile number change
 */
router.post("/profile/request-mobile-otp", authLimiter, authenticateToken, async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }
    const { newMobile } = req.body || {};
    if (!newMobile) {
      return res.status(400).json({ success: false, message: "New 10-digit mobile number is required." });
    }

    const cleanMobile = String(newMobile).replace(/\D/g, "").slice(-10);
    if (cleanMobile.length !== 10 || !/^[6-9]\d{9}$/.test(cleanMobile)) {
      return res.status(400).json({ success: false, message: "Please provide a valid Indian 10-digit mobile number starting with 6-9." });
    }

    // Check duplicate mobile across other accounts
    if (db) {
      const mHash = blindIndex(cleanMobile);
      const hashSnap = await db.collection("users").where("mobileHash", "==", mHash).limit(1).get();
      if (!hashSnap.empty && hashSnap.docs[0].id !== req.user.id) {
        return res.status(400).json({ success: false, message: "This mobile number is already registered to another student account." });
      }
      const dupSnap = await db.collection("users").where("mobile", "==", cleanMobile).limit(1).get();
      if (!dupSnap.empty && dupSnap.docs[0].id !== req.user.id) {
        return res.status(400).json({ success: false, message: "This mobile number is already registered to another student account." });
      }
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    pendingProfileMobileOtps.set(req.user.id, {
      userId: req.user.id,
      newMobile: cleanMobile,
      otp,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    try {
      sendTelegramAuthNotice({
        event: "USER_OTP",
        user: {
          name: req.user.name || "Scholar",
          email: req.user.email || "N/A",
          mobile: cleanMobile,
          college: req.user.college || "",
        },
        otp,
        method: "Profile Mobile Verification",
        detail: "Student Mobile Number Update Passcode",
      }).catch(() => {});
    } catch {}

    await sendProfileMobileOtpEmail(req.user.email, otp, cleanMobile, req.user.name || "Scholar");

    return res.json({
      success: true,
      message: `Verification passcode dispatched to your registered email (${req.user.email}).`,
    });
  } catch (err) {
    console.error("[AUTH] Profile mobile OTP error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * PUT /api/auth/profile
 * Allows any logged-in user to update their own profile details.
 * If Mobile Number is changed, requires valid Email verification OTP!
 */
router.put("/profile", authenticateToken, async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }

    const { name, username, photoUrl, mobile, college, year, otp } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: "Full Name is required." });
    }

    if (!checkDb(res)) return;

    const isAdmin = req.user.id === "admin-root" || req.user.role === "admin" || (req.user.email && req.user.email.toLowerCase() === MAIN_ADMIN_EMAIL);

    // 🛡️ RESERVED NAMES SHIELD: Strictly prevent non-admins from claiming admin or platform names
    const RESERVED_NAMES = [
      "admin", "administrator", "root", "staff", "mod", "moderator",
      "fsm", "freestudymaterial", "fsmadmin", "fsm_admin", "official", "support",
      "helpdesk", "system", "security", "owner", "superuser", "founder",
      "coreconcepts", "bot", "ai", "team", "securitybot", "fsmchat"
    ];

    const cleanUsername = (username || "").trim().toLowerCase().replace(/^@/, "").replace(/[^a-z0-9_.]/g, "");
    const cleanName = name.trim();

    if (!isAdmin) {
      const normalizedName = cleanName.toLowerCase().replace(/[^a-z0-9]/g, "");
      const normalizedUser = cleanUsername.replace(/[^a-z0-9]/g, "");

      const hasReservedInName = RESERVED_NAMES.some((res) => normalizedName.includes(res));
      const hasReservedInUser = cleanUsername && RESERVED_NAMES.some((res) => normalizedUser.includes(res));

      if (hasReservedInName || hasReservedInUser) {
        return res.status(400).json({
          success: false,
          message: "Reserved keyword detected: Display names and usernames cannot contain administrative titles (Admin, FSM, Official, System, Staff, Support, Moderator). Please choose an academic nickname.",
        });
      }
    }

    if (req.user.id === "admin-root") {
      return res.json({
        success: true,
        message: "Master Admin profile active.",
        user: { ...req.user, name: cleanName, username: cleanUsername || "admin", photoUrl, mobile, college, year },
      });
    }

    const userDocRef = db.collection("users").doc(req.user.id);
    const snap = await userDocRef.get();
    if (!snap.exists) {
      return res.status(404).json({ success: false, message: "User account not found." });
    }

    // Check unique username if user provided or changed it
    if (cleanUsername) {
      const existingUserSnap = await db.collection("users").where("username", "==", cleanUsername).limit(1).get();
      if (!existingUserSnap.empty && existingUserSnap.docs[0].id !== req.user.id) {
        return res.status(400).json({
          success: false,
          message: `The username "@${cleanUsername}" is already taken by another student. Please pick a unique handle.`,
        });
      }
    }

    const existingData = decryptUserObject(snap.data());
    const oldMobile = (existingData.mobile || "").trim();
    const cleanNewMobile = (mobile || "").replace(/\D/g, "").slice(-10);

    // If mobile number has changed, strictly enforce OTP verification!
    if (cleanNewMobile && cleanNewMobile !== oldMobile) {
      const pendingRecord = pendingProfileMobileOtps.get(req.user.id);
      const inputOtp = (otp || "").trim();

      if (!inputOtp) {
        return res.status(400).json({
          success: false,
          requireOtp: true,
          message: "Mobile number change requires Email verification OTP. Please click 'Send Verification OTP' to verify this change.",
        });
      }

      if (!pendingRecord || Date.now() > pendingRecord.expiresAt) {
        pendingProfileMobileOtps.delete(req.user.id);
        return res.status(400).json({
          success: false,
          requireOtp: true,
          message: "Verification OTP session has expired. Please request a fresh OTP.",
        });
      }

      pendingRecord.attempts = (pendingRecord.attempts || 0) + 1;
      if (pendingRecord.attempts > 5) {
        pendingProfileMobileOtps.delete(req.user.id);
        return res.status(429).json({
          success: false,
          requireOtp: true,
          message: "Too many incorrect OTP attempts. Please request a fresh verification code.",
        });
      }

      let otpMatches = false;
      const storedOtpStr = String(pendingRecord.otp || "");
      if (inputOtp.length === storedOtpStr.length && storedOtpStr.length > 0) {
        try {
          otpMatches = crypto.timingSafeEqual(Buffer.from(inputOtp), Buffer.from(storedOtpStr));
        } catch (_) {
          otpMatches = false;
        }
      }

      if (pendingRecord.newMobile !== cleanNewMobile || !otpMatches) {
        return res.status(400).json({
          success: false,
          requireOtp: true,
          message: "Invalid 6-digit verification code. Please check your registered email.",
        });
      }

      // Validated! Clear pending OTP session
      pendingProfileMobileOtps.delete(req.user.id);

      // Send real-time audit alert to Telegram Security Bot
      sendTelegramAuthNotice({
        event: "PROFILE_UPDATE",
        user: {
          name: cleanName,
          email: req.user.email,
          oldMobile: oldMobile || "None",
          newMobile: cleanNewMobile,
          college: (college || existingData.college || "").trim(),
          year: (year || existingData.year || "").trim(),
        },
        photoUrl: null,
        method: "Email OTP Re-Verified",
      }).catch(() => {});
    }

    const finalPlainMobile = cleanNewMobile || oldMobile;
    const updateData = {
      name: cleanName,
      username: cleanUsername || existingData.username || "",
      mobile: finalPlainMobile ? encrypt(finalPlainMobile) : "",
      mobileHash: finalPlainMobile ? blindIndex(finalPlainMobile) : "",
      plainMobile: "",
      college: (college || "").trim(),
      year: (year || "Not Specified").trim(),
      updatedAt: new Date().toISOString(),
    };

    // 📸 DP HISTORY: Preserve previous avatars so all versions are audited in private chat reports
    if (photoUrl !== undefined && photoUrl !== existingData.photoUrl) {
      const safePhoto = typeof photoUrl === "string" ? photoUrl.trim() : "";
      if (safePhoto && !/^(\/api\/chat\/media\/|https:\/\/)/i.test(safePhoto)) {
        return res.status(400).json({ success: false, message: "Invalid avatar URL format." });
      }
      const avatarHistory = Array.isArray(existingData.avatarHistory) ? [...existingData.avatarHistory] : [];
      if (existingData.photoUrl) {
        avatarHistory.push({
          photoUrl: existingData.photoUrl,
          changedAt: new Date().toISOString(),
        });
      }
      updateData.photoUrl = safePhoto;
      updateData.avatarHistory = avatarHistory;
    }

    await userDocRef.update(updateData);

    const updatedUser = {
      ...req.user,
      ...updateData,
      mobile: finalPlainMobile,
    };

    // Refresh RAM & Turso caches immediately so Admin Panel & Telegram never serve stale mobile numbers
    try {
      const emailKey = (req.user.email || existingData.email || "").toLowerCase().trim();
      if (ramCache && emailKey) {
        ramCache.set(`auth_user_${emailKey}`, { userRecord: { ...existingData, ...updateData, mobile: finalPlainMobile }, docId: req.user.id }, 86400);
      }
      cacheUserInTurso({ ...existingData, ...updateData, id: req.user.id, email: emailKey, mobile: updateData.mobile }).catch(() => {});
    } catch (_) {}

    return res.json({
      success: true,
      message: "Profile details updated successfully!",
      user: updatedUser,
    });
  } catch (err) {
    console.error("[AUTH] Profile update error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * PUT /api/auth/change-password
 * Allows any logged-in user to change their account password
 */
router.put("/change-password", authenticateToken, authLimiter, async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ success: false, message: "Authentication required." });
    }

    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: "Current password and new password are required." });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: "New password must be at least 6 characters long." });
    }

    if (!checkDb(res)) return;

    if (req.user.id === "admin-root") {
      return res.json({ success: true, message: "Master admin password updated in session." });
    }

    const userDocRef = db.collection("users").doc(req.user.id);
    const snap = await userDocRef.get();
    if (!snap.exists) {
      return res.status(404).json({ success: false, message: "User account not found." });
    }

    const userData = snap.data();
    let isCurrentValid = false;

    if (userData.password) {
      if (userData.password.startsWith("$2a$") || userData.password.startsWith("$2b$")) {
        isCurrentValid = await bcrypt.compare(currentPassword, userData.password);
      }
    }

    if (!isCurrentValid) {
      return res.status(401).json({ success: false, message: "Current password is incorrect." });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedNewPassword = await bcrypt.hash(newPassword, salt);

    const newVersion = Date.now();
    setRevokedTokenVersion(req.user.id, newVersion);
    invalidateFastPasswordCache(req.user.id);

    await userDocRef.update({
      password: hashedNewPassword,
      tokenVersion: newVersion,
      sessionRevokedAt: newVersion,
      updatedAt: new Date().toISOString(),
    });

    // Re-issue fresh token for CURRENT device with newVersion so current session stays active
    const freshToken = signReissuedAuthToken(req.user, newVersion);
    setAuthCookie(res, req, freshToken);

    // 📜 Record Password Change Security Event (Auto-capped at 15)
    try {
      const { recordSecurityActivity } = require("../services/studentSessionService");
      recordSecurityActivity(req.user.id, {
        action: "PASSWORD_CHANGED",
        details: "Account password changed successfully",
        req,
      }).catch(() => {});
    } catch (_) {}

    return res.json({
      success: true,
      message: "Password changed successfully!",
    });
  } catch (err) {
    console.error("[AUTH] Password change error:", err);
    return res.status(500).json({ success: false, message: err.message });
  }
});

// Logout Notification Deduplication Lock (Prevents duplicate alerts within 15 seconds)
const recentLogoutNotices = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, exp] of recentLogoutNotices.entries()) {
    if (now > exp) recentLogoutNotices.delete(k);
  }
}, 30000);

/**
 * POST /api/auth/logout
 */
router.post("/logout", authenticateToken, async (req, res) => {
  try {
    const activeUser = req.user || req.body?.user;
    const userIdentifier = (activeUser?.email || activeUser?.id || "").toLowerCase().trim();

    // 🔒 Maintenance Mode Guard: Block regular students from logout operations; allow only Admins & Half-Admins
    const isRequesterAdmin = Boolean(
      activeUser && (
        activeUser.email === MAIN_ADMIN_EMAIL ||
        ADMIN_ALIASES.includes((activeUser.email || "").toLowerCase().trim()) ||
        activeUser.role === "admin" ||
        activeUser.role === "half_admin"
      )
    );
    if (isMaintenanceActive() && !isRequesterAdmin) {
      clearAuthCookie(res, req);
      return rejectIfMaintenanceActive(res, "Platform logout and student session operations are restricted during scheduled maintenance. Only platform administrators are permitted.");
    }

    const logoutReason = req.body?.reason || req.body?.method || "Manual Session Logout";
    const isAutoLogout =
      String(logoutReason).toLowerCase().includes("inactivity") ||
      String(logoutReason).toLowerCase().includes("30 min");

    // Deduplication Lock: Prevent duplicate logout alerts within 15 seconds for the same user
    let shouldSendTelegramNotice = false;
    if (userIdentifier) {
      const existingExp = recentLogoutNotices.get(userIdentifier);
      if (!existingExp || Date.now() > existingExp) {
        recentLogoutNotices.set(userIdentifier, Date.now() + 15000); // 15-second debounce window
        shouldSendTelegramNotice = true;
      } else {
        console.log(`[LOGOUT-NOTICE] ⚡ Suppressed duplicate logout alert for ${userIdentifier} (within 15s debounce window)`);
      }
    } else if (activeUser) {
      shouldSendTelegramNotice = true;
    }

    if (activeUser && shouldSendTelegramNotice) {
      setImmediate(async () => {
        let fullUser = { ...activeUser };
        let isNewStudent = false;

        if (db && activeUser.email && activeUser.email !== "N/A") {
          try {
            const uSnap = await db.collection("users").where("email", "==", activeUser.email.toLowerCase().trim()).limit(1).get();
            if (!uSnap.empty) {
              const uData = decryptUserObject(uSnap.docs[0].data());
              fullUser.id = fullUser.id || uSnap.docs[0].id;
              fullUser.role = uData.role || fullUser.role || "student";
              fullUser.name = fullUser.name || uData.name;
              fullUser.mobile = resolveReadableMobile(uData, "") || resolveReadableMobile(fullUser, "") || fullUser.mobile;
              fullUser.college = uData.college || fullUser.college;
              fullUser.course = uData.course || fullUser.course || "";
              fullUser.branch = uData.branch || uData.department || fullUser.branch || "";
              fullUser.semester = uData.semester || fullUser.semester || "";
              fullUser.rollNumber = uData.rollNumber || uData.rollNo || fullUser.rollNumber || "";
              fullUser.year = uData.year || fullUser.year;
              fullUser.authProvider = uData.authProvider || fullUser.authProvider || "email";
              fullUser.passkeysCount = Array.isArray(uData.passkeys) ? uData.passkeys.length : 0;
              fullUser.telegramName = uData.telegramName || fullUser.telegramName || "";
              fullUser.telegramDetails = uData.telegramDetails || fullUser.telegramDetails || null;
              fullUser.deviceSpecs = fullUser.deviceSpecs || uData.deviceSpecs || null;
              fullUser.createdAt = uData.createdAt || fullUser.createdAt || null;

              // Check if user registered within last 24 hours
              if (uData.createdAt) {
                const createdTime = new Date(uData.createdAt).getTime();
                if (Date.now() - createdTime < 24 * 60 * 60 * 1000) {
                  isNewStudent = true;
                }
              }
            }
          } catch (fetchErr) {
            console.warn("[LOGOUT-NOTICE] User detail lookup notice:", fetchErr.message);
          }
        }

        const studentBadge = isNewStudent ? "🟢 Newly Registered Student" : "Student Scholar";
        const detailMessage = isAutoLogout
          ? `Auto-Logout Triggered: No user activity detected for 30 consecutive minutes. Student (${studentBadge}) session safely terminated.`
          : `Student (${studentBadge}) manually clicked Logout to end session safely from web dashboard.`;

        // Send Real-time Telegram Security Notice to FSM Bot & Security Topics
        const { normalizeDeviceSpecs, extractGeoFromRequest } = require("../services/studentSessionService");
        const logoutGeo = extractGeoFromRequest(req);
        const logoutSpecs = normalizeDeviceSpecs(req.body?.deviceSpecs || fullUser.deviceSpecs, req);
        sendTelegramAuthNotice({
          event: "LOGOUT",
          user: {
            id: fullUser.id || req.user?.id || "",
            role: fullUser.role || req.user?.role || "student",
            name: fullUser.name || "Scholar",
            email: fullUser.email || "N/A",
            mobile: fullUser.mobile || "N/A",
            college: fullUser.college || "N/A",
            course: fullUser.course || "",
            branch: fullUser.branch || "",
            semester: fullUser.semester || "",
            rollNumber: fullUser.rollNumber || "",
            year: fullUser.year || "N/A",
            authProvider: fullUser.authProvider || "",
            passkeysCount: fullUser.passkeysCount,
            telegramName: fullUser.telegramName || "",
            telegramDetails: fullUser.telegramDetails || null,
            ip: logoutGeo.ip || getClientIp(req),
            location: logoutGeo.location,
            isp: logoutGeo.isp,
            deviceSpecs: logoutSpecs,
            userAgent: req.headers["user-agent"],
          },
          photoUrl: null,
          method: isAutoLogout ? "Auto-Logout (30 Min Inactivity)" : "Manual User Action (Logout Button)",
          detail: detailMessage,
          deviceSpecs: logoutSpecs,
          userAgent: req.headers["user-agent"],
          reqHeaders: req.headers,
        }).catch((err) => console.warn("[LOGOUT-NOTICE] Telegram dispatch notice:", err.message));
      });
    }

    if (req.user && req.user.id) {
      try {
        const { terminateSingleSession, clearUserLivePresence } = require("../services/studentSessionService");
        clearUserLivePresence(req.user.id, req.user.email);
        if (req.user.sid) {
          terminateSingleSession(req.user.id, req.user.sid, "Manual Logout").catch(() => {});
        }
      } catch (_) {}
    }


    clearAuthCookie(res, req);
    return res.json({
      success: true,
      message: isAutoLogout ? "Session safely closed due to 30 minutes of inactivity." : "Logged out successfully.",
    });
  } catch (err) {
    clearAuthCookie(res, req);
    return res.json({ success: true });
  }
});

/**
 * GET /api/auth/me
 */
router.get("/me", authenticateToken, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!req.user) {
    return res.status(401).json({ success: false, message: "Not authenticated" });
  }

  // Prefer the exact JWT verified by authenticateToken so an expired Authorization header
  // never shadows a valid httpOnly cookie session when syncing tokens back to the client
  const activeBearer =
    req.verifiedToken ||
    req.cookies?.fsm_token ||
    req.cookies?.fsm_admin_token ||
    req.cookies?.admin_token ||
    req.cookies?.vault_token ||
    req.cookies?.token ||
    (req.headers?.["authorization"] || "").replace(/^Bearer\s+/i, "").trim() ||
    null;

  // Keep httpOnly cookie aligned when authenticated via a fresher Bearer token
  if (activeBearer && req.cookies?.fsm_token !== activeBearer) {
    try {
      setAuthCookie(res, req, activeBearer);
    } catch (_) {}
  }

  if (db && req.user.id && req.user.id !== "admin-root") {
    const snap = await db.collection("users").doc(req.user.id).get().catch(() => null);
    if (snap && snap.exists) {
      const data = decryptUserObject(snap.data());
      return res.json({
        success: true,
        ...(activeBearer ? { token: activeBearer } : {}),
        user: {
          id: req.user.id,
          name: data.name,
          email: data.email,
          mobile: data.mobile,
          college: data.college,
          year: data.year,
          role: data.email === MAIN_ADMIN_EMAIL ? "admin" : data.role,
          permissions: data.permissions || [],
          allowedTabs: Array.isArray(data.allowedTabs) ? data.allowedTabs : [],
          isBlocked: data.isBlocked || false,
          canDownloadNotes: Boolean(data.canDownloadNotes === true),
          hasPasskey: Boolean(data.hasPasskey || (data.passkeys && data.passkeys.length > 0)),
        },
      });
    }
  }

  return res.json({
    success: true,
    ...(activeBearer ? { token: activeBearer } : {}),
    user: req.user,
  });
});


/**
 * 🛡️ Category 1 Feature 4: Multi-Device Session Invalidation
 * POST /api/auth/logout-all-devices
 * Bumps user's tokenVersion in Firestore and server cache, invalidating all active JWTs and Turso sessions.
 */
router.post("/logout-all-devices", authenticateToken, async (req, res) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    const newVersion = Date.now();
    setRevokedTokenVersion(req.user.id, newVersion);

    // Revoke all sessions in Firestore & clear live presence immediately
    try {
      const { terminateAllUserSessions, clearUserLivePresence } = require("../services/studentSessionService");
      clearUserLivePresence(req.user.id, req.user.email);
      await terminateAllUserSessions(req.user.id);
    } catch (_) {}

    if (db && req.user.id !== "admin-root") {
      await db.collection("users").doc(req.user.id).update({
        tokenVersion: newVersion,
        sessionRevokedAt: Date.now(),
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    clearAuthCookie(res, req);
    return res.json({
      success: true,
      message: "Successfully logged out from all devices. All other active sessions have been revoked.",
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Failed to invalidate sessions: " + err.message });
  }
});

/**
 * 📱 GET /api/auth/active-sessions
 * Returns all active devices / sessions for current user from Firestore
 */
router.get("/active-sessions", authenticateToken, async (req, res) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    const { getUserActiveSessions } = require("../services/studentSessionService");
    const sessions = await getUserActiveSessions(req.user.id, req.user.sid || "");
    return res.json({ success: true, sessions });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Failed to fetch active sessions: " + err.message });
  }
});

/**
 * 📱 POST /api/auth/terminate-session
 * Terminate a single specific device session (supports terminating remote device OR current device!)
 */
router.post("/terminate-session", authenticateToken, async (req, res) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  const { sessionId } = req.body;
  if (!sessionId) {
    return res.status(400).json({ success: false, message: "Session ID required." });
  }
  try {
    const { terminateSingleSession } = require("../services/studentSessionService");
    const isCurrentDevice = Boolean(req.user.sid && req.user.sid === sessionId);
    const ua = req.headers["user-agent"] || "";
    const deviceLabel = /Mobile/i.test(ua) ? "Phone" : "Computer";
    const success = await terminateSingleSession(req.user.id, sessionId, isCurrentDevice ? `this current ${deviceLabel}` : `remote ${deviceLabel}`);
    if (isCurrentDevice) {
      clearAuthCookie(res, req);
    }
    return res.json({
      success,
      isCurrentDevice,
      message: success
        ? (isCurrentDevice ? "Current device session logged out." : "Device session terminated successfully.")
        : "Session not found.",
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Failed to terminate session: " + err.message });
  }
});

/**
 * 📱 POST /api/auth/terminate-other-sessions
 * Terminate all other devices while KEEPING current device logged in!
 */
router.post("/terminate-other-sessions", authenticateToken, async (req, res) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    const { terminateAllOtherSessions } = require("../services/studentSessionService");
    const success = await terminateAllOtherSessions(req.user.id, req.user.sid || "");

    // Also bump tokenVersion so older JWT tokens without sid are rejected
    const newVersion = Date.now();
    setRevokedTokenVersion(req.user.id, newVersion);

    // Re-issue cookie for THIS device with newVersion
    const freshToken = signReissuedAuthToken(req.user, newVersion);
    setAuthCookie(res, req, freshToken);

    // 📜 Record Password Change Security Event (Auto-capped at 15)
    try {
      const { recordSecurityActivity } = require("../services/studentSessionService");
      recordSecurityActivity(req.user.id, {
        action: "PASSWORD_CHANGED",
        details: "Account password changed successfully",
        req,
      }).catch(() => {});
    } catch (_) {}

    if (db && req.user.id !== "admin-root") {
      db.collection("users").doc(req.user.id).update({
        tokenVersion: newVersion,
        sessionRevokedAt: Date.now(),
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }

    return res.json({
      success,
      message: "All other devices logged out successfully. You remain logged in on this device.",
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Failed to terminate other sessions: " + err.message });
  }
});

/**
 * 📜 GET /api/auth/recent-activity
 * Returns last 15 security & login activity updates from Firestore (Rolling Auto-Delete)
 */
router.get("/recent-activity", authenticateToken, async (req, res) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    const { getUserSecurityLogs } = require("../services/studentSessionService");
    const logs = await getUserSecurityLogs(req.user.id, 15);
    return res.json({ success: true, logs });
  } catch (err) {
    return res.status(500).json({ success: false, message: "Failed to fetch security activity: " + err.message });
  }
});

/**
 * 📖 POST /api/auth/record-activity
 * Records note reads, views, downloads, or searches to the student's Academic Audit Trail.
 * Non-blocking, in-memory throttled, strictly 0 server load.
 */
router.post("/record-activity", authenticateToken, async (req, res) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    const { recordStudentAcademicActivity } = require("../services/studentSessionService");
    const body = req.body || {};

    // Support batch sync of recent note reads (e.g. on profile sync)
    if (Array.isArray(body.notes)) {
      for (const n of body.notes.slice(0, 5)) {
        if (n && (n.id || n.title)) {
          recordStudentAcademicActivity(req.user.id, {
            type: "view",
            noteId: n.id,
            noteTitle: n.title,
            subject: n.subject,
            branch: n.branch,
            course: n.course,
          }).catch(() => {});
        }
      }
    } else {
      const { type, action, noteId, noteTitle, subject, course, branch, page, detail, fileSize } = body;
      recordStudentAcademicActivity(req.user.id, {
        type: type || "view",
        action,
        noteId,
        noteTitle,
        subject,
        course,
        branch,
        page,
        detail,
        fileSize,
      }).catch(() => {});
    }

    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 🟢 POST /api/auth/heartbeat
 * Lightweight student presence heartbeat (sub-1ms, zero DB writes)
 * Keeps live online status active while student has site open
 */
router.post("/heartbeat", authenticateToken, (req, res) => {
  try {
    if (req.user?.id) {
      const { recordUserLivePresence, extractClientIp } = require("../services/studentSessionService");
      recordUserLivePresence(req.user.id, {
        ip: typeof extractClientIp === "function" ? extractClientIp(req) : req.ip,
        email: req.user.email,
        name: req.user.name,
        role: req.user.role,
      });
    }
    return res.json({ success: true, online: Boolean(req.user?.id) });
  } catch (_) {
    return res.json({ success: true, online: false });
  }
});

/**
 * ☁️ GET /api/auth/study-sync
 * Fetch lightweight Bookmarks, Revised status & Reading Progress for cross-device restore
 */
router.get("/study-sync", authenticateToken, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!req.user?.id) {
    return res.status(401).json({ success: false, message: "Not authenticated" });
  }
  if (!db || req.user.id === "admin-root") {
    return res.json({ success: true, studySync: null });
  }
  try {
    const snap = await db.collection("users").doc(req.user.id).get();
    const data = snap && snap.exists ? snap.data() : null;
    return res.json({ success: true, studySync: data?.studySync || null });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * ☁️ PUT /api/auth/study-sync
 * Save lightweight Bookmarks, Revised status & Reading Progress to user's account
 */
router.put("/study-sync", authenticateToken, async (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({ success: false, message: "Not authenticated" });
  }
  if (!db || req.user.id === "admin-root") {
    return res.json({ success: true, studySync: null });
  }
  try {
    const body = req.body || {};
    const bookmarkedIds = Array.isArray(body.bookmarkedIds)
      ? [...new Set(body.bookmarkedIds.map((v) => String(v || "").slice(0, 128)).filter(Boolean))].slice(0, 500)
      : [];
    const revisedIds = Array.isArray(body.revisedIds)
      ? [...new Set(body.revisedIds.map((v) => String(v || "").slice(0, 128)).filter(Boolean))].slice(0, 500)
      : [];
    const readingProgress = Array.isArray(body.readingProgress)
      ? body.readingProgress
          .filter((p) => p && p.noteId && Number.isFinite(Number(p.lastPage)) && Number(p.lastPage) >= 1)
          .slice(0, 500)
          .map((p) => ({
            noteId: String(p.noteId).slice(0, 128),
            lastPage: Math.max(1, Math.floor(Number(p.lastPage))),
            numPages: Math.max(0, Math.floor(Number(p.numPages) || 0)),
            updatedAt: String(p.updatedAt || new Date().toISOString()).slice(0, 64),
          }))
      : [];

    const studySync = {
      version: 1,
      updatedAt: new Date().toISOString(),
      bookmarkedIds,
      revisedIds,
      readingProgress,
    };

    await db.collection("users").doc(req.user.id).set({ studySync }, { merge: true });
    return res.json({ success: true, studySync });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
