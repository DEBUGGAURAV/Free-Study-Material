/**
 * ⚡ 4-Tier Zero-Downtime Waterfall Document Engine
 *
 * Sequence:
 *   Tier 1: IndexedDB (Client Local Storage & In-Memory Cache) -> 0ms Cache Hit
 *   Tier 2: Local Server (with 3.5s fast timeout)
 *   Tier 3: Server SSD Disk (NVMe / RAM Cache via Zero-Copy) -> 100ms
 *   Tier 4: Cloud Storage (Primary Vault + Auto-Save to Server SSD)
 */

import { getAnyCachedNoteBuffer, saveNoteOffline } from "./offlineQueue";
import { cacheNoteBuffer } from "./p2pMesh";
import { loadAuthSession, saveAuthSession, clearAuthSession } from "./authIndexedDb";
import { BACKEND_CLUSTER_URLS } from "../config/clientConfig";

// Determine valid Cloudflare Worker URL (Tier 2 Edge CDN Worker)
const rawWorkerEnv =
  typeof import.meta !== "undefined" && import.meta.env?.VITE_CF_WORKER_URL
    ? String(import.meta.env.VITE_CF_WORKER_URL).trim()
    : "https://fsm-edge.jnplotus.workers.dev";
export const CF_WORKER = rawWorkerEnv.replace(/\/+$/, "");

// Circuit breaker cooldown if CF_WORKER is unreachable / times out
let workerCooldownUntil = 0;

/**
 * Verifies that an ArrayBuffer is a valid binary PDF document (strictly rejects HTML or JSON error/metadata payloads!)
 */
