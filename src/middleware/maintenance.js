const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { JWT_SECRET } = require("./auth");

function safeSecretEqual(supplied, expected) {
  if (!supplied || !expected || typeof supplied !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Shared live maintenance state (initialized from techSettings + periodic DB self-sync)
let maintenanceConfig = {
  active: false,
  title: "Scheduled System Upgrade in Progress",
  message:
    "We are currently performing scheduled platform upgrades to optimize performance, cloud CDN caching, and security. Free Study Material will be back online shortly!",
  estimatedEnd: "",
  bypassKey: (process.env.MAINTENANCE_BYPASS_KEY || process.env.ADMIN_BYPASS_KEY || "").trim(),
  expiresAt: null,
};

// Lightweight periodic DB self-sync (every 15s) so any node that missed a cluster broadcast self-heals automatically
let lastDbSyncAt = 0;
let dbSyncInFlight = false;
const DB_SYNC_INTERVAL_MS = 15000;

async function syncMaintenanceStateFromStore() {
  if (dbSyncInFlight) return;
  const now = Date.now();
  if (now - lastDbSyncAt < DB_SYNC_INTERVAL_MS) return;
  dbSyncInFlight = true;
  lastDbSyncAt = now;
  try {
    let saved = null;
    try {
      const { getSettingFromTurso } = require("../services/tursoService");
      saved = await getSettingFromTurso("tech_controls");
    } catch (_) {}
    if (!saved) {
      try {
        const { db } = require("../firebase");
        if (db) {
          const doc = await db.collection("settings").doc("tech_controls").get();
          if (doc && doc.exists) saved = doc.data();
        }
      } catch (_) {}
    }
    if (saved && typeof saved === "object" && saved.maintenanceMode !== undefined) {
      updateMaintenanceConfig({
        active: Boolean(saved.maintenanceMode),
        title: saved.maintenanceTitle || maintenanceConfig.title,
        message: saved.maintenanceMessage || maintenanceConfig.message,
        estimatedEnd: saved.maintenanceEstimatedEnd !== undefined ? saved.maintenanceEstimatedEnd : maintenanceConfig.estimatedEnd,
        bypassKey: (saved.maintenanceBypassKey || process.env.MAINTENANCE_BYPASS_KEY || process.env.ADMIN_BYPASS_KEY || "").trim(),
      });
    }
  } catch (_) {
  } finally {
    dbSyncInFlight = false;
  }
}

// Background self-heal timer (unref so it never blocks graceful shutdown or unit tests)
const selfSyncTimer = setInterval(() => {
  syncMaintenanceStateFromStore().catch(() => {});
}, DB_SYNC_INTERVAL_MS);
if (typeof selfSyncTimer.unref === "function") {
  selfSyncTimer.unref();
}

/**
 * Checks whether maintenance is actively enforcing access pause
 */
function isMaintenanceActive() {
  // Opportunistically trigger background DB refresh if stale (>15s)
  if (Date.now() - lastDbSyncAt >= DB_SYNC_INTERVAL_MS && !dbSyncInFlight) {
    syncMaintenanceStateFromStore().catch(() => {});
  }

  if (maintenanceConfig.active === true) {
    // If an auto-expiration timer was set, check if it expired
    if (maintenanceConfig.expiresAt && Date.now() > maintenanceConfig.expiresAt) {
      maintenanceConfig.active = false;
      maintenanceConfig.expiresAt = null;
      return false;
    }
    return true;
  }

  // Auto-Curfew Mode: Only active if Admin explicitly configured "auto_curfew"
  if (maintenanceConfig.estimatedEnd === "auto_curfew") {
    const now = new Date();
    const utcHours = now.getUTCHours();
    const utcMinutes = now.getUTCMinutes();
    const istMinutesTotal = utcHours * 60 + utcMinutes + 330;
    const istHour = Math.floor((istMinutesTotal / 60) % 24);
    if (istHour >= 1 && istHour < 5) {
      return true;
    }
  }

  return false;
}

/**
 * Updates in-memory maintenance configuration (called when admin toggles setting or cluster sync arrives)
 */
function updateMaintenanceConfig(config = {}) {
  let expiresAt = null;
  if (config.estimatedEnd === "15 minutes") expiresAt = Date.now() + 15 * 60 * 1000;
  else if (config.estimatedEnd === "30 minutes") expiresAt = Date.now() + 30 * 60 * 1000;
  else if (config.estimatedEnd === "1 hour") expiresAt = Date.now() + 60 * 60 * 1000;
  else if (config.estimatedEnd === "2 hours") expiresAt = Date.now() + 120 * 60 * 1000;

  // Reset expiry if maintenance was turned off
  const nextActive = config.active !== undefined ? Boolean(config.active) : maintenanceConfig.active;
  const resolvedExpiresAt = !nextActive
    ? null
    : expiresAt !== null
      ? expiresAt
      : config.estimatedEnd !== undefined
        ? null
        : maintenanceConfig.expiresAt;

  maintenanceConfig = {
    ...maintenanceConfig,
    ...config,
    active: nextActive,
    expiresAt: resolvedExpiresAt,
  };
  lastDbSyncAt = Date.now();
  return maintenanceConfig;
}

function getMaintenanceConfig() {
  return maintenanceConfig;
}

/**
 * Sends a canonical HTTP 503 Maintenance response with explicit X-FSM-Maintenance header
 * so Cloudflare Pages Proxy & Edge Worker NEVER treat it as a dead origin or fail over to another node.
 */
function sendMaintenance503(res, customMessage = null) {
  res.setHeader("X-FSM-Maintenance", "1");
  res.setHeader("X-Maintenance-Mode", "active");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  return res.status(503).json({
    success: false,
    maintenance: true,
    maintenanceMode: true,
    title: maintenanceConfig.title,
    message: customMessage || maintenanceConfig.message,
    estimatedEnd: maintenanceConfig.estimatedEnd || null,
  });
}

/**
 * Checks if the requesting user has a valid admin session
 */
function isUserAdmin(req) {
  try {
    const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
    const candidates = [
      req.headers["authorization"]?.replace(/^Bearer\s+/i, "").trim(),
      req.cookies?.fsm_admin_token,
      req.cookies?.admin_token,
      req.cookies?.fsm_token,
      req.cookies?.token,
      req.cookies?.vault_token,
      req.query?.token,
    ].filter((t) => t && t !== "null" && t !== "undefined");

    for (const token of candidates) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
        if (
          decoded.role === "admin" ||
          decoded.role === "half_admin" ||
          decoded.role === "sub_admin" ||
          decoded.isMainAdmin ||
          decoded.isMasterAdmin ||
          Boolean(adminEmail && decoded.email && decoded.email.toLowerCase().trim() === adminEmail)
        ) {
          return true;
        }
      } catch (_) {}
    }
  } catch {}

  // Check URL query or header bypass key (constant-time, requires explicitly configured env secret)
  const queryBypass = req.query?.admin_bypass || req.query?.bypass;
  const headerBypass = req.headers["x-admin-bypass"];
  if (
    maintenanceConfig.bypassKey &&
    (safeSecretEqual(queryBypass, maintenanceConfig.bypassKey) || safeSecretEqual(headerBypass, maintenanceConfig.bypassKey))
  ) {
    return true;
  }

  return false;
}

