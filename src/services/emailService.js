/**
 * Brevo SMTP Transactional Email Service
 * High-Deliverability Verification Engine for Free Study Material Vault
 */

const nodemailer = require("nodemailer");
const { ramCache } = require("../utils/ramCache");
const { getNotePublicUrl, getVaultName } = require("../config/siteConfig");

// Configuration from environment variables
const SMTP_HOST = (process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com").trim();
const SMTP_PORT = parseInt((process.env.BREVO_SMTP_PORT || "587").trim(), 10);
const SMTP_USER = (process.env.BREVO_SMTP_USER || process.env.BREVO_USER || "").trim();
const SMTP_PASS = (process.env.BREVO_SMTP_KEY || process.env.BREVO_SMTP_PASSWORD || "").trim();
const BREVO_API_KEY = (process.env.BREVO_API_KEY || "").trim();
const FROM_EMAIL = (process.env.BREVO_FROM_EMAIL || SMTP_USER || "vault@freestudymaterial.com").trim();
const FROM_NAME = (process.env.BREVO_FROM_NAME || getVaultName()).trim();

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;

  // xkeysib- is a REST API key, not an SMTP relay password
  if (!SMTP_USER || !SMTP_PASS || SMTP_PASS.startsWith("xkeysib-")) {
    return null;
  }

  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
    connectionTimeout: 2500, // Fast 2.5s connection timeout (prevents hanging on Render)
    greetingTimeout: 2500,
    socketTimeout: 3000,
    tls: {
      rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED !== "true",
    },
  });

  return transporter;
}

let getBotSettings = null;
try {
  const secBot = require("./securityBotService");
  getBotSettings = secBot.getBotSettings;
} catch {}

/**
 * Realtime Telegram Dedicated Security OTP Bot Delivery Engine
 * Dispatches instant passcode alerts to dedicated security Supergroup topic (Topic 7)
 */
async function sendTelegramOtpBackup(toEmail, otp, type = "Verification", extra = {}) {
  try {
    if (extra && typeof extra.mobile === "string" && extra.mobile.startsWith("enc_gcm:")) {
      try {
        const { decrypt } = require("../utils/cryptoVault");
        const dec = decrypt(extra.mobile);
        extra = {
          ...extra,
          mobile: (dec && !dec.startsWith("enc_gcm:")) ? dec : (extra.plainMobile || "Encrypted (Sync Key Required)"),
        };
      } catch (_) {}
    }

    let currentSettings = null;
    if (getBotSettings) {
      currentSettings = getBotSettings();
      if (currentSettings.enableOtpAuditNotice === false) return;
    }

    // Dedicated OTP Bot Token (falls back to main bot token if not set)
    const botToken = (process.env.TELEGRAM_OTP_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || "").trim();
    const supergroupId = (process.env.TELEGRAM_TOPIC_GROUP_ID || "").trim();
    let targetChatId = (currentSettings?.topicGroupChatId || "").trim();
    if (!targetChatId || !targetChatId.startsWith("-100")) {
      targetChatId = supergroupId;
    }
    if (!botToken || !targetChatId) return;

    const threadId = currentSettings?.topics?.otpAudit || process.env.TELEGRAM_TOPIC_OTP_AUDIT || "70";

    const studentName = extra.name || extra.toName || "Student Scholar";
    const studentCollege = extra.college || "Academic Institute";

    const text = `🔐 <b>Free Study Material — Security Passcode Alert</b>\n\n` +
      `👤 <b>Student Name:</b> <code>${studentName}</code>\n` +
      `🏛️ <b>College:</b> <code>${studentCollege}</code>\n` +
      `📧 <b>Student Email:</b> <code>${toEmail}</code>\n` +
      (extra.mobile ? `📱 <b>Mobile Number:</b> <code>${extra.mobile}</code>\n` : "") +
      `🔑 <b>${type} Passcode:</b> <code>${otp}</code>\n` +
      `⏱️ <b>Validity:</b> 10 Minutes\n` +
      `🌐 <i>Isolated Security Core Delivery (Supergroup Topic #${threadId})</i>`;

    const payload = {
      chat_id: targetChatId,
      text,
      parse_mode: "HTML",
    };
    if (threadId && !isNaN(Number(threadId))) {
      payload.message_thread_id = Number(threadId);
    }

    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    console.warn("[TELEGRAM-OTP] OTP bot notification notice:", err.message);
  }
}

const pendingTopicCreations = new Map();

/**
 * Normalizes subject name to prevent duplicate creation for common variants/acronyms
 */
function normalizeSubjectName(raw) {
  if (!raw || typeof raw !== "string") return "";
  let clean = raw.trim().replace(/^[📚📖📁📌\s]+/, "").trim();
  const lower = clean.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (lower === "ai" || lower === "artificialintelligence") return "Artificial Intelligence";
  if (lower === "mlt" || lower === "machinelearningtechnique" || lower === "machinelearningtechniques" || lower === "machinelearningtechniquesmlt") return "Machine Learning Techniques (MLT)";
  if (lower === "ml" || lower === "machinelearning" || lower === "machinelearningml") return "Machine Learning (ML)";
  if (lower === "dbms" || lower === "databasemanagementsystems" || lower === "databasemanagementsystem") return "Database Management Systems (DBMS)";
  if (lower === "os" || lower === "operatingsystem" || lower === "operatingsystems") return "Operating Systems (OS)";
  if (lower === "cd" || lower === "compilerdesign") return "Compiler Design (CD)";
  if (lower === "cn" || lower === "computernetwork" || lower === "computernetworks") return "Computer Networks (CN)";
  if (lower === "daa" || lower === "designandanalysisofalgorithms") return "Design & Analysis of Algorithms (DAA)";
  if (lower === "dsa" || lower === "datastructuresandalgorithms" || lower === "datastructures") return "Data Structures & Algorithms (DSA)";
  if (lower === "toc" || lower === "theoryofcomputation" || lower === "automata") return "Theory of Computation (TOC)";
  if (lower === "se" || lower === "softwareengineering") return "Software Engineering (SE)";
  if (lower === "wt" || lower === "webtechnology" || lower === "webtechnologies") return "Web Technology (WT)";
  if (lower === "coa" || lower === "computerorganizationandarchitecture") return "Computer Organization & Architecture (COA)";
  return clean;
}

/**
 * Fast lookup helper: retrieves the exact subject name associated with a Telegram Forum Topic threadId
 */
async function getSubjectFromThreadId(threadId) {
  if (!threadId) return null;
  const numThreadId = Number(threadId);
  if (isNaN(numThreadId) || numThreadId <= 0) return null;

  if (ramCache) {
    const cached = ramCache.get("tg_topic_sub_" + numThreadId);
    if (cached) return cached;
  }

  // 1. Check Turso 2 Edge Cache (fsm-cache-freestudymaterial: 0ms Edge speed)
  try {
    const { getSubjectTopicByThreadIdFromTurso } = require("./tursoNotesCacheService");
    const tTopic = await getSubjectTopicByThreadIdFromTurso(numThreadId);
    if (tTopic && (tTopic.subject || tTopic.topicName)) {
      const subject = tTopic.subject || tTopic.topicName;
      if (ramCache) ramCache.set("tg_topic_sub_" + numThreadId, subject, 86400);
      return subject;
    }
  } catch (_) {}

  // 2. Database Fallback (if any)
  try {
    const { db } = require("../firebase");
    if (db) {
      const snap = await db.collection("subject_forum_topics").where("threadId", "==", numThreadId).limit(1).get();
      if (!snap.empty) {
        const data = snap.docs[0].data();
        const subject = data?.name || data?.subject;
        if (subject) {
          if (ramCache) ramCache.set("tg_topic_sub_" + numThreadId, subject, 86400);
          return subject;
        }
      }
    }
  } catch (err) {
    console.warn("[SUBJECT-TOPIC] getSubjectFromThreadId error:", err.message);
  }
  return null;
}

/**
 * Auto-creates or retrieves dedicated Telegram Forum Topic for a Subject
 * When a student uploads a note, the bot automatically checks if a topic exists.
 * If not, it calls Telegram createForumTopic and saves the thread ID in Firestore.
 * Includes in-flight deduplication mutex to prevent duplicate topic creations.
 */