export function isValidPdfArrayBuffer(buf) {
  if (!buf || !(buf.byteLength > 200)) return false;
  try {
    const scanLen = Math.min(1024, buf.byteLength);
    const u8 = new Uint8Array(buf, 0, scanLen);
    // Reject HTML or ANY JSON payload masquerading as 200 OK (e.g. cached /api/notes/:id metadata JSON!)
    const prefix = String.fromCharCode(...u8.subarray(0, Math.min(64, u8.length))).trim().toLowerCase();
    if (
      prefix.startsWith("<!doctype") ||
      prefix.startsWith("<html") ||
      prefix.startsWith("<head") ||
      prefix.startsWith("<body") ||
      prefix.startsWith("{") ||
      prefix.startsWith("[")
    ) {
      return false;
    }
    // Check for standard %PDF- signature anywhere in first 1024 bytes (per PDF spec!)
    for (let i = 0; i <= u8.length - 4; i++) {
      if (u8[i] === 0x25 && u8[i + 1] === 0x50 && u8[i + 2] === 0x44 && u8[i + 3] === 0x46) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Verifies that a fetch Response is a valid document stream (not HTML or JSON error)
 */
function isValidPdfStreamResponse(res) {
  if (!res || (!res.ok && res.status !== 206)) return false;
  const ct = (res.headers?.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) return false;
  return true;
}

export const originBase =
  typeof window !== "undefined" && window.location.origin
    ? window.location.origin
    : import.meta.env?.VITE_BACKEND_URL || "";

export const CDN_ENDPOINTS = CF_WORKER ? [CF_WORKER, originBase] : [originBase];

/**
 * Extracts normalized Real Source metadata from HTTP response headers
 */
export function parseSourceFromHeaders(headers) {
  if (!headers) {
    return {
      id: "unknown",
      label: "Connecting...",
      short: "Connecting...",
      colo: "",
      icon: "🌐",
      color: "#38bdf8",
      bgColor: "rgba(56, 189, 248, 0.12)",
      borderColor: "rgba(56, 189, 248, 0.3)",
    };
  }
  const get = (k) => (headers.get ? headers.get(k) : headers[k]) || "";

  const realSource = get("x-real-source");
  const sourceLabel = get("x-source-label");
  const cfCache = (get("cf-cache-status") || "").toUpperCase();
  const xEdgeCache = (get("x-edge-cache") || "").toUpperCase();
  const edgeLocation = get("x-edge-location") || get("cf-ray")?.split("-")[1] || "";
  const dataSource = get("x-data-source");

  // Tier 3: In-Memory RAM Buffer (0ms) - Check before generic HIT headers
  if (realSource === "RAM_BUFFER" || dataSource === "ram") {
    return {
      id: "ram",
      label: sourceLabel || "In-Memory RAM Buffer (0ms)",
      short: "RAM Buffer (0ms)",
      details: "In-Memory RAM Buffer Pool • 0ms Microsecond Stream",
      colo: "RAM",
      icon: "🧠",
      color: "#c084fc",
      bgColor: "rgba(168, 85, 247, 0.14)",
      borderColor: "rgba(168, 85, 247, 0.35)",
    };
  }

  // Tier 3: Local NVMe SSD Disk Cache (1ms) - Check before generic HIT headers
  if (realSource === "DISK_CACHE" || dataSource === "disk") {
    return {
      id: "disk",
      label: sourceLabel || "Local NVMe SSD Disk Cache (1ms)",
      short: "SSD Cache (1ms)",
      details: "Local NVMe SSD Zero-Copy Stream • 1ms Latency",
      colo: "NVMe",
      icon: "💽",
      color: "#4ade80",
      bgColor: "rgba(34, 197, 94, 0.14)",
      borderColor: "rgba(34, 197, 94, 0.35)",
    };
  }

  // Tier 2: Cloudflare Edge CDN Worker
  if (
    realSource === "CLOUDFLARE_WORKER" ||
    xEdgeCache === "HIT" ||
    cfCache === "HIT" ||
    dataSource === "cdn"
  ) {
    return {
      id: "worker",
      label: sourceLabel || `Local Server (${edgeLocation || "Global"} Node)`,
      short: "Local Server (1ms)",
      details: edgeLocation
        ? `Local Server (${edgeLocation}) • 0ms Cache HIT`
        : "Local Server • 0ms Cache HIT",
      colo: edgeLocation || "Edge",
      icon: "⚡",
      color: "#38bdf8",
      bgColor: "rgba(56, 189, 248, 0.14)",
      borderColor: "rgba(56, 189, 248, 0.35)",
    };
  }

  // Tier 4: Primary Cloud Storage Vault (Telegram MTProto)
  if (
    realSource === "ACADEMIC_CLOUD_VAULT" ||
    realSource === "CLOUD_STORAGE" ||
    realSource === "TELEGRAM_STORAGE" ||
    realSource === "TELEGRAM_BOT_API" ||
    dataSource === "storage" ||
    dataSource === "bot_api" ||
    xEdgeCache === "MISS" ||
    cfCache === "MISS"
  ) {
    return {
      id: "storage",
      label: sourceLabel || "Academic Cloud Storage Vault (Fast Stream)",
      short: "Cloud Vault",
      details: "Streaming from Cloud Storage • Caching to Server SSD",
      colo: "Origin",
      icon: "☁️",
      color: "#f59e0b",
      bgColor: "rgba(245, 158, 11, 0.14)",
      borderColor: "rgba(245, 158, 11, 0.35)",
    };
  }

  return {
    id: "origin",
    label: sourceLabel || "Academic Cloud Node",
    short: "Cloud Node",
    details: "Primary Academic Cloud Node",
    colo: edgeLocation || "Origin",
    icon: "🌐",
    color: "#94a3b8",
    bgColor: "rgba(148, 163, 184, 0.14)",
    borderColor: "rgba(148, 163, 184, 0.35)",
  };
}

/**
 * Lazily stamps Cover Page + Corner Micro-QR + Back Cover purely in the user's browser (0% Server CPU/RAM)
 * Only runs on final Download output — original cached buffer in IndexedDB/CDN stays clean & never double-stamped!
 */
async function brandDownloadBufferSafe(rawBuffer, noteObj, cleanName, onProgress, tierInfo = {}) {
  if (!rawBuffer || !(rawBuffer.byteLength > 200)) return rawBuffer;
  try {
    const totalMBStr = (rawBuffer.byteLength / (1024 * 1024)).toFixed(2);
    const emitBrandProgress = (pct, label, timeLabel = "Stamping...") => {
      if (typeof onProgress !== "function") return;
      onProgress({
        tier: tierInfo.tier || 1,
        tierLabel: label || "Applying Cover Page & QR Branding (Local)...",
        percent: Math.max(90, Math.min(99, Math.round(pct))),
        speed: "Zero Server Load • Browser Worker",
        loadedMB: totalMBStr,
        totalMB: totalMBStr,
        timeRemaining: timeLabel,
        source: tierInfo.source || "local",
        icon: "✨",
      });
    };

    emitBrandProgress(92, "Initializing PDF Branding Engine...", "Preparing...");
    const { brandNotePdfBuffer, computeAdaptiveBrandingTimeoutMs } = await import("./pdfBranding");
    const adaptiveRaceMs = computeAdaptiveBrandingTimeoutMs(rawBuffer.byteLength, noteObj) + 12000;

    let timerId = null;
    const timeoutPromise = new Promise((resolve) => {
      timerId = setTimeout(
        () => resolve({ buffer: rawBuffer, branded: false, timedOut: true }),
        adaptiveRaceMs
      );
    });

    const brandPromise = brandNotePdfBuffer(rawBuffer, noteObj, {
      fileName: cleanName,
      onProgress: (info) => {
        const mappedPct = 92 + ((Number(info?.percent) || 0) / 100) * 7;
        const pageTag =
          info?.totalPages && info?.processedPages
            ? `${info.processedPages}/${info.totalPages} pages`
            : `${Math.round(Number(info?.percent) || 0)}% stamped`;
        emitBrandProgress(mappedPct, info?.detail || "Applying Cover Page & QR Branding (Local)...", pageTag);
      },
    }).finally(() => {
      if (timerId) clearTimeout(timerId);
    });

    const res = await Promise.race([brandPromise, timeoutPromise]);
    if (res?.buffer && isValidPdfArrayBuffer(res.buffer)) {
      emitBrandProgress(100, "Branded PDF ready!", "Done");
      return res.buffer;
    }
  } catch (brandErr) {
    console.debug("[PDF-BRANDING] Download stamp skipped (safe fallback):", brandErr?.message);
  }
  return rawBuffer;
}

/**
 * Trigger reliable browser download via anchor tag with 45s delayed revocation
 * Or saves directly using Native File System Access API if fileHandle is provided
 */
export async function triggerBrowserDownload(arrayBuffer, fileName, fileHandle = null) {
  if (typeof window === "undefined" || !arrayBuffer) return null;
  const blob = new Blob([arrayBuffer], { type: "application/pdf" });
  if (fileHandle) {
    try {
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return blob;
    } catch (fsErr) {
      console.warn("[FS-API] Direct save failed, falling back to anchor download:", fsErr);
    }
  }
  const downloadUrl = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = downloadUrl;
  a.download = fileName || "Free_Study_Material.pdf";
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      if (a.parentNode) document.body.removeChild(a);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (_) {}
  }, 45000);
  return blob;
}

/**
 * Cache buffer locally in memory, Browser Cache API (<5ms), and IndexedDB offline vault
 */
export function saveToClientOfflineStorage(noteId, note, arrayBuffer) {
  if (!noteId || !isValidPdfArrayBuffer(arrayBuffer)) return;
  try {
    const sId = String(noteId).trim();
    const safeBuffer = arrayBuffer.slice ? arrayBuffer.slice(0) : arrayBuffer;
    if (typeof window !== "undefined") {
      window.__FSM_LOADED_PDF_BUFFERS__ = window.__FSM_LOADED_PDF_BUFFERS__ || {};
      window.__FSM_LOADED_PDF_BUFFERS__[sId] = safeBuffer;
    }
    // 1. Save into Browser Cache API (fastest <5ms read on mobile & desktop, immune to IndexedDB lock delays)
    if (typeof caches !== "undefined" && typeof Response !== "undefined") {
      caches.open("fsm-pdf-cache-v1").then((cache) => {
        const res = new Response(safeBuffer.slice(0), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Length": String(safeBuffer.byteLength),
            "X-FSM-Cached-At": String(Date.now()),
          },
        });
        return cache.put(`/api/notes/${sId}/stream.pdf`, res);
      }).catch(() => {});
    }
    // 2. Save to BOTH IndexedDB stores (fsm_offline_vault AND fsm_p2p_cache_v1)
    saveNoteOffline(note || { id: sId, title: "Academic Document" }, safeBuffer).catch(() => {});
    cacheNoteBuffer(sId, safeBuffer).catch(() => {});
  } catch (_) {}
}

