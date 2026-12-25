/**
 * 🤖 Dedicated Telegram Student Study Chat Bot
 * Token: process.env.TELEGRAM_MINI_APP_BOT_TOKEN || process.env.TELEGRAM_STUDENT_BOT_TOKEN
 *
 * Separate from Security OTP Bot (`securityBotService.js`) and Chat Audit Bot (`chatAuditBotService.js`).
 * Pure Bot Chat Experience:
 *   - /start, menu  -> Bot Menu (Login, New Register, Forgot Password, Search, Ask AI, Study Chat, PWA Install)
 *   - /login        -> Sign in inside the bot with Email + Password (password message auto-deleted)
 *   - /register     -> Create new student account inside the bot (password message auto-deleted)
 *   - /forgot       -> Forgot Password via 6-digit OTP (Telegram chat if linked, else registered Email)
 *   - /logout       -> Unlink Telegram chat from account
 *   - search <q>    -> Search Notes + [📖 Read] + [📥 Download PDF] directly in Bot
 *   - ask <q>       -> AI Doubt Solver (Nemotron 3.5 / AI fallback)
 *   - /chat         -> Live Student Chat Hall inside Bot (/exitchat to leave)
 *   - /install      -> Direct PWA Install page (/install — NO login page)
 */
const fs = require("fs");
const path = require("path");
const Module = require("module");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const QRCode = require("qrcode");
const { db } = require("../firebase");
const { JWT_SECRET } = require("../middleware/auth");
const { getSiteUrl } = require("../config/siteConfig");
const { getDocumentBufferFromChannel } = require("../telegram/mtproto");
const { getAllCachedNotes, upsertNoteInCache } = require("./tursoNotesCacheService");
const { cacheUserInTurso, getCachedUserByMobileFromTurso, getCachedUserByEmailFromTurso } = require("./tursoUserCacheService");
const { encryptUserObject, decryptUserObject, blindIndex } = require("../utils/cryptoVault");
const { checkAccountLockout, recordFailedAttempt, clearFailedAttempts } = require("../services/accountLockoutService");
const { validateStudentEmail } = require("../utils/disposableEmailBlocker");
const { sendForgotPasswordOtpEmail, sendSignupOtpEmail } = require("./emailService");
const { createHelpTicket, getTicketByCode, studentReplyHelpTicket } = require("./helpTicketService");
const {
  queryNvidiaText,
  queryGitHubModels,
  queryOpenRouter,
  isProviderConfigured,
} = require("./unifiedAiProviders");

let pollerRunning = false;
let pollOffset = 0;
let botEnabled = String(process.env.TELEGRAM_STUDENT_BOT_ENABLED || "true").toLowerCase() !== "false";
const chatModeUsers = new Map(); // chatId -> user
const aiModeUsers = new Set(); // chatId strings currently in AI Doubt mode
const loginFlowState = new Map(); // chatId -> { step, email }
const registerFlowState = new Map(); // chatId -> { mode, step, name, mobile, email, college, year, password, otp, expiresAt, attempts, tgName, tgDetails }
const forgotFlowState = new Map(); // chatId -> { step, email, userId, userName, otp, expiresAt, attempts }
const profileFlowState = new Map(); // chatId -> { field: "name" | "college" | "year" | "mobile" }
const uploadFlowState = new Map(); // chatId -> { step: "meta" | "files", subject, branch, year, count }
const helpFlowState = new Map(); // chatId -> { step: "category" | "guest_name" | "guest_email" | "question" | "track_code" | "reply_text", category, name, email, ticketCode }
const privateChatFlowState = new Map(); // chatId -> { step: "join_code" | "create_name" }
const otpCooldownMap = new Map(); // chatId -> lastOtpSentMs
const guestBotTickets = new Map(); // chatId -> Set<ticketCode>
const processedUpdateIds = new Set(); // deduplicate update_id across overlapping polls
const phoneMissCooldown = new Map(); // last10 -> timestamp (5-min negative cache for disaster scan)

function isBotEnabled() {
  return botEnabled;
}

function isPollerRunning() {
  return pollerRunning;
}

function isBotAdminUser(user) {
  if (!user || user.isBlocked) return false;
  const mainEmail = (process.env.MAIN_ADMIN_EMAIL || "").trim().toLowerCase();
  return Boolean(
    user.isMainAdmin ||
      user.isMasterAdmin ||
      user.role === "admin" ||
      (mainEmail && String(user.email || "").trim().toLowerCase() === mainEmail)
  );
}

let lastBotSettingSyncAt = 0;

async function setBotEnabled(enabled, updatedBy = "admin") {
  botEnabled = Boolean(enabled);
  lastBotSettingSyncAt = Date.now();
  if (db) {
    try {
      await db.collection("app_settings").doc("telegram_student_bot").set(
        {
          enabled: botEnabled,
          updatedBy,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (_) {}
  }
  return botEnabled;
}

async function loadBotEnabledSetting(force = false) {
  if (!db) return botEnabled;
  const now = Date.now();
  if (!force && now - lastBotSettingSyncAt < 5000) return botEnabled;
  lastBotSettingSyncAt = now;
  try {
    const doc = await db.collection("app_settings").doc("telegram_student_bot").get();
    if (doc.exists && typeof doc.data()?.enabled === "boolean") {
      botEnabled = doc.data().enabled;
    }
  } catch (_) {}
  return botEnabled;
}

function getMiniAppBotToken() {
  return (
    process.env.TELEGRAM_MINI_APP_BOT_TOKEN ||
    process.env.TELEGRAM_STUDENT_BOT_TOKEN ||
    ""
  ).trim();
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function trimMap(map, limit = 2000) {
  if (map.size > limit) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
}

function checkOtpCooldown(chatId, cooldownMs = 60000) {
  const key = String(chatId);
  const last = otpCooldownMap.get(key) || 0;
  const now = Date.now();
  if (now - last < cooldownMs) {
    return Math.ceil((cooldownMs - (now - last)) / 1000);
  }
  trimMap(otpCooldownMap, 2000);
  otpCooldownMap.set(key, now);
  return 0;
}

async function sendLoginRequiredPrompt(token, chatId, title = "Login Required!") {
  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: `🔐 <b>${escapeHtml(title)}</b>\n\nPlease login or register in the bot first.`,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "🔐 Login in Bot", callback_data: "bot_login_start" },
          { text: "📝 New Register", callback_data: "bot_register_start" },
        ],
      ],
    },
  });
}

async function performBotLogout(token, chatId) {
  const key = String(chatId);
  chatModeUsers.delete(key);
  aiModeUsers.delete(key);
  botActivityTouchMap.delete(key);
  clearInteractiveFlows(chatId);
  if (db) {
    try {
      const snap = await db.collection("users").where("telegramChatId", "==", key).limit(10).get();
      for (const d of snap.docs) {
        await db.collection("users").doc(d.id).set(
          { telegramChatId: "", telegramBotLastActiveAt: null },
          { merge: true }
        ).catch(() => {});
      }
    } catch (_) {}
  }
  return sendWelcomeMenu(token, chatId, "🚪 <b>Logged out from this Telegram bot.</b>");
}

async function clearReplyKeyboardSilently(token, chatId) {
  try {
    const tmp = await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "⏳",
      reply_markup: { remove_keyboard: true },
    });
    if (tmp?.result?.message_id) {
      await callBotApi(token, "deleteMessage", {
        chat_id: chatId,
        message_id: tmp.result.message_id,
      }).catch(() => {});
    }
  } catch (_) {}
}

async function verifyOwnTelegramContact(token, chatId, msg, promptButtonText = "📱 Share My Telegram Number") {
  if (!msg.contact || !msg.contact.phone_number) {
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: `⚠️ Please tap the <b>"${escapeHtml(promptButtonText)}"</b> button below (or tap ❌ Cancel).`,
      parse_mode: "HTML",
    });
    return { ok: false, abort: false };
  }
  if (!msg.contact.user_id || !msg.from?.id || Number(msg.contact.user_id) !== Number(msg.from.id)) {
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🚫 Please share your own Telegram contact number, not someone else's.",
      reply_markup: { remove_keyboard: true },
    });
    return { ok: false, abort: true };
  }
  return { ok: true, phoneNumber: msg.contact.phone_number };
}

const FLOW_TTL_MS = 30 * 60 * 1000;

async function getSharedFlowState(map, flowName, chatId) {
  const key = String(chatId);
  if (db) {
    try {
      const doc = await db.collection("telegram_bot_flows").doc(key).get();
      if (!doc.exists) {
        map.delete(key);
        return null;
      }
      const data = doc.data() || {};
      if (data.flow !== flowName || !data.state) {
        map.delete(key);
        return null;
      }
      if (Date.now() - Number(data.updatedAtMs || 0) > FLOW_TTL_MS) {
        db.collection("telegram_bot_flows").doc(key).delete().catch(() => {});
        map.delete(key);
        return null;
      }
      trimMap(map);
      map.set(key, data.state);
      return data.state;
    } catch (_) {
      return map.get(key) || null;
    }
  }
  return map.get(key) || null;
}

async function setSharedFlowState(map, flowName, chatId, state) {
  const key = String(chatId);
  trimMap(map);
  map.set(key, state);
  if (db) {
    try {
      await db.collection("telegram_bot_flows").doc(key).set({
        flow: flowName,
        state,
        updatedAtMs: Date.now(),
      });
    } catch (_) {}
  }
}

async function clearSharedFlowState(map, flowName, chatId) {
  const key = String(chatId);
  map.delete(key);
  if (db) {
    try {
      const docRef = db.collection("telegram_bot_flows").doc(key);
      const snap = await docRef.get().catch(() => null);
      if (snap?.exists && snap.data()?.flow === flowName) {
        await docRef.delete().catch(() => {});
      }
    } catch (_) {}
  }
}

function clearLocalFlowMaps(chatId) {
  const key = String(chatId);
  aiModeUsers.delete(key);
  loginFlowState.delete(key);
  registerFlowState.delete(key);
  forgotFlowState.delete(key);
  profileFlowState.delete(key);
  uploadFlowState.delete(key);
  helpFlowState.delete(key);
  privateChatFlowState.delete(key);
}

function clearInteractiveFlows(chatId) {
  const key = String(chatId);
  clearLocalFlowMaps(chatId);
  if (db) {
    db.collection("telegram_bot_flows").doc(key).delete().catch(() => {});
  }
}

async function callBotApi(token, method, payload = {}) {
  const finalPayload = { ...payload };
  if (method === "sendMessage") {
    const rm = finalPayload.reply_markup;
    const isReplyKeyboard = Boolean(rm && (rm.keyboard || rm.remove_keyboard));
    if (!isReplyKeyboard) {
      const existingRows = Array.isArray(rm?.inline_keyboard) ? rm.inline_keyboard : [];
      const hasHomeNav = existingRows.some((row) =>
        Array.isArray(row) && row.some((btn) => btn?.callback_data === "bot_back_menu" || btn?.callback_data === "bot_start_menu")
      );
      if (!hasHomeNav) {
        finalPayload.reply_markup = {
          ...(rm || {}),
          inline_keyboard: [
            ...existingRows,
            [
              { text: "🔄 Start", callback_data: "bot_start_menu" },
              { text: "🏠 Back to Home", callback_data: "bot_back_menu" },
            ],
          ],
        };
      }
    }
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(finalPayload),
    });
    return await res.json().catch(() => ({ ok: false }));
  } catch (_) {
    return { ok: false };
  }
}

async function findUserByEmail(cleanEmail) {
  if (!cleanEmail) return null;
  const normalized = String(cleanEmail).trim().toLowerCase();
  if (!normalized) return null;

  // Step 1: Check Turso Users Cache first
  try {
    const tursoUser = await getCachedUserByEmailFromTurso(normalized);
    if (tursoUser && tursoUser.id) {
      return { id: tursoUser.id, raw: tursoUser, data: tursoUser };
    }
  } catch (_) {}

  if (!db) return null;
  try {
    let snap = await db.collection("users").where("email", "==", normalized).limit(1).get();
    if (snap.empty) {
      const hash = blindIndex(normalized);
      if (hash) {
        snap = await db.collection("users").where("emailHash", "==", hash).limit(1).get();
      }
    }
    if (snap.empty) return null;
    const doc = snap.docs[0];
    const raw = doc.data() || {};
    const decrypted = decryptUserObject(raw) || raw;
    const full = { id: doc.id, ...decrypted };
    cacheUserInTurso(full).catch(() => {});
    return { id: doc.id, raw, data: full };
  } catch (_) {
    return null;
  }
}

