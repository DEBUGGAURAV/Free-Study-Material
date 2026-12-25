/**
 * Dedicated Security & Authentication Telegram Bot Engine (@fsm_security_otp_bot)
 * Handles:
 * 1. Instant Registration Passcode generation & delivery
 * 2. Automatic Telegram ID / Name capture: User Name (${inputName} (${tgName}))
 * 3. 2-Step Password Recovery: Verifies Mobile Number first, then verifies Email address
 * 4. Zero Brevo Email consumption (protects monthly transactional quota)
 */

const crypto = require("crypto");
const { db } = require("../firebase");

const botToken = (process.env.TELEGRAM_OTP_BOT_TOKEN || "").trim();
const BOT_USERNAME = "fsm_security_otp_bot";

// Shared In-Memory Stores
// Key: regToken or mobile or email
const pendingRegistrations = new Map();

// Key: resetToken or mobile or email
const pendingPasswordResets = new Map();

// Key: Telegram chat_id -> { action, mobile, email, expiresAt }
const userBotStates = new Map();

// 🛡️ Zero-Duplicate & Anti-Double-Dispatch Protection Engine
const processedUpdateIds = new Set();
const recentDetailsSentTimestamps = new Map(); // `${chatId}_${token}` -> timestamp
const recentOtpSentTimestamps = new Map();     // `${chatId}_${token}` -> timestamp

// Periodic 10-minute sweep to prune tracking maps and prevent long-term memory leaks
setInterval(() => {
  const now = Date.now();
  for (const [k, ts] of recentDetailsSentTimestamps.entries()) {
    if (now - ts > 30 * 60 * 1000) recentDetailsSentTimestamps.delete(k);
  }
  for (const [k, ts] of recentOtpSentTimestamps.entries()) {
    if (now - ts > 30 * 60 * 1000) recentOtpSentTimestamps.delete(k);
  }
  for (const [k, entry] of pendingRegistrations.entries()) {
    const exp = Number(entry?.expiresAt || 0);
    const created = Number(entry?.createdAt || 0);
    if ((exp && now > exp + 10 * 60 * 1000) || (created && now - created > 60 * 60 * 1000)) {
      pendingRegistrations.delete(k);
    }
  }
  for (const [k, entry] of pendingPasswordResets.entries()) {
    const exp = Number(entry?.expiresAt || 0);
    const created = Number(entry?.createdAt || 0);
    if ((exp && now > exp + 10 * 60 * 1000) || (created && now - created > 60 * 60 * 1000)) {
      pendingPasswordResets.delete(k);
    }
  }
  for (const [k, st] of userBotStates.entries()) {
    if (st?.expiresAt && now > st.expiresAt + 10 * 60 * 1000) userBotStates.delete(k);
  }
  if (processedUpdateIds.size > 2000) {
    const arr = Array.from(processedUpdateIds).slice(-1000);
    processedUpdateIds.clear();
    arr.forEach((id) => processedUpdateIds.add(id));
  }
}, 10 * 60 * 1000).unref();

/**
 * Distributed multi-instance lock using Firestore to ensure only 1 server instance
 * dispatches messages to Telegram (prevents duplicates when Render + Localhost or multi-workers run)
 */
async function acquireDistributedLock(lockKey, ttlMs = 20000) {
  if (!db) return true;
  try {
    const lockRef = db.collection("telegram_bot_locks").doc(lockKey);
    const now = Date.now();
    const result = await db.runTransaction(async (t) => {
      const snap = await t.get(lockRef);
      if (snap.exists) {
        const data = snap.data();
        if (data && data.timestamp && (now - data.timestamp < ttlMs)) {
          return false; // Active lock held by another instance!
        }
      }
      t.set(lockRef, { timestamp: now, key: lockKey, expiresAt: now + ttlMs });
      return true;
    });
    return result;
  } catch (err) {
    console.warn(`[DISTRIBUTED-LOCK] Lock check notice: ${err.message}`);
    return true; // fail-open so message is delivered if DB check errors
  }
}

const { getSiteUrl } = require("../config/siteConfig");


// Runtime Security Bot Controls (Single Document Commit Pattern to prevent database bloat)
let botSettings = {
  enableOtp: true,             // Deliver OTP via bot
  enableRegisterNotice: true,  // 🟢 Alert on new student registration
  enableLoginNotice: true,     // 🔐 Alert on student login
  enableLogoutNotice: true,    // 🚪 Alert on student logout
  enableSecurityNotice: true,  // 🚨 Alert on profile updates & security events
  enableOtpAuditNotice: true,  // 🔑 Alert on OTP dispatches (Audit only)
  enableUserOtpNotice: true,   // 🔑 Real-time Live OTP Passcode Feed for Admin manual assistance
  enableNoteUploadNotice: true,    // 📤 Alert on note upload (notice only, zero PDF file sent)
  enableNoteDownloadNotice: true,  // 📥 Alert on note download (full student & note details)
  enableAccountPurgeNotice: true,  // 🗑️ Alert on 90-day inactive account auto-purge
  topicGroupChatId: process.env.TELEGRAM_TOPIC_GROUP_ID || "",        // Supergroup chat ID (e.g. -100...)
  topics: {
    newRegistration: process.env.TELEGRAM_TOPIC_REGISTRATION || "2",       // 🟢 Topic ID for New Registrations
    logins: process.env.TELEGRAM_TOPIC_LOGIN || "3",                // 🔐 Topic ID for Logins
    logouts: process.env.TELEGRAM_TOPIC_LOGOUT || "5",               // 🚪 Topic ID for Logouts
    securityUpdates: process.env.TELEGRAM_TOPIC_SECURITY || "6",     // 🚨 Topic ID strictly for Security & Profile Updates (Topic 6)
    otpAudit: process.env.TELEGRAM_TOPIC_OTP_AUDIT || "70",            // 🔑 Topic ID for OTP Audit Logs (Dedicated non-colliding fallback)
    notesActivity: process.env.TELEGRAM_TOPIC_NOTES || "8",         // 📚 Topic ID for Notes Activity (Uploads)
    downloadManager: process.env.TELEGRAM_TOPIC_DOWNLOAD_MANAGER || "8", // 📥 Topic ID for Notes Downloads (https://t.me/c/3943130538/8)
    userOtp: process.env.TELEGRAM_TOPIC_USER_OTP || "55",               // 🔑 Topic ID for Live Student OTP Feed
    accountPurge: process.env.TELEGRAM_TOPIC_PURGE || "59",          // 🗑️ Topic ID for 90-Day Inactive Account Purges
  },
  updatedAt: new Date().toISOString(),
};

function getBotSettings() {
  return { ...botSettings };
}

async function updateBotSettings(newSettings) {
  botSettings = {
    ...botSettings,
    ...newSettings,
    topics: {
      ...botSettings.topics,
      ...(newSettings.topics || {}),
    },
    updatedAt: new Date().toISOString(),
  };

  // Commit to a single document in Firestore to prevent database bloat!
  if (db) {
    try {
      await db.collection("settings").doc("security_bot").set(botSettings, { merge: true });
      console.log("[SECURITY BOT] Settings committed to database doc settings/security_bot:", botSettings);
    } catch (err) {
      console.warn("[SECURITY BOT] Failed to commit settings to database:", err.message);
    }
  }

  return botSettings;
}

async function loadBotSettings() {
  if (!db) return botSettings;
  try {
    const doc = await db.collection("settings").doc("security_bot").get();
    if (doc.exists) {
      const data = doc.data();
      botSettings = {
        enableOtp: typeof data.enableOtp === "boolean" ? data.enableOtp : true,
        enableRegisterNotice: typeof data.enableRegisterNotice === "boolean" ? data.enableRegisterNotice : true,
        enableLoginNotice: typeof data.enableLoginNotice === "boolean" ? data.enableLoginNotice : true,
        enableLogoutNotice: typeof data.enableLogoutNotice === "boolean" ? data.enableLogoutNotice : true,
        enableSecurityNotice: typeof data.enableSecurityNotice === "boolean" ? data.enableSecurityNotice : true,
        enableOtpAuditNotice: typeof data.enableOtpAuditNotice === "boolean" ? data.enableOtpAuditNotice : true,
        enableUserOtpNotice: typeof data.enableUserOtpNotice === "boolean" ? data.enableUserOtpNotice : true,
        enableNoteUploadNotice: typeof data.enableNoteUploadNotice === "boolean" ? data.enableNoteUploadNotice : true,
        enableNoteDownloadNotice: typeof data.enableNoteDownloadNotice === "boolean" ? data.enableNoteDownloadNotice : true,
        enableAccountPurgeNotice: typeof data.enableAccountPurgeNotice === "boolean" ? data.enableAccountPurgeNotice : true,
        topicGroupChatId: data.topicGroupChatId || "",
        topics: {
          newRegistration: data.topics?.newRegistration || "",
          logins: data.topics?.logins || "",
          logouts: data.topics?.logouts || "",
          securityUpdates: data.topics?.securityUpdates || "",
          otpAudit: data.topics?.otpAudit || "",
          notesActivity: data.topics?.notesActivity || "",
          userOtp: data.topics?.userOtp || "",
          accountPurge: data.topics?.accountPurge || "",
        },
        updatedAt: data.updatedAt || new Date().toISOString(),
      };
      console.log("[SECURITY BOT] Loaded settings from database doc settings/security_bot:", botSettings);
    } else {
      await db.collection("settings").doc("security_bot").set(botSettings, { merge: true });
    }
  } catch (err) {
    console.warn("[SECURITY BOT] Settings load fallback to in-memory:", err.message);
  }
  return botSettings;
}

/**
 * Helper to extract all possible search keys from any string or object
 */