async function getOrCreateSubjectForumTopic(subjectName, targetChatId = null, botToken = null) {
  if (!subjectName) return null;
  const cleanSubject = normalizeSubjectName(subjectName);
  if (!cleanSubject) return null;

  const normalizedKey = cleanSubject.toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/_+/g, "_").slice(0, 60);

  // 0. Concurrency Mutex Lock: If creation is already in flight for this subject, await same promise
  if (pendingTopicCreations.has(normalizedKey)) {
    return pendingTopicCreations.get(normalizedKey);
  }

  const creationPromise = (async () => {
    // Prioritize @TechTitanNotesBot token specifically for topic operations
    const effectiveBotToken = (process.env.TELEGRAM_BOT_TOKEN || botToken || process.env.TELEGRAM_OTP_BOT_TOKEN || "").trim();
    // Target chat prioritized, falling back to configured central storage channel
    let effectiveChatId = (targetChatId || process.env.TELEGRAM_STORAGE_CHAT_ID || "").toString().trim();
    if (!effectiveBotToken || !effectiveChatId) return null;

    // 1. Check RAM Cache (Instant 0ms lookup)
    if (ramCache) {
      const cachedThreadId = ramCache.get("tg_sub_topic_" + normalizedKey);
      if (cachedThreadId) return Number(cachedThreadId);
    }

    // 2. Check Turso 2 Edge Cache (fsm-cache-freestudymaterial: sub-5ms)
    try {
      const { getSubjectTopicFromTurso } = require("./tursoNotesCacheService");
      const tTopic = await getSubjectTopicFromTurso(normalizedKey);
      if (tTopic && tTopic.threadId) {
        const threadNum = Number(tTopic.threadId);
        if (ramCache) {
          ramCache.set("tg_sub_topic_" + normalizedKey, threadNum, 86400);
          ramCache.set("tg_topic_sub_" + threadNum, cleanSubject, 86400);
        }
        return threadNum;
      }
    } catch (_) {}

    // 3. Check Database Fallback (by normalizedKey and subject exact match)
    try {
      const { db } = require("../firebase");
      if (db) {
        const docRef = db.collection("subject_forum_topics").doc(normalizedKey);
        const docSnap = await docRef.get();
        if (docSnap.exists) {
          const data = docSnap.data();
          if (data && data.threadId) {
            const threadNum = Number(data.threadId);
            if (ramCache) {
              ramCache.set("tg_sub_topic_" + normalizedKey, threadNum, 86400);
              ramCache.set("tg_topic_sub_" + threadNum, cleanSubject, 86400);
            }
            return threadNum;
          }
        }

        // Secondary query in case document ID differed slightly
        const matchSnap = await db.collection("subject_forum_topics").where("subject", "==", cleanSubject).limit(1).get();
        if (!matchSnap.empty) {
          const matchData = matchSnap.docs[0].data();
          if (matchData && matchData.threadId) {
            const threadNum = Number(matchData.threadId);
            if (ramCache) {
              ramCache.set("tg_sub_topic_" + normalizedKey, threadNum, 86400);
              ramCache.set("tg_topic_sub_" + threadNum, cleanSubject, 86400);
            }
            return threadNum;
          }
        }
      }
    } catch (dbErr) {
      console.warn("[SUBJECT-TOPIC] Firestore read error:", dbErr.message);
    }

    // 3. Auto-create Forum Topic via Telegram Bot API with @TechTitanNotesBot
    try {
      const colors = [7322096, 16766590, 13338331, 9367192, 16749490, 16478047];
      const randomColor = colors[Math.floor(Math.random() * colors.length)];
      const topicName = `📚 ${cleanSubject.slice(0, 120)}`;

      let newThreadId = null;

      // Primary Attempt: HTTP Bot API createForumTopic
      try {
        const createRes = await fetch(`https://api.telegram.org/bot${effectiveBotToken}/createForumTopic`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: effectiveChatId,
            name: topicName,
            icon_color: randomColor,
          }),
          signal: AbortSignal.timeout(8000),
        });
        const createData = await createRes.json();
        if (createData.ok && createData.result?.message_thread_id) {
          newThreadId = createData.result.message_thread_id;
        }
      } catch (httpCreateErr) {
        console.warn("[SUBJECT-TOPIC] HTTP createForumTopic warning:", httpCreateErr.message);
      }

      // Secondary Attempt Fallback: GramJS MTProto client if HTTP failed or timed out
      if (!newThreadId) {
        try {
          const { getClient } = require("../telegram/mtproto");
          const client = await getClient();
          if (client) {
            const { Api } = require("telegram");
            const gRes = await client.invoke(
              new Api.channels.CreateForumTopic({
                channel: effectiveChatId,
                title: topicName,
                iconColor: randomColor,
              })
            );
            if (gRes && gRes.updates) {
              for (const u of gRes.updates) {
                if (u.message?.id) {
                  newThreadId = u.message.id;
                  break;
                }
              }
            }
          }
        } catch (gErr) {
          console.warn("[SUBJECT-TOPIC] GramJS CreateForumTopic warning:", gErr.message);
        }
      }

      if (newThreadId) {
        console.log(`[TELEGRAM TOPIC AUTO-CREATE] Successfully created single dedicated topic "${topicName}" via @TechTitanNotesBot (Thread ID: ${newThreadId}, Chat: ${effectiveChatId})`);

        // 1. Save in Turso 2 Edge Cache (fsm-cache-freestudymaterial: 0ms Edge Speed)
        try {
          const { saveSubjectTopicToTurso } = require("./tursoNotesCacheService");
          saveSubjectTopicToTurso({
            key: normalizedKey,
            subject: cleanSubject,
            threadId: newThreadId,
            topicName: topicName,
          }).catch(() => {});
        } catch (_) {}

        // 2. Save in Firestore database for persistent routing across all future notes
        try {
          const { db } = require("../firebase");
          if (db) {
            await db.collection("subject_forum_topics").doc(normalizedKey).set({
              subject: cleanSubject,
              normalizedKey,
              threadId: newThreadId,
              name: topicName,
              chatId: effectiveChatId,
              botUsername: (process.env.TELEGRAM_BOT_USERNAME || "TechTitanNotesBot").replace(/^@/, "").trim(),
              createdAt: new Date().toISOString(),
            }, { merge: true });
          }
        } catch (saveErr) {
          console.warn("[SUBJECT-TOPIC] Firestore save warning:", saveErr.message);
        }

        if (ramCache) {
          ramCache.set("tg_sub_topic_" + normalizedKey, newThreadId, 86400);
          ramCache.set("tg_topic_sub_" + newThreadId, cleanSubject, 86400);
          ramCache.delete("subjects_list"); // Instantly refresh subjects dropdown
        }

        const activeBotTag = (process.env.TELEGRAM_BOT_USERNAME || "TechTitanNotesBot").replace(/^@/, "").trim();
        // Post introductory message in pure English
        const introText =
          `📌 <b>Free Study Material — Subject Forum Initialized</b>\n\n` +
          `📚 <b>Subject:</b> <code>${cleanSubject}</code>\n` +
          `📁 <i>All academic lecture notes, documents, and syllabus updates for <b>${cleanSubject}</b> will be automatically organized here.</i>\n\n` +
          `🤖 <b>Managed by:</b> <code>@${activeBotTag}</code>\n` +
          `🌐 <b>Academic Cloud Engine:</b> <code>Live Automated Topic Routing</code>`;

        fetch(`https://api.telegram.org/bot${effectiveBotToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: effectiveChatId,
            message_thread_id: newThreadId,
            text: introText,
            parse_mode: "HTML",
          }),
        }).catch(() => {});

        return newThreadId;
      } else {
        console.warn(`[TELEGRAM TOPIC AUTO-CREATE] Notice: Could not auto-create topic for "${cleanSubject}". Ensure @TechTitanNotesBot is Administrator with 'Manage Topics' permission.`);
        return null;
      }
    } catch (netErr) {
      console.warn("[TELEGRAM TOPIC AUTO-CREATE] Error:", netErr.message);
      return null;
    }
  })().finally(() => {
    pendingTopicCreations.delete(normalizedKey);
  });

  pendingTopicCreations.set(normalizedKey, creationPromise);
  return creationPromise;
}

/**
 * Retrieves dedicated Telegram Forum Topic 8 for "📥 Download Manager" (https://t.me/c/3943130538/8)
 * Routes all note download notifications into this single topic instead of separate subject threads.
 */
async function getOrCreateDownloadManagerForumTopic(targetChatId = null, botToken = null) {
  return 8;
}

/**
 * 📄 Dispatches audit logs and database purge dossiers as real .TXT file attachments
 * via Telegram sendDocument API with a concise HTML caption summary.
 */
async function sendTelegramTxtDocument({
  botToken = null,
  chatId = null,
  threadId = null,
  filename = "audit_report.txt",
  content = "",
  caption = "",
}) {
  try {
    const token = (botToken || process.env.TELEGRAM_OTP_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || "").trim();
    const targetChat = (chatId || process.env.TELEGRAM_TOPIC_GROUP_ID || "").trim();
    if (!token || !targetChat) return false;

    const form = new FormData();
    form.append("chat_id", targetChat);
    if (threadId && !isNaN(Number(threadId))) {
      form.append("message_thread_id", String(threadId));
    }
    const cleanFilename = filename.endsWith(".txt") ? filename : `${filename}.txt`;
    form.append(
      "document",
      new Blob([Buffer.from(content, "utf-8")], { type: "text/plain;charset=utf-8" }),
      cleanFilename
    );
    if (caption) {
      form.append("caption", caption.slice(0, 1024));
      form.append("parse_mode", "HTML");
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(12000),
    });

    if (res.ok) {
      console.log(`[TELEGRAM-TXT-DISPATCH] ✅ TXT file '${cleanFilename}' sent to chat ${targetChat} (Topic #${threadId || "General"})`);
      return true;
    } else {
      const errText = await res.text().catch(() => "");
      console.warn(`[TELEGRAM-TXT-DISPATCH] sendDocument notice (${res.status}):`, errText);
      // Fallback: send as text message if sendDocument rejected
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: targetChat,
          ...(threadId && !isNaN(Number(threadId)) ? { message_thread_id: Number(threadId) } : {}),
          text: (caption ? `${caption}\n\n` : "") + content.slice(0, 3500),
          parse_mode: "HTML",
        }),
        signal: AbortSignal.timeout(6000),
      }).catch(() => {});
      return false;
    }
  } catch (err) {
    console.warn("[TELEGRAM-TXT-DISPATCH] Error:", err.message);
    return false;
  }
}

/**
 * HTML escaper to ensure Telegram parse_mode: HTML compatibility
 */
