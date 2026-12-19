/**
 * 🚀 Standalone Telegram Mini App (WebApp) Auth & Status Router
 * Completely separated from `src/routes/auth.js` and `securityBotService.js`.
 *
 * - GET  /api/telegram-app/status : Safe Mini App bot configuration status
 * - POST /api/telegram-app/auth   : HMAC-SHA256 verification of `Telegram.WebApp.initData`
 */
const express = require("express");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { db } = require("../firebase");
const { JWT_SECRET, setAuthCookie, authenticateToken } = require("../middleware/auth");
const { decryptUserObject } = require("../utils/cryptoVault");
const {
  getMiniAppBotToken,
  isBotEnabled,
  setBotEnabled,
  loadBotEnabledSetting,
  isPollerRunning,
  isBotAdminUser,
} = require("../services/telegramMiniAppBotService");

const router = express.Router();

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

router.get("/status", async (_req, res) => {
  await loadBotEnabledSetting().catch(() => {});
  res.json({
    success: true,
    configured: Boolean(getMiniAppBotToken()),
    enabled: isBotEnabled(),
    pollerRunning: isPollerRunning(),
  });
});

router.post("/toggle", authenticateToken, async (req, res) => {
  if (!isBotAdminUser(req.user)) {
    return res.status(403).json({ success: false, message: "Admin access required." });
  }
  try {
    const desired = typeof req.body?.enabled === "boolean" ? req.body.enabled : !isBotEnabled();
    const nextState = await setBotEnabled(desired, req.user?.email || req.user?.id || "admin");
    return res.json({
      success: true,
      enabled: nextState,
      message: nextState ? "Telegram Study Bot turned ON." : "Telegram Study Bot turned OFF.",
    });
  } catch (err) {
    console.error("[MINI-APP-TOGGLE] Error:", err?.message || err);
    return res.status(500).json({ success: false, message: "Failed to toggle bot state." });
  }
});

router.post("/auth", async (req, res) => {
  try {
    const rawInitData = String(req.body?.initData || "").trim();
    if (!rawInitData || rawInitData.length > 8192) {
      return res.status(400).json({ success: false, message: "Missing or invalid Telegram initData." });
    }

    const botToken = getMiniAppBotToken();
    if (!botToken) {
      return res.status(503).json({ success: false, message: "TELEGRAM_MINI_APP_BOT_TOKEN is not configured." });
    }

    const params = new URLSearchParams(rawInitData);
    const receivedHash = String(params.get("hash") || "").trim().toLowerCase();
    const authDate = Number(params.get("auth_date") || 0);
    if (!receivedHash || !/^[a-f0-9]{64}$/.test(receivedHash)) {
      return res.status(401).json({ success: false, message: "Invalid Telegram signature format." });
    }
    if (!Number.isFinite(authDate) || Math.floor(Date.now() / 1000) - authDate > 86400) {
      return res.status(401).json({ success: false, message: "Telegram Mini App session expired. Please reopen from bot." });
    }

    const entries = [];
    for (const [k, v] of params.entries()) {
      if (k !== "hash") entries.push(`${k}=${v}`);
    }
    entries.sort();
    const dataCheckString = entries.join("\n");

    const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
    const expectedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(receivedHash, "hex"), Buffer.from(expectedHash, "hex"))) {
      return res.status(401).json({ success: false, message: "Invalid Telegram Mini App signature." });
    }

    let tgUser = null;
    try {
      const userJson = params.get("user");
      if (userJson) tgUser = JSON.parse(userJson);
    } catch (_) {}

    if (!tgUser || !tgUser.id) {
      return res.status(400).json({ success: false, message: "Telegram user payload missing." });
    }

    const tgIdStr = String(tgUser.id);
    let matchedUser = null;
    if (db) {
      const snap = await db.collection("users").where("telegramChatId", "==", tgIdStr).limit(1).get();
      if (!snap.empty) {
        const doc = snap.docs[0];
        const raw = doc.data() || {};
        const dec = decryptUserObject(raw) || raw;
        matchedUser = { id: doc.id, ...dec };
      }
    }

    if (!matchedUser) {
      return res.json({
        success: true,
        linked: false,
        telegramUser: {
          id: tgIdStr,
          firstName: String(tgUser.first_name || "").slice(0, 60),
          username: String(tgUser.username || "").slice(0, 60),
        },
      });
    }

    if (matchedUser.isBlocked) {
      return res.status(403).json({
        success: false,
        isBlocked: true,
        message: matchedUser.blockedReason || "Account blocked by Administrator.",
      });
    }

    const sessionId = crypto.randomUUID ? crypto.randomUUID() : `sid_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
    const payload = {
      id: matchedUser.id,
      sid: sessionId,
      email: matchedUser.email || "",
      name: matchedUser.name || tgUser.first_name || "Student",
      role: matchedUser.role || "student",
      college: matchedUser.college || "",
      mobile: matchedUser.mobile || "",
      year: matchedUser.year || "",
      hasPasskey: Boolean(matchedUser.hasPasskey),
      authProvider: "telegram-webapp",
      permissions: matchedUser.permissions || [],
      v: Number(matchedUser.tokenVersion || 1),
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, req, token);

    return res.json({
      success: true,
      linked: true,
      token,
      user: payload,
    });
  } catch (err) {
    console.error("[MINI-APP-AUTH] Error:", err?.message || err);
    return res.status(500).json({ success: false, message: "Telegram Mini App authentication failed." });
  }
});

module.exports = router;
