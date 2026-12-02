const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const net = require("node:net");
const { JWT_SECRET } = require("./auth");

function safeSecretEqual(supplied, expected) {
  if (!supplied || !expected || typeof supplied !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cleanIpString(raw) {
  if (!raw || typeof raw !== "string") return "";
  let clean = raw.trim().replace(/^::ffff:/, "");
  // If bracketed IPv6 with optional port e.g. [2001:db8::1]:8080 or [::1]
  if (clean.startsWith("[") && clean.includes("]")) {
    const end = clean.indexOf("]");
    return clean.slice(1, end).trim();
  }
  // If IPv4 with port e.g. 192.168.1.1:8080
  if (clean.includes(".") && clean.includes(":")) {
    return clean.split(":")[0].trim();
  }
  return clean;
}

function isPrivateIp(ip) {
  if (!ip || ip === "127.0.0.1" || ip === "::1" || ip === "localhost") return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.startsWith("fc00:") || ip.startsWith("fe80:")) return true;
  return false;
}

/**
 * Robust Client IP Extractor
 * Extracts true client IP address behind Cloudflare CDN, Render reverse proxies, and direct TCP sockets.
 * Handles arrays, strings, missing headers, and properly preserves full IPv6 addresses while stripping ports.
 * Fully try-catch wrapped to guarantee zero exceptions.
 */
function getClientIp(req) {
  try {
    if (!req) return "127.0.0.1";
    const headers = req.headers || {};

    // 1. Cloudflare Connecting IP — ONLY trust when paired with CF-Ray header and valid IP syntax
    const cfIp = headers["cf-connecting-ip"];
    if (cfIp && headers["cf-ray"]) {
      const val = Array.isArray(cfIp) ? cfIp[0] : cfIp;
      const clean = cleanIpString(val);
      if (clean && net.isIP(clean) && !isPrivateIp(clean)) return clean;
    }

    // 2. X-Forwarded-For header — pick the RIGHTMOST non-private IP (appended by Render/trusted reverse proxy),
    // NEVER the leftmost entry which any attacker can spoof directly!
    const fwd = headers["x-forwarded-for"];
    if (fwd) {
      const fwdStr = Array.isArray(fwd) ? fwd.join(",") : String(fwd);
      const ips = fwdStr
        .split(",")
        .map(cleanIpString)
        .filter((ip) => ip && net.isIP(ip));

      for (let i = ips.length - 1; i >= 0; i--) {
        if (!isPrivateIp(ips[i])) {
          return ips[i];
        }
      }
    }

    // 3. Socket remote address fallback (cannot be spoofed via HTTP headers)
    const directIp =
      req.socket?.remoteAddress ||
      req.connection?.remoteAddress ||
      req.ip ||
      "127.0.0.1";

    return cleanIpString(directIp) || "127.0.0.1";
  } catch (err) {
    return "127.0.0.1";
  }
}

/**
 * Checks if requesting user has Admin privileges to grant immunity from rate limits
 */
function isUserAdmin(req) {
  try {
    if (!req) return false;
    const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
    const headers = req.headers || {};
    const cookies = req.cookies || {};
    const query = req.query || {};

    const authHeader = typeof headers["authorization"] === "string" ? headers["authorization"] : "";
    const headerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
    const candidates = [
      headerToken,
      cookies.fsm_admin_token,
      cookies.admin_token,
      cookies.fsm_token,
      cookies.vault_token,
      cookies.token,
      query.token,
    ].filter((t, i, arr) => t && t !== "null" && t !== "undefined" && arr.indexOf(t) === i);

    if (candidates.length > 0 && JWT_SECRET) {
      for (const tok of candidates) {
        try {
          const decoded = jwt.verify(tok, JWT_SECRET, { algorithms: ["HS256"] });
          if (
            decoded &&
            (decoded.role === "admin" ||
              decoded.role === "half_admin" ||
              decoded.isMainAdmin ||
              decoded.isMasterAdmin ||
              Boolean(adminEmail && decoded.email && decoded.email.toLowerCase().trim() === adminEmail))
          ) {
            return true;
          }
        } catch (_) {}
      }
    }
  } catch {}
  return false;
}

/**
 * Checks if requesting client has immunity from rate limits
 * (Admin sessions, developer on localhost/loopback, private intranets, Cloudflare worker edge)
 */
function isImmune(req) {
  try {
    if (!req) return false;
    const ip = getClientIp(req);
    if (!ip) return false;

    // In local development, developer machines and loopback are immune
    if (process.env.NODE_ENV !== "production") {
      if (
        ip === "127.0.0.1" ||
        ip === "::1" ||
        ip === "localhost" ||
        ip.startsWith("192.168.") ||
        ip.startsWith("10.") ||
        ip.startsWith("172.16.") ||
        ip.startsWith("172.17.") ||
        ip.startsWith("172.18.") ||
        ip.startsWith("172.19.") ||
        ip.startsWith("172.2") ||
        ip.startsWith("172.30.") ||
        ip.startsWith("172.31.")
      ) {
        return true;
      }
    }

    const query = req.query || {};
    const headers = req.headers || {};

    const bypassKey = (process.env.ADMIN_BYPASS_KEY || process.env.MAINTENANCE_BYPASS_KEY || "").trim();
    if (
      bypassKey &&
      (safeSecretEqual(query.admin_bypass, bypassKey) ||
        safeSecretEqual(query.bypass, bypassKey) ||
        safeSecretEqual(headers["x-admin-bypass"], bypassKey))
    ) {
      if (ip === "127.0.0.1" || ip === "::1" || ip.startsWith("192.168.") || ip.startsWith("10.") || isUserAdmin(req)) {
        return true;
      }
    }

    // 🛡️ Edge worker verification: Only trust worker origin if configured edge secret matches
    const edgeSecret = (process.env.CF_WORKER_SECRET || bypassKey || "").trim();
    if (edgeSecret && safeSecretEqual(headers["x-worker-origin"], edgeSecret)) {
      return true;
    }

    return isUserAdmin(req);
  } catch {
    return false;
  }
}

/**
 * Safe rate-limit rejection handler
 * Guards against ERR_HTTP_HEADERS_SENT when responses are already underway or streaming
 */
function createSafeLimiterHandler(defaultMessage) {
  return (req, res, next, options) => {
    try {
      if (res.headersSent || res.writableEnded) {
        return;
      }
      const retryAfter = Math.ceil((options.windowMs || 60000) / 1000);
      try {
        res.setHeader("Retry-After", String(retryAfter));
      } catch {}

      return res.status(options.statusCode || 429).json({
        success: false,
        message: defaultMessage,
        retryAfter,
      });
    } catch (err) {
      if (!res.headersSent && !res.writableEnded) {
        try {
          return res.status(429).json({ success: false, message: defaultMessage });
        } catch {}
      }
    }
  };
}

/**
 * 1. Global API Limiter
 * Generous 5,000 requests per 15 minutes per real client IP.
 * Skips health checks, keep-alive pings, preflight OPTIONS, and immune sessions.
 */
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false, // 🛡️ Disables all internal ERL validation crashes
  passOnStoreError: true, // 🛡️ Prevents memory store errors from crashing requests
  keyGenerator: getClientIp,
  skip: (req) => {
    if (req.method === "OPTIONS") return true;
    const p = req.path || req.url || "";
    if (p === "/health" || p === "/api/health" || p.includes("/health")) return true;
    return isImmune(req);
  },
  handler: createSafeLimiterHandler(
    "Network traffic alert: High volume of requests from your connection. Please wait a short moment."
  ),
});

