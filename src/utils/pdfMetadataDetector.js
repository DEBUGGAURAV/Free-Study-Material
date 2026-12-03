/**
 * Client-Side PDF Page-1 Text Extractor & Smart Metadata Detector
 * Zero server uploads required for instant auto-fill on single or bulk PDF drop.
 */
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import metadataRules from "./academicMetadataRules.cjs";

const { parseAcademicMetadata } = metadataRules;

if (typeof window !== "undefined" && pdfjsLib?.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    pdfWorker ||
    `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version || "6.4.299"}/legacy/build/pdf.worker.min.mjs`;
}

const MAX_CLIENT_PARSE_BYTES = 45 * 1024 * 1024; // Protect browser memory on massive >45MB PDFs

/**
 * Extracts text from Page 1 (and Page 2 if Page 1 is a sparse cover) without blocking the UI.
 */
export async function extractPdfFirstPageText(file, { maxChars = 2000, maxPages = 2 } = {}) {
  if (!file) return "";
  const isPdf = /\.pdf$/i.test(file.name || "") || file.type === "application/pdf";
  if (!isPdf || (file.size && file.size > MAX_CLIENT_PARSE_BYTES)) {
    return "";
  }

  let pdf = null;
  try {
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      stopAtErrors: true,
      disableAutoFetch: true,
      disableStream: true,
    });
    pdf = await loadingTask.promise;
    const totalToRead = Math.min(pdf.numPages || 1, Math.max(1, maxPages));
    let collected = "";

    for (let p = 1; p <= totalToRead; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const pageText = (textContent?.items || [])
        .map((item) => (typeof item?.str === "string" ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (pageText) {
        collected += (collected ? "\n" : "") + pageText;
      }
      // If Page 1 already gave plenty of real academic text, skip Page 2 for speed
      if (p === 1 && collected.length >= 160) break;
      if (collected.length >= maxChars) break;
    }

    return collected.slice(0, maxChars).trim();
  } catch (err) {
    console.warn("[PDF-META] Page-1 extraction skipped:", err?.message || err);
    return "";
  } finally {
    if (pdf && typeof pdf.destroy === "function") {
      try {
        await pdf.destroy();
      } catch (_) {}
    }
  }
}

/**
 * Combines fast Page-1 text extraction + deterministic academic parser + optional AI refinement.
 */
export async function detectPdfMetadataSmart(
  file,
  { existingBranches = [], detectWithServerAi = null } = {}
) {
  const filename = file?.name || "";
  const firstPageText = await extractPdfFirstPageText(file);
  const local = parseAcademicMetadata({
    filename,
    firstPageText,
    existingBranches,
  });

  // Only hit AI endpoint if callback is passed and text/ambiguity benefits from LLM precision
  if (
    typeof detectWithServerAi === "function" &&
    (firstPageText.length >= 35 || local.confidence === "low")
  ) {
    try {
      const aiRes = await Promise.race([
        detectWithServerAi({ filename, firstPageText, existingBranches }),
        new Promise((resolve) => setTimeout(() => resolve(null), 7000)),
      ]);
      if (aiRes && aiRes.success && aiRes.metadata) {
        const m = aiRes.metadata;
        return {
          title: (m.title || local.title).slice(0, 120),
          subject: (m.subject || local.subject).slice(0, 80),
          branch: m.branch || local.branch,
          course: m.course || local.course,
          year: m.year || local.year,
          description: (m.description || local.description).slice(0, 220),
          unitTag: local.unitTag,
          subjectCode: local.subjectCode,
          confidence: m.confidence || local.confidence,
          source: aiRes.source || "ai-enhanced",
          hasFirstPageText: firstPageText.length > 0,
        };
      }
    } catch (_) {}
  }

  return {
    ...local,
    hasFirstPageText: firstPageText.length > 0,
  };
}

export { parseAcademicMetadata };
