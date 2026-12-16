/**
 * ============================================================================
 * 🛡️ ZERO-TRUST CLIENT ANTI-TAMPER & DEFENSE SECURITY ROUTE
 * ============================================================================
 * - Captures frontend console tampering, script injections & prototype hijacking
 * - 3-Strike Warning & Auto-Block Enforcement
 * - Direct alerts to Telegram Supergroup Topic 6
 * - Automatic IP Jail Detention & Database Account Ban on 3rd violation
 * ============================================================================
 */

const express = require("express");
const router = express.Router();
const jwt = require("jsonwebtoken");
const { JWT_SECRET, authenticateToken, requireAdmin, setRevokedTokenVersion } = require("../middleware/auth");
const { apiLimiter = (req, res, next) => next() } = require("../middleware/rateLimit");
const { db } = require("../firebase");
const { tursoClient } = require("../services/tursoService");
const {
  jailSpecificIp,
  jailSpecificDevice,
  unjailDevice,
  unjailIp,
  unjailByIncident,
  isIncidentPardoned,
  addPardonedIncident,
  getJailStatus,
  getClientIp,
} = require("../middleware/ipJail");
const { sendTelegramAuthNotice } = require("../services/emailService");
const { decryptUserObject } = require("../utils/cryptoVault");

// Memory cache to track strikes per IP & user (TTL 24 hours)
const tamperStrikes = new Map(); // key -> { count: number, violations: Array, lastAt: number }
const ipTamperEscalation = new Map(); // ip -> { events: Array<{ actor: string, ts: number }>, lastAt: number }
const recentAppeals = new Map(); // key -> timestamp (rate limit appeals)
const telegramAlertCooldown = new Map(); // key -> timestamp (prevents Telegram Topic 6 flooding)

const IP_ESCALATION_WINDOW_MS = 15 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [key, val] of tamperStrikes.entries()) {
    if (now - val.lastAt > 24 * 60 * 60 * 1000) {
      tamperStrikes.delete(key);
    }
  }
  for (const [ipKey, val] of ipTamperEscalation.entries()) {
    if (now - val.lastAt > IP_ESCALATION_WINDOW_MS) {
      ipTamperEscalation.delete(ipKey);
    }
  }
  for (const [k, time] of recentAppeals.entries()) {
    if (now - time > 24 * 60 * 60 * 1000) recentAppeals.delete(k);
  }
  if (recentAppeals.size > 1000) recentAppeals.clear();
  for (const [k, time] of telegramAlertCooldown.entries()) {
    if (now - time > 60 * 1000) telegramAlertCooldown.delete(k);
  }
}, 60 * 60 * 1000).unref();

function safeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function parseCleanDeviceInfo(ua) {
  if (!ua) return { device: "Unknown Device", browser: "Unknown Browser", os: "Unknown OS", cleanLabel: "Unknown Device" };

  let device = "💻 PC / Desktop";
  let os = "Desktop OS";
  let browser = "Web Browser";

  // OS & Device Detection
  if (/iPhone/i.test(ua)) {
    device = "📱 Apple iPhone";
    const match = ua.match(/OS (\d+[_\d]*)/i);
    os = match ? `iOS ${match[1].replace(/_/g, ".")}` : "iOS";
  } else if (/iPad/i.test(ua)) {
    device = "📱 Apple iPad";
    os = "iPadOS";
  } else if (/Android/i.test(ua)) {
    device = "📱 Android Mobile / Tablet";
    const match = ua.match(/Android (\d+(\.\d+)*)/i);
    os = match ? `Android ${match[1]}` : "Android";
  } else if (/Windows NT 10\.0/i.test(ua)) {
    device = "💻 PC / Laptop";
    os = "Windows 10/11";
  } else if (/Macintosh/i.test(ua)) {
    device = "💻 Apple Mac";
    os = "macOS";
  } else if (/Linux/i.test(ua)) {
    device = "💻 Linux Workstation";
    os = "Linux";
  }

  // Browser Detection (Special attention to iOS CriOS / FxiOS / EdgiOS)
  if (/CriOS\/(\d+(\.\d+)*)/i.test(ua)) {
    const v = ua.match(/CriOS\/(\d+(\.\d+)*)/i)[1];
    browser = `Google Chrome for iOS (CriOS v${v})`;
  } else if (/FxiOS\/(\d+(\.\d+)*)/i.test(ua)) {
    const v = ua.match(/FxiOS\/(\d+(\.\d+)*)/i)[1];
    browser = `Mozilla Firefox for iOS (v${v})`;
  } else if (/EdgiOS\/(\d+(\.\d+)*)/i.test(ua)) {
    const v = ua.match(/EdgiOS\/(\d+(\.\d+)*)/i)[1];
    browser = `Microsoft Edge for iOS (v${v})`;
  } else if (/Edg\/(\d+(\.\d+)*)/i.test(ua)) {
    const v = ua.match(/Edg\/(\d+(\.\d+)*)/i)[1];
    browser = `Microsoft Edge (v${v})`;
  } else if (/Chrome\/(\d+(\.\d+)*)/i.test(ua)) {
    const v = ua.match(/Chrome\/(\d+(\.\d+)*)/i)[1];
    browser = `Google Chrome (v${v})`;
  } else if (/Firefox\/(\d+(\.\d+)*)/i.test(ua)) {
    const v = ua.match(/Firefox\/(\d+(\.\d+)*)/i)[1];
    browser = `Mozilla Firefox (v${v})`;
  } else if (/Version\/(\d+(\.\d+)*).*Safari/i.test(ua)) {
    const v = ua.match(/Version\/(\d+(\.\d+)*)/i)[1];
    browser = `Apple Safari (v${v})`;
  } else if (/Safari/i.test(ua)) {
    browser = `Apple Safari`;
  }

  return { device, os, browser, cleanLabel: `${device} • ${os} • ${browser}` };
}

/**
 * Dispatch Telegram Security Alert directly to Security Supergroup Topic 6
 * (Stopped dispatch to Chat Audit Topic 35 per administrator directive)
 */