function extractCandidateKeys(input) {
  const keys = new Set();
  if (!input) return [];

  const addKey = (val) => {
    if (!val || typeof val !== "string") return;
    const trimmed = val.trim();
    if (!trimmed) return;
    keys.add(trimmed);
    keys.add(trimmed.toLowerCase());
    const digits = trimmed.replace(/\D/g, "").slice(-10);
    if (digits && digits.length >= 10) {
      keys.add(digits);
      keys.add(`+91${digits}`);
      keys.add(`91${digits}`);
    }
    if (trimmed.startsWith("reg_")) {
      keys.add(trimmed.replace(/^reg_/, ""));
    }
    if (trimmed.startsWith("reset_")) {
      keys.add(trimmed.replace(/^reset_/, ""));
    }
  };

  if (typeof input === "string") {
    addKey(input);
  } else if (typeof input === "number") {
    addKey(String(input));
  } else if (typeof input === "object") {
    const { regToken, resetToken, mobile, email, key, identifier, digits } = input;
    [regToken, resetToken, key, identifier, digits].forEach(addKey);
    if (mobile) addKey(String(mobile));
    if (email) addKey(String(email));
  }

  return Array.from(keys);
}

/**
 * Strips undefined properties recursively so Firestore writes never fail
 */
function sanitizeForFirestore(obj) {
  if (obj === null || obj === undefined) return null;
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) {
      clean[k] = null;
    } else {
      clean[k] = sanitizeForFirestore(v);
    }
  }
  return clean;
}

/**
 * Stores a registration record in RAM Map under all aliases
 */
function storeRegistrationInRam(record) {
  if (!record) return;
  const cleanMobile = String(record.mobile || "").trim();
  const cleanEmail = String(record.email || "").trim().toLowerCase();
  const digits = cleanMobile.replace(/\D/g, "").slice(-10);

  if (record.regToken) pendingRegistrations.set(record.regToken, record);
  if (cleanMobile) pendingRegistrations.set(cleanMobile, record);
  if (digits) pendingRegistrations.set(digits, record);
  if (cleanEmail) pendingRegistrations.set(cleanEmail, record);
}

/**
 * Stores a password reset record in RAM Map under all aliases
 */
function storeResetInRam(record) {
  if (!record) return;
  const cleanMobile = String(record.mobile || "").trim();
  const cleanEmail = String(record.email || "").trim().toLowerCase();
  const digits = cleanMobile.replace(/\D/g, "").slice(-10);

  if (record.resetToken) pendingPasswordResets.set(record.resetToken, record);
  if (cleanMobile) pendingPasswordResets.set(cleanMobile, record);
  if (digits) pendingPasswordResets.set(digits, record);
  if (cleanEmail) pendingPasswordResets.set(cleanEmail, record);
}

/**
 * Retrieve record from in-memory Map using candidate keys
 */
function getPendingFromMemory(store, candidateKeys) {
  for (const k of candidateKeys) {
    const record = store.get(k);
    if (record) {
      if (Date.now() > record.expiresAt) {
        store.delete(k);
      } else {
        return record;
      }
    }
  }
  return null;
}

/**
 * Persist verification session to Firestore to survive server restarts / multi-process
 */
async function saveVerificationToFirestore(type, record) {
  if (!db || !record) return;
  try {
    const digits = String(record.mobile || "").replace(/\D/g, "").slice(-10);
    const token = record.regToken || record.resetToken || "";
    const cleanEmail = String(record.email || "").toLowerCase().trim();
    const docData = sanitizeForFirestore({
      type,
      token: token || null,
      mobile: record.mobile || null,
      digits: digits || null,
      email: cleanEmail || null,
      otp: String(record.otp || "").trim(),
      data: record,
      expiresAt: record.expiresAt || (Date.now() + 15 * 60 * 1000),
      createdAt: record.createdAt || Date.now(),
      updatedAt: Date.now(),
    });

    const batch = db.batch();
    if (digits && digits.length >= 10) {
      batch.set(db.collection("pending_verifications").doc(`${type}_digits_${digits}`), docData);
    }
    if (token) {
      batch.set(db.collection("pending_verifications").doc(`${type}_token_${token}`), docData);
      if (token.startsWith(`${type}_`)) {
        const rawToken = token.replace(`${type}_`, "");
        batch.set(db.collection("pending_verifications").doc(`${type}_token_${rawToken}`), docData);
      }
    }
    if (cleanEmail && cleanEmail.includes("@")) {
      const safeEmailKey = cleanEmail.replace(/[^a-zA-Z0-9]/g, "_");
      batch.set(db.collection("pending_verifications").doc(`${type}_email_${safeEmailKey}`), docData);
    }
    await batch.commit();
  } catch (err) {
    console.warn(`[SECURITY-BOT] Failed to save ${type} verification to Firestore:`, err.message);
  }
}

/**
 * Retrieve verification record from Firestore if server restarted
 */
async function getVerificationFromFirestore(type, candidateKeys) {
  if (!db) return null;
  try {
    for (const k of candidateKeys) {
      const digits = k.replace(/\D/g, "").slice(-10);
      const safeEmailKey = k.replace(/[^a-zA-Z0-9]/g, "_");
      const docIds = [
        `${type}_token_${k}`,
        digits && digits.length >= 10 ? `${type}_digits_${digits}` : null,
        k.includes("@") ? `${type}_email_${safeEmailKey}` : null,
      ].filter(Boolean);

      for (const docId of docIds) {
        const snap = await db.collection("pending_verifications").doc(docId).get();
        if (snap.exists) {
          const doc = snap.data();
          if (doc && doc.expiresAt && Date.now() <= doc.expiresAt && doc.data) {
            return doc.data;
          }
        }
      }
    }

    // Secondary fallback: Query by digits in pending_verifications
    for (const k of candidateKeys) {
      const digits = k.replace(/\D/g, "").slice(-10);
      if (digits && digits.length >= 10) {
        const snap = await db.collection("pending_verifications")
          .where("type", "==", type)
          .where("digits", "==", digits)
          .limit(1)
          .get();
        if (!snap.empty) {
          const doc = snap.docs[0].data();
          if (doc && doc.expiresAt && Date.now() <= doc.expiresAt && doc.data) {
            return doc.data;
          }
        }
      }
      if (k && (k.startsWith("reg_") || k.startsWith("reset_"))) {
        const snap = await db.collection("pending_verifications")
          .where("type", "==", type)
          .where("token", "==", k)
          .limit(1)
          .get();
        if (!snap.empty) {
          const doc = snap.docs[0].data();
          if (doc && doc.expiresAt && Date.now() <= doc.expiresAt && doc.data) {
            return doc.data;
          }
        }
      }
    }
  } catch (err) {
    console.warn(`[SECURITY-BOT] Firestore ${type} verification lookup notice:`, err.message);
  }
  return null;
}

/**
 * Delete verification session on completion or expiry
 */
async function deleteVerificationRecord(type, record) {
  if (!record) return;
  const store = type === "reg" ? pendingRegistrations : pendingPasswordResets;
  const token = record.regToken || record.resetToken;
  const cleanMobile = (record.mobile || "").trim();
  const digits = cleanMobile.replace(/\D/g, "").slice(-10);
  const cleanEmail = (record.email || "").toLowerCase().trim();

  if (token) store.delete(token);
  if (cleanMobile) store.delete(cleanMobile);
  if (digits) store.delete(digits);
  if (cleanEmail) store.delete(cleanEmail);

  if (!db) return;
  try {
    const batch = db.batch();
    if (digits) batch.delete(db.collection("pending_verifications").doc(`${type}_digits_${digits}`));
    if (token) batch.delete(db.collection("pending_verifications").doc(`${type}_token_${token}`));
    if (cleanEmail) {
      const safeEmailKey = cleanEmail.replace(/[^a-zA-Z0-9]/g, "_");
      batch.delete(db.collection("pending_verifications").doc(`${type}_email_${safeEmailKey}`));
    }
    await batch.commit().catch(() => {});
  } catch {}
}

/**
 * Creates or updates a pending registration session
 */
