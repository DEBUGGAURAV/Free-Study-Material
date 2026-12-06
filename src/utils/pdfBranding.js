/**
 * Client-Side PDF Branding & Print Orchestrator (0% Server CPU/RAM, Lazy-Loaded)
 *
 * - Generates 1 crisp QR PNG via lazy `qrcode` import
 * - Runs `pdf-lib` stamping inside a dedicated background Web Worker (with automatic main-thread fallback)
 * - Guarantees safe fallback to original PDF if anything fails (downloads/prints NEVER break!)
 */
import { SITE_NAME, DEFAULT_TELEGRAM_GROUP_URL, normalizeTelegramUrl } from "../config/clientConfig";
import { applyPdfBrandingCore, appendSourceParam } from "./pdfBrandingCore";
import {
  readCachedTechFlags,
  broadcastTechFlagsUpdate,
  normalizePdfCornerStyle,
  normalizePdfCornerDestination,
} from "./techFlagsStore";

const DEFAULT_PUBLIC_ORIGIN = "https://freestudymaterial.pages.dev";

/**
 * Computes dynamic client-side PDF branding timeout based on file size & page count
 * so large 100–250 page PDFs finish smoothly on budget phones without premature abort.
 */
export function computeAdaptiveBrandingTimeoutMs(byteLength = 0, note = null) {
  const sizeMB = Math.max(0, (Number(byteLength) || 0) / (1024 * 1024));
  const declaredPages = Math.max(0, Number(note?.pageCount || note?.pages || 0));
  const estPages = declaredPages > 0 ? declaredPages : Math.round(sizeMB * 6);
  return Math.min(60000, Math.max(15000, Math.round(12000 + sizeMB * 750 + estPages * 90)));
}

/**
 * Resolves live Admin PDF Branding settings (ON/OFF + custom site name/URL below QR).
 * Uses local cached flags immediately and refreshes quickly if cache is >20s old so admin toggles apply right away.
 */
async function resolveLiveBrandingFlags() {
  const cached = readCachedTechFlags();
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return cached;
  }
  try {
    const raw = window.localStorage.getItem("fsm_offline_flags");
    const parsed = raw ? JSON.parse(raw) : null;
    const ageMs = parsed?.updatedAt ? Date.now() - Number(parsed.updatedAt) : Infinity;
    if (ageMs < 20000 && parsed?.flags && parsed.flags.enablePdfBranding !== undefined) {
      return cached;
    }
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 1600);
    const res = await fetch("/api/admin/tech-flags", {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.flags) {
        broadcastTechFlagsUpdate(data.flags);
        return readCachedTechFlags();
      }
    }
  } catch (_) {}
  return cached;
}