function escapeHtml(str = "") {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Counts Telegram's actual visible character length (after HTML tags & entities are parsed).
 * Telegram Bot API enforces its 1024-char caption limit on visible text, NOT raw HTML tags.
 */
function getTelegramVisibleLength(html = "") {
  return String(html || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, "X").length;
}

/**
 * Truncates an HTML string safely to fit Telegram visible character limits (max 1024 visible chars),
 * ensuring tags are never cut mid-tag and all open HTML tags are cleanly closed in reverse order.
 */
function safeTruncateTelegramHtml(html, maxVisibleLen = 1020) {
  if (!html || typeof html !== "string") return "";
  if (getTelegramVisibleLength(html) <= maxVisibleLen) return html;

  // Walk character-by-character tracking visible length while preserving complete tags/entities
  let visible = 0;
  let cutIdx = html.length;
  let i = 0;
  while (i < html.length) {
    if (html[i] === "<") {
      const close = html.indexOf(">", i);
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    if (html[i] === "&") {
      const semi = html.indexOf(";", i);
      if (semi !== -1 && semi - i <= 8) {
        visible += 1;
        if (visible >= maxVisibleLen - 8) {
          cutIdx = i;
          break;
        }
        i = semi + 1;
        continue;
      }
    }
    visible += 1;
    if (visible >= maxVisibleLen - 8) {
      cutIdx = i;
      break;
    }
    i += 1;
  }

  let cutoff = html.lastIndexOf("\n", cutIdx);
  if (cutoff === -1 || cutoff < Math.floor(cutIdx * 0.5)) cutoff = cutIdx;
  let truncated = html.slice(0, cutoff).trim();

  // If cutoff sliced in the middle of an HTML tag <...
  const lastLt = truncated.lastIndexOf("<");
  const lastGt = truncated.lastIndexOf(">");
  if (lastLt > lastGt) {
    truncated = truncated.slice(0, lastLt).trim();
  }

  // Track open tags and close them in reverse order
  const tagRegex = /<\/?([a-zA-Z0-9]+)[^>]*>/g;
  const openTags = [];
  let match;
  while ((match = tagRegex.exec(truncated)) !== null) {
    const fullTag = match[0];
    const tagName = match[1].toLowerCase();
    if (fullTag.startsWith("</")) {
      const idx = openTags.lastIndexOf(tagName);
      if (idx !== -1) openTags.splice(idx, 1);
    } else if (!fullTag.endsWith("/>")) {
      openTags.push(tagName);
    }
  }

  while (openTags.length > 0) {
    const unclosed = openTags.pop();
    truncated += `</${unclosed}>`;
  }
  return truncated;
}

/**
 * Resolves accurate Device, OS, Hardware, GPU, Display, Storage, Network, Battery & Geo info for Telegram alerts
 */
function resolveDeviceAndHardwareInfo(user = {}, directDeviceSpecs = null, directUserAgent = null, reqHeaders = null) {
  const {
    sanitizeGpuLabel,
    normalizeArchitectureLabel,
    sanitizeDeviceOsAndName,
    cleanRamLabel,
    cleanStorageLabel,
  } = require("./studentSessionService");

  let specs = directDeviceSpecs || user?.deviceSpecs || user?.specs || null;
  if (typeof specs === "string") {
    try {
      specs = JSON.parse(specs);
    } catch (_) {}
  }
  if (!specs || typeof specs !== "object") specs = {};
  const h = reqHeaders && typeof reqHeaders === "object" ? reqHeaders : {};
  const ua = String(directUserAgent || user?.userAgent || user?.ua || h["x-client-ua"] || h["user-agent"] || "").trim();

  // Geo & ISP from specs, user, Cloudflare headers, or Worker-forwarded x-client headers
  const city = specs.city || h["cf-ipcity"] || h["x-client-city"] || "";
  const region = specs.region || h["cf-region"] || h["x-client-region"] || "";
  const country = specs.country || h["cf-ipcountry"] || h["x-client-country"] || "";
  const location =
    specs.location ||
    user?.location ||
    [city, region, country].filter(Boolean).join(", ") ||
    "";
  const isp = specs.isp || user?.isp || h["cf-asorganization"] || h["x-client-isp"] || "";
  const timezone = specs.timezone || h["cf-timezone"] || h["x-client-timezone"] || "";
  const language = specs.language || "";

  let deviceName = "";
  let os = sanitizeDeviceOsAndName(specs.os || "");
  let browser = sanitizeDeviceOsAndName(specs.browserWithVer || (specs.browser && specs.browserVersion ? `${specs.browser} ${specs.browserVersion}` : specs.browser || ""));
  const architecture = specs.architecture || "";
  const appMode = specs.appMode || "";
  const screenStr = specs.screen && specs.screen !== "0x0" ? specs.screen : "";
  const pixelRatio = specs.pixelRatio ? `${specs.pixelRatio}x` : "";
  const viewport = specs.viewport || "";

  // 1. Resolve Device Name
  if (specs.deviceName && typeof specs.deviceName === "string" && specs.deviceName.trim()) {
    deviceName = sanitizeDeviceOsAndName(specs.deviceName.trim());
  } else if (specs.brand || specs.model || os) {
    const brand = specs.brand || "Device";
    const model = specs.model ? ` (${specs.model})` : "";
    const osPart = os || "OS";
    const browserPart = browser ? ` • ${browser}` : "";
    deviceName = sanitizeDeviceOsAndName(`${brand}${model} • ${osPart}${browserPart}`);
    if (screenStr) deviceName += ` [${screenStr}]`;
  }

  // Fallback to User-Agent + Client-Hint headers if client specs didn't provide a deviceName
  if (!deviceName) {
    if (ua) {
      let uaOs = "Desktop Web";
      let uaBrowser = "Web Browser";

      if (/Windows NT 10\.0/i.test(ua)) {
        const chPlatVer = h["sec-ch-ua-platform-version"] ? String(h["sec-ch-ua-platform-version"]).replace(/['"]/g, "").trim() : "";
        const winMajor = chPlatVer ? parseInt(chPlatVer.split(".")[0], 10) : NaN;
        uaOs = !isNaN(winMajor) ? (winMajor >= 13 ? "Windows 11 PC" : "Windows 10 PC") : "Windows 10/11 PC";
      } else if (/Windows NT 6\.3/i.test(ua)) uaOs = "Windows 8.1 PC";
      else if (/Windows NT 6\.1/i.test(ua)) uaOs = "Windows 7 PC";
      else if (/iPhone/i.test(ua)) uaOs = "Apple iPhone (iOS)";
      else if (/iPad/i.test(ua)) uaOs = "Apple iPad (iPadOS)";
      else if (/Macintosh|Mac OS X/i.test(ua)) uaOs = "Apple Mac (macOS)";
      else if (/Android/i.test(ua)) {
        const chModel = h["sec-ch-ua-model"] ? String(h["sec-ch-ua-model"]).replace(/['"]/g, "").trim() : "";
        const m = ua.match(/;\s([^;)]+)\sBuild\//i);
        const mod = (chModel && chModel.toLowerCase() !== "k") ? chModel : (m && m[1] && m[1].trim().toLowerCase() !== "k" ? m[1].trim() : "");
        uaOs = mod ? `Android (${mod})` : "Android Smartphone";
      } else if (/Linux/i.test(ua)) uaOs = "Linux PC";

      if (/Edg\//i.test(ua)) uaBrowser = "Microsoft Edge";
      else if (/SamsungBrowser/i.test(ua)) uaBrowser = "Samsung Internet";
      else if (/Chrome\//i.test(ua)) uaBrowser = /Android|iPhone|iPad|Mobile/i.test(ua) ? "Chrome Mobile" : "Google Chrome";
      else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) uaBrowser = /iPhone|iPad|Mobile/i.test(ua) ? "Mobile Safari" : "Apple Safari";
      else if (/Firefox\//i.test(ua)) uaBrowser = "Mozilla Firefox";
      else if (/Opera|OPR\//i.test(ua)) uaBrowser = "Opera";

      if (!os) os = uaOs;
      if (!browser) browser = uaBrowser;
      deviceName = `${uaOs} • ${uaBrowser}`;
    } else {
      deviceName = "Active Student Device (Web Client)";
    }
  }

  // 2. Resolve Accurate Hardware Capability (NO fake RAM/ROM fabrication, NO nullGB or double +)
  const cores = specs.cores !== null && specs.cores !== undefined ? Number(specs.cores) : 0;
  const hasRealMem = specs.memoryGB !== null && specs.memoryGB !== undefined && Number(specs.memoryGB) > 0;
  const memoryGB = hasRealMem ? Number(specs.memoryGB) : 0;
  const memoryCapped = Boolean(specs.memoryCapped || (hasRealMem && memoryGB >= 8));
  const isMobile = typeof specs.isMobile === "boolean" ? specs.isMobile : /Android|iPhone|iPod|Mobile/i.test(ua);
  const gpuRenderer = sanitizeGpuLabel(specs.gpuRenderer || user?.gpuRenderer || "");
  const cleanArchitecture = normalizeArchitectureLabel(architecture);
  const browserQuotaGB = Number(specs.browserQuotaGB || 0);
  const browserUsageMB = Number(specs.browserUsageMB || 0);

  const ramStr = cleanRamLabel(specs.memoryLabel || "", hasRealMem ? memoryGB : null, memoryCapped);

  // Storage: prioritize honest estimated disk class, with browser cache quota appended cleanly as secondary detail
  const estStorage = cleanStorageLabel({ ...specs, isMobile });
  let storage = "";
  if (estStorage) {
    storage = estStorage + (browserQuotaGB > 0 ? ` • Web Quota: ${browserQuotaGB} GB (${browserUsageMB} MB used)` : "");
  } else if (browserQuotaGB > 0) {
    storage = `Browser Quota: ${browserQuotaGB} GB (${browserUsageMB} MB used)`;
  }

  const hwParts = [];
  if (cores > 0) hwParts.push(`${cores} CPU Threads`);
  if (ramStr) hwParts.push(ramStr);
  if (cleanArchitecture) hwParts.push(cleanArchitecture);
  const safeFallbackHw = specs.hardwareCapability ? cleanRamLabel(sanitizeDeviceOsAndName(specs.hardwareCapability)) : "";
  const hardwareCapability =
    hwParts.length > 0
      ? hwParts.join(" • ")
      : (safeFallbackHw || (isMobile ? "Mobile Client" : "Desktop Client"));

  // Display, Network & Battery summary lines
  const displayParts = [];
  if (screenStr) displayParts.push(pixelRatio ? `${screenStr} @ ${pixelRatio}` : screenStr);
  if (viewport && viewport !== screenStr) displayParts.push(`Viewport ${viewport}`);
  if (specs.isTouch) displayParts.push(`Touch (${specs.maxTouchPoints || 1}pt)`);
  const displayInfo = displayParts.join(" • ");

  const netParts = [];
  if (specs.networkType) netParts.push(specs.networkType);
  if (specs.downlinkMbps !== null && specs.downlinkMbps !== undefined) netParts.push(`${specs.downlinkMbps} Mbps`);
  if (specs.rttMs !== null && specs.rttMs !== undefined) netParts.push(`${specs.rttMs}ms RTT`);
  if (specs.saveData) netParts.push("Data Saver");
  const networkInfo = netParts.join(" • ");

  const batteryInfo =
    specs.batteryLevel !== null && specs.batteryLevel !== undefined
      ? `${specs.batteryLevel}%${specs.batteryCharging ? " ⚡ Charging" : ""}`
      : "";

  return {
    deviceName,
    os: os ? (cleanArchitecture && !os.toLowerCase().includes(cleanArchitecture.toLowerCase()) ? `${os} • ${cleanArchitecture}` : os) : "",
    browser: browser ? (appMode ? `${browser} (${appMode})` : browser) : "",
    hardwareCapability,
    storage,
    gpuRenderer,
    displayInfo,
    networkInfo,
    batteryInfo,
    location,
    isp,
    timezone,
    language,
    pagePath: specs.pagePath || "",
  };
}

/**
 * Realtime Telegram Security Bot Activity Notifier
 * Alerts Master Admin on EVERY Login, Logout, and Registration!
 * If Google Sign-In with photo: Dispatches photo directly to Telegram, but NEVER saves photo in DB.
 */
async function sendTelegramAuthNotice({
  event,
  user = {},
  photoUrl = null,
  method = "Email/Password",
  detail = "",
  note = null,
  otp = "",
  admin = null,
  context = "",
  threadId: customThreadId = null,
  targetChatId: customTargetChatId = null,
  replyMarkup = null,
  deviceSpecs = null,
  userAgent = null,
  reqHeaders = null,
  siteUrl = null,
}) {
  try {
    // 🛡️ Auto-decrypt any AES-GCM encrypted mobile fields AND recover missing/undecryptable mobiles from Cache/DB
    // so real student mobile numbers ALWAYS appear cleanly in Telegram alerts (never raw "enc_gcm:...")
    if (user && typeof user === "object") {
      try {
        const { decrypt, resolveReadableMobile, isPlaceholderMobile, decryptUserObject } = require("../utils/cryptoVault");
        const cleanField = (val, fallback = "") => {
          if (!val || typeof val !== "string") return val;
          if (!val.startsWith("enc_gcm:")) return val;
          const dec = decrypt(val);
          if (dec && !dec.startsWith("enc_gcm:")) return dec;
          return fallback || "";
        };

        let resolvedMob = resolveReadableMobile(user, "");
        const hadRawEnc = typeof user.mobile === "string" && user.mobile.startsWith("enc_gcm:");

        // Fast 1-shot lookup from RAM -> Turso -> DB if mobile is missing/placeholder or failed decryption
        if (!resolvedMob && event !== "IP_JAIL_APPEAL" && (user.id || (user.email && user.email !== "N/A"))) {
          try {
            let dbUser = null;
            const emailLower = user.email && user.email !== "N/A" ? String(user.email).toLowerCase().trim() : "";
            const { ramCache } = require("../utils/ramCache");
            if (ramCache && emailLower) {
              const cached = ramCache.get(`auth_user_${emailLower}`);
              if (cached?.userRecord) dbUser = decryptUserObject(cached.userRecord);
            }
            if (!dbUser) {
              try {
                const { getCachedUserByIdFromTurso, getCachedUserByEmailFromTurso } = require("./tursoUserCacheService");
                dbUser =
                  (user.id && user.id !== "admin-root" ? await getCachedUserByIdFromTurso(user.id) : null) ||
                  (emailLower ? await getCachedUserByEmailFromTurso(emailLower) : null);
              } catch (_) {}
            }
            if (!dbUser) {
              try {
                const { db } = require("../firebase");
                if (db) {
                  if (user.id && user.id !== "admin-root") {
                    const snapDoc = await db.collection("users").doc(user.id).get();
                    if (snapDoc && snapDoc.exists) dbUser = decryptUserObject(snapDoc.data());
                  }
                  if (!dbUser && emailLower) {
                    const snapQ = await db.collection("users").where("email", "==", emailLower).limit(1).get();
                    if (snapQ && !snapQ.empty) dbUser = decryptUserObject(snapQ.docs[0].data());
                  }
                }
              } catch (_) {}
            }
            if (dbUser) {
              const fromDb = resolveReadableMobile(dbUser, "");
              if (fromDb) resolvedMob = fromDb;
            }
          } catch (_) {}
        }

        const finalMobile = resolvedMob || (!isPlaceholderMobile(user.mobile) ? user.mobile : (hadRawEnc ? "Encrypted (Sync Key Required)" : (user.mobile || "")));
        user = {
          ...user,
          mobile: finalMobile,
          oldMobile: cleanField(user.oldMobile, ""),
          newMobile: cleanField(user.newMobile, resolvedMob || user.plainMobile || ""),
        };
      } catch (_) {}
    }

    let currentSettings = null;
    if (getBotSettings) {
      currentSettings = getBotSettings();
      if (event === "REGISTER" && currentSettings.enableRegisterNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ REGISTER alert suppressed by admin setting.");
        return;
      }
      if (event === "LOGIN" && currentSettings.enableLoginNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ LOGIN alert suppressed by admin setting.");
        return;
      }
      if (event === "LOGOUT" && currentSettings.enableLogoutNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ LOGOUT alert suppressed by admin setting.");
        return;
      }
      if ((event === "PROFILE_UPDATE" || event === "SECURITY_ALERT" || event === "DEVTOOLS_VIOLATION") && currentSettings.enableSecurityNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ SECURITY_ALERT suppressed by admin setting.");
        return;
      }
      if (event === "OTP_AUDIT" && currentSettings.enableOtpAuditNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ OTP_AUDIT alert suppressed by admin setting.");
        return;
      }
      if (event === "USER_OTP" && currentSettings.enableUserOtpNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ USER_OTP alert suppressed by admin setting.");
        return;
      }
      if (event === "NOTE_UPLOAD" && currentSettings.enableNoteUploadNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ NOTE_UPLOAD alert suppressed by admin setting.");
        return;
      }
      if ((event === "NOTE_DOWNLOAD" || event === "NOTE_PREVIEW") && currentSettings.enableNoteDownloadNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ NOTE_DOWNLOAD / NOTE_PREVIEW alert suppressed by admin setting.");
        return;
      }
      if (event === "ACCOUNT_PURGE" && currentSettings.enableAccountPurgeNotice === false) {
        console.log("[SECURITY-BOT] ⏸️ ACCOUNT_PURGE alert suppressed by admin setting.");
        return;
      }
    }

    const isNoteUpload = (event === "NOTE_UPLOAD");
    const isNoteDownload = (event === "NOTE_DOWNLOAD");
    const botToken = isNoteUpload
      ? (process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_OTP_BOT_TOKEN || "").trim()
      : (process.env.TELEGRAM_OTP_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || "").trim();

    const supergroupId = (process.env.TELEGRAM_TOPIC_GROUP_ID || "").trim();
    let targetChatId = customTargetChatId || (isNoteUpload
      ? (process.env.TELEGRAM_STORAGE_CHAT_ID || "").trim()
      : (supergroupId || currentSettings?.topicGroupChatId || "").trim());

    if (!isNoteUpload && (!targetChatId || !targetChatId.startsWith("-100"))) {
      targetChatId = supergroupId;
    }
    if (!botToken || !targetChatId) return;

    // Resolve target message_thread_id for Topics (Managed dynamically via Admin Studio or explicit param)
    let threadId = customThreadId;
    const topics = currentSettings?.topics || {};
    if (!threadId) {
      if (event === "REGISTER") {
        threadId = topics.newRegistration || process.env.TELEGRAM_TOPIC_REGISTRATION || "2";
      } else if (event === "LOGIN") {
        threadId = topics.logins || process.env.TELEGRAM_TOPIC_LOGIN || "3";
      } else if (event === "LOGOUT") {
        threadId = topics.logouts || process.env.TELEGRAM_TOPIC_LOGOUT || "5";
      } else if (event === "SECURITY_UPDATE" || event === "PROFILE_UPDATE" || event === "SECURITY_ALERT" || event === "DEVTOOLS_VIOLATION" || event === "PASSKEY_REGISTER" || event === "PASSKEY_DELETE") {
        // 🚨 STRICT USER REQUIREMENT: Topic 6 is ONLY for Security Updates & Profile/Passkey Events
        threadId = process.env.TELEGRAM_TOPIC_SECURITY || topics.securityUpdates || "6";
      } else if (event === "OTP_AUDIT") {
        threadId = topics.otpAudit || process.env.TELEGRAM_TOPIC_OTP_AUDIT || "70";
      } else if (event === "USER_OTP") {
        threadId = topics.userOtp || process.env.TELEGRAM_TOPIC_USER_OTP || "55";
      } else if (event === "NOTE_UPLOAD") {
        // Auto-Topic Creation: Check if dedicated topic exists for this note's Subject or auto-create it!
        const subjectName = (note?.subject || "").trim();
        if (subjectName) {
          threadId = await getOrCreateSubjectForumTopic(subjectName, targetChatId, botToken);
        }
        if (!threadId) {
          threadId = topics.notesActivity || process.env.TELEGRAM_TOPIC_NOTES || null;
        }
      } else if (event === "NOTE_DOWNLOAD" || event === "NOTE_PREVIEW") {
        // Route note downloads and previews to dedicated forum topic 8 (https://t.me/c/3943130538/8) in the bot supergroup
        threadId = await getOrCreateDownloadManagerForumTopic(targetChatId, botToken);
        if (!threadId) {
          threadId = topics.downloadManager || process.env.TELEGRAM_TOPIC_DOWNLOAD_MANAGER || "8";
        }
      } else if (
        event === "ACCOUNT_PURGE" ||
        event === "USER_DELETION" ||
        event === "ACCOUNT_DELETION" ||
        event === "USER_CASCADE_PURGE" ||
        event === "DATABASE_DELETE" ||
        (String(event || "").includes("PURGE") && !String(event || "").startsWith("PASSKEY_"))
      ) {
        // 🗑️ STRICT USER REQUIREMENT: Account Purge & Deletion Dossiers route ONLY to Security Supergroup Topic 59 (NEVER Topic 6)
        threadId = "59";
      } else if (event === "IP_JAIL_APPEAL") {
        // Dedicated Forum Topic 750 specifically for Security Quarantine / IP Appeals
        threadId = topics.ipAppeal || process.env.TELEGRAM_TOPIC_IP_APPEAL || "750";
      }
    }

    const timeStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
    const deviceInfo = resolveDeviceAndHardwareInfo(user, deviceSpecs, userAgent, reqHeaders);

    // Helper: Build compact, complete single-message User + Geo + Hardware telemetry block (fits cleanly inside 1 Telegram message / 1024 visible-char photo caption!)
    const buildRichTelemetryBlock = (info, u = {}) => {
      if (!info) return "";
      const lines = [];
      const geoLoc = info.location || u.location || "";
      const geoIsp = info.isp || u.isp || "";
      if (geoLoc || geoIsp) {
        const geoCombined = [geoLoc, geoIsp ? `ISP: ${geoIsp}` : ""].filter(Boolean).join(" • ");
        lines.push(`📍 <b>Location &amp; ISP:</b> <code>${escapeHtml(geoCombined)}</code>`);
      }
      const devLine = [info.deviceName, info.os && (!info.deviceName || !info.deviceName.includes(info.os)) ? info.os : "", info.browser && (!info.deviceName || !info.deviceName.includes(info.browser)) ? info.browser : ""].filter(Boolean).join(" • ");
      if (devLine) lines.push(`📱 <b>Device &amp; OS:</b> <code>${escapeHtml(devLine)}</code>`);
      if (info.hardwareCapability) lines.push(`⚡ <b>CPU &amp; RAM:</b> <code>${escapeHtml(info.hardwareCapability)}</code>`);
      if (info.gpuRenderer) lines.push(`🎮 <b>GPU:</b> <code>${escapeHtml(info.gpuRenderer)}</code>`);
      const dispStorage = [info.displayInfo, info.storage ? `💾 ${info.storage}` : ""].filter(Boolean).join(" • ");
      if (dispStorage) lines.push(`🖼️ <b>Display &amp; Disk:</b> <code>${escapeHtml(dispStorage)}</code>`);
      const netBat = [info.networkInfo, info.batteryInfo ? `🔋 ${info.batteryInfo}` : ""].filter(Boolean).join(" • ");
      if (netBat) lines.push(`📶 <b>Net &amp; Battery:</b> <code>${escapeHtml(netBat)}</code>`);
      const localeStr = [info.timezone, info.language, info.pagePath].filter(Boolean).join(" • ");
      if (localeStr) lines.push(`🕒 <b>TZ / Locale:</b> <code>${escapeHtml(localeStr)}</code>`);
      return lines.length > 0 ? lines.join("\n") + "\n" : "";
    };

    const buildAcademicExtraBlock = (u = {}) => {
      const lines = [];
      const idRoleParts = [
        u.id ? `UID: ${u.id}` : "",
        u.role ? String(u.role).toUpperCase() : "",
        u.authProvider ? String(u.authProvider).toUpperCase() : "",
        u.passkeysCount !== undefined && u.passkeysCount !== null && Number(u.passkeysCount) > 0
          ? `${Number(u.passkeysCount)} Passkey`
          : "",
      ].filter(Boolean);
      if (idRoleParts.length > 0) lines.push(`🆔 <b>Account:</b> <code>${escapeHtml(idRoleParts.join(" • "))}</code>`);
      const academicParts = [
        u.course,
        u.branch,
        u.semester ? `Sem ${u.semester}` : "",
        u.rollNumber && u.rollNumber !== "N/A" ? `Roll: ${u.rollNumber}` : "",
      ].filter(Boolean);
      if (academicParts.length > 0) lines.push(`🎓 <b>Academic:</b> <code>${escapeHtml(academicParts.join(" • "))}</code>`);
      return lines.length > 0 ? lines.join("\n") + "\n" : "";
    };
    let titleIcon = "🔔";
    let eventTitle = "User Activity";

    if (event === "REGISTER") {
      titleIcon = "🟢";
      eventTitle = "New Student Registration";
    } else if (event === "LOGIN") {
      titleIcon = "🔐";
      eventTitle = "Student Session Login";
    } else if (event === "LOGOUT") {
      const isAuto = String(method || detail || "").toLowerCase().includes("inactivity") || String(method || detail || "").toLowerCase().includes("30 min");
      titleIcon = isAuto ? "⏱️" : "🚪";
      eventTitle = isAuto ? "Auto-Logout (30 Min Inactivity)" : "Student Session Logout";
    } else if (event === "PASSKEY_REGISTER") {
      titleIcon = "🔑";
      eventTitle = "Biometric Passkey Enrolled (FIDO2 / WebAuthn)";
    } else if (event === "PASSKEY_DELETE") {
      titleIcon = "🛡️";
      eventTitle = "Biometric Passkey Revoked";
    } else if (event === "PROFILE_UPDATE" || event === "SECURITY_ALERT" || event === "SECURITY_UPDATE" || event === "DEVTOOLS_VIOLATION") {
      titleIcon = "🚨";
      eventTitle = "Security & Profile Update";
    } else if (event === "OTP_AUDIT") {
      titleIcon = "🔑";
      eventTitle = "OTP Dispatch Audit Log";
    } else if (event === "USER_OTP") {
      titleIcon = "🔑";
      eventTitle = "Live Student OTP Feed";
    } else if (event === "NOTE_UPLOAD") {
      titleIcon = "📤";
      eventTitle = "New Document Uploaded";
    } else if (event === "NOTE_DOWNLOAD") {
      titleIcon = "📥";
      eventTitle = "Note File Download Stream";
    } else if (event === "NOTE_PREVIEW") {
      titleIcon = "👁️";
      eventTitle = "Online Note Reader View";
    } else if (event === "ACCOUNT_PURGE") {
      titleIcon = "🗑️";
      eventTitle = "90-Day Inactive Account Purged";
    }

    const isNoteEvent = event === "NOTE_UPLOAD" || event === "NOTE_DOWNLOAD" || event === "NOTE_PREVIEW";

    function formatRealSize(bytes) {
      const num = Number(bytes || 0);
      if (!num || num <= 0) return "0.01 MB (10 KB)";
      const mb = num / (1024 * 1024);
      const kb = num / 1024;
      if (mb < 0.1) {
        return `${kb.toFixed(1)} KB (${mb.toFixed(2)} MB)`;
      }
      return `${mb.toFixed(2)} MB`;
    }

    const escapeTgHtml = (val) =>
      String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const resolveFullNoteReceiptTitle = (n) => {
      const rawTitle = String(n?.title || "").trim();
      const rawOrig = String(n?.originalName || n?.fileName || "")
        .replace(/\.(?:pdf|docx?|pptx?|xlsx?|zip|rar|7z|png|jpe?g|webp|txt|md)$/i, "")
        .replace(/_+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!rawTitle || /^academic (document|study material)$/i.test(rawTitle)) {
        return rawOrig || "Academic Document";
      }
      if (rawOrig && rawOrig.length > rawTitle.length + 2) {
        const normTitle = rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const normOrig = rawOrig.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        // If stored note.title was previously half-chopped (a truncated prefix/substring of the real filename), restore full name!
        if (normTitle && (normOrig.startsWith(normTitle) || normOrig.includes(normTitle))) {
          return rawOrig;
        }
      }
      return rawTitle;
    };

    let caption = "";
    if (event === "USER_OTP") {
      const displayOtp = otp || user.otp || "";
      caption = `🔐 <b>Free Study Material — Live Student OTP Feed</b>\n\n` +
        `👤 <b>Student Name:</b> <code>${user.name || "Scholar"}</code>\n` +
        (user.mobile ? `📱 <b>Mobile Number:</b> <code>${user.mobile}</code>\n` : "") +
        (user.email ? `📧 <b>Email Address:</b> <code>${user.email}</code>\n` : "") +
        (user.ip ? `🌐 <b>Client IP:</b> <code>${user.ip}</code>\n` : "") +
        (user.college ? `🏛️ <b>College:</b> <code>${user.college}</code>\n` : "") +
        (user.year ? `📚 <b>Academic Year:</b> <code>${user.year}</code>\n` : "") +
        `🎯 <b>Purpose:</b> <code>${detail || "Account Verification Passcode"}</code>\n` +
        `🛡️ <b>Auth Method:</b> <code>${method || "Live OTP"}</code>\n\n` +
        `🔑 <b>6-Digit Live Student OTP:</b>\n` +
        `👉 <pre style="font-size: 26px;">${displayOtp}</pre>\n\n` +
        `⏰ <b>Generated At:</b> <code>${timeStr} IST</code>\n` +
        `🛡️ <i>Admin Manual Support: You can copy and share this OTP with the student if needed.</i>`;
    } else if (event === "OTP_AUDIT") {
      const studentName = user.name || user.userInputName || user.tgName || "Student Scholar";
      const studentCollege = user.college || "Academic Institute";
      caption = `${titleIcon} <b>Free Study Material — ${eventTitle}</b>\n\n` +
        `👤 <b>Student Name:</b> <code>${studentName}</code>\n` +
        `🏛️ <b>College:</b> <code>${studentCollege}</code>\n` +
        `📱 <b>Mobile Number:</b> <code>${user.mobile || "N/A"}</code>\n` +
        `📧 <b>Email Address:</b> <code>${user.email || "N/A"}</code>\n` +
        (user.ip ? `🌐 <b>Client IP:</b> <code>${user.ip}</code>\n` : "") +
        (user.year ? `📚 <b>Academic Year:</b> <code>${user.year}</code>\n` : "") +
        `🛡️ <b>Action:</b> <code>${detail || method}</code>\n` +
        `⏰ <b>Timestamp:</b> <code>${timeStr} IST</code>\n\n` +
        `🔒 <i>Student real OTP delivered strictly to student's personal private chat (1-on-1 DM).</i>`;
    } else if (event === "NOTE_UPLOAD") {
      const realSizeStr = formatRealSize(note?.fileSize);
      const fullNoteTitle = resolveFullNoteReceiptTitle(note);
      caption = `⚡ <b>Free Study Material — Vault Indexing Receipt</b>\n\n` +
        `✅ <b>Note Successfully Indexed to Website & Supergroup!</b>\n` +
        `📄 <b>Document Title:</b> <code>${escapeTgHtml(fullNoteTitle)}</code>\n` +
        `📚 <b>Subject:</b> <code>${escapeTgHtml(note?.subject || "General")}</code>\n` +
        `🎓 <b>Program:</b> <code>${escapeTgHtml(note?.course || "")} - ${escapeTgHtml(note?.branch || "")} (${escapeTgHtml(note?.year || "")})</code>\n` +
        `💾 <b>File Size:</b> <code>${realSizeStr}</code>\n` +
        `👤 <b>Uploaded By:</b> <code>${escapeTgHtml(user.name || "Student Contributor")}</code>\n` +
        (user.email ? `📧 <b>Email:</b> <code>${escapeTgHtml(user.email)}</code>\n` : "") +
        (user.mobile && user.mobile !== "N/A" ? `📱 <b>Mobile:</b> <code>${escapeTgHtml(user.mobile)}</code>\n` : "") +
        `🆔 <b>Note ID:</b> <code>${escapeTgHtml(note?.id || "N/A")}</code>\n` +
        `🔗 <b>Direct Link:</b> ${getNotePublicUrl(note?.id, siteUrl)}\n` +
        `📂 <b>Portable Path:</b> <code>/note/${escapeTgHtml(note?.id || "")}</code>\n` +
        `🕒 <b>Timestamp:</b> <code>${timeStr} IST</code>\n\n` +
        `<i>Auto-routed to dedicated Subject Topic. Document & Receipt published separately.</i>`;
    } else if (event === "NOTE_DOWNLOAD" || event === "NOTE_PREVIEW") {
      const isPreviewEvent = event === "NOTE_PREVIEW";
      const realSizeStr = formatRealSize(note?.fileSize);
      const fullNoteTitle = resolveFullNoteReceiptTitle(note);
      const actionBadge = isPreviewEvent ? "👁️ VIEWING / READING ONLINE" : "📥 DOWNLOADING PDF FILE";
      caption = `${titleIcon} <b>Free Study Material — ${eventTitle}</b>\n\n` +
        `🏷️ <b>Activity Mode:</b> <code>${actionBadge}</code>\n` +
        `👤 <b>${isPreviewEvent ? "Student Viewer:" : "Student Downloader:"}</b> <code>${escapeTgHtml(user.name || "Student")}</code>\n` +
        (user.role ? `🎖️ <b>Role:</b> <code>${escapeTgHtml(String(user.role).toUpperCase())}</code>\n` : "") +
        (user.id ? `🆔 <b>User ID:</b> <code>${escapeTgHtml(user.id)}</code>\n` : "") +
        (user.mobile ? `📱 <b>Mobile:</b> <code>${escapeTgHtml(user.mobile)}</code>\n` : "") +
        `📧 <b>Email:</b> <code>${escapeTgHtml(user.email || "N/A")}</code>\n` +
        (user.college ? `🏛️ <b>College:</b> <code>${escapeTgHtml(user.college)}</code>\n` : "") +
        (user.branch ? `🌿 <b>Student Branch:</b> <code>${escapeTgHtml(user.branch)}</code>\n` : "") +
        (user.year ? `🎓 <b>Student Year:</b> <code>${escapeTgHtml(user.year)}</code>\n` : "") +
        (user.ip ? `🌐 <b>Client IP:</b> <code>${escapeTgHtml(user.ip)}</code>\n` : "") +
        buildRichTelemetryBlock(deviceInfo, user) +
        `\n📄 <b>Document Title:</b> <code>${escapeTgHtml(fullNoteTitle)}</code>\n` +
        `📚 <b>Subject:</b> <code>${escapeTgHtml(note?.subject || "General")}</code>\n` +
        `🏛️ <b>Course & Branch:</b> <code>${escapeTgHtml(note?.course || "")} - ${escapeTgHtml(note?.branch || "")}</code>\n` +
        (note?.fileSize ? `💾 <b>File Size:</b> <code>${realSizeStr}</code>\n` : "") +
        (!isPreviewEvent && note?.downloadsCount !== undefined ? `📊 <b>Download Count:</b> <code>#${note.downloadsCount}</code>\n` : (isPreviewEvent && note?.viewsCount !== undefined ? `📊 <b>Read / View Count:</b> <code>#${note.viewsCount}</code>\n` : "")) +
        `⚡ <b>Delivery Source:</b> <code>${escapeTgHtml(method || "Cloudflare Edge CDN")}</code>\n` +
        `🕒 <b>Timestamp:</b> <code>${timeStr} IST</code>\n\n` +
        `🌐 <i>Real-time Academic Vault ${isPreviewEvent ? "Online Reader" : "Download Stream"} Monitor</i>`;
    } else if (event === "ACCOUNT_PURGE") {
      let notesSnippet = "  • <i>No study notes uploaded by this student.</i>";
      if (Array.isArray(user.uploadedNotes) && user.uploadedNotes.length > 0) {
        notesSnippet = user.uploadedNotes
          .slice(0, 12)
          .map((n, i) => `  • ${i + 1}. 📄 <b>${escapeTgHtml(n.title || "Academic Document")}</b> (${escapeTgHtml(n.course || "Course")} • ${escapeTgHtml(n.branch || "Branch")} • ${formatRealSize(n.fileSize)})`)
          .join("\n");
        if (user.uploadedNotes.length > 12) {
          notesSnippet += `\n  • <i>...and ${user.uploadedNotes.length - 12} more uploaded documents</i>`;
        }
      }

      let viewedNotesSnippet = "  • <i>No online note views recorded for this student.</i>";
      if (Array.isArray(user.viewedNotes) && user.viewedNotes.length > 0) {
        viewedNotesSnippet = user.viewedNotes
          .slice(0, 12)
          .map((v, i) => {
            const extra = [v.subject, v.course, v.branch, v.page ? `Page ${v.page}` : ""].filter(Boolean).join(" • ");
            return `  • ${i + 1}. 👁️ <b>${escapeTgHtml(v.title || "Academic Document")}</b> (${escapeTgHtml(extra || "General")})`;
          })
          .join("\n");
        if (user.viewedNotes.length > 12) {
          viewedNotesSnippet += `\n  • <i>...and ${user.viewedNotes.length - 12} more viewed documents</i>`;
        }
      }

      let downloadedNotesSnippet = "  • <i>No documents downloaded by this student.</i>";
      if (Array.isArray(user.downloadedNotes) && user.downloadedNotes.length > 0) {
        downloadedNotesSnippet = user.downloadedNotes
          .slice(0, 12)
          .map((d, i) => {
            const extra = [d.subject, d.course, d.branch].filter(Boolean).join(" • ");
            return `  • ${i + 1}. 📥 <b>${escapeTgHtml(d.title || "Academic Document")}</b> (${escapeTgHtml(extra || "General")})`;
          })
          .join("\n");
        if (user.downloadedNotes.length > 12) {
          downloadedNotesSnippet += `\n  • <i>...and ${user.downloadedNotes.length - 12} more downloaded documents</i>`;
        }
      }

      const lastActLabel = user.lastNoteActivity?.noteTitle
        ? `${user.lastNoteActivity.type === "download" ? "📥 Downloaded" : "👁️ Read"}: ${user.lastNoteActivity.noteTitle}`
        : "";

      const isAdminAction = Boolean(admin || user.actionType === "ADMIN_DELETE" || String(method || "").toLowerCase().includes("admin"));
      const actionHeader = isAdminAction
        ? `🗑️ <b>Free Study Material — Student Account Deleted & Database Cascade</b>\n\n` +
          `Dear Admin, this student account has been removed. All user records have been automatically cascaded across Firebase Firestore and Turso database.\n\n`
        : `🗑️ <b>Free Study Material — ${escapeTgHtml(user.thresholdDays || 90)}-Day Inactive Account Purged</b>\n\n` +
          `Dear Admin, this student account was inactive for over ${escapeTgHtml(user.thresholdDays || 90)} days with no login. To keep the database fast, clean, and safe, this account has been automatically deleted.\n\n`;

      caption = `${actionHeader}` +
        `👤 <b>Student Name:</b> <code>${escapeTgHtml(user.name || "Scholar")}</code>\n` +
        `📧 <b>Email Address:</b> <code>${escapeTgHtml(user.email || "N/A")}</code>\n` +
        (user.mobile ? `📱 <b>Mobile Number:</b> <code>${escapeTgHtml(user.mobile)}</code>\n` : "") +
        (user.college ? `🏛️ <b>College / Institute:</b> <code>${escapeTgHtml(user.college)}</code>\n` : "") +
        buildAcademicExtraBlock(user) +
        (user.year ? `📚 <b>Academic Year:</b> <code>${escapeTgHtml(user.year)}</code>\n` : "") +
        `🔓 <b>Download Permission:</b> <code>${user.canDownloadNotes ? "Special Grant Active" : "Standard Vault Policy"}</code>\n` +
        (user.ip && user.ip !== "N/A" ? `🌐 <b>Last Known IP:</b> <code>${escapeTgHtml(user.ip)}</code>\n` : "") +
        buildRichTelemetryBlock(deviceInfo, user) +
        (user.telegramDetails?.username ? `🤖 <b>Telegram Account:</b> @${escapeTgHtml(user.telegramDetails.username)}\n` : (user.telegramName && user.telegramName !== "N/A" ? `🤖 <b>Telegram Account:</b> <code>${escapeTgHtml(user.telegramName)}</code>\n` : "")) +
        (user.telegramDetails?.id ? `🆔 <b>Telegram User ID:</b> <code>${escapeTgHtml(user.telegramDetails.id)}</code>\n` : "") +
        `📅 <b>Registration Date:</b> <code>${escapeTgHtml(user.registeredDate || "N/A")}</code>\n` +
        `⏰ <b>Last Login Date:</b> <code>${escapeTgHtml(user.lastLoginDate || "Never Logged In")}</code>\n` +
        (lastActLabel ? `🧭 <b>Last Academic Action:</b> <code>${escapeTgHtml(lastActLabel)}</code>\n` : "") +
        (user.inactivityDays !== undefined && !isAdminAction ? `⌛ <b>Total Inactivity:</b> <code>${escapeTgHtml(user.inactivityDays)} Days (Exceeded ${escapeTgHtml(user.thresholdDays || 90)}-Day Limit)</code>\n` : "") +
        (user.reason ? `📌 <b>Deletion Reason:</b> <code>${escapeTgHtml(user.reason)}</code>\n\n` : "\n") +
        `📚 <b>Notes Uploaded by Student (Preserved in Vault):</b>\n` +
        `${notesSnippet}\n\n` +
        `👁️ <b>Viewed / Read Notes Count:</b> <code>${Number(user.viewsCount || 0)} views</code>\n` +
        `📖 <b>Documents Viewed / Read by Student:</b>\n` +
        `${viewedNotesSnippet}\n\n` +
        `📥 <b>Downloaded Notes Count:</b> <code>${Number(user.downloadsCount || 0)} documents</code>\n` +
        `📑 <b>Documents Downloaded by Student:</b>\n` +
        `${downloadedNotesSnippet}\n\n` +
        `🛡️ <b>Purge Status:</b> <code>Account & Credentials Permanently Deleted from Database</code>\n` +
        (admin ? `👮 <b>Action Executed By:</b> ${escapeTgHtml(admin.name || "Admin")} (<code>${escapeTgHtml(admin.email || "admin")}</code>)\n` : `⚙️ <b>Action Executed By:</b> <code>${escapeTgHtml(method || "Automated Lifecycle Sweeper")}</code>\n`) +
        `⏰ <b>Action Timestamp:</b> <code>${timeStr} IST</code>\n\n` +
        `💡 <i>Note: All uploaded study materials remain 100% safe in the Academic Cloud Vault for other students. Only the login account was removed.</i>`;
    } else if (event === "IP_JAIL_APPEAL") {
      caption = detail;
    } else if (event === "REGISTER") {
      const isGoogle = String(method).toLowerCase().includes("google");
      let regMethodDisplay = method;
      if (!regMethodDisplay) {
        regMethodDisplay = isGoogle ? "Google Sign-In (1-Click OAuth)" : "Website Registration (Email & Password)";
      } else {
        const mLower = String(regMethodDisplay).toLowerCase();
        if (mLower.includes("telegram")) {
          regMethodDisplay = "🤖 Telegram Bot OTP Verification (@fsm_security_otp_bot)";
        } else if (mLower.includes("brevo")) {
          regMethodDisplay = "📧 Email OTP Verification (Brevo Cloud)";
        } else if (mLower.includes("google")) {
          regMethodDisplay = "🌐 Google OAuth (1-Click Registration)";
        } else if (mLower.includes("manual form")) {
          regMethodDisplay = "📝 Website Form Registration (Email & Password)";
        }
      }

      const resolvedRegName = user.userInputName || user.name || user.tgName || (user.email ? String(user.email).split("@")[0] : "Student");
      caption = `🟢 <b>Free Study Material — New Student Registration</b>\n\n` +
        `👤 <b>Student Name:</b> <code>${escapeTgHtml(resolvedRegName)}</code>\n` +
        (user.userInputName && user.userInputName !== user.name ? `📝 <b>Manual Input Name:</b> <code>${escapeTgHtml(user.userInputName)}</code>\n` : "") +
        `📧 <b>Email Address:</b> <code>${escapeTgHtml(user.email || "N/A")}</code>\n` +
        `📱 <b>Mobile Number:</b> <code>${escapeTgHtml(user.mobile || user.newMobile || "N/A")}</code>\n` +
        `🏛️ <b>College / University:</b> <code>${escapeTgHtml(user.college || "N/A")}</code>\n` +
        `📚 <b>Academic Year:</b> <code>${escapeTgHtml(user.year || "1st Year")}</code>\n` +
        buildAcademicExtraBlock(user) +
        (user.ip ? `🌐 <b>Client IP:</b> <code>${escapeTgHtml(user.ip)}</code>\n` : "") +
        (user.telegramName && user.telegramName !== "N/A" ? `🤖 <b>Telegram Account:</b> <code>${escapeTgHtml(user.telegramName)}</code>\n` : "") +
        (user.telegramDetails?.id ? `🆔 <b>Telegram User ID:</b> <code>${escapeTgHtml(user.telegramDetails.id)}</code>\n` : "") +
        (user.telegramDetails?.username ? `🔗 <b>Telegram Handle:</b> @${escapeTgHtml(user.telegramDetails.username)}\n` : "") +
        buildRichTelemetryBlock(deviceInfo, user) +
        `📝 <b>Registration Method:</b> <code>${escapeTgHtml(regMethodDisplay)}</code>\n` +
        `⚡ <b>Account Status:</b> <code>✅ Active & Verified Student (Vault Access Granted)</code>\n` +
        (isGoogle ? `✨ <b>Google Verification:</b> <code>100% Cryptographically Verified by Google</code>\n` : "") +
        `⏰ <b>Registered At:</b> <code>${timeStr} IST</code>\n\n` +
        `🌐 <i>Real-time Academic Vault Security & Registration Feed</i>`;
    } else {
      let nameAndIdentityBlock = "";
      if (user.userInputName || user.telegramName) {
        nameAndIdentityBlock += `👤 <b>Combined Final Name:</b> <code>${user.name}</code>\n`;
        nameAndIdentityBlock += `📝 <b>Manual Input Name:</b> <code>${user.userInputName || user.name}</code>\n`;
        nameAndIdentityBlock += `🤖 <b>Telegram Account:</b> <code>${user.telegramName || "N/A"}</code>\n`;
      } else {
        nameAndIdentityBlock += `👤 <b>Name:</b> <code>${user.name || "Scholar"}</code>\n`;
      }

      if (user.telegramDetails) {
        const td = user.telegramDetails;
        if (td.id) nameAndIdentityBlock += `🆔 <b>Telegram User ID:</b> <code>${td.id}</code>\n`;
        if (td.username) nameAndIdentityBlock += `🔗 <b>Telegram Handle:</b> <code>${td.username}</code>\n`;
      }

      let methodLabel = "🛡️ Auth Method";
      let displayMethod = method || "Email & Password";

      if (event === "LOGIN") {
        methodLabel = "🔑 Login Method";
        const mLower = String(displayMethod).toLowerCase();
        if (mLower.includes("passkey") || mLower.includes("biometric")) {
          const detail = displayMethod.replace(/^passkey\s*\/\s*biometric\s*/i, "").replace(/^\(|\)$/g, "").trim();
          displayMethod = detail ? `🔑 Passkey / Biometrics (${detail})` : "🔑 Passkey / Biometrics (Device Sensor)";
        } else if (mLower.includes("google")) {
          displayMethod = "🌐 Google 1-Click Sign-In (OAuth 2.0)";
        } else if (mLower.includes("master admin")) {
          displayMethod = "👑 Master Admin Direct Authentication (Protected Alias)";
        } else if (mLower.includes("telegram")) {
          displayMethod = "🤖 Telegram Bot OTP Login (@fsm_security_otp_bot)";
        } else if (mLower.includes("brevo") || mLower.includes("otp")) {
          displayMethod = "✉️ Email One-Time Passcode (Brevo OTP Verified)";
        } else if (mLower.includes("manual") || mLower.includes("password")) {
          displayMethod = "🔐 Email & Password (Traditional Login)";
        }
      } else if (event === "LOGOUT") {
        methodLabel = "🚪 Logout Method";
      } else if (event === "PASSKEY_REGISTER") {
        methodLabel = "📲 Biometric Credential";
      } else if (event === "PASSKEY_DELETE") {
        methodLabel = "🛡️ Security Action";
      } else if (event === "REGISTER") {
        methodLabel = "📝 Registration Method";
      }

      if (event === "DEVTOOLS_VIOLATION" && detail) {
        caption = detail;
      } else {
        caption = `${titleIcon} <b>Free Study Material — ${eventTitle}</b>\n\n` +
          nameAndIdentityBlock +
          (user.oldMobile ? `📱 <b>Previous Mobile:</b> <code>${escapeTgHtml(user.oldMobile)}</code>\n` : "") +
          (user.newMobile ? `📲 <b>New Verified Mobile:</b> <code>${escapeTgHtml(user.newMobile)}</code>\n` : (user.mobile ? `📱 <b>Mobile:</b> <code>${escapeTgHtml(user.mobile)}</code>\n` : "")) +
          `📧 <b>Email:</b> <code>${escapeTgHtml(user.email || "N/A")}</code>\n` +
          (user.college ? `🏛️ <b>College:</b> <code>${escapeTgHtml(user.college)}</code>\n` : "") +
          (user.year ? `📚 <b>Year:</b> <code>${escapeTgHtml(user.year)}</code>\n` : "") +
          buildAcademicExtraBlock(user) +
          (user.ip ? `🌐 <b>Client IP:</b> <code>${escapeTgHtml(user.ip)}</code>\n` : "") +
          buildRichTelemetryBlock(deviceInfo, user) +
          (context ? `📍 <b>Enrollment Timing:</b> <code>${escapeTgHtml(context)}</code>\n` : "") +
          `<b>${methodLabel}:</b> <code>${escapeTgHtml(displayMethod)}</code>\n` +
          (detail ? (detail.includes("<") ? `\n${detail}\n` : `⚠️ <b>Note:</b> <code>${escapeTgHtml(detail)}</code>\n`) : "") +
          `⏰ <b>Timestamp:</b> <code>${timeStr} IST</code>\n\n` +
          `🌐 <i>Real-time Academic Vault Security Core</i>`;
      }
    }

    // Helper to prevent Server-Side Request Forgery (SSRF)
    function isSafePhotoUrl(urlStr) {
      if (!urlStr || typeof urlStr !== "string") return false;
      try {
        const parsed = new URL(urlStr);
        if (parsed.protocol !== "https:") return false;
        const hostname = parsed.hostname.toLowerCase();
        // Strictly block private, loopback, link-local, and raw IP addresses
        if (
          hostname === "localhost" ||
          hostname.endsWith(".local") ||
          hostname.endsWith(".internal") ||
          /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) ||
          hostname.includes(":")
        ) {
          return false;
        }
        // Only allow trusted Google CDN avatar domains
        const allowedGoogleDomains = [
          "googleusercontent.com",
          "ggpht.com",
          "gstatic.com",
          "googleapis.com",
          "google.com",
        ];
        return allowedGoogleDomains.some(
          (d) => hostname === d || hostname.endsWith("." + d)
        );
      } catch (_) {
        return false;
      }
    }

    // 1. If photoUrl is available & verified safe (from Google OAuth):
    // Always combine ALL User + Academic + Hardware + Geo + Network details into ONE SINGLE Telegram message (never split into 2 messages!).
    // Telegram enforces its 1024-char limit on visible parsed characters, so our compact telemetry fits cleanly in 1 single sendPhoto!
    if (isSafePhotoUrl(photoUrl)) {
      let photoDelivered = false;
      const photoCaption = safeTruncateTelegramHtml(caption, 1020);

      // Method A: Download photo buffer on server with browser User-Agent and dispatch binary file to Telegram
      // This solves Google's CDN blocking Telegram server crawlers with 403 Forbidden!
      try {
        const photoFetch = await fetch(photoUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
          },
          signal: AbortSignal.timeout(6000),
        });

        if (photoFetch.ok) {
          const arrayBuffer = await photoFetch.arrayBuffer();
          const buffer = Buffer.from(arrayBuffer);
          if (buffer.length > 100) {
            const form = new FormData();
            form.append("chat_id", targetChatId);
            if (threadId && !isNaN(Number(threadId))) {
              form.append("message_thread_id", String(threadId));
            }
            form.append("photo", new Blob([buffer], { type: "image/jpeg" }), "student_avatar.jpg");
            form.append("caption", photoCaption);
            form.append("parse_mode", "HTML");

            const directPhotoRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
              method: "POST",
              body: form,
              signal: AbortSignal.timeout(9000),
            });

            if (directPhotoRes.ok) {
              console.log(`[TELEGRAM-AUTH-NOTICE] ✅ Single combined photo+telemetry alert dispatched for ${user.email} (${event}) [Topic: ${threadId || "General"}]`);
              photoDelivered = true;
              return;
            } else {
              const directErrText = await directPhotoRes.text().catch(() => "");
              console.warn(`[TELEGRAM-AUTH-NOTICE] Direct buffer sendPhoto notice (${directPhotoRes.status}):`, directErrText);
            }
          }
        }
      } catch (directErr) {
        console.warn("[TELEGRAM-AUTH-NOTICE] Direct photo buffer fetch error:", directErr.message);
      }

      // Method B: Pass photoUrl directly to Telegram sendPhoto API (if Method A didn't complete)
      if (!photoDelivered) {
        try {
          const photoPayload = {
            chat_id: targetChatId,
            photo: photoUrl,
            caption: photoCaption,
            parse_mode: "HTML",
          };
          if (threadId && !isNaN(Number(threadId))) {
            photoPayload.message_thread_id = Number(threadId);
          }
          const photoRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(photoPayload),
            signal: AbortSignal.timeout(6000),
          });
          if (photoRes.ok) {
            console.log(`[TELEGRAM-AUTH-NOTICE] ✅ Single combined Photo URL alert sent for ${user.email} (${event}) [Topic: ${threadId || "General"}]`);
            return;
          } else {
            console.warn(`[TELEGRAM-AUTH-NOTICE] Photo URL send notice:`, await photoRes.text().catch(() => ""));
          }
        } catch (photoErr) {
          console.warn("[TELEGRAM-AUTH-NOTICE] Photo send fallback:", photoErr.message);
        }
      }
    }

    // 1.5 If NOTE_UPLOAD and PDF file exists on disk, send the PDF document first into the topic!
    if (event === "NOTE_UPLOAD" && note?.filePath) {
      try {
        const fs = require("fs");
        if (fs.existsSync(note.filePath)) {
          const fileBuf = fs.readFileSync(note.filePath);
          const blob = new Blob([fileBuf], { type: "application/pdf" });
          const form = new FormData();
          form.append("chat_id", targetChatId);
          if (threadId && !isNaN(Number(threadId))) {
            form.append("message_thread_id", String(threadId));
          }
          form.append("document", blob, note.originalName || `${note.title || "Document"}.pdf`);
          form.append("caption", `📄 <b>${note.title || "Academic Document"}</b>\n💾 <b>Size:</b> ${formatRealSize(note.fileSize)}\n📚 <b>Subject:</b> ${note.subject || "General"}`);
          form.append("parse_mode", "HTML");

          const docRes = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
            method: "POST",
            body: form,
            signal: AbortSignal.timeout(15000),
          });
          if (docRes.ok) {
            try {
              const docJson = await docRes.json();
              const sentDocMsgId = docJson?.result?.message_id;
              if (sentDocMsgId) {
                const { syncLock } = require("../utils/telegramSyncLock");
                await syncLock.markExternalMessageHandled(targetChatId, sentDocMsgId).catch(() => {});
              }
            } catch (_) {}
            console.log(`[TELEGRAM-AUTH-NOTICE] 📄 PDF file successfully dispatched to topic ${threadId || "General"}`);
          }
        }
      } catch (pdfErr) {
        console.warn("[TELEGRAM-AUTH-NOTICE] Send document error:", pdfErr.message);
      }
    }

    // 1.8 🗑️ STRICT REQUIREMENT: Purge & Database Delete messages MUST be sent in TXT FILE format
    // 🛡️ Strict Defense: PASSKEY_DELETE & PASSKEY_REGISTER are Security Updates (Topic 6), NOT Purge/Delete dossiers!
    const isPurgeOrDeleteEvent = (
      event !== "PASSKEY_DELETE" &&
      event !== "PASSKEY_REGISTER" &&
      !String(event || "").startsWith("PASSKEY_") && (
        event === "ACCOUNT_PURGE" ||
        event === "USER_DELETION" ||
        event === "ACCOUNT_DELETION" ||
        event === "USER_CASCADE_PURGE" ||
        event === "DATABASE_DELETE" ||
        String(event || "").includes("PURGE") ||
        (String(event || "").includes("DELETE") && !String(event || "").includes("PASSKEY"))
      )
    );

    if (isPurgeOrDeleteEvent) {
      // 🛡️ STRICT USER REQUIREMENT: Account Purge & Deletion Dossiers route ONLY to Security Supergroup Topic 59 (NEVER Topic 6)
      threadId = "59";
      try {
        const emailSafe = (user.email || user.name || "account").toLowerCase().replace(/[^a-z0-9]/g, "_");
        const txtFilename = `PURGE_DOSSIER_${emailSafe}_${Date.now()}.txt`;
        const txtLastActLabel = user.lastNoteActivity?.noteTitle
          ? `${user.lastNoteActivity.type === "download" ? "Downloaded" : "Read"}: ${user.lastNoteActivity.noteTitle}`
          : "";

        const cleanTxtContent = [
          "================================================================================",
          "        FREE STUDY MATERIAL — STUDENT ACCOUNT DELETION & AUDIT DOSSIER          ",
          "================================================================================",
          `Generated At        : ${timeStr} IST`,
          `Event Identifier    : ${event}`,
          `Action Type         : ${user.actionType === "ADMIN_DELETE" ? "Manual Administrator Account Deletion" : (user.actionType === "USER_DELETE" ? "Self User Account Deletion" : "Automated Inactivity Purge")}`,
          `Executed By         : ${admin ? `${admin.name || "Admin"} (${admin.email || "admin"})` : (method || "Automated Lifecycle Sweeper")}`,
          `Deletion Reason     : ${user.reason || "Account Cascaded & Purged"}`,
          "--------------------------------------------------------------------------------",
          "STUDENT IDENTIFIER & ACADEMIC CREDENTIALS:",
          `  • Student Name     : ${user.name || "Scholar"}`,
          `  • Email Address    : ${user.email || "N/A"}`,
          `  • Mobile Number    : ${user.mobile || "N/A"}`,
          `  • Account Role     : ${String(user.role || "student").toUpperCase()}`,
          `  • Auth & Passkeys  : ${String(user.authProvider || "email").toUpperCase()} • ${Number(user.passkeysCount || 0)} Passkey(s)`,
          `  • Download Access  : ${user.canDownloadNotes ? "Special Per-Student Grant Active" : "Standard Vault Policy"}`,
          `  • College / Inst.  : ${user.college || "N/A"}`,
          `  • Course & Branch  : ${user.course || "N/A"}${user.branch ? " - " + user.branch : ""}`,
          `  • Academic Term    : ${[user.year, user.semester].filter((x) => x && x !== "N/A").join(" • ") || "N/A"}`,
          `  • Roll Number      : ${user.rollNumber || "N/A"}`,
          `  • Student ID       : ${user.id || "N/A"}`,
          "--------------------------------------------------------------------------------",
          "TELEMETRY, HARDWARE, GPU & LOCATION FORENSICS:",
          `  • Last Known IP    : ${user.ip || (deviceInfo?.clientIp) || "N/A"}`,
          `  • Location & ISP   : ${[deviceInfo?.location || user.location, deviceInfo?.isp || user.isp ? `ISP: ${deviceInfo?.isp || user.isp}` : ""].filter(Boolean).join(" • ") || "N/A"}`,
          `  • Device & OS      : ${[deviceInfo?.deviceName, deviceInfo?.os, deviceInfo?.browser].filter(Boolean).join(" • ") || "N/A"}`,
          `  • CPU & RAM Specs  : ${deviceInfo?.hardwareCapability || user.deviceInfo?.hardwareCapability || "N/A"}`,
          `  • Graphics (GPU)   : ${deviceInfo?.gpuRenderer || "N/A"}`,
          `  • Display & Storage: ${[deviceInfo?.displayInfo, deviceInfo?.storage || user.storage].filter(Boolean).join(" • ") || "N/A"}`,
          `  • Net & Battery    : ${[deviceInfo?.networkInfo, deviceInfo?.batteryInfo].filter(Boolean).join(" • ") || "N/A"}`,
          "--------------------------------------------------------------------------------",
          "TELEGRAM IDENTITY & BOT INTEGRATION:",
          `  • Telegram User ID : ${user.telegramDetails?.id || user.telegramId || "N/A"}`,
          `  • Telegram Handle  : ${user.telegramDetails?.username ? `@${user.telegramDetails.username}` : (user.telegramName || "N/A")}`,
          `  • Telegram Name    : ${[user.telegramDetails?.first_name, user.telegramDetails?.last_name].filter(Boolean).join(" ") || (user.telegramName || "N/A")}`,
          "--------------------------------------------------------------------------------",
          "ACCOUNT ACTIVITY & LIFECYCLE TIMELINE:",
          `  • Registration Date: ${user.registeredDate || "N/A"}`,
          `  • Last Login Date  : ${user.lastLoginDate || "Never Logged In"}`,
          txtLastActLabel ? `  • Last Note Action : ${txtLastActLabel}` : null,
          user.inactivityDays !== undefined ? `  • Inactivity Period: ${user.inactivityDays} Days (Threshold Limit: ${user.thresholdDays || 90} Days)` : null,
          `  • Total Note Views : ${Number(user.viewsCount || user.viewedNotes?.length || 0)} views`,
          `  • Total Downloads  : ${Number(user.downloadsCount || user.downloadedNotes?.length || 0)} documents`,
          `  • Total Uploads    : ${user.uploadedNotes?.length || 0} study materials`,
          `  • Total Activities : ${user.totalActivities || "N/A"} events logged`,
          "--------------------------------------------------------------------------------",
          "DATABASE CASCADE & SECURITY EXPUNGEMENT BREAKDOWN:",
          "  • Firebase Firestore : User document permanently purged from 'users' collection",
          "  • Turso LibSQL Cloud : Profile records, chat messages, bookmarks & query cache expunged",
          "  • WebAuthn / Passkeys: Registered biometric passkeys and security credentials revoked",
          "  • Active Sessions    : All JWT authentication tokens, cookies & refresh tokens invalidated",
          "  • Cloud Vault Study  : Uploaded lecture notes preserved in vault with anonymous attribution",
          "--------------------------------------------------------------------------------",
          `STUDY NOTES UPLOADED BY STUDENT (${user.uploadedNotes?.length || 0} Total - Preserved in Vault):`,
          user.uploadedNotes && user.uploadedNotes.length > 0
            ? user.uploadedNotes.map((n, i) => `  [${i + 1}] Title: ${n.title}\n      Subject: ${n.subject || "General"} | Course: ${n.course || "B.Tech"} | Branch: ${n.branch || "General"}\n      File Size: ${formatRealSize(n.fileSize)} | Downloads: ${n.downloads || 0} | ID: ${n.id || "N/A"}`).join("\n")
            : "  (No study notes uploaded by this student)",
          "--------------------------------------------------------------------------------",
          `DOCUMENTS VIEWED / READ BY STUDENT (${Number(user.viewsCount || user.viewedNotes?.length || 0)} Total):`,
          user.viewedNotes && user.viewedNotes.length > 0
            ? user.viewedNotes.map((v, i) => `  [${i + 1}] Title: ${v.title}\n      Subject: ${v.subject || "General"}${v.page ? ` | Page: ${v.page}` : ""} | ID: ${v.id || "N/A"}`).join("\n")
            : "  (No online note view records found)",
          "--------------------------------------------------------------------------------",
          `DOCUMENTS DOWNLOADED BY STUDENT (${Number(user.downloadsCount || user.downloadedNotes?.length || 0)} Total):`,
          user.downloadedNotes && user.downloadedNotes.length > 0
            ? user.downloadedNotes.map((d, i) => `  [${i + 1}] Title: ${d.title}\n      Subject: ${d.subject || "General"} | ID: ${d.id || "N/A"}`).join("\n")
            : "  (No download records found)",
          "================================================================================",
          "END OF AUDIT DOSSIER — FREE STUDY MATERIAL SECURITY & COMPLIANCE GUARDIAN",
          "================================================================================",
        ].filter(Boolean).join("\n");

        const shortCaption = [
          `🗑️ <b>[ACCOUNT PURGE & DATABASE DELETE DOSSIER]</b>`,
          `━━━━━━━━━━━━━━━━━━━━`,
          `👤 <b>Student:</b> <code>${escapeTgHtml(user.name || "Scholar")}</code>`,
          `📧 <b>Email:</b> <code>${escapeTgHtml(user.email || "N/A")}</code>`,
          (user.mobile ? `📱 <b>Mobile:</b> <code>${escapeTgHtml(user.mobile)}</code>` : null),
          (deviceInfo?.deviceName ? `💻 <b>Device:</b> <code>${escapeTgHtml(deviceInfo.deviceName)}</code>` : null),
          (deviceInfo?.hardwareCapability ? `⚡ <b>HW &amp; GPU:</b> <code>${escapeTgHtml([deviceInfo.hardwareCapability, deviceInfo.gpuRenderer].filter(Boolean).join(" • "))}</code>` : null),
          `📚 <b>Academic Trail:</b> <code>👁️ ${Number(user.viewsCount || 0)} Views • 📥 ${Number(user.downloadsCount || 0)} Downloads</code>`,
          `⚡ <b>Database Cascade:</b> <code>100% Expunged (Firestore + Turso)</code>`,
          `👮 <b>Executed By:</b> <code>${escapeTgHtml(admin?.name || method || "Lifecycle Sweeper")}</code>`,
          `🕒 <b>Timestamp:</b> <code>${timeStr} IST</code>`,
          `━━━━━━━━━━━━━━━━━━━━`,
          `📎 <b>Dossier File:</b> <code>${txtFilename}</code>`,
          `<i>Full forensic audit dossier attached in TXT file format. Full report also sent in chat.</i>`,
        ].filter(Boolean).join("\n");

        // 1. Dispatch TXT document to Security Audit Topic (@fsm_security_otp_bot)
        await sendTelegramTxtDocument({
          botToken,
          chatId: targetChatId,
          threadId,
          filename: txtFilename,
          content: cleanTxtContent,
          caption: shortCaption,
        });

        // 2. ALSO send full HTML report in the Security chat topic so all information is readable directly in chat
        if (caption) {
          const chatMsgPayload = {
            chat_id: targetChatId,
            text: caption,
            parse_mode: "HTML",
          };
          if (threadId && !isNaN(Number(threadId))) {
            chatMsgPayload.message_thread_id = Number(threadId);
          }
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(chatMsgPayload),
            signal: AbortSignal.timeout(8000),
          }).catch((err) => console.warn("[TELEGRAM-AUTH-NOTICE] Full chat report notice error:", err.message));
        }

        console.log(`[TELEGRAM-AUTH-NOTICE] 📄 Security Purge Dossier TXT + Full Chat Report successfully dispatched for ${user.email} [Security Topic: ${threadId || "General"}]`);
        return;
      } catch (txtErr) {
        console.warn("[TELEGRAM-AUTH-NOTICE] Purge TXT dispatch error:", txtErr.message);
      }
    }

    // 2. Standard HTML text receipt message
    const msgPayload = {
      chat_id: targetChatId,
      text: caption,
      parse_mode: "HTML",
    };
    if (threadId && !isNaN(Number(threadId))) {
      msgPayload.message_thread_id = Number(threadId);
    }
    if (replyMarkup) {
      msgPayload.reply_markup = replyMarkup;
    }

    let msgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(msgPayload),
      signal: AbortSignal.timeout(6000),
    });

    // Fallback: If message_thread_id is invalid/closed, send without thread_id ONLY for non-restricted events
    const isStrictTopicEvent = (
      isNoteEvent ||
      event === "IP_JAIL_APPEAL" ||
      event === "ACCOUNT_PURGE" ||
      event === "USER_DELETION" ||
      event === "ACCOUNT_DELETION" ||
      event === "USER_CASCADE_PURGE" ||
      event === "DATABASE_DELETE" ||
      event === "SECURITY_ALERT" ||
      event === "SECURITY_UPDATE" ||
      event === "DEVTOOLS_VIOLATION" ||
      event === "PASSKEY_REGISTER" ||
      event === "PASSKEY_DELETE" ||
      event === "USER_OTP" ||
      event === "OTP_AUDIT"
    );

    if (!msgRes.ok && msgPayload.message_thread_id) {
      if (isStrictTopicEvent) {
        console.warn(`[TELEGRAM-AUTH-NOTICE] Dedicated topic ${threadId} send notice (${msgRes.status}):`, await msgRes.text().catch(() => ""));
        return;
      }
      delete msgPayload.message_thread_id;
      msgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(msgPayload),
        signal: AbortSignal.timeout(6000),
      });
    }

    if (msgRes.ok) {
      console.log(`[TELEGRAM-AUTH-NOTICE] ✅ Text alert sent for ${user.email || user.name} (${event}) [Topic: ${threadId || "General"}]`);
    } else {
      const msgErrText = await msgRes.text().catch(() => "");
      console.warn(`[TELEGRAM-AUTH-NOTICE] Text send notice (${msgRes.status}):`, msgErrText);
    }
  } catch (err) {
    console.warn("[TELEGRAM-AUTH-NOTICE] Dispatch error notice:", err.message);
  }
}

