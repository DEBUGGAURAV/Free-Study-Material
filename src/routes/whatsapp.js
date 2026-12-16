/**
 * 📱 Meta WhatsApp Business Cloud API Webhook & Student Assistant
 *
 * - GET  /api/whatsapp/webhook : Meta Hub challenge verification (timingSafeEqual)
 * - POST /api/whatsapp/webhook : X-Hub-Signature-256 verified incoming webhook
 *   Supports:
 *     1. Notes Search ("search DBMS", "OS Unit 3") -> top 5 cached notes + /note/<id> links
 *     2. AI Doubt Solver (Text + Question Image via Nemotron 3.5 / Vision)
 *     3. Account / Registration / Forgot Password / Details Change deep-link guidance
 *     4. Verified PDF Upload portal routing (prevents unauthenticated spam uploads)
 * - GET  /api/whatsapp/status  : Safe configuration status (no secrets exposed)
 */
const express = require("express");
const crypto = require("crypto");
const { getSiteUrl } = require("../config/siteConfig");
const { getAllCachedNotes } = require("../services/tursoNotesCacheService");
const {
  queryNvidiaText,
  queryNvidiaVision,
  queryGitHubModels,
  queryOpenRouter,
  isProviderConfigured,
} = require("../services/unifiedAiProviders");

const router = express.Router();

const GRAPH_API_VERSION = "v21.0";
const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MB max for WhatsApp image doubts
const PHONE_RATE_LIMIT_MAX = 20;
const PHONE_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const phoneRateMap = new Map();

function normalizePhone(raw = "") {
  return String(raw || "").replace(/[^\d+]/g, "").slice(0, 20);
}

function isPhoneRateLimited(phone) {
  const now = Date.now();
  if (phoneRateMap.size > 2000) {
    for (const [k, v] of phoneRateMap.entries()) {
      if (now - v.start > PHONE_RATE_LIMIT_WINDOW_MS) phoneRateMap.delete(k);
    }
  }
  const entry = phoneRateMap.get(phone);
  if (!entry || now - entry.start > PHONE_RATE_LIMIT_WINDOW_MS) {
    phoneRateMap.set(phone, { count: 1, start: now });
    return false;
  }
  entry.count += 1;
  return entry.count > PHONE_RATE_LIMIT_MAX;
}

function safeTimingEqual(a = "", b = "") {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyMetaSignature(req) {
  const appSecret = (process.env.WHATSAPP_APP_SECRET || "").trim();
  if (!appSecret) {
    // Fail-closed in production when WHATSAPP_APP_SECRET is not configured
    return process.env.NODE_ENV !== "production";
  }
  const sigHeader = String(req.headers["x-hub-signature-256"] || "");
  if (!sigHeader.startsWith("sha256=") || !req.rawBody) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(req.rawBody).digest("hex");
  return safeTimingEqual(sigHeader, expected);
}

async function sendWhatsAppText(to, bodyText) {
  const token = (process.env.WHATSAPP_TOKEN || "").trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  if (!token || !phoneNumberId || !to) return false;

  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: normalizePhone(to),
      type: "text",
      text: {
        preview_url: true,
        body: String(bodyText || "").slice(0, 3800),
      },
    }),
  });
  return res.ok;
}

async function sendWhatsAppMenu(to, siteUrl) {
  const token = (process.env.WHATSAPP_TOKEN || "").trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  if (!token || !phoneNumberId || !to) return false;

  const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: normalizePhone(to),
      type: "interactive",
      interactive: {
        type: "button",
        body: {
          text:
            `🎓 *Free Study Material Assistant*\n\n` +
            `Send a command anytime:\n` +
            `• *search <topic>* (e.g. _search DBMS_)\n` +
            `• *ask <question>* or send a *Question Photo*\n` +
            `• *register* / *forgot* / *profile*\n\n` +
            `🌐 Portal: ${siteUrl}`,
        },
        action: {
          buttons: [
            { type: "reply", reply: { id: "btn_search", title: "🔍 Search Notes" } },
            { type: "reply", reply: { id: "btn_ai", title: "🤖 Ask AI Doubt" } },
            { type: "reply", reply: { id: "btn_account", title: "🔑 Account / OTP" } },
          ],
        },
      },
    }),
  });
  return res.ok;
}

