/**
 * 🔗 Smart WhatsApp / Telegram Link Preview Helper
 * Generates sanitized public note metadata, dynamic Open Graph HTML, and 1200x630 PNG preview cards.
 */

const sharp = require("sharp");
const { db } = require("../firebase");
const { ramCache } = require("./ramCache");
const { getAllCachedNotes } = require("../services/tursoNotesCacheService");

function escapeXmlAndHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapTextLines(text, maxCharsPerLine = 34, maxLines = 2) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ["Free Study Material Vault"];
  const lines = [];
  let current = "";

  for (const w of words) {
    if ((current + " " + w).trim().length <= maxCharsPerLine) {
      current = (current + " " + w).trim();
    } else {
      if (current) lines.push(current);
      current = w.length > maxCharsPerLine ? w.slice(0, maxCharsPerLine - 1) + "…" : w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length + 3) {
    const last = lines[maxLines - 1];
    if (!last.endsWith("…")) {
      lines[maxLines - 1] = last.slice(0, Math.max(4, last.length - 1)) + "…";
    }
  }
  return lines;
}

function sanitizePublicNoteMeta(noteData, id) {
  if (!noteData || noteData.isVisible === false) return null;
  const rawSize = Number(noteData.compressedSize || noteData.fileSize || 0);
  const sizeLabel = rawSize > 0
    ? (rawSize >= 1024 * 1024 ? `${(rawSize / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(rawSize / 1024))} KB`)
    : "";
  const toIso = (val) => {
    if (!val) return "";
    if (typeof val === "object" && typeof val.toDate === "function") {
      try { return val.toDate().toISOString(); } catch (_) { return ""; }
    }
    const d = typeof val === "number" ? new Date(val > 1e12 ? val : val * 1000) : new Date(val);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  };

  return {
    id: String(id || noteData.id || ""),
    title: String(noteData.title || "Academic Study Notes").trim(),
    subject: String(noteData.subject || "General").trim(),
    course: String(noteData.course || "B.Tech").trim(),
    branch: String(noteData.branch || "All Branches").trim(),
    year: String(noteData.year || "").trim(),
    semester: String(noteData.semester || "").trim(),
    category: String(noteData.category || "Notes").trim(),
    unit: String(noteData.unit || "").trim(),
    college: String(noteData.college || "").trim(),
    description: String(noteData.description || "").trim().slice(0, 320),
    uploaderName: String(noteData.uploaderName || noteData.authorName || "").trim().slice(0, 80),
    tags: Array.isArray(noteData.tags) ? noteData.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10) : [],
    downloads: Number(noteData.downloadsCount || noteData.downloads || 0),
    views: Number(noteData.viewsCount || noteData.views || 0),
    createdAt: toIso(noteData.createdAt),
    updatedAt: toIso(noteData.updatedAt || noteData.createdAt),
    sizeLabel,
  };
}

async function getPublicNoteMeta(noteId) {
  const cleanId = String(noteId || "").trim();
  if (!cleanId) return null;

  const cacheKey = `public_og_meta_${cleanId}`;
  const cached = ramCache.get(cacheKey);
  if (cached === "__NOT_FOUND__") return null;
  if (cached) return cached;

  // 1. Check multi-tier Turso/RAM catalog first (0 extra Firestore reads!)
  try {
    const allNotes = await getAllCachedNotes();
    if (Array.isArray(allNotes)) {
      const match = allNotes.find((n) => n && String(n.id) === cleanId);
      if (match) {
        const meta = sanitizePublicNoteMeta(match, cleanId);
        ramCache.set(cacheKey, meta, 3600);
        return meta;
      }
    }
  } catch (_) {}

  // 2. Fallback to direct Firestore doc read
  if (db) {
    try {
      const doc = await db.collection("notes").doc(cleanId).get();
      if (doc.exists) {
        const meta = sanitizePublicNoteMeta(doc.data(), doc.id);
        ramCache.set(cacheKey, meta, 3600);
        return meta;
      }
    } catch (_) {}
  }

  ramCache.set(cacheKey, "__NOT_FOUND__", 300);
  return null;
}

