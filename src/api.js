/**
 * Academic Cloud API Client
 * Free Study Material Platform Engine
 */

const API_BASE = "/api";

// Same-Origin High-Performance Stream Base (Guarantees httpOnly auth cookie delivery)
export const STREAM_BASE = "/api";
import { acquireNoteDocument } from "./utils/cdnFailover";
import { saveAuthSession, loadAuthSession, clearAuthSession, saveAuthToken } from "./utils/authIndexedDb";
import { getEffectiveTechConfig } from "./utils/hardwareAdaptiveEngine";
import { getHardwareFingerprintHash } from "./utils/deviceFingerprint";
import { BACKEND_CLUSTER_URLS } from "./config/clientConfig";
import "./utils/offlineQueue";

let inMemoryToken = null;
let inMemoryUser = null;

export function getAuthToken() {
  if (inMemoryToken) return inMemoryToken;
  if (typeof window !== "undefined" && window.__FSM_AUTH_TOKEN__) {
    inMemoryToken = window.__FSM_AUTH_TOKEN__;
    return inMemoryToken;
  }
  if (typeof localStorage !== "undefined") {
    const t = localStorage.getItem("vault_token") || localStorage.getItem("token") || localStorage.getItem("fsm_token");
    if (t) {
      inMemoryToken = t;
      return t;
    }
  }
  if (typeof sessionStorage !== "undefined") {
    const st = sessionStorage.getItem("vault_token") || sessionStorage.getItem("fsm_token");
    if (st) {
      inMemoryToken = st;
      return st;
    }
  }
  return null;
}

export function setAuthToken(token) {
  inMemoryToken = token || null;
  if (typeof window !== "undefined") {
    window.__FSM_AUTH_TOKEN__ = token || null;
  }
  if (token) {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("vault_token", token);
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("vault_token", token);
    }
    saveAuthSession(token, inMemoryUser || getCurrentUser()).catch(() => {});
  } else {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("vault_token");
      localStorage.removeItem("token");
      localStorage.removeItem("fsm_token");
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("vault_token");
      sessionStorage.removeItem("fsm_token");
      sessionStorage.removeItem("fsm_student_study_session_v1");
      sessionStorage.removeItem("fsm_admin_step_up_v1");
    }
    cachedAdminStepUpToken = null;
    cachedAdminStepUpExpiry = 0;
    clearAuthSession().catch(() => {});
  }
}

export function getCurrentUser() {
  if (inMemoryUser) return inMemoryUser;
  if (typeof window !== "undefined" && window.__FSM_CURRENT_USER__) {
    inMemoryUser = window.__FSM_CURRENT_USER__;
    return inMemoryUser;
  }
  try {
    if (typeof localStorage !== "undefined") {
      const userStr = localStorage.getItem("vault_user");
      if (userStr) {
        inMemoryUser = JSON.parse(userStr);
        return inMemoryUser;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function setCurrentUser(user) {
  inMemoryUser = user || null;
  if (typeof window !== "undefined") {
    window.__FSM_CURRENT_USER__ = user || null;
  }
  if (user) {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("vault_user", JSON.stringify(user));
    }
    saveAuthSession(inMemoryToken || getAuthToken(), user).catch(() => {});
  } else {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("vault_user");
    }
    clearAuthSession().catch(() => {});
  }
}

/**
 * Atomically clears all local client auth state (memory, window globals, localStorage, sessionStorage & IndexedDB)
 * when the backend confirms a session is expired or revoked.
 */
export function clearLocalAuthSession() {
  setAuthToken(null);
  setCurrentUser(null);
}

// Keep in-memory token/user state synchronized when cdnFailover refreshes or expires a session
if (typeof window !== "undefined") {
  window.addEventListener("fsm:auth-token-refreshed", (ev) => {
    const det = ev?.detail || {};
    if (det.token) {
      inMemoryToken = det.token;
      window.__FSM_AUTH_TOKEN__ = det.token;
    }
    if (det.user) {
      inMemoryUser = det.user;
      window.__FSM_CURRENT_USER__ = det.user;
    }
  });
  window.addEventListener("fsm:session-expired", () => {
    inMemoryToken = null;
    inMemoryUser = null;
    window.__FSM_AUTH_TOKEN__ = null;
    window.__FSM_CURRENT_USER__ = null;
  });
}

/**
 * Asynchronously restores authentication session from IndexedDB if localStorage was cleared
 * or uninitialized. Guarantees 0 false login prompts for students.
 */
export async function restoreAuthSessionFromStorage() {
  try {
    const existingToken = getAuthToken();
    const existingUser = getCurrentUser();
    if (existingToken && existingUser) {
      // Background sync to ensure IndexedDB has the latest
      saveAuthSession(existingToken, existingUser).catch(() => {});
      return { token: existingToken, user: existingUser };
    }

    const idbSession = await loadAuthSession();
    if (idbSession && (idbSession.token || idbSession.user)) {
      if (idbSession.token && !existingToken) {
        setAuthToken(idbSession.token);
      }
      if (idbSession.user && !existingUser) {
        setCurrentUser(idbSession.user);
      }
      return {
        token: idbSession.token || existingToken,
        user: idbSession.user || existingUser,
      };
    }
  } catch (err) {
    console.debug("[API] restoreAuthSessionFromStorage notice:", err);
  }
  return { token: getAuthToken(), user: getCurrentUser() };
}

// Client Stale-While-Revalidate Memory Cache for 0ms Reload Performance
const clientMemoryCache = new Map();

export function invalidateClientNotesCache() {
  for (const key of clientMemoryCache.keys()) {
    if (key.startsWith("notes_") || key === "branches" || key === "subjects") {
      clientMemoryCache.delete(key);
    }
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("fsm_offline_notes");
      localStorage.removeItem("fsm_cached_notes");
    }
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("fsm_offline_notes");
      sessionStorage.removeItem("fsm_cached_notes");
    }
  } catch (_) {}
}

// 🛡️ Admin Step-Up Token Cache (9-min TTL so destructive admin actions stay authorized smoothly)
let cachedAdminStepUpToken = null;
let cachedAdminStepUpExpiry = 0;

function getCachedAdminStepUpToken() {
  const now = Date.now();
  if (cachedAdminStepUpToken && now < cachedAdminStepUpExpiry) {
    return cachedAdminStepUpToken;
  }
  if (typeof sessionStorage !== "undefined") {
    try {
      const raw = sessionStorage.getItem("fsm_admin_step_up_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.token && parsed?.expiresAt && now < parsed.expiresAt) {
          cachedAdminStepUpToken = parsed.token;
          cachedAdminStepUpExpiry = parsed.expiresAt;
          return parsed.token;
        }
        sessionStorage.removeItem("fsm_admin_step_up_v1");
      }
    } catch (_) {}
  }
  cachedAdminStepUpToken = null;
  cachedAdminStepUpExpiry = 0;
  return null;
}

function setCachedAdminStepUpToken(token, expiresInSec = 600) {
  if (!token) {
    cachedAdminStepUpToken = null;
    cachedAdminStepUpExpiry = 0;
    if (typeof sessionStorage !== "undefined") {
      try { sessionStorage.removeItem("fsm_admin_step_up_v1"); } catch (_) {}
    }
    return;
  }
  const ttlMs = Math.max(60, Number(expiresInSec || 600) - 30) * 1000;
  cachedAdminStepUpToken = token;
  cachedAdminStepUpExpiry = Date.now() + ttlMs;
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.setItem(
        "fsm_admin_step_up_v1",
        JSON.stringify({ token, expiresAt: cachedAdminStepUpExpiry })
      );
    } catch (_) {}
  }
}

async function request(endpoint, options = {}) {
  const token = getAuthToken();
  const headers = {
    ...options.headers,
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // Auto-attach valid Step-Up token on sensitive admin actions if already authorized in last 9 mins
  if (String(endpoint || "").startsWith("/admin/") && !headers["x-step-up-token"]) {
    const stepUpTok = getCachedAdminStepUpToken();
    if (stepUpTok) {
      headers["x-step-up-token"] = stepUpTok;
    }
  }

  // Emergency Admin Bypass Support (allows admin to access platform during maintenance or IP restrictions)
  if (typeof window !== "undefined") {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const bypass = urlParams.get("admin_bypass") || urlParams.get("bypass") || sessionStorage.getItem("admin_bypass");
      if (bypass) {
        sessionStorage.setItem("admin_bypass", bypass);
        headers["x-admin-bypass"] = bypass;
      }
    } catch (_) {}
  }

  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  if (!headers["X-Device-Fp"] && !headers["x-device-fp"]) {
    try {
      const fpHash = await getHardwareFingerprintHash();
      if (fpHash) headers["X-Device-Fp"] = fpHash;
    } catch (_) {}
  }

  let res;
  let lastFetchErr = null;
  try {
    res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      credentials: "include",
      headers,
    });
  } catch (fetchErr) {
    lastFetchErr = fetchErr;
  }

  // 🛡️ Multi-Backend Intelligent Failover:
  // If local/origin backend is offline (502/503/504) OR returned a stale-node 404/405 HTML/catch-all
  // response for a newer route, automatically failover to live cluster nodes (Backend 2 & Backend 3)
  let isStaleNodeError = false;
  if (res && [404, 405, 403].includes(res.status)) {
    const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
    if ((res.status === 404 || res.status === 405) && ct.includes("text/html")) {
      isStaleNodeError = true;
    } else if (ct.includes("application/json")) {
      try {
        const probe = await res.clone().json();
        const codeStr = `${probe?.code || ""} ${probe?.error || ""}`.toUpperCase();
        if (
          (res.status === 404 && probe?.message === "Resource not found") ||
          (res.status === 403 && codeStr.includes("CSRF"))
        ) {
          isStaleNodeError = true;
        }
      } catch (_) {}
    }
  }
  const isUnreachable = !res || [502, 503, 504].includes(res.status) || isStaleNodeError;
  if (isUnreachable && typeof window !== "undefined") {
    const clusterBackends = Array.isArray(BACKEND_CLUSTER_URLS) && BACKEND_CLUSTER_URLS.length > 0
      ? BACKEND_CLUSTER_URLS
      : [
          "https://freestudymaterial1.onrender.com",
          "https://freestudymaterial2.onrender.com",
          "https://freestudymaterial.onrender.com",
        ];
    for (const clusterOrigin of clusterBackends) {
      try {
        const cleanEp = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
        const fallbackRes = await fetch(`${clusterOrigin}/api${cleanEp}`, {
          ...options,
          credentials: "include",
          headers,
          signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
        });
        const fCt = (fallbackRes?.headers?.get?.("content-type") || "").toLowerCase();
        const fallbackIsStaleHtml404 = (fallbackRes?.status === 404 || fallbackRes?.status === 405) && fCt.includes("text/html");
        if (fallbackRes && !fallbackIsStaleHtml404 && (fallbackRes.ok || (fallbackRes.status < 500 && fallbackRes.status !== 402))) {
          res = fallbackRes;
          lastFetchErr = null;
          break;
        }
      } catch (_) {}
    }
  }

  if (!res && lastFetchErr) {
    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
    const msg = isOffline
      ? "You are currently offline. Please check your internet connection."
      : "Backend server is temporarily unreachable. Please check your connection or ensure the server is running.";
    const netErr = new Error(msg);
    netErr.status = 503;
    netErr.original = lastFetchErr;
    throw netErr;
  }

  let data = {};
  const rawText = await res.text().catch(() => "");
  try {
    data = JSON.parse(rawText);
  } catch (_) {
    // Sanitize any raw HTML or error pages (e.g. Render 503 / Service Suspended)
    if (rawText && (rawText.includes("<") || rawText.includes("<!DOCTYPE") || rawText.includes("<html") || rawText.includes("Service Suspended") || rawText.includes("<body"))) {
      data = {
        success: false,
        error: "CLUSTER_WAKING_UP",
        message: "Cloud cluster node is waking up from sleep. Please click refresh in a few seconds.",
      };
    } else if (rawText && rawText.length < 500) {
      data = { message: rawText.trim() };
    }
  }

  if (!res.ok) {
    // 🛡️ Automatic Admin Step-Up Re-Authentication (HTTP 428 STEP_UP_REQUIRED)
    // Seamlessly prompts for admin password confirmation, obtains a 10-min step-up token, and replays the action
    if (
      res.status === 428 &&
      (data?.code === "STEP_UP_REQUIRED" || data?.requiresStepUp) &&
      !options._stepUpRetried &&
      endpoint !== "/admin/step-up-verify" &&
      typeof window !== "undefined" &&
      typeof window.prompt === "function"
    ) {
      setCachedAdminStepUpToken(null);
      const pwd = window.prompt(
        "🔐 Admin Step-Up Security Confirmation Required\n\nYour admin session is older than 10 minutes. Enter your Administrator password to authorize this sensitive operation:"
      );
      if (!pwd || !pwd.trim()) {
        const cancelErr = new Error("Operation cancelled: Admin Step-Up password confirmation is required.");
        cancelErr.status = 428;
        cancelErr.data = data;
        throw cancelErr;
      }
      const verifyRes = await request("/admin/step-up-verify", {
        method: "POST",
        body: JSON.stringify({ password: pwd }),
        _stepUpRetried: true,
      });
      if (verifyRes && verifyRes.stepUpToken) {
        setCachedAdminStepUpToken(verifyRes.stepUpToken, verifyRes.expiresIn || 600);
        return request(endpoint, {
          ...options,
          headers: {
            ...(options.headers || {}),
            "x-step-up-token": verifyRes.stepUpToken,
          },
          _stepUpRetried: true,
        });
      }
    }

    // 🔄 Automatic single-retry for idempotent GET requests when server cluster is waking up from sleep
    const isGet = !options.method || options.method.toUpperCase() === "GET";
    const isWakingUp = res.status === 503 || res.status === 502 || data?.error === "CLUSTER_WAKING_UP";
    if (isGet && isWakingUp && !options._isRetry) {
      await new Promise((r) => setTimeout(r, 1500));
      return request(endpoint, { ...options, _isRetry: true });
    }

    let errMsg = data.message || data.error || data.details || (typeof data === "string" && data ? data : "");
    if (typeof errMsg === "string" && (errMsg.includes("<") || errMsg.includes("Service Suspended") || errMsg.includes("<!DOCTYPE") || errMsg.includes("html"))) {
      errMsg = "Cloud cluster node is waking up from sleep. Please click refresh in a few seconds.";
    }
    if (!errMsg) {
      if (res.status === 500) {
        errMsg = "Backend server error (Status 500). Please verify your backend server is running on port 5000 (`npm start`).";
      } else if (res.status === 502 || res.status === 504) {
        errMsg = "Backend server is offline or unreachable on port 5000. Please run `npm start` in your terminal.";
      } else {
        errMsg = `Request failed with status ${res.status}`;
      }
    }
    if (res.status === 429 && (data.error === "SECURITY_JAIL" || data.incidentId || data.isJailed)) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("fsm:security-detained", { detail: data }));
      }
    }
    const err = new Error(errMsg);
    err.data = data;
    err.field = data?.field || (data && typeof data === "object" ? data.field : null);
    err.status = res.status;
    if (data.maintenance || res.status === 503) {
      err.maintenance = Boolean(data.maintenance);
      err.title = data.title;
      err.estimatedEnd = data.estimatedEnd;
    }
    throw err;
  }

  return data;
}

