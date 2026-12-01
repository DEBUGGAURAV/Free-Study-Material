/**
 * Core Client-Side PDF Branding Engine (Runs inside Web Worker or Main Thread — 0% Server CPU/RAM)
 *
 * Adds:
 *   1. Front Cover Page: Clean print-friendly academic card with Note Title, Subject/Branch, Direct QR & Website URL
 *   2. Micro-Branding on Original Pages: Subtle corner micro-QR (26pt) + unobtrusive bottom-left URL (45% opacity)
 *   3. Back Cover Page: Study CTA card with Website QR + share tagline
 *
 * Performance & Safety:
 *   - Single shared pdfDoc.embedPng(qrPngBytes) XObject (~15-25 KB total overhead even on 100+ pages!)
 *   - Heavy-PDF guard (>38 MB or >220 pages skips per-page loop, still applies Cover + Back Cover safely)
 *   - WinAnsi text sanitizer guarantees emojis/non-Latin characters never crash pdf-lib
 *   - Full try/catch fallback returns original bytes untouched if a PDF is corrupt/strictly encrypted
 */

/**
 * Strips non-WinAnsi characters (emojis, unsupported unicode) so StandardFonts never throw.
 */
export function toPdfSafeText(input, fallback = "") {
  const raw = String(input ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!raw) return fallback;
  // Keep printable ASCII (0x20-0x7E) and safe Latin-1 punctuation/accents (0xA0-0xFF)
  const cleaned = raw
    .replace(/[•·]/g, "-")
    .replace(/[–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

/**
 * Word-wraps text cleanly within maxWidth using the given pdf-lib font & size.
 */
function wrapTextLines(text, font, fontSize, maxWidth, maxLines = 3) {
  const safe = toPdfSafeText(text, "");
  if (!safe) return [];
  const words = safe.split(" ");
  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          const last = lines[lines.length - 1];
          lines[lines.length - 1] = last.length > 3 ? `${last.slice(0, -3)}...` : `${last}...`;
          return lines;
        }
      }
      // Hard-break an extra-long single token
      let part = word;
      while (part.length > 4 && font.widthOfTextAtSize(part, fontSize) > maxWidth) {
        part = part.slice(0, -1);
      }
      current = part;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Draws a clean centered text line horizontally on a page.
 */
function drawCenteredText(page, text, { y, font, size, color, opacity = 1 }) {
  const safe = toPdfSafeText(text, "");
  if (!safe) return;
  const pageWidth = page.getWidth();
  const textWidth = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, {
    x: Math.max(24, (pageWidth - textWidth) / 2),
    y,
    size,
    font,
    color,
    opacity,
  });
}

/**
 * Stamps Front Cover, Per-Page Corner Micro-Branding, and Back Cover onto a PDF Uint8Array.
 *
 * @param {Object} params
 * @param {Uint8Array} params.pdfBytes - Original valid PDF binary
 * @param {Uint8Array|null} params.qrPngBytes - Pre-rendered QR PNG bytes (shared across all pages!)
 * @param {Object} params.meta - { title, subject, branch, course, year, siteName, siteDomain, noteUrl, siteUrl }
 * @returns {Promise<{ bytes: Uint8Array, branded: boolean, originalPages: number, cornerStamped: boolean }>}
 */
export async function applyPdfBrandingCore({ pdfBytes, qrPngBytes = null, meta = {} }) {
  if (!pdfBytes || pdfBytes.byteLength < 200) {
    return { bytes: pdfBytes, branded: false, originalPages: 0, cornerStamped: false };
  }

  try {
    const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");

    const pdfDoc = await PDFDocument.load(pdfBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });

    const originalPages = pdfDoc.getPages();
    const originalPageCount = originalPages.length;
    if (originalPageCount === 0) {
      return { bytes: pdfBytes, branded: false, originalPages: 0, cornerStamped: false };
    }

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    // Embed the QR PNG ONCE as a single shared PDF XObject (adds only ~15-25 KB even across 100+ pages!)
    let qrImage = null;
    if (qrPngBytes && qrPngBytes.byteLength > 50) {
      try {
        qrImage = await pdfDoc.embedPng(qrPngBytes);
      } catch (_) {
        qrImage = null;
      }
    }

    // Resolve sanitized metadata
    const siteName = toPdfSafeText(meta.siteName, "Free Study Material");
    const siteDomain = toPdfSafeText(meta.siteDomain, "freestudymaterial.pages.dev");
    const noteTitle = toPdfSafeText(meta.title, "Academic Study Notes");
    const subject = toPdfSafeText(meta.subject, "");
    const branch = toPdfSafeText(meta.branch, "");
    const course = toPdfSafeText(meta.course, "");
    const year = toPdfSafeText(meta.year, "");
    const noteUrl = toPdfSafeText(meta.noteUrl || `https://${siteDomain}`, `https://${siteDomain}`);

    // Palette (Print & Photocopy-Friendly High-Contrast Academic Theme)
    const cPrimary = rgb(0.26, 0.38, 0.93);    // #4361ee Indigo
    const cCyan = rgb(0.05, 0.65, 0.91);       // #0ea5e9 Sky Cyan
    const cInk = rgb(0.06, 0.09, 0.16);        // #0f172a Deep Slate
    const cMuted = rgb(0.35, 0.42, 0.52);      // #596b85 Muted Slate
    const cLightBg = rgb(0.97, 0.98, 1.0);     // #f7faff Soft Paper Card
    const cBorder = rgb(0.82, 0.87, 0.94);     // #d1def0 Crisp Border
    const cWhite = rgb(1, 1, 1);

    // Heavy-PDF Guard: Protect mobile RAM on huge >38MB or >220-page PDFs by skipping per-page micro loop
    const isHeavyPdf = pdfBytes.byteLength > 38 * 1024 * 1024 || originalPageCount > 220;
    let cornerStamped = false;

    // =========================================================================
    // 1. MICRO-BRANDING ON EVERY ORIGINAL PAGE (Top-Right Upper QR + Subtle Bottom-Left URL)
    // =========================================================================
    if (!isHeavyPdf) {
      const shortTitle = noteTitle.length > 36 ? `${noteTitle.slice(0, 33)}...` : noteTitle;
      const footerText = `${siteDomain}  |  ${shortTitle}`;

      for (let i = 0; i < originalPageCount; i++) {
        const page = originalPages[i];
        const { width, height } = page.getSize();
        if (!width || !height || width < 140 || height < 140) continue;

        // Top-right (upper corner) micro-QR: 26x26pt (~9.2mm) with 100% pure white quiet-zone card + crisp border (razor-sharp on white, yellow scanned & pure black PDFs)
        if (qrImage) {
          const qrSize = Math.min(26, Math.max(20, Math.round(Math.min(width, height) * 0.043)));
          const margin = 8;
          const qrX = width - qrSize - margin;
          const qrY = height - qrSize - margin;

          page.drawRectangle({
            x: qrX - 2.5,
            y: qrY - 2.5,
            width: qrSize + 5,
            height: qrSize + 5,
            color: cWhite,
            borderColor: cBorder,
            borderWidth: 0.75,
            opacity: 1.0,
            borderOpacity: 1.0,
          });
          page.drawImage(qrImage, {
            x: qrX,
            y: qrY,
            width: qrSize,
            height: qrSize,
          });
        }

        // Bottom-left URL badge: 92% white pill + subtle border + darker slate text (78% opacity — crisp on white, yellow scanned & pure black PDFs)
        const footerSize = 7.5;
        const maxFooterWidth = Math.max(80, width - 58);
        let displayFooter = footerText;
        if (fontRegular.widthOfTextAtSize(displayFooter, footerSize) > maxFooterWidth) {
          displayFooter = siteDomain;
        }
        const fWidth = fontRegular.widthOfTextAtSize(displayFooter, footerSize);
        const cFooterSlate = rgb(0.15, 0.21, 0.30); // Darker slate (#26364d) for crisp legibility on all paper colors
        page.drawRectangle({
          x: 8,
          y: 6.5,
          width: fWidth + 10,
          height: 11.5,
          color: cWhite,
          borderColor: cBorder,
          borderWidth: 0.5,
          opacity: 0.92,
          borderOpacity: 0.85,
        });
        page.drawText(displayFooter, {
          x: 13,
          y: 9.6,
          size: footerSize,
          font: fontRegular,
          color: cFooterSlate,
          opacity: 0.78,
        });
      }
      cornerStamped = true;
    }

    // Standard A4 size for Cover & Back Cover (595.28 x 841.89 pt)
    const A4_W = 595.28;
    const A4_H = 841.89;

    // =========================================================================
    // 2. FRONT COVER PAGE (Inserted at Index 0)
    // =========================================================================
    const coverPage = pdfDoc.insertPage(0, [A4_W, A4_H]);

    // Clean white base + subtle outer border frame
    coverPage.drawRectangle({ x: 0, y: 0, width: A4_W, height: A4_H, color: cWhite });
    coverPage.drawRectangle({
      x: 24,
      y: 24,
      width: A4_W - 48,
      height: A4_H - 48,
      borderColor: cBorder,
      borderWidth: 1.2,
    });

    // Top dual-tone academic accent header bar
    coverPage.drawRectangle({ x: 24, y: A4_H - 36, width: A4_W - 48, height: 12, color: cPrimary });
    coverPage.drawRectangle({ x: 24, y: A4_H - 40, width: (A4_W - 48) * 0.42, height: 4, color: cCyan });

    // Brand Pill Badge
    const brandBadgeText = `${siteName.toUpperCase()}  -  VERIFIED ACADEMIC CLOUD`;
    const badgeW = Math.min(A4_W - 96, fontBold.widthOfTextAtSize(brandBadgeText, 9.5) + 32);
    coverPage.drawRectangle({
      x: (A4_W - badgeW) / 2,
      y: A4_H - 102,
      width: badgeW,
      height: 26,
      color: cLightBg,
      borderColor: cPrimary,
      borderWidth: 0.9,
    });
    drawCenteredText(coverPage, brandBadgeText, {
      y: A4_H - 93,
      font: fontBold,
      size: 9.5,
      color: cPrimary,
    });

    // Main Document Title (wrapped up to 3 lines)
    const titleLines = wrapTextLines(noteTitle, fontBold, 24, A4_W - 110, 3);
    let cursorY = A4_H - 160;
    for (const line of titleLines) {
      drawCenteredText(coverPage, line, {
        y: cursorY,
        font: fontBold,
        size: 24,
        color: cInk,
      });
      cursorY -= 32;
    }

    // Divider line
    coverPage.drawRectangle({
      x: A4_W / 2 - 48,
      y: cursorY + 8,
      width: 96,
      height: 3,
      color: cCyan,
    });
    cursorY -= 20;

    // Metadata Info Card (Subject / Course / Branch / Year / Pages)
    const metaPairs = [
      subject ? `Subject: ${subject}` : null,
      course || branch ? `Program: ${[course, branch].filter(Boolean).join(" - ")}` : null,
      year ? `Term: ${year}` : null,
      `Pages: ${originalPageCount} Study Pages`,
    ].filter(Boolean);

    const metaBoxH = Math.max(54, metaPairs.length * 20 + 22);
    const metaBoxW = A4_W - 112;
    const metaBoxY = cursorY - metaBoxH;
    coverPage.drawRectangle({
      x: 56,
      y: metaBoxY,
      width: metaBoxW,
      height: metaBoxH,
      color: cLightBg,
      borderColor: cBorder,
      borderWidth: 1,
    });
    let metaLineY = metaBoxY + metaBoxH - 22;
    for (const item of metaPairs) {
      drawCenteredText(coverPage, item, {
        y: metaLineY,
        font: fontRegular,
        size: 11,
        color: cInk,
      });
      metaLineY -= 19;
    }

    // Center QR Showcase Card
    const qrCardW = 280;
    const qrCardH = 266;
    const qrCardX = (A4_W - qrCardW) / 2;
    const qrCardY = Math.max(132, metaBoxY - qrCardH - 28);

    coverPage.drawRectangle({
      x: qrCardX,
      y: qrCardY,
      width: qrCardW,
      height: qrCardH,
      color: cWhite,
      borderColor: cPrimary,
      borderWidth: 1.4,
    });

    if (qrImage) {
      const bigQrSize = 156;
      coverPage.drawImage(qrImage, {
        x: (A4_W - bigQrSize) / 2,
        y: qrCardY + 88,
        width: bigQrSize,
        height: bigQrSize,
      });
    }

    drawCenteredText(coverPage, "SCAN TO OPEN LIVE NOTE & AI TOOLS", {
      y: qrCardY + 66,
      font: fontBold,
      size: 9.5,
      color: cPrimary,
    });
    drawCenteredText(coverPage, siteDomain, {
      y: qrCardY + 44,
      font: fontBold,
      size: 14,
      color: cInk,
    });
    const displayDirectUrl = noteUrl.length > 52 ? `${noteUrl.slice(0, 49)}...` : noteUrl;
    drawCenteredText(coverPage, displayDirectUrl, {
      y: qrCardY + 24,
      font: fontRegular,
      size: 8.5,
      color: cMuted,
    });

    // Tagline & Footer Strip
    drawCenteredText(coverPage, "Scan for latest updated notes, PYQs, flashcards & Free AI Doubt Solver", {
      y: 86,
      font: fontRegular,
      size: 10.5,
      color: cMuted,
    });
    coverPage.drawRectangle({ x: 48, y: 66, width: A4_W - 96, height: 0.8, color: cBorder });
    drawCenteredText(coverPage, `100% Free Academic Cloud  |  Zero Ads  |  ${siteDomain}`, {
      y: 44,
      font: fontBold,
      size: 9,
      color: cMuted,
    });

    // =========================================================================
    // 3. BACK COVER CTA PAGE (Appended at End)
    // =========================================================================
    const backPage = pdfDoc.addPage([A4_W, A4_H]);

    backPage.drawRectangle({ x: 0, y: 0, width: A4_W, height: A4_H, color: cWhite });
    backPage.drawRectangle({
      x: 24,
      y: 24,
      width: A4_W - 48,
      height: A4_H - 48,
      borderColor: cBorder,
      borderWidth: 1.2,
    });
    backPage.drawRectangle({ x: 24, y: A4_H - 34, width: A4_W - 48, height: 10, color: cPrimary });

    drawCenteredText(backPage, siteName.toUpperCase(), {
      y: A4_H - 96,
      font: fontBold,
      size: 12,
      color: cPrimary,
    });
    drawCenteredText(backPage, "Need More Semester Notes & Solved PYQs?", {
      y: A4_H - 134,
      font: fontBold,
      size: 22,
      color: cInk,
    });
    drawCenteredText(backPage, "Everything you need for college exams - 100% Free Forever", {
      y: A4_H - 162,
      font: fontRegular,
      size: 11.5,
      color: cMuted,
    });

    // Feature Highlights Box
    const featBoxY = A4_H - 306;
    backPage.drawRectangle({
      x: 64,
      y: featBoxY,
      width: A4_W - 128,
      height: 118,
      color: cLightBg,
      borderColor: cBorder,
      borderWidth: 1,
    });
    const features = [
      "- Verified B.Tech, BCA, MCA & Diploma Handwritten Notes & Unit PDFs",
      "- Instant AI Doubt Solver, Circle-to-Search & Interactive Revision Cards",
      "- Previous Year Question Papers (PYQs), Lab Manuals & Study Community Chat",
    ];
    let featY = featBoxY + 86;
    for (const f of features) {
      backPage.drawText(f, {
        x: 84,
        y: featY,
        size: 10.5,
        font: fontRegular,
        color: cInk,
      });
      featY -= 28;
    }

    // Back Cover QR Card
    const backQrW = 290;
    const backQrH = 266;
    const backQrX = (A4_W - backQrW) / 2;
    const backQrY = featBoxY - backQrH - 36;

    backPage.drawRectangle({
      x: backQrX,
      y: backQrY,
      width: backQrW,
      height: backQrH,
      color: cWhite,
      borderColor: cPrimary,
      borderWidth: 1.4,
    });

    if (qrImage) {
      const backQrSize = 162;
      backPage.drawImage(qrImage, {
        x: (A4_W - backQrSize) / 2,
        y: backQrY + 82,
        width: backQrSize,
        height: backQrSize,
      });
    }

    drawCenteredText(backPage, "SCAN QR WITH PHONE CAMERA", {
      y: backQrY + 58,
      font: fontBold,
      size: 10,
      color: cPrimary,
    });
    drawCenteredText(backPage, siteDomain, {
      y: backQrY + 34,
      font: fontBold,
      size: 15,
      color: cInk,
    });
    drawCenteredText(backPage, `https://${siteDomain}`, {
      y: backQrY + 14,
      font: fontRegular,
      size: 9,
      color: cMuted,
    });

    // Bottom Share Note
    drawCenteredText(backPage, "Share this PDF freely with classmates & study groups!", {
      y: 92,
      font: fontBold,
      size: 11,
      color: cInk,
    });
    backPage.drawRectangle({ x: 48, y: 68, width: A4_W - 96, height: 0.8, color: cBorder });
    drawCenteredText(backPage, `${siteName}  |  https://${siteDomain}`, {
      y: 44,
      font: fontRegular,
      size: 9.5,
      color: cMuted,
    });

    const stampedBytes = await pdfDoc.save({ useObjectStreams: true });
    return {
      bytes: stampedBytes,
      branded: true,
      originalPages: originalPageCount,
      cornerStamped,
    };
  } catch (err) {
    console.warn("[PDF-BRANDING] Safe fallback to original PDF:", err?.message || err);
    return { bytes: pdfBytes, branded: false, originalPages: 0, cornerStamped: false };
  }
}