async function renderNoteOgPngBuffer(noteMeta) {
  const cacheKey = `public_og_png_${noteMeta?.id || "default"}`;
  const cached = ramCache.get(cacheKey);
  if (cached) return cached;

  const titleLines = wrapTextLines(noteMeta?.title || "Free Study Material — Academic Notes & PYQs", 34, 2);
  const subjectText = escapeXmlAndHtml(noteMeta?.subject || "Academic Vault");
  const courseText = escapeXmlAndHtml(noteMeta?.course || "B.Tech");
  const branchText = escapeXmlAndHtml(noteMeta?.branch || "All Branches");
  const termText = escapeXmlAndHtml(noteMeta?.semester || noteMeta?.year || noteMeta?.category || "Verified PDF");
  const collegeText = escapeXmlAndHtml(noteMeta?.college || "Free Study Material Cloud");
  const sizeText = noteMeta?.sizeLabel ? ` • ${escapeXmlAndHtml(noteMeta.sizeLabel)}` : "";

  const titleLine1 = escapeXmlAndHtml(titleLines[0] || "Academic Study Material");
  const titleLine2 = titleLines[1] ? escapeXmlAndHtml(titleLines[1]) : "";

  const svg = `
  <svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#0b132b"/>
        <stop offset="55%" stop-color="#132043"/>
        <stop offset="100%" stop-color="#0d3b66"/>
      </linearGradient>
      <linearGradient id="accentGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#4f46e5"/>
        <stop offset="50%" stop-color="#06b6d4"/>
        <stop offset="100%" stop-color="#10b981"/>
      </linearGradient>
      <filter id="cardShadow" x="-5%" y="-5%" width="110%" height="110%">
        <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000000" flood-opacity="0.45"/>
      </filter>
    </defs>

    <rect width="1200" height="630" fill="url(#bgGrad)"/>
    <circle cx="1090" cy="110" r="280" fill="#4f46e5" fill-opacity="0.22"/>
    <circle cx="110" cy="560" r="240" fill="#06b6d4" fill-opacity="0.18"/>

    <rect x="64" y="56" width="1072" height="518" rx="28" fill="#0f172a" fill-opacity="0.88" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="2.5" filter="url(#cardShadow)"/>
    <rect x="64" y="56" width="1072" height="10" rx="5" fill="url(#accentGrad)"/>

    <!-- Brand Pill with Multicolor 6-Edge Hexagonal FSM Logo -->
    <g transform="translate(106, 98) scale(0.95)">
      <polygon points="32,3 57,17.5 57,46.5 32,61 7,46.5 7,17.5" fill="#ffffff" />
      <line x1="32" y1="3" x2="57" y2="17.5" stroke="#06b6d4" stroke-width="4.5" stroke-linecap="round" />
      <line x1="57" y1="17.5" x2="57" y2="46.5" stroke="#2563eb" stroke-width="4.5" stroke-linecap="round" />
      <line x1="57" y1="46.5" x2="32" y2="61" stroke="#7c3aed" stroke-width="4.5" stroke-linecap="round" />
      <line x1="32" y1="61" x2="7" y2="46.5" stroke="#ec4899" stroke-width="4.5" stroke-linecap="round" />
      <line x1="7" y1="46.5" x2="7" y2="17.5" stroke="#f59e0b" stroke-width="4.5" stroke-linecap="round" />
      <line x1="7" y1="17.5" x2="32" y2="3" stroke="#10b981" stroke-width="4.5" stroke-linecap="round" />
      <line x1="32" y1="9.5" x2="51.5" y2="20.75" stroke="#6366f1" stroke-width="1.9" stroke-linecap="round" />
      <line x1="51.5" y1="20.75" x2="51.5" y2="43.25" stroke="#d946ef" stroke-width="1.9" stroke-linecap="round" />
      <line x1="51.5" y1="43.25" x2="32" y2="54.5" stroke="#f43f5e" stroke-width="1.9" stroke-linecap="round" />
      <line x1="32" y1="54.5" x2="12.5" y2="43.25" stroke="#fb923c" stroke-width="1.9" stroke-linecap="round" />
      <line x1="12.5" y1="43.25" x2="12.5" y2="20.75" stroke="#14b8a6" stroke-width="1.9" stroke-linecap="round" />
      <line x1="12.5" y1="20.75" x2="32" y2="9.5" stroke="#0ea5e9" stroke-width="1.9" stroke-linecap="round" />
      <text x="32" y="38.5" text-anchor="middle" fill="#0f172a" font-family="Segoe UI, Arial, Helvetica, sans-serif" font-weight="800" font-size="18.5" letter-spacing="-0.5">FSM</text>
    </g>
    <rect x="178" y="104" width="352" height="48" rx="24" fill="#4f46e5" fill-opacity="0.28" stroke="#818cf8" stroke-opacity="0.75" stroke-width="1.8"/>
    <text x="204" y="136" fill="#c7d2fe" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="21" font-weight="800" letter-spacing="1">FREE STUDY MATERIAL</text>

    <!-- Subject Pill -->
    <rect x="546" y="104" width="320" height="48" rx="24" fill="#06b6d4" fill-opacity="0.25" stroke="#22d3ee" stroke-opacity="0.75" stroke-width="1.8"/>
    <text x="572" y="136" fill="#a5f3fc" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="22" font-weight="800">${subjectText.slice(0, 22)}</text>

    <!-- Note Title (Crisp, High Contrast) -->
    <text x="110" y="238" fill="#ffffff" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="56" font-weight="900">${titleLine1}</text>
    ${titleLine2 ? `<text x="110" y="306" fill="#e0e7ff" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="50" font-weight="800">${titleLine2}</text>` : ""}

    <!-- Metadata Pills Row -->
    <rect x="110" y="362" width="210" height="52" rx="14" fill="#1e293b" stroke="#64748b" stroke-width="1.8"/>
    <text x="134" y="396" fill="#f8fafc" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="24" font-weight="700">${courseText.slice(0, 14)}</text>

    <rect x="338" y="362" width="330" height="52" rx="14" fill="#1e293b" stroke="#38bdf8" stroke-width="1.8"/>
    <text x="362" y="396" fill="#38bdf8" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="24" font-weight="700">${branchText.slice(0, 22)}</text>

    <rect x="686" y="362" width="280" height="52" rx="14" fill="#1e293b" stroke="#fbbf24" stroke-width="1.8"/>
    <text x="710" y="396" fill="#fde047" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="24" font-weight="700">${termText.slice(0, 20)}</text>

    <!-- Footer Info -->
    <line x1="110" y1="466" x2="1090" y2="466" stroke="#334155" stroke-width="2"/>
    <text x="110" y="516" fill="#cbd5e1" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="26" font-weight="700">🏫 ${collegeText.slice(0, 36)}${sizeText}</text>
    <rect x="850" y="482" width="240" height="52" rx="26" fill="url(#accentGrad)"/>
    <text x="888" y="516" fill="#ffffff" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="24" font-weight="900">📖 Read Free PDF</text>
  </svg>`;

  const pngBuffer = await sharp(Buffer.from(svg), { density: 150 })
    .resize(1200, 630, { fit: "contain" })
    .png({ quality: 100, compressionLevel: 6 })
    .toBuffer();
  ramCache.set(cacheKey, pngBuffer, 3600);
  return pngBuffer;
}