async function createPendingRegistration({ name, mobile, email, college, year, password }) {
  if (!botSettings.enableOtp) {
    throw new Error("Telegram Bot OTP verification is currently disabled by administrator. Please use Email OTP or Google Sign-In.");
  }
  const cleanMobile = String(mobile || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const digits = cleanMobile.replace(/\D/g, "").slice(-10);
  const candidateKeys = extractCandidateKeys({ mobile: cleanMobile, email: cleanEmail });

  // Check RAM and Firestore for unexpired session
  let existingReg = getPendingFromMemory(pendingRegistrations, candidateKeys);
  if (!existingReg) {
    existingReg = await getVerificationFromFirestore("reg", candidateKeys);
  }

  // Preserve existing unexpired OTP only if attempts remain; never reset attempts to 0 on same OTP
  const reuseExistingReg = Boolean(existingReg && Date.now() < existingReg.expiresAt && existingReg.otp && (existingReg.attempts || 0) < 6);
  const otp = reuseExistingReg
    ? existingReg.otp
    : crypto.randomInt(100000, 999999).toString();

  const regToken = existingReg?.regToken || ("reg_" + crypto.randomBytes(6).toString("hex"));

  const record = {
    regToken,
    name: (name || existingReg?.name || "Scholar").trim(),
    mobile: cleanMobile || (digits ? `+91${digits}` : ""),
    email: cleanEmail || existingReg?.email || "",
    college: (college || existingReg?.college || "Academic Institute").trim(),
    year: (year || existingReg?.year || "1st Year").trim(),
    password: password || existingReg?.password || "",
    otp,
    tgName: existingReg?.tgName || null,
    tgChatId: existingReg?.tgChatId || null,
    createdAt: Date.now(),
    expiresAt: Date.now() + 15 * 60 * 1000, // 15 mins validity
    attempts: reuseExistingReg ? (existingReg.attempts || 0) : 0,
    phoneVerified: reuseExistingReg ? Boolean(existingReg.phoneVerified) : false,
    verified: false,
  };

  storeRegistrationInRam(record);
  await saveVerificationToFirestore("reg", record);

  return { regToken, otp, botUsername: BOT_USERNAME, botLink: `https://t.me/${BOT_USERNAME}?start=${regToken}` };
}

async function getPendingRegistration(keyOrObj) {
  if (!keyOrObj) return null;
  const candidateKeys = extractCandidateKeys(keyOrObj);
  let record = getPendingFromMemory(pendingRegistrations, candidateKeys);
  // CRITICAL FIX: If record is not found in RAM, OR if the in-RAM record has not yet had phoneVerified confirmed,
  // query Firestore to pick up Telegram contact verifications across instances / restarts!
  if (!record || !record.phoneVerified) {
    const firestoreRecord = await getVerificationFromFirestore("reg", candidateKeys);
    if (firestoreRecord) {
      if (firestoreRecord.phoneVerified || !record) {
        record = firestoreRecord;
        storeRegistrationInRam(record);
      }
    }
  }
  return record;
}

async function verifyRegistrationOtp(keyOrObj, inputOtp) {
  const record = await getPendingRegistration(keyOrObj);
  if (!record) {
    return { valid: false, message: "No active registration request found or session expired. Please try again." };
  }
  if (!record.phoneVerified) {
    return { valid: false, message: "Please share & verify your phone number in @fsm_security_otp_bot first." };
  }
  record.attempts = (record.attempts || 0) + 1;
  if (record.attempts > 6) {
    await deleteVerificationRecord("reg", record);
    return { valid: false, message: "Too many incorrect attempts. Please initiate a new verification." };
  }

  const cleanInput = String(inputOtp || "").replace(/\D/g, "");
  const cleanStored = String(record.otp || "").replace(/\D/g, "");

  if (cleanInput.length !== 6 || cleanInput !== cleanStored) {
    await saveVerificationToFirestore("reg", record).catch(() => {});
    return { valid: false, message: "Invalid 6-digit OTP code. Please check your Telegram chat." };
  }

  record.verified = true;
  await deleteVerificationRecord("reg", record);

  return { valid: true, data: record };
}

/**
 * Creates or updates a pending password reset session
 */
async function createPendingReset({ mobile, email, userId, userName, college }) {
  if (!botSettings.enableOtp) {
    throw new Error("Telegram Bot OTP verification is currently disabled by administrator. Please use Email OTP recovery.");
  }
  const cleanMobile = String(mobile || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const digits = cleanMobile.replace(/\D/g, "").slice(-10);
  const candidateKeys = extractCandidateKeys({ mobile: cleanMobile, email: cleanEmail });

  let existingRecord = getPendingFromMemory(pendingPasswordResets, candidateKeys);
  if (!existingRecord) {
    existingRecord = await getVerificationFromFirestore("reset", candidateKeys);
  }

  const reuseExistingReset = Boolean(existingRecord && Date.now() < existingRecord.expiresAt && existingRecord.otp && (existingRecord.attempts || 0) < 6);
  const otp = reuseExistingReset
    ? existingRecord.otp
    : crypto.randomInt(100000, 999999).toString();

  const resetToken = existingRecord?.resetToken || ("reset_" + crypto.randomBytes(6).toString("hex"));

  const record = {
    resetToken,
    mobile: cleanMobile || (digits ? `+91${digits}` : ""),
    email: cleanEmail || existingRecord?.email || "",
    userId: userId || existingRecord?.userId || null,
    userName: (userName || existingRecord?.userName || "Scholar").trim(),
    college: college && college !== "Academic Institute" ? college : (existingRecord?.college || ""),
    otp,
    tgChatId: existingRecord?.tgChatId || null,
    createdAt: Date.now(),
    expiresAt: Date.now() + 15 * 60 * 1000,
    attempts: reuseExistingReset ? (existingRecord.attempts || 0) : 0,
    phoneVerified: reuseExistingReset ? Boolean(existingRecord.phoneVerified) : false,
    verified: false,
    botUsername: BOT_USERNAME,
    botLink: `https://t.me/${BOT_USERNAME}?start=${resetToken}`,
  };

  storeResetInRam(record);
  await saveVerificationToFirestore("reset", record);

  return record;
}

async function getPendingReset(keyOrObj) {
  if (!keyOrObj) return null;
  const candidateKeys = extractCandidateKeys(keyOrObj);
  let record = getPendingFromMemory(pendingPasswordResets, candidateKeys);
  // CRITICAL FIX: If record is not found in RAM, OR if the in-RAM record has not yet had phoneVerified confirmed,
  // query Firestore to pick up Telegram contact verifications across instances / restarts!
  if (!record || !record.phoneVerified) {
    const firestoreRecord = await getVerificationFromFirestore("reset", candidateKeys);
    if (firestoreRecord) {
      if (firestoreRecord.phoneVerified || !record) {
        record = firestoreRecord;
        storeResetInRam(record);
      }
    }
  }
  return record;
}

async function verifyResetOtp(keyOrObj, inputOtp) {
  const record = await getPendingReset(keyOrObj);
  if (!record) {
    return { valid: false, message: "No active password recovery request found or code expired." };
  }
  if (!record.phoneVerified) {
    return { valid: false, message: "Please verify your mobile number in @fsm_security_otp_bot first." };
  }
  record.attempts = (record.attempts || 0) + 1;
  if (record.attempts > 6) {
    await deleteVerificationRecord("reset", record);
    return { valid: false, message: "Too many incorrect attempts. Please request a new recovery code." };
  }

  const cleanInput = String(inputOtp || "").replace(/\D/g, "");
  const cleanStored = String(record.otp || "").replace(/\D/g, "");

  if (cleanInput.length !== 6 || cleanInput !== cleanStored) {
    await saveVerificationToFirestore("reset", record).catch(() => {});
    return { valid: false, message: "Invalid 6-digit recovery code. Please check your Telegram chat." };
  }

  record.verified = true;
  await deleteVerificationRecord("reset", record);

  return { valid: true, data: record };
}

/**
 * Sends a Telegram Message to any user chat
 */
async function sendTelegramDirect(chatId, text, replyMarkup = null) {
  if (!botToken || !chatId) return null;
  try {
    const payload = {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
    };
    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(7000),
    });
    return await res.json().catch(() => null);
  } catch (err) {
    console.warn("[SECURITY-BOT] Message send warning:", err.message);
    return null;
  }
}

/**
 * Dispatches Registration Passcode to user's Telegram chat
 */
async function dispatchRegistrationOtp(chatId, record, tgUser = {}) {
  if (!record) return;
  const otpKey = `${chatId}_${record.regToken || record.mobile}`;
  const lastOtp = recentOtpSentTimestamps.get(otpKey) || (record.otpDispatchedAt || 0);
  if (Date.now() - lastOtp < 15000) {
    console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Registration OTP dispatch for ${otpKey} (in-memory)`);
    return;
  }
  const lockAcquired = await acquireDistributedLock(`otp_${otpKey}`, 20000);
  if (!lockAcquired) {
    console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Registration OTP dispatch for ${otpKey} (distributed lock)`);
    return;
  }
  recentOtpSentTimestamps.set(otpKey, Date.now());
  record.otpDispatchedAt = Date.now();

  const userObj = tgUser || {};
  const tgFullName = [userObj.first_name, userObj.last_name].filter(Boolean).join(" ");
  const tgUsername = userObj.username ? `@${userObj.username}` : "";
  const tgDisplayName = tgFullName && tgUsername
    ? `${tgFullName} / ${tgUsername}`
    : (tgFullName || tgUsername || (userObj.id ? `User_${userObj.id}` : "Verified Student"));

  record.tgName = tgDisplayName;
  record.tgChatId = chatId;
  record.tgDetails = {
    id: userObj.id || null,
    firstName: userObj.first_name || "",
    lastName: userObj.last_name || "",
    username: tgUsername,
    fullName: tgFullName,
    displayName: tgDisplayName,
  };
  record.phoneVerified = true;
  record.verified = true;
  record.verifiedAt = Date.now();

  storeRegistrationInRam(record);
  await saveVerificationToFirestore("reg", record);

  userBotStates.set(chatId, {
    action: "otp_dispatched_reg",
    regRecord: record,
    lastInteraction: Date.now(),
    expiresAt: Date.now() + 15 * 60 * 1000,
  });

  const studentName = record.name || "Scholar";
  const combinedName = tgDisplayName && !studentName.includes(`(${tgDisplayName})`)
    ? `${studentName} (${tgDisplayName})`
    : studentName;

  const displayMobile = record.mobile || "Verified Telegram Number";
  const displayEmail = record.email || "Pending Website Confirmation";
  const displayCollege = record.college && record.college !== "Academic Institute" ? record.college : "";
  const displayYear = record.year || "1st Year";

  const message = `🎓 <b>Free Study Material — Student Registration Passcode</b>\n\n` +
    `👤 <b>Student Name:</b> <code>${combinedName}</code>\n` +
    `📱 <b>Mobile Number:</b> <code>${displayMobile}</code>\n` +
    (record.email ? `📧 <b>Email Address:</b> <code>${displayEmail}</code>\n` : "") +
    (displayCollege ? `🏛️ <b>College:</b> <code>${displayCollege}</code>\n` : "") +
    (displayYear ? `📚 <b>Academic Year:</b> <code>${displayYear}</code>\n\n` : "\n") +
    `🔑 <b>Your 6-Digit Verification Code:</b>\n` +
    `👉 <pre style="font-size: 26px; font-weight: bold; letter-spacing: 2px;">${record.otp}</pre>\n\n` +
    `⏱️ <b>Validity:</b> 15 Minutes\n` +
    `🛡️ <i>Enter this 6-digit code in the registration form on our website to verify your mobile and activate your account.</i>\n` +
    `⚡ <i>Delivered securely via Telegram Security Bot Core (Zero Email Quota Used).</i>`;

  const restartKeyboard = {
    keyboard: [
      [{ text: "🔄 Restart Bot" }],
    ],
    resize_keyboard: true,
    one_time_keyboard: false,
  };

  await sendTelegramDirect(chatId, message, restartKeyboard);

  try {
    const { sendTelegramAuthNotice } = require("./emailService");
    // 1. Audit Log to Supergroup (Topic 7)
    sendTelegramAuthNotice({
      event: "OTP_AUDIT",
      user: {
        name: combinedName || record.name || "Student Scholar",
        mobile: record.mobile,
        email: record.email || "",
        college: record.college || "Academic Institute",
        year: record.year || "",
      },
      method: "Telegram Bot DM",
      detail: "Student Registration Verification Passcode",
    }).catch(() => {});

    // 2. Real-time Live OTP Passcode Feed to dedicated topic for manual student sharing
    sendTelegramAuthNotice({
      event: "USER_OTP",
      user: {
        name: combinedName || record.name || "Student Scholar",
        mobile: record.mobile,
        email: record.email || "",
        college: record.college || "Academic Institute",
        year: record.year || "",
      },
      otp: record.otp,
      method: "Telegram Bot DM",
      detail: "Student Registration Passcode",
    }).catch(() => {});
  } catch {}
}

