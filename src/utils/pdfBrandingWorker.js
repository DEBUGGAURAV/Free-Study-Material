/**
 * Background Web Worker for Client-Side PDF Branding (0% UI lag, 0% Server CPU/RAM)
 * Uses Transferable ArrayBuffers so zero memory is duplicated across threads.
 */
import { applyPdfBrandingCore } from "./pdfBrandingCore";

self.onmessage = async (event) => {
  const { id, pdfBuffer, qrPngBuffer, siteQrPngBuffer, telegramQrPngBuffer, meta } = event.data || {};
  try {
    const pdfBytes = new Uint8Array(pdfBuffer);
    const qrPngBytes = qrPngBuffer ? new Uint8Array(qrPngBuffer) : null;
    const siteQrPngBytes = siteQrPngBuffer ? new Uint8Array(siteQrPngBuffer) : null;
    const telegramQrPngBytes = telegramQrPngBuffer ? new Uint8Array(telegramQrPngBuffer) : null;
    const result = await applyPdfBrandingCore({
      pdfBytes,
      qrPngBytes,
      siteQrPngBytes,
      telegramQrPngBytes,
      meta,
      onProgress: (info) => {
        try {
          self.postMessage({ id, type: "progress", ...info });
        } catch (_) {}
      },
    });
    const outBuffer = result.bytes.buffer.slice(
      result.bytes.byteOffset,
      result.bytes.byteOffset + result.bytes.byteLength
    );
    self.postMessage(
      {
        id,
        type: "result",
        success: true,
        branded: result.branded,
        originalPages: result.originalPages,
        cornerStamped: result.cornerStamped,
        pdfBuffer: outBuffer,
      },
      [outBuffer]
    );
  } catch (err) {
    self.postMessage({
      id,
      success: false,
      error: err?.message || "PDF branding worker error",
    });
  }
};