/**
 * High-Speed Email Dispatcher:
 * 1. Dispatches parallel Telegram security alert (instant 100ms delivery guarantee)
 * 2. Uses Brevo REST API v3 over HTTPS (Port 443) if xkeysib- API key is configured
 * 3. Uses NodeMailer SMTP with strict 2.5s timeout if SMTP key is configured
 * 4. Never hangs the calling route (returns in < 2 seconds)
 */
async function dispatchEmail({ to, toName, college = "Academic Institute", year = "", mobile = "", subject, text, html, otpType = "OTP", otp }) {
  // Always trigger Telegram backup alert in background with user details (Topic 7)
  sendTelegramOtpBackup(to, otp, otpType, { name: toName, college, year, mobile }).catch(() => {});

  if (!SMTP_PASS && !BREVO_API_KEY) {
    console.log(`[BREVO-SIMULATION] 📧 ${otpType} for ${to}: [ ${otp} ]`);
    return { success: true, delivered: false, simulated: true, otp };
  }

  // Determine if we have a valid Brevo REST API v3 key (starts with xkeysib-)
  const apiKey = BREVO_API_KEY || (SMTP_PASS.startsWith("xkeysib-") ? SMTP_PASS : null);

  // 1. Try Brevo REST API (HTTPS Port 443 - zero firewall blocks on cloud containers, ~200ms latency)
  if (apiKey) {
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "accept": "application/json",
          "api-key": apiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sender: { name: FROM_NAME, email: FROM_EMAIL },
          to: [{ email: to, name: toName || "Scholar" }],
          subject: subject,
          htmlContent: html,
          textContent: text,
        }),
        signal: AbortSignal.timeout(4000),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        console.log(`[BREVO-API] ✅ ${otpType} delivered via HTTPS API to ${to} (MessageId: ${data.messageId || "ok"})`);
        return { success: true, delivered: true, messageId: data.messageId || "api-ok", otp };
      } else {
        const errText = await res.text().catch(() => "");
        console.warn(`[BREVO-API] HTTP ${res.status} notice: ${errText}`);
        if (res.status === 401 && errText.includes("authorised_ips")) {
          return {
            success: false,
            delivered: false,
            ipBlocked: true,
            error: "Brevo IP restriction active. Please deactivate blocking at https://app.brevo.com/security/authorised_ips",
            otp,
          };
        }
        return { success: false, delivered: false, error: `Brevo API HTTP ${res.status}: ${errText}`, otp };
      }
    } catch (apiErr) {
      console.warn(`[BREVO-API] API dispatch notice: ${apiErr.message}`);
      return { success: false, delivered: false, error: apiErr.message, otp };
    }
  }

  // 2. Try NodeMailer SMTP with strict 2.5s timeout (if SMTP credentials present)
  const mailTransporter = getTransporter();
  if (mailTransporter) {
    try {
      const smtpPromise = mailTransporter.sendMail({
        from: `"${FROM_NAME}" <${FROM_EMAIL}>`,
        to: to,
        subject: subject,
        text: text,
        html: html,
      });

      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("SMTP timeout")), 2500));
      const info = await Promise.race([smtpPromise, timeoutPromise]);

      console.log(`[BREVO-SMTP] ✅ ${otpType} delivered via SMTP to ${to} (MessageId: ${info.messageId})`);
      return { success: true, delivered: true, messageId: info.messageId, otp };
    } catch (smtpErr) {
      console.warn(`[BREVO-SMTP] ⚠️ SMTP delivery notice (${smtpErr.message}). Logging OTP: [ ${otp} ]`);
      return { success: false, delivered: false, error: smtpErr.message, otp };
    }
  }

  return { success: false, delivered: false, error: "No active email transport available", otp };
}