function resolvePublicSiteInfo(note = null, customSiteInput = "") {
  let defaultOrigin = DEFAULT_PUBLIC_ORIGIN;
  if (typeof window !== "undefined" && window.location?.origin) {
    const h = (window.location.hostname || "").toLowerCase();
    if (h && h !== "localhost" && h !== "127.0.0.1" && !h.startsWith("192.168.")) {
      defaultOrigin = window.location.origin.replace(/\/+$/, "");
    }
  }
  const noteId = note?.id ? String(note.id).trim() : "";

  const cleanedCustom = String(customSiteInput || "")
    .replace(/[\r\n\t<>'"`\\]/g, "")
    .trim()
    .replace(/\/+$/, "");

  if (cleanedCustom && !/^(?:javascript|data|vbscript):/i.test(cleanedCustom)) {
    const hasProto = /^https?:\/\//i.test(cleanedCustom);
    const displayLabel = cleanedCustom.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    const looksLikeDomain = !/\s/.test(displayLabel) && displayLabel.includes(".");

    let qrBaseOrigin = defaultOrigin;
    if (looksLikeDomain) {
      try {
        const parsed = new URL(hasProto ? cleanedCustom : `https://${displayLabel}`);
        qrBaseOrigin = parsed.origin.replace(/\/+$/, "");
      } catch (_) {
        qrBaseOrigin = defaultOrigin;
      }
    }
    const noteUrl = noteId ? `${qrBaseOrigin}/note/${encodeURIComponent(noteId)}` : qrBaseOrigin;
    return { origin: qrBaseOrigin, siteDomain: displayLabel, noteUrl };
  }

  const siteDomain = defaultOrigin.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const noteUrl = noteId ? `${defaultOrigin}/note/${encodeURIComponent(noteId)}` : defaultOrigin;
  return { origin: defaultOrigin, siteDomain, noteUrl };
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = String(dataUrl || "").split(",")[1] || "";
  if (!base64) return null;
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

// Cache generated QR PNG bytes by URL (instant repeat reuse, tiny ~2KB per entry)
const qrPngCache = new Map();

async function generateQrPngBytes(targetUrl) {
  if (!targetUrl) return null;
  if (qrPngCache.has(targetUrl)) {
    return qrPngCache.get(targetUrl).slice(0);
  }
  try {
    const QRCodeModule = await import("qrcode");
    const QRCode = QRCodeModule.default || QRCodeModule;
    const dataUrl = await QRCode.toDataURL(targetUrl, {
      errorCorrectionLevel: "M",
      type: "image/png",
      width: 240,
      margin: 1,
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    });
    const bytes = dataUrlToUint8Array(dataUrl);
    if (bytes && bytes.byteLength > 50) {
      if (qrPngCache.size > 40) {
        const firstKey = qrPngCache.keys().next().value;
        if (firstKey) qrPngCache.delete(firstKey);
      }
      qrPngCache.set(targetUrl, bytes);
      return bytes.slice(0);
    }
  } catch (err) {
    console.warn("[PDF-BRANDING] QR generation notice:", err?.message || err);
  }
  return null;
}

function runBrandingInWorker(
  pdfBuffer,
  qrPngBytes,
  siteQrPngBytes,
  telegramQrPngBytes,
  meta,
  { timeoutMs = 15000, onProgress = null } = {}
) {
  return new Promise((resolve, reject) => {
    if (typeof Worker === "undefined") {
      return reject(new Error("Web Worker unavailable"));
    }
    let worker = null;
    let settled = false;
    const idleTimeoutMs = Math.min(24000, Math.max(14000, Math.round(timeoutMs * 0.7)));
    let idleTimerId = null;
    let hardTimerId = null;

    const cleanupTimers = () => {
      if (idleTimerId) clearTimeout(idleTimerId);
      if (hardTimerId) clearTimeout(hardTimerId);
      idleTimerId = null;
      hardTimerId = null;
    };

    const failWithTimeout = (label) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      try { worker?.terminate(); } catch (_) {}
      reject(new Error(label));
    };

    const armIdleWatchdog = () => {
      if (idleTimerId) clearTimeout(idleTimerId);
      idleTimerId = setTimeout(() => failWithTimeout("PDF branding worker idle timeout"), idleTimeoutMs);
    };

    armIdleWatchdog();
    hardTimerId = setTimeout(() => failWithTimeout("PDF branding worker max timeout"), timeoutMs + 12000);

    try {
      worker = new Worker(new URL("./pdfBrandingWorker.js", import.meta.url), { type: "module" });
    } catch (ctorErr) {
      cleanupTimers();
      return reject(ctorErr);
    }

    worker.onmessage = (event) => {
      if (settled) return;
      const data = event.data || {};
      if (data.type === "progress") {
        armIdleWatchdog();
        if (typeof onProgress === "function") {
          try { onProgress(data); } catch (_) {}
        }
        return;
      }
      settled = true;
      cleanupTimers();
      try { worker.terminate(); } catch (_) {}
      if (data.success && data.pdfBuffer) {
        resolve({
          buffer: data.pdfBuffer,
          branded: Boolean(data.branded),
          originalPages: data.originalPages || 0,
          cornerStamped: Boolean(data.cornerStamped),
        });
      } else {
        reject(new Error(data.error || "Worker branding failed"));
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      try { worker.terminate(); } catch (_) {}
      reject(err instanceof Error ? err : new Error(err?.message || "Worker error"));
    };

    // Clone buffers before transferring so caller's original buffer stays completely intact for fallback!
    const pdfCopy = pdfBuffer.slice(0);
    const qrCopy = qrPngBytes ? qrPngBytes.buffer.slice(qrPngBytes.byteOffset, qrPngBytes.byteOffset + qrPngBytes.byteLength) : null;
    const siteQrCopy = siteQrPngBytes
      ? siteQrPngBytes.buffer.slice(
          siteQrPngBytes.byteOffset,
          siteQrPngBytes.byteOffset + siteQrPngBytes.byteLength
        )
      : null;
    const tgQrCopy = telegramQrPngBytes
      ? telegramQrPngBytes.buffer.slice(
          telegramQrPngBytes.byteOffset,
          telegramQrPngBytes.byteOffset + telegramQrPngBytes.byteLength
        )
      : null;
    const transferList = [pdfCopy];
    if (qrCopy) transferList.push(qrCopy);
    if (siteQrCopy) transferList.push(siteQrCopy);
    if (tgQrCopy) transferList.push(tgQrCopy);
    worker.postMessage(
      {
        id: Date.now(),
        pdfBuffer: pdfCopy,
        qrPngBuffer: qrCopy,
        siteQrPngBuffer: siteQrCopy,
        telegramQrPngBuffer: tgQrCopy,
        meta,
      },
      transferList
    );
  });
}

/**
 * Stamps Front Cover Page, Corner Micro-QR + URL on pages, and Back Cover CTA onto a PDF ArrayBuffer.
 * Always falls back cleanly to original ArrayBuffer if stamping cannot run.
 */
export async function brandNotePdfBuffer(arrayBuffer, note = null, options = {}) {
  if (!arrayBuffer || !(arrayBuffer.byteLength > 200)) {
    return { buffer: arrayBuffer, branded: false };
  }

  // Skip branding on extremely massive >60MB PDFs to guarantee zero mobile OOM
  if (arrayBuffer.byteLength > 60 * 1024 * 1024) {
    return { buffer: arrayBuffer, branded: false };
  }

  try {
    // Respect Admin Panel Next-Gen Master Switch (ON/OFF) & custom site link below QR
    const brandingFlags = await resolveLiveBrandingFlags();
    if (brandingFlags.enablePdfBranding === false && options.forceBrand !== true) {
      return { buffer: arrayBuffer, branded: false, disabledByAdmin: true };
    }

    const { origin, siteDomain, noteUrl } = resolvePublicSiteInfo(note, brandingFlags.pdfBrandingSiteUrl);
    const telegramUrl = normalizeTelegramUrl(brandingFlags.telegramGroupUrl, DEFAULT_TELEGRAM_GROUP_URL);
    const cornerStyle = normalizePdfCornerStyle(brandingFlags.pdfCornerStyle);
    const cornerDestination = normalizePdfCornerDestination(brandingFlags.pdfCornerDestination);
    const cleanTitle = (note?.title || options.fileName || "Academic Study Notes")
      .replace(/\.pdf$/i, "")
      .replace(/_/g, " ")
      .trim();

    const meta = {
      title: cleanTitle,
      subject: note?.subject || "",
      branch: note?.branch || "",
      course: note?.course || "",
      year: note?.year || note?.semester || "",
      siteName: SITE_NAME || "Free Study Material",
      siteDomain,
      siteUrl: origin,
      noteUrl,
      telegramUrl,
      cornerStyle,
      cornerDestination,
    };

    const adaptiveTimeoutMs = computeAdaptiveBrandingTimeoutMs(arrayBuffer.byteLength, note);
    const qrNoteTarget = appendSourceParam(noteUrl, "pdf_qr");
    const qrSiteTarget = appendSourceParam(origin, "pdf_qr");

    const [qrPngBytes, siteQrPngBytes, telegramQrPngBytes] = await Promise.all([
      generateQrPngBytes(qrNoteTarget),
      generateQrPngBytes(qrSiteTarget),
      generateQrPngBytes(telegramUrl),
    ]);

    // Attempt 1: Off-main-thread Web Worker with adaptive timeout & live progress heartbeats
    try {
      const workerRes = await runBrandingInWorker(
        arrayBuffer,
        qrPngBytes,
        siteQrPngBytes,
        telegramQrPngBytes,
        meta,
        { timeoutMs: adaptiveTimeoutMs, onProgress: options.onProgress }
      );
      if (workerRes?.buffer && workerRes.buffer.byteLength > 200) {
        return workerRes;
      }
    } catch (workerErr) {
      console.debug("[PDF-BRANDING] Switching to inline branding engine:", workerErr?.message);
    }

    // Attempt 2: Direct inline fallback (same core, lazy-loaded pdf-lib)
    const inlineRes = await applyPdfBrandingCore({
      pdfBytes: new Uint8Array(arrayBuffer.slice(0)),
      qrPngBytes,
      siteQrPngBytes,
      telegramQrPngBytes,
      meta,
      onProgress: options.onProgress,
    });
    if (inlineRes?.bytes && inlineRes.bytes.byteLength > 200) {
      const outBuf = inlineRes.bytes.buffer.slice(
        inlineRes.bytes.byteOffset,
        inlineRes.bytes.byteOffset + inlineRes.bytes.byteLength
      );
      return {
        buffer: outBuf,
        branded: inlineRes.branded,
        originalPages: inlineRes.originalPages,
        cornerStamped: inlineRes.cornerStamped,
      };
    }
  } catch (err) {
    console.warn("[PDF-BRANDING] Fallback to original PDF:", err?.message || err);
  }

  return { buffer: arrayBuffer, branded: false };
}

/**
 * Stamps the PDF with Cover + Corner QR + Back Cover and opens the native browser Print dialog cleanly.
 */
export async function printBrandedNotePdf(arrayBuffer, note = null, fileName = "Study_Notes.pdf") {
  if (typeof window === "undefined" || !arrayBuffer) return false;

  const { buffer: stampedBuffer } = await brandNotePdfBuffer(arrayBuffer, note, { fileName });
  const blob = new Blob([stampedBuffer || arrayBuffer], { type: "application/pdf" });
  const blobUrl = URL.createObjectURL(blob);

  // Mobile browsers often block hidden iframe PDF printing -> open clean PDF tab so mobile OS print works smoothly
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (isMobile) {
    const win = window.open(blobUrl, "_blank", "noopener,noreferrer");
    if (!win) {
      // Popup blocked -> fallback to download trigger
      const a = document.createElement("a");
      a.href = blobUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    setTimeout(() => {
      try { URL.revokeObjectURL(blobUrl); } catch (_) {}
    }, 120000);
    return true;
  }

  return new Promise((resolve) => {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.src = blobUrl;

    const cleanup = () => {
      setTimeout(() => {
        try {
          if (iframe.parentNode) document.body.removeChild(iframe);
          URL.revokeObjectURL(blobUrl);
        } catch (_) {}
      }, 60000);
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        cleanup();
        resolve(true);
      } catch (_) {
        window.open(blobUrl, "_blank", "noopener,noreferrer");
        cleanup();
        resolve(true);
      }
    };

    iframe.onerror = () => {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
      cleanup();
      resolve(true);
    };

    document.body.appendChild(iframe);
  });
}