// 🛡️ High-Entropy Client Device Specs Cache (eagerly resolved + invalidates memoized specs on update)
let cachedHighEntropySpecs = null;
let cachedBatteryInfo = null;
let cachedIsBrave = false;
let _memoizedDeviceSpecs = null;

function invalidateMemoizedDeviceSpecs() {
  _memoizedDeviceSpecs = null;
}

const highEntropyPromise =
  typeof navigator !== "undefined" && navigator.userAgentData?.getHighEntropyValues
    ? navigator.userAgentData
        .getHighEntropyValues(["model", "platform", "platformVersion", "architecture", "bitness", "fullVersionList"])
        .then((vals) => {
          cachedHighEntropySpecs = vals;
          invalidateMemoizedDeviceSpecs();
          return vals;
        })
        .catch(() => null)
    : Promise.resolve(null);

const braveDetectPromise =
  typeof navigator !== "undefined" && navigator.brave && typeof navigator.brave.isBrave === "function"
    ? navigator.brave
        .isBrave()
        .then((isB) => {
          if (isB) {
            cachedIsBrave = true;
            invalidateMemoizedDeviceSpecs();
          }
          return Boolean(isB);
        })
        .catch(() => false)
    : Promise.resolve(false);

const batteryPromise =
  typeof navigator !== "undefined" && typeof navigator.getBattery === "function"
    ? navigator
        .getBattery()
        .then((bat) => {
          if (bat) {
            cachedBatteryInfo = {
              level: Math.round((bat.level || 0) * 100),
              charging: Boolean(bat.charging),
            };
            invalidateMemoizedDeviceSpecs();
          }
          return cachedBatteryInfo;
        })
        .catch(() => null)
    : Promise.resolve(null);

// 💾 Fast Eager Client Storage & Hardware Cache (invalidates memoized specs when resolved)
let cachedStorageEstimate = null;
let storageEstimatePromise = Promise.resolve(null);
function refreshStorageEstimate() {
  if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.estimate === "function") {
    storageEstimatePromise = navigator.storage
      .estimate()
      .then((est) => {
        if (est && est.quota) {
          const quotaGB = Number((est.quota / (1024 * 1024 * 1024)).toFixed(1));
          const usageMB = Number(((est.usage || 0) / (1024 * 1024)).toFixed(1));
          cachedStorageEstimate = {
            quotaGB,
            usageMB,
            rawQuota: est.quota,
            rawUsage: est.usage || 0,
            label: `${quotaGB} GB Browser Sandbox (${usageMB} MB Used)`,
            shortLabel: `${quotaGB} GB Browser Quota`,
          };
          invalidateMemoizedDeviceSpecs();
        }
        return cachedStorageEstimate;
      })
      .catch(() => null);
    return storageEstimatePromise;
  }
  return Promise.resolve(null);
}

if (typeof window !== "undefined") {
  refreshStorageEstimate();
}