async function linkTelegramChatToUser(userId, chatId, userData = {}) {
  if (!db || !userId || !chatId) return false;
  const key = String(chatId);
  try {
    const existingSnap = await db.collection("users").where("telegramChatId", "==", key).limit(10).get();
    for (const d of existingSnap.docs) {
      if (d.id !== String(userId)) {
        await db.collection("users").doc(d.id).set({ telegramChatId: null }, { merge: true }).catch(() => {});
      }
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    await db.collection("users").doc(String(userId)).set(
      {
        telegramChatId: key,
        telegramBotLinkedAt: nowIso,
        telegramBotLastActiveAt: nowMs,
      },
      { merge: true }
    );
    trimMap(botActivityTouchMap, 2000);
    botActivityTouchMap.set(key, nowMs);
    cacheUserInTurso({ ...userData, id: String(userId), telegramChatId: key, telegramBotLinkedAt: nowIso }).catch(() => {});
    return true;
  } catch (_) {
    return false;
  }
}

async function verifyBotUserPassword(found, plainPassword) {
  const candidates = [
    found?.raw?.password,
    found?.raw?.passwordHash,
    found?.data?.password,
    found?.data?.passwordHash,
  ].filter((v) => typeof v === "string" && v.length > 0);

  if (candidates.length === 0) {
    return { valid: false, noPasswordSet: true };
  }

  const trimmed = String(plainPassword || "").trim();
  for (const stored of candidates) {
    if (stored.startsWith("$2")) {
      const ok = await bcrypt.compare(plainPassword, stored).catch(() => false);
      if (ok) return { valid: true, noPasswordSet: false };
      if (trimmed && trimmed !== plainPassword) {
        const okTrim = await bcrypt.compare(trimmed, stored).catch(() => false);
        if (okTrim) return { valid: true, noPasswordSet: false };
      }
    } else if (stored === plainPassword || (trimmed && stored === trimmed)) {
      return { valid: true, noPasswordSet: false };
    }
  }
  return { valid: false, noPasswordSet: false };
}

async function findUserByPhone(rawPhone) {
  if (!rawPhone) return null;
  const digits = String(rawPhone).replace(/\D/g, "");
  const last10 = digits.slice(-10);
  if (last10.length < 10) return null;

  // Step 1: Check Turso Users Cache first (0 Firestore reads)
  try {
    const tursoUser = await getCachedUserByMobileFromTurso(last10);
    if (tursoUser && tursoUser.id) {
      return { id: tursoUser.id, raw: tursoUser, data: tursoUser };
    }
  } catch (_) {}

  if (!db) return null;
  const variants = Array.from(
    new Set([last10, `+91${last10}`, `91${last10}`, `0${last10}`, digits].filter(Boolean))
  );

  try {
    // Step 2: Fast indexed Firestore lookup
    const queries = [];
    for (const v of variants) {
      const h = blindIndex(v);
      if (h) queries.push(db.collection("users").where("mobileHash", "==", h).limit(1).get());
      queries.push(db.collection("users").where("mobile", "==", v).limit(1).get());
    }

    const snaps = await Promise.all(queries);
    const hit = snaps.find((s) => s && !s.empty);
    if (hit) {
      const doc = hit.docs[0];
      const raw = doc.data() || {};
      const decrypted = decryptUserObject(raw) || raw;
      const full = { id: doc.id, ...decrypted };
      cacheUserInTurso(full).catch(() => {});
      return { id: doc.id, raw, data: full };
    }

    // Step 3: Disaster fallback scan with 5-minute negative cooldown per phone
    const lastMiss = phoneMissCooldown.get(last10) || 0;
    if (Date.now() - lastMiss < 5 * 60 * 1000) return null;

    const allSnap = await db.collection("users").limit(500).get();
    for (const doc of allSnap.docs) {
      const raw = doc.data() || {};
      const dec = decryptUserObject(raw) || raw;
      const candidates = [
        dec.mobile,
        raw.plainMobile,
        dec.whatsappPhone,
        dec.telegramDetails?.phone_number,
      ].filter(Boolean);
      const matched = candidates.some((c) => {
        const d = String(c).replace(/\D/g, "");
        return d.length >= 10 && d.slice(-10) === last10;
      });
      if (matched) {
        const idx = blindIndex(last10);
        if (idx && raw.mobileHash !== idx) {
          db.collection("users").doc(doc.id).set({ mobileHash: idx }, { merge: true }).catch(() => {});
        }
        const full = { id: doc.id, ...dec };
        cacheUserInTurso(full).catch(() => {});
        return { id: doc.id, raw, data: full };
      }
    }

    trimMap(phoneMissCooldown, 2000);
    phoneMissCooldown.set(last10, Date.now());
    return null;
  } catch (_) {
    return null;
  }
}

const BOT_SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes inactivity auto-logout
const botActivityTouchMap = new Map(); // chatId -> last Firestore touch timestamp (60s throttle)
const autoLogoutNoticeCooldown = new Map(); // chatId -> last auto-logout message sent timestamp

async function notifyAutoLogoutIfNeeded(chatId) {
  if (!chatId) return;
  const key = String(chatId);
  const nowMs = Date.now();
  const prev = autoLogoutNoticeCooldown.get(key) || 0;
  if (nowMs - prev < 60 * 1000) return;
  trimMap(autoLogoutNoticeCooldown, 2000);
  autoLogoutNoticeCooldown.set(key, nowMs);
  const token = getMiniAppBotToken();
  if (!token) return;
  await callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "🔒 <b>Auto-Logout Notice:</b> 30 minutes inactivity ki wajah se aapka bot session logout ho chuka hai.\n\n" +
      "Dobara notes search/download karne ke liye <code>/login</code> karein.",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [[{ text: "🔐 Login Again", callback_data: "bot_login_start" }]],
    },
  }).catch(() => {});
}

async function sweepExpiredBotSessions() {
  if (!db) return;
  try {
    const cutoff = Date.now() - BOT_SESSION_IDLE_TIMEOUT_MS;
    const snap = await db
      .collection("users")
      .where("telegramBotLastActiveAt", ">", 0)
      .where("telegramBotLastActiveAt", "<", cutoff)
      .limit(15)
      .get();
    for (const d of snap.docs) {
      let chatToNotify = null;
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(d.ref);
        if (!fresh.exists) return;
        const fData = fresh.data() || {};
        const cid = String(fData.telegramChatId || "").trim();
        const lastMs = Number(fData.telegramBotLastActiveAt || 0);
        if (!cid || !lastMs || lastMs >= cutoff) return;
        tx.set(d.ref, { telegramChatId: "", telegramBotLastActiveAt: null }, { merge: true });
        chatToNotify = cid;
      }).catch(() => {});
      if (chatToNotify) {
        chatModeUsers.delete(chatToNotify);
        aiModeUsers.delete(chatToNotify);
        botActivityTouchMap.delete(chatToNotify);
        await notifyAutoLogoutIfNeeded(chatToNotify);
      }
    }
  } catch (_) {}
}

async function findLinkedStudentByChatId(chatId) {
  if (!db || !chatId) return null;
  const key = String(chatId);
  try {
    const snap = await db
      .collection("users")
      .where("telegramChatId", "==", key)
      .limit(1)
      .get();
    if (snap.empty) return null;
    const doc = snap.docs[0];
    const raw = doc.data() || {};
    const data = decryptUserObject(raw) || raw;

    const nowMs = Date.now();
    const lastActiveMs = Number(
      data.telegramBotLastActiveAt ||
      raw.telegramBotLastActiveAt ||
      (data.telegramBotLinkedAt ? Date.parse(data.telegramBotLinkedAt) : 0) ||
      0
    );

    if (lastActiveMs > 0 && nowMs - lastActiveMs > BOT_SESSION_IDLE_TIMEOUT_MS) {
      chatModeUsers.delete(key);
      aiModeUsers.delete(key);
      botActivityTouchMap.delete(key);
      await db.collection("users").doc(doc.id).set(
        { telegramChatId: "", telegramBotLastActiveAt: null },
        { merge: true }
      ).catch(() => {});
      await notifyAutoLogoutIfNeeded(chatId);
      return null;
    }

    // Throttled sliding activity refresh (max 1 write/minute per active chat)
    const lastTouch = botActivityTouchMap.get(key) || 0;
    if (nowMs - lastTouch > 60 * 1000) {
      trimMap(botActivityTouchMap, 2000);
      botActivityTouchMap.set(key, nowMs);
      db.collection("users").doc(doc.id).set({ telegramBotLastActiveAt: nowMs }, { merge: true }).catch(() => {});
    }

    if (data.isBlocked) return { id: doc.id, ...data, isBlocked: true };
    return { id: doc.id, ...data };
  } catch (_) {
    return null;
  }
}

let cachedApplyPdfBrandingCore = null;
function getApplyPdfBrandingCore() {
  if (cachedApplyPdfBrandingCore) return cachedApplyPdfBrandingCore;
  const corePath = path.resolve(__dirname, "../utils/pdfBrandingCore.js");
  const rawSrc = fs.readFileSync(corePath, "utf8");
  const cjsSrc =
    rawSrc.replace(/^export\s+/gm, "") +
    "\nmodule.exports = { toPdfSafeText, appendSourceParam, applyPdfBrandingCore };";
  const mod = new Module(corePath, module);
  mod.filename = corePath;
  mod.paths = Module._nodeModulePaths(path.dirname(corePath));
  mod._compile(cjsSrc, corePath);
  cachedApplyPdfBrandingCore = mod.exports.applyPdfBrandingCore;
  return cachedApplyPdfBrandingCore;
}

async function brandPdfBufferForBot(pdfBuffer, note) {
  if (!pdfBuffer || pdfBuffer.length < 200 || pdfBuffer.length > 48 * 1024 * 1024) {
    return pdfBuffer;
  }
  try {
    const rawSiteUrl = getSiteUrl().replace(/\/+$/, "");
    const siteUrl = /^https?:\/\//i.test(rawSiteUrl) ? rawSiteUrl : "https://freestudymaterial.pages.dev";
    let siteDomain = "freestudymaterial.pages.dev";
    try {
      siteDomain = new URL(siteUrl).hostname || siteDomain;
    } catch (_) {}

    const noteId = String(note?.id || "").trim();
    const noteUrl = noteId ? `${siteUrl}/note/${encodeURIComponent(noteId)}` : siteUrl;

    const [qrPngBytes, siteQrPngBytes] = await Promise.all([
      QRCode.toBuffer(noteUrl, { type: "png", width: 220, margin: 1 }).catch(() => null),
      QRCode.toBuffer(siteUrl, { type: "png", width: 220, margin: 1 }).catch(() => null),
    ]);

    const applyPdfBrandingCore = getApplyPdfBrandingCore();
    const branded = await applyPdfBrandingCore({
      pdfBytes: new Uint8Array(pdfBuffer),
      qrPngBytes: qrPngBytes ? new Uint8Array(qrPngBytes) : null,
      siteQrPngBytes: siteQrPngBytes ? new Uint8Array(siteQrPngBytes) : null,
      meta: {
        title: note?.title || "Study Note",
        subject: note?.subject || "General",
        branch: note?.branch || "",
        course: note?.course || "",
        year: note?.year || "",
        siteName: "Free Study Material",
        siteDomain,
        noteUrl,
        siteUrl,
      },
    });

    if (branded?.branded && branded?.bytes?.length > 200 && branded.bytes.length <= 50 * 1024 * 1024) {
      return Buffer.from(branded.bytes);
    }
  } catch (_) {}
  return pdfBuffer;
}

async function sendPdfBufferToTelegramChat(token, chatId, note, pdfBuffer, mimeType = "application/pdf") {
  if (!pdfBuffer || !pdfBuffer.length || pdfBuffer.length > 50 * 1024 * 1024) return false;
  try {
    const finalBuffer =
      !mimeType || String(mimeType).toLowerCase().includes("pdf")
        ? await brandPdfBufferForBot(pdfBuffer, note)
        : pdfBuffer;

    if (!finalBuffer || !finalBuffer.length || finalBuffer.length > 50 * 1024 * 1024) return false;

    const safeName =
      String(note?.title || "Study_Note")
        .replace(/[^\w\s.-]+/g, "")
        .trim()
        .slice(0, 60) || "Study_Note";
    const filename = safeName.toLowerCase().endsWith(".pdf") ? safeName : `${safeName}.pdf`;

    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", `📄 ${note?.title || "Study Note"}\n📚 ${note?.subject || "General"}`);
    form.append("document", new Blob([finalBuffer], { type: mimeType || "application/pdf" }), filename);

    const sendRes = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      body: form,
    });
    const sendJson = await sendRes.json().catch(() => ({ ok: false }));
    if (sendJson?.ok) {
      const newFileId = sendJson?.result?.document?.file_id;
      if (newFileId && note?.id) {
        const noteIdStr = String(note.id);
        if (db) {
          db.collection("notes")
            .doc(noteIdStr)
            .set({ telegramStudentBotBrandedFileId: newFileId }, { merge: true })
            .catch(() => {});
        }
        try {
          upsertNoteInCache({ ...note, telegramStudentBotBrandedFileId: newFileId });
        } catch (_) {}
      }
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function sendPdfDocumentToChat(token, chatId, note, linkedUser = null) {
  if (!note) return false;

  // 1) Fast path: cached branded file_id for this Student Bot
  if (note.telegramStudentBotBrandedFileId) {
    const directRes = await callBotApi(token, "sendDocument", {
      chat_id: chatId,
      document: note.telegramStudentBotBrandedFileId,
      caption: `📄 ${note.title || "Study Note"}\n📚 ${note.subject || "General"}`,
    });
    if (directRes?.ok) return true;
  }

  // 2) Cloudflare Edge CDN (fsm-edge Worker — zero origin load on CDN HIT)
  if (note.id && (!note.fileSize || Number(note.fileSize) <= 50 * 1024 * 1024)) {
    try {
      const cfWorker = String(
        process.env.CF_WORKER_URL || process.env.VITE_CF_WORKER_URL || "https://fsm-edge.jnplotus.workers.dev"
      )
        .trim()
        .replace(/\/+$/, "");
      if (cfWorker && JWT_SECRET) {
        const botJwt = jwt.sign(
          {
            id: linkedUser?.id || `tg_bot_${chatId}`,
            email: linkedUser?.email || undefined,
            year: linkedUser?.year || note?.year || undefined,
            role: linkedUser?.role || "student",
            telegramChatId: String(chatId),
          },
          JWT_SECRET,
          { algorithm: "HS256", expiresIn: "2m" }
        );
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
          const cdnUrl = `${cfWorker}/api/notes/${encodeURIComponent(String(note.id))}/stream.pdf?download=1`;
          const cdnRes = await fetch(cdnUrl, {
            headers: { Authorization: `Bearer ${botJwt}` },
            signal: controller.signal,
          });
          const ct = String(cdnRes.headers?.get("content-type") || "").toLowerCase();
          if (cdnRes.ok && !ct.includes("text/html") && !ct.includes("application/json")) {
            const arrayBuf = await cdnRes.arrayBuffer();
            if (arrayBuf && arrayBuf.byteLength > 200 && arrayBuf.byteLength <= 50 * 1024 * 1024) {
              const buf = Buffer.from(arrayBuf);
              const headerSample = buf.subarray(0, Math.min(1024, buf.length)).toString("latin1");
              if (headerSample.includes("%PDF")) {
                if (await sendPdfBufferToTelegramChat(token, chatId, note, buf, "application/pdf")) {
                  return true;
                }
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
      }
    } catch (_) {}
  }

  // 3) Vault Bot API fallback (<= 20MB Telegram getFile limit)
  const vaultBotToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const botFileId = note.telegramBotFileId || note.telegramFileId;
  if (vaultBotToken && botFileId && (!note.fileSize || Number(note.fileSize) <= 20 * 1024 * 1024)) {
    try {
      const infoRes = await fetch(
        `https://api.telegram.org/bot${vaultBotToken}/getFile?file_id=${encodeURIComponent(botFileId)}`
      );
      const infoJson = await infoRes.json().catch(() => null);
      const filePath = infoJson?.result?.file_path;
      if (infoJson?.ok && filePath) {
        const fileRes = await fetch(`https://api.telegram.org/file/bot${vaultBotToken}/${filePath}`);
        if (fileRes.ok) {
          const arrayBuf = await fileRes.arrayBuffer();
          if (arrayBuf && arrayBuf.byteLength > 0) {
            const buf = Buffer.from(arrayBuf);
            if (await sendPdfBufferToTelegramChat(token, chatId, note, buf, "application/pdf")) {
              return true;
            }
          }
        }
      }
    } catch (_) {}
  }

  // 4) MTProto Vault Channel fallback (telegramMessageId — handles notes uploaded via MTProto)
  if (note.telegramMessageId && (!note.fileSize || Number(note.fileSize) <= 50 * 1024 * 1024)) {
    try {
      const docData = await getDocumentBufferFromChannel(note.telegramMessageId);
      if (docData?.buffer && docData.buffer.length > 0) {
        if (
          await sendPdfBufferToTelegramChat(
            token,
            chatId,
            note,
            docData.buffer,
            docData.mimeType || "application/pdf"
          )
        ) {
          return true;
        }
      }
    } catch (_) {}
  }

  return false;
}

async function sendInstallMessage(token, chatId) {
  const siteUrl = getSiteUrl().replace(/\/+$/, "");
  const installUrl = `${siteUrl}/install`;
  const isHttps = installUrl.startsWith("https://");

  const payload = {
    chat_id: chatId,
    text:
      `📲 <b>Install Free Study Material App (PWA)</b>\n\n` +
      `Tap the link/button below to install directly — <b>no login page required</b>:\n` +
      `🔗 ${installUrl}`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (isHttps) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: "📲 Install App Now (No Login)", url: installUrl }]],
    };
  }

  return callBotApi(token, "sendMessage", payload);
}

