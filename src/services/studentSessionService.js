/**
 * ============================================================================
 * 🛡️ STUDENT SESSIONS & ACTIVE DEVICE SECURITY SERVICE (FIRESTORE NATIVE)
 * ============================================================================
 * - 100% Pure Firebase Firestore (Zero Turso / Zero External DB Dependency)
 * - Detailed Human-Identifiable Device Names (Brand, OS, Browser, Screen)
 * - Individual Device Remote Termination (Kill any specific phone or laptop)
 * - Current Device Logout from Active Sessions List
 * - All Other Devices Logout (Keep current phone active)
 * - Complete Multi-Device Logout
 * - Rolling 10 Security Activity History (Capped on User Document - Zero Quota Bloat)
 * - In-Memory Revoked Session Cache for 0ms Instant Rejection
 * ============================================================================
 */

const crypto = require("crypto");
const { db } = require("../firebase");

// In-memory set of revoked session IDs for sub-millisecond middleware validation
const memoryRevokedSessions = new Set();
// Throttle session last_active updates in memory (write at most once every 10 mins per session)
const sessionActiveThrottle = new Map();
// Live in-memory cache for user security logs and sessions (instant response & fallback)
const userMemorySecurityLogs = new Map();
const userMemorySessions = new Map();
// 🟢 Live in-memory user presence map (tracks realtime online activity with zero database load)
// Indexes by both userId and email (lowercase) for 100% presence resolution
const userLivePresence = new Map(); // userId or email -> { lastSeen: number, ip: string, email: string }

function recordUserLivePresence(userId, extra = {}) {
  if (!userId && !extra.email) return;
  const now = Date.now();
  const existing =
    (userId && userLivePresence.get(String(userId))) ||
    (extra.email && userLivePresence.get(String(extra.email).toLowerCase().trim())) ||
    {};
  const data = {
    ...existing,
    ...extra,
    userId: userId ? String(userId) : (existing.userId || null),
    email: extra.email ? String(extra.email).toLowerCase().trim() : (existing.email || null),
    lastSeen: now,
  };
  if (userId) {
    userLivePresence.set(String(userId), data);
  }
  if (data.email) {
    userLivePresence.set(data.email, data);
  }
}

function clearUserLivePresence(userId, email = null) {
  if (userId) {
    const existing = userLivePresence.get(String(userId));
    if (existing?.email) {
      userLivePresence.delete(String(existing.email).toLowerCase().trim());
    }
    userLivePresence.delete(String(userId));
  }
  if (email) {
    const cleanEmail = String(email).toLowerCase().trim();
    const existing = userLivePresence.get(cleanEmail);
    if (existing?.userId) {
      userLivePresence.delete(String(existing.userId));
    }
    userLivePresence.delete(cleanEmail);
  }
}

function getUserLivePresence(userId, email = null) {
  if (userId && userLivePresence.has(String(userId))) {
    return userLivePresence.get(String(userId));
  }
  if (email && userLivePresence.has(String(email).toLowerCase().trim())) {
    return userLivePresence.get(String(email).toLowerCase().trim());
  }
  return null;
}

function isUserOnlineNow(userId, email = null, thresholdMs = 3 * 60 * 1000) {
  const p = getUserLivePresence(userId, email);
  if (!p) return false;
  return (Date.now() - p.lastSeen) < thresholdMs;
}

function getLiveOnlineCount(thresholdMs = 3 * 60 * 1000) {
  // Deduplicated count (userLivePresence indexes each user under both userId & email)
  return getLiveOnlineUsers(thresholdMs).length;
}

/**
 * Returns detailed list of currently active users on this node
 */
function getLiveOnlineUsers(thresholdMs = 3 * 60 * 1000) {
  const now = Date.now();
  const seenKeys = new Set();
  const list = [];
  for (const [key, data] of userLivePresence.entries()) {
    if (now - (data.lastSeen || 0) < thresholdMs) {
      const email = data.email || (key.includes("@") ? key : null);
      const uniqueId = email || key;
      if (seenKeys.has(uniqueId)) continue;
      seenKeys.add(uniqueId);
      list.push({
        userId: data.userId || (!key.includes("@") ? key : null),
        email: email || "Anonymous Student",
        name: data.name || data.userName || (email ? email.split("@")[0] : "Student"),
        role: data.role || (email && process.env.ADMIN_EMAIL && email.toLowerCase().trim() === process.env.ADMIN_EMAIL.toLowerCase().trim() ? "admin" : "student"),
        ip: data.ip || null,
        lastSeen: data.lastSeen,
        agoSec: Math.max(0, Math.floor((now - (data.lastSeen || 0)) / 1000)),
      });
    }
  }
  return list.sort((a, b) => a.agoSec - b.agoSec);
}
// Live in-memory throttle and buffer for student academic activities (reads, views, downloads)
const academicActivityThrottle = new Map();
const userMemoryAcademicActivities = new Map();

/**
 * Bounds in-memory caches to prevent memory leaks over long server uptimes
 */
function pruneSessionCaches() {
  const now = Date.now();
  if (sessionActiveThrottle.size > 2000) {
    for (const [sid, timestamp] of sessionActiveThrottle.entries()) {
      if (now - timestamp > 24 * 3600 * 1000) {
        sessionActiveThrottle.delete(sid);
      }
    }
    if (sessionActiveThrottle.size > 5000) {
      sessionActiveThrottle.clear();
    }
  }

  if (memoryRevokedSessions.size > 10000) {
    const items = Array.from(memoryRevokedSessions);
    for (let i = 0; i < 5000; i++) {
      memoryRevokedSessions.delete(items[i]);
    }
  }

  if (userMemorySecurityLogs.size > 2000) {
    userMemorySecurityLogs.clear();
  }
  if (userMemorySessions.size > 2000) {
    userMemorySessions.clear();
  }
  if (userLivePresence.size > 5000) {
    const cutoff = now - 2 * 3600 * 1000;
    for (const [uid, data] of userLivePresence.entries()) {
      if (data.lastSeen < cutoff) userLivePresence.delete(uid);
    }
  }
  if (academicActivityThrottle.size > 2000) {
    for (const [k, ts] of academicActivityThrottle.entries()) {
      if (now - ts > 30 * 60 * 1000) academicActivityThrottle.delete(k);
    }
    if (academicActivityThrottle.size > 4000) academicActivityThrottle.clear();
  }
  if (userMemoryAcademicActivities.size > 1500) {
    userMemoryAcademicActivities.clear();
  }
}

/**
 * Extract true client IP address behind Cloudflare CDN, Render reverse proxies, and direct TCP sockets.
 * Handles arrays, strings, port suffixes, IPv6 prefix stripping (::ffff:), and filters private proxy IPs.
 */