/**
 * Maintenance Mode Middleware:
 * Allows website to remain 100% hosted while temporarily closing public access.
 * Admins retain full access; PDF streams, student login, and all non-admin APIs are strictly locked down.
 */
function checkMaintenanceMode(req, res, next) {
  if (!isMaintenanceActive()) {
    return next();
  }

  // 1. Always allow health checks & ping routes
  if (req.path === "/health" || req.path === "/api/health") {
    return next();
  }

  // 2. Always allow public static assets (CSS, JS, images, fonts)
  if (
    req.path.startsWith("/assets/") ||
    req.path.endsWith(".js") ||
    req.path.endsWith(".css") ||
    req.path.endsWith(".png") ||
    req.path.endsWith(".jpg") ||
    req.path.endsWith(".svg") ||
    req.path.endsWith(".ico") ||
    req.path.endsWith(".woff2") ||
    req.path.endsWith(".woff")
  ) {
    return next();
  }

  // 3. Always allow live tech-flags check, maintenance status, security defense & help desk
  // NOTE: /api/notes/*/stream and *.pdf are INTENTIONALLY NOT whitelisted — strictly locked down for non-admins!
  if (
    req.path === "/api/admin/tech-flags" ||
    req.path === "/api/admin/maintenance/status" ||
    req.path.startsWith("/api/help") ||
    req.path.startsWith("/api/security")
  ) {
    return next();
  }

  // 4. Allow admin login & authentication verification routes (individual auth handlers strictly reject non-admin students with 503!)
  if (
    req.path === "/api/auth/login" ||
    req.path === "/api/auth/verify" ||
    req.path === "/api/auth/logout" ||
    req.path === "/api/auth/google" ||
    req.path === "/api/auth/google-login" ||
    req.path === "/api/auth/login-request-otp" ||
    req.path === "/api/auth/login-verify-otp" ||
    req.path === "/api/auth/passkey/login-options" ||
    req.path === "/api/auth/passkey/login-verify" ||
    req.path.startsWith("/api/admin/")
  ) {
    return next();
  }

  // 5. If user is an Admin, allow full seamless access!
  if (isUserAdmin(req)) {
    res.setHeader("X-Maintenance-Mode", "admin-bypass");
    return next();
  }

  // 6. For API calls by non-admins, return HTTP 503 with canonical maintenance headers
  if (req.path.startsWith("/api/")) {
    return sendMaintenance503(res);
  }

  // 7. For direct browser HTML navigation, let index.html load so React can render the rich Maintenance UI
  return next();
}

module.exports = {
  checkMaintenanceMode,
  updateMaintenanceConfig,
  getMaintenanceConfig,
  isMaintenanceActive,
  sendMaintenance503,
  syncMaintenanceStateFromStore,
};