function buildNoteSeoDescription(noteMeta) {
  if (!noteMeta) {
    return "Browse student-shared study notes, previous question papers, and course resources.";
  }
  if (noteMeta.description) {
    return `${noteMeta.description} (${[noteMeta.course, noteMeta.branch, noteMeta.subject, noteMeta.sizeLabel].filter(Boolean).join(" • ")})`.slice(0, 300);
  }
  const parts = [
    noteMeta.course,
    noteMeta.branch,
    noteMeta.subject,
    noteMeta.semester || noteMeta.year,
    noteMeta.college,
    noteMeta.sizeLabel,
  ].filter(Boolean);
  return `${parts.join(" • ")} | Verified study notes, PYQs & flashcards — read online or download free on Free Study Material.`;
}

function buildOgMetaTagsHtml(noteMeta, pageUrl, originUrl) {
  const title = noteMeta
    ? `${noteMeta.title} — ${noteMeta.subject} (${noteMeta.course})`
    : "Free Study Material — Academic Cloud & Notes Vault";

  const description = buildNoteSeoDescription(noteMeta);
  const cleanOrigin = String(originUrl || "").replace(/\/+$/, "");
  const ogImage = noteMeta?.id
    ? `${cleanOrigin}/api/notes/${encodeURIComponent(noteMeta.id)}/og-image.png`
    : `${cleanOrigin}/icon-512.png`;

  return `
    <meta name="description" content="${escapeXmlAndHtml(description)}" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="Free Study Material Vault" />
    <meta property="og:title" content="${escapeXmlAndHtml(title)}" />
    <meta property="og:description" content="${escapeXmlAndHtml(description)}" />
    <meta property="og:url" content="${escapeXmlAndHtml(pageUrl || cleanOrigin)}" />
    <meta property="og:image" content="${escapeXmlAndHtml(ogImage)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    ${noteMeta?.createdAt ? `<meta property="article:published_time" content="${escapeXmlAndHtml(noteMeta.createdAt)}" />` : ""}
    ${noteMeta?.updatedAt ? `<meta property="article:modified_time" content="${escapeXmlAndHtml(noteMeta.updatedAt)}" />` : ""}
    ${noteMeta?.subject ? `<meta property="article:section" content="${escapeXmlAndHtml(noteMeta.subject)}" />` : ""}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeXmlAndHtml(title)}" />
    <meta name="twitter:description" content="${escapeXmlAndHtml(description)}" />
    <meta name="twitter:image" content="${escapeXmlAndHtml(ogImage)}" />
  `;
}