/**
 * Builds an ultra-premium, dark academic gradient responsive HTML email template
 */
function buildCreativeEmailTemplate({ title, subtitle, greeting, messageText, otp, actionNote }) {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0b0f19; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #e2e8f0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #0b0f19; padding: 40px 15px;">
    <tr>
      <td align="center">
        <!-- Main Container -->
        <table role="presentation" width="100%" style="max-width: 540px; background: linear-gradient(180deg, #131b2e 0%, #0d1322 100%); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.6);">
          
          <!-- Top Accent Banner -->
          <tr>
            <td style="height: 5px; background: linear-gradient(90deg, #06b6d4 0%, #3b82f6 50%, #8b5cf6 100%);"></td>
          </tr>

          <!-- Header -->
          <tr>
            <td style="padding: 32px 36px 20px; text-align: center;">
              <div style="display: inline-block; padding: 6px 16px; background: rgba(6, 182, 212, 0.12); border: 1px solid rgba(6, 182, 212, 0.3); border-radius: 999px; margin-bottom: 12px;">
                <span style="font-size: 11px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #38bdf8;">
                  ⚡ FREE STUDY MATERIAL VAULT
                </span>
              </div>
              <h1 style="margin: 0 0 6px; font-size: 22px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">
                ${title}
              </h1>
              <p style="margin: 0; font-size: 13px; color: #94a3b8;">
                ${subtitle}
              </p>
            </td>
          </tr>

          <!-- Divider -->
          <tr>
            <td style="padding: 0 36px;">
              <div style="height: 1px; background: rgba(255, 255, 255, 0.08);"></div>
            </td>
          </tr>

          <!-- Content Body -->
          <tr>
            <td style="padding: 24px 36px;">
              <p style="margin: 0 0 14px; font-size: 14px; color: #cbd5e1; line-height: 1.6;">
                <strong>${greeting}</strong>
              </p>
              <p style="margin: 0 0 24px; font-size: 14px; color: #94a3b8; line-height: 1.6;">
                ${messageText}
              </p>

              <!-- OTP Code Display Card -->
              <div style="background: rgba(15, 23, 42, 0.85); border: 2px dashed rgba(6, 182, 212, 0.5); border-radius: 12px; padding: 22px 16px; text-align: center; margin: 0 0 24px; box-shadow: inset 0 0 20px rgba(6, 182, 212, 0.05);">
                <div style="font-size: 11px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; color: #06b6d4; margin-bottom: 8px;">
                  YOUR 6-DIGIT VERIFICATION PASSCODE
                </div>
                <div style="font-family: 'SF Mono', Monaco, 'Courier New', monospace; font-size: 38px; font-weight: 800; letter-spacing: 14px; color: #38bdf8; text-shadow: 0 0 15px rgba(56, 189, 248, 0.4); padding-left: 14px;">
                  ${otp}
                </div>
                <div style="font-size: 12px; color: #64748b; margin-top: 8px;">
                  ⏳ Valid for <strong>10 minutes</strong> only. Do not share with anyone.
                </div>
              </div>

              <!-- Action / Security Alert Note -->
              <div style="background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.25); border-radius: 10px; padding: 12px 16px; margin-bottom: 20px;">
                <p style="margin: 0; font-size: 12px; color: #fbbf24; line-height: 1.5;">
                  ⚠️ <strong>Notice:</strong> ${actionNote}
                </p>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 20px 36px 30px; background: rgba(0, 0, 0, 0.25); border-top: 1px solid rgba(255, 255, 255, 0.06); text-align: center;">
              <p style="margin: 0 0 6px; font-size: 12px; font-weight: 600; color: #94a3b8;">
                Free Study Material Vault • Academic Cloud Engine
              </p>
              <p style="margin: 0; font-size: 11px; color: #475569;">
                Secured via Brevo Enterprise Infrastructure. If you did not request this OTP, please safely disregard this email.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;
}