function extractClientIp(req) {
  if (!req) return "127.0.0.1";
  const headers = req.headers || {};

  // 1. Cloudflare Visitor IP (True original client IP)
  const cfIp = headers["cf-connecting-ip"];
  if (cfIp) {
    const val = Array.isArray(cfIp) ? cfIp[0] : cfIp;
    if (typeof val === "string" && val.trim()) {
      const clean = val.trim().replace(/^::ffff:/, "");
      if (clean && clean !== "127.0.0.1" && clean !== "::1") return clean;
    }
  }

  // 2. Real-IP / True-Client-IP headers (Nginx, Caddy, CDNs)
  const realIp = headers["x-real-ip"] || headers["true-client-ip"] || headers["x-client-ip"];
  if (realIp) {
    const val = Array.isArray(realIp) ? realIp[0] : realIp;
    if (typeof val === "string" && val.trim()) {
      const clean = val.trim().replace(/^::ffff:/, "");
      if (clean && clean !== "127.0.0.1" && clean !== "::1") return clean;
    }
  }

  // 3. X-Forwarded-For header (handles array or comma-separated string)
  const fwd = headers["x-forwarded-for"];
  if (fwd) {
    const fwdStr = Array.isArray(fwd) ? fwd.join(",") : String(fwd);
    const ips = fwdStr
      .split(",")
      .map((s) => s.trim().replace(/^::ffff:/, "").split(":")[0])
      .filter(Boolean);

    // Prefer the first public, non-private IP
    const publicIp = ips.find((ip) => {
      if (!ip || ip === "127.0.0.1" || ip === "::1" || ip === "localhost") return false;
      if (ip.startsWith("10.") || ip.startsWith("192.168.")) return false;
      if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return false;
      return true;
    });
    if (publicIp) return publicIp;
    if (ips[0] && ips[0] !== "127.0.0.1" && ips[0] !== "::1") return ips[0];
  }

  // 4. Express-resolved client IP (Respects app.set("trust proxy", true))
  if (req.ip && typeof req.ip === "string" && req.ip.trim()) {
    const clean = req.ip.trim().replace(/^::ffff:/, "");
    if (clean && clean !== "127.0.0.1" && clean !== "::1") return clean;
  }

  // 5. Socket remote address fallback
  const direct = req.connection?.remoteAddress || req.socket?.remoteAddress;
  if (direct) {
    const clean = String(direct).trim().replace(/^::ffff:/, "");
    if (clean) return clean;
  }

  return "127.0.0.1";
}

/**
 * Extract rich geographic & ISP telemetry from Cloudflare / reverse-proxy headers
 */
function extractGeoFromRequest(req) {
  const ip = extractClientIp(req);
  const h = (req && req.headers) || {};
  const clean = (v) => (typeof v === "string" ? v.trim() : "");
  const city = clean(h["cf-ipcity"] || h["x-client-city"] || h["x-vercel-ip-city"] || h["x-geo-city"]);
  const region = clean(h["cf-region"] || h["x-client-region"] || h["x-vercel-ip-country-region"] || h["x-geo-region"]);
  const country = clean(h["cf-ipcountry"] || h["x-client-country"] || h["x-vercel-ip-country"] || h["x-geo-country"]);
  const timezone = clean(h["cf-timezone"] || h["x-client-timezone"] || h["x-vercel-ip-timezone"]);
  const isp = clean(h["cf-asorganization"] || h["x-client-isp"] || h["x-cf-asorganization"] || "");
  const parts = [city, region, country].filter(Boolean);
  const location = parts.length > 0 ? parts.join(", ") : "";
  return { ip, city, region, country, location, timezone, isp };
}

/**
 * Normalize & preserve ALL rich client hardware, display, GPU, storage, network, battery, and geo fields.
 * Never strips client fields or fabricates fake RAM/mobile values.
 */