/**
 * 2. Download & Stream Limiter
 * Stream chunks from PDFium/PDF.js byte-ranges require high throughput.
 * Allows 3,000 range chunks per 10 minutes per real IP.
 * Students reading large 200-page textbooks will never be cut off.
 */
const downloadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  passOnStoreError: true,
  keyGenerator: getClientIp,
  skip: (req) => req.method === "OPTIONS" || isImmune(req),
  handler: createSafeLimiterHandler(
    "Download rate limit reached. Please wait 1-2 minutes before streaming more notes."
  ),
});

/**
 * 3. Upload Limiter
 * Permits up to 250 note uploads per 15 minutes per IP.
 * Defends against spam bots while accommodating faculty/student contributors.
 */
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 250,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  passOnStoreError: true,
  keyGenerator: getClientIp,
  skip: (req) => req.method === "OPTIONS" || isImmune(req),
  handler: createSafeLimiterHandler(
    "Upload rate limit reached. Please wait a moment before uploading more notes."
  ),
});

/**
 * 4. Auth Limiter
 * Hardens login/register/OTP endpoints against brute-force attacks.
 * Permits 100 attempts per 15 minutes per true client IP.
 * Skips passive GET checks (e.g. checking auth status) and preflight OPTIONS.
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  passOnStoreError: true,
  keyGenerator: getClientIp,
  skip: (req) => {
    if (req.method === "OPTIONS" || req.method === "GET") return true;
    return isImmune(req);
  },
  handler: createSafeLimiterHandler(
    "Too many authentication attempts. Please wait 15 minutes before trying again."
  ),
});

/**
 * 5. Help Desk Limiter
 * Protects student question submissions against bot spam.
 * Permits 25 questions per hour per real IP, with immunity for admin responses.
 */
const helpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  passOnStoreError: true,
  keyGenerator: getClientIp,
  skip: (req) => req.method === "OPTIONS" || isImmune(req),
  handler: createSafeLimiterHandler(
    "Too many help queries submitted. Please wait 1 hour before submitting another query."
  ),
});

/**
 * 6. P2P Mesh & AirDrop Signaling Limiter
 * Permits up to 600 signaling requests per 5 minutes per IP.
 * Defends against memory exhaustion and DoS while permitting rapid real-time peer discovery.
 */
const p2pLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  passOnStoreError: true,
  keyGenerator: getClientIp,
  skip: (req) => req.method === "OPTIONS" || isImmune(req),
  handler: createSafeLimiterHandler(
    "P2P signaling rate limit reached. Please wait a minute before re-announcing."
  ),
});

/**
 * 7. General API & Security Beacon Limiter
 * Permits up to 120 requests per minute per IP.
 * Defends tamper-alert and telemetry endpoints against flooding while allowing legitimate client sensors.
 */
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  passOnStoreError: true,
  keyGenerator: getClientIp,
  skip: (req) => req.method === "OPTIONS" || isImmune(req),
  handler: createSafeLimiterHandler(
    "API rate limit reached. Please wait a moment before sending more requests."
  ),
});

module.exports = {
  getClientIp,
  isImmune,
  isUserAdmin,
  createSafeLimiterHandler,
  globalLimiter,
  downloadLimiter,
  uploadLimiter,
  authLimiter,
  helpLimiter,
  p2pLimiter,
  apiLimiter,
};