async function dispatchTamperTelegramAlert({
  user,
  ip,
  detail,
  strikeCount,
  isBlocked,
  deviceInfo,
  pageUrl,
  forensics,
}) {
  const isBanned = strikeCount >= 3 || isBlocked;
  const statusBadge = isBanned
    ? "🚫 <b>[CRITICAL: USER AUTO-BLOCKED - 3RD DEVTOOLS TAMPER ATTEMPT]</b>"
    : `⚠️ <b>[SECURITY WARNING: DEVTOOLS / CONSOLE INSPECTION DETECTED (Strike ${strikeCount}/3)]</b>`;

  const actionText = isBanned
    ? "❌ <b>Account Permanently Banned in Database & IP Jailed for 24 Hours</b>"
    : "⚠️ <b>On-Screen Warning Modal Displayed to Student</b>";

  const cleanInfo = parseCleanDeviceInfo(deviceInfo);

  const messageText = [
    statusBadge,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    `👤 <b>Student:</b> ${safeHtml(user.name || "Unauthenticated Guest")}`,
    `📧 <b>Email:</b> <code>${safeHtml(user.email || "N/A")}</code>`,
    user.mobile && user.mobile !== "N/A" ? `📱 <b>Mobile:</b> <code>${safeHtml(user.mobile)}</code>` : null,
    `📱 <b>Device:</b> ${cleanInfo.device} (${cleanInfo.os})`,
    `🌐 <b>Browser:</b> ${cleanInfo.browser}`,
    forensics?.ram || user?.memoryEstimate
      ? `⚙️ <b>Hardware:</b> ${safeHtml(forensics?.cores || user?.hardwareCores || "4 Cores")} • <b>${safeHtml(forensics?.ram || user?.memoryEstimate || "Standard RAM")}</b>${forensics?.storage || user?.storage ? ` • <b>${safeHtml(forensics?.storage || user?.storage)}</b>` : ""}`
      : user.college && user.college !== "N/A" ? `🏛️ <b>Hardware Profile:</b> ${safeHtml(user.college)}` : null,
    (forensics?.storage || user?.storage || user?.deviceSpecs?.storage) ? `💾 <b>Device Storage:</b> <code>${safeHtml(forensics?.storage || user?.storage || user?.deviceSpecs?.storage)}</code>` : null,
    forensics?.gpu || user?.gpuRenderer ? `🎮 <b>GPU Renderer:</b> <code>${safeHtml(forensics?.gpu || user?.gpuRenderer)}</code>` : null,
    forensics?.screen || user?.year ? `🖥️ <b>Display & Screen:</b> ${safeHtml(forensics?.screen || user?.year)}` : null,
    forensics?.touch || user?.touchSpec ? `👆 <b>Input:</b> ${safeHtml(forensics?.touch || user?.touchSpec)}` : null,
    forensics?.network || user?.networkType ? `📶 <b>Network:</b> ${safeHtml(forensics?.network || user?.networkType)}` : null,
    `🌐 <b>IP Address:</b> <code>${safeHtml(ip)}</code>`,
    pageUrl ? `📍 <b>Page / Route:</b> <code>${safeHtml(pageUrl)}</code>` : null,
    `⚠️ <b>Tampering Detected:</b>`,
    `<i>${safeHtml(detail || "Attempted to open DevTools / Inspect Mode")}</i>`,
    `🎯 <b>Total Strikes:</b> <b>${strikeCount} of 3</b>`,
    `🛡️ <b>Action Taken:</b> ${actionText}`,
    `🕒 <b>Time:</b> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`,
    `🔬 <b>Raw Client Agent:</b> <pre>${safeHtml(deviceInfo || "N/A")}</pre>`,
  ]
    .filter(Boolean)
    .join("\n");

  // 🛡️ Alert Throttling: Prevent Telegram Topic 6 flooding from automated scripts
  const cooldownKey = `${user?.id || ip || "guest"}_tamper`;
  const now = Date.now();
  if (now - (telegramAlertCooldown.get(cooldownKey) || 0) < 15000 && strikeCount < 3) {
    return; // Coalesce intermediate alerts within 15s window, but allow final block strike
  }
  telegramAlertCooldown.set(cooldownKey, now);

  // Dispatch strictly to Security Supergroup Topic 6 (@fsm_security_otp_bot)
  try {
    await sendTelegramAuthNotice({
      event: "DEVTOOLS_VIOLATION",
      user: {
        name: user.name || "Tamper Attacker",
        email: user.email || "N/A",
        mobile: user.mobile || "N/A",
        college: user.college || "N/A",
        ip: ip,
      },
      method: "Client-Side Anti-Tamper & DevTools Sensor (disable-devtool)",
      detail: messageText,
      threadId: process.env.TELEGRAM_TOPIC_SECURITY || "6",
    });
  } catch (err) {
    console.warn("[ANTI-TAMPER] Telegram Topic 6 alert notice:", err.message);
  }

  // Note: Topic 35 dispatch has been completely stopped per admin instruction to prevent alert spam in Chat Deletions Topic.
}

/**
 * POST /api/security/tamper-alert
 * Receives tamper beacon from client-side sensor with rate limiting
 */