/**
 * Streams response body chunk-by-chunk with live progress calculation
 */
async function streamResponseBody(response, { onProgress, tier, tierLabel, icon, source, expectedSize = 0, signal }) {
  const contentLength = response.headers.get("Content-Length");
  const total = contentLength ? parseInt(contentLength, 10) : (expectedSize || 0);

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  const startTime = performance.now();
  let prevLoaded = 0;
  let prevTime = startTime;

  while (true) {
    if (signal && signal.aborted) {
      try { reader.cancel(); } catch (_) {}
      throw new Error("Stream cancelled by user");
    }

    const { done, value } = await reader.read();
    if (done) break;

    chunks.push(value);
    loaded += value.length;

    const now = performance.now();
    const timeDiff = (now - prevTime) / 1000;
    const loadedDiff = loaded - prevLoaded;

    let speedBytes = timeDiff > 0.08 ? loadedDiff / timeDiff : 0;
    if (speedBytes <= 0) {
      const totalElapsed = (now - startTime) / 1000;
      speedBytes = totalElapsed > 0 ? loaded / totalElapsed : 0;
    }
    prevLoaded = loaded;
    prevTime = now;

    const speedMB = (speedBytes / (1024 * 1024)).toFixed(1);
    const speedFormatted = Number(speedMB) > 0.1 ? `${speedMB} MB/s` : `${Math.round(speedBytes / 1024)} KB/s`;

    const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : Math.min(95, Math.round((loaded / (4 * 1024 * 1024)) * 60));
    const remainingBytes = total > 0 ? Math.max(0, total - loaded) : 0;
    const secondsRemaining = speedBytes > 0 && remainingBytes > 0 ? (remainingBytes / speedBytes).toFixed(1) : "0";

    onProgress({
      tier,
      tierLabel,
      icon,
      source,
      percent,
      speed: speedFormatted,
      loadedMB: (loaded / (1024 * 1024)).toFixed(2),
      totalMB: total > 0 ? (total / (1024 * 1024)).toFixed(2) : (loaded / (1024 * 1024)).toFixed(2),
      timeRemaining: Number(secondsRemaining) > 0 ? `~${secondsRemaining}s left` : "Finalizing...",
    });
  }

  // Combine chunks into single ArrayBuffer
  const combined = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.length;
  }

  onProgress({
    tier,
    tierLabel,
    icon,
    source,
    percent: 100,
    speed: "Ready",
    loadedMB: (loaded / (1024 * 1024)).toFixed(2),
    totalMB: (loaded / (1024 * 1024)).toFixed(2),
    timeRemaining: "Ready",
  });

  return combined.buffer;
}

/**
 * ⚡ CORE WATERFALL: acquireNoteDocument
 *
 * Implements the exact 4-tier waterfall:
 *   Tier 1: IndexedDB (Client Local Storage) -> 0ms Cache Hit
 *   Tier 2: Local Server -> 3.5s Fast Timeout
 *   Tier 3: Server SSD Disk (NVMe / RAM) -> 100ms Zero-Copy
 *   Tier 4: Cloud Storage (Primary Vault) -> Stream + Auto-Save to SSD
 *
 * Used by BOTH "Read / Preview" and "Download"
 */
function resolveClientAuthToken(explicitToken) {
  if (explicitToken) return explicitToken;
  if (typeof window === "undefined") return "";
  try {
    const memToken =
      window.__FSM_AUTH_TOKEN__ ||
      (window.__FSM_AUTH_SESSION__ && window.__FSM_AUTH_SESSION__.token);
    if (memToken) return memToken;
    return (
      localStorage.getItem("vault_token") ||
      localStorage.getItem("token") ||
      localStorage.getItem("fsm_token") ||
      sessionStorage.getItem("vault_token") ||
      sessionStorage.getItem("fsm_token") ||
      ""
    );
  } catch {
    return "";
  }
}

function syncRefreshedClientAuth(token, user = null) {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.__FSM_AUTH_TOKEN__ = token;
      try { localStorage.setItem("vault_token", token); } catch (_) {}
      try { sessionStorage.setItem("vault_token", token); } catch (_) {}
    }
    if (user) {
      window.__FSM_CURRENT_USER__ = user;
      try { localStorage.setItem("vault_user", JSON.stringify(user)); } catch (_) {}
    }
    if (token || user) {
      saveAuthSession(token || window.__FSM_AUTH_TOKEN__ || null, user || window.__FSM_CURRENT_USER__ || null).catch(() => {});
      window.dispatchEvent(new CustomEvent("fsm:auth-token-refreshed", { detail: { token: token || "", user: user || null } }));
    }
  } catch (_) {}
}

