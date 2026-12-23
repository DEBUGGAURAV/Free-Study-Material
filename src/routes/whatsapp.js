/**
 * 📱 Dedicated Meta WhatsApp Cloud API Student Study Bot
 * Env vars:
 *   - WHATSAPP_TOKEN
 *   - WHATSAPP_PHONE_NUMBER_ID
 *   - WHATSAPP_VERIFY_TOKEN
 *   - WHATSAPP_APP_SECRET (for X-Hub-Signature-256 verification)
 *   - WHATSAPP_BOT_ENABLED ("false" to pause)
 *
 * Features (matching Telegram Student Bot):
 *   - Login (1-Tap verified WhatsApp Number OR Email & Password with lockout guard)
 *   - New Register (WhatsApp Number OR Email OTP, matching web rules)
 *   - Forgot Password (WhatsApp Number OTP OR Email OTP)
 *   - Search Notes -> Sends actual PDF files directly in WhatsApp!
 *   - Upload Notes (Single or Multiple PDFs)
 *   - Ask AI Doubt (Nemotron 3.5 / GitHub Models / OpenRouter)
 *   - Public & Private Room Study Chat (with Invite Code & Delete)
 *   - Profile Update (Name, College, Year)
 *   - Help & Support Tickets (Create, Track, Reply via helpTicketService)
 *   - Install PWA (/install — no login page)
 *   - Admin ON / OFF (/boton, /botoff, POST /api/whatsapp/toggle)
 */
const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { db } = require("../firebase");
const { authenticateToken } = require("../middleware/auth");
const { getSiteUrl } = require("../config/siteConfig");
const { getAllCachedNotes, upsertNoteInCache } = require("../services/tursoNotesCacheService");
const { cacheUserInTurso, getCachedUserByMobileFromTurso } = require("../services/tursoUserCacheService");
const { encryptUserObject, decryptUserObject, blindIndex } = require("../utils/cryptoVault");
const { checkAccountLockout, recordFailedAttempt, clearFailedAttempts } = require("../services/accountLockoutService");
const { validateStudentEmail } = require("../utils/disposableEmailBlocker");
const { sendForgotPasswordOtpEmail, sendSignupOtpEmail } = require("../services/emailService");
const { createHelpTicket, getTicketByCode, studentReplyHelpTicket } = require("../services/helpTicketService");
const { isBotAdminUser } = require("../services/telegramMiniAppBotService");
const {
  queryNvidiaText,
  queryGitHubModels,
  queryOpenRouter,
  isProviderConfigured,
} = require("../services/unifiedAiProviders");

const router = express.Router();

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const GRAPH_VERSION = "v20.0";
let waBotEnabled = String(process.env.WHATSAPP_BOT_ENABLED || "true").toLowerCase() !== "false";

const processedWaMsgIds = new Set();
const waSessionState = new Map(); // phone -> { flow, step, data... }
const waChatMode = new Map(); // phone -> { user, roomCode, roomName }
const waAiMode = new Set(); // phone strings
const waOtpCooldown = new Map(); // phone -> timestamp
const waGuestTickets = new Map(); // phone -> Set<code >
const waPhoneMissCooldown = new Map(); // last10 -> timestamp

function getWaConfig() {
  return {
    token: (process.env.WHATSAPP_TOKEN || "").trim(),
    phoneNumberId: (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim(),
    verifyToken: (process.env.WHATSAPP_VERIFY_TOKEN || "").trim(),
    appSecret: (process.env.WHATSAPP_APP_SECRET || "").trim(),
  };
}

function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  return { digits, last10: digits.slice(-10) };
}

function trimMap(map, limit = 2000) {
  if (map.size > limit) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
}

function checkWaOtpCooldown(phone, cooldownMs = 60000) {
  const last = waOtpCooldown.get(phone) || 0;
  const now = Date.now();
  if (now - last < cooldownMs) return Math.ceil((cooldownMs - (now - last)) / 1000);
  trimMap(waOtpCooldown);
  waOtpCooldown.set(phone, now);
  return 0;
}

let lastWaSettingSyncAt = 0;

async function loadWaEnabledSetting(force = false) {
  if (!db) return waBotEnabled;
  const now = Date.now();
  if (!force && now - lastWaSettingSyncAt < 5000) return waBotEnabled;
  lastWaSettingSyncAt = now;
  try {
    const doc = await db.collection("app_settings").doc("whatsapp_student_bot").get();
    if (doc.exists && typeof doc.data()?.enabled === "boolean") {
      waBotEnabled = doc.data().enabled;
    }
  } catch (_) {}
  return waBotEnabled;
}
loadWaEnabledSetting(true).catch(() => {});

async function setWaEnabled(enabled, updatedBy = "admin") {
  waBotEnabled = Boolean(enabled);
  lastWaSettingSyncAt = Date.now();
  if (db) {
    try {
      await db.collection("app_settings").doc("whatsapp_student_bot").set(
        { enabled: waBotEnabled, updatedBy, updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (_) {}
  }
  return waBotEnabled;
}

async function acquireWaMessageLock(msgId) {
  if (!db || !msgId) return true;
  const safeId = String(msgId).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  const lockRef = db.collection("telegram_bot_locks").doc(`wa_msg_${safeId}`);
  try {
    return await db.runTransaction(async (t) => {
      const snap = await t.get(lockRef);
      if (snap.exists) return false;
      t.set(lockRef, { claimedAt: Date.now(), expiresAt: Date.now() + 120000 });
      return true;
    });
  } catch (_) {
    return true;
  }
}

async function sendWaText(to, body) {
  const { token, phoneNumberId } = getWaConfig();
  if (!token || !phoneNumberId || !to) return { ok: false };
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: String(to),
        type: "text",
        text: { preview_url: false, body: String(body || "").slice(0, 4000) },
      }),
    });
    return await res.json().catch(() => ({ ok: false }));
  } catch (_) {
    return { ok: false };
  }
}

