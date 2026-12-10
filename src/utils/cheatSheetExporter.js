/**
 * 1-Click A4 Printable "Last-Minute Cheat Sheet" Exporter
 * Generates a high-density, 2-column A4 layout with matching Front Cover (First Page)
 * and Back Cover CTA (Last Page) just like Downloaded Notes (`pdfBrandingCore.js`):
 *  - Page 1: Midnight-Navy FSM Cover + Title/Details Pass + Dual QR Dock (Portal & Telegram)
 *  - Middle Pages: 2-column A4 Saved Flashcards + AI Summaries + Custom Notes
 *  - Last Page: Bento Feature Showcase + Dual QR Pass + Share & Telegram Ribbon
 */
import { SITE_NAME, DEFAULT_TELEGRAM_GROUP_URL, normalizeTelegramUrl } from "../config/clientConfig";
import { readCachedTechFlags } from "./techFlagsStore";

const DEFAULT_PUBLIC_ORIGIN = "https://freestudymaterial.pages.dev";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function stripMarkdownLight(str) {
  return String(str || "")
    .replace(/```mermaid[\s\S]*?```/gi, "[Diagram attached in App]")
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, "").trim())
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .trim();
}

function resolvePortalAndTelegram() {
  const flags = readCachedTechFlags();
  let origin = DEFAULT_PUBLIC_ORIGIN;
  if (typeof window !== "undefined" && window.location?.origin) {
    const h = (window.location.hostname || "").toLowerCase();
    if (h && h !== "localhost" && h !== "127.0.0.1" && !h.startsWith("192.168.")) {
      origin = window.location.origin.replace(/\/+$/, "");
    }
  }
  const customSite = String(flags?.pdfBrandingSiteUrl || "").trim().replace(/\/+$/, "");
  const portalUrl = customSite && /^https?:\/\//i.test(customSite) ? customSite : origin;
  const siteDomain = (customSite || origin).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const telegramUrl = normalizeTelegramUrl(flags?.telegramGroupUrl, DEFAULT_TELEGRAM_GROUP_URL);
  return {
    siteName: SITE_NAME || "Free Study Material",
    portalUrl,
    siteDomain,
    telegramUrl,
  };
}

/**
 * Builds the 2-column A4 HTML document string with First & Last Branding Cover Pages.
 */