export function cleanGpuRendererString(rawRenderer = "") {
  if (!rawRenderer || typeof rawRenderer !== "string") return "";
  let s = rawRenderer.trim();
  if (!s) return "";
  if (/^brave$/i.test(s)) return "Privacy-Masked GPU (Brave)";

  // Unwrap full outer ANGLE(...) safely without truncating on inner "(R)" or "(TM)"
  if (/^ANGLE\s*\(/i.test(s)) {
    const startIdx = s.indexOf("(");
    const endIdx = s.lastIndexOf(")");
    let inner = endIdx > startIdx ? s.slice(startIdx + 1, endIdx).trim() : s.slice(startIdx + 1).trim();
    const firstComma = inner.indexOf(",");
    if (firstComma !== -1) {
      const afterVendor = inner.slice(firstComma + 1).trim();
      if (afterVendor) inner = afterVendor;
    }
    s = inner;
  }

  s = s
    .replace(/^ANGLE\s+Metal\s+Renderer:\s*/i, "")
    .replace(/,\s*(D3D\d+|Direct3D\d*|OpenGL.*|Vulkan.*|Metal.*|Unspecified Version)$/i, "")
    .replace(/\s*\(0x[0-9a-fA-F]+\)/g, "")
    .replace(/\s*Direct3D\d+.*$/i, "")
    .replace(/\s*OpenGL(?:\s+ES)?\s*[0-9.]*.*$/i, "")
    .replace(/\s*Vulkan.*$/i, "")
    .replace(/\s*vs_\d+_\d+.*$/i, "")
    .replace(/\((?:R|TM)\)/gi, "")
    .replace(/[™®]/g, "")
    .replace(/\((?:R|TM)$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (/^intel$/i.test(s)) return "Intel Graphics";
  if (/^adreno$/i.test(s)) return "Adreno GPU";
  return s.slice(0, 80);
}

/**
 * Estimate physical device storage tier from browser storage quota & platform.
 * Clearly labeled as estimated because browsers intentionally sandbox real physical disk size.
 */
export function estimateRealDeviceRom({
  quotaGB = 0,
  memoryGB = 0,
  cores = 4,
  isMobile = false,
  brand = "",
  model = "",
  os = "",
} = {}) {
  const brandModelStr = `${brand} ${model} ${os}`.toLowerCase();
  const isApple = brand === "Apple" || /iphone|ipad|macintosh|mac\s*os|ios|darwin/i.test(brandModelStr);
  const q = Number(quotaGB || 0);
  const mem = Number(memoryGB || 0);
  const c = Number(cores || 4);

  // 1. Apple Ecosystem (MacBook, iMac, iPhone, iPad)
  if (isApple) {
    if (!isMobile || /macintosh|mac\s*os|macbook|apple\s*m\d/i.test(brandModelStr)) {
      if (q >= 400 || c >= 12) return { romGB: 1024, storage: "~1 TB Apple SSD (Est.)", type: "Apple Unified SSD" };
      if (q >= 180 || c >= 10) return { romGB: 512, storage: "~512 GB Apple SSD (Est.)", type: "Apple Unified SSD" };
      return { romGB: 256, storage: "~256 GB Apple SSD (Est.)", type: "Apple Unified SSD" };
    }
    if (/pro\s*max/i.test(model) || /15.*pro\s*max|16.*pro\s*max/i.test(model)) {
      return { romGB: 256, storage: "~256 GB Apple NVMe (Est.)", type: "Apple NVMe Flash" };
    }
    if (/ipad/i.test(brandModelStr)) {
      return { romGB: 128, storage: "~128 GB Apple Storage (Est.)", type: "Apple Flash Storage" };
    }
    if (/iphone\s*(11|xr|x|xs|8|7)/i.test(model)) {
      return { romGB: 64, storage: "~64 GB Apple NVMe (Est.)", type: "Apple NVMe Flash" };
    }
    return { romGB: 128, storage: "~128 GB Apple NVMe (Est.)", type: "Apple NVMe Flash" };
  }

  // 2. Desktop / Laptop (Windows, Linux, ChromeOS)
  // On Chromium desktop, origin quota is ~60% of total disk space (e.g. 256GB SSD -> ~140-150GB quota; 512GB -> ~280-300GB; 1TB -> ~550-600GB)
  if (!isMobile) {
    if (q >= 420) return { romGB: 1024, storage: "~1 TB SSD (Est.)", type: "NVMe SSD" };
    if (q >= 200) return { romGB: 512, storage: "~512 GB SSD (Est.)", type: "NVMe SSD" };
    if (q >= 90) return { romGB: 256, storage: "~256 GB SSD (Est.)", type: "SSD" };
    if (q >= 35) return { romGB: 128, storage: "~128 GB SSD (Est.)", type: "SSD" };
    // Fallback only if quota was unavailable (e.g. private/incognito window)
    if (c >= 12 && mem >= 8) return { romGB: 512, storage: "~512 GB SSD (Est.)", type: "SSD" };
    return { romGB: 256, storage: "~256 GB SSD (Est.)", type: "SSD" };
  }

  // 3. Android Mobile
  // On Chromium Android, origin quota is ~60% of free/total user partition
  if (q >= 220) return { romGB: 512, storage: "~512 GB ROM (Est.)", type: "UFS Storage" };
  if (q >= 95) return { romGB: 256, storage: "~256 GB ROM (Est.)", type: "UFS Storage" };
  if (q >= 35) return { romGB: 128, storage: "~128 GB ROM (Est.)", type: "UFS Storage" };
  if (q >= 12) return { romGB: 64, storage: "~64 GB ROM (Est.)", type: "Flash ROM" };
  if (mem >= 8 && c >= 8) return { romGB: 128, storage: "~128 GB ROM (Est.)", type: "UFS Storage" };
  if (mem >= 4 || c >= 6) return { romGB: 128, storage: "~128 GB ROM (Est.)", type: "UFS Storage" };
  return { romGB: 64, storage: "~64 GB ROM (Est.)", type: "Flash ROM" };
}

/**
 * Capture crystal-clear, accurate hardware specifications and human-readable device model
 */
export function getClientDeviceSpecs(forceRefresh = false) {
  if (_memoizedDeviceSpecs && !forceRefresh) return _memoizedDeviceSpecs;
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      deviceName: "Desktop Web",
      deviceType: "desktop",
      brand: "Desktop",
      model: "Web",
      os: "Web",
      osVersion: "",
      architecture: "",
      bitness: "",
      browser: "Browser",
      browserVersion: "",
      appMode: "Web Browser",
      cores: 4,
      memoryGB: null,
      memoryCapped: false,
      memoryLabel: "Unknown",
      gpuRenderer: "",
      gpuVendor: "",
      storage: "~256 GB SSD (Est.)",
      storageGB: 256,
      romGB: 256,
      realRomGB: 256,
      realRomLabel: "~256 GB SSD (Est.)",
      browserQuotaGB: 0,
      browserUsageMB: 0,
      isMobile: false,
      isTouch: false,
      maxTouchPoints: 0,
      screen: "1920x1080",
      viewport: "1920x1080",
      pixelRatio: 1,
      colorDepth: 24,
      networkType: "",
      downlinkMbps: null,
      rttMs: null,
      saveData: false,
      batteryLevel: null,
      batteryCharging: null,
      timezone: "",
      language: "",
      pagePath: "/",
    };
  }

  try {
    const ua = navigator.userAgent || "";
    const chPlatform = (cachedHighEntropySpecs?.platform || navigator.userAgentData?.platform || "").trim();
    const chPlatformVer = (cachedHighEntropySpecs?.platformVersion || "").trim();
    const chArch = (cachedHighEntropySpecs?.architecture || "").trim();
    const chBitness = (cachedHighEntropySpecs?.bitness || "").trim();
    const maxTouchPoints = Number(navigator.maxTouchPoints || 0);
    const isTouch = "ontouchstart" in window || maxTouchPoints > 0;

    // Platform-accurate mobile/tablet detection (NEVER mark a resized Windows/Mac/Linux desktop window as Mobile!)
    const isIphone = /iPhone/i.test(ua);
    const isIpad = /iPad/i.test(ua) || (navigator.platform === "MacIntel" && maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua) || chPlatform.toLowerCase() === "android";
    const isWindows = /Windows/i.test(ua) || chPlatform.toLowerCase() === "windows";
    const isMacDesktop = (/Macintosh|Mac OS X/i.test(ua) || chPlatform.toLowerCase() === "macos") && !isIphone && !isIpad;
    const isChromeOS = /CrOS/i.test(ua) || chPlatform.toLowerCase() === "chrome os";
    const isLinuxDesktop = /Linux/i.test(ua) && !isAndroid && !isChromeOS;

    const isMobile = Boolean(
      isIphone ||
      isAndroid ||
      navigator.userAgentData?.mobile === true ||
      (!isWindows && !isMacDesktop && !isLinuxDesktop && !isChromeOS && !isIpad && /webOS|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua))
    );
    const deviceType = isIpad ? "tablet" : (isMobile ? "mobile" : "desktop");

    // Accurate CPU logical threads & honest RAM detection
    const rawCores = Number(navigator.hardwareConcurrency || 0);
    let cores = rawCores > 0 ? rawCores : (isIphone ? 6 : 4);
    const hasDeviceMemoryApi = typeof navigator.deviceMemory === "number" && navigator.deviceMemory > 0;
    const rawMemoryGB = hasDeviceMemoryApi ? Number(navigator.deviceMemory) : null;
    // Chromium spec caps navigator.deviceMemory at 8 GB for privacy (so 16GB/32GB/64GB machines report 8)
    const memoryCapped = Boolean(hasDeviceMemoryApi && rawMemoryGB >= 8);
    let memoryGB = rawMemoryGB;
    let memoryLabel = "";
    if (hasDeviceMemoryApi) {
      memoryLabel = memoryCapped ? `${rawMemoryGB}+ GB RAM (Browser Cap)` : `${rawMemoryGB} GB RAM`;
    } else if (isMacDesktop) {
      memoryLabel = "Unified Memory (Hidden by Safari/Firefox)";
    } else if (isIphone || isIpad) {
      memoryLabel = "Apple RAM (Hidden by Safari)";
    } else {
      memoryLabel = "Hidden by Browser";
    }

    const screenRes = typeof screen !== "undefined" ? `${screen.width}x${screen.height}` : "";
    const viewport = `${window.innerWidth}x${window.innerHeight}`;
    const dpr = Number((window.devicePixelRatio || 1).toFixed(2));
    const colorDepth = typeof screen !== "undefined" ? Number(screen.colorDepth || 24) : 24;

    // Real GPU Engine Detection (WebGL unmasked vendor & renderer)
    let gpuRenderer = "";
    let gpuVendor = "";
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (gl) {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        if (dbg) {
          const rawRend = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "";
          const rawVend = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || "";
          gpuRenderer = cleanGpuRendererString(rawRend);
          gpuVendor = String(rawVend || "").replace(/Google Inc\.\s*\(([^)]+)\)/i, "$1").trim().slice(0, 48);
        }
        // Release WebGL context cleanly so we never leak GPU handles
        const loseExt = gl.getExtension("WEBGL_lose_context");
        if (loseExt) loseExt.loseContext();
      }
    } catch (_) {}

    const quotaGB = cachedStorageEstimate?.quotaGB || 0;
    const usageMB = cachedStorageEstimate?.usageMB || 0;

    let os = "Unknown OS";
    let osVersion = chPlatformVer || "";
    let brand = "";
    let model = "";
    let browser = "Browser";
    let browserVersion = "";

    // 1. Detect OS & Hardware Model accurately
    if (isIphone) {
      brand = "Apple";
      const m = ua.match(/OS\s([0-9_]+)/i);
      osVersion = m ? m[1].replace(/_/g, ".") : "";
      os = osVersion ? `iOS ${osVersion}` : "iOS";
      const maxDim = Math.max(screen.width, screen.height);
      const minDim = Math.min(screen.width, screen.height);

      if (maxDim === 956 && minDim === 440) model = "iPhone 16 Pro Max";
      else if (maxDim === 874 && minDim === 402) model = "iPhone 16 Pro";
      else if (maxDim === 932 && minDim === 430) model = "iPhone 14/15/16 Plus / Pro Max";
      else if (maxDim === 852 && minDim === 393) model = "iPhone 14/15/16 / Pro";
      else if (maxDim === 926 && minDim === 428) model = "iPhone 12/13/14 Pro Max";
      else if (maxDim === 844 && minDim === 390) model = "iPhone 12/13/14";
      else if (maxDim === 896 && minDim === 414) model = dpr >= 3 ? "iPhone XS/11 Pro Max" : "iPhone XR / 11";
      else if (maxDim === 812 && minDim === 375) model = dpr >= 3 ? "iPhone X / XS / 11 Pro" : "iPhone 12/13 mini";
      else if (maxDim === 667 && minDim === 375) model = "iPhone SE / 8";
      else model = "iPhone";
    } else if (isIpad) {
      brand = "Apple";
      const m = ua.match(/OS\s([0-9_]+)/i);
      osVersion = m ? m[1].replace(/_/g, ".") : "";
      os = osVersion ? `iPadOS ${osVersion}` : "iPadOS";
      model = "iPad";
    } else if (isAndroid) {
      const m = ua.match(/Android\s([0-9.]+)/i);
      const cleanPlatVer = chPlatformVer && chPlatformVer !== "0.0.0" ? chPlatformVer.replace(/\.0+$/, "") : "";
      osVersion = cleanPlatVer || (m ? m[1] : "");
      os = osVersion ? `Android ${osVersion}` : "Android";

      const rawModel = cachedHighEntropySpecs?.model || navigator.userAgentData?.model || "";
      if (rawModel && rawModel.toLowerCase() !== "k" && rawModel.toLowerCase() !== "android") {
        model = rawModel.trim();
      } else {
        const buildM = ua.match(/;\s([^;)]+)\sBuild\//i);
        if (buildM && buildM[1] && buildM[1].trim().toLowerCase() !== "k") {
          model = buildM[1].trim();
        }
      }

      const checkStr = `${ua} ${model}`;
      if (/SM-|Samsung/i.test(checkStr)) brand = "Samsung Galaxy";
      else if (/Redmi|MI\s|POCO|Xiaomi|2[1-5]\d{2}[0-9A-Z]/i.test(checkStr)) brand = "Xiaomi / Redmi";
      else if (/Pixel/i.test(checkStr)) brand = "Google Pixel";
      else if (/OnePlus|CPH2[4-6]\d{2}/i.test(checkStr)) brand = "OnePlus";
      else if (/Vivo|V2\d{3}|iQOO/i.test(checkStr)) brand = "Vivo / iQOO";
      else if (/Realme|RMX\d{4}/i.test(checkStr)) brand = "Realme";
      else if (/Oppo|CPH\d{4}/i.test(checkStr)) brand = "Oppo";
      else if (/Moto|XT\d{4}/i.test(checkStr)) brand = "Motorola";
      else if (/Nothing|A0\d{2}/i.test(checkStr)) brand = "Nothing Phone";
      else if (/Infinix|TECNO|itel/i.test(checkStr)) brand = "Transsion (Infinix/Tecno)";
      else brand = "Android Phone";
    } else if (isWindows) {
      brand = "Windows PC";
      if (chPlatformVer) {
        const major = parseInt(chPlatformVer.split(".")[0], 10);
        if (!isNaN(major) && major >= 13) {
          os = "Windows 11";
          osVersion = "11";
        } else if (!isNaN(major) && major >= 1) {
          os = "Windows 10";
          osVersion = "10";
        } else {
          os = "Windows 10/11";
        }
      } else if (/Windows NT 10\.0/i.test(ua)) {
        os = "Windows 10/11";
      } else if (/Windows NT 6\.3/i.test(ua)) {
        os = "Windows 8.1";
      } else if (/Windows NT 6\.1/i.test(ua)) {
        os = "Windows 7";
      } else {
        os = "Windows";
      }
      const archStr = chArch ? (chBitness ? `${chArch}_${chBitness}`.replace("x86_64", "x64") : chArch) : (/Win64|x64|WOW64/i.test(ua) ? "x64" : "");
      model = archStr ? `PC (${archStr})` : "PC";
    } else if (isMacDesktop) {
      brand = "Apple";
      const macM = ua.match(/Mac OS X\s([0-9_]+)/i);
      osVersion = chPlatformVer || (macM ? macM[1].replace(/_/g, ".") : "");
      os = osVersion ? `macOS ${osVersion}` : "macOS";
      const mMatch = gpuRenderer.match(/Apple M\d(\s*(Pro|Max|Ultra))?/i);
      const isAppleSilicon = Boolean(mMatch) || chArch.toLowerCase() === "arm" || (cores >= 8 && !/Intel|AMD|Radeon/i.test(gpuRenderer));
      const chipName = mMatch ? mMatch[0] : (isAppleSilicon ? "Apple Silicon" : "Intel");
      model = `Mac (${chipName})`;
    } else if (isChromeOS) {
      brand = "Chromebook";
      os = "ChromeOS";
      model = "Chromebook";
    } else if (isLinuxDesktop) {
      brand = "Linux PC";
      os = /Ubuntu/i.test(ua) ? "Ubuntu Linux" : (/Fedora/i.test(ua) ? "Fedora Linux" : "Linux");
      model = "PC";
    }

    // 2. Detect Exact Browser + Version
    const fullVersions = Array.isArray(cachedHighEntropySpecs?.fullVersionList) ? cachedHighEntropySpecs.fullVersionList : [];
    const findBrandVer = (pattern) => {
      const hit = fullVersions.find((b) => pattern.test(b.brand || ""));
      return hit?.version ? String(hit.version).split(".")[0] : "";
    };

    if (/EdgA?\/([0-9]+)/i.test(ua)) {
      browser = "Microsoft Edge";
      browserVersion = findBrandVer(/Edge/i) || (ua.match(/EdgA?\/([0-9]+)/i)?.[1] || "");
    } else if (/SamsungBrowser\/([0-9]+)/i.test(ua)) {
      browser = "Samsung Internet";
      browserVersion = ua.match(/SamsungBrowser\/([0-9]+)/i)?.[1] || "";
    } else if (cachedIsBrave || /Brave/i.test(ua)) {
      browser = "Brave Browser";
      browserVersion = findBrandVer(/Brave|Chrom/i) || (ua.match(/Chrome\/([0-9]+)/i)?.[1] || "");
    } else if (/OPR\/([0-9]+)|Opera\/([0-9]+)/i.test(ua)) {
      browser = "Opera";
      browserVersion = ua.match(/(?:OPR|Opera)\/([0-9]+)/i)?.[1] || "";
    } else if (/Firefox\/([0-9]+)/i.test(ua)) {
      browser = "Firefox";
      browserVersion = ua.match(/Firefox\/([0-9]+)/i)?.[1] || "";
    } else if (/Chrome\/([0-9]+)/i.test(ua)) {
      browser = isMobile ? "Chrome Mobile" : "Google Chrome";
      browserVersion = findBrandVer(/Google Chrome|Chromium/i) || (ua.match(/Chrome\/([0-9]+)/i)?.[1] || "");
    } else if (/Safari\/([0-9]+)/i.test(ua) && !/Chrome/i.test(ua)) {
      browser = isMobile ? "Mobile Safari" : "Safari";
      browserVersion = ua.match(/Version\/([0-9.]+)/i)?.[1] || "";
    }

    const browserWithVer = browserVersion ? `${browser} ${browserVersion}` : browser;
    const isStandalonePwa =
      (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
      navigator.standalone === true;
    const appMode = isStandalonePwa ? "Installed PWA App" : "Web Browser";

    // Network telemetry (Network Information API when available)
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    const networkType = conn ? String(conn.type && conn.type !== "unknown" ? `${conn.type}/${conn.effectiveType || ""}`.replace(/\/$/, "") : (conn.effectiveType || "")).toUpperCase() : "";
    const downlinkMbps = conn && typeof conn.downlink === "number" ? Number(conn.downlink.toFixed(1)) : null;
    const rttMs = conn && typeof conn.rtt === "number" ? Math.round(conn.rtt) : null;
    const saveData = Boolean(conn?.saveData);

    // Locale & Timezone
    let timezone = "";
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (_) {}
    const language = navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : "") || "";

    // Architecture display (avoid double nested parentheses)
    const cleanArchName =
      chArch.toLowerCase() === "x86" && chBitness === "64"
        ? "x64"
        : chArch.toLowerCase() === "arm" && chBitness === "64"
          ? "ARM64"
          : chArch;
    const architecture = cleanArchName
      ? (cleanArchName === "ARM64" ? "ARM64" : (chBitness ? `${cleanArchName} (${chBitness}-bit)` : cleanArchName))
      : (/Win64|x64|x86_64|WOW64/i.test(ua) ? "x64 (64-bit)" : (/aarch64|arm64/i.test(ua) ? "ARM64" : ""));

    // 3. Assemble clear, accurate human device name
    let deviceName = "";
    if (brand === "Apple") {
      deviceName = `${model || "Apple Device"} (${os}) • ${browserWithVer}`;
    } else if (brand === "Windows PC") {
      deviceName = `${os} ${model || "PC"} • ${browserWithVer}`;
    } else if (brand && brand !== "Android Phone") {
      const modelPart = model ? ` (${model})` : "";
      deviceName = `${brand}${modelPart} • ${os} • ${browserWithVer}`;
    } else if (model) {
      deviceName = `${model} • ${os} • ${browserWithVer}`;
    } else {
      deviceName = `${isMobile ? "Android Mobile" : "Desktop PC"} (${os}) • ${browserWithVer}`;
    }

    if (screenRes && screenRes !== "0x0") {
      deviceName += ` [${screenRes}]`;
    }

    const realRom = estimateRealDeviceRom({
      quotaGB,
      memoryGB: memoryGB || 4,
      cores,
      isMobile,
      brand,
      model,
      os,
    });

    const effectiveMemForTier = memoryGB || (isMacDesktop ? 8 : 4);
    const tier =
      (!isMobile && cores >= 8 && effectiveMemForTier >= 8)
        ? "workstation"
        : (effectiveMemForTier >= 8 && cores >= 6)
        ? "high"
        : (effectiveMemForTier <= 2 || cores <= 2)
        ? "ultra_low"
        : "mid";

    _memoizedDeviceSpecs = {
      deviceName,
      deviceType,
      brand: brand || "Student Device",
      model: model || "",
      os,
      osVersion,
      architecture,
      bitness: chBitness || "",
      browser,
      browserVersion,
      browserWithVer,
      appMode,
      cores,
      memoryGB,
      memoryCapped,
      memoryLabel,
      gpuRenderer,
      gpuVendor,
      storage: realRom.storage,
      storageGB: realRom.romGB,
      romGB: realRom.romGB,
      realRomGB: realRom.romGB,
      realRomLabel: realRom.storage,
      browserQuotaGB: quotaGB,
      browserUsageMB: usageMB,
      isMobile,
      isTouch,
      maxTouchPoints,
      screen: screenRes,
      viewport,
      pixelRatio: dpr,
      colorDepth,
      networkType,
      downlinkMbps,
      rttMs,
      saveData,
      batteryLevel: cachedBatteryInfo ? cachedBatteryInfo.level : null,
      batteryCharging: cachedBatteryInfo ? cachedBatteryInfo.charging : null,
      timezone,
      language,
      pagePath: typeof window !== "undefined" ? (window.location.pathname || "/") : "/",
      tier,
      label: deviceName,
    };
    return _memoizedDeviceSpecs;
  } catch (_) {
    return {
      deviceName: "Active Student Device",
      deviceType: "desktop",
      brand: "Student Device",
      model: "",
      os: "Web",
      osVersion: "",
      architecture: "",
      bitness: "",
      browser: "Browser",
      browserVersion: "",
      appMode: "Web Browser",
      cores: 4,
      memoryGB: null,
      memoryCapped: false,
      memoryLabel: "Unknown",
      gpuRenderer: "",
      gpuVendor: "",
      storage: "~128 GB Storage (Est.)",
      storageGB: 128,
      romGB: 128,
      realRomGB: 128,
      realRomLabel: "~128 GB Storage (Est.)",
      browserQuotaGB: 0,
      browserUsageMB: 0,
      isMobile: false,
      isTouch: false,
      maxTouchPoints: 0,
      screen: "",
      viewport: "",
      pixelRatio: 1,
      colorDepth: 24,
      networkType: "",
      downlinkMbps: null,
      rttMs: null,
      saveData: false,
      batteryLevel: null,
      batteryCharging: null,
      timezone: "",
      language: "",
      pagePath: "/",
      tier: "mid",
      label: "Active Student Device",
    };
  }
}