router.post("/tamper-alert", apiLimiter, async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const { detail, context, clientStrikes, deviceInfo, pageUrl, user: clientUser, forensics } = req.body || {};

    // 1. Resolve Authenticated User if present
    let authUser = null;
    let userId = null;
    try {
      const authHeader = req.headers["authorization"];
      const token =
        (authHeader ? authHeader.split(" ")[1] : null) ||
        req.cookies?.fsm_token ||
        req.cookies?.token ||
        req.cookies?.vault_token;
      if (token) {
        authUser = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
        userId = authUser.id;
      }
    } catch (_) {}

    // Fetch full user details from Firestore if possible, fallback to clientUser or Guest
    let fullUser = authUser || clientUser || { name: "Guest Scholar", email: "N/A", mobile: "N/A" };
    if (clientUser && (!fullUser.email || fullUser.email === "N/A")) {
      fullUser = {
        name: clientUser.name || fullUser.name,
        email: clientUser.email || fullUser.email,
        mobile: clientUser.mobile || fullUser.mobile,
        college: clientUser.college || fullUser.college,
        year: clientUser.year || fullUser.year,
      };
    }
    if (db && userId && userId !== "admin-root") {
      try {
        const snap = await db.collection("users").doc(userId).get();
        if (snap.exists) {
          const decrypted = decryptUserObject(snap.data());
          fullUser = {
            id: userId,
            name: decrypted.name || fullUser.name,
            email: decrypted.email || fullUser.email,
            mobile: decrypted.mobile || fullUser.mobile,
            college: decrypted.college || fullUser.college,
            year: decrypted.year || fullUser.year,
          };
        }
      } catch (_) {}
    }

    // 🛡️ 1.5. Absolute Master Immunity for Administrators (Never record strikes, never jail IP/Device)
    // CRITICAL SECURITY HARDENING: ONLY verified JWT session (authUser) can grant admin immunity!
    const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
    const isAdminUser = Boolean(
      authUser &&
        (authUser.role === "admin" ||
          authUser.role === "half_admin" ||
          authUser.isMainAdmin ||
          authUser.isMasterAdmin ||
          authUser.id === "admin-root" ||
          (authUser.email && adminEmail && authUser.email.toLowerCase().trim() === adminEmail) ||
          (Array.isArray(authUser.permissions) && authUser.permissions.includes("all")))
    );

    if (isAdminUser) {
      try {
        const { registerAdminIp } = require("../middleware/ipJail");
        if (clientIp) registerAdminIp(clientIp);
      } catch (_) {}
      console.log(`[ANTI-TAMPER] 🛡️ Administrator session active (${authUser.email || authUser.name || clientIp}). Bypassing anti-tamper inspection.`);
      return res.json({
        success: true,
        action: "BYPASS",
        strikeCount: 0,
        isBlocked: false,
        message: "Administrator session immunity active.",
      });
    }

    // 2. Track Strike Count per User ID, Anonymous Guest UID, or IP Address
    const guestUid = clientUser?.guestUid || null;
    const strikeKey = userId || guestUid || clientIp;
    const now = Date.now();
    let currentRecord = tamperStrikes.get(strikeKey) || { count: 0, violations: [], lastAt: 0 };

    // De-bounce rapid multi-detector bursts: Enforce server-side strike accumulation
    const timeSinceLast = now - (currentRecord.lastAt || 0);
    if (timeSinceLast > 2500 || currentRecord.count === 0) {
      // Server increments strike incrementally to prevent DoS injection
      currentRecord.count += 1;
    }

    currentRecord.lastAt = now;
    currentRecord.violations.push({
      time: new Date().toISOString(),
      detail: detail || "Core API tampering",
      ip: clientIp,
      guestUid,
    });
    tamperStrikes.set(strikeKey, currentRecord);

    const effectiveStrikes = currentRecord.count;

    // 3. Check 3-Strike Threshold
    if (effectiveStrikes >= 3) {
      console.warn(`[ANTI-TAMPER] 🚨 3RD STRIKE DETECTED for ${strikeKey} (${fullUser.name} • ${fullUser.email}). AUTO-BLOCKING!`);

      // A. Permanent Block in Firestore Database (if user was authenticated)
      if (db && userId && userId !== "admin-root") {
        try {
          await db.collection("users").doc(userId).update({
            isBlocked: true,
            blockedReason: `Security Violation: Auto-blocked for repeated script/console tampering (3 strikes)`,
            blockedAt: new Date().toISOString(),
          });
          console.warn(`[ANTI-TAMPER] 🔒 User ${userId} (${fullUser.email}) set to isBlocked: true in Firestore.`);
        } catch (dbErr) {
          console.error("[ANTI-TAMPER] DB block error:", dbErr.message);
        }
      }

      // B. Permanent Block in Turso Database & Instant Active JWT Revocation (ONLY for verified authenticated users)
      if (userId && userId !== "admin-root" && typeof setRevokedTokenVersion === "function") {
        setRevokedTokenVersion(userId, Date.now());
      }
      if (tursoClient && authUser && authUser.email && authUser.email !== "N/A") {
        try {
          await tursoClient.execute({
            sql: `UPDATE users SET is_blocked = 1 WHERE email = ?`,
            args: [authUser.email.toLowerCase().trim()],
          }).catch(() => {});
        } catch (_) {}
      }

      // C. Dual-Key Detention: 24h Device Quarantine; Shared-Wi-Fi IP stays open for other students
      // unless deviceId is missing OR repeated/multi-device attacks originate from the same IP.
      // 🛡️ SECURITY FIX: Never quarantine arbitrary unauthenticated header deviceIds (prevents framing other devices)
      const incidentId = `FSM-SEC-${Math.floor(100000 + Math.random() * 900000)}`;
      const trustedCookieDevice = req.cookies?.fsm_device_id ? String(req.cookies.fsm_device_id) : "";
      const rawDeviceId = (trustedCookieDevice || (authUser ? String(req.headers["x-device-id"] || "") : ""))
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .slice(0, 128);
      const rawDeviceFp = String(req.headers["x-device-fp"] || "")
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, "")
        .slice(0, 64);

      // Device + Hardware Fingerprint are quarantined together for 24 hours (survives Incognito / cookie clear)
      const tamperReason = `Repeated client script tampering: 3 strikes exceeded (${fullUser.name})`;
      if (rawDeviceId) {
        jailSpecificDevice(rawDeviceId, tamperReason, 24 * 60 * 60 * 1000, incidentId, clientIp);
      }
      if (rawDeviceFp && rawDeviceFp !== rawDeviceId) {
        jailSpecificDevice(rawDeviceFp, tamperReason, 24 * 60 * 60 * 1000, incidentId, clientIp);
      }

      const actorKey = rawDeviceFp || rawDeviceId || strikeKey;
      const escRec = ipTamperEscalation.get(clientIp) || { events: [], lastAt: 0 };
      const recentEvents = escRec.events.filter((ev) => now - ev.ts < IP_ESCALATION_WINDOW_MS);
      recentEvents.push({ actor: actorKey, ts: now });
      if (ipTamperEscalation.size > 5000) {
        const oldestIp = ipTamperEscalation.keys().next().value;
        if (oldestIp) ipTamperEscalation.delete(oldestIp);
      }
      ipTamperEscalation.set(clientIp, { events: recentEvents, lastAt: now });

      const distinctActors = new Set(recentEvents.map((ev) => ev.actor)).size;
      const shouldJailIp = (!rawDeviceId && !rawDeviceFp) || distinctActors >= 2 || recentEvents.length >= 3;
      if (shouldJailIp) {
        const ipReason = (!rawDeviceId && !rawDeviceFp)
          ? `Repeated client script tampering without device fingerprint (${fullUser.name} • ${fullUser.email || clientIp})`
          : `Multi-attack tampering surge from same IP (${distinctActors} devices / ${recentEvents.length} bans in 15m)`;
        jailSpecificIp(clientIp, ipReason, 60 * 60 * 1000, incidentId, rawDeviceId || rawDeviceFp);
      } else {
        console.log(`[ANTI-TAMPER] 🛡️ Device/FP ${actorKey} jailed for 24h; shared IP ${clientIp} kept open for other Wi-Fi students (${recentEvents.length}/3 IP escalation).`);
      }

      // D. Dispatch Critical Ban Alert to Telegram Supergroup Topic 6
      await dispatchTamperTelegramAlert({
        user: fullUser,
        ip: clientIp,
        detail: detail || "Repeated script tampering violations",
        strikeCount: effectiveStrikes,
        isBlocked: true,
        deviceInfo,
        pageUrl,
        forensics,
      });

      const detentionMs = 24 * 60 * 60 * 1000;
      const autoReleaseTime = Date.now() + detentionMs;

      return res.json({
        success: true,
        action: "BAN",
        incidentId,
        strikeCount: effectiveStrikes,
        isBlocked: true,
        durationMs: detentionMs,
        durationLabel: "24 Hours",
        policyName: "Client Script / DevTools Tamper (Strike 3)",
        autoReleasePolicy: "✅ Auto-release after 24h",
        adminPardon: "Can be instantly pardoned by Administrator upon review",
        targetTimestamp: autoReleaseTime,
        autoReleaseAt: new Date(autoReleaseTime).toISOString(),
        message: `Security Violation: Repeated script tampering detected (3/3 strikes). Your connection is detained in security quarantine for 24 Hours. Incident: ${incidentId}`,
      });
    }

    // Less than 3 strikes: Warning Mode
    console.warn(`[ANTI-TAMPER] ⚠️ Strike ${effectiveStrikes}/3 for ${strikeKey} (${fullUser.email}). Warning dispatched.`);

    // Dispatch Warning Alert to Telegram Supergroup Topic 6
    await dispatchTamperTelegramAlert({
      user: fullUser,
      ip: clientIp,
      detail: detail || "Script modification attempt",
      strikeCount: effectiveStrikes,
      isBlocked: false,
      deviceInfo,
      pageUrl,
      forensics,
    });

    return res.json({
      success: true,
      action: "WARN",
      strikeCount: effectiveStrikes,
      isBlocked: false,
      warningMessage: `⚠️ Security Warning (Attempt ${effectiveStrikes} of 3): Unauthorized script modification or console tampering detected. Continuing will result in an immediate permanent ban and database termination.`,
    });
  } catch (err) {
    console.error("[ANTI-TAMPER-ERROR]", err);
    return res.status(500).json({ success: false, message: "Security engine error: " + err.message });
  }
});