async function fetchNotePdfBuffer(note) {
  const noteId = String(note?.id || "");
  if (noteId) {
    const cdnFile = path.join(process.cwd(), "cache", "cdn", `${noteId}.bin`);
    try {
      if (fs.existsSync(cdnFile)) {
        const stat = await fs.promises.stat(cdnFile);
        if (stat.size > 0 && stat.size <= 16 * 1024 * 1024) {
          return await fs.promises.readFile(cdnFile);
        }
      }
    } catch (_) {}
  }

  const attempts = [
    {
      botToken: (process.env.TELEGRAM_MINI_APP_BOT_TOKEN || process.env.TELEGRAM_STUDENT_BOT_TOKEN || "").trim(),
      fileId: note?.telegramStudentBotFileId,
    },
    {
      botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
      fileId: note?.telegramBotFileId || note?.telegramFileId,
    },
  ];

  for (const item of attempts) {
    if (!item.botToken || !item.fileId) continue;
    try {
      const infoRes = await fetch(
        `https://api.telegram.org/bot${item.botToken}/getFile?file_id=${encodeURIComponent(item.fileId)}`
      );
      const infoJson = await infoRes.json().catch(() => null);
      const filePath = infoJson?.result?.file_path;
      if (!infoJson?.ok || !filePath) continue;
      const fileRes = await fetch(`https://api.telegram.org/file/bot${item.botToken}/${filePath}`);
      if (!fileRes.ok) continue;
      const arr = await fileRes.arrayBuffer();
      if (arr && arr.byteLength > 0 && arr.byteLength <= 16 * 1024 * 1024) {
        return Buffer.from(arr);
      }
    } catch (_) {}
  }
  return null;
}

async function sendPdfDocumentToWhatsApp(to, note) {
  const { token, phoneNumberId } = getWaConfig();
  if (!token || !phoneNumberId || !to || !note) return false;

  const pdfBuf = await fetchNotePdfBuffer(note);
  if (!pdfBuf) return false;

  const safeName =
    String(note.title || "Study_Note")
      .replace(/[^\w\s.-]+/g, "")
      .trim()
      .slice(0, 60) || "Study_Note";
  const filename = safeName.toLowerCase().endsWith(".pdf") ? safeName : `${safeName}.pdf`;

  try {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("file", new Blob([pdfBuf], { type: "application/pdf" }), filename);

    const uploadRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const uploadJson = await uploadRes.json().catch(() => null);
    const mediaId = uploadJson?.id;
    if (!mediaId) return false;

    const sendRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: String(to),
        type: "document",
        document: {
          id: mediaId,
          filename,
          caption: `📄 ${note.title || "Study Note"}\n📚 ${note.subject || "General"} • ${note.year || "All Years"}`,
        },
      }),
    });
    const sendJson = await sendRes.json().catch(() => null);
    return Boolean(sendJson?.messages?.[0]?.id);
  } catch (_) {
    return false;
  }
}

async function downloadWaMediaBuffer(mediaId) {
  const { token } = getWaConfig();
  if (!token || !mediaId) return null;
  try {
    const metaRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${mediaId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const meta = await metaRes.json().catch(() => null);
    if (!meta?.url) return null;
    const fileRes = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
    if (!fileRes.ok) return null;
    const arr = await fileRes.arrayBuffer();
    return arr && arr.byteLength > 0 ? Buffer.from(arr) : null;
  } catch (_) {
    return null;
  }
}

async function findUserByEmail(cleanEmail) {
  if (!db || !cleanEmail) return null;
  try {
    let snap = await db.collection("users").where("email", "==", cleanEmail).limit(1).get();
    if (snap.empty) {
      const h = blindIndex(cleanEmail);
      if (h) snap = await db.collection("users").where("emailHash", "==", h).limit(1).get();
    }
    if (snap.empty) return null;
    const doc = snap.docs[0];
    const raw = doc.data() || {};
    const dec = decryptUserObject(raw) || raw;
    return { id: doc.id, raw, data: { id: doc.id, ...dec } };
  } catch (_) {
    return null;
  }
}

async function findUserByPhone(rawPhone) {
  if (!rawPhone) return null;
  const { digits, last10 } = normalizePhone(rawPhone);
  if (last10.length < 10) return null;

  try {
    const tursoUser = await getCachedUserByMobileFromTurso(last10);
    if (tursoUser && tursoUser.id) {
      return { id: tursoUser.id, raw: tursoUser, data: tursoUser };
    }
  } catch (_) {}

  if (!db) return null;
  const variants = Array.from(new Set([last10, `+91${last10}`, `91${last10}`, `0${last10}`, digits].filter(Boolean)));
  try {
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
      const dec = decryptUserObject(raw) || raw;
      const full = { id: doc.id, ...dec };
      cacheUserInTurso(full).catch(() => {});
      return { id: doc.id, raw, data: full };
    }

    const lastMiss = waPhoneMissCooldown.get(last10) || 0;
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

    trimMap(waPhoneMissCooldown, 2000);
    waPhoneMissCooldown.set(last10, Date.now());
    return null;
  } catch (_) {
    return null;
  }
}

async function findLinkedUserByWhatsapp(phone) {
  if (!db || !phone) return null;
  const { last10 } = normalizePhone(phone);
  try {
    let snap = await db.collection("users").where("whatsappPhone", "==", String(phone)).limit(1).get();
    if (snap.empty && last10.length === 10) {
      snap = await db.collection("users").where("whatsappPhone", "==", last10).limit(1).get();
    }
    if (snap.empty) return null;
    const doc = snap.docs[0];
    const raw = doc.data() || {};
    const data = decryptUserObject(raw) || raw;
    return data.isBlocked ? { id: doc.id, ...data, isBlocked: true } : { id: doc.id, ...data };
  } catch (_) {
    return null;
  }
}

async function linkWhatsappPhoneToUser(userId, phone, userData = {}) {
  if (!db || !userId || !phone) return;
  const rawPhone = String(phone);
  const { last10 } = normalizePhone(rawPhone);
  try {
    const snaps = await Promise.all([
      db.collection("users").where("whatsappPhone", "==", rawPhone).limit(10).get(),
      last10 ? db.collection("users").where("whatsappPhone", "==", last10).limit(10).get() : Promise.resolve({ docs: [] }),
    ]);
    const seen = new Set();
    for (const s of snaps) {
      for (const d of s.docs || []) {
        if (d.id !== String(userId) && !seen.has(d.id)) {
          seen.add(d.id);
          await db.collection("users").doc(d.id).set({ whatsappPhone: null }, { merge: true }).catch(() => {});
        }
      }
    }
    await db.collection("users").doc(String(userId)).set({ whatsappPhone: rawPhone }, { merge: true }).catch(() => {});
    cacheUserInTurso({ ...userData, id: String(userId), whatsappPhone: rawPhone }).catch(() => {});
  } catch (_) {}
}

