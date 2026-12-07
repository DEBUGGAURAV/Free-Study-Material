/**
 * Deterministic Client Hardware / Browser Fingerprint Hash
 * - Zero cookies / localStorage dependency (survives Incognito & Clear Site Data)
 * - Memoized once per session for 0ms overhead on subsequent API calls
 */

let cachedFingerprintPromise = null;
let cachedFingerprintValue = "";

function fallbackFnv1aHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch + i) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
  }
  return ((h1 >>> 0).toString(16).padStart(8, "0")) + ((h2 >>> 0).toString(16).padStart(8, "0"));
}

function getWebGlSignature() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return "no-webgl";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) {
      const vendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || "";
      const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "";
      return `${vendor}|${renderer}`;
    }
    return String(gl.getParameter(gl.RENDERER) || "webgl");
  } catch {
    return "webgl-err";
  }
}

function getCanvasSignature() {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 36;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "no-2d";
    ctx.textBaseline = "top";
    ctx.font = "14px Arial, sans-serif";
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(4, 4, 48, 20);
    ctx.fillStyle = "#38bdf8";
    ctx.fillText("FSM-FP-1", 6, 8);
    ctx.beginPath();
    ctx.arc(135, 18, 10, 0, Math.PI * 2);
    ctx.strokeStyle = "#4f46e5";
    ctx.stroke();
    return canvas.toDataURL().slice(-72);
  } catch {
    return "2d-err";
  }
}

async function computeHardwareFingerprintHash() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return "";
  try {
    const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "" : "";
    const scr = window.screen
      ? `${window.screen.width || 0}x${window.screen.height || 0}x${window.screen.colorDepth || 0}@${window.devicePixelRatio || 1}`
      : "0x0";
    const hw = `${navigator.hardwareConcurrency || 0}|${navigator.deviceMemory || 0}|${navigator.maxTouchPoints || 0}`;
    const sys = `${navigator.platform || ""}|${navigator.language || ""}|${tz}`;
    const webgl = getWebGlSignature();
    const canvasSig = getCanvasSignature();
    const raw = `${scr}::${hw}::${sys}::${webgl}::${canvasSig}`;

    if (window.crypto?.subtle?.digest) {
      const bytes = new TextEncoder().encode(raw);
      const digest = await window.crypto.subtle.digest("SHA-256", bytes);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return `fp_${hex.slice(0, 24)}`;
    }
    return `fp_${fallbackFnv1aHex(raw)}`;
  } catch {
    return "";
  }
}

export async function getHardwareFingerprintHash() {
  if (cachedFingerprintValue) return cachedFingerprintValue;
  if (typeof window === "undefined") return "";
  if (!cachedFingerprintPromise) {
    cachedFingerprintPromise = computeHardwareFingerprintHash()
      .then((val) => {
        if (val) cachedFingerprintValue = val;
        return val || "";
      })
      .finally(() => {
        cachedFingerprintPromise = null;
      });
  }
  return cachedFingerprintPromise;
}