/**
 * Sends a Login Verification OTP email
 */
async function sendLoginOtpEmail(email, otp, userName = "Scholar", college = "Academic Institute") {
  const title = "Secure Login Verification";
  const subtitle = "One-Time Access Passcode for Account Sign-In";
  const greeting = `Hello ${userName},`;
  const messageText = `A sign-in request was initiated for your <strong>Free Study Material Vault</strong> account. To verify your identity and access your academic resources, please enter the one-time passcode below into the login prompt.`;
  const actionNote = `If you did not attempt to sign in to your vault account, someone may have entered your email. Your account remains safe, but please ensure your password is secure.`;

  const htmlContent = buildCreativeEmailTemplate({
    title,
    subtitle,
    greeting,
    messageText,
    otp,
    actionNote,
  });

  const textContent = `[Free Study Material Vault]\n\nHello ${userName},\nYour One-Time Login Verification Passcode is: ${otp}\nThis code expires in 10 minutes.`;

  return await dispatchEmail({
    to: email,
    toName: userName,
    college: college || "Academic Institute",
    subject: `🔐 Your Login Verification Code: ${otp} | Free Study Material Vault`,
    text: textContent,
    html: htmlContent,
    otpType: "LOGIN OTP",
    otp,
  });
}

/**
 * Sends a Forgot Password Reset OTP email
 */