async function sendWaWelcomeMenu(phone, banner = "") {
  const user = await findLinkedUserByWhatsapp(phone);
  const siteUrl = getSiteUrl().replace(/\/+$/, "");
  const header = banner ? `${banner}\n\n` : "";
  const status = user
    ? user.isBlocked
      ? "🚫 Account Restricted"
      : `✅ Logged in as: *${user.name || "Student"}* (${user.year || "Verified"})`
    : "🔐 Not Logged In — Type *login*, *register*, or *forgot*";

  const menu =
    `${header}🤖 *Free Study Material WhatsApp Bot*\n${status}\n\n` +
    `📌 *Commands:*\n` +
    `• *search DBMS* — Search & get PDFs directly in WhatsApp\n` +
    `• *upload* — Upload Single or Multiple PDFs\n` +
    `• *ask <question>* — Instant AI Study Answer\n` +
    `• *chat* — Public or Private Room Study Chat\n` +
    `• *profile* — Update Name, College, Year\n` +
    `• *help* — Support Tickets & FAQs\n` +
    `• *install* — Direct PWA App Install (${siteUrl}/install)\n` +
    (user ? `• *logout* — Sign out` : `• *login* • *register* • *forgot*`) +
    (isBotAdminUser(user) ? `\n• *boton* / *botoff* — Admin Bot ON/OFF` : "");

  return sendWaText(phone, menu);
}

async function handleWaSearch(phone, query) {
  const user = await findLinkedUserByWhatsapp(phone);
  if (!user) {
    return sendWaText(phone, "🔐 *Login Required to Search Notes!*\n\nSend *login* or *register* first.");
  }
  if (user.isBlocked) {
    return sendWaText(phone, "🚫 Your account is restricted from searching or downloading notes.");
  }

  const q = String(query || "").trim().toLowerCase();
  if (!q) return sendWaText(phone, "🔍 Send: *search <subject>* (example: *search DBMS*)");

  const notes = await getAllCachedNotes().catch(() => []);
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
    return sendWaText(phone, `❌ No notes matched *${q}*. Try another keyword.`);
  }

  await sendWaText(phone, `📚 Found *${matches.length}* note(s) for *"${q}"*. Sending PDFs...`);

  let sentCount = 0;
  for (const n of matches) {
    const ok = await sendPdfDocumentToWhatsApp(phone, n);
    if (ok) sentCount += 1;
  }

  if (sentCount === 0) {
    const list = matches.map((n, i) => `${i + 1}. *${n.title || "Note"}* (${n.subject || "General"})`).join("\n");
    await sendWaText(phone, `⚠️ PDF file(s) unavailable for direct send right now:\n\n${list}`);
  }
}

async function handleWaAiAsk(phone, question) {
  const q = String(question || "").trim();
  if (!q) return sendWaText(phone, "🤖 Type any question or topic — I will answer right here!");

  const ctx = "WhatsApp Student Study Bot (Give a clear, concise, exam-ready answer).";
  const runners = [
    isProviderConfigured("nvidia") ? () => queryNvidiaText(q, ctx, { maxTokens: 700 }) : null,
    isProviderConfigured("github") ? () => queryGitHubModels(q, ctx, null, "image/jpeg", { maxTokens: 700 }) : null,
    isProviderConfigured("openrouter") ? () => queryOpenRouter(q, ctx, null, "image/jpeg", { maxTokens: 700 }) : null,
  ].filter(Boolean);

  let answer = null;
  for (const run of runners) {
    try {
      const res = await run();
      if (res?.answer) {
        answer = res.answer;
        break;
      }
    } catch (_) {}
  }

  return sendWaText(
    phone,
    answer ? `🤖 *AI Answer:*\n\n${String(answer).slice(0, 3500)}` : "⚠️ AI engine is busy right now. Try again shortly."
  );
}

async function enterWaChatRoom(phone, user, roomCode = null, roomName = "", banner = "") {
  const cleanCode = roomCode ? String(roomCode).trim().toUpperCase() : null;
  let resolvedName = roomName || "Private Room";
  if (cleanCode && db && !roomName) {
    try {
      const rDoc = await db.collection("private_chat_rooms").doc(cleanCode).get();
      if (rDoc.exists) resolvedName = rDoc.data()?.name || "Private Room";
    } catch (_) {}
  }

  trimMap(waChatMode);
  waChatMode.set(phone, { user, roomCode: cleanCode, roomName: cleanCode ? resolvedName : "Public Study Hall" });

  let recentLines = "";
  if (db) {
    try {
      const colRef = cleanCode
        ? db.collection("private_chat_rooms").doc(cleanCode).collection("messages")
        : db.collection("chat_messages");
      const snap = await colRef.orderBy("createdAt", "desc").limit(5).get();
      const rows = [];
      snap.forEach((d) => rows.push(d.data() || {}));
      rows.reverse();
      if (rows.length) {
        recentLines = "\n\n*Recent:*\n" + rows.map((m) => `• *${m.userName || "Student"}:* ${String(m.text || "").slice(0, 100)}`).join("\n");
      }
    } catch (_) {}
  }

  const prefix = banner ? `${banner}\n\n` : "";
  const header = cleanCode
    ? `🔒 *Private Room: ${resolvedName}* (Invite Code: *${cleanCode}*)`
    : `🌐 *Public Study Chat Active*`;
  return sendWaText(phone, `${prefix}${header}\nType any message to send, *del* to delete your last msg, or *exitchat* to leave.${recentLines}`);
}