async function sendWelcomeMenu(token, chatId, bannerHtml = "") {
  const siteUrl = getSiteUrl().replace(/\/+$/, "");
  const installUrl = `${siteUrl}/install`;
  const isHttps = siteUrl.startsWith("https://");
  const linkedUser = await findLinkedStudentByChatId(chatId);

  const rows = [];

  if (!linkedUser) {
    rows.push([
      { text: "🔐 Login in Bot", callback_data: "bot_login_start" },
      { text: "📝 New Register", callback_data: "bot_register_start" },
    ]);
    rows.push([
      { text: "🔑 Forgot Password", callback_data: "bot_forgot_start" },
      isHttps
        ? { text: "📲 Install App (PWA)", url: installUrl }
        : { text: "📲 Install App (PWA)", callback_data: "mini_help_install" },
    ]);
  }

  rows.push([
    { text: "🔍 Search Notes", callback_data: "mini_help_search" },
    { text: "🤖 Ask AI Doubt", callback_data: "mini_help_ai" },
  ]);

  if (linkedUser) {
    rows.push([
      { text: "📤 Upload Notes", callback_data: "bot_upload_start" },
      { text: "💬 Study Chat", callback_data: "mini_chat_enter" },
    ]);
    rows.push([
      { text: "✏️ Update Profile", callback_data: "bot_profile_menu" },
      { text: "🔑 Reset Password", callback_data: "bot_forgot_start" },
    ]);
    rows.push([
      isHttps
        ? { text: "📲 Install App (PWA)", url: installUrl }
        : { text: "📲 Install App (PWA)", callback_data: "mini_help_install" },
      { text: "🆘 Help & Support", callback_data: "bot_help_menu" },
    ]);
    rows.push([{ text: "🚪 Logout", callback_data: "bot_logout" }]);
    if (isBotAdminUser(linkedUser)) {
      rows.push([
        {
          text: botEnabled ? "🔴 Turn Bot OFF (Admin)" : "🟢 Turn Bot ON (Admin)",
          callback_data: botEnabled ? "bot_admin_off" : "bot_admin_on",
        },
      ]);
    }
  } else {
    rows.push([
      { text: "💬 Study Chat", callback_data: "mini_chat_enter" },
      { text: "🆘 Help & Support", callback_data: "bot_help_menu" },
    ]);
  }

  const botStateBadge = botEnabled ? "🟢 Bot: ON" : "🔴 Bot: PAUSED (Admin Only)";
  const statusLine = linkedUser
    ? linkedUser.isBlocked
      ? `🚫 <b>Account Status:</b> Restricted by Administrator`
      : `✅ <b>Logged in as:</b> ${escapeHtml(linkedUser.name || "Student")} (${escapeHtml(linkedUser.year || "Verified")})`
    : `🔐 <b>Not Logged In:</b> Use <b>Login</b>, <b>New Register</b>, or <b>Forgot Password</b> right here in Bot Chat.`;

  const bannerPrefix = bannerHtml ? `${bannerHtml}\n\n` : "";
  const text =
    `${bannerPrefix}🤖 <b>Free Study Material Chat Bot</b> • ${botStateBadge}\n${statusLine}\n\n` +
    `💬 <b>Chat Commands:</b>\n` +
    `• <code>search DBMS</code> — Search &amp; Download PDFs\n` +
    `• <code>/upload</code> — Upload Single or Multiple PDFs\n` +
    `• <code>ask What is Deadlock?</code> — Instant AI Answer\n` +
    `• <code>/chat</code> — Live Student Chat Hall\n` +
    `• <code>/profile</code> — Update Name, College, Year &amp; Mobile\n` +
    `• <code>/help</code> — Help Desk &amp; Support Tickets\n` +
    `• <code>/login</code> • <code>/register</code> • <code>/forgot</code>\n` +
    `• <code>/install</code> — Direct PWA Install (no login)` +
    (isBotAdminUser(linkedUser) ? `\n• <code>/boton</code> / <code>/botoff</code> — Manual Bot ON/OFF` : "");

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: rows },
  });
}

async function sendSearchResults(token, chatId, query) {
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔐 <b>Login Required to Search Notes!</b>\n\nPlease login or register in the bot first to search &amp; download notes.",
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🔐 Login in Bot", callback_data: "bot_login_start" },
            { text: "📝 New Register", callback_data: "bot_register_start" },
          ],
        ],
      },
    });
  }
  if (linkedUser.isBlocked) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🚫 Your account is restricted from searching or downloading notes.",
    });
  }

  const q = String(query || "").trim().toLowerCase();
  if (!q) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔍 Type <code>search &lt;subject&gt;</code> (e.g. <code>search DBMS</code>).",
      parse_mode: "HTML",
    });
  }

  let notes = await getAllCachedNotes().catch(() => []);
  if ((!Array.isArray(notes) || notes.length === 0) && db) {
    const snap = await db.collection("notes").limit(120).get();
    notes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  const matches = (Array.isArray(notes) ? notes : [])
    .filter((n) => {
      if (!n || n.isVisible === false) return false;
      const hay = [n.title, n.subject, n.branch, n.course, n.year, Array.isArray(n.tags) ? n.tags.join(" ") : ""]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 4);

  if (!matches.length) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: `❌ No notes matched <b>${escapeHtml(q)}</b>.\nTry another keyword.`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🔄 Start", callback_data: "bot_start_menu" },
            { text: "🏠 Back to Home", callback_data: "bot_back_menu" },
          ],
        ],
      },
    });
  }

  await callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: `🔍 <b>Top ${matches.length} Note(s) for "${escapeHtml(q)}":</b>`,
    parse_mode: "HTML",
  });

  for (let i = 0; i < matches.length; i++) {
    const n = matches[i];
    const noteId = String(n.id || "").slice(0, 48);
    const meta = [n.subject || "General", n.branch || "", n.year || "All Years"].filter(Boolean).join(" • ");
    const rows = [
      [{ text: "📥 Download PDF", callback_data: `dl:${noteId}` }],
    ];
    if (i === matches.length - 1) {
      rows.push([
        { text: "🔄 Start", callback_data: "bot_start_menu" },
        { text: "🏠 Back to Home", callback_data: "bot_back_menu" },
      ]);
    }
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: `📄 <b>${escapeHtml(n.title || "Study Note")}</b>\n📚 ${escapeHtml(meta)}`,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: rows },
    });
  }
}

async function handleAiAsk(question) {
  const ctx = "Telegram Student Study Bot (Give a clear, concise, exam-ready answer in simple points).";
  const runners = [
    isProviderConfigured("nvidia") ? () => queryNvidiaText(question, ctx, { maxTokens: 700 }) : null,
    isProviderConfigured("github") ? () => queryGitHubModels(question, ctx, null, "image/jpeg", { maxTokens: 700 }) : null,
    isProviderConfigured("openrouter") ? () => queryOpenRouter(question, ctx, null, "image/jpeg", { maxTokens: 700 }) : null,
  ].filter(Boolean);

  for (const run of runners) {
    try {
      const res = await run();
      if (res?.answer) return res.answer;
    } catch (_) {}
  }
  return null;
}

async function replyWithAiResult(token, chatId, query) {
  const cleanQ = String(query || "").trim();
  if (!cleanQ) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🤖 Type any question or topic — I will answer it right here!",
    });
  }

  const ans = await handleAiAsk(cleanQ);

  // Also find up to 2 related notes as bonus study links
  let relatedBlock = "";
  try {
    const notes = await getAllCachedNotes().catch(() => []);
    const words = cleanQ.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
    const hits = (Array.isArray(notes) ? notes : [])
      .filter((n) => {
        if (!n || n.isVisible === false) return false;
        const hay = [n.title, n.subject, n.branch, n.year].join(" ").toLowerCase();
        return words.some((w) => hay.includes(w));
      })
      .slice(0, 2);
    if (hits.length) {
      relatedBlock =
        "\n\n📚 <b>Related Notes in Vault:</b>\n" +
        hits
          .map((n) => `• ${escapeHtml(n.title || "Note")} (<code>search ${escapeHtml(String(n.subject || n.title || "").slice(0, 30))}</code>)`)
          .join("\n");
    }
  } catch (_) {}

  const body = ans
    ? `🤖 <b>AI Answer:</b>\n\n${escapeHtml(String(ans).slice(0, 3300))}${relatedBlock}`
    : relatedBlock
      ? `⚠️ AI engine is busy right now, here are matching notes:${relatedBlock}`
      : "⚠️ AI engine is busy right now. Please try again in a few seconds.";

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: body,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: aiModeUsers.has(String(chatId))
      ? { inline_keyboard: [[{ text: "🚪 Exit AI Mode", callback_data: "mini_ai_exit" }]] }
      : undefined,
  });
}

async function enterAiDoubtMode(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);
  trimMap(aiModeUsers, 2000);
  aiModeUsers.add(String(chatId));

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "🤖 <b>AI Doubt Mode Active!</b>\n\n" +
      "Ab kuch bhi type karein (topic, question, definition, code) — main turant AI answer dunga.\n" +
      "<i>Example: <code>DBMS normalization</code> ya <code>Explain deadlock</code></i>",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [[{ text: "🚪 Exit AI Mode", callback_data: "mini_ai_exit" }]],
    },
  });
}

async function showProfileMenu(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔐 <b>Login Required!</b> Please login first to view or update your profile.",
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[{ text: "🔐 Login in Bot", callback_data: "bot_login_start" }]],
      },
    });
  }

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      `👤 <b>Your Student Profile</b>\n\n` +
      `• <b>Name:</b> ${escapeHtml(linkedUser.userInputName || linkedUser.name || "N/A")}\n` +
      `• <b>Email:</b> ${escapeHtml(linkedUser.email || "N/A")}\n` +
      `• <b>Mobile:</b> ${escapeHtml(linkedUser.mobile || "N/A")}\n` +
      `• <b>College:</b> ${escapeHtml(linkedUser.college || "N/A")}\n` +
      `• <b>Year:</b> ${escapeHtml(linkedUser.year || "1st Year")}\n\n` +
      `Tap a field below to update:`,
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "👤 Edit Name", callback_data: "bot_prof_name" },
          { text: "🏫 Edit College", callback_data: "bot_prof_college" },
        ],
        [
          { text: "🎓 Edit Year", callback_data: "bot_prof_year" },
          { text: "📱 Edit Mobile", callback_data: "bot_prof_mobile" },
        ],
        [{ text: "⬅️ Back to Menu", callback_data: "bot_back_menu" }],
      ],
    },
  });
}

async function startProfileFieldEdit(token, chatId, field) {
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔐 Please log in first using <code>/login</code>.",
      parse_mode: "HTML",
    });
  }
  trimMap(profileFlowState);
  profileFlowState.set(String(chatId), { field });

  const prompts = {
    name: "👤 Enter your new <b>Full Name</b> (or send <code>/cancel</code>):",
    college: "🏫 Enter your new <b>College Name</b> (or send <code>/cancel</code>):",
    year: "🎓 Enter your new <b>Study Year</b> (e.g. <code>1st Year</code>, <code>2nd Year</code>, <code>3rd Year</code>, <code>4th Year</code>):",
    mobile: "📱 Enter your new <b>10-digit Mobile Number</b> (or send <code>/cancel</code>):",
  };

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: prompts[field] || "Enter new value:",
    parse_mode: "HTML",
  });
}