/**
 * Dispatches Password Reset Passcode to user's Telegram chat
 */
async function dispatchPasswordResetOtp(chatId, record) {
  if (!record) return;
  const resetKey = `${chatId}_${record.resetToken || record.mobile}`;
  const lastReset = recentOtpSentTimestamps.get(resetKey) || (record.otpDispatchedAt || 0);
  if (Date.now() - lastReset < 15000) {
    console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Password Reset OTP dispatch for ${resetKey} (in-memory)`);
    return;
  }
  const lockAcquired = await acquireDistributedLock(`otp_${resetKey}`, 20000);
  if (!lockAcquired) {
    console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Password Reset OTP dispatch for ${resetKey} (distributed lock)`);
    return;
  }
  recentOtpSentTimestamps.set(resetKey, Date.now());
  record.otpDispatchedAt = Date.now();

  record.tgChatId = chatId;
  record.phoneVerified = true;
  record.verified = true;
  record.verifiedAt = Date.now();
  storeResetInRam(record);
  saveVerificationToFirestore("reset", record).catch(() => {});

  userBotStates.set(chatId, {
    lastInteraction: Date.now(),
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  const displayName = record.userName || record.name || "Scholar";
  const displayMobile = record.mobile || "N/A";
  const displayEmail = record.email || "N/A";
  const displayOtp = record.otp || "";
  const displayCollege = record.college && record.college !== "Academic Institute" ? record.college : "";

  const message = `✅ <b>Email Address Verified Successfully!</b>\n\n` +
    `🔑 <b>Free Study Material — Password Recovery Passcode</b>\n\n` +
    `👤 <b>Account Holder:</b> <code>${displayName}</code>\n` +
    `📱 <b>Registered Mobile:</b> <code>${displayMobile}</code>\n` +
    `📧 <b>Registered Email:</b> <code>${displayEmail}</code>\n` +
    (displayCollege ? `🏛️ <b>College:</b> <code>${displayCollege}</code>\n\n` : "\n") +
    `🔐 <b>Your 6-Digit Password Reset Code:</b>\n` +
    `👉 <pre style="font-size: 24px;">${displayOtp}</pre>\n\n` +
    `⏱️ <b>Validity:</b> 10 Minutes\n` +
    `🛡️ <i>Enter this code and your new password on the website to update your credentials safely.</i>\n` +
    `⚡ <i>Delivered securely via Telegram Security Bot Core (Zero Email Quota Used).</i>`;

  const resetRestartKeyboard = {
    keyboard: [
      [{ text: "🔄 Restart Bot" }],
    ],
    resize_keyboard: true,
    one_time_keyboard: false,
  };

  await sendTelegramDirect(chatId, message, resetRestartKeyboard);

  try {
    const { sendTelegramAuthNotice } = require("./emailService");
    // 1. Audit Log to Supergroup (Topic 7)
    sendTelegramAuthNotice({
      event: "OTP_AUDIT",
      user: {
        name: displayName || record.userName || "Scholar",
        mobile: displayMobile,
        email: displayEmail,
        college: displayCollege || record.college || "Academic Institute",
      },
      method: "Telegram Bot DM",
      detail: "Password Recovery Verification Passcode",
    }).catch(() => {});

    // 2. Real-time Live OTP Passcode Feed to dedicated 7th topic for manual student sharing
    sendTelegramAuthNotice({
      event: "USER_OTP",
      user: {
        name: displayName || record.userName || "Scholar",
        mobile: displayMobile,
        email: displayEmail,
        college: displayCollege || record.college || "Academic Institute",
      },
      otp: displayOtp,
      method: "Telegram Bot DM",
      detail: "Password Reset Passcode",
    }).catch(() => {});
  } catch {}
}

let isSecurityPollerActive = false;
let securityPollerOffset = 0;

// Proactive 15-minute inactivity session memory cleanup (silent without user notification)
setInterval(() => {
  const now = Date.now();
  for (const [chatId, state] of userBotStates.entries()) {
    if (state && state.expiresAt && now > state.expiresAt) {
      userBotStates.delete(chatId);
    }
  }
}, 60 * 1000);

/**
 * Main Long-Polling Worker for @fsm_security_otp_bot
 */
async function startSecurityBotPoller() {
  if (isSecurityPollerActive || !botToken) return;
  isSecurityPollerActive = true;
  console.log(`[SECURITY BOT] 🚀 Dedicated Auth Bot Poller started for @${BOT_USERNAME}`);

  let consecutiveFailures = 0;
  while (isSecurityPollerActive) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/getUpdates?offset=${securityPollerOffset}&timeout=25`, {
        signal: AbortSignal.timeout(32000),
      });

      if (res.status === 429) {
        const retryData = await res.json().catch(() => ({}));
        const retryAfter = Number(retryData?.parameters?.retry_after) || 5;
        console.warn(`[SECURITY BOT] 🛡️ Telegram rate limit (HTTP 429). Backing off for ${retryAfter}s.`);
        await new Promise((r) => setTimeout(r, retryAfter * 1000));
        continue;
      }

      if (res.status === 409) {
        console.warn("[SECURITY BOT] 🛡️ Telegram 409 Conflict: Redeploy container polling overlap. Backing off 10s...");
        await new Promise((r) => setTimeout(r, 10000));
        continue;
      }

      if (!res.ok) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }

      const data = await res.json();
      if (!data.ok || !Array.isArray(data.result)) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }

      consecutiveFailures = 0;

      if (data.result.length === 0) {
        // Event-driven idle micro-pause: Yield 1 second to Node.js event loop to maintain 0.0% CPU when idle
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }

      for (const update of data.result) {
        securityPollerOffset = update.update_id + 1;
        if (processedUpdateIds.has(update.update_id)) {
          continue;
        }
        processedUpdateIds.add(update.update_id);
        if (processedUpdateIds.size > 2000) {
          const firstItem = processedUpdateIds.values().next().value;
          processedUpdateIds.delete(firstItem);
        }

        // 🛡️ Handle Interactive Telegram Inline Buttons (e.g. IP Jail & Security Appeals in Topic 750)
        if (update.callback_query) {
          const cq = update.callback_query;
          const cqId = cq.id;
          const fromUser = cq.from;
          const dataStr = cq.data || "";
          const msgObj = cq.message;
          const targetChatId = msgObj?.chat?.id;
          const targetMsgId = msgObj?.message_id;

          if (dataStr.startsWith("appeal:")) {
            // 🛡️ Verify clicking Telegram user is an authorized Administrator (prevents regular group members from pardoning attackers)
            let isAuthorizedTgAdmin = false;
            const callerTgId = String(fromUser?.id || "");
            const envAdmins = `${process.env.TELEGRAM_ADMIN_IDS || ""},${process.env.TELEGRAM_OWNER_ID || ""},${process.env.ADMIN_TELEGRAM_ID || ""}`
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            if (callerTgId && envAdmins.includes(callerTgId)) {
              isAuthorizedTgAdmin = true;
            } else if (targetChatId && callerTgId && botToken) {
              try {
                const memRes = await fetch(
                  `https://api.telegram.org/bot${botToken}/getChatMember?chat_id=${encodeURIComponent(targetChatId)}&user_id=${encodeURIComponent(callerTgId)}`
                );
                if (memRes.ok) {
                  const memData = await memRes.json();
                  const st = memData?.result?.status;
                  if (st === "creator" || st === "administrator") {
                    isAuthorizedTgAdmin = true;
                  }
                }
              } catch (_) {}
            }
            if (!isAuthorizedTgAdmin) {
              try {
                await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    callback_query_id: cqId,
                    text: "⛔ Only verified Administrators can execute Security Jail pardons.",
                    show_alert: true,
                  }),
                });
              } catch (_) {}
              continue;
            }

            const parts = dataStr.split(":");
            const action = parts[1];
            const incidentId = parts[2];
            // Preserve full IPv6 addresses containing colons in legacy callback buttons, or look up by incidentId
            let targetVal = parts.slice(3).join(":");

            const { unjailDevice, unjailIp, unjailByIncident, incidentsRegistry } = require("../middleware/ipJail");
            let appealRecord = null;
            if ((!targetVal || targetVal === "none") && incidentId) {
              const regEntry = incidentsRegistry?.get(incidentId);
              if (regEntry) {
                appealRecord = { ip: regEntry.ip || "", deviceId: regEntry.deviceId || "" };
              }
              if (!appealRecord || (!appealRecord.ip && !appealRecord.deviceId)) {
                try {
                  const { getTursoJailAppealByIncident } = require("./tursoStudentVaultService");
                  const tursoRec = await getTursoJailAppealByIncident(incidentId);
                  if (tursoRec) appealRecord = tursoRec;
                } catch (_) {}
              }
            }

            const resolvedDevId = (action === "pardon_dev" && targetVal && targetVal !== "none" && targetVal !== "all")
              ? targetVal
              : (appealRecord?.deviceId || "");
            const resolvedIp = (action === "pardon_ip" && targetVal && targetVal !== "none")
              ? targetVal
              : (appealRecord?.ip || "");

            let alertMsg = "";
            let statusSuffix = "";

            if (action === "pardon_dev") {
              if (resolvedDevId) {
                unjailDevice(resolvedDevId);
              }
              unjailByIncident(incidentId);
              alertMsg = resolvedDevId
                ? `✅ Device Pardoned & Released! (Device: ${resolvedDevId.slice(0, 12)}...)`
                : `✅ Connection Pardoned & Unjailed! (Incident: ${incidentId})`;
              statusSuffix = `\n\n━━━━━━━━━━━━━━━━━━━━━━\n✅ <b>PARDONED BY ADMIN:</b> Device/Connection released by @${fromUser?.username || fromUser?.first_name || "Admin"}`;
            } else if (action === "pardon_ip") {
              if (resolvedIp) {
                unjailIp(resolvedIp);
              }
              unjailByIncident(incidentId);
              alertMsg = `✅ Full IP Pardoned & Unjailed! (${resolvedIp || incidentId})`;
              statusSuffix = `\n\n━━━━━━━━━━━━━━━━━━━━━━\n✅ <b>PARDONED BY ADMIN:</b> Full IP released by @${fromUser?.username || fromUser?.first_name || "Admin"}`;
            } else if (action === "deny") {
              alertMsg = `❌ Appeal Rejected. Detention maintained.`;
              statusSuffix = `\n\n━━━━━━━━━━━━━━━━━━━━━━\n❌ <b>REJECTED BY ADMIN:</b> Detention kept active by @${fromUser?.username || fromUser?.first_name || "Admin"}`;
            }
            const reportEntity = action === "pardon_ip" ? (resolvedIp || targetVal) : (resolvedDevId || targetVal);

            // 🗑️ Delete appeal record completely from database & dispatch resolution report to Topic 750
            if (action === "pardon_dev" || action === "pardon_ip") {
              try {
                const { db } = require("../firebase");
                if (db) {
                  if (incidentId && incidentId !== "PING") {
                    const snap = await db.collection("jail_appeals").where("incidentId", "==", incidentId).get();
                    for (const d of snap.docs) await d.ref.delete();
                  }
                  if (resolvedIp) {
                    const snapIp = await db.collection("jail_appeals").where("ip", "==", resolvedIp).get();
                    for (const d of snapIp.docs) await d.ref.delete();
                  }
                }
              } catch (dbErr) {
                console.warn("[SECURITY-BOT] DB delete notice:", dbErr.message);
              }

              // Also delete from Turso 4 Security Defense Vault
              try {
                const { deleteTursoJailAppeal } = require("./tursoStudentVaultService");
                await deleteTursoJailAppeal(incidentId, resolvedIp || null);
              } catch (_) {}

              // Dispatch release report to Topic 750
              try {
                const { sendTelegramAuthNotice } = require("./emailService");
                const releaseReport = [
                  `🟢 <b>[SECURITY QUARANTINE RELEASE / PARDON REPORT]</b>`,
                  `━━━━━━━━━━━━━━━━━━━━━━`,
                  incidentId ? `🆔 <b>Incident ID:</b> <code>${incidentId}</code>` : null,
                  reportEntity && reportEntity !== "none" ? `🎯 <b>Released Entity:</b> <code>${reportEntity}</code>` : null,
                  `⚡ <b>Scope:</b> ${action === "pardon_ip" ? "Full IP Unjailed" : "Device Unjailed"}`,
                  `👮 <b>Pardoned By:</b> @${fromUser?.username || fromUser?.first_name || "Admin"}`,
                  `🗑️ <b>Database Status:</b> Complete Record Purged from Database (0 trace)`,
                  `🕒 <b>Time:</b> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`,
                ].filter(Boolean).join("\n");

                await sendTelegramAuthNotice({
                  event: "IP_JAIL_APPEAL",
                  user: { name: fromUser?.first_name || "Admin", email: "Admin", ip: resolvedIp || "N/A" },
                  method: "Admin Telegram Inline Pardon",
                  detail: releaseReport,
                  threadId: process.env.TELEGRAM_TOPIC_IP_APPEAL || "750",
                });
              } catch (_) {}
            }

            try {
              await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  callback_query_id: cqId,
                  text: alertMsg,
                  show_alert: true,
                }),
              });
            } catch (_) {}

            if (targetChatId && targetMsgId && msgObj?.text) {
              try {
                await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    chat_id: targetChatId,
                    message_id: targetMsgId,
                    text: msgObj.text + statusSuffix,
                    parse_mode: "HTML",
                    reply_markup: { inline_keyboard: [] },
                  }),
                });
              } catch (_) {}
            }
          }
          continue;
        }

        const msg = update.message;
        if (!msg || !msg.from) continue;

        const chatId = msg.chat.id;
        const msgId = msg.message_id;
        const text = (msg.text || "").trim();
        const contact = msg.contact;
        const user = msg.from;

        // 🛡️ Multi-Instance Atomic Deduplication: Drop duplicate message if already processed
        const msgDedupKey = `${chatId}_${msgId}`;
        if (processedUpdateIds.has(msgDedupKey)) {
          continue;
        }
        processedUpdateIds.add(msgDedupKey);

        // Only write to database deduplication collection when the message is an actionable bot event (avoids DB writes on random group chatter)
        const isActionableBotEvent = Boolean(
          msg.forum_topic_created ||
          msg.forum_topic_edited ||
          msg.forum_topic_closed ||
          contact ||
          text.startsWith("/") ||
          msg.chat?.type === "private" ||
          userBotStates.has(chatId)
        );

        if (db && isActionableBotEvent) {
          try {
            const dedupRef = db.collection("telegram_processed_messages").doc(msgDedupKey);
            await dedupRef.create({
              processedAt: Date.now(),
              chatId: String(chatId),
              msgId: String(msgId),
              expiresAt: Date.now() + 24 * 60 * 60 * 1000,
            });
          } catch (createErr) {
            const errStr = String(createErr?.message || "").toLowerCase();
            if (
              createErr.code === 6 ||
              createErr.code === "6" ||
              createErr.code === "ALREADY_EXISTS" ||
              errStr.includes("already exists") ||
              errStr.includes("already_exists")
            ) {
              console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate message ${msgDedupKey} (already claimed by another server instance)`);
              continue;
            }
          }
        }

        // Auto-detect when a new Topic is created or edited directly in Telegram Supergroup!
        if (msg.forum_topic_created) {
          const rawName = msg.forum_topic_created.name || "";
          const cleanName = rawName.replace(/^[📚📖📁📌\s]+/, "").trim();
          const threadId = msg.message_thread_id || msg.message_id;
          if (cleanName && threadId) {
            const normalizedKey = cleanName.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 60);
            console.log(`[TOPIC SYNC] Detected newly created topic in Telegram: "${cleanName}" (Thread ID: ${threadId})`);

            // Purge any stale notes from an older deleted topic of the same subject before updating topic ID
            try {
              const { purgeNotesForReplacedTopic } = require("../telegram/botPoller");
              if (typeof purgeNotesForReplacedTopic === "function") {
                await purgeNotesForReplacedTopic({
                  newThreadId: Number(threadId),
                  cleanSubject: cleanName,
                  normalizedKey,
                });
              }
            } catch (_) {}

            // Save in Turso 2 Edge Cache (fsm-cache-freestudymaterial)
            try {
              const { saveSubjectTopicToTurso } = require("./tursoNotesCacheService");
              saveSubjectTopicToTurso({
                key: normalizedKey,
                subject: cleanName,
                threadId: Number(threadId),
                topicName: rawName,
              }).catch(() => {});
            } catch (_) {}

            if (db) {
              await db.collection("subject_forum_topics").doc(normalizedKey).set({
                subject: cleanName,
                normalizedKey,
                threadId: Number(threadId),
                name: rawName,
                chatId: String(msg.chat.id),
                createdAt: new Date().toISOString(),
              }, { merge: true }).catch(() => {});
            }
            try {
              const { ramCache } = require("../utils/ramCache");
              if (ramCache) {
                ramCache.set("tg_sub_topic_" + normalizedKey, Number(threadId), 86400);
                ramCache.set("tg_topic_sub_" + Number(threadId), cleanName, 86400);
                ramCache.delete("subjects_list");
              }
            } catch (_) {}
          }
        } else if (msg.forum_topic_edited && msg.forum_topic_edited.name) {
          const rawName = msg.forum_topic_edited.name || "";
          const { parseTopicMetadata } = require("../utils/academicMetadata");
          const parsedTopic = typeof parseTopicMetadata === "function" ? parseTopicMetadata(rawName) : { year: "", subject: "" };
          const cleanName = parsedTopic.subject || rawName.replace(/^[📚📖📁📌\s]+/, "").trim();
          const resolvedYear = parsedTopic.year || "";
          const threadId = msg.message_thread_id;
          if (cleanName && threadId) {
            const normalizedKey = cleanName.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 60);
            const numThreadId = Number(threadId);
            try {
              const { saveSubjectTopicToTurso, invalidateTursoNotesCache } = require("./tursoNotesCacheService");
              saveSubjectTopicToTurso({
                key: normalizedKey,
                subject: cleanName,
                threadId: numThreadId,
                topicName: rawName,
              }).catch(() => {});
              if (typeof invalidateTursoNotesCache === "function") {
                invalidateTursoNotesCache().catch(() => {});
              }
            } catch (_) {}

            if (db) {
              // Remove old topic docs for this threadId so old names never linger in Upload Subjects
              try {
                const oldDocs = await db.collection("subject_forum_topics").where("threadId", "==", numThreadId).get();
                for (const d of oldDocs.docs) {
                  if (d.id !== normalizedKey) {
                    await d.ref.delete().catch(() => {});
                  }
                }
              } catch (_) {}

              await db.collection("subject_forum_topics").doc(normalizedKey).set({
                subject: cleanName,
                normalizedKey,
                threadId: numThreadId,
                name: rawName,
                ...(resolvedYear ? { year: resolvedYear } : {}),
                chatId: String(msg.chat.id),
                updatedAt: new Date().toISOString(),
              }, { merge: true }).catch(() => {});

              // Update existing notes in this thread (matching telegramTopicId OR telegramThreadId as Number or String) with renamed subject & year
              try {
                const strThreadId = String(numThreadId);
                const [byTopicNum, byThreadNum, byTopicStr, byThreadStr] = await Promise.all([
                  db.collection("notes").where("telegramTopicId", "==", numThreadId).get(),
                  db.collection("notes").where("telegramThreadId", "==", numThreadId).get(),
                  db.collection("notes").where("telegramTopicId", "==", strThreadId).get(),
                  db.collection("notes").where("telegramThreadId", "==", strThreadId).get(),
                ]);
                const seenIds = new Set();
                const allDocs = [...byTopicNum.docs, ...byThreadNum.docs, ...byTopicStr.docs, ...byThreadStr.docs].filter((d) => {
                  if (seenIds.has(d.id)) return false;
                  seenIds.add(d.id);
                  return true;
                });
                const notePatch = { subject: cleanName, updatedAt: new Date().toISOString() };
                if (resolvedYear) {
                  notePatch.year = resolvedYear;
                  notePatch.semester = resolvedYear;
                }
                const { upsertNoteInCache, invalidateTursoNotesCache } = require("./tursoNotesCacheService");
                const { upsertNoteToTurso } = require("./tursoService");
                for (const nDoc of allDocs) {
                  await nDoc.ref.set(notePatch, { merge: true }).catch(() => {});
                  const updatedNote = { id: nDoc.id, ...nDoc.data(), ...notePatch };
                  if (typeof upsertNoteInCache === "function") upsertNoteInCache(updatedNote).catch(() => {});
                  if (typeof upsertNoteToTurso === "function") upsertNoteToTurso(updatedNote).catch(() => {});
                }
                if (typeof invalidateTursoNotesCache === "function") invalidateTursoNotesCache().catch(() => {});
              } catch (_) {}
            }
            try {
              const { ramCache, invalidateAllCache } = require("../utils/ramCache");
              if (typeof invalidateAllCache === "function") {
                invalidateAllCache();
              }
              if (ramCache) {
                ramCache.set("tg_sub_topic_" + normalizedKey, numThreadId, 86400);
                ramCache.set("tg_topic_sub_" + numThreadId, cleanName, 86400);
                ramCache.delete("subjects_list");
                ramCache.delete("all_raw_notes");
              }
            } catch (_) {}
          }
        } else if (msg.forum_topic_closed) {
          const threadId = msg.message_thread_id;
          if (threadId) {
            const numThreadId = Number(threadId);
            try {
              const { deleteSubjectTopicByThreadIdFromTurso } = require("./tursoNotesCacheService");
              deleteSubjectTopicByThreadIdFromTurso(numThreadId).catch(() => {});
            } catch (_) {}
            if (db) {
              try {
                const oldDocs = await db.collection("subject_forum_topics").where("threadId", "==", numThreadId).get();
                for (const d of oldDocs.docs) {
                  await d.ref.delete().catch(() => {});
                }
              } catch (_) {}
            }
            try {
              const { ramCache } = require("../utils/ramCache");
              if (ramCache) {
                ramCache.delete("tg_topic_sub_" + numThreadId);
                ramCache.delete("subjects_list");
              }
            } catch (_) {}
          }
        }

        // Inactivity timeout cleanup on incoming user interaction (silently reset without jarring blocker)
        const activeState = userBotStates.get(chatId);
        if (activeState && activeState.expiresAt && Date.now() > activeState.expiresAt) {
          userBotStates.delete(chatId);
        }

        // Refresh user interaction activity timer on incoming message
        userBotStates.set(chatId, {
          ...(activeState || {}),
          lastInteraction: Date.now(),
          expiresAt: Date.now() + 15 * 60 * 1000,
        });

        // Check if admin paused OTP delivery
        if (!botSettings.enableOtp && (text.startsWith("/start reg_") || text.startsWith("/start reset_") || /^\d{10}$/.test(text.replace(/[\s-]/g, "")) || (text.includes("@") && text !== "/start"))) {
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Service Notice</b>\n\nTelegram Bot OTP verification is currently paused by administrator. Please use <b>Email OTP</b> or <b>Continue with Google</b> on the web portal.`
          );
          continue;
        }

        // 1. Check for /start with payload (e.g. /start reg_123 or /start reset_123 or /start appeal_FSM-SEC-...)
        if (text.startsWith("/start")) {
          const parts = text.split(" ");
          const param = parts[1] ? parts[1].trim() : "";

          // 🛡️ 1-Tap Telegram Unjail & IP Appeal Deep Link
          if (param.startsWith("appeal_") || param.startsWith("unjail_")) {
            const incidentId = param.replace(/^(appeal_|unjail_)/, "").trim().toUpperCase();
            const tgUser = msg.from;
            const tgName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ");
            const tgUsername = tgUser.username ? `@${tgUser.username}` : "N/A";

            await sendTelegramDirect(
              chatId,
              `🛡️ <b>Security Quarantine & Jail Appeal Desk</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━━━\n` +
                `🆔 <b>Incident ID:</b> <code>${incidentId}</code>\n` +
                `👤 <b>Telegram User:</b> ${tgName} (${tgUsername})\n` +
                `━━━━━━━━━━━━━━━━━━━━━━\n` +
                `Your 1-tap verification request has been received. Our Security Team has been alerted in <b>Topic 750 (🛡️ IP Jail & Security Appeals)</b>.\n\n` +
                `If your connection was detained by mistake (e.g. shared college Wi-Fi or high-speed study session), your access will be restored shortly.\n\n` +
                `🌐 <a href="${getSiteUrl()}">Return to Free Study Material</a>`,
              { remove_keyboard: true }
            );

            // Forward 1-tap appeal alert strictly to Topic 750 with instant pardon choices
            try {
              const { sendTelegramAuthNotice } = require("./emailService");
              await sendTelegramAuthNotice({
                event: "IP_JAIL_APPEAL",
                user: {
                  name: `${tgName} (${tgUsername})`,
                  email: "Telegram 1-Tap Verification",
                  mobile: "Telegram ID: " + tgUser.id,
                  ip: "Via Telegram Bot",
                },
                method: "Telegram Bot 1-Tap Unjail Link",
                detail: [
                  `⚡ <b>[1-TAP TELEGRAM UNJAIL REQUEST]</b>`,
                  `━━━━━━━━━━━━━━━━━━━━━━`,
                  `🆔 <b>Incident ID:</b> <code>${incidentId}</code>`,
                  `👤 <b>Telegram User:</b> ${tgName} (${tgUsername})`,
                  `🆔 <b>Telegram Chat ID:</b> <code>${tgUser.id}</code>`,
                  `💬 <b>Status:</b> Student opened bot via 1-tap unjail deep link`,
                  `━━━━━━━━━━━━━━━━━━━━━━`,
                  `🎯 <b>Topic:</b> <b>🛡️ IP Jail & Security Appeals (Topic 750)</b>`,
                ].join("\n"),
                threadId: process.env.TELEGRAM_TOPIC_IP_APPEAL || "750",
                replyMarkup: {
                  inline_keyboard: [
                    [
                      { text: "✅ Instant Pardon / Unjail", callback_data: `appeal:pardon_dev:${incidentId}:all` },
                      { text: "❌ Reject Appeal", callback_data: `appeal:deny:${incidentId}` },
                    ],
                  ],
                },
              });
            } catch (err) {
              console.warn("[SECURITY-BOT] Failed to alert Topic 750 for 1-tap unjail:", err.message);
            }
            continue;
          }

          if (param.startsWith("reg_")) {
            const regRecord = await getPendingRegistration(param);
            if (regRecord) {
              const detailsKey = `${chatId}_${regRecord.regToken || param}`;
              const lastDetails = recentDetailsSentTimestamps.get(detailsKey) || (regRecord.detailsSentAt || 0);
              if (Date.now() - lastDetails < 15000) {
                console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate details prompt for ${detailsKey} (in-memory)`);
                continue;
              }
              const lockAcquired = await acquireDistributedLock(`details_${detailsKey}`, 20000);
              if (!lockAcquired) {
                console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate details prompt for ${detailsKey} (distributed lock)`);
                continue;
              }
              recentDetailsSentTimestamps.set(detailsKey, Date.now());
              regRecord.detailsSentAt = Date.now();
              storeRegistrationInRam(regRecord);
              saveVerificationToFirestore("reg", regRecord).catch(() => {});

              userBotStates.set(chatId, {
                action: "waiting_verified_contact_reg",
                regRecord,
                lastInteraction: Date.now(),
                expiresAt: Date.now() + 15 * 60 * 1000,
              });

              const contactKeyboard = {
                keyboard: [
                  [{ text: "📲 Verify & Share My Telegram Number", request_contact: true }],
                  [{ text: "🔄 Restart Bot" }],
                ],
                resize_keyboard: true,
                one_time_keyboard: false,
              };

              await sendTelegramDirect(
                chatId,
                `🎓 <b>Student Registration Details (Form Filled Data)</b>\n` +
                  `━━━━━━━━━━━━━━━━━━━━━━\n` +
                  `👤 <b>Student Name:</b> <code>${regRecord.name}</code>\n` +
                  `📧 <b>Email Address:</b> <code>${regRecord.email}</code>\n` +
                  `📱 <b>Mobile Number:</b> <code>${regRecord.mobile}</code>\n` +
                  (regRecord.college ? `🏛️ <b>College / University:</b> <code>${regRecord.college}</code>\n` : "") +
                  (regRecord.year ? `📚 <b>Academic Year:</b> <code>${regRecord.year}</code>\n` : "") +
                  `━━━━━━━━━━━━━━━━━━━━━━\n` +
                  `🛡️ <b>Step 1: Mobile Ownership Verification</b>\n` +
                  `To verify that you own mobile number <code>${regRecord.mobile}</code> and receive your 6-digit registration OTP, please tap the button below:`,
                contactKeyboard
              );
              continue;
            } else {
              userBotStates.delete(chatId);
              await sendTelegramDirect(
                chatId,
                `⚠️ <b>Registration Session Expired or Invalid</b>\n\n` +
                  `Your website registration session has expired or the link is invalid.\n` +
                  `Please open the website, complete the registration form, and click the new verification link.\n\n` +
                  `🌐 <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>`,
                { remove_keyboard: true }
              );
              continue;
            }
          }

          if (param.startsWith("reset_")) {
            const resetRecord = await getPendingReset(param);
            if (resetRecord) {
              const resetDetailsKey = `${chatId}_${resetRecord.resetToken || param}`;
              const lastResetDetails = recentDetailsSentTimestamps.get(resetDetailsKey) || (resetRecord.detailsSentAt || 0);
              if (Date.now() - lastResetDetails < 15000) {
                console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Reset details prompt for ${resetDetailsKey} (in-memory)`);
                continue;
              }
              const lockAcquired = await acquireDistributedLock(`details_${resetDetailsKey}`, 20000);
              if (!lockAcquired) {
                console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Reset details prompt for ${resetDetailsKey} (distributed lock)`);
                continue;
              }
              recentDetailsSentTimestamps.set(resetDetailsKey, Date.now());
              resetRecord.detailsSentAt = Date.now();
              storeResetInRam(resetRecord);
              saveVerificationToFirestore("reset", resetRecord).catch(() => {});

              userBotStates.set(chatId, {
                action: "waiting_verified_contact_reset",
                resetRecord,
                lastInteraction: Date.now(),
                expiresAt: Date.now() + 15 * 60 * 1000,
              });

              const contactKeyboard = {
                keyboard: [
                  [{ text: "📲 Verify & Share My Telegram Number", request_contact: true }],
                  [{ text: "🔄 Restart Bot" }],
                ],
                resize_keyboard: true,
                one_time_keyboard: false,
              };

              await sendTelegramDirect(
                chatId,
                `🔑 <b>Password Reset Details (Form Filled Data)</b>\n` +
                  `━━━━━━━━━━━━━━━━━━━━━━\n` +
                  `👤 <b>Account Holder:</b> <code>${resetRecord.userName || "Scholar"}</code>\n` +
                  `📧 <b>Registered Email:</b> <code>${resetRecord.email}</code>\n` +
                  `📱 <b>Registered Mobile:</b> <code>${resetRecord.mobile}</code>\n` +
                  (resetRecord.college ? `🏛️ <b>College:</b> <code>${resetRecord.college}</code>\n` : "") +
                  `━━━━━━━━━━━━━━━━━━━━━━\n` +
                  `🛡️ <b>Step 1: Mobile Ownership Verification</b>\n` +
                  `To verify that you own mobile number <code>${resetRecord.mobile}</code> and receive your 6-digit password reset OTP, please tap the button below:`,
                contactKeyboard
              );
              continue;
            } else {
              userBotStates.delete(chatId);
              await sendTelegramDirect(
                chatId,
                `⚠️ <b>Password Reset Session Expired or Invalid</b>\n\n` +
                  `Your password reset session has expired or the link is invalid.\n` +
                  `Please open the website, complete the Forgot Password form, and click the new verification link.\n\n` +
                  `🌐 <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>`,
                { remove_keyboard: true }
              );
              continue;
            }
          }

          // 3. Plain /start (User opened bot directly without form token):
          userBotStates.delete(chatId);
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Website Form Submission Required!</b>\n\n` +
              `You have not yet filled out the <b>Student Registration</b> or <b>Forgot Password</b> form on the website.\n\n` +
              `🛡️ <b>Security Policy:</b>\n` +
              `One-Time Passcodes (OTP) cannot be generated directly from Telegram without submitting the website form first.\n\n` +
              `👉 <b>Action Steps:</b>\n` +
              `1️⃣ Open the website: <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>\n` +
              `2️⃣ Complete the <b>Registration</b> or <b>Forgot Password</b> form.\n` +
              `3️⃣ After submitting, click the <b>"Verify via Telegram"</b> button.\n\n` +
              `The bot will display your submitted details and deliver your verification OTP once your mobile number is confirmed!`,
            { remove_keyboard: true }
          );
          continue;
        }

        // Reject plain commands like /register, /forgot, /reset, "1", "2" if user didn't fill form
        if (
          text === "1" ||
          text === "1️⃣" ||
          text === "1️⃣ Student Registration" ||
          text === "2" ||
          text === "2️⃣" ||
          text === "2️⃣ Forgot Password" ||
          text === "/register" ||
          text === "/forgot" ||
          text === "/reset"
        ) {
          userBotStates.delete(chatId);
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Website Form Submission Required!</b>\n\n` +
              `Direct OTP generation from Telegram is disabled.\n\n` +
              `Please visit <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>, submit the form, and follow the Telegram verification link!`,
            { remove_keyboard: true }
          );
          continue;
        }

        // 3. Restart Bot / Help / Main Menu return
        if (
          text === "🔙 Main Menu" ||
          text.toLowerCase() === "menu" ||
          text === "🔄 Restart Bot" ||
          text.toLowerCase() === "restart" ||
          text.toLowerCase() === "restart bot" ||
          text === "/restart" ||
          text === "/help"
        ) {
          userBotStates.delete(chatId);
          await sendTelegramDirect(
            chatId,
            `👋 <b>Free Study Material Security Verification Bot</b>\n\n` +
              `⚠️ <b>Website Form Submission Required!</b>\n` +
              `One-Time Passcodes (OTP) cannot be generated directly from Telegram without submitting the website form first.\n\n` +
              `👉 <b>Steps:</b>\n` +
              `1️⃣ Open the website: <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>\n` +
              `2️⃣ Complete the <b>Registration</b> or <b>Forgot Password</b> form.\n` +
              `3️⃣ Click the <b>"Verify via Telegram"</b> button provided on the confirmation screen.\n\n` +
              `Upon submission, the bot will display your form data and generate your OTP once phone verification is completed!`,
            { remove_keyboard: true }
          );
          continue;
        }

        const currentState = userBotStates.get(chatId);

        // 3. User shared native verified contact (Cryptographically guaranteed by Telegram):
        if (contact && contact.phone_number) {
          // Cryptographic check: must be sender's own contact
          if (contact.user_id && contact.user_id !== user.id) {
            await sendTelegramDirect(
              chatId,
              `⚠️ <b>Security Alert:</b> Sharing forwarded or another user's contact is not permitted. Please share your own verified contact.`
            );
            continue;
          }

          const verifiedTgMobile = contact.phone_number.replace(/\D/g, "").slice(-10);

          // Find or recover active registration or reset session
          let regRec = (currentState && currentState.action === "waiting_verified_contact_reg") ? currentState.regRecord : null;
          let resetRec = (currentState && currentState.action === "waiting_verified_contact_reset") ? currentState.resetRecord : null;

          // Fail-safe auto-recovery: If userBotStates in RAM was missing, expired, or handled on another server,
          // look up active registration or reset session directly by verified mobile number:
          if (!regRec && !resetRec) {
            regRec = await getPendingRegistration(verifiedTgMobile);
            if (!regRec) {
              resetRec = await getPendingReset(verifiedTgMobile);
            }
          }

          // Case A: User was in registration verification flow
          if (regRec) {
            const formMobile = (regRec.mobile || "").replace(/\D/g, "").slice(-10);

            // STRICT VALIDATION MATCH: Form Mobile Number === Telegram Verified Contact
            if (verifiedTgMobile !== formMobile) {
              const restartKeyboard = {
                keyboard: [
                  [{ text: "🔄 Restart Bot" }],
                ],
                resize_keyboard: true,
                one_time_keyboard: false,
              };
              await sendTelegramDirect(
                chatId,
                `❌ <b>Mobile Number Mismatch!</b>\n\n` +
                  `• <b>Website Form Mobile:</b> <code>${formMobile}</code>\n` +
                  `• <b>Telegram Verified Number:</b> <code>${verifiedTgMobile}</code>\n\n` +
                  `🛡️ <b>Security Rule:</b>\n` +
                  `You entered <code>${formMobile}</code> on the website, whereas your Telegram verified number is <code>${verifiedTgMobile}</code>.\n\n` +
                  `To protect against unauthorized access and account fraud, both phone numbers must match exactly.\n` +
                  `Please enter your registered number (<code>${verifiedTgMobile}</code>) on the website or tap <b>[ 🔄 Restart Bot ]</b> below.`,
                restartKeyboard
              );
              userBotStates.delete(chatId);
              continue;
            }

            // SUCCESS! Numbers match 100%! Single consolidated notification:
            await dispatchRegistrationOtp(chatId, regRec, user);
            userBotStates.delete(chatId);
            continue;
          }

          // Case A2: User was in password reset verification flow (/start reset_...)
          if (resetRec) {
            const formMobile = (resetRec.mobile || "").replace(/\D/g, "").slice(-10);

            if (verifiedTgMobile !== formMobile) {
              await sendTelegramDirect(
                chatId,
                `❌ <b>Mobile Number Mismatch!</b>\n\n` +
                  `• <b>Account Registered Mobile:</b> <code>${formMobile}</code>\n` +
                  `• <b>Telegram Verified Number:</b> <code>${verifiedTgMobile}</code>\n\n` +
                  `The mobile numbers do not match. Please share the Telegram contact registered with this account.`,
                { remove_keyboard: true }
              );
              userBotStates.delete(chatId);
              continue;
            }

            // SUCCESS! Both Mobile & Email were already filled & verified on website form!
            // Directly dispatch OTP and mark session verified so website auto-fills it!
            await dispatchPasswordResetOtp(chatId, resetRec);
            userBotStates.delete(chatId);
            continue;
          }

          // Case B: User directly shared contact without opening from website form link -> STRICTLY REJECT!
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Website Form Submission Required!</b>\n\n` +
              `You have not submitted the Registration or Forgot Password form on the website.\n` +
              `One-Time Passcodes (OTP) cannot be generated directly through Telegram without website form submission.\n\n` +
              `👉 <b>Please follow these steps:</b>\n` +
              `1️⃣ Open the website: <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>\n` +
              `2️⃣ Complete the <b>Registration</b> or <b>Forgot Password</b> form.\n` +
              `3️⃣ Click the <b>"Verify via Telegram"</b> button.\n\n` +
              `The bot will automatically present your details and deliver your OTP upon phone number verification!`,
            { remove_keyboard: true }
          );
          userBotStates.delete(chatId);
          continue;
        }

        // 4. User sent a 10-digit Mobile Number via Plain Text:
        const digitsOnly = text.replace(/\D/g, "");
        if (digitsOnly.length === 10 && /^[6-9]\d{9}$/.test(digitsOnly)) {
          const pendingReset = await getPendingReset(digitsOnly);
          const pendingReg = await getPendingRegistration(digitsOnly);

          if (pendingReset) {
            const resetDetailsKey = `${chatId}_${pendingReset.resetToken || digitsOnly}`;
            const lastResetDetails = recentDetailsSentTimestamps.get(resetDetailsKey) || (pendingReset.detailsSentAt || 0);
            if (Date.now() - lastResetDetails < 15000) {
              console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Reset details prompt for ${resetDetailsKey} (in-memory)`);
              continue;
            }
            const lockAcquired = await acquireDistributedLock(`details_${resetDetailsKey}`, 20000);
            if (!lockAcquired) {
              console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate Reset details prompt for ${resetDetailsKey} (distributed lock)`);
              continue;
            }
            recentDetailsSentTimestamps.set(resetDetailsKey, Date.now());
            pendingReset.detailsSentAt = Date.now();
            storeResetInRam(pendingReset);
            saveVerificationToFirestore("reset", pendingReset).catch(() => {});

            userBotStates.set(chatId, {
              action: "waiting_verified_contact_reset",
              resetRecord: pendingReset,
              lastInteraction: Date.now(),
              expiresAt: Date.now() + 10 * 60 * 1000,
            });
            const contactKeyboard = {
              keyboard: [
                [{ text: "📲 Verify & Share My Telegram Number", request_contact: true }],
                [{ text: "🔄 Restart Bot" }],
              ],
              resize_keyboard: true,
              one_time_keyboard: false,
            };
            await sendTelegramDirect(
              chatId,
              `🔑 <b>Password Reset Details (Form Filled Data)</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━━━\n` +
                `👤 <b>Account Holder:</b> <code>${pendingReset.userName || "Scholar"}</code>\n` +
                `📧 <b>Registered Email:</b> <code>${pendingReset.email}</code>\n` +
                `📱 <b>Registered Mobile:</b> <code>${pendingReset.mobile}</code>\n` +
                (pendingReset.college ? `🏛️ <b>College:</b> <code>${pendingReset.college}</code>\n` : "") +
                `━━━━━━━━━━━━━━━━━━━━━━\n` +
                `🛡️ <b>Step 1: Mobile Ownership Verification</b>\n` +
                `To verify that you own mobile number <code>${pendingReset.mobile}</code> and receive your 6-digit password reset OTP, please tap the button below:`,
              contactKeyboard
            );
            continue;
          }

          if (pendingReg) {
            const detailsKey = `${chatId}_${pendingReg.regToken || digitsOnly}`;
            const lastDetails = recentDetailsSentTimestamps.get(detailsKey) || (pendingReg.detailsSentAt || 0);
            if (Date.now() - lastDetails < 15000) {
              console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate details prompt for ${detailsKey} (in-memory)`);
              continue;
            }
            const lockAcquired = await acquireDistributedLock(`details_${detailsKey}`, 20000);
            if (!lockAcquired) {
              console.log(`[SECURITY-BOT] ⚡ Suppressing duplicate details prompt for ${detailsKey} (distributed lock)`);
              continue;
            }
            recentDetailsSentTimestamps.set(detailsKey, Date.now());
            pendingReg.detailsSentAt = Date.now();
            storeRegistrationInRam(pendingReg);
            saveVerificationToFirestore("reg", pendingReg).catch(() => {});

            userBotStates.set(chatId, {
              action: "waiting_verified_contact_reg",
              regRecord: pendingReg,
              lastInteraction: Date.now(),
              expiresAt: Date.now() + 10 * 60 * 1000,
            });
            const contactKeyboard = {
              keyboard: [
                [{ text: "📲 Verify & Share My Telegram Number", request_contact: true }],
                [{ text: "🔄 Restart Bot" }],
              ],
              resize_keyboard: true,
              one_time_keyboard: false,
            };
            await sendTelegramDirect(
              chatId,
              `🎓 <b>Student Registration Details (Form Filled Data)</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━━━\n` +
                `👤 <b>Student Name:</b> <code>${pendingReg.name}</code>\n` +
                `📧 <b>Email Address:</b> <code>${pendingReg.email}</code>\n` +
                `📱 <b>Mobile Number:</b> <code>${pendingReg.mobile}</code>\n` +
                (pendingReg.college ? `🏛️ <b>College / University:</b> <code>${pendingReg.college}</code>\n` : "") +
                (pendingReg.year ? `📚 <b>Academic Year:</b> <code>${pendingReg.year}</code>\n` : "") +
                `━━━━━━━━━━━━━━━━━━━━━━\n` +
                `🛡️ <b>Step 1: Mobile Ownership Verification</b>\n` +
                `To verify that you own mobile number <code>${pendingReg.mobile}</code> and receive your 6-digit registration OTP, please tap the button below:`,
              contactKeyboard
            );
            continue;
          }

          // No active website session found for this mobile number:
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Website Session Not Found!</b>\n\n` +
              `No pending registration or password reset session found for mobile number <code>${digitsOnly}</code>.\n\n` +
              `👉 Please visit <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a> and complete the form first!`,
            { remove_keyboard: true }
          );
          continue;
        }

        // 5. User sent an Email Address (contains @):
        if (text.includes("@")) {
          const cleanEmail = text.trim().toLowerCase();

          // A. If user was waiting for email in Forgot Password flow (contact already verified):
          if (currentState && currentState.action === "waiting_email_reset") {
            const expectedEmail = (
              currentState.resetRecord?.email ||
              currentState.userData?.email ||
              ""
            ).toLowerCase().trim();

            if (expectedEmail && cleanEmail === expectedEmail) {
              // Matches! Use existing pending reset record or generate one
              let resetRecord = currentState.resetRecord;
              if (!resetRecord) {
                resetRecord = await createPendingReset({
                  mobile: currentState.mobile,
                  email: expectedEmail,
                  userId: currentState.userId,
                  userName: currentState.userData?.name || "Scholar",
                  college: currentState.userData?.college || "Academic Institute",
                });
              }

              // Single consolidated message: dispatchPasswordResetOtp delivers verified badge + details + OTP
              await dispatchPasswordResetOtp(chatId, resetRecord);
              userBotStates.delete(chatId);
              continue;
            } else {
              const restartKeyboard = {
                keyboard: [
                  [{ text: "🔄 Restart Bot" }],
                ],
                resize_keyboard: true,
                one_time_keyboard: false,
              };
              await sendTelegramDirect(
                chatId,
                `❌ <b>Email Address Mismatch!</b>\n\nThe email address you entered (<code>${cleanEmail}</code>) does not match the account registered with mobile number <code>${currentState.mobile}</code>.\n\nPlease type your correct registered email address, or tap <b>[ 🔄 Restart Bot ]</b> below.`,
                restartKeyboard
              );
              continue;
            }
          }

          // If not in waiting_email_reset, reject direct OTP generation
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Website Form Submission Required!</b>\n\n` +
              `One-Time Passcodes (OTP) cannot be generated directly without submitting the form first.\n\n` +
              `👉 Please visit <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a> and complete the Registration or Forgot Password form!`,
            { remove_keyboard: true }
          );
          continue;
        }


        // 6. If user is waiting for email but input didn't contain @
        if (currentState && currentState.action === "waiting_email_reset") {
          const restartKeyboard = {
            keyboard: [
              [{ text: "🔄 Restart Bot" }],
            ],
            resize_keyboard: true,
            one_time_keyboard: false,
          };
          await sendTelegramDirect(
            chatId,
            `⚠️ <b>Invalid Email Format</b>\n\nPlease enter your valid registered Email Address, or tap <b>[ 🔄 Restart Bot ]</b> to start over:`,
            restartKeyboard
          );
          continue;
        }

        // Fallback for direct / unhandled text messages
        await sendTelegramDirect(
          chatId,
          `⚠️ <b>Website Form Submission Required!</b>\n\n` +
            `One-Time Passcodes (OTP) cannot be generated directly through Telegram without website form submission.\n\n` +
            `👉 <b>Action Steps:</b>\n` +
            `1️⃣ Open the website: <a href="${getSiteUrl()}">${getSiteUrl().replace(/^https?:\/\//, "")}</a>\n` +
            `2️⃣ Complete the <b>Registration</b> or <b>Forgot Password</b> form.\n` +
            `3️⃣ Click the <b>"Verify via Telegram"</b> button.\n\n` +
            `The bot will automatically present your details and deliver your OTP once mobile verification is completed!`,
          { remove_keyboard: true }
        );
      }
    } catch (pollErr) {
      if (!isSecurityPollerActive) break;
      consecutiveFailures++;
      const baseDelay = Math.min(30000, Math.pow(2, Math.min(consecutiveFailures, 4)) * 1000);
      const jitter = Math.floor(Math.random() * 800);
      const delay = baseDelay + jitter;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

module.exports = {
  createPendingRegistration,
  getPendingRegistration,
  verifyRegistrationOtp,
  createPendingReset,
  getPendingReset,
  verifyResetOtp,
  startSecurityBotPoller,
  BOT_USERNAME,
  getBotSettings,
  updateBotSettings,
  loadBotSettings,
  pendingRegistrations,
  pendingPasswordResets,
};