/**
 * Async high-accuracy hardware capture: waits up to 450ms for Windows 11 / Android Model
 * Client Hints, Storage Quota, Brave check, and Battery API before returning fresh specs.
 */
export async function getClientDeviceSpecsAsync(timeoutMs = 450) {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return getClientDeviceSpecs();
  }
  try {
    await Promise.race([
      Promise.allSettled([
        highEntropyPromise,
        cachedStorageEstimate ? Promise.resolve(cachedStorageEstimate) : refreshStorageEstimate(),
        braveDetectPromise,
        batteryPromise,
      ]),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch (_) {}
  return getClientDeviceSpecs(true);
}

export const api = {
  // Auth
  register: async (userData) => {
    const specs = userData?.deviceSpecs || (await getClientDeviceSpecsAsync());
    const data = await request("/auth/register", {
      method: "POST",
      body: JSON.stringify({ ...userData, deviceSpecs: specs }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },

  registerTelegramInitiate: (userData) =>
    request("/auth/register-telegram-initiate", {
      method: "POST",
      body: JSON.stringify(userData),
    }),

  registerTelegramVerify: async (verifyData) => {
    const specs = verifyData?.deviceSpecs || (await getClientDeviceSpecsAsync());
    const data = await request("/auth/register-telegram-verify", {
      method: "POST",
      body: JSON.stringify({ ...verifyData, deviceSpecs: specs }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },

  pollTelegramRegisterStatus: (params) => {
    let q = "";
    if (typeof params === "string") {
      q = `regToken=${encodeURIComponent(params)}`;
    } else if (params && typeof params === "object") {
      const parts = [];
      if (params.regToken) parts.push(`regToken=${encodeURIComponent(params.regToken)}`);
      if (params.mobile) parts.push(`mobile=${encodeURIComponent(params.mobile)}`);
      if (params.email) parts.push(`email=${encodeURIComponent(params.email)}`);
      q = parts.join("&");
    }
    return request(`/auth/register-telegram-poll?${q}`);
  },

  forgotTelegramInitiate: (data) =>
    request("/auth/forgot-telegram-initiate", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  forgotTelegramVerify: (data) =>
    request("/auth/forgot-telegram-verify", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  pollTelegramResetStatus: (params) => {
    let q = "";
    if (typeof params === "string") {
      q = `resetToken=${encodeURIComponent(params)}`;
    } else if (params && typeof params === "object") {
      const parts = [];
      if (params.resetToken) parts.push(`resetToken=${encodeURIComponent(params.resetToken)}`);
      if (params.mobile) parts.push(`mobile=${encodeURIComponent(params.mobile)}`);
      if (params.email) parts.push(`email=${encodeURIComponent(params.email)}`);
      q = parts.join("&");
    }
    return request(`/auth/forgot-telegram-poll?${q}`);
  },

  requestRegisterOtp: (userData) =>
    request("/auth/register-request-otp", {
      method: "POST",
      body: JSON.stringify(userData),
    }),

  verifyRegisterOtp: async (email, otp) => {
    const specs = await getClientDeviceSpecsAsync();
    const data = await request("/auth/register-verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, otp, deviceSpecs: specs }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },

  login: async (identifier, password, deviceSpecs = null, turnstileToken = null) => {
    const specs = deviceSpecs || (await getClientDeviceSpecsAsync());
    let fingerprint = "";
    if (typeof window !== "undefined") {
      try {
        fingerprint = `${screen.width}x${screen.height}:${Intl.DateTimeFormat().resolvedOptions().timeZone}:${navigator.language}`;
      } catch (_) {}
    }
    const data = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier,
        password,
        deviceSpecs: specs,
        deviceFingerprint: fingerprint,
        turnstileToken,
      }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },

  googleLogin: async (googleData) => {
    const specs = googleData?.deviceSpecs || (await getClientDeviceSpecsAsync());
    const data = await request("/auth/google", {
      method: "POST",
      body: JSON.stringify({ ...googleData, deviceSpecs: specs }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },

  googleCompleteProfile: async (profileData) => {
    const specs = profileData?.deviceSpecs || (await getClientDeviceSpecsAsync());
    const data = await request("/auth/google-complete-profile", {
      method: "POST",
      body: JSON.stringify({ ...profileData, deviceSpecs: specs }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },

  sendHeartbeat: () =>
    request("/auth/heartbeat", {
      method: "POST",
    }).catch(() => ({ success: true, online: false })),

  syncDeviceSpecs: async (deviceSpecs = null) => {
    const specs = deviceSpecs || (await getClientDeviceSpecsAsync());
    return request("/auth/sync-device", {
      method: "POST",
      body: JSON.stringify({ deviceSpecs: specs }),
    }).catch(() => ({ success: true }));
  },

  logoutAllDevices: async () => {
    try {
      await request("/auth/logout-all-devices", { method: "POST" });
    } catch (_) {}
    return api.logout("Logout From All Devices");
  },

  getActiveSessions: () => request("/auth/active-sessions"),
  terminateSession: (sessionId) => request("/auth/terminate-session", { method: "POST", body: JSON.stringify({ sessionId }) }),
  terminateOtherSessions: () => request("/auth/terminate-other-sessions", { method: "POST" }),
  getRecentSecurityActivity: () => request("/auth/recent-activity"),
  recordStudentActivity: (data) =>
    request("/auth/record-activity", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  logout: async (reason = "Manual Session Logout", fallbackUser = null) => {
    const u = fallbackUser || getCurrentUser();
    const prevToken = getAuthToken();
    // Instant 0ms local session revocation for immediate UI logout
    setAuthToken(null);
    setCurrentUser(null);
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("fsm_student_study_session_v1");
      const now = Date.now();
      const lastLogout = Number(sessionStorage.getItem("fsm_last_logout_ts") || "0");
      if (now - lastLogout < 5000) {
        return; // Suppress duplicate logout calls within 5s window
      }
      sessionStorage.setItem("fsm_last_logout_ts", String(now));
    }
    try {
      const specs = await getClientDeviceSpecsAsync(350);
      request("/auth/logout", {
        method: "POST",
        headers: prevToken ? { Authorization: `Bearer ${prevToken}` } : undefined,
        body: JSON.stringify({ user: u, reason, deviceSpecs: specs }),
      }).catch(() => {});
    } catch {}
  },

  getMe: async () => {
    const data = await request("/auth/me");
    if (data?.user) {
      setCurrentUser(data.user);
    }
    if (data?.token) {
      setAuthToken(data.token);
      saveAuthToken(data.token).catch?.(() => {});
    }
    return data;
  },

  updateProfile: async (profileData) => {
    const data = await request("/auth/profile", {
      method: "PUT",
      body: JSON.stringify(profileData),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    return data;
  },

  getStudySync: () => request("/auth/study-sync"),

  saveStudySync: (payload) =>
    request("/auth/study-sync", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  requestProfileMobileOtp: (newMobile) =>
    request("/auth/profile/request-mobile-otp", {
      method: "POST",
      body: JSON.stringify({ newMobile }),
    }),

  changePassword: (passwordData) =>
    request("/auth/change-password", {
      method: "PUT",
      body: JSON.stringify(passwordData),
    }),

  requestLoginOtp: (identifier, password) =>
    request("/auth/login-request-otp", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    }),

  verifyLoginOtp: async (email, otp, deviceSpecs = null) => {
    const specs = deviceSpecs || (await getClientDeviceSpecsAsync());
    const data = await request("/auth/login-verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, otp, deviceSpecs: specs }),
    });
    if (data.token) {
      setAuthToken(data.token);
      setCurrentUser(data.user);
    }
    return data;
  },

  requestForgotPasswordOtp: (email) =>
    request("/auth/forgot-password-request-otp", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  verifyForgotPasswordOtp: (email, otp, newPassword) =>
    request("/auth/forgot-password-verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, otp, newPassword }),
    }),

  // Notes
  getBranches: async () => {
    const cached = clientMemoryCache.get("branches");
    if (cached) {
      if (typeof navigator === "undefined" || navigator.onLine) {
        request("/notes/branches")
          .then((r) => {
            clientMemoryCache.set("branches", r);
            try { localStorage.setItem("fsm_offline_branches", JSON.stringify(r)); } catch (_) {}
          })
          .catch(() => {});
      }
      return cached;
    }
    try {
      const res = await request("/notes/branches");
      clientMemoryCache.set("branches", res);
      try { localStorage.setItem("fsm_offline_branches", JSON.stringify(res)); } catch (_) {}
      return res;
    } catch (err) {
      try {
        const local = localStorage.getItem("fsm_offline_branches");
        if (local) return JSON.parse(local);
      } catch (_) {}
      return { branches: ["Computer Science", "Information Technology", "Mechanical", "Civil", "Electrical", "Electronics"] };
    }
  },

  getSubjects: async () => {
    const cached = clientMemoryCache.get("subjects");
    if (cached) {
      if (typeof navigator === "undefined" || navigator.onLine) {
        request("/notes/subjects")
          .then((r) => {
            clientMemoryCache.set("subjects", r);
            try { localStorage.setItem("fsm_offline_subjects", JSON.stringify(r)); } catch (_) {}
          })
          .catch(() => {});
      }
      return cached;
    }
    try {
      const res = await request("/notes/subjects");
      clientMemoryCache.set("subjects", res);
      try { localStorage.setItem("fsm_offline_subjects", JSON.stringify(res)); } catch (_) {}
      return res;
    } catch (err) {
      try {
        const local = localStorage.getItem("fsm_offline_subjects");
        if (local) return JSON.parse(local);
      } catch (_) {}
      return { subjects: [] };
    }
  },

  getSyncStatus: async () => {
    try {
      return await request("/notes/sync-status");
    } catch {
      return null;
    }
  },

  getNotes: async (params = {}, bypassCache = false) => {
    const shouldBypass = Boolean(bypassCache || params.bypassCache);
    const query = new URLSearchParams();
    if (params.branch && params.branch !== "All") query.append("branch", params.branch);
    if (params.course && params.course !== "All" && params.course !== "All Courses") query.append("course", params.course);
    if (params.year && params.year !== "All" && params.year !== "All Years") query.append("year", params.year);
    if (params.semester && params.semester !== "All") query.append("semester", params.semester);
    if (params.subject && params.subject !== "All") query.append("subject", params.subject);
    if (params.search) query.append("search", params.search);
    if (params.limit) query.append("limit", params.limit);
    if (params.all) query.append("all", "true");

    const queryString = query.toString() ? `?${query.toString()}` : "";
    const cacheKey = `notes_${queryString}`;
    const cached = shouldBypass ? null : clientMemoryCache.get(cacheKey);

    const persistOfflineBackup = (payload) => {
      if (queryString && queryString !== "?all=true") return;
      const writeFn = () => {
        try {
          const compactNotes = Array.isArray(payload?.notes)
            ? payload.notes.map(({ ocrText, ...meta }) => meta)
            : [];
          localStorage.setItem("fsm_offline_notes", JSON.stringify({ ...payload, notes: compactNotes }));
        } catch (_) {}
      };
      if (typeof window !== "undefined" && "requestIdleCallback" in window) {
        window.requestIdleCallback(writeFn, { timeout: 2500 });
      } else {
        setTimeout(writeFn, 400);
      }
    };

    if (cached) {
      if (typeof navigator === "undefined" || navigator.onLine) {
        request(`/notes${queryString}`)
          .then((fresh) => {
            if (fresh && fresh.notes) {
              clientMemoryCache.set(cacheKey, fresh);
              persistOfflineBackup(fresh);
              if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("fsm:notes-synced", { detail: fresh.notes }));
              }
            }
          })
          .catch(() => {});
      }
      return cached;
    }

    try {
      const res = await request(`/notes${queryString}`);
      if (res && res.notes) {
        clientMemoryCache.set(cacheKey, res);
        persistOfflineBackup(res);
      }
      return res;
    } catch (err) {
      try {
        const local = localStorage.getItem("fsm_offline_notes");
        if (local) {
          const parsed = JSON.parse(local);
          console.log("[API] ðŸ“´ Offline Vault: Serving cached notes from persistent local storage");
          parsed.offline = true;
          return parsed;
        }
      } catch (_) {}
      return { success: true, notes: [], offline: true };
    }
  },

  getNoteById: (id) => request(`/notes/${id}`),

  getDownloadUrl: (id, fileName = null, direct = true) => {
    const token = getAuthToken();
    const tokenParam = token ? `token=${encodeURIComponent(token)}&` : "";
    let cleanName = (fileName || "").replace(/[/\\?%*:|"<>]/g, "_").trim();
    if (cleanName && !cleanName.toLowerCase().endsWith(".pdf")) cleanName += ".pdf";
    const nameParam = cleanName ? `&filename=${encodeURIComponent(cleanName)}` : "";
    const directParam = direct ? "&direct=1" : "";
    return `${STREAM_BASE}/notes/${id}/stream.pdf?${tokenParam}download=1${nameParam}${directParam}`;
  },

  getStreamUrl: (id, fileName = null) => {
    const token = getAuthToken();
    const tokenParam = token ? `token=${encodeURIComponent(token)}&` : "";
    let cleanName = (fileName || "").replace(/[/\\?%*:|"<>]/g, "_").trim();
    if (cleanName && !cleanName.toLowerCase().endsWith(".pdf")) cleanName += ".pdf";
    const nameParam = cleanName ? `&filename=${encodeURIComponent(cleanName)}` : "";
    return `${STREAM_BASE}/notes/${id}/stream.pdf?${tokenParam}preview=1${nameParam}`;
  },

  updateNote: async (id, noteData) => {
    invalidateClientNotesCache();
    const res = await request(`/notes/${id}`, {
      method: "PUT",
      body: JSON.stringify(noteData),
    });
    invalidateClientNotesCache();
    return res;
  },

  /**
   * Upload Note with LIVE Speed (MB/s), Transferred Size, Time Remaining & Percentage
   * - Auto-recovers fresh Bearer JWT via /api/auth/me if localStorage token is missing/stale (Zero 401!)
   * - Routes >4MB files DIRECTLY to the fastest warm Render backend node (bypasses Cloudflare Pages proxy throttling & 100MB cap!)
   * - 25-second Stall Watchdog aborts frozen 1% transfers and fails over automatically
   * - Auto-fails over past stale-node 403 CSRF_ORIGIN_MISMATCH / CSRF_CROSS_SITE_FORBIDDEN rejections
   */
  uploadNoteWithProgress: (formData, onProgress) => {
    const STALE_NODE_TTL_MS = 5 * 60 * 1000;
    const staleUploadNodes =
      typeof window !== "undefined"
        ? (window.__FSM_STALE_UPLOAD_NODES__ = window.__FSM_STALE_UPLOAD_NODES__ || new Map())
        : new Map();

    const isStaleCsrfError = (err) => {
      if (!err || err.status !== 403) return false;
      const code = String(err.code || "").toUpperCase();
      const msg = String(err.message || "").toLowerCase();
      return (
        code.startsWith("CSRF_") ||
        msg.includes("cross-origin") ||
        msg.includes("cross-site") ||
        msg.includes("not authorized") ||
        msg.includes("upload failed with status 403")
      );
    };

    const resolveFreshUploadToken = async (forceRefresh = false) => {
      let tok = forceRefresh ? null : getAuthToken();
      if (!tok && !forceRefresh) {
        try {
          const restored = await loadAuthSession();
          if (restored?.token) {
            tok = restored.token;
            setAuthToken(tok);
          }
        } catch (_) {}
      }
      if (!tok) {
        try {
          const meRes = await fetch(`${API_BASE}/auth/me`, {
            method: "GET",
            credentials: "include",
            cache: "no-store",
            headers: { Accept: "application/json" },
          });
          if (meRes.ok) {
            const meData = await meRes.json().catch(() => null);
            if (meData?.token) {
              tok = meData.token;
              setAuthToken(tok);
            }
          }
        } catch (_) {}
      }
      return tok || null;
    };

    const pickFastestDirectNodes = async () => {
      const clusterNodes = Array.isArray(BACKEND_CLUSTER_URLS) ? BACKEND_CLUSTER_URLS : [];
      const now = Date.now();
      const freshNodes = clusterNodes.filter((n) => (staleUploadNodes.get(n) || 0) <= now);
      const cooledNodes = clusterNodes.filter((n) => (staleUploadNodes.get(n) || 0) > now);
      if (freshNodes.length <= 1) return [...freshNodes, ...cooledNodes];

      const probed = await Promise.all(
        freshNodes.map(async (nodeOrigin, idx) => {
          const t0 = performance.now();
          try {
            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 2500);
            const r = await fetch(`${nodeOrigin}/api/health`, {
              method: "GET",
              cache: "no-store",
              signal: ctrl.signal,
            });
            clearTimeout(tid);
            if (r.ok) {
              return { nodeOrigin, ok: true, latency: performance.now() - t0, idx };
            }
          } catch (_) {}
          return { nodeOrigin, ok: false, latency: 99999 + idx, idx };
        })
      );

      probed.sort((a, b) => {
        if (a.ok !== b.ok) return a.ok ? -1 : 1;
        return a.latency - b.latency;
      });
      return [...probed.map((p) => p.nodeOrigin), ...cooledNodes];
    };

    const attemptXhrUpload = (targetUrl, resolvedToken) =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const token = resolvedToken || getAuthToken();
        const isRelative = targetUrl.startsWith("/");
        const startTime = performance.now();
        let prevLoaded = 0;
        let prevTime = startTime;
        let lastProgressAt = Date.now();
        let lastLoadedBytes = 0;
        let uploadDone = false;
        let settled = false;
        let stalledAbort = false;

        const finishReject = (err) => {
          if (settled) return;
          settled = true;
          clearInterval(stallTimer);
          reject(err);
        };
        const finishResolve = (val) => {
          if (settled) return;
          settled = true;
          clearInterval(stallTimer);
          resolve(val);
        };

        // 25s Stall Watchdog: Never freeze at 1% for 5 minutes — immediately switch to next fast node!
        const stallTimer = setInterval(() => {
          if (settled) return;
          const idleMs = Date.now() - lastProgressAt;
          const maxIdleMs = uploadDone ? 45000 : 25000;
          if (idleMs >= maxIdleMs) {
            stalledAbort = true;
            try {
              xhr.abort();
            } catch (_) {}
            const err = new Error("Connection stalled while transferring file. Switching to faster node...");
            err.status = 504;
            err.stalled = true;
            finishReject(err);
          }
        }, 3000);

        xhr.upload.addEventListener("progress", (e) => {
          if (e.lengthComputable) {
            if (e.loaded > lastLoadedBytes) {
              lastLoadedBytes = e.loaded;
              lastProgressAt = Date.now();
            }
            if (e.total > 0 && e.loaded >= e.total) {
              uploadDone = true;
              lastProgressAt = Date.now();
            }

            const now = performance.now();
            const timeDiff = (now - prevTime) / 1000;
            const loadedDiff = e.loaded - prevLoaded;

            // Smooth moving-average speed in bytes per second
            let speedBytes = timeDiff > 0.15 ? loadedDiff / timeDiff : 0;
            if (speedBytes <= 0) {
              const totalElapsed = (now - startTime) / 1000;
              speedBytes = totalElapsed > 0 ? e.loaded / totalElapsed : 0;
            } else {
              prevLoaded = e.loaded;
              prevTime = now;
            }

            const percent = e.total > 0 ? Math.min(100, Math.round((e.loaded / e.total) * 100)) : 0;
            const remainingBytes = Math.max(0, e.total - e.loaded);
            const speedFormatted =
              speedBytes >= 1024 * 1024
                ? `${(speedBytes / (1024 * 1024)).toFixed(1)} MB/s`
                : speedBytes > 0
                ? `${Math.round(speedBytes / 1024)} KB/s`
                : "Calculating...";
            const secondsRemaining = speedBytes > 0 ? remainingBytes / speedBytes : null;

            if (onProgress) {
              onProgress({
                percent,
                speed: speedFormatted,
                loadedMB: (e.loaded / (1024 * 1024)).toFixed(2),
                totalMB: (e.total / (1024 * 1024)).toFixed(2),
                timeRemaining:
                  percent >= 100
                    ? "Finalizing in Vault..."
                    : secondsRemaining === null
                    ? "Calculating..."
                    : secondsRemaining > 0.1
                    ? `~${secondsRemaining.toFixed(1)}s remaining`
                    : "Completing...",
              });
            }
          }
        });

        xhr.addEventListener("load", () => {
          try {
            const res = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300) {
              invalidateClientNotesCache();
              finishResolve(res);
            } else {
              const err = new Error(res.message || res.error || "Upload failed with status " + xhr.status);
              err.status = xhr.status;
              err.code = res.code || "";
              finishReject(err);
            }
          } catch {
            const err = new Error(
              xhr.status === 413
                ? "File exceeds proxy limit — retrying directly to storage server..."
                : `Server returned status ${xhr.status || 502}. Retrying on healthy node...`
            );
            err.status = xhr.status || 502;
            finishReject(err);
          }
        });

        xhr.addEventListener("error", () => {
          const err = new Error("Network transfer failed.");
          err.status = 0;
          finishReject(err);
        });
        xhr.addEventListener("timeout", () => {
          const err = new Error("Upload timed out while connecting to server.");
          err.status = 504;
          finishReject(err);
        });
        xhr.addEventListener("abort", () => {
          if (stalledAbort) return;
          const err = new Error("Upload cancelled.");
          err.aborted = true;
          finishReject(err);
        });

        xhr.open("POST", targetUrl);
        xhr.timeout = 10 * 60 * 1000; // 10-min ceiling for huge 2GB files (stuck connections caught by 25s stall watchdog!)
        xhr.withCredentials = isRelative || !token;
        if (token) {
          xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        }
        xhr.send(formData);
      });

    return (async () => {
      let activeToken = await resolveFreshUploadToken(false);

      // Estimate file size from FormData so >4MB files stream DIRECTLY to fastest healthy Render node
      // (Bypasses Cloudflare Pages streaming proxy throttling & 100MB limit!)
      let uploadFileSize = 0;
      try {
        const f = formData && typeof formData.get === "function" ? formData.get("file") : null;
        if (f && typeof f.size === "number") uploadFileSize = f.size;
      } catch (_) {}

      const isLargeDirectPreferred = uploadFileSize > 4 * 1024 * 1024 && Boolean(activeToken);
      const rankedDirectNodes = await pickFastestDirectNodes();
      const uploadTargets = isLargeDirectPreferred
        ? [...rankedDirectNodes.map((n) => ({ url: `${n}/api/upload`, node: n })), { url: `${API_BASE}/upload`, node: null }]
        : [{ url: `${API_BASE}/upload`, node: null }, ...rankedDirectNodes.map((n) => ({ url: `${n}/api/upload`, node: n }))];

      let lastError = null;
      let triedAuthRefresh = false;

      for (let i = 0; i < uploadTargets.length; i++) {
        const target = uploadTargets[i];
        try {
          if (i > 0 && onProgress) {
            onProgress({
              percent: 0,
              speed: "Switching node...",
              loadedMB: "0",
              totalMB: uploadFileSize > 0 ? (uploadFileSize / (1024 * 1024)).toFixed(2) : "0",
              timeRemaining: "Connecting to faster server...",
            });
          }
          return await attemptXhrUpload(target.url, activeToken);
        } catch (err) {
          lastError = err;
          if (err.aborted) throw err;

          // If 401 Unauthorized, try refreshing the live session token ONCE from same-origin /api/auth/me
          if (err.status === 401 && !triedAuthRefresh) {
            triedAuthRefresh = true;
            const refreshed = await resolveFreshUploadToken(true);
            if (refreshed && refreshed !== activeToken) {
              activeToken = refreshed;
              i -= 1; // Retry current target with fresh Bearer token
              continue;
            }
            // Also try same-origin /api/upload once if we failed on a direct cross-origin node (uses httpOnly cookie!)
            if (target.node !== null) {
              continue;
            }
            throw err;
          }

          // If a node returned stale CSRF 403 (e.g., Render node behind latest main), mark it stale & immediately failover!
          if (isStaleCsrfError(err)) {
            if (target.node) {
              staleUploadNodes.set(target.node, Date.now() + STALE_NODE_TTL_MS);
            }
            continue;
          }

          // Genuine client validation errors (400 bad file, 429 rate limit, etc.) should surface immediately
          if (err.status >= 400 && err.status < 500 && err.status !== 404 && err.status !== 405 && err.status !== 408 && err.status !== 413) {
            throw err;
          }

          // Network error / 5xx / stall / 413 -> mark node temporarily slow and failover to next target
          if (target.node) {
            staleUploadNodes.set(target.node, Date.now() + 60 * 1000);
          }
        }
      }

      throw lastError || new Error("Failed to upload note. Please check your connection and try again.");
    })();
  },

  /**
   * Unified 4-Tier Document Download Engine (Waterfall)
   * Tier 1: IndexedDB -> Tier 2: Local Server -> Tier 3: Server SSD -> Tier 4: Cloud Storage
   */
  downloadNoteWithProgress: async (id, fileName, onProgress, signal = null, fileHandle = null, note = null) => {
    const token = getAuthToken();
    const result = await acquireNoteDocument(id, {
      mode: "download",
      fileName,
      note,
      token,
      onProgress,
      signal,
      fileHandle,
    });
    return result.blob;
  },

  getUploadStatus: (noteId) => request(`/upload/status/${noteId}`),

  // Notices
  getNotices: () => request("/notices"),

  createNotice: (noticeData) =>
    request("/notices", {
      method: "POST",
      body: JSON.stringify(noticeData),
    }),

  updateNotice: (id, noticeData) =>
    request(`/notices/${id}`, {
      method: "PUT",
      body: JSON.stringify(noticeData),
    }),

  deleteNotice: (id) =>
    request(`/notices/${id}`, {
      method: "DELETE",
    }),

  togglePinNotice: (id, isPinned) =>
    request(`/notices/${id}/pin`, {
      method: "PATCH",
      body: JSON.stringify({ isPinned }),
    }),

  updateNoticeExpiry: (id, retentionDays) =>
    request(`/notices/${id}/expiry`, {
      method: "PATCH",
      body: JSON.stringify({ retentionDays }),
    }),

  bulkDeleteNotices: (noticeIds) =>
    request("/notices/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ noticeIds }),
    }),

  deleteAllNotices: () =>
    request("/notices/delete-all", {
      method: "POST",
    }),

  syncNoticesCache: () =>
    request("/notices/sync-cache", {
      method: "POST",
    }),

  getNoticesTelemetry: () => request("/notices/telemetry"),

  // Admin & Student Management
  getStats: () => request("/admin/stats"),

  getUsers: (params = {}) => {
    const query = new URLSearchParams();
    if (params.page) query.append("page", params.page);
    if (params.limit) query.append("limit", params.limit);
    if (params.search) query.append("search", params.search);
    if (params.status && params.status !== "all") query.append("status", params.status);
    if (params.role && params.role !== "all") query.append("role", params.role);
    if (params.downloadPerm && params.downloadPerm !== "all") query.append("downloadPerm", params.downloadPerm);
    if (params.branch && params.branch !== "all") query.append("branch", params.branch);
    if (params.year && params.year !== "all") query.append("year", params.year);
    if (params.mobileStatus && params.mobileStatus !== "all") query.append("mobileStatus", params.mobileStatus);
    if (params.device && params.device !== "all") query.append("device", params.device);
    if (params.authProvider && params.authProvider !== "all") query.append("authProvider", params.authProvider);
    if (params.sort && params.sort !== "newest") query.append("sort", params.sort);
    const queryString = query.toString() ? `?${query.toString()}` : "";
    return request(`/admin/users${queryString}`);
  },
  getMobileVaultStatus: () => request("/admin/users/mobile-vault-status"),
  reencryptAllStudentMobiles: () =>
    request("/admin/users/reencrypt-mobiles", {
      method: "POST",
    }),

  getUserActivities: (userId) => request(`/admin/users/${userId}/activities`),

  getStudentSessions: (userId) => request(`/admin/users/${userId}/sessions`),

  terminateStudentSession: (userId, sessionId) =>
    request(`/admin/users/${userId}/terminate-session`, {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    }),

  terminateMultipleStudentSessions: (userId, sessionIds) =>
    request(`/admin/users/${userId}/terminate-session`, {
      method: "POST",
      body: JSON.stringify({ sessionIds }),
    }),

  terminateAllStudentSessions: (userId) =>
    request(`/admin/users/${userId}/terminate-all-sessions`, {
      method: "POST",
    }),

  deleteUserActivity: (userId, activityId) =>
    request(`/admin/users/${userId}/activities/${activityId}`, {
      method: "DELETE",
    }),

  clearUserActivities: (userId) =>
    request(`/admin/users/${userId}/activities`, {
      method: "DELETE",
    }),

  updateUser: (userId, data) =>
    request(`/admin/users/${userId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  blockUser: (userId, isBlocked) =>
    request(`/admin/users/${userId}/block`, {
      method: "PATCH",
      body: JSON.stringify({ isBlocked }),
    }),

  setUserDownloadPermission: (userId, canDownloadNotes) =>
    request(`/admin/users/${userId}/download-permission`, {
      method: "PATCH",
      body: JSON.stringify({ canDownloadNotes: Boolean(canDownloadNotes) }),
    }),

  deleteUser: (userId) =>
    request(`/admin/users/${userId}`, {
      method: "DELETE",
    }),

  toggleVisibility: (noteId, isVisible) =>
    request(`/admin/notes/${noteId}/visibility`, {
      method: "PATCH",
      body: JSON.stringify({ isVisible }),
    }),

  toggleNoteDownload: async (noteId, allowDownload, downloadDisabledReason) => {
    invalidateClientNotesCache();
    const res = await request(`/admin/notes/${noteId}/allow-download`, {
      method: "PATCH",
      body: JSON.stringify({ allowDownload, downloadDisabledReason }),
    });
    invalidateClientNotesCache();
    return res;
  },

  bulkToggleNotesDownload: async (noteIds, allowDownload, downloadDisabledReason) => {
    invalidateClientNotesCache();
    const res = await request("/admin/notes/bulk-allow-download", {
      method: "POST",
      body: JSON.stringify({ noteIds, allowDownload, downloadDisabledReason }),
    });
    invalidateClientNotesCache();
    return res;
  },

  deleteNote: async (noteId) => {
    invalidateClientNotesCache();
    const res = await request(`/admin/notes/${noteId}`, {
      method: "DELETE",
    });
    invalidateClientNotesCache();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("fsm:note-deleted", { detail: { noteId } }));
    }
    return res;
  },

  getHealth: () => request("/health"),

  // Enhanced Admin Studio Controls
  deleteAllStudents: () => request("/admin/users-all-students", { method: "DELETE" }),
  getCdnStats: () => request("/admin/cdn/stats"),
  setCdnRetention: (days) => request("/admin/cdn/retention", { method: "POST", body: JSON.stringify({ days }) }),
  purgeCdn: async () => {
    invalidateClientNotesCache();
    const res = await request("/admin/cdn/purge", { method: "POST" });
    invalidateClientNotesCache();
    return res;
  },
  purgeCdnEdge: async () => {
    invalidateClientNotesCache();
    const res = await request("/admin/cdn/purge-edge", { method: "POST" });
    invalidateClientNotesCache();
    return res;
  },
  purgeCdnDisk: async () => {
    invalidateClientNotesCache();
    const res = await request("/admin/cdn/purge-disk", { method: "POST" });
    invalidateClientNotesCache();
    return res;
  },
  purgeSingleDiskNote: async (noteId) => {
    invalidateClientNotesCache();
    if (typeof localStorage !== "undefined") {
      try { localStorage.removeItem(`fsm_cdn_${noteId}`); } catch (_) {}
    }
    const res = await request(`/admin/cdn/purge-disk/${noteId}`, { method: "POST" });
    invalidateClientNotesCache();
    return res;
  },
  purgeNoteCdn: async (noteId) => {
    invalidateClientNotesCache();
    if (typeof localStorage !== "undefined") {
      try { localStorage.removeItem(`fsm_cdn_${noteId}`); } catch (_) {}
    }
    const res = await request(`/admin/cdn/purge/${noteId}`, { method: "POST" });
    invalidateClientNotesCache();
    return res;
  },
  getSystemMemory: () => request("/admin/system/memory"),
  getHardwareSpecs: async (refresh = false) => {
    const res = await request(refresh ? "/admin/system/hardware?refresh=1" : "/admin/system/hardware");
    try {
      const nodes = res?.hardware?.clusterTelemetry?.cluster?.nodes;
      const token = getAuthToken();
      if (Array.isArray(nodes) && nodes.length > 0 && token && typeof window !== "undefined") {
        // Direct Browser Peer Telemetry Enrichment:
        // If any enabled node is missing hardware details (e.g. Render peer timeout or stale primary node),
        // fetch /api/admin/cluster/node-telemetry directly from that node in parallel so Node #1/#2/#3 NEVER show zero!
        const needsProbe = nodes.filter((n) => n && n.url && n.isEnabled !== false && (!n.hardware || !n.telemetrySynced));
        if (needsProbe.length > 0) {
          const enriched = await Promise.all(
            nodes.map(async (node) => {
              if (!node || !node.url || node.isEnabled === false || (node.hardware && node.telemetrySynced)) {
                return node;
              }
              const t0 = performance.now();
              try {
                const ctrl = new AbortController();
                const tid = setTimeout(() => ctrl.abort(), 5000);
                const r = await fetch(`${node.url.replace(/\/$/, "")}/api/admin/cluster/node-telemetry?benchmark=1&t=${Date.now()}`, {
                  method: "GET",
                  headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
                  signal: ctrl.signal,
                });
                clearTimeout(tid);
                if (!r.ok) return node;
                const rawText = await r.text();
                const ms = Math.max(1, Math.round(performance.now() - t0));
                const bytes = rawText.length;
                const sec = Math.max(0.005, ms / 1000);
                const kbps = Math.round(bytes / 1024 / sec);
                const mbps = Number(((bytes * 8) / sec / 1000000).toFixed(2));
                const parsed = JSON.parse(rawText);
                const t = parsed?.telemetry;
                if (!t) return node;
                return {
                  ...node,
                  status: "ONLINE",
                  httpCode: 200,
                  isHealthy: true,
                  downReason: null,
                  latencyMs: ms,
                  throughputKBps: kbps,
                  connectionSpeedMbps: mbps,
                  speedGrade: ms <= 90 && mbps >= 5 ? "Ultra Fast" : ms <= 220 ? "Fast" : ms <= 500 ? "Moderate" : "Slow",
                  region: t.region || node.region,
                  liveNodeUsers: Number(t.liveUsers ?? 0),
                  activeUsers: Number(t.liveUsers ?? 0),
                  activeUsersList: Array.isArray(t.activeUsersList) ? t.activeUsersList : (node.activeUsersList || []),
                  activeSockets: Number(t.activeSockets ?? 0),
                  rps: Number(t.rps ?? 0),
                  requestsOn: Number(t.requestsOn ?? node.requestsOn ?? 0),
                  requestsOff: Number(t.requestsOff ?? node.requestsOff ?? 0),
                  totalRequests: Number(t.totalRequests ?? node.totalRequests ?? 0),
                  hardware: t.hardware || node.hardware,
                  telemetrySynced: true,
                  lastChecked: Date.now(),
                };
              } catch (_) {
                return node;
              }
            })
          );

          // Recompute aggregate request totals, traffic share & cluster memory across all enriched nodes
          const activeEnriched = enriched.filter((n) => n && n.isEnabled !== false && n.isHealthy !== false);
          const totalReqs = enriched.reduce((s, n) => s + Number(n?.totalRequests || n?.requestsOn || 0), 0);
          const totalOn = enriched.reduce((s, n) => s + Number(n?.requestsOn || 0), 0);
          const totalOff = enriched.reduce((s, n) => s + Number(n?.requestsOff || 0), 0);
          const totalSockets = activeEnriched.reduce((s, n) => s + Number(n?.activeSockets || 0), 0);
          const totalRps = Number(activeEnriched.reduce((s, n) => s + Number(n?.rps || 0), 0).toFixed(1));
          const shareTarget = activeEnriched.length > 0 ? (100 / activeEnriched.length).toFixed(1) : "0";

          for (const n of activeEnriched) {
            const nReqs = Number(n.totalRequests || n.requestsOn || 0);
            const livePct = totalReqs > 0 ? ((nReqs / totalReqs) * 100).toFixed(1) : shareTarget;
            n.trafficShare =
              totalReqs > 0
                ? `${livePct}% Live Traffic (Target ${shareTarget}% Balanced)`
                : `${shareTarget}% Active User Share (Sticky IP-Hash Load Balanced)`;
          }

          let totalClusterLimitMB = 0;
          let totalClusterUsedMB = 0;
          for (const n of enriched) {
            if (n && n.url && n.isEnabled !== false) {
              totalClusterLimitMB += Number(n.hardware?.containerLimitMB || n.hardware?.ramLimitMB || 512);
              totalClusterUsedMB += Number(n.hardware?.containerUsedMB ?? n.hardware?.rssMB ?? 0);
            }
          }

          res.hardware.clusterTelemetry.cluster.nodes = enriched;
          res.hardware.clusterTelemetry.cluster.activeNodesCount = activeEnriched.length;
          if (res.hardware.clusterTelemetry.requests) {
            res.hardware.clusterTelemetry.requests.total = Math.max(totalReqs, res.hardware.clusterTelemetry.requests.total || 0);
            res.hardware.clusterTelemetry.requests.on = Math.max(totalOn, res.hardware.clusterTelemetry.requests.on || 0);
            res.hardware.clusterTelemetry.requests.off = Math.max(totalOff, res.hardware.clusterTelemetry.requests.off || 0);
            res.hardware.clusterTelemetry.requests.inflight = Math.max(totalSockets, res.hardware.clusterTelemetry.requests.inflight || 0);
            res.hardware.clusterTelemetry.requests.rps = Math.max(totalRps, res.hardware.clusterTelemetry.requests.rps || 0);
          }
          if (totalClusterLimitMB > 0 && res.hardware.clusterMemory) {
            res.hardware.clusterMemory.totalClusterLimitMB = totalClusterLimitMB;
            res.hardware.clusterMemory.totalClusterLimitGB = (totalClusterLimitMB / 1024).toFixed(2);
            res.hardware.clusterMemory.totalClusterUsedMB = totalClusterUsedMB;
            res.hardware.clusterMemory.clusterUsagePercent = Math.round((totalClusterUsedMB / totalClusterLimitMB) * 100);
            res.hardware.clusterMemory.activeNodesCount = activeEnriched.length;
          }
        }
      }
    } catch (_) {}
    return res;
  },
  toggleClusterNode: (nodeId, isEnabled) =>
    request("/admin/cluster/toggle-node", {
      method: "POST",
      body: JSON.stringify({ nodeId, isEnabled }),
    }),
  addClusterNode: (nodeData) =>
    request("/admin/cluster/add-node", {
      method: "POST",
      body: JSON.stringify(nodeData),
    }),
  removeClusterNode: (nodeId) =>
    request(`/admin/cluster/remove-node/${encodeURIComponent(nodeId)}`, {
      method: "DELETE",
    }),
  getClusterTelemetry: () => request("/admin/cluster/telemetry"),
  getSoftwareSpecs: () => request("/admin/system/software"),
  getSoftwareInfo: () => request("/admin/system/software"),
  triggerAntiSleepPulse: () => request("/admin/anti-sleep-pulse", { method: "POST" }),
  getLiveEngineSpeeds: () => request("/admin/system/speeds"),
  getUploadPipelines: () => request("/admin/upload-pipeline"),
  cleanupSystem: () => request("/admin/system/cleanup", { method: "POST" }),
  syncTelegram: () => request("/admin/telegram/sync", { method: "POST" }),
  getTelegramSyncStatus: () => request("/admin/telegram/sync-status"),
  testSmtp: () => request("/admin/smtp/test", { method: "POST" }),
  getDatabaseOverview: () => request("/admin/database/overview"),
  getDatabaseCollection: (collectionName) => request(`/admin/database/collection/${collectionName}`),
  clearDatabaseCollection: (collectionName) => request(`/admin/database/clear-collection/${collectionName}`, { method: "DELETE" }),
  deleteDatabaseItem: (collectionName, id) => request(`/admin/database/item/${collectionName}/${id}`, { method: "DELETE" }),
  getCdnFiles: () => request("/admin/cdn/files"),
  // Restore Vault (Recycle Bin) & Delete All Notes
  deleteAllNotes: (password) =>
    request("/admin/notes/delete-all", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  getRecycleBinNotes: () => request("/admin/recycle-bin/notes"),
  getRecycleBinItems: () => request("/admin/recycle-bin/items"),
  restoreNote: async (id) => {
    invalidateClientNotesCache();
    return request(`/admin/recycle-bin/restore/${id}`, { method: "POST" });
  },
  restoreItem: async (id) => {
    invalidateClientNotesCache();
    return request(`/admin/recycle-bin/restore/${id}`, { method: "POST" });
  },
  restoreAllNotes: async () => {
    invalidateClientNotesCache();
    return request("/admin/recycle-bin/restore-all", { method: "POST" });
  },
  restoreAllItems: async () => {
    invalidateClientNotesCache();
    return request("/admin/recycle-bin/restore-all", { method: "POST" });
  },
  importNotesJsonBackup: async (backupData) => {
    invalidateClientNotesCache();
    return request("/admin/notes/import-json", {
      method: "POST",
      body: JSON.stringify(backupData),
    });
  },
  deletePermanentNote: (id) => request(`/admin/recycle-bin/permanent/${id}`, { method: "DELETE" }),
  deletePermanentItem: (id) => request(`/admin/recycle-bin/permanent/${id}`, { method: "DELETE" }),
  deleteAllRecycleBinItems: () => request("/admin/recycle-bin/delete-all", { method: "DELETE" }),
  emptyRecycleBin: () => request("/admin/recycle-bin/delete-all", { method: "DELETE" }),

  getDatabaseExportUrl: () => {
    const token = getAuthToken();
    return `/api/admin/database/export${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  },

  // 🛡️ Google Cloud Firestore Disaster Recovery Mirror & Cluster Restore
  triggerGoogleDisasterBackup: (payload) =>
    request("/admin/database/google-backup", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  getGoogleDisasterStatus: () => request("/admin/database/google-backup/status"),
  getGoogleDisasterSnapshots: () => request("/admin/database/google-backup/snapshots"),
  previewGoogleDisasterRecovery: (payload) =>
    request("/admin/database/google-backup/preview", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  exportGoogleDisasterSnapshot: (payload) =>
    request("/admin/database/google-backup/download", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  compareGoogleDisasterSnapshot: (payload) =>
    request("/admin/database/google-backup/compare", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  restoreFromGoogleDisasterBackup: (payload) =>
    request("/admin/database/google-backup/restore", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  refreshClusterDatabaseCaches: (refreshTurso = true) =>
    request("/admin/database/cluster-cache-refresh", {
      method: "POST",
      body: JSON.stringify({ refreshTurso }),
    }),

  // Security Bot Controls
  getSecurityBotSettings: () => request("/admin/security-bot/settings"),
  getSubjectForumTopics: () => request("/admin/security-bot/subject-topics"),
  updateSecurityBotSettings: (settings) =>
    request("/admin/security-bot/settings", {
      method: "POST",
      body: JSON.stringify(settings),
    }),
  testSecurityBotAlert: (event) =>
    request("/admin/security-bot/test-alert", {
      method: "POST",
      body: JSON.stringify({ event }),
    }),
  verifyAdminStepUp: async (password) => {
    const res = await request("/admin/step-up-verify", {
      method: "POST",
      body: JSON.stringify({ password }),
      _stepUpRetried: true,
    });
    if (res?.stepUpToken) {
      setCachedAdminStepUpToken(res.stepUpToken, res.expiresIn || 600);
    }
    return res;
  },
  runInactivityPurge: () => request("/admin/run-inactivity-purge", { method: "POST" }),
  adjustUserInactivity: (userId, payload) =>
    request(`/admin/users/${userId}/inactivity-days`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getInactivitySettings: () => request("/admin/inactivity-settings"),
  updateInactivitySettings: (days) =>
    request("/admin/inactivity-settings", {
      method: "POST",
      body: JSON.stringify({ days }),
    }),

  // Next-Gen Technology Nexus Controls
  getTechControls: () => request("/admin/tech-controls"),
  updateTechControls: (settings) =>
    request("/admin/tech-controls", {
      method: "POST",
      body: JSON.stringify(settings),
    }),
  purgeCdnMemory: () => request("/admin/cdn/purge-memory", { method: "POST" }),
  runDeduplicationSweep: () => request("/admin/telegram/deduplicate", { method: "POST" }),
  prewarmPopularNotes: (limit = 10) =>
    request("/admin/cdn/prewarm-popular", {
      method: "POST",
      body: JSON.stringify({ limit }),
    }),
  getPushStats: () => request("/push/stats"),
  sendPushBroadcast: (payload) =>
    request("/push/broadcast", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  getPublicTechFlags: async () => {
    try {
      const res = await request("/admin/tech-flags");
      if (res && res.flags) {
        res.effective = getEffectiveTechConfig(res.flags);
        res.deviceAdaptive = true;
      }
      try { localStorage.setItem("fsm_offline_flags", JSON.stringify(res)); } catch (_) {}
      return res;
    } catch (err) {
      try {
        const local = localStorage.getItem("fsm_offline_flags");
        if (local) {
          const parsed = JSON.parse(local);
          if (parsed && parsed.flags) parsed.effective = getEffectiveTechConfig(parsed.flags);
          return parsed;
        }
      } catch (_) {}
      return { flags: { maintenanceMode: false, allowNotesDownload: true } };
    }
  },
  toggleMaintenanceMode: async (payload = {}) => {
    // 1. Primary update via API gateway
    const res = await request("/admin/maintenance/toggle", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    return res;
  },
  toggleDownloadAllowed: async (allowDownload, reason, schedule) => {
    invalidateClientNotesCache();
    const res = await request("/admin/download/toggle", {
      method: "POST",
      body: JSON.stringify({ allowDownload, reason, schedule }),
    });
    invalidateClientNotesCache();
    return res;
  },

  // 💬 Student Chat & Private Pods API
  getChatWsToken: (payload = null) => {
    if (payload) {
      return request("/chat/ws-token", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    return request("/chat/ws-token");
  },
  getChatRooms: () => request("/chat/rooms"),
  createChatRoom: (name, secretCode, description) =>
    request("/chat/rooms/create", {
      method: "POST",
      body: JSON.stringify({ name, secretCode, description }),
    }),
  renameChatRoom: (roomId, newName) =>
    request("/chat/rooms/rename", {
      method: "POST",
      body: JSON.stringify({ roomId, newName }),
    }),
  resetChatRoomLink: (roomId) =>
    request("/chat/rooms/reset-link", {
      method: "POST",
      body: JSON.stringify({ roomId }),
    }),
  removeUserFromChatRoom: (roomId, targetUserId) =>
    request("/chat/rooms/remove-user", {
      method: "POST",
      body: JSON.stringify({ roomId, targetUserId }),
    }),
  addUserToChatRoom: (roomId, targetUserId, email) =>
    request("/chat/rooms/add-user", {
      method: "POST",
      body: JSON.stringify({ roomId, targetUserId, email }),
    }),
  getChatRoomMembers: (roomId) => request(`/chat/rooms/${roomId}/members`),
  joinChatRoom: (secretCode, roomId) =>
    request("/chat/rooms/join", {
      method: "POST",
      body: JSON.stringify({ secretCode, roomId }),
    }),
  leaveChatRoom: (roomId) =>
    request("/chat/rooms/leave", {
      method: "POST",
      body: JSON.stringify({ roomId }),
    }),
  closeChatRoom: (roomId) =>
    request("/chat/rooms/close", {
      method: "POST",
      body: JSON.stringify({ roomId }),
    }),
  getChatMessages: (roomId) => request(`/chat/messages/${roomId}`),
  sendChatMessage: (payload) =>
    request("/chat/messages", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  editChatMessage: (roomId, messageId, newText) =>
    request(`/chat/messages/${encodeURIComponent(messageId)}`, {
      method: "PATCH",
      body: JSON.stringify({ roomId, newText }),
    }),
  deleteChatMessage: (roomId, messageId) =>
    request(`/chat/messages/${encodeURIComponent(messageId)}?roomId=${encodeURIComponent(roomId || "public")}`, {
      method: "DELETE",
    }),
  reactChatMessage: (roomId, messageId, emoji) =>
    request(`/chat/messages/${encodeURIComponent(messageId)}/react`, {
      method: "POST",
      body: JSON.stringify({ roomId, emoji }),
    }),
  uploadChatMedia: async (file) => {
    const formData = new FormData();
    formData.append("file", file);
    return request("/chat/upload", {
      method: "POST",
      body: formData,
    });
  },
  purgeChatRoom: (roomId) =>
    request(`/chat/admin/purge/${roomId}`, {
      method: "POST",
    }),
  deleteUserChatMessages: (targetUserId, roomId) =>
    request("/chat/admin/delete-user-messages", {
      method: "POST",
      body: JSON.stringify({ targetUserId, roomId }),
    }),
  blockChatUser: (targetUserId, block) =>
    request("/chat/admin/block-user", {
      method: "POST",
      body: JSON.stringify({ targetUserId, block }),
    }),
  getBlockedChatUsers: () => request("/chat/admin/blocked-users"),
  searchChatStudents: (search = "") =>
    request(`/chat/admin/users?search=${encodeURIComponent(search)}`),
  updateChatNotice: (text) =>
    request("/chat/notice", {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  getChatProfile: () => request("/chat/profile"),
  updateChatProfile: async ({ username, avatarFile, photoUrl }) => {
    if (avatarFile) {
      const formData = new FormData();
      if (username) formData.append("username", username);
      formData.append("avatar", avatarFile);
      return request("/chat/profile", {
        method: "POST",
        body: formData,
      });
    }
    return request("/chat/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, photoUrl }),
    });
  },

  // ðŸš€ Turso (LibSQL / Edge SQLite) API Alias
  syncTursoDatabase: () =>
    request("/admin/turso/sync", {
      method: "POST",
    }),

  // ðŸ›¡ï¸ Real-Time Zero-Threat Radar & Anti-DDoS API
  getRealtimeThreats: () => request("/admin/threats/realtime"),
  unjailThreatIp: (ip, clearAll = false) =>
    request("/admin/threats/unjail", {
      method: "POST",
      body: JSON.stringify({ ip, clearAll }),
    }),
  runThreatScan: () =>
    request("/admin/threats/scan", {
      method: "POST",
    }),
  jailThreatIp: (ip, reason, durationMinutes = 1440) =>
    request("/admin/threats/jail", {
      method: "POST",
      body: JSON.stringify({ ip, reason, durationMinutes }),
    }),
  unlockAccount: (identifier) =>
    request("/admin/threats/unlock-account", {
      method: "POST",
      body: JSON.stringify({ identifier }),
    }),
  unblockThreatUser: (userId, email) =>
    request("/admin/threats/unblock-user", {
      method: "POST",
      body: JSON.stringify({ userId, email }),
    }),
  unjailThreatDevice: (deviceId) =>
    request("/admin/threats/unjail", {
      method: "POST",
      body: JSON.stringify({ deviceId }),
    }),
  unjailThreatIncident: (incidentId, appealId = null) =>
    request("/admin/threats/unjail", {
      method: "POST",
      body: JSON.stringify({ incidentId, appealId }),
    }),
  dismissJailAppeal: (appealId, reason = "") =>
    request("/admin/threats/dismiss-appeal", {
      method: "POST",
      body: JSON.stringify({ appealId, reason }),
    }),
  testPingAppealTopic: () =>
    request("/admin/threats/test-appeal-topic", {
      method: "POST",
    }),

  // ðŸ¤– Dedicated Chatbot Controller & Software Telemetry (@fsm_chat_bot & Turso)
  getChatBotSettings: () => request("/admin/chat-bot/settings"),
  updateChatBotSettings: (data) =>
    request("/admin/chat-bot/settings", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getChatBotTelemetry: () => request("/admin/chat-bot/telemetry"),
  purgeInactiveChatRooms: (days) =>
    request("/admin/chat-bot/purge-inactive", {
      method: "POST",
      body: JSON.stringify({ days }),
    }),
  pruneOldChatMessages: (days) =>
    request("/admin/chat-bot/prune-messages", {
      method: "POST",
      body: JSON.stringify({ days }),
    }),
  flushMongoChatBuffer: () =>
    request("/admin/chat-bot/flush-mongo", {
      method: "POST",
    }),
  testChatBotAlert: () =>
    request("/admin/chat-bot/test-alert", {
      method: "POST",
    }),

  // ðŸ“± Zero-Cost Remote Device Storage & Cache Purge Controller
  resetSingleUserStorageCache: (studentId, email) =>
    request("/admin/client-storage/reset-user", {
      method: "POST",
      body: JSON.stringify({ studentId, email }),
    }),
  resetAllUsersStorageCache: () =>
    request("/admin/client-storage/reset-all", {
      method: "POST",
    }),
  getClientStorageStatus: () => request("/admin/client-storage/status"),

  // ðŸ”‘ Passkey / WebAuthn Biometrics (Face ID, Fingerprint, Windows Hello)
  getPasskeyRegisterOptions: (preferPlatform = true) =>
    request(`/auth/passkey/register-options?preferPlatform=${preferPlatform ? "1" : "0"}`),
  verifyPasskeyRegister: async (credential, deviceName, context = "", challengeToken = "") => {
    const specs = await getClientDeviceSpecsAsync();
    return request("/auth/passkey/register-verify", {
      method: "POST",
      body: JSON.stringify({ credential, deviceName, context, challengeToken, deviceSpecs: specs }),
    });
  },
  getPasskeyLoginOptions: (email = "") =>
    request("/auth/passkey/login-options", {
      method: "POST",
      body: JSON.stringify({ email: email || "" }),
    }),
  verifyPasskeyLogin: async (credential, challenge, challengeToken = "") => {
    const specs = await getClientDeviceSpecsAsync();
    const data = await request("/auth/passkey/login-verify", {
      method: "POST",
      body: JSON.stringify({ credential, challenge, challengeToken, deviceSpecs: specs }),
    });
    if (data.user) {
      setCurrentUser(data.user);
    }
    if (data.token) {
      setAuthToken(data.token);
      // Persist token for future sessions
      saveAuthToken(data.token);
    }
    return data;
  },
  getPasskeysList: () => request("/auth/passkey/list"),
  deletePasskey: (id) => request(`/auth/passkey/${id}`, { method: "DELETE" }),

  // âš¡ Dedicated Turso Notes Cache Stats
  getNotesCacheStats: () => request("/notes/cache-stats"),

  // ðŸš€ Turso LibSQL Database & Edge Cache Management
  getTursoStatus: () => request("/admin/turso/status"),
  syncTurso: () => request("/admin/turso/sync", { method: "POST" }),
  refreshTursoCache: () => request("/admin/turso/refresh-cache", { method: "POST" }),
  pruneTursoCache: (days = 7, target = "all") => request("/admin/turso/cache/prune", { method: "POST", body: JSON.stringify({ days, target }) }),
  getTursoAudits: (limit = 100) => request(`/admin/turso/audits?limit=${limit}`),
  pruneTursoAudits: (days = 30) => request("/admin/turso/audits/prune", { method: "POST", body: JSON.stringify({ days }) }),
  deleteTursoAudit: (roomId) => request(`/admin/turso/audits/${encodeURIComponent(roomId)}`, { method: "DELETE" }),
  cleanTursoStudentVault: () => request("/admin/turso/student/clean", { method: "POST" }),
  pruneTursoAiSearchLogs: (days = 30) => request("/admin/turso/ai-search/prune", { method: "POST", body: JSON.stringify({ days }) }),
  cleanTursoAiVault: () => request("/admin/turso/ai-search/prune", { method: "POST", body: JSON.stringify({ days: 0 }) }),
  runSecurityScan: async () => {
    try {
      return await request("/admin/security/scan");
    } catch {
      return await request("/admin/threats/scan", { method: "POST" });
    }
  },

  // ðŸŒŸ Hybrid Smart Help & Support Desk
  getHelpFaqs: () => request("/help/faqs"),
  askHelpQuestion: (payload) => request("/help/ask", { method: "POST", body: JSON.stringify(payload) }),
  getHelpTicket: (code, email = "", mobile = "") => {
    const q = new URLSearchParams();
    if (email) q.set("email", email);
    if (mobile) q.set("mobile", mobile);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return request(`/help/ticket/${encodeURIComponent(code)}${qs}`);
  },
  getMyHelpTickets: (ticketCodes = [], email = "", mobile = "") =>
    request("/help/my-tickets", { method: "POST", body: JSON.stringify({ ticketCodes, email, mobile }) }),
  studentReplyHelpTicket: (ticketCode, message, guestEmail = "", guestMobile = "", attachments = []) =>
    request("/help/reply", { method: "POST", body: JSON.stringify({ ticketCode, message, guestEmail, guestMobile, attachments }) }),
  uploadHelpAttachment: async (file) => {
    const formData = new FormData();
    formData.append("file", file);
    return request("/help/upload-attachment", {
      method: "POST",
      body: formData,
    });
  },
  adminReplyHelpTicket: (ticketCode, replyText) => request("/help/admin/reply", { method: "POST", body: JSON.stringify({ ticketCode, replyText }) }),
  adminCloseHelpTicket: (ticketCode, reason = "", autoDelete = false, retentionDays = null) =>
    request("/help/admin/close", { method: "POST", body: JSON.stringify({ ticketCode, reason, autoDelete, retentionDays }) }),
  adminActiveHelpTicket: (ticketCode) =>
    request("/help/admin/active", { method: "POST", body: JSON.stringify({ ticketCode }) }),
  adminDeleteHelpTicket: (ticketCode) =>
    request(`/help/admin/ticket/${encodeURIComponent(ticketCode)}`, { method: "DELETE" }),
  adminPurgeHelpTickets: (onlyClosed = true) =>
    request(`/help/admin/purge${onlyClosed ? "" : "?all=true"}`, { method: "DELETE" }),
  getHelpRetentionConfig: () => request("/help/admin/retention"),
  updateHelpRetentionConfig: (retentionDays) =>
    request("/help/admin/retention", { method: "POST", body: JSON.stringify({ retentionDays }) }),
  updateTicketRetention: (ticketCode, days) =>
    request("/help/admin/ticket-retention", { method: "POST", body: JSON.stringify({ ticketCode, days }) }),
  adminPurgeExpiredTickets: () =>
    request("/help/admin/purge-expired", { method: "POST" }),
  adminCreateHelpTopics: (chatId = null) =>
    request("/help/admin/create-topics", { method: "POST", body: JSON.stringify({ chatId }) }),
  getHelpTelemetry: () => request("/help/admin/telemetry"),
  getAdminHelpTickets: (status = null) => request(`/help/admin/tickets${status ? `?status=${status}` : ""}`),

  // 🛡️ Zero-Trust Security & IP Jail Appeal
  getSecurityStatus: () => request("/security/status"),
  submitJailAppeal: (payload) => request("/security/jail-appeal", { method: "POST", body: JSON.stringify(payload) }),
  telegramWebAppLogin: (initData) =>
    request("/telegram-app/auth", { method: "POST", body: JSON.stringify({ initData }) }),
  getTelegramStudentBotStatus: () => request("/telegram-app/status"),
  toggleTelegramStudentBot: (enabled) =>
    request("/telegram-app/toggle", { method: "POST", body: JSON.stringify({ enabled }) }),
  getWhatsappBotStatus: () => request("/whatsapp/status"),
  toggleWhatsappBot: (enabled) =>
    request("/whatsapp/toggle", { method: "POST", body: JSON.stringify({ enabled }) }),

  // 🤖 Dual Groq LPU + Gemini AI Engine & Edge Proxy Controls
  getAiTelemetry: async () => {
    const res = await request("/ai/admin/telemetry");
    if (res && res.settings) {
      try {
        if (res.settings.isAiGloballyEnabled === false || res.settings.masterAiEnabled === false) {
          localStorage.setItem("fsm_ai_globally_disabled", "true");
        } else {
          localStorage.removeItem("fsm_ai_globally_disabled");
        }
      } catch (_) {}
    }
    return res;
  },
  updateAiToggle: async (provider, enabled) => {
    const res = await request("/ai/admin/toggle", { method: "POST", body: JSON.stringify({ provider, enabled }) });
    if (res && res.telemetry?.settings) {
      try {
        if (res.telemetry.settings.isAiGloballyEnabled === false || res.telemetry.settings.masterAiEnabled === false) {
          localStorage.setItem("fsm_ai_globally_disabled", "true");
        } else {
          localStorage.removeItem("fsm_ai_globally_disabled");
        }
      } catch (_) {}
    }
    return res;
  },
  updateCircleSearchConfig: (config) =>
    request("/ai/admin/circle-config", { method: "POST", body: JSON.stringify(config) }),
  updateCloudflareAiConfig: (config) =>
    request("/ai/admin/cloudflare-config", { method: "POST", body: JSON.stringify(config) }),
  resetAiCounters: () =>
    request("/ai/admin/reset", { method: "POST" }),
  testAiConnection: (provider) =>
    request("/ai/admin/test", { method: "POST", body: JSON.stringify({ provider }) }),
  askAiQuestion: async (query, context = "", noteId = null, subject = "", extra = {}) => {
    const currentUser = getCurrentUser();
    const payload = {
      query,
      context,
      noteId,
      subject,
      ...(extra || {}),
      user: currentUser ? {
        name: currentUser.name || "Student Scholar",
        email: currentUser.email || "student@example.com",
        mobile: currentUser.mobile || "N/A",
      } : null,
    };

    // Check if Administrator has turned off AI engines
    const isAiDisabledLocally = typeof window !== "undefined" && localStorage.getItem("fsm_ai_globally_disabled") === "true";

    // 1. Attempt Cloudflare Edge AI Worker first (Only if AI is not paused by Administrator)
    const cfAiWorkerUrl = !isAiDisabledLocally && (
      (typeof import.meta !== "undefined" && import.meta.env?.VITE_CF_AI_WORKER_URL) ||
      (typeof import.meta !== "undefined" && import.meta.env?.VITE_CF_CHAT_WORKER_URL ? import.meta.env.VITE_CF_CHAT_WORKER_URL.replace("fsm-chat-edge", "fsm-ai-edge") : "") ||
      "https://fsm-ai-edge.jnplotus.workers.dev"
    ).trim();

    if (cfAiWorkerUrl) {
      try {
        const edgeTarget = cfAiWorkerUrl.replace(/\/+$/, "") + "/api/ai/ask";
        const authToken = getAuthToken();
        const edgeRes = await fetch(edgeTarget, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined,
        });
        if (edgeRes && edgeRes.ok) {
          const edgeData = await edgeRes.json();
          if (edgeData && edgeData.disabled) {
            try { localStorage.setItem("fsm_ai_globally_disabled", "true"); } catch (_) {}
            return edgeData;
          }
          return edgeData;
        }
      } catch (edgeErr) {
        console.warn("[AI] Edge AI Worker timed out or failed, falling back to cluster backends:", edgeErr.message);
      }
    }

    // 2. Direct Cluster Backends Failover (Backend 2 & Backend 3)
    const clusterBackends = Array.isArray(BACKEND_CLUSTER_URLS) && BACKEND_CLUSTER_URLS.length > 0
      ? BACKEND_CLUSTER_URLS
      : [
          "https://freestudymaterial1.onrender.com",
          "https://freestudymaterial2.onrender.com",
          "https://freestudymaterial.onrender.com",
        ];

    for (const origin of clusterBackends) {
      try {
        const authToken = getAuthToken();
        const directRes = await fetch(`${origin}/api/ai/ask`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined,
        });
        if (directRes) {
          const directData = await directRes.json();
          if (directData && directData.disabled) {
            try { localStorage.setItem("fsm_ai_globally_disabled", "true"); } catch (_) {}
            return directData;
          }
          if (directRes.ok) {
            return directData;
          }
        }
      } catch (_) {}
    }

    // 3. Seamless Fallback to local / configured request origin
    return request("/ai/ask", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getNoteFlashcards: ({ noteId, title, context = "", subject = "", forceFresh = false }) =>
    request("/ai/flashcards", { method: "POST", body: JSON.stringify({ noteId, title, context, subject, forceFresh }) }),
  getNoteSummary: ({ noteId, title, context = "", subject = "", forceFresh = false }) =>
    request("/ai/summary", { method: "POST", body: JSON.stringify({ noteId, title, context, subject, forceFresh }) }),
  getAiStatus: () => request("/ai/status"),
  setupAiTelegramTopics: () =>
    request("/ai/admin/setup-telegram-topics", { method: "POST" }),
  getAiRecentSearches: (params = {}) => {
    const sp = new URLSearchParams(params).toString();
    return request(`/ai/admin/recent-searches${sp ? `?${sp}` : ""}`);
  },
  getAiStudentsSummary: (params = {}) => {
    const sp = new URLSearchParams(params).toString();
    return request(`/ai/admin/students${sp ? `?${sp}` : ""}`);
  },
  getAiReportDownloadUrl: (format = "csv", search = "") => {
    const token = getAuthToken() || "";
    return `/api/ai/admin/export-report?format=${encodeURIComponent(format)}&search=${encodeURIComponent(search)}${token ? `&token=${encodeURIComponent(token)}` : ""}`;
  },
  getPurgeHistory: (params = {}) => {
    const sp = new URLSearchParams(params).toString();
    return request(`/ai/admin/purge-history${sp ? `?${sp}` : ""}`);
  },
  getPurgeReportDownloadUrl: (format = "excel", search = "") => {
    const token = getAuthToken() || "";
    return `/api/ai/admin/purge-history/export?format=${encodeURIComponent(format)}&search=${encodeURIComponent(search)}${token ? `&token=${encodeURIComponent(token)}` : ""}`;
  },
  // 📊 Zero-Result Search Demand Tracking & Notes Insights Analytics
  logZeroResultSearch: ({ query, branch = "All", course = "All", year = "All" } = {}) =>
    request("/notes/analytics/zero-search", {
      method: "POST",
      body: JSON.stringify({ query, branch, course, year }),
    }).catch(() => ({ success: false })),
  getNotesAnalyticsInsights: (deadDays = 14, limit = 25) =>
    request(`/admin/analytics/notes-insights?deadDays=${encodeURIComponent(deadDays)}&limit=${encodeURIComponent(limit)}`),
  clearZeroResultQuery: (queryKey) =>
    request(`/admin/analytics/zero-search/${encodeURIComponent(queryKey)}`, {
      method: "DELETE",
    }),
  clearAllZeroResultQueries: () =>
    request("/admin/analytics/zero-search/clear", {
      method: "POST",
    }),
  logPdfReferral: ({ src = "pdf_qr", noteId = "", noteTitle = "" } = {}) =>
    request("/notes/analytics/pdf-referral", {
      method: "POST",
      body: JSON.stringify({ src, noteId, noteTitle }),
    }).catch(() => ({ success: false })),
  clearPdfReferralStats: () =>
    request("/admin/analytics/pdf-referrals/clear", {
      method: "POST",
    }),
  // 🤖 Smart Page-1 Auto-Metadata Detection for Single / Bulk PDF Upload
  detectUploadMetadata: ({ filename = "", firstPageText = "", existingBranches = [] } = {}) =>
    request("/upload/detect-metadata", {
      method: "POST",
      body: JSON.stringify({ filename, firstPageText, existingBranches }),
    }),
};