/**
 * POST /api/security/anti-bot-alert
 * Dispatches Anti-Bot & Multi-Account Forensics Alert strictly to FSM Security Bot Topic 6
 */
router.post("/anti-bot-alert", apiLimiter, async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const { user, reason, deviceSpecs, accountsDetected } = req.body || {};

    const messageText = [
      `🤖 <b>[SECURITY ALERT: ANTI-BOT & MULTI-ACCOUNT FORENSICS]</b>`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `👤 <b>Student:</b> ${safeHtml(user?.name || "Suspicious Device Session")}`,
      `📧 <b>Email:</b> <code>${safeHtml(user?.email || "N/A")}</code>`,
      `🌐 <b>IP Address:</b> <code>${safeHtml(clientIp)}</code>`,
      `💻 <b>Hardware Spec:</b> ${safeHtml(deviceSpecs?.label || (deviceSpecs?.cores ? `${deviceSpecs.cores} Cores, ${deviceSpecs.memoryGB}GB RAM` : "Client Hardware"))}${deviceSpecs?.storage ? ` • ${safeHtml(deviceSpecs.storage)}` : ""}`,
      deviceSpecs?.storage ? `💾 <b>Device Storage:</b> <code>${safeHtml(deviceSpecs.storage)}</code>` : null,
      accountsDetected ? `👥 <b>Linked Accounts Detected:</b> <code>${safeHtml(String(accountsDetected))}</code>` : null,
      `⚠️ <b>Forensic Anomaly:</b>`,
      `<i>${safeHtml(reason || "Automated headless browser or multi-account clone cluster detected.")}</i>`,
      `🎯 <b>Route Target:</b> <b>FSM Security Supergroup Topic 6</b>`,
      `🕒 <b>Time:</b> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`,
    ]
      .filter(Boolean)
      .join("\n");

    await sendTelegramAuthNotice({
      event: "SECURITY_ALERT",
      user: user || { name: "Anti-Bot Forensics", email: "bot-detection@studyvault.in", ip: clientIp },
      method: "Advanced Anti-Bot & Forensics Engine",
      detail: messageText,
    });

    return res.json({ success: true, message: "Forensic alert recorded." });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/security/jail-appeal
 * Allows a quarantined user or shared-campus student to appeal detention
 * Strictly dispatches to Topic 750 (🛡️ IP Jail & Security Appeals)
 */
router.post("/jail-appeal", apiLimiter, async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const { incidentId, name, email, mobile, message, deviceId } = req.body || {};
    const effectiveDevId = (deviceId || req.headers["x-device-id"] || req.cookies?.fsm_device_id || "").trim();

    const dedupKey = `${clientIp}_${effectiveDevId}`;
    const now = Date.now();
    if (recentAppeals.has(dedupKey) && (now - recentAppeals.get(dedupKey) < 3 * 60 * 1000)) {
      return res.status(429).json({
        success: false,
        message: "An appeal was recently submitted for this connection. Please wait a few moments for admin review.",
      });
    }
    recentAppeals.set(dedupKey, now);

    const safeIncId = (incidentId || `FSM-SEC-${Math.floor(100000 + Math.random() * 900000)}`).trim();

    const messageText = [
      `🛡️ <b>[SECURITY QUARANTINE / IP JAIL APPEAL]</b>`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `🆔 <b>Incident ID:</b> <code>${safeHtml(safeIncId)}</code>`,
      `👤 <b>Student Name:</b> ${safeHtml(name || "Student Visitor")}`,
      `📧 <b>Email:</b> <code>${safeHtml(email || "Not Provided")}</code>`,
      mobile ? `📱 <b>Mobile:</b> <code>${safeHtml(mobile)}</code>` : null,
      `🌐 <b>Public IP:</b> <code>${safeHtml(clientIp)}</code>`,
      effectiveDevId ? `📱 <b>Device Hash:</b> <code>${safeHtml(effectiveDevId.slice(0, 16))}...</code>` : null,
      `💬 <b>Appeal Statement:</b>`,
      `<i>${safeHtml(message || "Student submitted pardon request for security detention.")}</i>`,
      `━━━━━━━━━━━━━━━━━━━━━━`,
      `🎯 <b>Target:</b> <b>🛡️ IP Jail & Security Appeals (Topic 750)</b>`,
      `⚡ <b>Admin Action Choices:</b>`,
      `• <b>Pardon Device Only:</b> Releases only this student's device (safeguards campus network)`,
      `• <b>Pardon Entire IP:</b> Unjails the entire public IP address for all students`,
      `🕒 <b>Time:</b> ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`,
    ]
      .filter(Boolean)
      .join("\n");

    // Keep callback_data strictly <= 64 bytes (Telegram Bot API hard limit; IPv6/deviceId resolved server-side by incidentId)
    const shortIncId = safeIncId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: "📱 Pardon Device Only", callback_data: `appeal:pardon_dev:${shortIncId}` },
          { text: "🌐 Pardon Entire IP", callback_data: `appeal:pardon_ip:${shortIncId}` },
        ],
        [
          { text: "❌ Reject Appeal", callback_data: `appeal:deny:${shortIncId}` },
        ]
      ],
    };

    // Dispatch strictly to Topic 750 in Security Supergroup
    await sendTelegramAuthNotice({
      event: "IP_JAIL_APPEAL",
      user: {
        name: name || "Appealing Student",
        email: email || "N/A",
        mobile: mobile || "N/A",
        ip: clientIp,
      },
      method: "Web Security Appeal Form",
      detail: messageText,
      threadId: process.env.TELEGRAM_TOPIC_IP_APPEAL || "750",
      replyMarkup,
    });

    // Save record to Turso 4 (fsm-studet-session: Dedicated Security & Appeals Vault)
    try {
      const { saveTursoJailAppeal } = require("../services/tursoStudentVaultService");
      await saveTursoJailAppeal({
        incidentId: safeIncId,
        name: name || "Student",
        email: email || "",
        mobile: mobile || "",
        message: message || "",
        ip: clientIp,
        deviceId: effectiveDevId,
        status: "pending",
      });
    } catch (_) {}

    // Save record to database fallback if available
    if (db) {
      try {
        await db.collection("jail_appeals").add({
          incidentId: safeIncId,
          name: name || "Student",
          email: email || "",
          mobile: mobile || "",
          message: message || "",
          ip: clientIp,
          deviceId: effectiveDevId,
          status: "pending",
          createdAt: new Date().toISOString(),
        });
      } catch (_) {}
    }

    return res.json({
      success: true,
      message: `Appeal for incident ${safeIncId} has been successfully logged and sent to Administrator for review.`,
      incidentId: safeIncId,
    });
  } catch (err) {
    console.error("[SECURITY-APPEAL-ERROR]", err);
    return res.status(500).json({ success: false, message: "Appeal processing error: " + err.message });
  }
});