function wipeExpiredClientAuth() {
  if (typeof window === "undefined") return;
  try {
    window.__FSM_AUTH_TOKEN__ = null;
    window.__FSM_CURRENT_USER__ = null;
    try {
      localStorage.removeItem("vault_token");
      localStorage.removeItem("token");
      localStorage.removeItem("fsm_token");
      localStorage.removeItem("vault_user");
    } catch (_) {}
    try {
      sessionStorage.removeItem("vault_token");
      sessionStorage.removeItem("fsm_token");
    } catch (_) {}
    clearAuthSession().catch(() => {});
    window.dispatchEvent(new CustomEvent("fsm:session-expired"));
  } catch (_) {}
}

/**
 * Recovers a fresh verified Bearer JWT from the same-origin HttpOnly cookie session (/api/auth/me).
 * Prevents cross-origin Edge CDN 401s caused by missing/stale localStorage tokens while the user IS signed in.
 */
async function refreshSessionAuthToken(ignoreCurrentBearer = true) {
  if (typeof fetch !== "function") {
    return { ok: false, expired: false, token: "" };
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6000);
  try {
    const currentTok = ignoreCurrentBearer ? "" : resolveClientAuthToken(null);
    const res = await fetch("/api/auth/me", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(currentTok ? { Authorization: `Bearer ${currentTok}` } : {}),
      },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.user || data?.token) {
        syncRefreshedClientAuth(data.token || "", data.user || null);
        return {
          ok: true,
          expired: false,
          hasCookieSession: true,
          token: data.token || "",
          user: data.user || null,
        };
      }
    }
    if (res.status === 401) {
      wipeExpiredClientAuth();
      return { ok: false, expired: true, token: "" };
    }
  } catch (_) {
    clearTimeout(tid);
  }
  return { ok: false, expired: false, token: "" };
}

function isConfirmedNotFoundPayload(jsonPayload, contentType = "") {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("text/html")) return false;
  const msg = String(jsonPayload?.message || "").toLowerCase();
  if (!msg || msg === "resource not found") return false;
  return (
    msg.includes("note not found") ||
    msg.includes("restore vault") ||
    msg.includes("archived") ||
    msg.includes("deleted")
  );
}

// 60s client debounce so Tier 1 offline-cache preview re-renders never spam telemetry pings
const tier1PreviewPingCache = new Map();