export function buildCheatSheetHtml({
  title = "Last-Minute Exam Cheat Sheet",
  subject = "All Subjects",
  flashcards = [],
  summaries = [],
  customNotes = "",
  portalQrDataUrl = "",
  telegramQrDataUrl = "",
  branding = null,
} = {}) {
  const brand = branding || resolvePortalAndTelegram();
  const safeTitle = escapeHtml(title);
  const safeSubject = escapeHtml(subject);
  const safeSiteName = escapeHtml(brand.siteName);
  const safeDomain = escapeHtml(brand.siteDomain);
  const safePortalUrl = escapeHtml(/^https?:\/\//i.test(String(brand.portalUrl || "")) ? brand.portalUrl : "#");
  const safeTelegramUrl = escapeHtml(/^https?:\/\//i.test(String(brand.telegramUrl || "")) ? brand.telegramUrl : "#");
  const isSafeQrDataUri = (val) => /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(String(val || ""));
  const generatedAt = new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const flashcardBlocks = (Array.isArray(flashcards) ? flashcards : [])
    .filter((c) => c && (c.question || c.front))
    .map((c, idx) => {
      const q = escapeHtml(c.question || c.front || "");
      const a = escapeHtml(c.correctAnswer || c.back || c.explanation || "");
      const trick = c.desiTrick ? `<div class="trick">💡 <b>Trick:</b> ${escapeHtml(c.desiTrick)}</div>` : "";
      const sub = escapeHtml(c.subject || "Note");
      return `
        <article class="card">
          <div class="card-meta">#${idx + 1} • ${sub}</div>
          <div class="card-q">${q}</div>
          <div class="card-a"><b>Ans:</b> ${a}</div>
          ${trick}
        </article>
      `;
    })
    .join("");

  const summaryBlocks = (Array.isArray(summaries) ? summaries : [])
    .filter((s) => s && (s.answer || s.content || s.text))
    .map((s) => {
      const heading = escapeHtml(s.query || s.title || s.subject || "AI Study Summary");
      const body = escapeHtml(stripMarkdownLight(s.answer || s.content || s.text || "")).slice(0, 1800);
      return `
        <article class="card summary-card">
          <div class="card-meta">✨ ${heading}</div>
          <div class="summary-body">${body.replace(/\n/g, "<br/>")}</div>
        </article>
      `;
    })
    .join("");

  const customBlock =
    customNotes && String(customNotes).trim()
      ? `
      <article class="card custom-card">
        <div class="card-meta">📝 Custom Last-Minute Notes</div>
        <div class="summary-body">${escapeHtml(customNotes.trim()).replace(/\n/g, "<br/>")}</div>
      </article>
    `
      : "";

  const totalItems =
    (Array.isArray(flashcards) ? flashcards.length : 0) +
    (Array.isArray(summaries) ? summaries.length : 0) +
    (customBlock ? 1 : 0);

  const portalQrImg = isSafeQrDataUri(portalQrDataUrl)
    ? `<img src="${escapeHtml(portalQrDataUrl)}" alt="Portal QR" class="qr-img" />`
    : `<div class="qr-placeholder">PORTAL</div>`;
  const tgQrImg = isSafeQrDataUri(telegramQrDataUrl)
    ? `<img src="${escapeHtml(telegramQrDataUrl)}" alt="Telegram QR" class="qr-img" />`
    : `<div class="qr-placeholder">TG</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 9.2pt;
      line-height: 1.38;
    }
    .cover-page {
      min-height: 272mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-after: always;
      break-after: page;
    }
    .hero-banner {
      background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 60%, #1e293b 100%);
      color: #ffffff;
      border-radius: 14px;
      padding: 26px 24px;
      border: 1.5px solid #38bdf8;
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 18px;
    }
    .brand-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-weight: 900;
      font-size: 11pt;
      letter-spacing: 0.04em;
      color: #38bdf8;
    }
    .hex-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: linear-gradient(135deg, #38bdf8, #6366f1);
      color: #0f172a;
      font-weight: 900;
      font-size: 9.5pt;
    }
    .verified-pill {
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.16);
      border: 1px solid rgba(56, 189, 248, 0.45);
      color: #bae6fd;
      font-size: 8pt;
      font-weight: 700;
    }
    .cover-title {
      font-size: 22pt;
      font-weight: 900;
      margin: 0 0 8px;
      line-height: 1.2;
      color: #ffffff;
    }
    .cover-sub {
      font-size: 10.5pt;
      color: #cbd5e1;
      font-weight: 600;
    }
    .ticket-box {
      border: 1.5px dashed #94a3b8;
      border-radius: 12px;
      padding: 16px 20px;
      background: #f8fafc;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
    }
    .ticket-label {
      font-size: 7.5pt;
      font-weight: 800;
      color: #64748b;
      text-transform: uppercase;
    }
    .ticket-val {
      font-size: 10.5pt;
      font-weight: 800;
      color: #0f172a;
      margin-top: 2px;
    }
    .qr-dock {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    .qr-card {
      border-radius: 12px;
      padding: 14px;
      background: #0f172a;
      color: #ffffff;
      border: 1.5px solid #334155;
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
    }
    .qr-img {
      width: 78px;
      height: 78px;
      background: #ffffff;
      padding: 4px;
      border-radius: 8px;
      flex-shrink: 0;
    }
    .qr-placeholder {
      width: 78px;
      height: 78px;
      border-radius: 8px;
      background: #1e293b;
      color: #38bdf8;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 8pt;
      flex-shrink: 0;
    }
    .qr-tag {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 7pt;
      font-weight: 800;
      background: #38bdf8;
      color: #0f172a;
      margin-bottom: 4px;
    }
    .qr-tag-tg {
      background: #22d3ee;
    }
    .qr-title {
      font-size: 10.5pt;
      font-weight: 800;
      color: #ffffff;
    }
    .qr-desc {
      font-size: 8pt;
      color: #cbd5e1;
      margin-top: 2px;
    }
    .sheet-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 6px;
      margin-bottom: 10px;
    }
    .sheet-title {
      font-size: 13pt;
      font-weight: 800;
      margin: 0;
      letter-spacing: -0.02em;
    }
    .sheet-sub {
      font-size: 8.5pt;
      color: #475569;
      font-weight: 600;
    }
    .columns {
      column-count: 2;
      column-gap: 12px;
    }
    .card {
      break-inside: avoid;
      page-break-inside: avoid;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 7px 9px;
      margin-bottom: 8px;
      background: #ffffff;
    }
    .summary-card {
      border-color: #c4b5fd;
      background: #faf5ff;
    }
    .custom-card {
      border-color: #fde68a;
      background: #fffbeb;
    }
    .card-meta {
      font-size: 7.5pt;
      font-weight: 800;
      text-transform: uppercase;
      color: #4338ca;
      margin-bottom: 3px;
    }
    .card-q {
      font-weight: 700;
      color: #0f172a;
      margin-bottom: 3px;
    }
    .card-a {
      color: #1e293b;
      margin-bottom: 3px;
    }
    .trick {
      font-size: 8.2pt;
      color: #065f46;
      background: #ecfdf5;
      padding: 3px 6px;
      border-radius: 4px;
      margin-top: 3px;
    }
    .summary-body {
      font-size: 8.5pt;
      color: #1e293b;
      word-break: break-word;
    }
    .back-page {
      min-height: 272mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-before: always;
      break-before: page;
    }
    .bento-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .bento-item {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 14px;
      background: #f8fafc;
    }
    .bento-title {
      font-size: 10pt;
      font-weight: 800;
      color: #0f172a;
      margin-bottom: 3px;
    }
    .bento-desc {
      font-size: 8.3pt;
      color: #475569;
    }
    .bottom-ribbon {
      background: #1e1b4b;
      color: #ffffff;
      text-align: center;
      padding: 10px 14px;
      border-radius: 10px;
      font-weight: 800;
      font-size: 9pt;
      letter-spacing: 0.03em;
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <!-- PAGE 1: FIRST BRANDING COVER PAGE -->
  <section class="cover-page">
    <div class="hero-banner">
      <div class="brand-row">
        <span class="brand-badge"><span class="hex-dot">FSM</span> ${safeSiteName}</span>
        <span class="verified-pill">LAST-MINUTE CHEAT SHEET PASS</span>
      </div>
      <h1 class="cover-title">${safeTitle}</h1>
      <div class="cover-sub">2-Column High-Density Exam Hall Revision Sheet • ${safeDomain}</div>
    </div>

    <div class="ticket-box">
      <div>
        <div class="ticket-label">Subject / Scope</div>
        <div class="ticket-val">${safeSubject}</div>
      </div>
      <div>
        <div class="ticket-label">Revision Blocks</div>
        <div class="ticket-val">${totalItems} Cards &amp; Summaries</div>
      </div>
      <div>
        <div class="ticket-label">Generated On</div>
        <div class="ticket-val">${escapeHtml(generatedAt)}</div>
      </div>
    </div>

    <div>
      <div style="font-size:9pt;font-weight:800;color:#334155;margin-bottom:8px;text-transform:uppercase;">Digital Access Dock • Scan to Open Online or Join Community</div>
      <div class="qr-dock">
        <a href="${safePortalUrl}" class="qr-card">
          ${portalQrImg}
          <div>
            <span class="qr-tag">WEB PORTAL</span>
            <div class="qr-title">${safeSiteName}</div>
            <div class="qr-desc">${safeDomain} • Free Notes &amp; AI Revision Pod</div>
          </div>
        </a>
        <a href="${safeTelegramUrl}" class="qr-card">
          ${tgQrImg}
          <div>
            <span class="qr-tag qr-tag-tg">TELEGRAM GROUP</span>
            <div class="qr-title">Join Students Study Community</div>
            <div class="qr-desc">Daily Free Notes, PYQs &amp; Exam Updates</div>
          </div>
        </a>
      </div>
    </div>
  </section>

  <!-- MIDDLE PAGES: 2-COLUMN A4 REVISION SHEET -->
  <section>
    <header class="sheet-header">
      <div>
        <h2 class="sheet-title">${safeTitle}</h2>
        <div class="sheet-sub">Subject: ${safeSubject} • ${totalItems} Revision Block(s)</div>
      </div>
      <div class="sheet-sub">${safeDomain} • ${escapeHtml(generatedAt)}</div>
    </header>
    <main class="columns">
      ${customBlock}
      ${flashcardBlocks}
      ${summaryBlocks}
    </main>
  </section>

  <!-- LAST PAGE: BACK BRANDING COVER & SHARE CTA -->
  <section class="back-page">
    <div>
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:16px;">
        <div style="font-size:14pt;font-weight:900;color:#0f172a;">${safeSiteName}</div>
        <div style="font-size:9pt;font-weight:800;color:#4338ca;">${safeDomain}</div>
      </div>
      <h2 style="font-size:16pt;font-weight:900;margin:0 0 12px;color:#0f172a;">Study Smarter Before Every Exam</h2>
      <div class="bento-grid">
        <div class="bento-item">
          <div class="bento-title">0ms Instant Offline Reader</div>
          <div class="bento-desc">Save PDFs &amp; Flashcards 100% offline in your device IndexedDB vault — zero ads &amp; zero paywalls.</div>
        </div>
        <div class="bento-item">
          <div class="bento-title">AI Study Pod &amp; Diagrams</div>
          <div class="bento-desc">1-Page exam summaries, handwritten OCR &amp; Mermaid visual flowcharts in seconds.</div>
        </div>
        <div class="bento-item">
          <div class="bento-title">Hostel Campus AirDrop</div>
          <div class="bento-desc">Share PDFs &amp; Flashcard Decks peer-to-peer via QR code without mobile data.</div>
        </div>
        <div class="bento-item">
          <div class="bento-title">100% Free PYQs &amp; Notes</div>
          <div class="bento-desc">Curated semester notes, formula sheets, and swipe flashcards for engineering students.</div>
        </div>
      </div>
    </div>

    <div class="qr-dock">
      <a href="${safePortalUrl}" class="qr-card">
        ${portalQrImg}
        <div>
          <span class="qr-tag">OPEN PORTAL</span>
          <div class="qr-title">${safeSiteName}</div>
          <div class="qr-desc">Scan to download more unit notes &amp; PYQs</div>
        </div>
      </a>
      <a href="${safeTelegramUrl}" class="qr-card">
        ${tgQrImg}
        <div>
          <span class="qr-tag qr-tag-tg">JOIN TELEGRAM</span>
          <div class="qr-title">Students Community</div>
          <div class="qr-desc">Get instant exam alerts &amp; topper notes free!</div>
        </div>
      </a>
    </div>

    <div>
      <div style="text-align:center;font-size:9pt;font-weight:700;color:#475569;margin-bottom:8px;">
        Help a classmate prepare faster — forward this PDF freely!
      </div>
      <div class="bottom-ribbon">
        SHARE THIS PDF WITH FRIENDS &nbsp;|&nbsp; TAP TO JOIN OUR TELEGRAM COMMUNITY
      </div>
    </div>
  </section>
</body>
</html>`;
}

/**
 * Generates dual QR codes lazily via `qrcode` and opens 1-click A4 Print / Save-as-PDF.
 */
export async function exportCheatSheetA4(options = {}) {
  if (typeof document === "undefined") return false;
  const branding = resolvePortalAndTelegram();

  let portalQrDataUrl = "";
  let telegramQrDataUrl = "";
  try {
    const QRCodeMod = await import("qrcode");
    const QRCode = QRCodeMod.default || QRCodeMod;
    [portalQrDataUrl, telegramQrDataUrl] = await Promise.all([
      QRCode.toDataURL(branding.portalUrl, { width: 160, margin: 1 }).catch(() => ""),
      QRCode.toDataURL(branding.telegramUrl, { width: 160, margin: 1 }).catch(() => ""),
    ]);
  } catch (_) {}

  const html = buildCheatSheetHtml({
    ...options,
    portalQrDataUrl,
    telegramQrDataUrl,
    branding,
  });

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return false;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch (_) {}
    setTimeout(() => {
      try {
        iframe.remove();
      } catch (_) {}
    }, 1500);
  }, 300);
  return true;
}