/**
 * GET /api/security/check-pardon
 * Dedicated safe endpoint: Returns pardoned: true if Admin unjailed this incident,
 * unblocked the student account, or released all device/IP detentions.
 * Never triggers false client reloads or resets the timer!
 */
router.get("/check-pardon", async (req, res) => {
  const incidentId = (req.query?.incidentId || "").trim();
  const clientIp = getClientIp(req);
  const deviceId = (req.headers["x-device-id"] || req.cookies?.fsm_device_id || req.query?.deviceId || "").trim();

  let pardoned = false;
  if (incidentId && typeof isIncidentPardoned === "function") {
    pardoned = isIncidentPardoned(incidentId, clientIp, deviceId);
  }

  // 🛡️ Intelligent Account Ban Auto-Pardon Check
  // SECURITY FIX: Require authenticated JWT matching the banned account to prevent unauthenticated email enumeration
  if (!pardoned && incidentId.startsWith("FSM-BAN-")) {
    let callerUser = null;
    try {
      const authHeader = req.headers["authorization"] || "";
      const rawTok =
        (authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null) ||
        req.cookies?.fsm_token ||
        req.cookies?.token ||
        req.cookies?.vault_token;
      if (rawTok) {
        callerUser = jwt.verify(rawTok, JWT_SECRET, { algorithms: ["HS256"] });
      }
    } catch (_) {}

    if (callerUser && callerUser.id) {
      try {
        let targetUser = null;
        if (db) {
          const directDoc = await db.collection("users").doc(String(callerUser.id)).get().catch(() => null);
          if (directDoc?.exists) {
            targetUser = directDoc.data();
          }
        }
        if (!targetUser) {
          try {
            const { getCachedUserByIdFromTurso } = require("../services/tursoUserCacheService");
            targetUser = await getCachedUserByIdFromTurso(String(callerUser.id));
          } catch (_) {}
        }

        if (targetUser) {
          const isNotBlocked = targetUser.isBlocked === false || !targetUser.isBlocked;
          if (isNotBlocked) {
            pardoned = true;
            if (typeof addPardonedIncident === "function") {
              addPardonedIncident(incidentId);
            }
          }
        }
      } catch (e) {
        console.warn("[CHECK-PARDON] Error checking account unblock status in DB:", e.message);
      }
    }
  }

  // 🛡️ Intelligent Device / IP Auto-Pardon Check
  // If the user's IP and Device are NOT jailed, and no active detention exists:
  if (!pardoned && typeof getJailStatus === "function") {
    const status = getJailStatus(clientIp, deviceId);
    if (!status.isJailed && !incidentId.startsWith("FSM-BAN-")) {
      pardoned = true;
    }
  }

  if (pardoned) {
    try { res.clearCookie("fsm_security_detained"); } catch (_) {}
  }

  return res.json({
    success: true,
    incidentId,
    pardoned,
  });
});