function sanitizeGpuLabel(rawGpu = "") {
  const s = String(rawGpu || "").trim();
  if (!s || /^(?:null|undefined|n\/a|unknown)$/i.test(s)) return "";
  if (/^intel\s*\(\s*r?$/i.test(s)) return "Intel Graphics";
  if (/^adreno\s*\(\s*t?m?$/i.test(s)) return "Adreno GPU";
  if (/^radeon\s*\(\s*t?m?$/i.test(s)) return "AMD Radeon Graphics";
  if (/^brave$/i.test(s)) return "Privacy-Masked GPU (Brave)";
  return s
    .replace(/\((?:R|TM)$/i, "")
    .replace(/\((?:R|TM)\)/gi, "")
    .replace(/\s*\(\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

function normalizeArchitectureLabel(rawArch = "") {
  const s = String(rawArch || "").trim();
  if (!s || /^(?:null|undefined)$/i.test(s)) return "";
  if (/^\(?\s*x86\s*\(64-bit\)\s*\)?$/i.test(s) || /^x64\s*\(64-bit\)$/i.test(s)) return "x64";
  if (/^\(?\s*arm\s*\(64-bit\)\s*\)?$/i.test(s) || /^arm64$/i.test(s)) return "ARM64";
  return s.replace(/^\((.+)\)$/, "$1").slice(0, 40);
}

function sanitizeDeviceOsAndName(rawText = "") {
  const s = String(rawText || "").trim();
  if (!s) return "";
  return s
    .replace(/\(\s*x86\s*\(64-bit\)\s*\)/gi, "(x64)")
    .replace(/x86\s*\(64-bit\)/gi, "x64")
    .replace(/\(\s*arm\s*\(64-bit\)\s*\)/gi, "(ARM64)")
    .replace(/arm\s*\(64-bit\)/gi, "ARM64")
    .replace(/•\s*x64\s*•\s*x64/gi, "• x64")
    .replace(/\(\s*x64\s*\)\s*•\s*x64/gi, "(x64)")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanRamLabel(rawLabel = "", memoryGB = null, memoryCapped = false) {
  const numMem = memoryGB !== null && memoryGB !== undefined && memoryGB !== "" ? Number(memoryGB) : NaN;
  if (Number.isFinite(numMem) && numMem > 0) {
    const capped = Boolean(memoryCapped || numMem >= 8);
    return capped ? `${numMem}+ GB RAM (Cap)` : `${numMem} GB RAM`;
  }
  const s = String(rawLabel || "").trim();
  if (!s || /\b(?:null|undefined|nan)\s*gb\b/i.test(s)) return "";
  if (/hidden by safari|hidden by firefox/i.test(s)) return "Hidden (Privacy Browser)";
  return s
    .replace(/(\d+)\s*GB\+\s*RAM\+/gi, "$1+ GB RAM")
    .replace(/(\d+)\+\s*GB\s*RAM\+/gi, "$1+ GB RAM")
    .replace(/(\d+)\s*GB\+\s*RAM/gi, "$1+ GB RAM")
    .replace(/\bRAM\+\s*/gi, "RAM ")
    .replace("(Browser Cap)", "(Cap)")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanStorageLabel(specs = {}) {
  if (!specs || typeof specs !== "object") return "";
  const label = `${specs.label || ""} ${specs.deviceName || ""} ${specs.brand || ""} ${specs.os || ""}`.toLowerCase();
  const isDesktopOs = /windows|macintosh|mac\s*os|macbook|linux|ubuntu|fedora|chromeos|chromebook/i.test(label) && !/android|iphone|ipad/i.test(label);
  const isMobile = isDesktopOs ? false : (typeof specs.isMobile === "boolean" ? specs.isMobile : /android|iphone|mobile/i.test(label));
  const diskUnit = isMobile ? "ROM" : "SSD";
  const isLegacyPlaceholder = (v) => !v || /\b(?:null|undefined)gb\b|fast storage|quota|\d+\s*gb\s*q\b/i.test(String(v).trim());

  if (specs.realRomLabel && typeof specs.realRomLabel === "string" && !isLegacyPlaceholder(specs.realRomLabel)) {
    return sanitizeDeviceOsAndName(specs.realRomLabel);
  }
  const romNum = Number(specs.realRomGB || specs.romGB || (Number(specs.storageGB) >= 32 ? specs.storageGB : 0));
  if (Number.isFinite(romNum) && romNum >= 32) {
    return `~${romNum >= 1024 ? "1 TB" : `${romNum} GB`} ${diskUnit} (Est.)`;
  }
  const quotaGB = Number(specs.browserQuotaGB || 0);
  if (quotaGB > 0) {
    if (!isMobile) {
      if (quotaGB >= 420) return "~1 TB SSD (Est.)";
      if (quotaGB >= 200) return "~512 GB SSD (Est.)";
      if (quotaGB >= 90) return "~256 GB SSD (Est.)";
      return "~256 GB SSD (Est.)";
    } else {
      if (quotaGB >= 220) return "~512 GB ROM (Est.)";
      if (quotaGB >= 95) return "~256 GB ROM (Est.)";
      return "~128 GB ROM (Est.)";
    }
  }
  if (specs.storage && typeof specs.storage === "string" && !isLegacyPlaceholder(specs.storage)) {
    return String(specs.storage).trim();
  }
  return "";
}

function sanitizeStoredDeviceSpecs(rawSpecs = null, fallbackSession = null) {
  const s = rawSpecs && typeof rawSpecs === "object" ? rawSpecs : null;
  const fsess = fallbackSession && typeof fallbackSession === "object" ? fallbackSession : null;
  if (!s && !fsess) return null;

  const base = s ? { ...s } : {
    deviceName: fsess.deviceName || "",
    deviceType: fsess.deviceType || "desktop",
    brand: fsess.brand || "",
    os: fsess.os || "",
    browser: fsess.browser || "",
    cores: fsess.cores || null,
    memoryGB: fsess.memoryGB || null,
    romGB: fsess.romGB || null,
    realRomLabel: fsess.storage || "",
    gpuRenderer: fsess.gpuRenderer || "",
    isMobile: fsess.deviceType === "mobile",
    ip: fsess.ipAddress || "",
    location: fsess.location || "",
  };

  base.deviceName = sanitizeDeviceOsAndName(base.deviceName || fsess?.deviceName || base.label || "");
  base.label = sanitizeDeviceOsAndName(base.label || base.deviceName || "");
  base.os = sanitizeDeviceOsAndName(base.os || fsess?.os || "");
  base.architecture = normalizeArchitectureLabel(base.architecture || "");
  base.browser = sanitizeDeviceOsAndName(base.browser || fsess?.browser || "");
  base.browserWithVer = sanitizeDeviceOsAndName(base.browserWithVer || "");
  base.gpuRenderer = sanitizeGpuLabel(base.gpuRenderer || fsess?.gpuRenderer || "");
  base.memoryLabel = cleanRamLabel(base.memoryLabel || "", base.memoryGB, base.memoryCapped);
  const cleanedStorage = cleanStorageLabel(base);
  if (cleanedStorage) {
    base.realRomLabel = cleanedStorage;
    base.storage = cleanedStorage;
  } else {
    base.realRomLabel = "";
    base.storage = "";
  }
  return base;
}

function normalizeDeviceSpecs(rawSpecs = null, req = null) {
  const s = rawSpecs && typeof rawSpecs === "object" ? rawSpecs : {};
  const ua = String(req?.headers?.["x-client-ua"] || req?.headers?.["user-agent"] || s.userAgent || "");
  const geo = req ? extractGeoFromRequest(req) : { ip: "", city: "", region: "", country: "", location: "", timezone: "", isp: "" };
  const parsed = formatDeviceIdentifier({ ua, deviceSpecs: s, req });

  const str = (val, max = 120) => (val !== undefined && val !== null ? String(val).trim().slice(0, max) : "");
  const numOrNull = (val) => {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };

  const cores = numOrNull(s.cores);
  const memoryGB = numOrNull(s.memoryGB);
  const memoryCapped = Boolean(s.memoryCapped || (memoryGB !== null && memoryGB >= 8));
  const memoryLabel = cleanRamLabel(str(s.memoryLabel, 60), memoryGB, memoryCapped);

  const isMobile =
    typeof s.isMobile === "boolean"
      ? s.isMobile
      : parsed.deviceType === "mobile";

  const quotaGB = numOrNull(s.browserQuotaGB) ?? (numOrNull(s.storageGB) !== null && numOrNull(s.storageGB) < 32 ? numOrNull(s.storageGB) : 0);
  const usageMB = numOrNull(s.browserUsageMB) ?? 0;
  const romGB = numOrNull(s.realRomGB) ?? numOrNull(s.romGB) ?? (numOrNull(s.storageGB) >= 32 ? numOrNull(s.storageGB) : null);
  const realRomLabel = cleanStorageLabel({
    ...s,
    isMobile,
    romGB,
    realRomGB: romGB,
    browserQuotaGB: quotaGB,
  });

  const cleanDevName = sanitizeDeviceOsAndName(str(s.deviceName || parsed.deviceName, 140));

  return {
    deviceName: cleanDevName,
    deviceType: str(s.deviceType || parsed.deviceType || (isMobile ? "mobile" : "desktop"), 24),
    brand: str(s.brand || parsed.brand, 60),
    model: str(s.model, 80),
    os: sanitizeDeviceOsAndName(str(s.os || parsed.os, 50)),
    osVersion: str(s.osVersion, 32),
    architecture: normalizeArchitectureLabel(str(s.architecture, 40)),
    bitness: str(s.bitness, 12),
    browser: str(s.browser || parsed.browser, 50),
    browserVersion: str(s.browserVersion, 24),
    browserWithVer: str(s.browserWithVer || (s.browser && s.browserVersion ? `${s.browser} ${s.browserVersion}` : parsed.browser), 64),
    appMode: str(s.appMode || "Web Browser", 32),
    cores,
    memoryGB,
    memoryCapped,
    memoryLabel,
    gpuRenderer: sanitizeGpuLabel(s.gpuRenderer),
    gpuVendor: str(s.gpuVendor, 60),
    tier: str(s.tier || "mid", 24),
    label: sanitizeDeviceOsAndName(str(s.label || cleanDevName, 140)),
    isMobile,
    isTouch: Boolean(s.isTouch),
    maxTouchPoints: numOrNull(s.maxTouchPoints) ?? 0,
    screen: str(s.screen || parsed.screen, 32),
    viewport: str(s.viewport, 32),
    pixelRatio: numOrNull(s.pixelRatio),
    colorDepth: numOrNull(s.colorDepth),
    storage: realRomLabel,
    storageGB: romGB,
    romGB,
    realRomGB: romGB,
    realRomLabel,
    browserQuotaGB: quotaGB,
    browserUsageMB: usageMB,
    networkType: str(s.networkType, 32),
    downlinkMbps: numOrNull(s.downlinkMbps),
    rttMs: numOrNull(s.rttMs),
    saveData: Boolean(s.saveData),
    batteryLevel: numOrNull(s.batteryLevel),
    batteryCharging: typeof s.batteryCharging === "boolean" ? s.batteryCharging : null,
    timezone: str(s.timezone || geo.timezone, 64),
    language: str(s.language, 32),
    pagePath: str(s.pagePath, 120),
    ip: geo.ip || str(s.ip, 64),
    location: geo.location || str(s.location, 100),
    city: geo.city || str(s.city, 50),
    region: geo.region || str(s.region, 50),
    country: geo.country || str(s.country, 50),
    isp: geo.isp || str(s.isp, 80),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Decode common Android manufacturer model numbers to human-friendly brand names
 */
function decodeAndroidModel(rawModel) {
  if (!rawModel) return "";
  const m = String(rawModel).trim().replace(/['"]/g, "");
  if (!m || m.toLowerCase() === "k" || m.toLowerCase() === "android") return "";

  // Samsung Galaxy series
  if (/^SM-S9/i.test(m)) return `Samsung Galaxy S Series (${m})`;
  if (/^SM-S/i.test(m)) return `Samsung Galaxy S (${m})`;
  if (/^SM-A/i.test(m)) return `Samsung Galaxy A (${m})`;
  if (/^SM-M/i.test(m)) return `Samsung Galaxy M (${m})`;
  if (/^SM-F/i.test(m)) return `Samsung Galaxy Z (${m})`;
  if (/^SM-E/i.test(m)) return `Samsung Galaxy F (${m})`;
  if (/^SM-T/i.test(m)) return `Samsung Galaxy Tab (${m})`;
  if (/^SM-G/i.test(m)) return `Samsung Galaxy (${m})`;

  // Xiaomi / Redmi / POCO models
  if (/^2[1-5]\d{2}[0-9A-Z]+/i.test(m) || /Redmi|Xiaomi|POCO/i.test(m)) {
    return `Xiaomi / Redmi (${m})`;
  }

  // OnePlus & Oppo models
  if (/^CPH2[0-9]{3}/i.test(m) || /OnePlus/i.test(m)) return `OnePlus (${m})`;
  if (/^CPH[0-9]{3}/i.test(m) || /OPPO/i.test(m)) return `Oppo (${m})`;

  // Realme models
  if (/^RMX[0-9]{4}/i.test(m) || /Realme/i.test(m)) return `Realme (${m})`;

  // Vivo / iQOO models
  if (/^V2[0-9]{3}/i.test(m) || /Vivo|iQOO/i.test(m)) return `Vivo (${m})`;

  // Google Pixel
  if (/Pixel/i.test(m)) return `Google Pixel (${m})`;

  // Motorola
  if (/Moto|XT[0-9]{4}/i.test(m)) return `Motorola (${m})`;

  return m;
}

/**
 * Format an ultra-clear, easily identifiable human device name
 */
function formatDeviceIdentifier({ ua = "", deviceSpecs = null, req = null }) {
  // If client provided a pre-formatted, rich device name, prioritize it!
  if (deviceSpecs && typeof deviceSpecs.deviceName === "string" && deviceSpecs.deviceName.trim().length > 3) {
    const cleanName = deviceSpecs.deviceName.trim().slice(0, 100);
    return {
      deviceName: cleanName,
      deviceType: deviceSpecs.isMobile ? "mobile" : (deviceSpecs.deviceType || "desktop"),
      brand: deviceSpecs.brand || "Student Device",
      os: deviceSpecs.os || "OS",
      browser: deviceSpecs.browser || "Browser",
      screen: deviceSpecs.screen || "",
    };
  }

  // Extract from Client Hints headers if available
  const chPlatform = req?.headers?.["sec-ch-ua-platform"] ? String(req.headers["sec-ch-ua-platform"]).replace(/['"]/g, "").trim() : "";
  const chModel = req?.headers?.["sec-ch-ua-model"] ? String(req.headers["sec-ch-ua-model"]).replace(/['"]/g, "").trim() : "";

  let brand = "";
  let os = "Unknown OS";
  let browser = "Browser";
  let deviceType = "desktop";
  let screenStr = (deviceSpecs && deviceSpecs.screen) ? String(deviceSpecs.screen) : "";
  const modelFromSpecs = (deviceSpecs && deviceSpecs.model) ? String(deviceSpecs.model).trim() : (chModel || "");

  // 1. Android Brand & Model detection from UA, Client Hints, or modelSpecs
  if (/Android/i.test(ua) || chPlatform === "Android" || (deviceSpecs && deviceSpecs.isMobile && /Linux/i.test(ua))) {
    deviceType = "mobile";
    os = "Android";
    const osVer = ua.match(/Android\s([0-9\.]+)/i);
    if (osVer) os = `Android ${osVer[1]}`;

    const checkStr = `${ua} ${modelFromSpecs}`;
    const decodedModel = decodeAndroidModel(modelFromSpecs);

    if (decodedModel) {
      brand = decodedModel;
    } else if (/SM-|Samsung/i.test(checkStr)) {
      brand = modelFromSpecs ? `Samsung Galaxy (${modelFromSpecs})` : "Samsung Galaxy";
    } else if (/Redmi|MI\s|POCO|Xiaomi|2201|2109|2203|2210/i.test(checkStr)) {
      brand = modelFromSpecs ? `Xiaomi / Redmi (${modelFromSpecs})` : "Xiaomi / Redmi";
    } else if (/Pixel/i.test(checkStr)) {
      brand = modelFromSpecs ? `Google Pixel (${modelFromSpecs})` : "Google Pixel";
    } else if (/OnePlus|CPH2/i.test(checkStr)) {
      brand = modelFromSpecs ? `OnePlus (${modelFromSpecs})` : "OnePlus";
    } else if (/Vivo|V2\d{3}|iQOO/i.test(checkStr)) {
      brand = modelFromSpecs ? `Vivo (${modelFromSpecs})` : "Vivo";
    } else if (/Oppo|CPH/i.test(checkStr)) {
      brand = modelFromSpecs ? `Oppo (${modelFromSpecs})` : "Oppo";
    } else if (/Realme|RMX/i.test(checkStr)) {
      brand = modelFromSpecs ? `Realme (${modelFromSpecs})` : "Realme";
    } else if (/Moto|XT/i.test(checkStr)) {
      brand = modelFromSpecs ? `Motorola (${modelFromSpecs})` : "Motorola";
    } else if (deviceSpecs && deviceSpecs.label) {
      brand = deviceSpecs.label;
    } else {
      brand = "Android Phone";
    }
  } else if (/iPhone/i.test(ua) || (chPlatform === "iOS" && !/iPad/i.test(ua))) {
    deviceType = "mobile";
    const iosVer = ua.match(/OS\s([0-9_]+)/i);
    os = iosVer ? `iOS ${iosVer[1].replace(/_/g, ".")}` : "iOS";
    brand = modelFromSpecs ? `Apple ${modelFromSpecs}` : "Apple iPhone";
  } else if (/iPad/i.test(ua) || (chPlatform === "macOS" && req?.headers?.["sec-ch-ua-mobile"] === "?1")) {
    deviceType = "tablet";
    const iosVer = ua.match(/OS\s([0-9_]+)/i);
    os = iosVer ? `iPadOS ${iosVer[1].replace(/_/g, ".")}` : "iPadOS";
    brand = "Apple iPad";
  } else if (/Windows NT 10.0/i.test(ua) || chPlatform === "Windows") {
    deviceType = "desktop";
    brand = "Windows PC";
    const chPlatVer = req?.headers?.["sec-ch-ua-platform-version"]
      ? String(req.headers["sec-ch-ua-platform-version"]).replace(/['"]/g, "").trim()
      : "";
    const winMajor = chPlatVer ? parseInt(chPlatVer.split(".")[0], 10) : NaN;
    os = !isNaN(winMajor) ? (winMajor >= 13 ? "Windows 11" : "Windows 10") : "Windows 10/11";
  } else if (/Windows/i.test(ua)) {
    deviceType = "desktop";
    brand = "Windows PC";
    os = "Windows";
  } else if (/Macintosh|Mac OS X/i.test(ua) || chPlatform === "macOS") {
    deviceType = "desktop";
    brand = "Apple Mac";
    os = "macOS";
  } else if (/Linux/i.test(ua) || chPlatform === "Linux") {
    deviceType = "desktop";
    brand = "Linux PC";
    os = "Linux";
  }

  // 2. Browser detection
  if (/Edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";
  else if (/Brave/i.test(ua)) browser = "Brave Browser";
  else if (/Chrome\//i.test(ua)) browser = /Mobile/i.test(ua) ? "Chrome Mobile" : "Google Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = deviceType === "mobile" ? "Mobile Safari" : "Safari";
  else if (/Opera|OPR\//i.test(ua)) browser = "Opera";

  // Build clean, easily identifiable title
  let fullTitle = `${brand || "Student Device"} (${os}) • ${browser}`;
  if (screenStr && screenStr !== "0x0") {
    fullTitle += ` • [${screenStr}]`;
  }

  return {
    deviceName: fullTitle,
    deviceType,
    brand: brand || "Student Device",
    os,
    browser,
    screen: screenStr,
  };
}

/**
 * Record a New Active User Session in Firestore & Log Activity
 */
async function recordActiveSession({ sessionId, userId, req, tokenVersion = 1, deviceSpecs = null }) {
  if (!sessionId || !userId) return null;

  try {
    const ua = req?.headers?.["user-agent"] || "";
    const parsed = formatDeviceIdentifier({ ua, deviceSpecs: deviceSpecs || req?.body?.deviceSpecs, req });
    const ip = extractClientIp(req);

    const city = req?.headers?.["cf-ipcity"] || "";
    const country = req?.headers?.["cf-ipcountry"] || "";
    const location = city && country ? `${city}, ${country}` : (country || "India");

    const now = Date.now();
    const specs = normalizeDeviceSpecs(deviceSpecs || req?.body?.deviceSpecs || {}, req);
    const ramDisplay = cleanRamLabel(specs.memoryLabel, specs.memoryGB, specs.memoryCapped);
    const hwParts = [];
    if (specs.cores) hwParts.push(`${specs.cores}T`);
    if (ramDisplay) hwParts.push(ramDisplay);
    if (specs.architecture) hwParts.push(specs.architecture);
    const hardwareCap = hwParts.length > 0 ? hwParts.join(" • ") : sanitizeDeviceOsAndName(specs.deviceName || parsed.deviceName || "");
    const storageLabel = cleanStorageLabel(specs);

    const newSession = {
      sessionId: String(sessionId),
      deviceName: sanitizeDeviceOsAndName(parsed.deviceName),
      deviceType: parsed.deviceType,
      brand: parsed.brand,
      os: sanitizeDeviceOsAndName(parsed.os),
      browser: parsed.browser,
      ipAddress: ip,
      location: specs.location || location,
      tokenVersion: Number(tokenVersion),
      hardwareCapability: hardwareCap,
      storage: storageLabel,
      cores: specs?.cores || null,
      memoryGB: specs?.memoryGB || null,
      romGB: specs?.romGB || specs?.realRomGB || null,
      gpuRenderer: sanitizeGpuLabel(specs?.gpuRenderer || "") || null,
      createdAt: now,
      lastActiveAt: now,
    };

    const newLog = {
      id: `log_${now}_${crypto.randomBytes(3).toString("hex")}`,
      action: "LOGIN",
      deviceName: parsed.deviceName,
      deviceType: parsed.deviceType,
      ipAddress: ip,
      location,
      details: `Signed in successfully on ${parsed.deviceName} (${location})`,
      createdAt: now,
    };

    const uId = String(userId);

    // Keep live in-memory ring buffer (Max 15 items - Auto-delete older)
    let memSessions = userMemorySessions.get(uId) || [];
    memSessions = memSessions.filter(s => s.sessionId !== sessionId);
    memSessions.unshift(newSession);
    if (memSessions.length > 15) memSessions = memSessions.slice(0, 15);
    userMemorySessions.set(uId, memSessions);

    let memLogs = userMemorySecurityLogs.get(uId) || [];
    memLogs.unshift(newLog);
    if (memLogs.length > 15) memLogs = memLogs.slice(0, 15);
    userMemorySecurityLogs.set(uId, memLogs);

    if (db) {
      const userRef = db.collection("users").doc(uId);
      const userSnap = await userRef.get().catch(() => null);
      let currentSessions = [];
      let currentLogs = [];

      if (userSnap && userSnap.exists) {
        const uData = userSnap.data() || {};
        currentSessions = Array.isArray(uData.activeSessions) ? uData.activeSessions : [];
        currentLogs = Array.isArray(uData.securityLogs) ? uData.securityLogs : [];
      } else {
        currentSessions = [...memSessions];
        currentLogs = [...memLogs];
      }

      // Filter out expired sessions (> 30 days) and remove duplicate sessionId if any
      const cutoff = now - (30 * 24 * 3600 * 1000);
      currentSessions = currentSessions.filter(s => s.sessionId !== sessionId && Number(s.lastActiveAt) > cutoff);
      // Prepend new session (Max 15 active devices)
      currentSessions.unshift(newSession);
      if (currentSessions.length > 15) currentSessions = currentSessions.slice(0, 15);

      // Prepend new security log (Max 15 security logs - Rolling Auto-Delete Ring Buffer)
      currentLogs.unshift(newLog);
      if (currentLogs.length > 15) currentLogs = currentLogs.slice(0, 15);

      await userRef.set({
        activeSessions: currentSessions,
        securityLogs: currentLogs,
        lastLoginDevice: parsed.deviceName,
        lastLoginIp: ip,
        lastLoginAt: new Date(now).toISOString(),
      }, { merge: true }).catch(() => {});
    }

    return newSession;
  } catch (err) {
    console.warn("[STUDENT-SESSION] recordActiveSession error:", err.message);
    return null;
  }
}

/**
 * Record an arbitrary Security Activity Event (PASSWORD_CHANGED, PASSKEY_ADDED, MOBILE_OTP, etc.)
 * Strictly capped at 15 items: Any older logs beyond 15 are auto-deleted.
 */
async function recordSecurityActivity(userId, { action = "ACTIVITY", details = "", deviceName = "", ipAddress = "", location = "", req = null }) {
  if (!userId) return null;
  const now = Date.now();
  const uId = String(userId);
  let ip = ipAddress;
  let loc = location;
  let devName = deviceName;

  if (req) {
    if (!ip) {
      ip = extractClientIp(req);
    }
    if (!loc) {
      const city = req.headers?.["cf-ipcity"] || "";
      const country = req.headers?.["cf-ipcountry"] || "";
      loc = city && country ? `${city}, ${country}` : (country || "India");
    }
    if (!devName) {
      const ua = req.headers?.["user-agent"] || "";
      const parsed = formatDeviceIdentifier({ ua, req });
      devName = parsed.deviceName;
    }
  }

  const newLog = {
    id: `log_${now}_${crypto.randomBytes(3).toString("hex")}`,
    action: String(action).toUpperCase(),
    deviceName: devName || "Active Device",
    ipAddress: ip || "127.0.0.1",
    location: loc || "India",
    details: details || `${action} activity recorded`,
    createdAt: now,
  };

  // In-memory buffer update (Max 15)
  let memLogs = userMemorySecurityLogs.get(uId) || [];
  memLogs.unshift(newLog);
  if (memLogs.length > 15) memLogs = memLogs.slice(0, 15);
  userMemorySecurityLogs.set(uId, memLogs);

  if (db) {
    try {
      const userRef = db.collection("users").doc(uId);
      const snap = await userRef.get().catch(() => null);
      let logs = [];
      if (snap && snap.exists) {
        const uData = snap.data() || {};
        logs = Array.isArray(uData.securityLogs) ? uData.securityLogs : [];
      } else {
        logs = [...memLogs];
      }
      logs.unshift(newLog);
      // Auto-delete / cap after 15 events
      if (logs.length > 15) logs = logs.slice(0, 15);
      await userRef.set({ securityLogs: logs, updatedAt: new Date().toISOString() }, { merge: true }).catch(() => {});
    } catch (e) {
      console.warn("[STUDENT-SESSION] recordSecurityActivity error:", e.message);
    }
  }

  return newLog;
}

/**
 * 📖 Record student academic activity (Note Views, Reads, Downloads, Searches)
 * - In-memory throttle prevents spamming Firestore (max 1 write per user+note+action per 30s)
 * - Auto-caps student activities at rolling 20 events (strictly 0 DB bloat)
 * - Non-blocking asynchronous Firestore execution
 */
async function recordStudentAcademicActivity(userId, {
  type = "view",
  action = "NOTE_VIEW",
  noteId = "",
  noteTitle = "",
  subject = "",
  course = "",
  branch = "",
  page = null,
  detail = "",
  fileSize = 0,
}) {
  if (!userId || userId === "admin-root") return null;
  const uId = String(userId);
  const now = Date.now();

  // Strict Throttle Key: Prevent spamming DB when student flips pages or overlapping frontend+backend beacons fire (60s cooldown)
  const throttleKey = `${uId}:${type}:${noteId || noteTitle || detail}`;
  const lastTime = academicActivityThrottle.get(throttleKey) || 0;
  if (now - lastTime < 60 * 1000) {
    // Throttled: Already recorded in the last 60 seconds
    return null;
  }
  academicActivityThrottle.set(throttleKey, now);

  const cleanTitle = String(noteTitle || "Academic Study Material").trim();
  const cleanSubject = String(subject || "General").trim();
  let defaultDetail = "";
  if (type === "download") {
    defaultDetail = `Downloaded Note: ${cleanTitle}${cleanSubject ? ` (${cleanSubject})` : ""}`;
  } else if (type === "search") {
    defaultDetail = `Searched Library: "${cleanTitle}"`;
  } else {
    defaultDetail = `Read Note: ${cleanTitle}${cleanSubject ? ` (${cleanSubject})` : ""}${page ? ` • Page ${page}` : ""}`;
  }

  const newAct = {
    id: `act_${now}_${crypto.randomBytes(3).toString("hex")}`,
    type: String(type || "view").toLowerCase(),
    action: String(action || (type === "download" ? "NOTE_DOWNLOAD" : type === "search" ? "NOTE_SEARCH" : "NOTE_VIEW")).toUpperCase(),
    noteId: String(noteId || ""),
    noteTitle: cleanTitle,
    subject: cleanSubject,
    course: String(course || ""),
    branch: String(branch || ""),
    page: page ? Number(page) : null,
    fileSize: Number(fileSize || 0),
    detail: detail || defaultDetail,
    timestamp: new Date(now).toISOString(),
    createdAt: now,
  };

  // In-memory buffer update (Max 20)
  let memActs = userMemoryAcademicActivities.get(uId) || [];
  memActs.unshift(newAct);
  if (memActs.length > 20) memActs = memActs.slice(0, 20);
  userMemoryAcademicActivities.set(uId, memActs);

  if (db) {
    try {
      const userRef = db.collection("users").doc(uId);
      const snap = await userRef.get().catch(() => null);
      const existingData = snap && snap.exists ? (snap.data() || {}) : {};
      let activities = snap && snap.exists && Array.isArray(existingData.activities)
        ? [...existingData.activities]
        : [...memActs];

      // Deduplicate if an identical activity type + noteId was written inside the last 60s across cluster nodes
      const recentDup = activities[0] &&
        String(activities[0].type || "").toLowerCase() === newAct.type &&
        String(activities[0].noteId || "") === newAct.noteId &&
        newAct.noteId &&
        Math.abs(now - new Date(activities[0].timestamp || activities[0].createdAt || 0).getTime()) < 60 * 1000;
      if (recentDup) {
        return activities[0];
      }

      activities.unshift(newAct);
      // Auto-prune / cap at 20 events (strictly 0 DB bloat)
      if (activities.length > 20) activities = activities.slice(0, 20);

      const updatePayload = {
        activities,
        updatedAt: new Date(now).toISOString(),
      };
      if (type === "download") {
        updatePayload.downloadsCount = (Number(existingData.downloadsCount) || 0) + 1;
      } else if (type === "view") {
        updatePayload.viewsCount = (Number(existingData.viewsCount) || 0) + 1;
      }
      await userRef.set(updatePayload, { merge: true }).catch(() => {});
    } catch (e) {
      console.warn("[STUDENT-SESSION] recordStudentAcademicActivity error:", e.message);
    }
  }

  return newAct;
}

/**
 * Update session last active time in Firestore (Throttled every 10 minutes)
 * Also seamlessly refreshes real client IP and device details if request is passed.
 */
async function touchSessionActive(userId, sessionId, req = null) {
  if (!userId) return;
  const currentIp = req ? extractClientIp(req) : null;
  const email = req?.user?.email || null;
  // 🟢 Always refresh live presence in memory instantly (0 database load)
  recordUserLivePresence(userId, { ip: currentIp, email });

  if (!sessionId || userId === "admin-root") return;

  const now = Date.now();
  const last = sessionActiveThrottle.get(sessionId) || 0;
  if (now - last < 4 * 60 * 1000) return; // 4-minute throttle (stays aligned with 5-min multi-node online check)

  pruneSessionCaches();
  sessionActiveThrottle.set(sessionId, now);

  if (!db) return;
  try {
    const userRef = db.collection("users").doc(String(userId));
    const userSnap = await userRef.get();
    if (userSnap.exists) {
      const uData = userSnap.data() || {};
      let sessions = Array.isArray(uData.activeSessions) ? uData.activeSessions : [];
      let updated = false;
      sessions = sessions.map(s => {
        if (s.sessionId === sessionId) {
          updated = true;
          const updatedSess = { ...s, lastActiveAt: now };
          if (currentIp && currentIp !== "127.0.0.1" && (!s.ipAddress || s.ipAddress === "Active IP" || s.ipAddress === "127.0.0.1")) {
            updatedSess.ipAddress = currentIp;
          }
          return updatedSess;
        }
        return s;
      });
      if (updated) {
        await userRef.update({ activeSessions: sessions }).catch(() => {});
      } else {
        // 🛡️ Session is no longer in activeSessions (terminated by user/admin), ensure instant in-memory rejection
        memoryRevokedSessions.add(String(sessionId));
      }
    }
  } catch (_) {}
}

/**
 * Get All Active Sessions for a User
 */
async function getUserActiveSessions(userId, currentSessionId = "") {
  if (!userId) return [];
  const uId = String(userId);
  try {
    let sessions = [];
    let userData = null;
    if (db) {
      const userSnap = await db.collection("users").doc(uId).get().catch(() => null);
      if (userSnap && userSnap.exists) {
        userData = userSnap.data() || {};
        sessions = Array.isArray(userData.activeSessions) ? userData.activeSessions : [];
      }
    }

    // Filter out sessions older than 30 days and revoked sessions
    const cutoff = Date.now() - (30 * 24 * 3600 * 1000);
    sessions = sessions.filter(s => Number(s.lastActiveAt) > cutoff && !memoryRevokedSessions.has(s.sessionId));

    // Fallback to in-memory sessions if empty
    if (sessions.length === 0) {
      const mem = userMemorySessions.get(uId) || [];
      sessions = mem.filter(s => Number(s.lastActiveAt) > cutoff && !memoryRevokedSessions.has(s.sessionId));
    }

    // Build intelligent fallback device name & real IP from user profile if session list is empty
    let fallbackDeviceName = uId === "admin-root" ? "Master Admin Console" : "Student Device";
    let fallbackBrand = uId === "admin-root" ? "Administration Core" : "Active Device";
    let fallbackIp = "Active IP";
    let fallbackType = "desktop";

    if (userData) {
      if (userData.lastLoginDevice && typeof userData.lastLoginDevice === "string" && !userData.lastLoginDevice.includes("Verified Session")) {
        fallbackDeviceName = userData.lastLoginDevice;
      } else if (userData.deviceSpecs?.label) {
        fallbackDeviceName = userData.deviceSpecs.label;
      } else if (Array.isArray(userData.knownDevices) && userData.knownDevices.length > 0) {
        fallbackDeviceName = userData.knownDevices[0].summary || fallbackDeviceName;
        fallbackIp = userData.knownDevices[0].lastIp || fallbackIp;
      }
      if (userData.deviceSpecs?.isMobile) fallbackType = "mobile";
      if (userData.lastLoginIp && userData.lastLoginIp !== "127.0.0.1") {
        fallbackIp = userData.lastLoginIp;
      }
    }

    // If currentSessionId exists but is not in list, add it
    if (currentSessionId && !sessions.some(s => s.sessionId === currentSessionId)) {
      sessions.unshift({
        sessionId: currentSessionId,
        deviceName: fallbackDeviceName,
        deviceType: fallbackType,
        brand: fallbackBrand,
        ipAddress: fallbackIp,
        location: "India",
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
      });
    }

    if (sessions.length === 0) {
      sessions.push({
        sessionId: currentSessionId || "default-session",
        deviceName: fallbackDeviceName,
        deviceType: fallbackType,
        brand: fallbackBrand,
        ipAddress: fallbackIp,
        location: "India",
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
      });
    }

    // Clean any legacy placeholder IPs if real IP is available in user record
    if (userData && userData.lastLoginIp && userData.lastLoginIp !== "127.0.0.1") {
      sessions = sessions.map(s => {
        if (!s.ipAddress || s.ipAddress === "Active IP" || s.ipAddress === "127.0.0.1") {
          return { ...s, ipAddress: userData.lastLoginIp };
        }
        return s;
      });
    }

    // Update in-memory sessions
    userMemorySessions.set(uId, sessions);

    let fallbackHardware = "";
    let fallbackStorage = "";
    let fallbackGpu = "";
    const ds = userData && userData.deviceSpecs ? sanitizeStoredDeviceSpecs(userData.deviceSpecs) : null;
    if (ds) {
      const dsRam = cleanRamLabel(ds.memoryLabel, ds.memoryGB, ds.memoryCapped);
      const dsArch = normalizeArchitectureLabel(ds.architecture);
      const hwItems = [];
      if (ds.cores) hwItems.push(`${ds.cores}T`);
      if (dsRam) hwItems.push(dsRam);
      if (dsArch) hwItems.push(dsArch);
      fallbackHardware = hwItems.join(" • ");
      fallbackStorage = cleanStorageLabel(ds);
      fallbackGpu = sanitizeGpuLabel(ds.gpuRenderer || "");
    }

    return sessions.map((sess) => {
      const isDesktopSess = sess.deviceType !== "mobile";
      const cleanSessDevice = sanitizeDeviceOsAndName(sess.deviceName || "");
      const rawCap = cleanRamLabel(sess.hardwareCapability || "");
      const hasCorruptCap = !rawCap || /\bnull\s*gb\b|\bundefined\s*gb\b/i.test(String(sess.hardwareCapability || "")) || /x86\s*\(64-bit\)/i.test(String(sess.hardwareCapability || ""));
      const sessRam = cleanRamLabel("", sess.memoryGB, Number(sess.memoryGB) >= 8);
      const sessHw = !hasCorruptCap
        ? sanitizeDeviceOsAndName(rawCap)
        : (fallbackHardware || (sess.cores ? `${sess.cores}T${sessRam ? ` • ${sessRam}` : ""}` : ""));
      const sessStorage = cleanStorageLabel({
        storage: sess.storage,
        romGB: sess.romGB,
        isMobile: !isDesktopSess,
      }) || fallbackStorage || (isDesktopSess ? "~256 GB SSD (Est.)" : "~128 GB ROM (Est.)");

      return {
        ...sess,
        deviceName: cleanSessDevice || (isDesktopSess ? "Desktop Browser" : "Mobile Device"),
        os: sanitizeDeviceOsAndName(sess.os || ""),
        gpuRenderer: sanitizeGpuLabel(sess.gpuRenderer || "") || fallbackGpu || "",
        hardwareCapability: sessHw,
        storage: sessStorage,
        isCurrentDevice: Boolean((currentSessionId && sess.sessionId === currentSessionId) || sessions.length === 1),
      };
    });
  } catch (err) {
    console.warn("[STUDENT-SESSION] getUserActiveSessions error:", err.message);
    return [];
  }
}

/**
 * Terminate a Single Specific Session (Remote Logout on any device, or current device)
 */
async function terminateSingleSession(userId, sessionIdToTerminate, terminatedByDevice = "Current Device") {
  if (!userId || !sessionIdToTerminate) return false;
  try {
    const sId = String(sessionIdToTerminate);
    const uId = String(userId);

    // Instant in-memory rejection
    pruneSessionCaches();
    memoryRevokedSessions.add(sId);

    // Remove from in-memory cache
    let memSess = userMemorySessions.get(uId) || [];
    const targetMem = memSess.find(s => s.sessionId === sId);
    const targetName = targetMem?.deviceName || "Device";
    memSess = memSess.filter(s => s.sessionId !== sId);
    userMemorySessions.set(uId, memSess);

    const logEntry = {
      id: `log_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      action: "DEVICE_TERMINATED",
      deviceName: targetName,
      details: `Session on "${targetName}" terminated from ${terminatedByDevice}`,
      createdAt: Date.now(),
    };

    let memLogs = userMemorySecurityLogs.get(uId) || [];
    memLogs.unshift(logEntry);
    if (memLogs.length > 15) memLogs = memLogs.slice(0, 15);
    userMemorySecurityLogs.set(uId, memLogs);

    if (db) {
      const userRef = db.collection("users").doc(uId);
      const userSnap = await userRef.get().catch(() => null);
      let sessions = [];
      let securityLogs = [];
      if (userSnap && userSnap.exists) {
        const uData = userSnap.data() || {};
        sessions = Array.isArray(uData.activeSessions) ? uData.activeSessions : [];
        securityLogs = Array.isArray(uData.securityLogs) ? uData.securityLogs : [];
      } else {
        sessions = [...memSess];
        securityLogs = [...memLogs];
      }

      sessions = sessions.filter(s => s.sessionId !== sId);
      securityLogs.unshift(logEntry);
      // Auto-delete / roll after 15 events
      if (securityLogs.length > 15) securityLogs = securityLogs.slice(0, 15);

      await userRef.set({
        activeSessions: sessions,
        securityLogs: securityLogs,
        updatedAt: new Date().toISOString(),
      }, { merge: true }).catch(() => {});
    }

    return true;
  } catch (err) {
    console.warn("[STUDENT-SESSION] terminateSingleSession error:", err.message);
    return false;
  }
}

/**
 * Terminate All Other Sessions (Keep Current Device Active)
 */
async function terminateAllOtherSessions(userId, currentSessionId = "") {
  if (!userId) return false;
  try {
    const uId = String(userId);
    const curId = String(currentSessionId || "");

    let memSess = userMemorySessions.get(uId) || [];
    memSess.forEach(s => {
      if (s.sessionId !== curId) memoryRevokedSessions.add(s.sessionId);
    });
    memSess = memSess.filter(s => s.sessionId === curId);
    userMemorySessions.set(uId, memSess);

    const logEntry = {
      id: `log_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      action: "ALL_OTHER_DEVICES_TERMINATED",
      details: `Revoked all other active sessions across devices`,
      createdAt: Date.now(),
    };

    let memLogs = userMemorySecurityLogs.get(uId) || [];
    memLogs.unshift(logEntry);
    if (memLogs.length > 15) memLogs = memLogs.slice(0, 15);
    userMemorySecurityLogs.set(uId, memLogs);

    if (db) {
      const userRef = db.collection("users").doc(uId);
      const userSnap = await userRef.get().catch(() => null);
      let sessions = [];
      let securityLogs = [];
      if (userSnap && userSnap.exists) {
        const uData = userSnap.data() || {};
        sessions = Array.isArray(uData.activeSessions) ? uData.activeSessions : [];
        securityLogs = Array.isArray(uData.securityLogs) ? uData.securityLogs : [];
      } else {
        sessions = [...memSess];
        securityLogs = [...memLogs];
      }

      sessions.forEach(s => {
        if (s.sessionId !== curId) memoryRevokedSessions.add(s.sessionId);
      });
      sessions = sessions.filter(s => s.sessionId === curId);

      securityLogs.unshift(logEntry);
      // Auto-delete / roll after 15 events
      if (securityLogs.length > 15) securityLogs = securityLogs.slice(0, 15);

      await userRef.set({
        activeSessions: sessions,
        securityLogs: securityLogs,
        updatedAt: new Date().toISOString(),
      }, { merge: true }).catch(() => {});
    }

    return true;
  } catch (err) {
    console.warn("[STUDENT-SESSION] terminateAllOtherSessions error:", err.message);
    return false;
  }
}

/**
 * Terminate ALL Sessions for User (Complete Logout Everywhere)
 */
async function terminateAllUserSessions(userId) {
  if (!userId) return false;
  try {
    const uId = String(userId);

    let memSess = userMemorySessions.get(uId) || [];
    memSess.forEach(s => memoryRevokedSessions.add(s.sessionId));
    userMemorySessions.set(uId, []);

    const logEntry = {
      id: `log_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      action: "ALL_DEVICES_LOGGED_OUT",
      details: `All sessions logged out across all devices`,
      createdAt: Date.now(),
    };

    let memLogs = userMemorySecurityLogs.get(uId) || [];
    memLogs.unshift(logEntry);
    if (memLogs.length > 15) memLogs = memLogs.slice(0, 15);
    userMemorySecurityLogs.set(uId, memLogs);

    if (db) {
      const userRef = db.collection("users").doc(uId);
      const userSnap = await userRef.get().catch(() => null);
      let securityLogs = [];
      if (userSnap && userSnap.exists) {
        const uData = userSnap.data() || {};
        const sessions = Array.isArray(uData.activeSessions) ? uData.activeSessions : [];
        sessions.forEach(s => memoryRevokedSessions.add(s.sessionId));
        securityLogs = Array.isArray(uData.securityLogs) ? uData.securityLogs : [];
      } else {
        securityLogs = [...memLogs];
      }

      securityLogs.unshift(logEntry);
      // Auto-delete / roll after 15 events
      if (securityLogs.length > 15) securityLogs = securityLogs.slice(0, 15);

      await userRef.set({
        activeSessions: [],
        securityLogs: securityLogs,
        updatedAt: new Date().toISOString(),
      }, { merge: true }).catch(() => {});
    }

    return true;
  } catch (err) {
    console.warn("[STUDENT-SESSION] terminateAllUserSessions error:", err.message);
    return false;
  }
}

/**
 * Check if a session ID is revoked (0ms memory check)
 */
function isSessionRevokedSync(sessionId) {
  if (!sessionId) return false;
  return memoryRevokedSessions.has(String(sessionId));
}

async function isSessionRevoked(sessionId) {
  return isSessionRevokedSync(sessionId);
}

/**
 * Get Last 15 Security Updates for User from Firestore & Memory
 * Automatically capped at 15 items (older items auto-deleted)
 */
async function getUserSecurityLogs(userId, limit = 15) {
  if (!userId) return [];
  const maxLimit = Math.min(Number(limit) || 15, 15);
  const uId = String(userId);
  try {
    let logs = [];
    let userData = null;
    if (db) {
      const userSnap = await db.collection("users").doc(uId).get().catch(() => null);
      if (userSnap && userSnap.exists) {
        userData = userSnap.data() || {};
        if (Array.isArray(userData.securityLogs) && userData.securityLogs.length > 0) {
          logs = userData.securityLogs;
        }
      }
    }

    // Merge or fallback with in-memory logs
    const memLogs = userMemorySecurityLogs.get(uId) || [];
    if (logs.length === 0 && memLogs.length > 0) {
      logs = memLogs;
    }

    // If still empty (new user or fresh restart), supply initial login log with actual device & IP
    if (logs.length === 0) {
      let initialDevice = uId === "admin-root" ? "Master Admin Console" : "Active Student Device";
      let initialIp = "Active IP";
      if (userData) {
        if (userData.lastLoginDevice && typeof userData.lastLoginDevice === "string" && !userData.lastLoginDevice.includes("Verified Session")) {
          initialDevice = userData.lastLoginDevice;
        } else if (userData.deviceSpecs?.label) {
          initialDevice = userData.deviceSpecs.label;
        } else if (Array.isArray(userData.knownDevices) && userData.knownDevices.length > 0) {
          initialDevice = userData.knownDevices[0].summary || initialDevice;
          initialIp = userData.knownDevices[0].lastIp || initialIp;
        }
        if (userData.lastLoginIp && userData.lastLoginIp !== "127.0.0.1") {
          initialIp = userData.lastLoginIp;
        }
      }

      const initialLog = {
        id: `log_init_${Date.now()}`,
        action: "LOGIN",
        deviceName: initialDevice,
        ipAddress: initialIp,
        location: "India",
        details: `Active Session Verified on ${initialDevice}`,
        createdAt: Date.now(),
      };
      logs = [initialLog];
      // Save in memory
      userMemorySecurityLogs.set(uId, logs);
    }

    // Auto-delete / cap after 15 events
    return logs.slice(0, maxLimit);
  } catch (err) {
    console.warn("[STUDENT-SESSION] getUserSecurityLogs error:", err.message);
    const memLogs = userMemorySecurityLogs.get(uId) || [];
    return memLogs.slice(0, maxLimit);
  }
}

/**
 * Prune inactive sessions older than X days across all students in Firestore
 */
async function pruneInactiveSessions(days = 30) {
  const cutoff = Date.now() - (Number(days || 30) * 24 * 3600 * 1000);
  let cleanedCount = 0;
  pruneSessionCaches();
  if (!db) return { success: true, count: 0 };
  try {
    const snap = await db.collection("users").get();
    for (const doc of snap.docs) {
      const uData = doc.data() || {};
      const sessions = Array.isArray(uData.activeSessions) ? uData.activeSessions : [];
      const valid = sessions.filter(s => Number(s.lastActiveAt) > cutoff);
      if (valid.length !== sessions.length) {
        cleanedCount += (sessions.length - valid.length);
        await doc.ref.update({ activeSessions: valid }).catch(() => {});
      }
    }
    return { success: true, count: cleanedCount };
  } catch (err) {
    return { success: false, error: err.message, count: 0 };
  }
}

/**
 * Flush revoked session in-memory caches
 */
async function cleanRevokedSessions() {
  memoryRevokedSessions.clear();
  sessionActiveThrottle.clear();
  userMemorySecurityLogs.clear();
  userMemorySessions.clear();
  return { success: true, message: "Revoked session cache cleared." };
}

module.exports = {
  extractClientIp,
  extractGeoFromRequest,
  normalizeDeviceSpecs,
  sanitizeGpuLabel,
  normalizeArchitectureLabel,
  sanitizeDeviceOsAndName,
  cleanRamLabel,
  cleanStorageLabel,
  sanitizeStoredDeviceSpecs,
  pruneInactiveSessions,
  cleanRevokedSessions,
  recordActiveSession,
  recordSecurityActivity,
  touchSessionActive,
  getUserActiveSessions,
  terminateSingleSession,
  terminateAllOtherSessions,
  terminateAllUserSessions,
  isSessionRevoked,
  isSessionRevokedSync,
  getUserSecurityLogs,
  recordStudentAcademicActivity,
  formatDeviceIdentifier,
  recordUserLivePresence,
  clearUserLivePresence,
  getUserLivePresence,
  isUserOnlineNow,
  getLiveOnlineCount,
  getLiveOnlineUsers,
};