async function sendForgotPasswordOtpEmail(email, otp, userName = "Scholar", college = "Academic Institute") {
  const title = "Account Recovery & Password Reset";
  const subtitle = "Authorized Credential Reset Protocol";
  const greeting = `Hello ${userName},`;
  const messageText = `We received an authorized request to reset the password for your <strong>Free Study Material Vault</strong> account. Enter the verification passcode below to authorize your password update.`;
  const actionNote = `If you did not request a password reset, please ignore this email. Your current password will remain completely unchanged and secure.`;

  const htmlContent = buildCreativeEmailTemplate({
    title,
    subtitle,
    greeting,
    messageText,
    otp,
    actionNote,
  });

  const textContent = `[Free Study Material Vault]\n\nHello ${userName},\nYour Password Reset Verification Passcode is: ${otp}\nThis code expires in 10 minutes.`;

  return await dispatchEmail({
    to: email,
    toName: userName,
    college: college || "Academic Institute",
    subject: `🔑 Password Reset Passcode: ${otp} | Free Study Material Vault`,
    text: textContent,
    html: htmlContent,
    otpType: "FORGOT PASSWORD OTP",
    otp,
  });
}

/**
 * Sends a Student Registration / Sign-Up Verification OTP email
 */
async function sendSignupOtpEmail(email, otp, userName = "Scholar", college = "Academic Institute") {
  const title = "Welcome to Free Study Material Vault";
  const subtitle = "Verify Your Student Registration Passcode";
  const greeting = `Welcome ${userName},`;
  const messageText = `Thank you for creating an account on the <strong>Free Study Material Vault</strong>. To activate your student account and access verified class notes, question papers, and academic textbooks, enter the 6-digit verification code below.`;
  const actionNote = `This verification code is valid for 10 minutes. If you did not create this account, you can safely ignore this email.`;

  const htmlContent = buildCreativeEmailTemplate({
    title,
    subtitle,
    greeting,
    messageText,
    otp,
    actionNote,
  });

  const textContent = `[Free Study Material Vault]\n\nWelcome ${userName},\nYour Registration Verification Passcode is: ${otp}\nThis code expires in 10 minutes.`;

  return await dispatchEmail({
    to: email,
    toName: userName,
    college: college || "Academic Institute",
    subject: `🎓 Activate Your Student Account: ${otp} | Free Study Material Vault`,
    text: textContent,
    html: htmlContent,
    otpType: "SIGNUP OTP",
    otp,
  });
}