/**
 * GET /api/security/status
 * Check current IP & Device security detention status
 */
router.get("/status", (req, res) => {
  const clientIp = getClientIp(req);
  const deviceId = (req.headers["x-device-id"] || req.cookies?.fsm_device_id || req.query?.deviceId || "").trim();
  const status = getJailStatus(clientIp, deviceId);
  if (!status.isJailed) {
    try { res.clearCookie("fsm_security_detained"); } catch (_) {}
  }
  return res.json({
    success: true,
    ip: clientIp,
    ...status,
  });
});

/**
 * POST /api/security/unjail-incident
 * Release connection or incident from security quarantine (Administrator only)
 */
router.post("/unjail-incident", authenticateToken, requireAdmin, (req, res) => {
  try {
    const incidentId = (req.query?.incidentId || req.body?.incidentId || "").trim();
    const rawDeviceId = (req.headers["x-device-id"] || req.cookies?.fsm_device_id || req.body?.deviceId || req.query?.deviceId || "").trim();
    const clientIp = getClientIp(req);
    let ok = false;
    if (incidentId && typeof unjailByIncident === "function") {
      ok = unjailByIncident(incidentId) || ok;
    }
    if (clientIp && typeof unjailIp === "function") {
      ok = unjailIp(clientIp) || ok;
    }
    if (rawDeviceId && typeof unjailDevice === "function") {
      ok = unjailDevice(rawDeviceId) || ok;
    }
    // Clear strikes cache
    if (incidentId) tamperStrikes.delete(incidentId);
    if (clientIp) tamperStrikes.delete(clientIp);
    if (rawDeviceId) tamperStrikes.delete(rawDeviceId);

    try {
      res.clearCookie("fsm_security_detained");
    } catch (_) {}

    return res.json({
      success: true,
      released: ok,
      message: "Quarantine detention released.",
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

function clearTamperStrikes(key) {
  if (key) {
    tamperStrikes.delete(key);
  }
}
router.clearTamperStrikes = clearTamperStrikes;

module.exports = router;