async function handleBotProfileMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const key = String(chatId);
  const state = profileFlowState.get(key);
  if (!state) return false;

  if (text.toLowerCase() === "/cancel" || text.toLowerCase() === "cancel") {
    profileFlowState.delete(key);
    await showProfileMenu(token, chatId);
    return true;
  }

  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser || !db) {
    profileFlowState.delete(key);
    await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Session expired. Please /login again." });
    return true;
  }

  const val = text.trim();
  const updatedPlain = { ...linkedUser };

  if (state.field === "name") {
    if (val.length < 2) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Name must be at least 2 characters:" });
      return true;
    }
    const cleanName = val.slice(0, 80);
    const tgName = linkedUser.telegramName || null;
    updatedPlain.userInputName = cleanName;
    updatedPlain.name = tgName && !cleanName.includes(`(${tgName})`) ? `${cleanName} (${tgName})` : cleanName;
  } else if (state.field === "college") {
    if (val.length < 2) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ College name must be at least 2 characters:" });
      return true;
    }
    updatedPlain.college = val.slice(0, 120);
  } else if (state.field === "year") {
    updatedPlain.year = val.slice(0, 30) || "1st Year";
  } else if (state.field === "mobile") {
    const cleanMobile = val.replace(/\D/g, "").slice(-10);
    if (cleanMobile.length < 10) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Please enter a valid 10-digit Mobile Number:" });
      return true;
    }
    const existing = await findUserByPhone(cleanMobile);
    if (existing && existing.id !== linkedUser.id) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ This Mobile Number is already registered to another account. Enter a different 10-digit number:",
      });
      return true;
    }
    updatedPlain.mobile = cleanMobile;
  }

  profileFlowState.delete(key);
  updatedPlain.updatedAt = new Date().toISOString();

  try {
    const secureUpdate = encryptUserObject(updatedPlain);
    await db.collection("users").doc(linkedUser.id).set(secureUpdate, { merge: true });
    cacheUserInTurso(updatedPlain).catch(() => {});

    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "✅ <b>Profile Updated Successfully!</b>",
      parse_mode: "HTML",
    });
    await showProfileMenu(token, chatId);
  } catch (_) {
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "⚠️ Failed to update profile. Please try again.",
    });
  }
  return true;
}

async function showChatModeChooser(token, chatId) {
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser) {
    return sendLoginRequiredPrompt(token, chatId, "Login Required for Study Chat!");
  }
  if (linkedUser.isBlocked) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🚫 Your account is restricted from Study Chat.",
    });
  }

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "💬 <b>Study Chat — Choose Room Type:</b>\n\n" +
      "🌐 <b>Public Study Chat</b> — Open hall with all students\n" +
      "🔒 <b>Private Room</b> — Join by Invite Code or Create &amp; Share a new private room",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "🌐 Public Study Chat", callback_data: "mini_chat_public" }],
        [{ text: "🔒 Private Room Chat", callback_data: "mini_chat_private_menu" }],
      ],
    },
  });
}

async function showPrivateRoomMenu(token, chatId) {
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser || linkedUser.isBlocked) {
    return sendLoginRequiredPrompt(token, chatId, "Login Required for Private Chat!");
  }

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "🔒 <b>Private Study Room</b>\n\n" +
      "• <b>Enter Invite Code:</b> Join a friend's private room\n" +
      "• <b>Create Private Room:</b> Get a new Invite Code &amp; share it with classmates",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "🔑 Enter Invite Code", callback_data: "priv_chat_join" }],
        [{ text: "➕ Create & Share Private Room", callback_data: "priv_chat_create" }],
      ],
    },
  });
}

function buildShareInviteUrl(roomCode, roomName = "Private Study Room") {
  const siteUrl = getSiteUrl().replace(/\/+$/, "");
  const shareText = `🔒 Join my Private Study Chat Room "${roomName}" on Free Study Material Bot!\n\nInvite Code: ${roomCode}`;
  return `https://t.me/share/url?url=${encodeURIComponent(siteUrl)}&text=${encodeURIComponent(shareText)}`;
}

async function handlePrivateChatFlowMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const key = String(chatId);
  const state = privateChatFlowState.get(key);
  if (!state) return false;

  const lower = String(text || "").trim().toLowerCase();
  if (lower === "/cancel" || lower === "cancel") {
    privateChatFlowState.delete(key);
    await showPrivateRoomMenu(token, chatId);
    return true;
  }

  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser || linkedUser.isBlocked || !db) {
    privateChatFlowState.delete(key);
    await sendLoginRequiredPrompt(token, chatId, "Login Required!");
    return true;
  }

  if (state.step === "join_code") {
    const code = text.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 4 || code.length > 12) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Please enter a valid Invite Code (e.g. <code>AB12CD</code>) or send <code>/cancel</code>:",
        parse_mode: "HTML",
      });
      return true;
    }
    try {
      const roomDoc = await db.collection("private_chat_rooms").doc(code).get();
      if (!roomDoc.exists) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: `❌ No private room found for code <code>${escapeHtml(code)}</code>. Check the code or create a new room.`,
          parse_mode: "HTML",
        });
        privateChatFlowState.delete(key);
        return true;
      }
      const roomData = roomDoc.data() || {};
      privateChatFlowState.delete(key);
      await enterStudyChatMode(token, chatId, code, roomData.name || "Private Room");
      return true;
    } catch (_) {
      privateChatFlowState.delete(key);
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Could not join room right now." });
      return true;
    }
  }

  if (state.step === "create_name") {
    const roomName = text.trim().slice(0, 60);
    if (roomName.length < 2) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Please enter a Room Name (at least 2 characters):",
      });
      return true;
    }
    privateChatFlowState.delete(key);
    const code = crypto.randomBytes(3).toString("hex").toUpperCase();
    try {
      await db.collection("private_chat_rooms").doc(code).set({
        code,
        name: roomName,
        createdBy: linkedUser.id,
        creatorName: linkedUser.name || "Student",
        createdAt: new Date().toISOString(),
      });
      await enterStudyChatMode(
        token,
        chatId,
        code,
        roomName,
        `🎉 <b>Private Room Created!</b> Share the Invite Code below with classmates.`
      );
    } catch (_) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Could not create private room right now." });
    }
    return true;
  }

  return false;
}

async function enterStudyChatMode(token, chatId, roomCode = null, roomName = "", bannerHtml = "") {
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser) {
    return sendLoginRequiredPrompt(token, chatId, "Login Required for Study Chat!");
  }
  if (linkedUser.isBlocked) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🚫 Your account is restricted from Study Chat.",
    });
  }

  const cleanRoomCode = roomCode ? String(roomCode).trim().toUpperCase() : null;
  let resolvedRoomName = roomName || "Private Room";
  if (cleanRoomCode && db && !roomName) {
    try {
      const rDoc = await db.collection("private_chat_rooms").doc(cleanRoomCode).get();
      if (rDoc.exists) resolvedRoomName = rDoc.data()?.name || "Private Room";
    } catch (_) {}
  }

  trimMap(chatModeUsers);
  chatModeUsers.set(String(chatId), {
    ...linkedUser,
    roomCode: cleanRoomCode,
    roomName: cleanRoomCode ? resolvedRoomName : "Public Study Hall",
  });

  let recentLines = "";
  let myLastMsgId = "";
  if (db) {
    try {
      const colRef = cleanRoomCode
        ? db.collection("private_chat_rooms").doc(cleanRoomCode).collection("messages")
        : db.collection("chat_messages");
      const snap = await colRef.orderBy("createdAt", "desc").limit(6).get();
      const rows = [];
      snap.forEach((d) => rows.push({ id: d.id, ...(d.data() || {}) }));
      rows.reverse();
      if (rows.length) {
        recentLines =
          "\n\n<b>Recent Messages:</b>\n" +
          rows
            .map((m) => `• <b>${escapeHtml(m.userName || "Student")}:</b> ${escapeHtml(String(m.text || "").slice(0, 120))}`)
            .join("\n");
        const ownMsgs = rows.filter((m) => m.userId && String(m.userId) === String(linkedUser.id));
        if (ownMsgs.length) {
          myLastMsgId = String(ownMsgs[ownMsgs.length - 1].id || "");
        }
      }
    } catch (_) {}
  }

  const refreshCb = cleanRoomCode ? `priv_chat_refresh:${cleanRoomCode}` : "mini_chat_public";
  const chatKeyboard = [
    [
      { text: "🔄 Refresh Chat", callback_data: refreshCb },
      { text: "🚪 Exit Chat", callback_data: "mini_chat_exit" },
    ],
  ];
  if (cleanRoomCode) {
    chatKeyboard.push([{ text: "📤 Share Invite Code", url: buildShareInviteUrl(cleanRoomCode, resolvedRoomName) }]);
  }
  if (myLastMsgId) {
    const delCb = cleanRoomCode
      ? `priv_del:${cleanRoomCode}:${myLastMsgId.slice(0, 40)}`
      : `chat_del:${myLastMsgId.slice(0, 50)}`;
    chatKeyboard.push([{ text: "🗑️ Delete My Last Msg", callback_data: delCb }]);
  }

  const header = cleanRoomCode
    ? `🔒 <b>Private Room: ${escapeHtml(resolvedRoomName)}</b> (Code: <code>${escapeHtml(cleanRoomCode)}</code>)`
    : `🌐 <b>Public Study Chat Active</b> (${escapeHtml(linkedUser.name || "Student")})`;
  const prefix = bannerHtml ? `${bannerHtml}\n\n` : "";

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: `${prefix}${header}\nType any message below to send.${recentLines}`,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: chatKeyboard },
  });
}

async function startBotLoginFlow(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);
  const siteUrl = getSiteUrl().replace(/\/+$/, "");

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "🔐 <b>Bot Login — Choose an Option:</b>\n\n" +
      "1️⃣ <b>Telegram Number</b> (1-Tap verified contact)\n" +
      "2️⃣ <b>Email &amp; Password</b>\n\n" +
      `🌐 Web Portal: ${siteUrl}/app`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [{ text: "📱 Login via Telegram Number", callback_data: "bot_login_phone" }],
        [{ text: "📧 Login via Email & Password", callback_data: "bot_login_email" }],
      ],
    },
  });
}

async function startBotPhoneLoginFlow(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearLocalFlowMaps(chatId);
  await setSharedFlowState(loginFlowState, "login", chatId, { step: "phone_contact" });

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: "📱 <b>Telegram Number Login</b>\n\nTap the <b>\"📱 Share My Telegram Number\"</b> button below to verify your account:",
    parse_mode: "HTML",
    reply_markup: {
      keyboard: [
        [{ text: "📱 Share My Telegram Number", request_contact: true }],
        [{ text: "❌ Cancel" }],
      ],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  });
}

async function startBotEmailLoginFlow(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearLocalFlowMaps(chatId);
  await setSharedFlowState(loginFlowState, "login", chatId, { step: "email" });

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: "📧 <b>Email &amp; Password Login</b>\n\nStep 1/2: Send your registered <b>Email address</b> (or send <code>/cancel</code>):",
    parse_mode: "HTML",
  });
}

async function startBotUploadFlow(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);
  const linkedUser = await findLinkedStudentByChatId(chatId);
  if (!linkedUser) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔐 <b>Login Required to Upload Notes!</b>\n\nPlease login or register first.",
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🔐 Login in Bot", callback_data: "bot_login_start" },
            { text: "📝 New Register", callback_data: "bot_register_start" },
          ],
        ],
      },
    });
  }
  if (linkedUser.isBlocked) {
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🚫 Your account is restricted from uploading notes.",
    });
  }

  trimMap(uploadFlowState);
  uploadFlowState.set(String(chatId), { step: "meta", count: 0 });
  await clearReplyKeyboardSilently(token, chatId);
  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "📤 <b>Upload Notes (Single or Multiple PDFs)</b>\n\n" +
      "Step 1: Enter <b>Subject, Branch, Year</b>\n" +
      "<i>Example: <code>DBMS, CSE, 2nd Year</code> (or just <code>DBMS</code>)</i>",
    parse_mode: "HTML",
  });
}