async function fetchWhatsAppMediaBase64(mediaId) {
  const token = (process.env.WHATSAPP_TOKEN || "").trim();
  if (!token || !mediaId || !/^[a-zA-Z0-9_-]{4,128}$/.test(String(mediaId))) return null;

  const metaRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!metaRes.ok) return null;
  const meta = await metaRes.json().catch(() => null);
  const mediaUrl = meta?.url;
  if (!mediaUrl || !/^https:\/\/[a-z0-9.-]+\.(facebook|fbcdn|whatsapp)\.(com|net)\//i.test(mediaUrl)) {
    return null;
  }

  const fileRes = await fetch(mediaUrl, { headers: { Authorization: `Bearer ${token}` } });
  if (!fileRes.ok) return null;
  const arrBuf = await fileRes.arrayBuffer();
  if (!arrBuf || arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_MEDIA_BYTES) return null;
  return {
    base64: Buffer.from(arrBuf).toString("base64"),
    mimeType: String(meta?.mime_type || "image/jpeg"),
  };
}

async function searchNotesForWhatsApp(queryText, siteUrl) {
  const q = String(queryText || "").trim().toLowerCase();
  if (!q) return null;
  const notes = await getAllCachedNotes().catch(() => []);
  const matches = (Array.isArray(notes) ? notes : [])
    .filter((n) => {
      if (!n || n.isVisible === false) return false;
      const hay = [
        n.title,
        n.subject,
        n.branch,
        n.course,
        n.year,
        Array.isArray(n.tags) ? n.tags.join(" ") : "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 5);

  if (!matches.length) {
    return `❌ *"${queryText}"* ke liye koi matching note nahi mila.\n\nTry simpler keywords (e.g. _search DBMS_ or _search OS_) or browse all notes:\n${siteUrl}`;
  }

  const lines = matches.map(
    (n, idx) =>
      `${idx + 1}. *${n.title || "Study Note"}* (${n.subject || "General"})\n   👉 ${siteUrl}/note/${encodeURIComponent(n.id)}`
  );
  return `📚 *Top Notes for "${queryText}":*\n\n${lines.join("\n\n")}`;
}

async function answerTextDoubt(question) {
  const runners = [
    isProviderConfigured("nvidia") ? queryNvidiaText : null,
    isProviderConfigured("github") ? queryGitHubModels : null,
    isProviderConfigured("openrouter") ? queryOpenRouter : null,
  ].filter(Boolean);

  for (const fn of runners) {
    try {
      const res = await fn(question, "WhatsApp Student Quick Doubt (Keep answer concise, exam-ready, and bulleted.)", {
        maxTokens: 700,
      });
      if (res?.answer) return res.answer;
    } catch (_) {}
  }
  return null;
}

// 1. Safe Status Check
router.get("/status", (_req, res) => {
  res.json({
    success: true,
    configured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
    hasVerifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
    hasAppSecret: Boolean(process.env.WHATSAPP_APP_SECRET),
  });
});

// 2. Meta Webhook Verification Challenge
router.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = String(req.query["hub.verify_token"] || "");
  const challenge = String(req.query["hub.challenge"] || "");
  const expectedToken = (process.env.WHATSAPP_VERIFY_TOKEN || "").trim();

  if (mode === "subscribe" && expectedToken && safeTimingEqual(token, expectedToken)) {
    return res.status(200).type("text/plain").send(challenge);
  }
  return res.status(403).json({ success: false, message: "Webhook verification failed." });
});

// 3. Meta Cloud API Incoming Webhook Handler
router.post("/webhook", async (req, res) => {
  if (!verifyMetaSignature(req)) {
    return res.status(403).json({ success: false, message: "Invalid webhook signature." });
  }

  // Acknowledge immediately to prevent Meta webhook retries
  res.status(200).json({ received: true });

  try {
    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    const siteUrl = getSiteUrl();

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const messages = Array.isArray(change?.value?.messages) ? change.value.messages : [];
        for (const msg of messages) {
          const from = normalizePhone(msg?.from);
          if (!from || isPhoneRateLimited(from)) continue;

          const buttonId = msg?.interactive?.button_reply?.id || "";
          const rawText = String(msg?.text?.body || "").trim();
          const lower = rawText.toLowerCase();

          if (buttonId === "btn_search") {
            await sendWhatsAppText(from, `🔍 Type *search <subject>* (example: _search DBMS_ or _search Operating Systems_).`);
            continue;
          }
          if (buttonId === "btn_ai") {
            await sendWhatsAppText(from, `🤖 Type *ask <your question>* or send a *photo* of your question/diagram!`);
            continue;
          }
          if (buttonId === "btn_account" || /^(register|forgot|reset|otp|profile|details)\b/i.test(lower)) {
            await sendWhatsAppText(
              from,
              `🔐 *Account, Registration & Password Reset*\n\n` +
                `For your security (zero plain-text password leaks in chat history), manage Registration, OTP Reset & Profile Details safely on HTTPS:\n` +
                `👉 ${siteUrl}/app\n\n` +
                `Upload Notes (verified login required): ${siteUrl}/app`
            );
            continue;
          }

          if (msg?.type === "document") {
            await sendWhatsAppText(
              from,
              `📤 *Upload Notes Safely*\n\nTo prevent spam, please upload PDFs from your signed-in account so your Subject, Branch & Contributor XP are credited:\n👉 ${siteUrl}/app`
            );
            continue;
          }

          if (msg?.type === "image" && msg?.image?.id) {
            if (!isProviderConfigured("nvidia")) {
              await sendWhatsAppText(from, `⚠️ Vision AI is currently unavailable. Ask a text question with *ask <question>* or open ${siteUrl}/app.`);
              continue;
            }
            const media = await fetchWhatsAppMediaBase64(msg.image.id);
            if (!media) {
              await sendWhatsAppText(from, `⚠️ Could not read image (max 5 MB). Please send a clearer photo.`);
              continue;
            }
            const caption = String(msg?.image?.caption || "Solve and explain this exam question step by step.").slice(0, 600);
            const visionRes = await queryNvidiaVision(caption, "WhatsApp Student Photo Doubt", media.base64, media.mimeType, {
              maxTokens: 900,
              timeoutMs: 18000,
            }).catch(() => null);
            await sendWhatsAppText(
              from,
              visionRes?.answer
                ? `🤖 *AI Solution:*\n\n${visionRes.answer}\n\n🌐 Full Study Pod: ${siteUrl}/app`
                : `⚠️ Could not solve image right now. Try typing *ask <question>* or use Circle Search on ${siteUrl}/app.`
            );
            continue;
          }

          if (!rawText || /^(hi|hello|hey|menu|start|\/start)$/i.test(lower)) {
            const sentMenu = await sendWhatsAppMenu(from, siteUrl);
            if (!sentMenu) {
              await sendWhatsAppText(
                from,
                `🎓 *Free Study Material*\n\n• *search <topic>*\n• *ask <question>*\n• *register* / *forgot*\n\n👉 ${siteUrl}/app`
              );
            }
            continue;
          }

          if (lower.startsWith("search ")) {
            const reply = await searchNotesForWhatsApp(rawText.slice(7), siteUrl);
            await sendWhatsAppText(from, reply);
            continue;
          }

          if (lower.startsWith("ask ") || rawText.includes("?")) {
            const q = lower.startsWith("ask ") ? rawText.slice(4).trim() : rawText;
            const ans = await answerTextDoubt(q);
            await sendWhatsAppText(
              from,
              ans
                ? `🤖 *AI Study Answer:*\n\n${ans}\n\n📚 More notes: ${siteUrl}/app`
                : `⚠️ AI engine is busy right now. Searching notes instead...\n\n` + (await searchNotesForWhatsApp(q, siteUrl))
            );
            continue;
          }

          // Default fallback: treat short text as a note search query
          const searchReply = await searchNotesForWhatsApp(rawText, siteUrl);
          await sendWhatsAppText(from, searchReply);
        }
      }
    }
  } catch (err) {
    console.warn("[WHATSAPP-WEBHOOK] Processing error:", err?.message || err);
  }
});

module.exports = router;