export async function acquireNoteDocument(noteId, {
  mode = "download", // "download" | "read"
  fileName = "",
  note = null,
  token = null,
  signal = null,
  fileHandle = null,
  skipOfflineSave = false,
  onProgress = () => {},
} = {}) {
  const cleanId = String(noteId).trim();
  let authToken = resolveClientAuthToken(token);
  if (!authToken) {
    try {
      const restored = await loadAuthSession();
      if (restored?.token) {
        authToken = restored.token;
      }
    } catch {}
  }
  let sessionRefreshAttempted = false;

  const candidateRaw = (note?.originalName || note?.fileName || fileName || note?.title || `Document_${cleanId}`);
  let cleanName = String(candidateRaw)
    .replace(/[/\\?%*:|"<>]/g, "_")
    .trim();
  if (!cleanName.toLowerCase().endsWith(".pdf")) cleanName += ".pdf";

  // =========================================================================
  // TIER 1: IndexedDB (Client Local Storage & In-Memory Cache)
  // =========================================================================
  onProgress({
    tier: 1,
    tierLabel: "Tier 1: IndexedDB (Client Local Storage)",
    percent: 5,
    speed: "Checking local cache (0ms)...",
    loadedMB: "0",
    totalMB: ((note?.compressedSize || note?.fileSize || 1048576) / (1024 * 1024)).toFixed(2),
    timeRemaining: "Estimating...",
    source: "local",
    icon: "📱",
  });

  try {
    const localBuf = await Promise.race([
      getAnyCachedNoteBuffer(cleanId),
      new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    if (localBuf && isValidPdfArrayBuffer(localBuf)) {
      // 🔒 When downloading from Tier 1 IndexedDB, verify live download permission (if online) so Admin locks cannot be bypassed and stats stay accurate!
      if (mode === "download") {
        const localSingleBlocked =
          note?.allowDownload === false ||
          note?.allowDownload === "false" ||
          note?.allowDownload === 0 ||
          note?.allowDownload === "0";
        if (localSingleBlocked) {
          const lockErr = new Error(
            note?.downloadDisabledReason ||
            "Downloads for this specific note have been disabled by the administrator. You can still read all pages in the Online Reader."
          );
          lockErr.status = 403;
          throw lockErr;
        }
        const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
        if (isOnline) {
          try {
            const runAccessCheck = async (tok) => {
              const accessCtrl = new AbortController();
              const accessTimer = setTimeout(() => accessCtrl.abort(), 3000);
              const accessUrl = `/api/notes/${cleanId}/access?download=1&source=local${tok ? `&token=${encodeURIComponent(tok)}` : ""}`;
              try {
                return await fetch(accessUrl, {
                  method: "GET",
                  headers: tok ? { Authorization: `Bearer ${tok}` } : {},
                  credentials: "include",
                  signal: accessCtrl.signal,
                });
              } finally {
                clearTimeout(accessTimer);
              }
            };

            let accessRes = await runAccessCheck(authToken);
            // If stale Bearer token caused 401 on /access, silently recover from same-origin HttpOnly cookie and retry once!
            if (accessRes && accessRes.status === 401 && !sessionRefreshAttempted) {
              sessionRefreshAttempted = true;
              const refreshed = await refreshSessionAuthToken(true);
              if (refreshed.ok) {
                authToken = refreshed.token || "";
                accessRes = await runAccessCheck(authToken);
              }
            }

            if (accessRes && !accessRes.ok && (accessRes.status === 401 || accessRes.status === 403 || accessRes.status === 404)) {
              const accCt = accessRes.headers?.get("content-type") || "";
              let j = null;
              try {
                j = await accessRes.json();
              } catch (_) {}
              // Ignore stale-node 404 ("Resource not found" / HTML) when note is already verified locally
              const shouldEnforce =
                accessRes.status === 403 ||
                accessRes.status === 401 ||
                (accessRes.status === 404 && isConfirmedNotFoundPayload(j, accCt));
              if (shouldEnforce) {
                if (accessRes.status === 401) {
                  wipeExpiredClientAuth();
                }
                const denyErr = new Error(j?.message || `Download blocked (${accessRes.status})`);
                denyErr.status = accessRes.status;
                if (accessRes.status === 401) denyErr.authExpired = true;
                throw denyErr;
              }
            }
          } catch (accessErr) {
            if (accessErr && (accessErr.status === 401 || accessErr.status === 403 || accessErr.status === 404)) {
              throw accessErr;
            }
            // Network timeout / offline: proceed with local offline vault buffer
          }
        }
      } else {
        // 👁️ Tier 1 IndexedDB Read/Preview HIT: Fire non-blocking background telemetry ping when online (0ms reader latency)
        const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
        const nowMs = Date.now();
        const lastPing = tier1PreviewPingCache.get(cleanId) || 0;
        if (isOnline && nowMs - lastPing >= 60 * 1000) {
          tier1PreviewPingCache.set(cleanId, nowMs);
          if (tier1PreviewPingCache.size > 200) tier1PreviewPingCache.clear();
          const previewUrl = `/api/notes/${cleanId}/access?preview=1&source=local${authToken ? `&token=${encodeURIComponent(authToken)}` : ""}`;
          try {
            fetch(previewUrl, {
              method: "GET",
              headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
              credentials: "include",
              keepalive: true,
            }).catch(() => {});
          } catch (_) {}
        }
      }

      // 🎉 TIER 1 CACHE HIT (0ms)!
      onProgress({
        tier: 1,
        tierLabel: "Tier 1: IndexedDB (Cache Hit • 0ms)",
        percent: 100,
        speed: "Instant 0ms Save / Open",
        loadedMB: (localBuf.byteLength / (1024 * 1024)).toFixed(2),
        totalMB: (localBuf.byteLength / (1024 * 1024)).toFixed(2),
        timeRemaining: "Ready",
        source: "local",
        icon: "📱",
      });

      let blob = null;
      if (mode === "download") {
        const finalDlBuf = await brandDownloadBufferSafe(
          localBuf,
          note || { id: cleanId, title: cleanName },
          cleanName,
          onProgress,
          { tier: 1, source: "local" }
        );
        blob = await triggerBrowserDownload(finalDlBuf, cleanName, fileHandle);
      } else {
        blob = new Blob([localBuf], { type: "application/pdf" });
      }
      return { buffer: localBuf, blob, source: "local", tier: 1 };
    }
  } catch (t1Err) {
    if (t1Err && (t1Err.status === 401 || t1Err.status === 403 || t1Err.status === 404)) {
      throw t1Err;
    }
    console.debug("[WATERFALL] Tier 1 cache lookup notice:", t1Err.message);
  }

  // 📴 Fast Offline Short-Circuit: If device is offline and Tier 1 IndexedDB/CacheStorage missed,
  // fail immediately instead of hanging for 28-45s on unreachable Edge CDN / Origin nodes!
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const offlineErr = new Error(
      "Offline: This note is not cached on your device yet. Please connect to the internet once to save it for offline reading."
    );
    offlineErr.status = 503;
    offlineErr.offline = true;
    throw offlineErr;
  }

  // =========================================================================
  // TIER 2: Edge CDN (Cloudflare Global Edge Cache • 1ms)
  // =========================================================================
  onProgress({
    tier: 2,
    tierLabel: "Tier 2: Edge CDN (Cloudflare Global)",
    percent: 15,
    speed: "Edge CDN Cache Check (1ms)...",
    loadedMB: "0",
    totalMB: ((note?.compressedSize || note?.fileSize || 1048576) / (1024 * 1024)).toFixed(2),
    timeRemaining: "Estimating...",
    source: "worker",
    icon: "⚡",
  });

  // Skip cross-origin CF_WORKER when user has cookie-only auth (no Bearer token), so same-origin Pages Edge Cache handles it with HttpOnly cookie!
  const isCrossOriginWorker = (() => {
    if (!CF_WORKER) return false;
    try {
      return typeof window !== "undefined" && new URL(CF_WORKER).origin !== window.location.origin;
    } catch {
      return true;
    }
  })();

  if (CF_WORKER && Date.now() >= workerCooldownUntil && (!isCrossOriginWorker || Boolean(authToken))) {
    try {
      const workerUrl = `${CF_WORKER}/api/notes/${cleanId}/stream.pdf?${
        mode === "download" ? "download=1" : "preview=1"
      }${authToken ? `&token=${encodeURIComponent(authToken)}` : ""}&filename=${encodeURIComponent(cleanName)}`;

      const workerController = new AbortController();
      // Adaptive response-header timeout: 45s for large 25MB+ exam notes (cold MTProto warmup), 28s for standard notes; cleared once streaming begins
      const expectedBytes = Number(note?.compressedSize || note?.fileSize || 0);
      const workerHeaderTimeoutMs = expectedBytes > 25 * 1024 * 1024 ? 45000 : 28000;
      const workerTimeout = setTimeout(() => workerController.abort(), workerHeaderTimeoutMs);
      if (signal) {
        signal.addEventListener("abort", () => workerController.abort(), { once: true });
      }

      const workerRes = await fetch(workerUrl, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        signal: workerController.signal,
        credentials: isCrossOriginWorker ? "omit" : "include",
      });
      clearTimeout(workerTimeout);

      if (isValidPdfStreamResponse(workerRes)) {
        // Inspect actual upstream/edge headers so UI accurately reports Tier 2 Edge HIT vs Tier 3 SSD vs Tier 4 Vault
        const wReal = (workerRes.headers.get("x-real-source") || "").toUpperCase();
        const wCf = (workerRes.headers.get("cf-cache-status") || "").toUpperCase();
        const wEdge = (workerRes.headers.get("x-edge-cache") || "").toUpperCase();
        const wData = (workerRes.headers.get("x-data-source") || "").toLowerCase();

        const isSsdViaWorker =
          wReal === "DISK_CACHE" || wReal === "RAM_BUFFER" || wData === "disk" || wData === "ram";
        const isTrueEdgeHit =
          !isSsdViaWorker &&
          (wReal === "CLOUDFLARE_WORKER" || wEdge === "HIT" || wCf === "HIT" || wData === "cdn");

        const resolvedTier = isTrueEdgeHit ? 2 : isSsdViaWorker ? 3 : 2;
        const resolvedLabel = isTrueEdgeHit
          ? "Tier 2: Edge CDN (HIT • 1ms)"
          : isSsdViaWorker
          ? "Tier 3: Server SSD Disk (via Edge CDN)"
          : "Tier 2: Edge CDN (Populating Cache...)";
        const resolvedIcon = isTrueEdgeHit ? "⚡" : isSsdViaWorker ? "💽" : "⚡";
        const resolvedSource = isSsdViaWorker ? "disk" : "worker";

        const buffer = await streamResponseBody(workerRes, {
          onProgress,
          tier: resolvedTier,
          tierLabel: resolvedLabel,
          icon: resolvedIcon,
          source: resolvedSource,
          expectedSize: note?.compressedSize || note?.fileSize || 0,
          signal,
        });

        if (isValidPdfArrayBuffer(buffer)) {
          if (!skipOfflineSave) {
            saveToClientOfflineStorage(cleanId, note, buffer);
          }
          let blob = null;
          if (mode === "download") {
            const finalDlBuf = await brandDownloadBufferSafe(
              buffer,
              note || { id: cleanId, title: cleanName },
              cleanName,
              onProgress,
              { tier: resolvedTier, source: resolvedSource }
            );
            blob = await triggerBrowserDownload(finalDlBuf, cleanName, fileHandle);
          } else {
            blob = new Blob([buffer], { type: "application/pdf" });
          }
          return { buffer, blob, source: resolvedSource, tier: resolvedTier };
        }
      } else if (workerRes && workerRes.status === 401) {
        // 🛡️ Cross-origin CF_WORKER cannot send same-origin HttpOnly cookies and may hit a lagging node.
        // NEVER kill the waterfall immediately! Recover session via same-origin /api/auth/me and fall through to Tier 3!
        let denyMsg = "Restricted Access: Please sign in or register to read or download notes.";
        try {
          const j = await workerRes.json();
          if (j?.message) denyMsg = j.message;
        } catch (_) {}

        if (!sessionRefreshAttempted) {
          sessionRefreshAttempted = true;
          const refreshed = await refreshSessionAuthToken(true);
          if (refreshed.ok) {
            // Session is genuinely active! Update authToken and let Tier 3 same-origin (with HttpOnly cookie) serve it!
            authToken = refreshed.token || "";
            console.debug("[WATERFALL] Recovered active session after Tier 2 401; continuing to Tier 3 same-origin.");
          } else if (refreshed.expired) {
            const denyErr = new Error(denyMsg);
            denyErr.status = 401;
            denyErr.authExpired = true;
            throw denyErr;
          } else {
            // Transient /api/auth/me hiccup — fall through to same-origin Tier 3 with HttpOnly cookie
            authToken = "";
          }
        }
      } else if (workerRes && workerRes.status === 403) {
        // Explicit Admin Download Lock denial — enforce immediately
        let denyMsg = `Document unavailable (${workerRes.status})`;
        try {
          const j = await workerRes.json();
          if (j?.message) denyMsg = j.message;
        } catch (_) {}
        const denyErr = new Error(denyMsg);
        denyErr.status = 403;
        throw denyErr;
      } else if (workerRes && workerRes.status === 404) {
        const wCt = workerRes.headers?.get("content-type") || "";
        let j = null;
        try {
          j = await workerRes.json();
        } catch (_) {}
        if (isConfirmedNotFoundPayload(j, wCt)) {
          const denyErr = new Error(j?.message || "Note not found in cloud vault.");
          denyErr.status = 404;
          throw denyErr;
        }
        // Otherwise fall through to Tier 3 in case worker hit a lagging node
      } else if (workerRes && workerRes.status >= 500) {
        workerCooldownUntil = Date.now() + 15000;
      }
    } catch (t2Err) {
      if (t2Err && (t2Err.status === 401 || t2Err.status === 403 || t2Err.status === 404)) {
        throw t2Err;
      }
      if (!(signal && signal.aborted)) {
        workerCooldownUntil = Date.now() + 15000;
      }
      console.debug("[WATERFALL] Tier 2 CDN worker fallback to Tier 3:", t2Err.message);
    }
  }

  // =========================================================================
  // TIER 3 & TIER 4: Origin Server (Server SSD Disk -> Cloud Storage)
  // =========================================================================
  onProgress({
    tier: 3,
    tierLabel: "Tier 3: Server SSD Disk (NVMe / RAM)",
    percent: 25,
    speed: "Zero-Copy SSD Stream (100ms)...",
    loadedMB: "0",
    totalMB: ((note?.compressedSize || note?.fileSize || 1048576) / (1024 * 1024)).toFixed(2),
    timeRemaining: "Estimating...",
    source: "disk",
    icon: "💽",
  });

  const buildStreamEndpointPath = (tok) =>
    `/api/notes/${cleanId}/stream.pdf?${
      mode === "download" ? "download=1" : "preview=1"
    }&direct=1${tok ? `&token=${encodeURIComponent(tok)}` : ""}&filename=${encodeURIComponent(cleanName)}`;

  const buildFetchHeaders = (tok) => ({
    ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
    "X-Direct-Origin": "1",
    "X-Requested-With": "XMLHttpRequest",
  });

  let streamEndpointPath = buildStreamEndpointPath(authToken);
  let fetchHeaders = buildFetchHeaders(authToken);

  let serverRes = null;
  try {
    serverRes = await fetch(streamEndpointPath, {
      headers: fetchHeaders,
      signal,
      credentials: "include",
    });
  } catch (netErr) {
    console.warn("[WATERFALL] Tier 3 fetch network notice:", netErr.message);
  }

  // 🛡️ Self-Healing Auth Retry on Tier 3 401:
  // If localStorage Bearer token was stale while HttpOnly cookie is valid, recover fresh JWT from /api/auth/me and retry same-origin!
  if (serverRes && serverRes.status === 401 && !sessionRefreshAttempted && !(signal && signal.aborted)) {
    sessionRefreshAttempted = true;
    const refreshed = await refreshSessionAuthToken(true);
    if (refreshed.ok) {
      authToken = refreshed.token || "";
      streamEndpointPath = buildStreamEndpointPath(authToken);
      fetchHeaders = buildFetchHeaders(authToken);
      try {
        serverRes = await fetch(streamEndpointPath, {
          headers: fetchHeaders,
          signal,
          credentials: "include",
        });
      } catch (_) {}
    }
  }

  // 🛡️ Multi-Node Cluster Failover if local origin is offline, 502/503/504, returned static HTML fallback,
  // OR returned a lagging-node 401 while we hold an active Bearer token
  const shouldTryClusterNodes =
    !isValidPdfStreamResponse(serverRes) &&
    (!serverRes ||
      serverRes.status >= 500 ||
      (serverRes.status === 401 && Boolean(authToken)) ||
      (serverRes.headers?.get("content-type") || "").includes("text/html"));
  if (shouldTryClusterNodes) {
    const clusterNodes = Array.isArray(BACKEND_CLUSTER_URLS) ? BACKEND_CLUSTER_URLS : [];
    for (const clusterOrigin of clusterNodes) {
      if (signal && signal.aborted) break;
      try {
        const candidateRes = await fetch(`${clusterOrigin}${streamEndpointPath}`, {
          headers: fetchHeaders,
          signal,
          credentials: authToken ? "omit" : "include",
        });
        if (isValidPdfStreamResponse(candidateRes)) {
          serverRes = candidateRes;
          break;
        }
        // Only short-circuit cluster loop on explicit 403/404; on 401 keep checking remaining updated nodes
        if (candidateRes && (candidateRes.status === 403 || candidateRes.status === 404)) {
          serverRes = candidateRes;
          break;
        }
      } catch (_) {}
    }
  }

  // 🛡️ Auto-Retry for 5xx / 408 / Cloudflare 52x / network failures (tries Pages proxy + direct healthy cluster nodes)
  const isRetryableFail =
    !serverRes ||
    serverRes.status >= 500 ||
    serverRes.status === 408 ||
    serverRes.status === 401 ||
    (serverRes.headers?.get("content-type") || "").includes("text/html");
  if (!isValidPdfStreamResponse(serverRes) && isRetryableFail) {
    onProgress({
      tier: 4,
      tierLabel: "Tier 4: Cloud Storage Vault (Warming Up)",
      percent: 30,
      speed: "Warming cloud vault stream (2.5s)...",
      loadedMB: "0",
      totalMB: ((note?.compressedSize || note?.fileSize || 1048576) / (1024 * 1024)).toFixed(2),
      timeRemaining: "Retrying...",
      source: "telegram",
      icon: "☁️",
    });
    await new Promise((r) => setTimeout(r, 2500));
    const retryTargets = [streamEndpointPath];
    const clusterNodes = Array.isArray(BACKEND_CLUSTER_URLS) ? BACKEND_CLUSTER_URLS : [];
    for (const clusterOrigin of clusterNodes) {
      retryTargets.push(`${clusterOrigin}${streamEndpointPath}`);
    }
    for (const target of retryTargets) {
      if (signal && signal.aborted) break;
      try {
        const isCross = target.startsWith("http");
        const cand = await fetch(target, {
          headers: fetchHeaders,
          signal,
          credentials: isCross && authToken ? "omit" : "include",
        });
        if (isValidPdfStreamResponse(cand)) {
          serverRes = cand;
          break;
        }
        if (cand && cand.status === 403) {
          serverRes = cand;
          break;
        }
        if (cand && cand.status === 404) {
          const cCt = cand.headers?.get("content-type") || "";
          let cj = null;
          try { cj = await cand.clone().json(); } catch (_) {}
          if (isConfirmedNotFoundPayload(cj, cCt)) {
            serverRes = cand;
            break;
          }
        }
      } catch (_) {}
    }
  }

  if (!serverRes || (!serverRes.ok && serverRes.status !== 206)) {
    let errMsg = `Document unavailable (${serverRes?.status || "network"})`;
    try {
      const errJson = await serverRes.json();
      if (errJson?.message) errMsg = errJson.message;
    } catch (_) {}
    if (serverRes?.status === 401) {
      wipeExpiredClientAuth();
    }
    const statusErr = new Error(errMsg);
    statusErr.status = serverRes?.status || 0;
    if (serverRes?.status === 401) statusErr.authExpired = true;
    throw statusErr;
  }

  const realSource = (serverRes.headers.get("x-real-source") || "").toUpperCase();
  const cfCache = (serverRes.headers.get("cf-cache-status") || "").toUpperCase();
  const edgeCache = (serverRes.headers.get("x-edge-cache") || "").toUpperCase();
  const dataSource = (serverRes.headers.get("x-data-source") || "").toLowerCase();

  // Check Server SSD / RAM Buffer BEFORE generic CF/Edge HIT headers!
  const isServerSsd =
    realSource === "DISK_CACHE" ||
    realSource === "RAM_BUFFER" ||
    dataSource === "disk" ||
    dataSource === "ram";

  const isEdgeCdn =
    !isServerSsd &&
    (realSource === "CLOUDFLARE_WORKER" ||
      dataSource === "cdn" ||
      cfCache === "HIT" ||
      edgeCache === "HIT");

  let tierNum = 4;
  let tierLabel = "Tier 4: Cloud Storage Vault";
  let tierIcon = "☁️";
  let tierSource = "telegram";

  if (isServerSsd) {
    tierNum = 3;
    tierLabel = "Tier 3: Server SSD Disk (Zero-Copy 100ms)";
    tierIcon = "💽";
    tierSource = "disk";
  } else if (isEdgeCdn) {
    tierNum = 2;
    tierLabel = "Tier 2: Edge CDN (Cloudflare 1ms)";
    tierIcon = "⚡";
    tierSource = "worker";
  }

  onProgress({
    tier: tierNum,
    tierLabel: `Streaming from ${tierLabel}...`,
    percent: 35,
    speed: isServerSsd
      ? "Zero-Copy SSD Stream (100ms)"
      : isEdgeCdn
      ? "Edge CDN Stream (1ms)"
      : "Stream Chunks + Auto-Save to SSD",
    loadedMB: "0",
    totalMB: ((note?.compressedSize || note?.fileSize || 1048576) / (1024 * 1024)).toFixed(2),
    timeRemaining: "Streaming...",
    source: tierSource,
    icon: tierIcon,
  });

  let buffer = null;
  try {
    buffer = await streamResponseBody(serverRes, {
      onProgress,
      tier: tierNum,
      tierLabel,
      icon: tierIcon,
      source: tierSource,
      expectedSize: note?.compressedSize || note?.fileSize || 0,
      signal,
    });
  } catch (_) {
    buffer = null;
  }

  // 🛡️ Mid-stream drop / corrupt buffer failover across remaining cluster nodes
  if (!isValidPdfArrayBuffer(buffer) && !(signal && signal.aborted)) {
    const clusterNodes = Array.isArray(BACKEND_CLUSTER_URLS) ? BACKEND_CLUSTER_URLS : [];
    for (const clusterOrigin of clusterNodes) {
      if (signal && signal.aborted) break;
      try {
        const fallbackRes = await fetch(`${clusterOrigin}${streamEndpointPath}`, {
          headers: fetchHeaders,
          signal,
          credentials: authToken ? "omit" : "include",
        });
        if (!isValidPdfStreamResponse(fallbackRes)) continue;
        const candBuf = await streamResponseBody(fallbackRes, {
          onProgress,
          tier: 4,
          tierLabel: "Tier 4: Cloud Storage Vault (Failover)",
          icon: "☁️",
          source: "telegram",
          expectedSize: note?.compressedSize || note?.fileSize || 0,
          signal,
        });
        if (isValidPdfArrayBuffer(candBuf)) {
          buffer = candBuf;
          break;
        }
      } catch (_) {}
    }
  }

  if (!isValidPdfArrayBuffer(buffer)) {
    throw new Error("Received invalid or corrupted document stream from server.");
  }

  // Background: Pre-cache in IndexedDB & memory unless document is read-only download-locked
  if (!skipOfflineSave) {
    saveToClientOfflineStorage(cleanId, note, buffer);
  }

  let blob = null;
  if (mode === "download") {
    const finalDlBuf = await brandDownloadBufferSafe(
      buffer,
      note || { id: cleanId, title: cleanName },
      cleanName,
      onProgress,
      { tier: tierNum, source: tierSource }
    );
    blob = await triggerBrowserDownload(finalDlBuf, cleanName, fileHandle);
  } else {
    blob = new Blob([buffer], { type: "application/pdf" });
  }

  return { buffer, blob, source: isServerSsd ? "disk" : isEdgeCdn ? "worker" : "telegram", tier: tierNum };
}

/**
 * Backwards-compatible helper for legacy components
 */
export async function fetchWithCdnFailover(noteId, fetchOptions = {}) {
  const mode = fetchOptions.isDownload ? "download" : "read";
  const res = await acquireNoteDocument(noteId, {
    mode,
    fileName: fetchOptions.fileName,
    signal: fetchOptions.signal,
    token: fetchOptions.token,
  });
  return new Response(res.buffer, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(res.buffer.byteLength),
      "X-Real-Source": res.source === "local" ? "RAM_BUFFER" : res.source === "disk" ? "DISK_CACHE" : "CLOUD_STORAGE",
    },
  });
}