async function handleBotUploadMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const key = String(chatId);
  const state = uploadFlowState.get(key);
  if (!state) return false;

  const lower = String(text || "").trim().toLowerCase();
  if (lower === "/cancel" || lower === "cancel") {
    uploadFlowState.delete(key);
    await sendWelcomeMenu(token, chatId, "❎ <b>Upload cancelled.</b>");
    return true;
  }

  if (lower === "/done" || lower === "done") {
    const count = state.count || 0;
    uploadFlowState.delete(key);
    await sendWelcomeMenu(
      token,
      chatId,
      count > 0
        ? `🎉 <b>Upload Complete!</b> ${count} PDF note(s) saved and ready for search.`
        : "ℹ️ <b>Upload finished.</b>"
    );
    return true;
  }

  if (state.step === "meta") {
    const parts = String(text || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const subject = (parts[0] || "General Academic").slice(0, 100);
    const branch = (parts[1] || "CSE").toUpperCase().slice(0, 60);
    const year = (parts[2] || "All Years").slice(0, 40);

    uploadFlowState.set(key, { step: "files", subject, branch, year, count: 0 });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text:
        `📎 <b>Ready for PDFs!</b>\n` +
        `📚 Subject: <b>${escapeHtml(subject)}</b> • ${escapeHtml(branch)} • ${escapeHtml(year)}\n\n` +
        `Ab <b>1 PDF (Single)</b> ya <b>Multiple PDFs</b> ek saath ya ek-ek karke bhejein (max 20 MB/PDF).\n` +
        `Jab saare upload ho jayein toh <b>✅ Finish Upload</b> dabayein.`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[{ text: "✅ Finish Upload", callback_data: "bot_upload_done" }]],
      },
    });
    return true;
  }

  if (state.step === "files") {
    const doc = msg.document;
    if (!doc || !doc.file_id) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "📎 Please send a <b>PDF file</b> (Single or Multiple) or tap <b>✅ Finish Upload</b>.",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{ text: "✅ Finish Upload", callback_data: "bot_upload_done" }]],
        },
      });
      return true;
    }

    const fileName = String(doc.file_name || "Study_Note.pdf");
    const isPdf = doc.mime_type === "application/pdf" || fileName.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Only PDF files are supported. Please send a `.pdf` document.",
      });
      return true;
    }

    const linkedUser = await findLinkedStudentByChatId(chatId);
    if (!linkedUser || linkedUser.isBlocked || !db) {
      uploadFlowState.delete(key);
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Upload failed — please login again." });
      return true;
    }

    try {
      const docRef = db.collection("notes").doc();
      const noteId = docRef.id;
      const captionTitle = String(msg.caption || "").trim();
      const cleanFileTitle = fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
      const noteTitle = (captionTitle || cleanFileTitle || "Study Note").slice(0, 180);

      const noteData = {
        id: noteId,
        title: noteTitle,
        subject: state.subject,
        branch: state.branch,
        course: "B.Tech",
        year: state.year,
        semester: state.year,
        description: captionTitle || `Uploaded via Telegram Bot (${state.subject})`,
        tags: [state.subject, state.branch, state.year].filter(Boolean),
        fileName,
        originalName: fileName,
        mimeType: "application/pdf",
        fileSize: Number(doc.file_size || 0),
        compressedSize: Number(doc.file_size || 0),
        savingsPercent: 0,
        status: "ready",
        telegramStudentBotFileId: doc.file_id,
        source: "telegram_student_bot",
        uploadedBy: linkedUser.email || "student@freestudymaterial.com",
        uploaderName: linkedUser.name || "Student Contributor",
        viewsCount: 0,
        downloadsCount: 0,
        isVisible: true,
        downloadUrl: `/api/notes/${noteId}/stream`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        _sortTimestamp: Date.now(),
      };

      await docRef.set(noteData);
      upsertNoteInCache(noteData).catch(() => {});

      const nextCount = (state.count || 0) + 1;
      uploadFlowState.set(key, { ...state, count: nextCount });

      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text:
          `✅ <b>Uploaded #${nextCount}:</b> ${escapeHtml(noteTitle)}\n` +
          `📚 ${escapeHtml(state.subject)} • ${escapeHtml(state.branch)} • ${escapeHtml(state.year)}\n\n` +
          `Send more PDFs or tap <b>✅ Finish Upload</b>.`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{ text: `✅ Finish Upload (${nextCount})`, callback_data: "bot_upload_done" }]],
        },
      });
      return true;
    } catch (_) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Could not save this PDF right now. Please try again.",
      });
      return true;
    }
  }

  return false;
}

async function showHelpSupportMenu(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "🆘 <b>Help &amp; Support Desk</b>\n\n" +
      "• <b>Create Ticket:</b> Send your issue directly to the Admin Help Desk\n" +
      "• <b>Track Ticket:</b> Check status &amp; Admin reply by Ticket Code\n" +
      "• <b>Quick FAQs:</b> Instant answers to common questions",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "🎫 Create Support Ticket", callback_data: "bot_help_new" }],
        [
          { text: "🔎 Track Ticket", callback_data: "bot_help_track" },
          { text: "❓ Quick FAQs", callback_data: "bot_help_faq" },
        ],
      ],
    },
  });
}

async function handleBotHelpMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const key = String(chatId);
  const state = helpFlowState.get(key);
  if (!state) return false;

  const lower = String(text || "").trim().toLowerCase();
  if (lower === "/cancel" || lower === "cancel") {
    helpFlowState.delete(key);
    await showHelpSupportMenu(token, chatId);
    return true;
  }

  if (state.step === "guest_name") {
    const cleanName = text.trim();
    if (cleanName.length < 2) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Please enter your name (min 2 chars):" });
      return true;
    }
    helpFlowState.set(key, { ...state, step: "guest_email", name: cleanName.slice(0, 80) });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "📧 Enter your <b>Email address</b> for ticket updates:",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "guest_email") {
    const cleanEmail = text.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Please enter a valid Email address:" });
      return true;
    }
    helpFlowState.set(key, { ...state, step: "question", email: cleanEmail });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "📝 Describe your <b>question or issue</b> below:",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "question") {
    const question = text.trim();
    if (question.length < 5) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Please write at least a few words describing your issue:" });
      return true;
    }
    helpFlowState.delete(key);

    const linkedUser = await findLinkedStudentByChatId(chatId);
    try {
      const ticket = await createHelpTicket({
        name: linkedUser?.name || state.name || "Telegram Student",
        email: linkedUser?.email || state.email || "",
        mobile: linkedUser?.mobile || "",
        userId: linkedUser?.id || null,
        userRole: linkedUser?.role || "guest",
        category: state.category || "general",
        subject: `Telegram Bot Support (${state.category || "general"})`,
        question,
      });

      const code = ticket?.ticket_code || ticket?.ticketCode || "CREATED";
      if (code && code !== "CREATED") {
        let gSet = guestBotTickets.get(key);
        if (!gSet) {
          trimMap(guestBotTickets, 2000);
          gSet = new Set();
          guestBotTickets.set(key, gSet);
        }
        gSet.add(String(code).toUpperCase());
      }
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text:
          `✅ <b>Support Ticket Created!</b>\n\n` +
          `🎫 <b>Ticket Code:</b> <code>${escapeHtml(code)}</code>\n` +
          `📂 Category: <b>${escapeHtml(state.category || "general")}</b>\n\n` +
          `Use <b>🔎 Track Ticket</b> anytime with this code to see the Admin reply.`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{ text: "🔎 Track Ticket", callback_data: "bot_help_track" }]],
        },
      });
    } catch (_) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Could not create support ticket right now. Please try again.",
      });
    }
    return true;
  }

  if (state.step === "track_code") {
    const code = text.trim().toUpperCase();
    helpFlowState.delete(key);
    try {
      const ticket = await getTicketByCode(code);
      if (!ticket) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: `❌ No ticket found with code <code>${escapeHtml(code)}</code>.`,
          parse_mode: "HTML",
        });
        return true;
      }

      const linkedUser = await findLinkedStudentByChatId(chatId);
      const isAdmin = isBotAdminUser(linkedUser);
      const ownsByUserId = Boolean(linkedUser?.id && ticket.user_id && String(ticket.user_id) === String(linkedUser.id));
      const ownsByEmail = Boolean(linkedUser?.email && ticket.user_email && String(ticket.user_email).toLowerCase() === String(linkedUser.email).toLowerCase());
      const ownsByGuestChat = Boolean(guestBotTickets.get(key)?.has(code));
      if (!isAdmin && !ownsByUserId && !ownsByEmail && !ownsByGuestChat) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🔐 You can only view support tickets created from your own account or this Telegram chat.",
        });
        return true;
      }

      const replyText = ticket.admin_reply
        ? `\n\n💬 <b>Admin Reply (${escapeHtml(ticket.admin_name || "Admin")}):</b>\n${escapeHtml(ticket.admin_reply)}`
        : "\n\n⏳ <i>Waiting for Admin reply...</i>";
      const kb = ticket.status !== "closed"
        ? [[{ text: "💬 Reply to Ticket", callback_data: `bot_help_reply:${String(ticket.ticket_code || code)}` }]]
        : undefined;

      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text:
          `🎫 <b>Ticket: ${escapeHtml(ticket.ticket_code || code)}</b>\n` +
          `📌 Status: <b>${escapeHtml(String(ticket.status || "active").toUpperCase())}</b>\n` +
          `❓ <b>Question:</b> ${escapeHtml(String(ticket.question || "").slice(0, 400))}` +
          replyText,
        parse_mode: "HTML",
        reply_markup: kb ? { inline_keyboard: kb } : undefined,
      });
    } catch (_) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Could not fetch ticket right now." });
    }
    return true;
  }

  if (state.step === "reply_text") {
    const reply = text.trim();
    const code = String(state.ticketCode || "").trim().toUpperCase();
    helpFlowState.delete(key);
    if (!reply || !code) return true;

    const linkedUser = await findLinkedStudentByChatId(chatId);
    try {
      const ticket = await getTicketByCode(code);
      if (!ticket) {
        await callBotApi(token, "sendMessage", { chat_id: chatId, text: "❌ Ticket not found." });
        return true;
      }
      const ownsByUserId = Boolean(linkedUser?.id && ticket.user_id && String(ticket.user_id) === String(linkedUser.id));
      const ownsByEmail = Boolean(linkedUser?.email && ticket.user_email && String(ticket.user_email).toLowerCase() === String(linkedUser.email).toLowerCase());
      const ownsByGuestChat = Boolean(guestBotTickets.get(key)?.has(code));
      if (!isBotAdminUser(linkedUser) && !ownsByUserId && !ownsByEmail && !ownsByGuestChat) {
        await callBotApi(token, "sendMessage", { chat_id: chatId, text: "🚫 You are not authorized to reply to this ticket." });
        return true;
      }

      const res = await studentReplyHelpTicket({
        ticketCode: code,
        replyText: reply,
        userId: linkedUser?.id || null,
        guestEmail: ticket.user_email || linkedUser?.email || null,
        guestMobile: ticket.user_mobile || linkedUser?.mobile || null,
      });
      if (!res?.success) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: `⚠️ ${escapeHtml(res?.message || "Could not send reply.")}`,
          parse_mode: "HTML",
        });
        return true;
      }
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `✅ Reply added to Ticket <code>${escapeHtml(code)}</code>!`,
        parse_mode: "HTML",
      });
    } catch (_) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Could not send reply right now." });
    }
    return true;
  }

  return false;
}

async function loginWithVerifiedContact(token, msg) {
  const chatId = msg.chat.id;
  const check = await verifyOwnTelegramContact(token, chatId, msg, "📱 Share My Telegram Number");
  if (!check.ok) {
    if (check.abort) await clearSharedFlowState(loginFlowState, "login", chatId);
    return true;
  }

  await clearSharedFlowState(loginFlowState, "login", chatId);
  const found = await findUserByPhone(check.phoneNumber);
  if (!found) {
    await clearReplyKeyboardSilently(token, chatId);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "❌ <b>No account found with this mobile number.</b>\n\nChoose an option below:",
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📧 Email & Password", callback_data: "bot_login_email" },
            { text: "📝 New Register", callback_data: "bot_register_start" },
          ],
        ],
      },
    });
    return true;
  }

  if (found.data.isBlocked) {
    await clearReplyKeyboardSilently(token, chatId);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🚫 This account has been restricted by an administrator.",
    });
    return true;
  }

  if (!db) {
    await clearReplyKeyboardSilently(token, chatId);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "⚠️ Database unavailable right now.",
    });
    return true;
  }

  const linkedOk = await linkTelegramChatToUser(found.id, chatId, found.data);
  if (!linkedOk) {
    await clearReplyKeyboardSilently(token, chatId);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "⚠️ Could not link account right now.",
    });
    return true;
  }

  const siteUrl = getSiteUrl().replace(/\/+$/, "");
  await clearReplyKeyboardSilently(token, chatId);
  await sendWelcomeMenu(
    token,
    chatId,
    `✅ <b>Verified &amp; Logged In!</b> Welcome <b>${escapeHtml(found.data.name || "Student")}</b>.\n🌐 Web Portal: ${siteUrl}/app`
  );
  return true;
}

async function handleBotLoginMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const key = String(chatId);
  const state = await getSharedFlowState(loginFlowState, "login", chatId);
  if (!state) return false;

  if (text.toLowerCase() === "/cancel" || text.toLowerCase() === "cancel" || text === "❌ Cancel") {
    await clearSharedFlowState(loginFlowState, "login", chatId);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "❎ Login cancelled.",
      reply_markup: { remove_keyboard: true },
    });
    await sendWelcomeMenu(token, chatId);
    return true;
  }

  if (state.step === "phone_contact") {
    return loginWithVerifiedContact(token, msg);
  }

  if (state.step === "email") {
    const cleanEmail = text.trim().toLowerCase();
    if (!cleanEmail.includes("@")) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Please enter a valid Email address (or send <code>/cancel</code>):",
        parse_mode: "HTML",
      });
      return true;
    }
    await setSharedFlowState(loginFlowState, "login", chatId, { step: "password", email: cleanEmail });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔑 Step 2/2: Enter your <b>Password</b> (your password message will be auto-deleted):",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "password") {
    const password = text;
    if (msg.message_id) {
      await callBotApi(token, "deleteMessage", {
        chat_id: chatId,
        message_id: msg.message_id,
      }).catch(() => {});
    }
    await clearSharedFlowState(loginFlowState, "login", chatId);

    const lockout = await checkAccountLockout(state.email, `tg:${key}`).catch(() => ({ locked: false }));
    if (lockout?.locked) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `🚫 Too many failed login attempts. Try again in ${Math.ceil((lockout.retryAfterMs || 60000) / 60000)} minute(s).`,
      });
      return true;
    }

    const found = await findUserByEmail(state.email);
    if (!found) {
      await recordFailedAttempt(state.email, `tg:${key}`).catch(() => {});
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ No account found for that email. Send <code>/login</code> or <code>/register</code>.",
        parse_mode: "HTML",
      });
      return true;
    }

    const pwdCheck = await verifyBotUserPassword(found, password);
    if (pwdCheck.noPasswordSet) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text:
          "ℹ️ <b>No Password Set:</b> This account was created with Google Sign-In.\n" +
          "Tap <b>Reset Password</b> below to set a password, or use <b>Login via Telegram Number</b>.",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "📱 Login via Telegram Number", callback_data: "bot_login_phone" },
              { text: "🔑 Set Password", callback_data: "bot_forgot_start" },
            ],
          ],
        },
      });
      return true;
    }

    if (!pwdCheck.valid) {
      await recordFailedAttempt(state.email, `tg:${key}`).catch(() => {});
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ Incorrect password. Send <code>/login</code> to try again or <code>/forgot</code> to reset.",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🔄 Try Login Again", callback_data: "bot_login_email" },
              { text: "🔑 Forgot Password", callback_data: "bot_forgot_start" },
            ],
          ],
        },
      });
      return true;
    }

    await clearFailedAttempts(state.email, `tg:${key}`).catch(() => {});

    if (found.data.isBlocked) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "🚫 This account has been restricted by an administrator.",
      });
      return true;
    }

    if (!db) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Database unavailable right now." });
      return true;
    }
    const linkedOk = await linkTelegramChatToUser(found.id, chatId, found.data);
    if (!linkedOk) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Could not link account right now." });
      return true;
    }

    const siteUrl = getSiteUrl().replace(/\/+$/, "");
    await sendWelcomeMenu(
      token,
      chatId,
      `✅ <b>Login Successful!</b> Welcome <b>${escapeHtml(found.data.name || "Student")}</b>.\n🌐 Web Portal: ${siteUrl}/app`
    );
    return true;
  }

  return false;
}