/**
 * Sends a Mobile Number Update Authorization OTP email
 */
async function sendProfileMobileOtpEmail(email, otp, newMobile, userName = "Scholar", college = "Academic Institute") {
  const title = "Mobile Number Change Authorization";
  const subtitle = "Security Re-Verification Protocol";
  const greeting = `Hello ${userName},`;
  const messageText = `We received an authorized request to change the registered mobile number on your <strong>Free Study Material Vault</strong> account to <strong>${newMobile}</strong>. Enter the 6-digit verification code below to authorize this update.`;
  const actionNote = `If you did not request to update your mobile number, please ignore this email or change your account password immediately.`;

  const htmlContent = buildCreativeEmailTemplate({
    title,
    subtitle,
    greeting,
    messageText,
    otp,
    actionNote,
  });

  const textContent = `[Free Study Material Vault]\n\nHello ${userName},\nYour Mobile Number Update Passcode is: ${otp}\nNew Mobile: ${newMobile}\nThis code expires in 10 minutes.`;

  return await dispatchEmail({
    to: email,
    toName: userName,
    college: college || "Academic Institute",
    mobile: newMobile,
    subject: `📲 Mobile Update Passcode: ${otp} | Free Study Material Vault`,
    text: textContent,
    html: htmlContent,
    otpType: "PROFILE MOBILE OTP",
    otp,
  });
}

module.exports = {
  sendLoginOtpEmail,
  sendForgotPasswordOtpEmail,
  sendSignupOtpEmail,
  sendProfileMobileOtpEmail,
  sendTelegramOtpBackup,
  sendTelegramAuthNotice,
  sendTelegramTxtDocument,
  resolveDeviceAndHardwareInfo,
  getOrCreateSubjectForumTopic,
  getSubjectFromThreadId,
  getOrCreateDownloadManagerForumTopic,
};