async function processWhatsAppMessage(msg) {
  const phone = String(msg?.from || "").trim();
  if (!phone) return;

  const msgId = String(msg?.id || "");
  if (msgId) {
    if (processedWaMsgIds.has(msgId)) return;
    if (processedWaMsgIds.size > 2000) {
      const firstId = processedWaMsgIds.values().next().value;
      if (firstId !== undefined) processedWaMsgIds.delete(firstId);
    }
    processedWaMsgIds.add(msgId);
    const lockOk = await acquireWaMessageLock(msgId);
    if (!lockOk) return;
  }

  await loadWaEnabledSetting().catch(() => {});
  const linkedCheck = await findLinkedUserByWhatsapp(phone);
  const rawText = String(msg?.text?.body || msg?.button?.text || "").trim();
  const lower = rawText.toLowerCase();

  if (lower === "/botoff" || lower === "botoff" || lower === "/boton" || lower === "boton") {
    if (!isBotAdminUser(linkedCheck)) {
      return sendWaText(phone, "🚫 Admin access required.");
    }
    const nextState = lower.includes("on");
    await setWaEnabled(nextState, linkedCheck?.email || phone);
    return sendWaWelcomeMenu(phone, nextState ? "🟢 *WhatsApp Bot turned ON!*" : "🔴 *WhatsApp Bot turned OFF!*");
  }

  if (!waBotEnabled) {
    return sendWaText(
      phone,
      isBotAdminUser(linkedCheck)
        ? "🔴 *WhatsApp Bot is currently turned OFF.*\nSend *boton* to turn it back ON."
        : "🔴 *This bot is currently turned OFF by the Administrator.*"
    );
  }

  if (!rawText && msg?.type !== "document") return;

  if (["hi", "hello", "menu", "start", "/start"].includes(lower)) {
    waSessionState.delete(phone);
    waChatMode.delete(phone);
    waAiMode.delete(phone);
    return sendWaWelcomeMenu(phone);
  }

  if (lower === "exitchat" || lower === "/exitchat" || lower === "exitai" || lower === "/exitai") {
    waChatMode.delete(phone);
    waAiMode.delete(phone);
    return sendWaWelcomeMenu(phone);
  }

  if (lower === "cancel" || lower === "/cancel") {
    waSessionState.delete(phone);
    return sendWaWelcomeMenu(phone, "❎ Cancelled.");
  }

  if (lower === "install" || lower === "/install" || lower === "pwa") {
    const siteUrl = getSiteUrl().replace(/\/+$/, "");
    return sendWaText(phone, `📲 *Install Free Study Material App (PWA — No Login):*\n${siteUrl}/install`);
  }

  if (lower === "logout" || lower === "/logout") {
    waSessionState.delete(phone);
    waChatMode.delete(phone);
    waAiMode.delete(phone);
    if (db && linkedCheck) {
      await db.collection("users").doc(linkedCheck.id).set({ whatsappPhone: "" }, { merge: true }).catch(() => {});
    }
    return sendWaWelcomeMenu(phone, "🚪 *Logged out from WhatsApp Bot.*");
  }

  // Handle active multi-step session flows
  const sess = waSessionState.get(phone);
  if (sess) {
    if (sess.flow === "login") {
      if (sess.step === "choose") {
        if (lower === "1") {
          waSessionState.delete(phone);
          const found = await findUserByPhone(phone);
          if (!found) {
            return sendWaText(phone, "❌ No account found for this WhatsApp number.\nSend *login* (choose 2 for Email) or *register*.");
          }
          if (found.data.isBlocked) return sendWaText(phone, "🚫 Account restricted.");
          await linkWhatsappPhoneToUser(found.id, phone, found.data);
          return sendWaWelcomeMenu(phone, `✅ *Verified & Logged In!* Welcome *${found.data.name || "Student"}*.`);
        }
        if (lower === "2") {
          waSessionState.set(phone, { flow: "login", step: "email" });
          return sendWaText(phone, "📧 Enter your registered *Email address*:");
        }
        return sendWaText(phone, "Reply *1* (WhatsApp Number) or *2* (Email & Password):");
      }
      if (sess.step === "email") {
        waSessionState.set(phone, { flow: "login", step: "password", email: lower });
        return sendWaText(phone, "🔑 Enter your *Password*:");
      }
      if (sess.step === "password") {
        waSessionState.delete(phone);
        const lockout = await checkAccountLockout(sess.email, `wa:${phone}`).catch(() => ({ locked: false }));
        if (lockout?.locked) {
          return sendWaText(phone, "🚫 Too many failed login attempts. Try again later.");
        }
        const found = await findUserByEmail(sess.email);
        const hash = found ? (found.raw.passwordHash || found.raw.password || found.data.passwordHash || found.data.password || "") : "";
        const ok = hash ? await bcrypt.compare(rawText, hash).catch(() => false) : false;
        if (!found || !ok) {
          await recordFailedAttempt(sess.email, `wa:${phone}`).catch(() => {});
          return sendWaText(phone, "❌ Invalid email or password. Send *login* or *forgot*.");
        }
        await clearFailedAttempts(sess.email, `wa:${phone}`).catch(() => {});
        if (found.data.isBlocked) return sendWaText(phone, "🚫 Account restricted.");
        await linkWhatsappPhoneToUser(found.id, phone, found.data);
        return sendWaWelcomeMenu(phone, `✅ *Login Successful!* Welcome *${found.data.name || "Student"}*.`);
      }
    }

    if (sess.flow === "register") {
      if (sess.step === "choose") {
        if (lower !== "1" && lower !== "2") return sendWaText(phone, "Reply *1* (WhatsApp Number) or *2* (Email OTP):");
        waSessionState.set(phone, { flow: "register", mode: lower === "1" ? "wa" : "email", step: "name" });
        return sendWaText(phone, "📝 Step 1: Enter your *Full Name*:");
      }
      if (sess.step === "name") {
        if (rawText.length < 2) return sendWaText(phone, "⚠️ Enter valid Full Name (min 2 chars):");
        if (sess.mode === "wa") {
          const { last10 } = normalizePhone(phone);
          const existingPhone = await findUserByPhone(last10);
          if (existingPhone) {
            waSessionState.delete(phone);
            return sendWaText(phone, "❌ This WhatsApp number is already registered. Send *login* or *forgot*.");
          }
          waSessionState.set(phone, { ...sess, step: "email", name: rawText.slice(0, 80), mobile: last10 });
          return sendWaText(phone, "📧 Enter your valid *Email address*:");
        }
        waSessionState.set(phone, { ...sess, step: "mobile", name: rawText.slice(0, 80) });
        return sendWaText(phone, "📱 Enter your *10-digit Mobile Number*:");
      }
      if (sess.step === "mobile") {
        const { last10 } = normalizePhone(rawText);
        if (last10.length < 10) return sendWaText(phone, "⚠️ Valid 10-digit Mobile Number is mandatory:");
        if (await findUserByPhone(last10)) {
          waSessionState.delete(phone);
          return sendWaText(phone, "❌ Mobile Number already registered. Send *login*.");
        }
        waSessionState.set(phone, { ...sess, step: "email", mobile: last10 });
        return sendWaText(phone, "📧 Enter your valid *Email address*:");
      }
      if (sess.step === "email") {
        const cleanEmail = lower;
        if (!validateStudentEmail(cleanEmail)?.isValid) return sendWaText(phone, "⚠️ Please enter a valid Email address:");
        if (await findUserByEmail(cleanEmail)) {
          waSessionState.delete(phone);
          return sendWaText(phone, "❌ Email already registered. Send *login* or *forgot*.");
        }
        waSessionState.set(phone, { ...sess, step: "college", email: cleanEmail });
        return sendWaText(phone, "🏫 Enter your *College Name*:");
      }
      if (sess.step === "college") {
        if (rawText.length < 2) return sendWaText(phone, "⚠️ College Name is mandatory:");
        waSessionState.set(phone, { ...sess, step: "year", college: rawText.slice(0, 120) });
        return sendWaText(phone, "🎓 Enter your *Study Year* (e.g. 1st Year, 2nd Year):");
      }
      if (sess.step === "year") {
        waSessionState.set(phone, { ...sess, step: "password", year: rawText.slice(0, 30) || "1st Year" });
        return sendWaText(phone, "🔑 Create a *Password* (min 6 characters):");
      }
      if (sess.step === "password") {
        if (rawText.length < 6) return sendWaText(phone, "⚠️ Password must be at least 6 characters:");
        if (sess.mode === "email") {
          const waitSec = checkWaOtpCooldown(phone, 60000);
          if (waitSec > 0) {
            waSessionState.delete(phone);
            return sendWaText(phone, `⏳ Wait ${waitSec}s before requesting another OTP.`);
          }
          const otp = String(crypto.randomInt(100000, 999999));
          const mailRes = await sendSignupOtpEmail(sess.email, otp, sess.name, sess.college).catch(() => null);
          if (!mailRes?.delivered) {
            waSessionState.delete(phone);
            return sendWaText(phone, "⚠️ Email OTP failed. Try *register* with option 1 (WhatsApp Number).");
          }
          waSessionState.set(phone, { ...sess, step: "email_otp", password: rawText, otp, expiresAt: Date.now() + 600000, attempts: 0 });
          return sendWaText(phone, `📧 Enter the 6-digit OTP sent to *${sess.email}*:`);
        }
        waSessionState.delete(phone);
        return finalizeWaRegistration(phone, sess, rawText);
      }
      if (sess.step === "email_otp") {
        if (Date.now() > sess.expiresAt) {
          waSessionState.delete(phone);
          return sendWaText(phone, "⌛ OTP expired. Send *register* again.");
        }
        if (rawText !== sess.otp) {
          const attempts = (sess.attempts || 0) + 1;
          if (attempts >= 5) {
            waSessionState.delete(phone);
            return sendWaText(phone, "🚫 Too many wrong OTP attempts.");
          }
          waSessionState.set(phone, { ...sess, attempts });
          return sendWaText(phone, `❌ Invalid OTP (${5 - attempts} left):`);
        }
        waSessionState.delete(phone);
        return finalizeWaRegistration(phone, sess, sess.password);
      }
    }

    if (sess.flow === "forgot") {
      if (sess.step === "choose") {
        if (lower === "1") {
          const found = await findUserByPhone(phone);
          if (!found) {
            waSessionState.delete(phone);
            return sendWaText(phone, "❌ No account linked to this WhatsApp number. Try *forgot* option 2 (Email).");
          }
          const otp = String(crypto.randomInt(100000, 999999));
          waSessionState.set(phone, { flow: "forgot", step: "otp", userId: found.id, otp, expiresAt: Date.now() + 600000, attempts: 0 });
          return sendWaText(phone, `🔐 Your 6-digit OTP is: *${otp}*\nEnter the OTP below:`);
        }
        if (lower === "2") {
          waSessionState.set(phone, { flow: "forgot", step: "email" });
          return sendWaText(phone, "📧 Enter your registered *Email address*:");
        }
        return sendWaText(phone, "Reply *1* (WhatsApp Number) or *2* (Email OTP):");
      }
      if (sess.step === "email") {
        const found = await findUserByEmail(lower);
        if (!found) {
          waSessionState.delete(phone);
          return sendWaText(phone, "❌ No account found for that email.");
        }
        const waitSec = checkWaOtpCooldown(phone, 60000);
        if (waitSec > 0) {
          waSessionState.delete(phone);
          return sendWaText(phone, `⏳ Wait ${waitSec}s before requesting another OTP.`);
        }
        const otp = String(crypto.randomInt(100000, 999999));
        const sent = await sendForgotPasswordOtpEmail(lower, otp, found.data.name || "Student").catch(() => false);
        if (!sent) {
          waSessionState.delete(phone);
          return sendWaText(phone, "⚠️ Could not send Email OTP right now.");
        }
        waSessionState.set(phone, { flow: "forgot", step: "otp", userId: found.id, otp, expiresAt: Date.now() + 600000, attempts: 0 });
        return sendWaText(phone, `📧 Enter the 6-digit OTP sent to *${lower}*:`);
      }
      if (sess.step === "otp") {
        if (Date.now() > sess.expiresAt || rawText !== sess.otp) {
          const attempts = (sess.attempts || 0) + 1;
          if (Date.now() > sess.expiresAt || attempts >= 5) {
            waSessionState.delete(phone);
            return sendWaText(phone, "⌛ OTP expired/locked. Send *forgot* again.");
          }
          waSessionState.set(phone, { ...sess, attempts });
          return sendWaText(phone, `❌ Invalid OTP (${5 - attempts} left):`);
        }
        waSessionState.set(phone, { ...sess, step: "new_password" });
        return sendWaText(phone, "🔑 Enter your *New Password* (min 6 chars):");
      }
      if (sess.step === "new_password") {
        if (rawText.length < 6) return sendWaText(phone, "⚠️ Password must be at least 6 chars:");
        waSessionState.delete(phone);
        if (!db) return sendWaText(phone, "⚠️ Database unavailable.");
        const hash = await bcrypt.hash(rawText, await bcrypt.genSalt(10));
        const newVersion = Date.now();
        await db.collection("users").doc(sess.userId).set({
          password: hash,
          passwordHash: hash,
          tokenVersion: newVersion,
          sessionRevokedAt: newVersion,
          telegramChatId: "",
          telegramBotLastActiveAt: null,
          updatedAt: new Date().toISOString(),
        }, { merge: true }).catch(() => {});
        try {
          const { setRevokedTokenVersion } = require("../middleware/auth");
          if (typeof setRevokedTokenVersion === "function") setRevokedTokenVersion(sess.userId, newVersion);
        } catch (_) {}
        cacheUserInTurso({ id: sess.userId, passwordHash: hash, tokenVersion: newVersion }).catch(() => {});
        return sendWaWelcomeMenu(phone, "✅ *Password Updated!* Send *login* to sign in.");
      }
    }

    if (sess.flow === "upload") {
      if (lower === "done" || lower === "/done") {
        const count = sess.count || 0;
        waSessionState.delete(phone);
        return sendWaWelcomeMenu(phone, count > 0 ? `🎉 *Upload Complete!* ${count} PDF(s) saved.` : "ℹ️ Upload finished.");
      }
      if (sess.step === "meta") {
        const parts = rawText.split(",").map((s) => s.trim()).filter(Boolean);
        const subject = (parts[0] || "General Academic").slice(0, 100);
        const branch = (parts[1] || "CSE").toUpperCase().slice(0, 60);
        const year = (parts[2] || "All Years").slice(0, 40);
        waSessionState.set(phone, { flow: "upload", step: "files", subject, branch, year, count: 0 });
        return sendWaText(phone, `📎 Send *1 PDF* or *Multiple PDFs* for *${subject} (${branch} • ${year})*.\nSend *done* when finished.`);
      }
      if (sess.step === "files") {
        if (msg?.type !== "document" || !msg?.document?.id) {
          return sendWaText(phone, "📎 Send a PDF document or type *done* to finish.");
        }
        const fileName = String(msg.document.filename || "Study_Note.pdf");
        if (msg.document.mime_type !== "application/pdf" && !fileName.toLowerCase().endsWith(".pdf")) {
          return sendWaText(phone, "⚠️ Only PDF files are supported.");
        }
        if (!linkedCheck || linkedCheck.isBlocked || !db) {
          waSessionState.delete(phone);
          return sendWaText(phone, "⚠️ Upload failed — please *login* again.");
        }
        const buf = await downloadWaMediaBuffer(msg.document.id);
        if (!buf) return sendWaText(phone, "⚠️ Could not download PDF from WhatsApp.");

        const docRef = db.collection("notes").doc();
        const noteId = docRef.id;
        const cdnDir = path.join(process.cwd(), "cache", "cdn");
        await fs.promises.mkdir(cdnDir, { recursive: true }).catch(() => {});
        await fs.promises.writeFile(path.join(cdnDir, `${noteId}.bin`), buf).catch(() => {});

        const caption = String(msg.document.caption || "").trim();
        const noteTitle = (caption || fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim() || "Study Note").slice(0, 180);
        const noteData = {
          id: noteId,
          title: noteTitle,
          subject: sess.subject,
          branch: sess.branch,
          course: "B.Tech",
          year: sess.year,
          semester: sess.year,
          description: caption || `Uploaded via WhatsApp Bot (${sess.subject})`,
          tags: [sess.subject, sess.branch, sess.year].filter(Boolean),
          fileName,
          originalName: fileName,
          mimeType: "application/pdf",
          fileSize: buf.length,
          compressedSize: buf.length,
          savingsPercent: 0,
          status: "ready",
          isCdnCached: true,
          source: "whatsapp_student_bot",
          uploadedBy: linkedCheck.email || "student@freestudymaterial.com",
          uploaderName: linkedCheck.name || "Student Contributor",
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
        const nextCount = (sess.count || 0) + 1;
        waSessionState.set(phone, { ...sess, count: nextCount });
        return sendWaText(phone, `✅ Uploaded #${nextCount}: *${noteTitle}*\nSend more PDFs or type *done*.`);
      }
    }

    if (sess.flow === "chat_choose") {
      if (lower === "1") {
        waSessionState.delete(phone);
        return enterWaChatRoom(phone, linkedCheck, null);
      }
      if (lower === "2") {
        waSessionState.set(phone, { flow: "chat_priv_choose" });
        return sendWaText(phone, "🔒 *Private Room Chat*\n\nReply *1* to Enter Invite Code\nReply *2* to Create New Room");
      }
      return sendWaText(phone, "Reply *1* (Public Chat) or *2* (Private Room):");
    }

    if (sess.flow === "chat_priv_choose") {
      if (lower === "1") {
        waSessionState.set(phone, { flow: "chat_priv_join" });
        return sendWaText(phone, "🔑 Enter the *Private Room Invite Code*:");
      }
      if (lower === "2") {
        waSessionState.set(phone, { flow: "chat_priv_create" });
        return sendWaText(phone, "➕ Enter a *Room Name*:");
      }
      return sendWaText(phone, "Reply *1* (Join Code) or *2* (Create Room):");
    }

    if (sess.flow === "chat_priv_join") {
      const code = rawText.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      waSessionState.delete(phone);
      const rDoc = db ? await db.collection("private_chat_rooms").doc(code).get().catch(() => null) : null;
      if (!rDoc?.exists) return sendWaText(phone, `❌ Room *${code}* not found.`);
      return enterWaChatRoom(phone, linkedCheck, code, rDoc.data()?.name || "Private Room");
    }

    if (sess.flow === "chat_priv_create") {
      if (rawText.length < 2) return sendWaText(phone, "⚠️ Enter Room Name (min 2 chars):");
      waSessionState.delete(phone);
      if (!db || !linkedCheck) return sendWaText(phone, "⚠️ Session expired. Please *login* again.");
      const code = crypto.randomBytes(3).toString("hex").toUpperCase();
      await db.collection("private_chat_rooms").doc(code).set({
        code,
        name: rawText.slice(0, 60),
        createdBy: linkedCheck.id,
        creatorName: linkedCheck.name || "Student",
        createdAt: new Date().toISOString(),
      });
      return enterWaChatRoom(phone, linkedCheck, code, rawText.slice(0, 60), `🎉 *Private Room Created!* Share code *${code}* with friends.`);
    }

    if (sess.flow === "profile") {
      if (sess.step === "choose") {
        if (!["1", "2", "3"].includes(lower)) return sendWaText(phone, "Reply *1* (Name), *2* (College), or *3* (Year):");
        const field = lower === "1" ? "name" : lower === "2" ? "college" : "year";
        waSessionState.set(phone, { flow: "profile", step: "value", field });
        return sendWaText(phone, `Enter new *${field}*:`);
      }
      if (sess.step === "value") {
        waSessionState.delete(phone);
        if (!linkedCheck || !db) return sendWaText(phone, "⚠️ Session expired.");
        const updated = { ...linkedCheck, updatedAt: new Date().toISOString() };
        if (sess.field === "name") {
          updated.userInputName = rawText.slice(0, 80);
          updated.name = rawText.slice(0, 80);
        } else if (sess.field === "college") {
          updated.college = rawText.slice(0, 120);
        } else {
          updated.year = rawText.slice(0, 30);
        }
        await db.collection("users").doc(linkedCheck.id).set(encryptUserObject(updated), { merge: true });
        cacheUserInTurso(updated).catch(() => {});
        return sendWaWelcomeMenu(phone, "✅ *Profile Updated!*");
      }
    }

    if (sess.flow === "help") {
      if (sess.step === "choose") {
        if (lower === "1") {
          waSessionState.set(phone, { flow: "help", step: "question" });
          return sendWaText(phone, "📝 Describe your *question or issue*:");
        }
        if (lower === "2") {
          waSessionState.set(phone, { flow: "help", step: "track" });
          return sendWaText(phone, "🔎 Enter your *Ticket Code*:");
        }
        if (lower === "3") {
          waSessionState.delete(phone);
          return sendWaText(phone, "❓ *Quick FAQs*\n• Search: *search DBMS* (sends PDFs directly)\n• Upload: *upload*\n• Login/Forgot: *login* / *forgot*\n• Install PWA: *install*");
        }
        return sendWaText(phone, "Reply *1* (Create Ticket), *2* (Track Ticket), or *3* (FAQs):");
      }
      if (sess.step === "question") {
        waSessionState.delete(phone);
        const ticket = await createHelpTicket({
          name: linkedCheck?.name || "WhatsApp Student",
          email: linkedCheck?.email || "",
          mobile: normalizePhone(phone).last10,
          userId: linkedCheck?.id || null,
          userRole: linkedCheck?.role || "guest",
          category: "general",
          subject: "WhatsApp Bot Support",
          question: rawText,
        });
        const code = String(ticket?.ticket_code || "").toUpperCase();
        if (code) {
          let gSet = waGuestTickets.get(phone);
          if (!gSet) {
            trimMap(waGuestTickets);
            gSet = new Set();
            waGuestTickets.set(phone, gSet);
          }
          gSet.add(code);
        }
        return sendWaText(phone, `✅ Ticket Created: *${code}*\nSend *help* → *2* to track Admin reply.`);
      }
      if (sess.step === "track") {
        waSessionState.delete(phone);
        const code = rawText.toUpperCase();
        const ticket = await getTicketByCode(code);
        if (!ticket) return sendWaText(phone, `❌ Ticket *${code}* not found.`);
        const owns =
          isBotAdminUser(linkedCheck) ||
          (linkedCheck?.id && ticket.user_id === linkedCheck.id) ||
          (linkedCheck?.email && ticket.user_email === linkedCheck.email) ||
          waGuestTickets.get(phone)?.has(code);
        if (!owns) return sendWaText(phone, "🔐 You can only view your own tickets.");
        const rep = ticket.admin_reply ? `\n\n💬 *Admin Reply:* ${ticket.admin_reply}` : "\n\n⏳ Waiting for Admin reply...";
        return sendWaText(phone, `🎫 *${code}* (${String(ticket.status || "active").toUpperCase()})\n❓ ${ticket.question}${rep}`);
      }
    }
  }

  // Trigger commands
  if (lower === "login" || lower === "/login") {
    waSessionState.set(phone, { flow: "login", step: "choose" });
    return sendWaText(phone, "🔐 *Login — Choose Option:*\n\n1️⃣ Login via WhatsApp Number\n2️⃣ Login via Email & Password");
  }
  if (lower === "register" || lower === "/register") {
    waSessionState.set(phone, { flow: "register", step: "choose" });
    return sendWaText(phone, "📝 *New Registration — Choose Option:*\n\n1️⃣ Register via WhatsApp Number\n2️⃣ Register via Email OTP");
  }
  if (lower === "forgot" || lower === "/forgot") {
    waSessionState.set(phone, { flow: "forgot", step: "choose" });
    return sendWaText(phone, "🔑 *Forgot Password — Choose Option:*\n\n1️⃣ Reset via WhatsApp Number\n2️⃣ Reset via Email OTP");
  }
  if (lower === "upload" || lower === "/upload") {
    if (!linkedCheck || linkedCheck.isBlocked) return sendWaText(phone, "🔐 Please *login* first to upload notes.");
    waSessionState.set(phone, { flow: "upload", step: "meta", count: 0 });
    return sendWaText(phone, "📤 *Upload Notes (Single or Multiple)*\nEnter *Subject, Branch, Year* (e.g. *DBMS, CSE, 2nd Year*):");
  }
  if (lower === "profile" || lower === "/profile") {
    if (!linkedCheck) return sendWaText(phone, "🔐 Please *login* first.");
    waSessionState.set(phone, { flow: "profile", step: "choose" });
    return sendWaText(phone, `👤 *Profile:* ${linkedCheck.name}\n🏫 ${linkedCheck.college || "N/A"} • 🎓 ${linkedCheck.year || "N/A"}\n\nReply *1* Edit Name, *2* Edit College, *3* Edit Year:`);
  }
  if (lower === "chat" || lower === "/chat") {
    if (!linkedCheck || linkedCheck.isBlocked) return sendWaText(phone, "🔐 Please *login* first for Study Chat.");
    waSessionState.set(phone, { flow: "chat_choose" });
    return sendWaText(phone, "💬 *Study Chat — Choose:*\n\n1️⃣ Public Study Chat\n2️⃣ Private Room Chat (Invite Code)");
  }
  if (lower === "help" || lower === "/help" || lower === "support") {
    waSessionState.set(phone, { flow: "help", step: "choose" });
    return sendWaText(phone, "🆘 *Help & Support*\n\n1️⃣ Create Support Ticket\n2️⃣ Track Ticket\n3️⃣ Quick FAQs");
  }
  if (lower === "ask" || lower === "/ask") {
    trimMap(waAiMode, 2000);
    waAiMode.add(phone);
    return sendWaText(phone, "🤖 *AI Doubt Mode Active!* Ask anything (send *exitai* to stop).");
  }
  if (lower.startsWith("search ") || lower.startsWith("/search ")) {
    waChatMode.delete(phone);
    waAiMode.delete(phone);
    return handleWaSearch(phone, rawText.replace(/^\/?search\s+/i, "").trim());
  }
  if (lower.startsWith("ask ") || lower.startsWith("/ask ") || waAiMode.has(phone)) {
    return handleWaAiAsk(phone, rawText.replace(/^\/?ask\s+/i, "").trim());
  }

  // Active Study Chat
  const activeChat = waChatMode.get(phone);
  if (activeChat) {
    if (!linkedCheck || linkedCheck.isBlocked) {
      waChatMode.delete(phone);
      return sendWaText(phone, "🚫 Study Chat access revoked.");
    }
    if (!db) return sendWaText(phone, "⚠️ Database unavailable.");
    const colRef = activeChat.roomCode
      ? db.collection("private_chat_rooms").doc(activeChat.roomCode).collection("messages")
      : db.collection("chat_messages");

    if (lower === "del") {
      const snap = await colRef.where("userId", "==", linkedCheck.id).orderBy("createdAt", "desc").limit(1).get().catch(() => null);
      if (snap && !snap.empty) {
        await snap.docs[0].ref.delete().catch(() => {});
        return sendWaText(phone, "🗑️ Deleted your last message.");
      }
      return sendWaText(phone, "ℹ️ No recent message found to delete.");
    }

    await colRef.add({
      userId: linkedCheck.id,
      userName: linkedCheck.name || "Student",
      userYear: linkedCheck.year || "",
      text: rawText.slice(0, 1000),
      source: "whatsapp_student_bot",
      createdAt: new Date().toISOString(),
    });
    return sendWaText(phone, "✅ Sent!");
  }

  if (rawText.includes("?")) return handleWaAiAsk(phone, rawText);
  return handleWaSearch(phone, rawText);
}

async function finalizeWaRegistration(phone, sess, passwordPlain) {
  if (!db) return sendWaText(phone, "⚠️ Database unavailable.");
  const hash = await bcrypt.hash(passwordPlain, await bcrypt.genSalt(10));
  const userId = db.collection("users").doc().id;
  const newUser = {
    id: userId,
    name: sess.name,
    userInputName: sess.name,
    mobile: sess.mobile,
    email: sess.email,
    college: sess.college,
    year: sess.year,
    role: "student",
    isBlocked: false,
    permissions: ["upload_notes", "download_notes"],
    whatsappPhone: phone,
    activities: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await db.collection("users").doc(userId).set({
    ...encryptUserObject(newUser),
    password: hash,
    passwordHash: hash,
  });
  await linkWhatsappPhoneToUser(userId, phone, { ...newUser, passwordHash: hash });
  return sendWaWelcomeMenu(phone, `🎉 *Registration Complete!* Welcome *${sess.name}*.`);
}

router.get("/status", async (_req, res) => {
  await loadWaEnabledSetting().catch(() => {});
  const { token, phoneNumberId } = getWaConfig();
  res.json({
    success: true,
    configured: Boolean(token && phoneNumberId),
    enabled: waBotEnabled,
  });
});

router.post("/toggle", authenticateToken, async (req, res) => {
  if (!isBotAdminUser(req.user)) {
    return res.status(403).json({ success: false, message: "Admin access required." });
  }
  const desired = typeof req.body?.enabled === "boolean" ? req.body.enabled : !waBotEnabled;
  const nextState = await setWaEnabled(desired, req.user?.email || req.user?.id || "admin");
  return res.json({ success: true, enabled: nextState });
});

router.get("/webhook", (req, res) => {
  const { verifyToken } = getWaConfig();
  const mode = String(req.query["hub.mode"] || "");
  const token = String(req.query["hub.verify_token"] || "");
  const challenge = String(req.query["hub.challenge"] || "");
  const tokenBuf = Buffer.from(token, "utf8");
  const verifyBuf = Buffer.from(verifyToken, "utf8");
  if (
    mode === "subscribe" &&
    verifyToken &&
    tokenBuf.length === verifyBuf.length &&
    crypto.timingSafeEqual(tokenBuf, verifyBuf)
  ) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

router.post("/webhook", (req, res) => {
  const { appSecret } = getWaConfig();
  if (!appSecret) {
    return res.sendStatus(503);
  }
  const sig = String(req.headers["x-hub-signature-256"] || "");
  const raw = req.rawBody;
  if (!sig.startsWith("sha256=") || !raw) {
    return res.sendStatus(401);
  }
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(raw).digest("hex");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return res.sendStatus(401);
  }

  res.sendStatus(200);

  const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const ch of changes) {
      const messages = Array.isArray(ch?.value?.messages) ? ch.value.messages : [];
      for (const m of messages) {
        processWhatsAppMessage(m).catch((err) => {
          console.warn("[WHATSAPP-BOT] Message error:", err?.message || err);
        });
      }
    }
  }
});

module.exports = router;