async function startBotRegisterFlow(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);
  const siteUrl = getSiteUrl().replace(/\/+$/, "");

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "📝 <b>New Student Registration — Choose Method:</b>\n\n" +
      "1️⃣ <b>Telegram Number</b> (1-Tap verified phone)\n" +
      "2️⃣ <b>Email OTP</b> (6-digit code sent to Email)\n\n" +
      `🌐 Web Portal: ${siteUrl}/app`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [{ text: "📱 Register via Telegram Number", callback_data: "bot_reg_tg" }],
        [{ text: "📧 Register via Email OTP", callback_data: "bot_reg_email" }],
      ],
    },
  });
}

async function beginBotRegisterMode(token, chatId, mode) {
  chatModeUsers.delete(String(chatId));
  clearLocalFlowMaps(chatId);
  await setSharedFlowState(registerFlowState, "register", chatId, { mode, step: "name" });

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      `📝 <b>New Registration (${mode === "tg" ? "Telegram Number" : "Email OTP"})</b>\n\n` +
      `Step 1/6: Enter your <b>Full Name</b> (or send <code>/cancel</code>):`,
    parse_mode: "HTML",
  });
}

async function finalizeBotRegistration(token, chatId, state, passwordPlain) {
  const key = String(chatId);
  if (!db) {
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "⚠️ Database unavailable right now. Please try again shortly.",
      reply_markup: { remove_keyboard: true },
    });
    return;
  }

  const cleanMobile = String(state.mobile || "").replace(/\D/g, "").slice(-10);
  const cleanEmail = String(state.email || "").trim().toLowerCase();
  const rawName = String(state.name || "").trim();
  const tgName = state.tgName || null;
  const finalName = tgName && !rawName.includes(`(${tgName})`) ? `${rawName} (${tgName})` : rawName;

  const hashedPassword = String(passwordPlain || "").startsWith("$2")
    ? String(passwordPlain)
    : await bcrypt.hash(passwordPlain, await bcrypt.genSalt(10));
  if (cleanMobile) phoneMissCooldown.delete(cleanMobile);
  const userId = db.collection("users").doc().id;

  const newUser = {
    id: userId,
    name: finalName,
    userInputName: rawName,
    telegramName: tgName,
    telegramDetails: state.tgDetails || null,
    mobile: cleanMobile,
    email: cleanEmail,
    college: String(state.college || "").trim(),
    year: String(state.year || "1st Year").trim(),
    role: "student",
    isBlocked: false,
    permissions: ["upload_notes", "download_notes"],
    telegramChatId: key,
    telegramBotLinkedAt: new Date().toISOString(),
    telegramBotLastActiveAt: Date.now(),
    activities: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const secureUser = encryptUserObject(newUser);
  // Unlink any old account bound to this chatId before saving the new account
  try {
    const oldSnap = await db.collection("users").where("telegramChatId", "==", key).limit(10).get();
    for (const d of oldSnap.docs) {
      if (d.id !== userId) {
        await db.collection("users").doc(d.id).set({ telegramChatId: null }, { merge: true }).catch(() => {});
      }
    }
  } catch (_) {}
  await db.collection("users").doc(userId).set({
    ...secureUser,
    password: hashedPassword,
    passwordHash: hashedPassword,
  });
  cacheUserInTurso({ ...newUser, passwordHash: hashedPassword }).catch(() => {});

  const siteUrl = getSiteUrl().replace(/\/+$/, "");
  await clearReplyKeyboardSilently(token, chatId);
  await sendWelcomeMenu(
    token,
    chatId,
    `🎉 <b>Registration Complete!</b> Welcome <b>${escapeHtml(finalName)}</b> — you are now logged in.\n🌐 Web Portal: ${siteUrl}/app`
  );
}

async function handleBotRegisterMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const state = await getSharedFlowState(registerFlowState, "register", chatId);
  if (!state) return false;

  if (text.toLowerCase() === "/cancel" || text.toLowerCase() === "cancel" || text === "❌ Cancel") {
    await clearSharedFlowState(registerFlowState, "register", chatId);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "❎ Registration cancelled.",
      reply_markup: { remove_keyboard: true },
    });
    await sendWelcomeMenu(token, chatId);
    return true;
  }

  if (state.step === "name") {
    const cleanName = text.trim();
    if (cleanName.length < 2) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Full Name is mandatory (at least 2 characters):",
      });
      return true;
    }
    await setSharedFlowState(registerFlowState, "register", chatId, { ...state, step: "mobile", name: cleanName.slice(0, 80) });
    if (state.mode === "tg") {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "📱 Step 2/6: Tap <b>\"📱 Share My Telegram Number\"</b> below to verify your 10-digit mobile number:",
        parse_mode: "HTML",
        reply_markup: {
          keyboard: [
            [{ text: "📱 Share My Telegram Number", request_contact: true }],
            [{ text: "❌ Cancel" }],
          ],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      });
    } else {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "📱 Step 2/6: Enter your valid <b>10-digit Mobile Number</b>:",
        parse_mode: "HTML",
      });
    }
    return true;
  }

  if (state.step === "mobile") {
    let rawMobile = "";
    let tgName = null;
    let tgDetails = null;

    if (state.mode === "tg") {
      if (!msg.contact || !msg.contact.phone_number) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "⚠️ Please tap <b>\"📱 Share My Telegram Number\"</b> below (or tap ❌ Cancel).",
          parse_mode: "HTML",
        });
        return true;
      }
      if (!msg.contact.user_id || !msg.from?.id || Number(msg.contact.user_id) !== Number(msg.from.id)) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🚫 Please share your own Telegram contact number, not someone else's.",
        });
        return true;
      }
      rawMobile = msg.contact.phone_number;
      const fullTg = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ").trim();
      tgName = msg.from?.username ? `${fullTg || "Student"} / @${msg.from.username}` : fullTg || null;
      tgDetails = {
        userId: String(msg.from?.id || ""),
        username: msg.from?.username || null,
        firstName: msg.from?.first_name || null,
      };
    } else {
      rawMobile = text.trim();
    }

    const cleanMobile = String(rawMobile).replace(/\D/g, "").slice(-10);
    if (cleanMobile.length < 10) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Valid 10-digit Mobile Number is mandatory:",
      });
      return true;
    }

    const existingPhone = await findUserByPhone(cleanMobile);
    if (existingPhone) {
      await clearSharedFlowState(registerFlowState, "register", chatId);
      await clearReplyKeyboardSilently(token, chatId);
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ <b>This Mobile Number is already registered.</b>\n\nPlease login or reset your password below:",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🔐 Login Now", callback_data: "bot_login_start" },
              { text: "🔑 Forgot Password", callback_data: "bot_forgot_start" },
            ],
          ],
        },
      });
      return true;
    }

    await setSharedFlowState(registerFlowState, "register", chatId, {
      ...state,
      step: "email",
      mobile: cleanMobile,
      tgName,
      tgDetails,
    });
    if (state.mode === "tg") {
      await clearReplyKeyboardSilently(token, chatId);
    }
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "📧 Step 3/6: Enter your valid <b>Email address</b>:",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "email") {
    const rawEmail = text.trim().toLowerCase();
    const emailCheck = validateStudentEmail(rawEmail);
    if (!emailCheck?.isValid) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `⚠️ ${escapeHtml(emailCheck?.error || emailCheck?.message || "Please enter a valid Email address:")}`,
        parse_mode: "HTML",
      });
      return true;
    }
    const cleanEmail = emailCheck.normalizedEmail || rawEmail;
    const existing = await findUserByEmail(cleanEmail);
    if (existing) {
      await clearSharedFlowState(registerFlowState, "register", chatId);
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ <b>This E-mail address is already registered.</b>\n\nPlease login or reset your password below:",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🔐 Login Now", callback_data: "bot_login_start" },
              { text: "🔑 Forgot Password", callback_data: "bot_forgot_start" },
            ],
          ],
        },
      });
      return true;
    }
    await setSharedFlowState(registerFlowState, "register", chatId, { ...state, step: "college", email: cleanEmail });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🏫 Step 4/6: Enter your <b>College Name</b>:",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "college") {
    const cleanCollege = text.trim();
    if (cleanCollege.length < 2) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ College Name is mandatory:",
      });
      return true;
    }
    await setSharedFlowState(registerFlowState, "register", chatId, { ...state, step: "year", college: cleanCollege.slice(0, 120) });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🎓 Step 5/6: Enter your <b>Study Year</b> (e.g. <code>1st Year</code>, <code>2nd Year</code>, <code>3rd Year</code>, <code>4th Year</code>):",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "year") {
    const cleanYear = text.trim().slice(0, 30) || "1st Year";
    await setSharedFlowState(registerFlowState, "register", chatId, { ...state, step: "password", year: cleanYear });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔑 Step 6/6: Create a <b>Password</b> (min 6 characters — message will be auto-deleted):",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "password") {
    const password = text;
    if (msg.message_id) {
      await callBotApi(token, "deleteMessage", {
        chat_id: chatId,
        message_id: msg.message_id,
      }).catch(() => {});
    }
    if (password.length < 6) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Password must be at least 6 characters long. Please enter a stronger password:",
      });
      return true;
    }

    if (state.mode === "email") {
      const waitSec = checkOtpCooldown(chatId, 60000);
      if (waitSec > 0) {
        await clearSharedFlowState(registerFlowState, "register", chatId);
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: `⏳ Please wait ${waitSec}s before requesting another OTP email.`,
        });
        return true;
      }
      const otp = String(crypto.randomInt(100000, 999999));
      const mailRes = await sendSignupOtpEmail(state.email, otp, state.name, state.college).catch(() => null);
      if (!mailRes?.delivered) {
        await clearSharedFlowState(registerFlowState, "register", chatId);
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "⚠️ Could not send Email OTP right now. You can register instantly via <b>Telegram Number</b> instead:",
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [[{ text: "📱 Register via Telegram Number", callback_data: "bot_reg_tg" }]],
          },
        });
        return true;
      }

      const hashedForOtp = await bcrypt.hash(password, await bcrypt.genSalt(10));
      await setSharedFlowState(registerFlowState, "register", chatId, {
        ...state,
        step: "email_otp",
        passwordHash: hashedForOtp,
        otp,
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
      });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `📧 A 6-digit verification OTP has been sent to <b>${escapeHtml(state.email)}</b>.\n\nEnter the <b>6-digit OTP</b> below:`,
        parse_mode: "HTML",
      });
      return true;
    }

    await clearSharedFlowState(registerFlowState, "register", chatId);
    try {
      await finalizeBotRegistration(token, chatId, state, password);
    } catch (_) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Could not complete registration right now. Please try <code>/register</code> again.",
        parse_mode: "HTML",
      });
    }
    return true;
  }

  if (state.step === "email_otp") {
    if (Date.now() > state.expiresAt) {
      await clearSharedFlowState(registerFlowState, "register", chatId);
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⌛ OTP expired. Send <code>/register</code> to try again.",
        parse_mode: "HTML",
      });
      return true;
    }
    if (text.trim() !== state.otp) {
      const attempts = (state.attempts || 0) + 1;
      if (attempts >= 5) {
        await clearSharedFlowState(registerFlowState, "register", chatId);
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🚫 Too many wrong OTP attempts. Send <code>/register</code> to restart.",
          parse_mode: "HTML",
        });
        return true;
      }
      await setSharedFlowState(registerFlowState, "register", chatId, { ...state, attempts });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `❌ Invalid OTP (${5 - attempts} attempts left). Enter the 6-digit OTP:`,
      });
      return true;
    }

    await clearSharedFlowState(registerFlowState, "register", chatId);
    try {
      await finalizeBotRegistration(token, chatId, state, state.passwordHash || state.password);
    } catch (_) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Could not complete registration right now. Please try <code>/register</code> again.",
        parse_mode: "HTML",
      });
    }
    return true;
  }

  return false;
}

async function startBotForgotFlow(token, chatId) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);

  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text:
      "🔑 <b>Forgot / Reset Password — Choose Method:</b>\n\n" +
      "1️⃣ <b>Telegram Number</b> (1-Tap verified phone)\n" +
      "2️⃣ <b>Email OTP</b> (6-digit code sent to Email)",
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [{ text: "📱 Reset via Telegram Number", callback_data: "bot_forgot_phone" }],
        [{ text: "📧 Reset via Email OTP", callback_data: "bot_forgot_email" }],
      ],
    },
  });
}