/**
 * Returns stream URL for direct streaming
 */
export function getSmartStreamUrl(noteId, ticket = null, fileName = null, isPreview = false, isCdnCached = false) {
  const localOrigin = typeof window !== "undefined" && window.location.origin ? window.location.origin : "";
  const token = resolveClientAuthToken(null);
  let base = localOrigin;
  // Only route direct URL to cross-origin CF_WORKER when a Bearer token is available;
  // cookie-only sessions must stay same-origin so HttpOnly cookies are attached automatically!
  if (CF_WORKER && isCdnCached && token) {
    base = CF_WORKER;
  }
  let cleanName = (fileName || "").replace(/[/\\?%*:|"<>]/g, "_").trim();
  if (cleanName && !cleanName.toLowerCase().endsWith(".pdf")) cleanName += ".pdf";
  // Always use canonical stream.pdf path so Cloudflare Edge Cache key is 100% shared across Reader & Downloader
  const pathSegment = "stream.pdf";
  const params = [];
  if (isPreview) params.push("preview=1");
  if (ticket) params.push(`ticket=${encodeURIComponent(ticket)}`);
  if (token) params.push(`token=${encodeURIComponent(token)}`);
  if (cleanName) params.push(`filename=${encodeURIComponent(cleanName)}`);
  const query = params.length > 0 ? `?${params.join("&")}` : "";
  return `${base}/api/notes/${noteId}/${pathSegment}${query}`;
}