function buildNoteStructuredData(noteMeta, canonicalUrl, originUrl) {
  if (!noteMeta) return "";
  const cleanOrigin = String(originUrl || "").replace(/\/+$/, "");
  const ogImage = `${cleanOrigin}/api/notes/${encodeURIComponent(noteMeta.id)}/og-image.png`;
  const keywords = [
    noteMeta.subject,
    noteMeta.course,
    noteMeta.branch,
    noteMeta.category,
    noteMeta.semester || noteMeta.year,
    ...(Array.isArray(noteMeta.tags) ? noteMeta.tags : []),
  ]
    .filter(Boolean)
    .join(", ");

  const learningResource = {
    "@type": ["LearningResource", "DigitalDocument"],
    "@id": `${canonicalUrl}#resource`,
    name: noteMeta.title,
    headline: noteMeta.title,
    description: buildNoteSeoDescription(noteMeta),
    url: canonicalUrl,
    image: ogImage,
    thumbnailUrl: ogImage,
    encodingFormat: "application/pdf",
    learningResourceType: noteMeta.category || "Lecture Notes",
    educationalLevel: [noteMeta.course, noteMeta.semester || noteMeta.year].filter(Boolean).join(" - ") || "University",
    about: {
      "@type": "Thing",
      name: noteMeta.subject || noteMeta.branch || "Engineering & University Study",
    },
    keywords: keywords || "study notes, pdf, pyq",
    inLanguage: "en",
    isAccessibleForFree: true,
    ...(noteMeta.createdAt ? { datePublished: noteMeta.createdAt } : {}),
    ...(noteMeta.updatedAt ? { dateModified: noteMeta.updatedAt } : {}),
    ...(noteMeta.uploaderName ? { author: { "@type": "Person", name: noteMeta.uploaderName } } : {}),
    provider: {
      "@type": "EducationalOrganization",
      name: "Free Study Material",
      url: cleanOrigin,
    },
    interactionStatistic: [
      {
        "@type": "InteractionCounter",
        interactionType: { "@type": "DownloadAction" },
        userInteractionCount: Number(noteMeta.downloads || 0),
      },
      {
        "@type": "InteractionCounter",
        interactionType: { "@type": "ViewAction" },
        userInteractionCount: Number(noteMeta.views || 0),
      },
    ],
  };

  const breadcrumbItems = [
    { "@type": "ListItem", position: 1, name: "Home", item: `${cleanOrigin}/` },
    { "@type": "ListItem", position: 2, name: "Notes Vault", item: `${cleanOrigin}/notes` },
  ];
  if (noteMeta.branch && noteMeta.branch !== "All Branches") {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 3,
      name: noteMeta.branch,
      item: `${cleanOrigin}/branch/${encodeURIComponent(noteMeta.branch)}`,
    });
    breadcrumbItems.push({ "@type": "ListItem", position: 4, name: noteMeta.title, item: canonicalUrl });
  } else {
    breadcrumbItems.push({ "@type": "ListItem", position: 3, name: noteMeta.title, item: canonicalUrl });
  }

  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      learningResource,
      { "@type": "BreadcrumbList", itemListElement: breadcrumbItems },
    ],
  };

  return `<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, "\\u003c")}</script>`;
}