async function beginBotForgotMode(token, chatId, mode) {
  chatModeUsers.delete(String(chatId));
  clearInteractiveFlows(chatId);
  trimMap(forgotFlowState);

  if (mode === "phone") {
    forgotFlowState.set(String(chatId), { step: "phone_contact" });
    return callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "📱 <b>Reset Password via Telegram Number</b>\n\nStep 1/3: Tap <b>\"📱 Share My Telegram Number\"</b> below to verify your account:",
      parse_mode: "HTML",
      reply_markup: {
        keyboard: [
          [{ text: "📱 Share My Telegram Number", request_contact: true }],
          [{ text: "❌ Cancel" }],
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
  }

  forgotFlowState.set(String(chatId), { step: "email" });
  return callBotApi(token, "sendMessage", {
    chat_id: chatId,
    text: "📧 <b>Reset Password via Email OTP</b>\n\nStep 1/3: Enter your registered <b>Email address</b> (or send <code>/cancel</code>):",
    parse_mode: "HTML",
  });
}

async function handleBotForgotMessage(token, msg, text) {
  const chatId = msg.chat.id;
  const key = String(chatId);
  const state = forgotFlowState.get(key);
  if (!state) return false;

  if (text.toLowerCase() === "/cancel" || text.toLowerCase() === "cancel" || text === "❌ Cancel") {
    forgotFlowState.delete(key);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "❎ Password reset cancelled.",
      reply_markup: { remove_keyboard: true },
    });
    await sendWelcomeMenu(token, chatId);
    return true;
  }

  if (state.step === "phone_contact") {
    if (!msg.contact || !msg.contact.phone_number) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Please tap <b>\"📱 Share My Telegram Number\"</b> below (or tap ❌ Cancel).",
        parse_mode: "HTML",
      });
      return true;
    }
    if (!msg.contact.user_id || !msg.from?.id || Number(msg.contact.user_id) !== Number(msg.from.id)) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "🚫 Please share your own Telegram contact number, not someone else's.",
        reply_markup: { remove_keyboard: true },
      });
      forgotFlowState.delete(key);
      return true;
    }

    const found = await findUserByPhone(msg.contact.phone_number);
    if (!found) {
      forgotFlowState.delete(key);
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ No account found with this mobile number. Try <b>Email OTP</b> or <code>/register</code>.",
        parse_mode: "HTML",
        reply_markup: { remove_keyboard: true },
      });
      return true;
    }

    const otp = String(crypto.randomInt(100000, 999999));
    forgotFlowState.set(key, {
      step: "otp",
      email: found.data.email || "",
      userId: found.id,
      userName: found.data.name || "Student",
      otp,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
    });

    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: `🔐 Step 2/3: Verified Telegram Number!\nYour 6-digit OTP is: <code>${otp}</code>\n\nEnter the <b>6-digit OTP</b> below:`,
      parse_mode: "HTML",
      reply_markup: { remove_keyboard: true },
    });
    return true;
  }

  if (state.step === "email") {
    const cleanEmail = text.trim().toLowerCase();
    const found = await findUserByEmail(cleanEmail);
    if (!found) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "❌ No account found for that email. Send <code>/forgot</code> to try again or <code>/register</code>.",
        parse_mode: "HTML",
      });
      forgotFlowState.delete(key);
      return true;
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const isLinkedHere = String(found.data.telegramChatId || "") === key;

    let deliveryNote = "";
    if (isLinkedHere) {
      deliveryNote = `Your 6-digit verification OTP is: <code>${otp}</code>`;
    } else {
      const waitSec = checkOtpCooldown(chatId, 60000);
      if (waitSec > 0) {
        forgotFlowState.delete(key);
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: `⏳ Please wait ${waitSec}s before requesting another OTP email.`,
        });
        return true;
      }
      const sentEmail = await sendForgotPasswordOtpEmail(cleanEmail, otp, found.data.name || "Student").catch(() => false);
      if (!sentEmail) {
        forgotFlowState.delete(key);
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "⚠️ This Telegram chat is not linked to that account and email OTP delivery is unavailable right now.",
        });
        return true;
      }
      deliveryNote = `We sent a 6-digit OTP to <b>${escapeHtml(cleanEmail)}</b>.`;
    }

    forgotFlowState.set(key, {
      step: "otp",
      email: cleanEmail,
      userId: found.id,
      userName: found.data.name || "Student",
      otp,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
    });

    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: `🔐 Step 2/3: ${deliveryNote}\n\nEnter the <b>6-digit OTP</b> below:`,
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "otp") {
    if (Date.now() > state.expiresAt) {
      forgotFlowState.delete(key);
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⌛ OTP expired. Send <code>/forgot</code> to request a new one.",
        parse_mode: "HTML",
      });
      return true;
    }

    if (text.trim() !== state.otp) {
      const attempts = (state.attempts || 0) + 1;
      if (attempts >= 5) {
        forgotFlowState.delete(key);
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🚫 Too many incorrect OTP attempts. Send <code>/forgot</code> to restart.",
          parse_mode: "HTML",
        });
        return true;
      }
      forgotFlowState.set(key, { ...state, attempts });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `❌ Invalid OTP (${5 - attempts} attempts left). Enter the 6-digit OTP:`,
      });
      return true;
    }

    forgotFlowState.set(key, { ...state, step: "new_password" });
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔑 Step 3/3: Enter your <b>New Password</b> (min 6 chars — message will be auto-deleted):",
      parse_mode: "HTML",
    });
    return true;
  }

  if (state.step === "new_password") {
    const newPass = text;
    if (msg.message_id) {
      await callBotApi(token, "deleteMessage", {
        chat_id: chatId,
        message_id: msg.message_id,
      }).catch(() => {});
    }
    if (newPass.length < 6) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Password must be at least 6 characters. Enter a new password:",
      });
      return true;
    }
    forgotFlowState.delete(key);

    if (!db) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "⚠️ Database unavailable right now." });
      return true;
    }

    try {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(newPass, salt);
      const newVersion = Date.now();
      await db.collection("users").doc(state.userId).set(
        {
          password: hashedPassword,
          passwordHash: hashedPassword,
          tokenVersion: newVersion,
          sessionRevokedAt: newVersion,
          telegramChatId: "",
          telegramBotLastActiveAt: null,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      try {
        const { setRevokedTokenVersion } = require("../middleware/auth");
        if (typeof setRevokedTokenVersion === "function") setRevokedTokenVersion(state.userId, newVersion);
      } catch (_) {}
      cacheUserInTurso({
        id: state.userId,
        email: state.email || undefined,
        passwordHash: hashedPassword,
        tokenVersion: newVersion,
      }).catch(() => {});
      await sendWelcomeMenu(
        token,
        chatId,
        "✅ <b>Password Updated!</b> You can now use <code>/login</code> with your new password."
      );
      return true;
    } catch (_) {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "⚠️ Failed to update password. Please try <code>/forgot</code> again.",
        parse_mode: "HTML",
      });
      return true;
    }
  }

  return false;
}

async function acquireUpdateLock(updateId) {
  if (!db || !updateId) return true;
  const lockRef = db.collection("telegram_bot_locks").doc(`miniapp_upd_${updateId}`);
  try {
    const acquired = await db.runTransaction(async (t) => {
      const snap = await t.get(lockRef);
      if (snap.exists) return false;
      t.set(lockRef, {
        updateId: Number(updateId),
        claimedAt: Date.now(),
        expiresAt: Date.now() + 120000,
      });
      return true;
    });
    return acquired;
  } catch (_) {
    return true;
  }
}