function buildNoteCrawlerBodyHtml(noteMeta, originUrl) {
  if (!noteMeta) return "";
  const cleanOrigin = String(originUrl || "").replace(/\/+$/, "");
  const canonicalUrl = `${cleanOrigin}/note/${encodeURIComponent(noteMeta.id)}`;
  const branchHref = noteMeta.branch && noteMeta.branch !== "All Branches"
    ? `${cleanOrigin}/branch/${encodeURIComponent(noteMeta.branch)}`
    : `${cleanOrigin}/notes`;
  const desc = buildNoteSeoDescription(noteMeta);

  return `
    <main id="fsm-seo-ssr" style="max-width:780px;margin:32px auto;padding:20px;font-family:system-ui,-apple-system,sans-serif;color:#0f172a">
      <nav aria-label="Breadcrumb"><a href="${escapeXmlAndHtml(cleanOrigin)}/">Home</a> &rsaquo; <a href="${escapeXmlAndHtml(cleanOrigin)}/notes">Notes Vault</a> &rsaquo; <a href="${escapeXmlAndHtml(branchHref)}">${escapeXmlAndHtml(noteMeta.branch || "All Branches")}</a></nav>
      <h1>${escapeXmlAndHtml(noteMeta.title)}</h1>
      <p><strong>Subject:</strong> ${escapeXmlAndHtml(noteMeta.subject)} | <strong>Course:</strong> ${escapeXmlAndHtml(noteMeta.course)} | <strong>Branch:</strong> ${escapeXmlAndHtml(noteMeta.branch)}${noteMeta.semester || noteMeta.year ? ` | <strong>Term:</strong> ${escapeXmlAndHtml(noteMeta.semester || noteMeta.year)}` : ""}${noteMeta.sizeLabel ? ` | <strong>PDF Size:</strong> ${escapeXmlAndHtml(noteMeta.sizeLabel)}` : ""}</p>
      ${noteMeta.college ? `<p><strong>College / University:</strong> ${escapeXmlAndHtml(noteMeta.college)}</p>` : ""}
      <p>${escapeXmlAndHtml(desc)}</p>
      <p><a href="${escapeXmlAndHtml(canonicalUrl)}">Open &amp; Read Free PDF Study Notes</a></p>
    </main>`;
}

module.exports = {
  escapeXmlAndHtml,
  getPublicNoteMeta,
  renderNoteOgPngBuffer,
  buildNoteSeoDescription,
  buildOgMetaTagsHtml,
  buildNoteStructuredData,
  buildNoteCrawlerBodyHtml,
};