async function processUpdate(token, update) {
  if (update?.update_id) {
    const lockOk = await acquireUpdateLock(update.update_id);
    if (!lockOk) return;
  }
  await loadBotEnabledSetting().catch(() => {});

  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat?.id;
    const data = String(cq.data || "");
    await callBotApi(token, "answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});
    if (cq.message?.chat?.type && cq.message.chat.type !== "private") {
      return;
    }
    if (!chatId) return;

    const linkedCheck = await findLinkedStudentByChatId(chatId);
    if (!botEnabled && data !== "bot_admin_on") {
      const isAdm = isBotAdminUser(linkedCheck);
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "🔴 <b>Bot is currently turned OFF by the Administrator.</b>",
        parse_mode: "HTML",
        reply_markup: isAdm
          ? { inline_keyboard: [[{ text: "🟢 Turn Bot ON (Admin)", callback_data: "bot_admin_on" }]] }
          : undefined,
      });
      return;
    }

    if (data === "bot_admin_off" || data === "bot_admin_on") {
      if (!isBotAdminUser(linkedCheck)) {
        await callBotApi(token, "sendMessage", { chat_id: chatId, text: "🚫 Admin access required." });
        return;
      }
      const nextState = data === "bot_admin_on";
      await setBotEnabled(nextState, linkedCheck?.email || String(chatId));
      await sendWelcomeMenu(
        token,
        chatId,
        nextState ? "🟢 <b>Bot turned ON!</b> Students can now use all features." : "🔴 <b>Bot turned OFF!</b> Student requests are paused."
      );
      return;
    }

    if (data === "bot_login_start") {
      await startBotLoginFlow(token, chatId);
    } else if (data === "bot_login_phone") {
      await startBotPhoneLoginFlow(token, chatId);
    } else if (data === "bot_login_email") {
      await startBotEmailLoginFlow(token, chatId);
    } else if (data === "bot_register_start") {
      await startBotRegisterFlow(token, chatId);
    } else if (data === "bot_reg_tg") {
      await beginBotRegisterMode(token, chatId, "tg");
    } else if (data === "bot_reg_email") {
      await beginBotRegisterMode(token, chatId, "email");
    } else if (data === "bot_help_menu") {
      await showHelpSupportMenu(token, chatId);
    } else if (data === "bot_help_faq") {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text:
          "❓ <b>Quick FAQs</b>\n\n" +
          "1️⃣ <b>Search &amp; Download:</b> Login via <code>/login</code>, then send <code>search DBMS</code> to download PDFs.\n" +
          "2️⃣ <b>Upload PDFs:</b> Send <code>/upload</code> to upload 1 or multiple PDFs.\n" +
          "3️⃣ <b>Forgot Password:</b> Use <code>/forgot</code> via Telegram Number or Email OTP.\n" +
          "4️⃣ <b>PWA App Install:</b> Tap <b>Install App (PWA)</b> or send <code>/install</code> (no login needed).",
        parse_mode: "HTML",
      });
    } else if (data === "bot_help_track") {
      trimMap(helpFlowState);
      helpFlowState.set(String(chatId), { step: "track_code" });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "🔎 Enter your <b>Ticket Code</b> (e.g. <code>FSM-1234</code>):",
        parse_mode: "HTML",
      });
    } else if (data === "bot_help_new") {
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "🎫 <b>Select Support Category:</b>",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "📚 Notes / PDF", callback_data: "bot_help_cat:download" },
              { text: "🔐 Account / Login", callback_data: "bot_help_cat:account" },
            ],
            [
              { text: "🐛 Bug / Technical", callback_data: "bot_help_cat:bug" },
              { text: "💡 General", callback_data: "bot_help_cat:general" },
            ],
          ],
        },
      });
    } else if (data.startsWith("bot_help_cat:")) {
      const category = data.slice(13).trim() || "general";
      const linkedUser = await findLinkedStudentByChatId(chatId);
      trimMap(helpFlowState);
      if (linkedUser) {
        helpFlowState.set(String(chatId), { step: "question", category });
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: `📝 Category: <b>${escapeHtml(category)}</b>\n\nDescribe your <b>question or issue</b> below:`,
          parse_mode: "HTML",
        });
      } else {
        helpFlowState.set(String(chatId), { step: "guest_name", category });
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "👤 Enter your <b>Full Name</b> (or send <code>/cancel</code>):",
          parse_mode: "HTML",
        });
      }
    } else if (data.startsWith("bot_help_reply:")) {
      const ticketCode = data.slice(15).trim();
      trimMap(helpFlowState);
      helpFlowState.set(String(chatId), { step: "reply_text", ticketCode });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: `💬 Enter your reply for Ticket <code>${escapeHtml(ticketCode)}</code>:`,
        parse_mode: "HTML",
      });
    } else if (data === "bot_upload_start") {
      await startBotUploadFlow(token, chatId);
    } else if (data === "bot_upload_done") {
      const state = uploadFlowState.get(String(chatId));
      const count = state?.count || 0;
      uploadFlowState.delete(String(chatId));
      await sendWelcomeMenu(
        token,
        chatId,
        count > 0 ? `🎉 <b>Upload Complete!</b> ${count} PDF note(s) saved.` : "ℹ️ <b>Upload finished.</b>"
      );
    } else if (data === "bot_forgot_start") {
      await startBotForgotFlow(token, chatId);
    } else if (data === "bot_forgot_phone") {
      await beginBotForgotMode(token, chatId, "phone");
    } else if (data === "bot_forgot_email") {
      await beginBotForgotMode(token, chatId, "email");
    } else if (data === "bot_logout") {
      await performBotLogout(token, chatId);
    } else if (data === "mini_help_search") {
      aiModeUsers.delete(String(chatId));
      const linkedUser = await findLinkedStudentByChatId(chatId);
      if (!linkedUser) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🔐 <b>Login Required to Search Notes!</b>\n\nPlease login or register first.",
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🔐 Login in Bot", callback_data: "bot_login_start" },
                { text: "📝 New Register", callback_data: "bot_register_start" },
              ],
            ],
          },
        });
      } else {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🔍 Type <code>search &lt;subject&gt;</code> (example: <code>search DBMS</code> or <code>search OS</code>).",
          parse_mode: "HTML",
        });
      }
    } else if (data === "mini_help_ai") {
      await enterAiDoubtMode(token, chatId);
    } else if (data === "mini_ai_exit") {
      aiModeUsers.delete(String(chatId));
      await sendWelcomeMenu(token, chatId);
    } else if (data === "bot_profile_menu") {
      await showProfileMenu(token, chatId);
    } else if (data === "bot_prof_name") {
      await startProfileFieldEdit(token, chatId, "name");
    } else if (data === "bot_prof_college") {
      await startProfileFieldEdit(token, chatId, "college");
    } else if (data === "bot_prof_year") {
      await startProfileFieldEdit(token, chatId, "year");
    } else if (data === "bot_prof_mobile") {
      await startProfileFieldEdit(token, chatId, "mobile");
    } else if (data === "bot_back_menu" || data === "bot_start_menu") {
      chatModeUsers.delete(String(chatId));
      clearInteractiveFlows(chatId);
      await clearReplyKeyboardSilently(token, chatId);
      await sendWelcomeMenu(token, chatId);
    } else if (data === "mini_help_install") {
      await sendInstallMessage(token, chatId);
    } else if (data === "mini_chat_enter") {
      await showChatModeChooser(token, chatId);
    } else if (data === "mini_chat_public") {
      await enterStudyChatMode(token, chatId, null);
    } else if (data === "mini_chat_private_menu") {
      await showPrivateRoomMenu(token, chatId);
    } else if (data === "priv_chat_join") {
      clearInteractiveFlows(chatId);
      trimMap(privateChatFlowState);
      privateChatFlowState.set(String(chatId), { step: "join_code" });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "🔑 Enter the <b>Private Room Invite Code</b> (or send <code>/cancel</code>):",
        parse_mode: "HTML",
      });
    } else if (data === "priv_chat_create") {
      clearInteractiveFlows(chatId);
      trimMap(privateChatFlowState);
      privateChatFlowState.set(String(chatId), { step: "create_name" });
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: "➕ Enter a <b>Room Name</b> (e.g. <code>DBMS Exam Prep</code>):",
        parse_mode: "HTML",
      });
    } else if (data.startsWith("priv_chat_refresh:")) {
      const code = data.slice(18).trim().toUpperCase();
      await enterStudyChatMode(token, chatId, code);
    } else if (data === "mini_chat_exit") {
      chatModeUsers.delete(String(chatId));
      await sendWelcomeMenu(token, chatId);
    } else if (data.startsWith("priv_del:") || data.startsWith("chat_del:")) {
      const isPrivateDel = data.startsWith("priv_del:");
      let roomCode = null;
      let msgId = "";
      if (isPrivateDel) {
        const parts = data.split(":");
        roomCode = String(parts[1] || "").trim().toUpperCase();
        msgId = String(parts[2] || "").trim();
      } else {
        msgId = data.slice(9).trim();
      }
      const linkedUser = await findLinkedStudentByChatId(chatId);
      if (!linkedUser || linkedUser.isBlocked || !msgId || !db) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🔐 Please log in first to delete your chat messages.",
        });
        return;
      }
      try {
        const msgRef = isPrivateDel && roomCode
          ? db.collection("private_chat_rooms").doc(roomCode).collection("messages").doc(msgId)
          : db.collection("chat_messages").doc(msgId);
        const msgDoc = await msgRef.get();
        if (!msgDoc.exists) {
          await callBotApi(token, "sendMessage", {
            chat_id: chatId,
            text: "ℹ️ This message was already deleted.",
          });
          return;
        }
        const msgData = msgDoc.data() || {};
        if (String(msgData.userId || "") !== String(linkedUser.id) && !isBotAdminUser(linkedUser)) {
          await callBotApi(token, "sendMessage", {
            chat_id: chatId,
            text: "🚫 You can only delete your own Study Chat messages.",
          });
          return;
        }
        await msgRef.delete();
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🗑️ Your message has been deleted.",
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🔄 Refresh Chat", callback_data: isPrivateDel && roomCode ? `priv_chat_refresh:${roomCode}` : "mini_chat_public" },
                { text: "🚪 Exit Chat", callback_data: "mini_chat_exit" },
              ],
            ],
          },
        });
      } catch (_) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "⚠️ Could not delete message right now.",
        });
      }
    } else if (data.startsWith("dl:")) {
      const noteId = data.slice(3).trim();
      const linkedUser = await findLinkedStudentByChatId(chatId);
      if (!linkedUser || linkedUser.isBlocked) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "🔐 Please log in first using <code>/login</code> to download PDFs in Bot.",
          parse_mode: "HTML",
        });
        return;
      }

      let noteData = null;
      if (db && noteId) {
        try {
          const nDoc = await db.collection("notes").doc(noteId).get();
          if (nDoc.exists) noteData = { id: nDoc.id, ...nDoc.data() };
        } catch (_) {}
      }
      if (!noteData && noteId) {
        const cached = await getAllCachedNotes().catch(() => []);
        noteData = (Array.isArray(cached) ? cached : []).find((n) => String(n?.id || "") === noteId) || null;
      }
      if (!noteData || noteData.isVisible === false) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "❌ This note is not available.",
        });
        return;
      }

      const sentInBot = await sendPdfDocumentToChat(token, chatId, noteData, linkedUser);
      if (!sentInBot) {
        await callBotApi(token, "sendMessage", {
          chat_id: chatId,
          text: "⚠️ This note PDF could not be sent directly in Telegram right now.",
        });
      }
    }
    return;
  }

  const msg = update.message;
  if (!msg || !msg.chat?.id) return;
  if (msg.chat.type && msg.chat.type !== "private") return;
  const chatId = msg.chat.id;
  const rawText = String(msg.text || "").trim();
  const lower = rawText.toLowerCase();

  const linkedCheck = await findLinkedStudentByChatId(chatId);
  if (lower === "/botoff" || lower === "/boton") {
    if (!isBotAdminUser(linkedCheck)) {
      await callBotApi(token, "sendMessage", { chat_id: chatId, text: "🚫 Admin access required for /boton & /botoff." });
      return;
    }
    const nextState = lower === "/boton";
    await setBotEnabled(nextState, linkedCheck?.email || String(chatId));
    await sendWelcomeMenu(token, chatId, nextState ? "🟢 <b>Bot turned ON!</b>" : "🔴 <b>Bot turned OFF!</b>");
    return;
  }

  if (!botEnabled) {
    const isAdm = isBotAdminUser(linkedCheck);
    await callBotApi(token, "sendMessage", {
      chat_id: chatId,
      text: "🔴 <b>Bot is currently turned OFF by the Administrator.</b>",
      parse_mode: "HTML",
      reply_markup: isAdm
        ? { inline_keyboard: [[{ text: "🟢 Turn Bot ON (Admin)", callback_data: "bot_admin_on" }]] }
        : undefined,
    });
    return;
  }

  if (lower === "/exitchat" || lower === "exitchat" || lower === "/exitai" || lower === "exitai") {
    chatModeUsers.delete(String(chatId));
    aiModeUsers.delete(String(chatId));
    await sendWelcomeMenu(token, chatId);
    return;
  }

  if (lower.startsWith("/start") || lower === "/app" || lower === "menu") {
    chatModeUsers.delete(String(chatId));
    clearInteractiveFlows(chatId);
    await clearReplyKeyboardSilently(token, chatId);
    await sendWelcomeMenu(token, chatId);
    return;
  }

  if (!rawText && !msg.contact && !msg.document) {
    return;
  }

  if (lower === "/login" || lower === "login") {
    await startBotLoginFlow(token, chatId);
    return;
  }

  if (lower === "/register" || lower === "register") {
    await startBotRegisterFlow(token, chatId);
    return;
  }

  if (lower === "/forgot" || lower === "forgot") {
    await startBotForgotFlow(token, chatId);
    return;
  }

  if (lower === "/logout" || lower === "logout") {
    await performBotLogout(token, chatId);
    return;
  }

  if (lower === "/install" || lower === "install" || lower === "pwa") {
    await sendInstallMessage(token, chatId);
    return;
  }

  if (lower === "/chat" || lower === "chat") {
    clearInteractiveFlows(chatId);
    await showChatModeChooser(token, chatId);
    return;
  }

  if (lower === "/profile" || lower === "profile") {
    await showProfileMenu(token, chatId);
    return;
  }

  if (lower === "/ask" || lower === "ask") {
    await enterAiDoubtMode(token, chatId);
    return;
  }

  if (lower === "/upload" || lower === "upload") {
    await startBotUploadFlow(token, chatId);
    return;
  }

  if (lower === "/help" || lower === "help" || lower === "/support" || lower === "support") {
    await showHelpSupportMenu(token, chatId);
    return;
  }

  // Handle active Bot Upload / Help / Private Chat / Login / Register / Forgot Password / Profile Edit flows
  if (await handlePrivateChatFlowMessage(token, msg, rawText)) return;
  if (await handleBotHelpMessage(token, msg, rawText)) return;
  if (await handleBotUploadMessage(token, msg, rawText)) return;
  if (await handleBotLoginMessage(token, msg, rawText)) return;
  if (await handleBotRegisterMessage(token, msg, rawText)) return;
  if (await handleBotForgotMessage(token, msg, rawText)) return;
  if (await handleBotProfileMessage(token, msg, rawText)) return;

  // Fallback: if user taps "Share My Telegram Number" even after server restart / state reset, log them in directly
  if (msg.contact && msg.contact.phone_number) {
    await loginWithVerifiedContact(token, msg);
    return;
  }

  if (lower.startsWith("/search ") || lower.startsWith("search ")) {
    chatModeUsers.delete(String(chatId));
    aiModeUsers.delete(String(chatId));
    const q = rawText.replace(/^\/?search\s+/i, "").trim();
    await sendSearchResults(token, chatId, q);
    return;
  }

  if (lower.startsWith("/ask ") || lower.startsWith("ask ") || aiModeUsers.has(String(chatId))) {
    const q = rawText.replace(/^\/?ask\s+/i, "").trim();
    await replyWithAiResult(token, chatId, q);
    return;
  }

  // If user is currently in Study Chat Mode, verify they are still logged in & unblocked before posting
  const activeChatUser = chatModeUsers.get(String(chatId));
  if (activeChatUser && (!linkedCheck || linkedCheck.isBlocked)) {
    chatModeUsers.delete(String(chatId));
    await callBotApi(token, "sendMessage", { chat_id: chatId, text: "🚫 Study Chat access revoked." });
    return;
  }
  if (activeChatUser && db) {
    try {
      const roomCode = activeChatUser.roomCode || null;
      const colRef = roomCode
        ? db.collection("private_chat_rooms").doc(roomCode).collection("messages")
        : db.collection("chat_messages");
      const docRef = await colRef.add({
        userId: activeChatUser.id,
        userName: activeChatUser.name || "Student",
        userYear: activeChatUser.year || "",
        text: rawText.slice(0, 1000),
        source: "telegram_mini_app_bot",
        createdAt: new Date().toISOString(),
      });
      const delCb = roomCode
        ? `priv_del:${roomCode}:${String(docRef.id).slice(0, 40)}`
        : `chat_del:${String(docRef.id).slice(0, 50)}`;
      const refreshCb = roomCode ? `priv_chat_refresh:${roomCode}` : "mini_chat_public";
      await callBotApi(token, "sendMessage", {
        chat_id: chatId,
        text: roomCode
          ? `✅ Sent to Private Room (${escapeHtml(activeChatUser.roomName || roomCode)})!`
          : `✅ Sent to Public Study Chat Hall!`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [{ text: "🗑️ Delete This Message", callback_data: delCb }],
            [
              { text: "🔄 Refresh Chat", callback_data: refreshCb },
              { text: "🚪 Exit Chat", callback_data: "mini_chat_exit" },
            ],
          ],
        },
      });
      return;
    } catch (_) {}
  }

  if (rawText.includes("?")) {
    await replyWithAiResult(token, chatId, rawText);
    return;
  }

  await sendSearchResults(token, chatId, rawText);
}

function startTelegramMiniAppBotPoller() {
  const token = getMiniAppBotToken();
  if (!token) {
    console.log("[MINI-APP-BOT] TELEGRAM_MINI_APP_BOT_TOKEN not set — new Mini App bot poller skipped.");
    return false;
  }

  const isProd = process.env.RENDER === "true" || process.env.NODE_ENV === "production";
  const allowLocalPoll = String(process.env.TELEGRAM_STUDENT_BOT_LOCAL_POLL || "").toLowerCase() === "true";
  if (!isProd && !allowLocalPoll) {
    console.log("[MINI-APP-BOT] ⏸️ Local poller skipped (prevents 409 Conflict & duplicate replies with Render). Set TELEGRAM_STUDENT_BOT_LOCAL_POLL=true to poll locally.");
    loadBotEnabledSetting().catch(() => {});
    return false;
  }

  if (pollerRunning) return true;
  pollerRunning = true;

  console.log("[MINI-APP-BOT] 🚀 Dedicated Telegram Mini App Bot poller started.");

  // Periodic background sweep for 30-minute idle auto-logout notifications
  setInterval(() => {
    sweepExpiredBotSessions().catch(() => {});
  }, 2 * 60 * 1000);

  const pollLoop = async () => {
    await loadBotEnabledSetting().catch(() => {});
    while (pollerRunning) {
      const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ac ? setTimeout(() => ac.abort(), 32000) : null;
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${token}/getUpdates?offset=${pollOffset}&timeout=25`,
          { method: "GET", signal: ac ? ac.signal : undefined }
        );
        if (timer) clearTimeout(timer);
        const data = await res.json().catch(() => ({ ok: false }));
        if (data?.ok && Array.isArray(data.result)) {
          for (const upd of data.result) {
            const uid = Number(upd.update_id || 0);
            pollOffset = Math.max(pollOffset, uid + 1);
            if (uid && processedUpdateIds.has(uid)) continue;
            if (uid) {
              if (processedUpdateIds.size > 2000) {
                const firstUid = processedUpdateIds.values().next().value;
                if (firstUid !== undefined) processedUpdateIds.delete(firstUid);
              }
              processedUpdateIds.add(uid);
            }
            await processUpdate(token, upd).catch((err) => {
              console.warn("[MINI-APP-BOT] Update processing error:", err?.message || err);
            });
          }
        } else if (data?.error_code === 409) {
          console.warn("[MINI-APP-BOT] 🛡️ Telegram 409 Conflict: Another server instance is polling this bot token. Backing off 10s...");
          await new Promise((r) => setTimeout(r, 10000));
        } else {
          await new Promise((r) => setTimeout(r, 3000));
        }
      } catch (_) {
        if (timer) clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  };

  pollLoop();
  return true;
}

module.exports = {
  startTelegramMiniAppBotPoller,
  getMiniAppBotToken,
  isBotEnabled,
  setBotEnabled,
  loadBotEnabledSetting,
  isPollerRunning,
  isBotAdminUser,
};
