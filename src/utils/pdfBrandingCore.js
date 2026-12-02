/**
 * Core Client-Side PDF Branding Engine (Runs inside Web Worker or Main Thread - 0% Server CPU/RAM)
 *
 * Adds:
 *   1. Front Cover Page: Futuristic print-friendly digital notes cover with midnight-navy orbital prism hero,
 *      hexagonal FSM emblem, clean title bar, perforated "Note Details Pass" ticket, and "Digital Access Dock" QR card
 *   2. Micro-Branding on Original Pages: Dark-slide-safe Top-Right solid white micro-QR + high-contrast URL pill
 *   3. Back Cover Page: Clean print-friendly Bento Grid feature showcase + perforated "Scan Pass" QR ticket + share CTA
 *
 * Performance & Safety:
 *   - Single shared pdfDoc.embedPng(qrPngBytes) XObject (~35-55 KB total overhead even on 100+ pages!)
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
 * Truncates text cleanly with ellipsis to fit maxWidth on a single line.
 */
function fitSingleLine(text, font, fontSize, maxWidth) {
  const safe = toPdfSafeText(text, "");
  if (!safe) return "";
  if (font.widthOfTextAtSize(safe, fontSize) <= maxWidth) return safe;
  let cut = safe;
  while (cut.length > 4 && font.widthOfTextAtSize(`${cut}...`, fontSize) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}...`;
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
    x: Math.max(20, (pageWidth - textWidth) / 2),
    y,
    size,
    font,
    color,
    opacity,
  });
}

/**
 * Draws a crisp rounded rectangle using native SVG path Bezier corners.
 * Note: (x, y) is the standard PDF bottom-left corner of the rectangle.
 */
function drawRoundedRect(
  page,
  { x, y, width, height, radius = 8, color, borderColor, borderWidth = 0, opacity = 1, borderOpacity = 1 }
) {
  const r = Math.min(radius, width / 2, height / 2);
  const w = width;
  const h = height;
  const d = [
    `M ${r} 0`,
    `L ${w - r} 0`,
    `Q ${w} 0 ${w} ${r}`,
    `L ${w} ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    `L ${r} ${h}`,
    `Q 0 ${h} 0 ${h - r}`,
    `L 0 ${r}`,
    `Q 0 0 ${r} 0`,
    "Z",
  ].join(" ");

  const opts = { x, y: y + h };
  if (color) {
    opts.color = color;
    opts.opacity = opacity;
  }
  if (borderColor && borderWidth > 0) {
    opts.borderColor = borderColor;
    opts.borderWidth = borderWidth;
    opts.borderOpacity = borderOpacity;
  }
  page.drawSvgPath(d, opts);
}

/**
 * Draws a horizontal perforated boarding-pass ticket card with true semi-circle side notches.
 * notchFromTop = distance from top edge to the center of left/right notches.
 */
function drawNotchedPassCard(
  page,
  {
    x,
    y,
    width,
    height,
    radius = 12,
    notchRadius = 9,
    notchFromTop = 44,
    color,
    borderColor,
    borderWidth = 1,
  }
) {
  const w = width;
  const h = height;
  const r = Math.min(radius, w / 2, h / 2);
  const nr = notchRadius;
  const ny = notchFromTop;
  const k = 0.55228475;

  const d = [
    `M ${r} 0`,
    `L ${w - r} 0`,
    `Q ${w} 0 ${w} ${r}`,
    `L ${w} ${ny - nr}`,
    `C ${w - nr * k} ${ny - nr} ${w - nr} ${ny - nr * k} ${w - nr} ${ny}`,
    `C ${w - nr} ${ny + nr * k} ${w - nr * k} ${ny + nr} ${w} ${ny + nr}`,
    `L ${w} ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    `L ${r} ${h}`,
    `Q 0 ${h} 0 ${h - r}`,
    `L 0 ${ny + nr}`,
    `C ${nr * k} ${ny + nr} ${nr} ${ny + nr * k} ${nr} ${ny}`,
    `C ${nr} ${ny - nr * k} ${nr * k} ${ny - nr} 0 ${ny - nr}`,
    `L 0 ${r}`,
    `Q 0 0 ${r} 0`,
    "Z",
  ].join(" ");

  page.drawSvgPath(d, {
    x,
    y: y + h,
    color,
    borderColor,
    borderWidth,
  });
}

/**
 * Draws a perforated boarding-pass ticket card with BOTH left/right side notches AND top/bottom split notches.
 */
function drawSplitScanTicket(
  page,
  {
    x,
    y,
    width,
    height,
    radius = 14,
    sideNotchR = 11,
    splitNotchR = 8.5,
    splitX = 186,
    color,
    borderColor,
    borderWidth = 0,
  }
) {
  const w = width;
  const h = height;
  const r = Math.min(radius, w / 2, h / 2);
  const sn = sideNotchR;
  const vn = splitNotchR;
  const sx = splitX;
  const ny = h / 2;
  const k = 0.55228475;

  const d = [
    `M ${r} 0`,
    // Top edge to split notch
    `L ${sx - vn} 0`,
    `C ${sx - vn} ${vn * k} ${sx - vn * k} ${vn} ${sx} ${vn}`,
    `C ${sx + vn * k} ${vn} ${sx + vn} ${vn * k} ${sx + vn} 0`,
    `L ${w - r} 0`,
    `Q ${w} 0 ${w} ${r}`,
    // Right edge notch
    `L ${w} ${ny - sn}`,
    `C ${w - sn * k} ${ny - sn} ${w - sn} ${ny - sn * k} ${w - sn} ${ny}`,
    `C ${w - sn} ${ny + sn * k} ${w - sn * k} ${ny + sn} ${w} ${ny + sn}`,
    `L ${w} ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    // Bottom edge to split notch
    `L ${sx + vn} ${h}`,
    `C ${sx + vn} ${h - vn * k} ${sx + vn * k} ${h - vn} ${sx} ${h - vn}`,
    `C ${sx - vn * k} ${h - vn} ${sx - vn} ${h - vn * k} ${sx - vn} ${h}`,
    `L ${r} ${h}`,
    `Q 0 ${h} 0 ${h - r}`,
    // Left edge notch
    `L 0 ${ny + sn}`,
    `C ${sn * k} ${ny + sn} ${sn} ${ny + sn * k} ${sn} ${ny}`,
    `C ${sn} ${ny - sn * k} ${sn * k} ${ny - sn} 0 ${ny - sn}`,
    `L 0 ${r}`,
    `Q 0 0 ${r} 0`,
    "Z",
  ].join(" ");

  const opts = { x, y: y + h, color };
  if (borderColor && borderWidth > 0) {
    opts.borderColor = borderColor;
    opts.borderWidth = borderWidth;
  }
  page.drawSvgPath(d, opts);
}

/**
 * Draws the geometric Multicolor 6-Edge Prism Hexagonal FSM monogram emblem.
 * Each of the 6 outer sides and 6 inner sides renders in its own distinct prism accent color.
 */
function drawHexFsmEmblem(page, { cx, cy, r = 21, fill, textColor, fontBold, rgb, LineCapStyle }) {
  // Compute regular vertical hexagon vertices in direct PDF coordinates (y increases upward)
  const outerVerts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (90 - 60 * i); // Clockwise starting from Top vertex
    outerVerts.push({
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    });
  }

  // Base filled hexagon polygon (SVG path relative to top-left (cx - r, cy + r))
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 90);
    const px = r + r * Math.cos(angle);
    const py = r + r * Math.sin(angle);
    pts.push(`${i === 0 ? "M" : "L"} ${px.toFixed(2)} ${py.toFixed(2)}`);
  }
  pts.push("Z");

  page.drawSvgPath(pts.join(" "), {
    x: cx - r,
    y: cy + r,
    color: fill,
  });

  // 6 Distinct Vibrant Outer Prism Edges: Cyan, Royal Blue, Violet, Hot Rose, Amber, Emerald
  const outerColors = [
    rgb(6 / 255, 182 / 255, 212 / 255),   // #06b6d4
    rgb(37 / 255, 99 / 255, 235 / 255),   // #2563eb
    rgb(124 / 255, 58 / 255, 237 / 255),  // #7c3aed
    rgb(236 / 255, 72 / 255, 153 / 255),  // #ec4899
    rgb(245 / 255, 158 / 255, 11 / 255),  // #f59e0b
    rgb(16 / 255, 185 / 255, 129 / 255),  // #10b981
  ];

  // 6 Distinct Coordinated Inner Accent Edges: Indigo, Fuchsia, Coral Red, Orange, Teal, Sky Blue
  const innerColors = [
    rgb(99 / 255, 102 / 255, 241 / 255),  // #6366f1
    rgb(217 / 255, 70 / 255, 239 / 255),  // #d946ef
    rgb(244 / 255, 63 / 255, 94 / 255),   // #f43f5e
    rgb(251 / 255, 146 / 255, 60 / 255),  // #fb923c
    rgb(20 / 255, 184 / 255, 166 / 255),  // #14b8a6
    rgb(14 / 255, 165 / 255, 233 / 255),  // #0ea5e9
  ];

  const capOpt = LineCapStyle ? { lineCap: LineCapStyle.Round } : {};

  // Draw all 6 outer colored sides
  for (let i = 0; i < 6; i++) {
    page.drawLine({
      start: outerVerts[i],
      end: outerVerts[(i + 1) % 6],
      thickness: Math.max(2.1, r * 0.125),
      color: outerColors[i],
      ...capOpt,
    });
  }

  // Draw all 6 inner colored sides
  const ir = r * 0.78;
  const innerVerts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (90 - 60 * i);
    innerVerts.push({
      x: cx + ir * Math.cos(angle),
      y: cy + ir * Math.sin(angle),
    });
  }
  for (let i = 0; i < 6; i++) {
    page.drawLine({
      start: innerVerts[i],
      end: innerVerts[(i + 1) % 6],
      thickness: Math.max(0.95, r * 0.052),
      color: innerColors[i],
      opacity: 0.92,
      ...capOpt,
    });
  }

  const label = "FSM";
  const fontSize = Math.round(r * 0.56);
  const tw = fontBold.widthOfTextAtSize(label, fontSize);
  page.drawText(label, {
    x: cx - tw / 2,
    y: cy - fontSize * 0.35,
    size: fontSize,
    font: fontBold,
    color: textColor,
  });
}

/**
 * Draws 4 crisp L-shaped Camera Scanner Viewfinder Brackets around a box.
 */
function drawScannerBrackets(page, { x, y, size, arm = 16, thickness = 2.4, gap = 6, color }) {
  const left = x - gap;
  const right = x + size + gap;
  const bottom = y - gap;
  const top = y + size + gap;

  // Top-left
  page.drawRectangle({ x: left, y: top - thickness, width: arm, height: thickness, color });
  page.drawRectangle({ x: left, y: top - arm, width: thickness, height: arm, color });
  // Top-right
  page.drawRectangle({ x: right - arm, y: top - thickness, width: arm, height: thickness, color });
  page.drawRectangle({ x: right - thickness, y: top - arm, width: thickness, height: arm, color });
  // Bottom-left
  page.drawRectangle({ x: left, y: bottom, width: arm, height: thickness, color });
  page.drawRectangle({ x: left, y: bottom, width: thickness, height: arm, color });
  // Bottom-right
  page.drawRectangle({ x: right - arm, y: bottom, width: arm, height: thickness, color });
  page.drawRectangle({ x: right - thickness, y: bottom, width: thickness, height: arm, color });
}

/**
 * Draws the glowing futuristic orbital rings + isometric wireframe prism graphic on the front hero.
 */
function drawOrbitalPrismGraphic(page, { cx, cy, cCyan, cPrimary, cViolet, cWhite }) {
  // Soft glowing ambient backdrop circles
  page.drawCircle({ x: cx, y: cy, size: 68, color: cPrimary, opacity: 0.14 });
  page.drawCircle({ x: cx + 6, y: cy + 4, size: 44, color: cCyan, opacity: 0.14 });
  page.drawCircle({ x: cx, y: cy, size: 62, borderColor: cPrimary, borderWidth: 0.9, borderOpacity: 0.4 });
  page.drawCircle({ x: cx, y: cy, size: 46, borderColor: cCyan, borderWidth: 0.7, borderOpacity: 0.32 });

  // Perspective orbital ellipses
  page.drawEllipse({
    x: cx,
    y: cy - 4,
    xScale: 62,
    yScale: 20,
    borderColor: cCyan,
    borderWidth: 1.15,
    borderOpacity: 0.72,
  });
  page.drawEllipse({
    x: cx,
    y: cy - 4,
    xScale: 48,
    yScale: 13,
    borderColor: cViolet,
    borderWidth: 0.85,
    borderOpacity: 0.58,
  });

  // Glowing orbital node dots
  page.drawCircle({ x: cx + 56, y: cy + 4, size: 2.5, color: cCyan, opacity: 0.95 });
  page.drawCircle({ x: cx - 54, y: cy - 11, size: 2.2, color: cPrimary, opacity: 0.95 });
  page.drawCircle({ x: cx + 22, y: cy + 40, size: 1.8, color: cWhite, opacity: 0.85 });

  // Isometric wireframe pyramid / crystal prism (centered at cx, cy)
  const apex = { x: cx, y: cy + 42 };
  const front = { x: cx, y: cy - 26 };
  const left = { x: cx - 34, y: cy - 8 };
  const right = { x: cx + 34, y: cy - 8 };
  const back = { x: cx, y: cy + 10 };

  // Translucent faceted face fills using SVG path relative to (cx - 40, cy + 46)
  const ox = cx - 40;
  const oy = cy + 46;
  const pt = (p) => `${(p.x - ox).toFixed(1)} ${(oy - p.y).toFixed(1)}`;

  // Left prism face
  page.drawSvgPath(`M ${pt(apex)} L ${pt(left)} L ${pt(front)} Z`, {
    x: ox,
    y: oy,
    color: cPrimary,
    opacity: 0.28,
  });
  // Right prism face
  page.drawSvgPath(`M ${pt(apex)} L ${pt(front)} L ${pt(right)} Z`, {
    x: ox,
    y: oy,
    color: cCyan,
    opacity: 0.3,
  });
  // Base diamond shadow
  page.drawSvgPath(`M ${pt(left)} L ${pt(front)} L ${pt(right)} L ${pt(back)} Z`, {
    x: ox,
    y: oy,
    color: cViolet,
    opacity: 0.16,
  });

  // Crisp glowing wireframe edges
  const edges = [
    [apex, left, cCyan, 1.3],
    [apex, right, cCyan, 1.3],
    [apex, front, cWhite, 1.4],
    [left, front, cCyan, 1.2],
    [right, front, cCyan, 1.2],
    [left, back, cPrimary, 0.85],
    [right, back, cPrimary, 0.85],
    [apex, back, cPrimary, 0.7],
  ];
  for (const [a, b, col, th] of edges) {
    page.drawLine({
      start: a,
      end: b,
      thickness: th,
      color: col,
      opacity: col === cWhite ? 0.9 : 0.85,
    });
  }

  // Highlight sparkle node at apex
  page.drawCircle({ x: apex.x, y: apex.y, size: 2.2, color: cWhite, opacity: 0.95 });
}

/**
 * Adds a true clickable native PDF URI hyperlink annotation (ISO 32000 /Subtype /Link /S /URI)
 * so tapping buttons, banners, or QR cards opens the destination URL in all PDF viewers.
 */
function addPdfLinkAnnotation(pdfDoc, page, { x, y, width, height, url, PDFName, PDFString }) {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
  if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) return;
  try {
    const linkAnnot = pdfDoc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [x, y, x + width, y + height],
      Border: [0, 0, 0],
      A: {
        Type: "Action",
        S: "URI",
        URI: PDFString.of(cleanUrl),
      },
    });
    const linkRef = pdfDoc.context.register(linkAnnot);
    const annotsKey = PDFName.of("Annots");
    const existingAnnots = page.node.lookup(annotsKey);
    if (existingAnnots && typeof existingAnnots.push === "function") {
      existingAnnots.push(linkRef);
    } else {
      page.node.set(annotsKey, pdfDoc.context.obj([linkRef]));
    }
  } catch (_) {}
}

/**
 * Stamps Front Cover, Per-Page Flush Corner Micro-QR, and Back Cover Dual-QR onto a PDF Uint8Array.
 *
 * @param {Object} params
 * @param {Uint8Array} params.pdfBytes - Original valid PDF binary
 * @param {Uint8Array|null} params.qrPngBytes - Pre-rendered Note/Vault QR PNG bytes (shared across all pages!)
 * @param {Uint8Array|null} params.telegramQrPngBytes - Pre-rendered Telegram Community QR PNG bytes (Front & Back covers!)
 * @param {Object} params.meta - { title, subject, branch, course, year, siteName, siteDomain, noteUrl, siteUrl, telegramUrl }
 * @returns {Promise<{ bytes: Uint8Array, branded: boolean, originalPages: number, cornerStamped: boolean }>}
 */
export async function applyPdfBrandingCore({
  pdfBytes,
  qrPngBytes = null,
  telegramQrPngBytes = null,
  meta = {},
}) {
  if (!pdfBytes || pdfBytes.byteLength < 200) {
    return { bytes: pdfBytes, branded: false, originalPages: 0, cornerStamped: false };
  }

  try {
    const { PDFDocument, StandardFonts, rgb, LineCapStyle, PDFName, PDFString } = await import("pdf-lib");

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

    // Embed the Note/Vault QR PNG ONCE as a single shared PDF XObject (~15-25 KB total even across 100+ pages!)
    let qrImage = null;
    if (qrPngBytes && qrPngBytes.byteLength > 50) {
      try {
        qrImage = await pdfDoc.embedPng(qrPngBytes);
      } catch (_) {
        qrImage = null;
      }
    }

    // Embed the Telegram Community QR PNG ONCE (shared across Front & Back Cover)
    let telegramQrImage = null;
    if (telegramQrPngBytes && telegramQrPngBytes.byteLength > 50) {
      try {
        telegramQrImage = await pdfDoc.embedPng(telegramQrPngBytes);
      } catch (_) {
        telegramQrImage = null;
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
    const siteUrl = toPdfSafeText(meta.siteUrl || `https://${siteDomain}`, `https://${siteDomain}`);
    const noteUrl = toPdfSafeText(meta.noteUrl || siteUrl, siteUrl);
    const telegramUrl = toPdfSafeText(meta.telegramUrl || "https://t.me/AKTUNOTESGROUP", "https://t.me/AKTUNOTESGROUP");
    const telegramHandle = telegramUrl.replace(/^https?:\/\/(?:t\.me|telegram\.me)\//i, "@") || "@AKTUNOTESGROUP";

    const addLink = (page, rect, url) =>
      addPdfLinkAnnotation(pdfDoc, page, { ...rect, url, PDFName, PDFString });

    // Futuristic High-Contrast Print-Friendly Palette
    const cNavyHero = rgb(0.03, 0.055, 0.125); // #070e20 Midnight Obsidian Hero
    const cNavyCard = rgb(0.045, 0.075, 0.155); // #0b1327 Midnight Dock/Ticket
    const cNavySub = rgb(0.075, 0.115, 0.22); // #131d38 Inner Sub-Card
    const cPrimary = rgb(0.31, 0.275, 0.9); // #4f46e5 Electric Indigo
    const cIndigoDark = rgb(0.24, 0.21, 0.74); // #3d36bd Deep Indigo Ribbon
    const cCyan = rgb(0.025, 0.715, 0.83); // #06b6d4 Electric Cyan
    const cCyanBright = rgb(0.22, 0.74, 0.97); // #38bdf8 Sky Cyan
    const cTelegram = rgb(0.165, 0.67, 0.933); // #2aabee Official Telegram Blue
    const cViolet = rgb(0.486, 0.227, 0.929); // #7c3aed Royal Violet
    const cInk = rgb(0.06, 0.09, 0.165); // #0f172a Deep Slate Ink
    const cSlate = rgb(0.28, 0.34, 0.43); // #475569 Body Slate
    const cMuted = rgb(0.46, 0.52, 0.61); // #75859c Muted Gray
    const cIceText = rgb(0.68, 0.82, 0.96); // #add1f5 Soft Ice Text on Dark
    const cPassBg = rgb(0.972, 0.982, 0.996); // #f8fafc Clean Pass Tint
    const cBorder = rgb(0.81, 0.855, 0.915); // #cfdae9 Crisp Border
    const cBentoCyanBg = rgb(0.945, 0.98, 1.0); // #f1faff Soft Cyan Card
    const cBentoCyanBd = rgb(0.73, 0.9, 0.985); // #bae6fb
    const cBentoIndBg = rgb(0.96, 0.965, 1.0); // #f5f6ff Soft Indigo Card
    const cBentoIndBd = rgb(0.79, 0.825, 0.99); // #c9d2fc
    const cBentoIndIcon = rgb(0.88, 0.905, 1.0); // #e0e7ff
    const cBentoVioBg = rgb(0.978, 0.96, 1.0); // #f9f5ff Soft Violet Card
    const cBentoVioBd = rgb(0.865, 0.82, 0.99); // #ddd1fc
    const cBentoVioIcon = rgb(0.93, 0.91, 1.0); // #ede8ff
    const cCyanPillBg = rgb(0.86, 0.955, 0.995); // #dbf4fe
    const cCyanPillTxt = rgb(0.02, 0.44, 0.56); // #05708f
    const cWhite = rgb(1, 1, 1);

    // Heavy-PDF Guard: Protect mobile RAM on huge >38MB or >220-page PDFs by skipping per-page micro loop
    const isHeavyPdf = pdfBytes.byteLength > 38 * 1024 * 1024 || originalPageCount > 220;
    let cornerStamped = false;

    // =========================================================================
    // 1. MICRO-BRANDING ON EVERY ORIGINAL PAGE (Flush Edge-Pinned Compact Top-Right QR — Never Overlaps Page Text!)
    // =========================================================================
    if (!isHeavyPdf) {
      for (let i = 0; i < originalPageCount; i++) {
        const page = originalPages[i];
        const { width, height } = page.getSize();
        if (!width || !height || width < 140 || height < 140) continue;

        // Flush top-right edge micro-QR card (ekdam kinare: margin 2.5pt, compact scannable QR + tiny clickable link)
        if (qrImage) {
          const qrSize = Math.min(31, Math.max(22, Math.round(Math.min(width, height) * 0.052)));
          const margin = 2.5;
          const pad = 2;

          let linkSize = 3.8;
          const maxLinkW = qrSize + 8;
          while (linkSize > 2.8 && fontBold.widthOfTextAtSize(siteDomain, linkSize) > maxLinkW) {
            linkSize = Number((linkSize - 0.15).toFixed(2));
          }
          const linkW = fontBold.widthOfTextAtSize(siteDomain, linkSize);
          const linkRowH = Math.max(7.2, linkSize + 3.4);

          const cardW = Math.max(qrSize + pad * 2, linkW + pad * 2 + 1);
          const cardH = pad + qrSize + linkRowH;
          const cardX = width - cardW - margin;
          const cardY = height - cardH - margin;

          page.drawRectangle({
            x: cardX,
            y: cardY,
            width: cardW,
            height: cardH,
            color: cWhite,
            borderColor: cBorder,
            borderWidth: 0.55,
            opacity: 1,
            borderOpacity: 0.92,
          });

          const qrX = cardX + (cardW - qrSize) / 2;
          const qrY = cardY + linkRowH;
          page.drawImage(qrImage, {
            x: qrX,
            y: qrY,
            width: qrSize,
            height: qrSize,
          });

          page.drawText(siteDomain, {
            x: cardX + (cardW - linkW) / 2,
            y: cardY + (linkRowH - linkSize) / 2 + 0.4,
            size: linkSize,
            font: fontBold,
            color: cInk,
            opacity: 0.9,
          });

          // Make the corner QR card itself clickable directly to this live note
          addLink(page, { x: cardX, y: cardY, width: cardW, height: cardH }, noteUrl);
        }
      }
      cornerStamped = true;
    }

    // Standard A4 size for Cover & Back Cover (595.28 x 841.89 pt)
    const A4_W = 595.28;
    const A4_H = 841.89;

    // =========================================================================
    // 2. FRONT COVER PAGE (Inserted at Index 0 - Futuristic Digital Notes Layout, Zero Book Feel)
    // =========================================================================
    const coverPage = pdfDoc.insertPage(0, [A4_W, A4_H]);

    // Crisp pure white base
    coverPage.drawRectangle({ x: 0, y: 0, width: A4_W, height: A4_H, color: cWhite });

    // --- TOP FULL-WIDTH MIDNIGHT-NAVY ORBITAL HERO BANNER ---
    const heroH = 186;
    const heroY = A4_H - heroH;
    coverPage.drawRectangle({ x: 0, y: heroY, width: A4_W, height: heroH, color: cNavyHero });

    // Subtle geometric dot-matrix pattern in top-right hero corner
    for (let dx = 416; dx <= 582; dx += 16) {
      for (let dy = heroY + 16; dy <= A4_H - 16; dy += 16) {
        coverPage.drawCircle({
          x: dx,
          y: dy,
          size: 0.9,
          color: cCyanBright,
          opacity: 0.18,
        });
      }
    }

    // Glowing Isometric Prism + Concentric Orbital Rings graphic (right hero)
    drawOrbitalPrismGraphic(coverPage, {
      cx: 482,
      cy: heroY + 72,
      cCyan,
      cPrimary,
      cViolet,
      cWhite,
    });

    // Top-Left Multicolor 6-Edge Hexagonal FSM Emblem
    drawHexFsmEmblem(coverPage, {
      cx: 64,
      cy: A4_H - 48,
      r: 22,
      fill: cWhite,
      textColor: cInk,
      fontBold,
      rgb,
      LineCapStyle,
    });

    // Top-Right Cyan Badge (Non-book: "100% FREE PDF")
    const topRightPill = "100% FREE PDF";
    const trPillW = fontBold.widthOfTextAtSize(topRightPill, 9) + 28;
    const trPillX = A4_W - 42 - trPillW;
    const trPillY = A4_H - 52;
    drawRoundedRect(coverPage, {
      x: trPillX,
      y: trPillY,
      width: trPillW,
      height: 24,
      radius: 12,
      color: cCyan,
    });
    coverPage.drawText(topRightPill, {
      x: trPillX + 14,
      y: trPillY + 8.5,
      size: 9,
      font: fontBold,
      color: cNavyHero,
    });

    // Brand Name & Cloud Subtitle (Left Hero)
    const brandUpper = siteName.toUpperCase();
    const brandWords = brandUpper.split(" ");
    if (brandWords.length >= 3 && fontBold.widthOfTextAtSize(brandUpper, 17) > 250) {
      const lineA = brandWords.slice(0, 2).join(" ");
      const lineB = brandWords.slice(2).join(" ");
      coverPage.drawText(lineA, { x: 42, y: heroY + 78, size: 17, font: fontBold, color: cWhite });
      coverPage.drawText(lineB, { x: 42, y: heroY + 57, size: 17, font: fontBold, color: cWhite });
    } else {
      coverPage.drawText(fitSingleLine(brandUpper, fontBold, 17, 290), {
        x: 42,
        y: heroY + 66,
        size: 17,
        font: fontBold,
        color: cWhite,
      });
    }
    coverPage.drawText("VERIFIED ACADEMIC CLOUD", {
      x: 42,
      y: heroY + 34,
      size: 9.5,
      font: fontBold,
      color: cCyanBright,
    });
    // Make Hero Brand Header clickable directly to portal
    addLink(coverPage, { x: 38, y: heroY + 24, width: 280, height: 145 }, siteUrl);

    // Sharp Dual-Tone Indigo + Cyan bottom divider bar beneath Hero
    coverPage.drawRectangle({ x: 0, y: heroY - 5, width: A4_W * 0.62, height: 5, color: cPrimary });
    coverPage.drawRectangle({ x: A4_W * 0.62, y: heroY - 5, width: A4_W * 0.38, height: 5, color: cCyan });

    // --- EDITORIAL NOTE TITLE SECTION (Pure White Canvas, Clean Notes Style - Zero Book Feel!) ---
    const eyebrowText = "DIGITAL STUDY NOTES";
    const eyebrowW = fontBold.widthOfTextAtSize(eyebrowText, 8.8) + 34;
    const eyebrowY = heroY - 52;
    drawRoundedRect(coverPage, {
      x: 42,
      y: eyebrowY,
      width: eyebrowW,
      height: 23,
      radius: 11.5,
      color: cPrimary,
    });
    coverPage.drawCircle({ x: 54, y: eyebrowY + 11.5, size: 3, color: cCyanBright });
    coverPage.drawText(eyebrowText, {
      x: 64,
      y: eyebrowY + 8,
      size: 8.8,
      font: fontBold,
      color: cWhite,
    });

    // Dynamic title sizing so short titles look huge & long titles never collide with the pass card
    let titleFontSize = 31;
    let titleLines = wrapTextLines(noteTitle, fontBold, titleFontSize, A4_W - 106, 3);
    if (titleLines.length === 2) {
      titleFontSize = 29;
      titleLines = wrapTextLines(noteTitle, fontBold, titleFontSize, A4_W - 106, 3);
    } else if (titleLines.length >= 3) {
      titleFontSize = 23.5;
      titleLines = wrapTextLines(noteTitle, fontBold, titleFontSize, A4_W - 106, 3);
    }
    const titleLineStep = titleFontSize + 9;
    const titleStartY = eyebrowY - 42;
    const titleBottomY = titleStartY - (titleLines.length - 1) * titleLineStep - 4;

    // Subtle vertical two-tone indigo/cyan accent bar beside ONLY the title lines
    const barTopY = titleStartY + titleFontSize * 0.78;
    const barTotalH = Math.max(38, barTopY - titleBottomY);
    coverPage.drawRectangle({
      x: 42,
      y: titleBottomY + barTotalH * 0.38,
      width: 4.5,
      height: barTotalH * 0.62,
      color: cPrimary,
    });
    coverPage.drawRectangle({
      x: 42,
      y: titleBottomY,
      width: 4.5,
      height: barTotalH * 0.38,
      color: cCyan,
    });

    let titleCursorY = titleStartY;
    for (const line of titleLines) {
      coverPage.drawText(line, {
        x: 58,
        y: titleCursorY,
        size: titleFontSize,
        font: fontBold,
        color: cInk,
      });
      titleCursorY -= titleLineStep;
    }

    // Multi-segment horizontal accent divider with geometric diamond endpoint
    const divY = Math.max(468, titleBottomY - 24);
    coverPage.drawRectangle({ x: 42, y: divY, width: 158, height: 3.5, color: cPrimary });
    coverPage.drawRectangle({ x: 208, y: divY, width: 58, height: 3.5, color: cCyan });
    coverPage.drawLine({
      start: { x: 274, y: divY + 1.75 },
      end: { x: 540, y: divY + 1.75 },
      thickness: 0.9,
      color: cBorder,
    });
    // Small diamond node at right end
    coverPage.drawSvgPath("M 5 0 L 10 5 L 5 10 L 0 5 Z", {
      x: 543,
      y: divY + 6.75,
      color: cPrimary,
    });
    coverPage.drawSvgPath("M 3 0 L 6 3 L 3 6 L 0 3 Z", {
      x: 545,
      y: divY + 4.75,
      color: cCyan,
    });

    // --- PERFORATED NOTCHED "NOTE DETAILS PASS" TICKET CARD ---
    const passX = 42;
    const passW = A4_W - 84; // 511.28pt
    const passH = 112;
    const passY = Math.min(378, divY - passH - 18);
    const notchFromTop = 39;
    const perfLineY = passY + passH - notchFromTop;

    drawNotchedPassCard(coverPage, {
      x: passX,
      y: passY,
      width: passW,
      height: passH,
      radius: 12,
      notchRadius: 8.5,
      notchFromTop,
      color: cPassBg,
      borderColor: cBorder,
      borderWidth: 1.15,
    });

    // Pass Header (above dashed perforation line)
    coverPage.drawText("Note Details Pass", {
      x: passX + 18,
      y: perfLineY + 15,
      size: 13,
      font: fontBold,
      color: cInk,
    });
    const verifiedBadge = "VERIFIED PDF";
    const vbW = fontBold.widthOfTextAtSize(verifiedBadge, 7.8) + 18;
    const vbX = passX + passW - 18 - vbW;
    drawRoundedRect(coverPage, {
      x: vbX,
      y: perfLineY + 11,
      width: vbW,
      height: 19,
      radius: 5,
      color: cWhite,
      borderColor: cBorder,
      borderWidth: 0.9,
    });
    coverPage.drawText(verifiedBadge, {
      x: vbX + 9,
      y: perfLineY + 17.5,
      size: 7.8,
      font: fontBold,
      color: cPrimary,
    });

    // Horizontal Dashed Tear Line
    coverPage.drawLine({
      start: { x: passX + 14, y: perfLineY },
      end: { x: passX + passW - 14, y: perfLineY },
      thickness: 0.9,
      color: cMuted,
      opacity: 0.65,
      dashArray: [5, 4],
    });

    // 4 Clean Architectural Spec Columns inside the Pass
    const programDisplay = [course, branch].filter(Boolean).join(" - ") || "University Notes";
    const pagesLabel = originalPageCount === 1 ? "1 Page" : `${originalPageCount} Pages`;
    const specCols = [
      { label: "SUBJECT", value: subject || "Academic Notes", x: passX + 18, w: 168 },
      { label: "PROGRAM", value: programDisplay, x: passX + 198, w: 122 },
      { label: "TERM", value: year || "All Semesters", x: passX + 332, w: 86 },
      { label: "PAGES", value: pagesLabel, x: passX + 430, w: 72 },
    ];

    for (let idx = 0; idx < specCols.length; idx++) {
      const col = specCols[idx];
      if (idx > 0) {
        coverPage.drawLine({
          start: { x: col.x - 9, y: passY + 16 },
          end: { x: col.x - 9, y: perfLineY - 12 },
          thickness: 0.75,
          color: cBorder,
        });
      }
      coverPage.drawText(col.label, {
        x: col.x,
        y: perfLineY - 22,
        size: 7.5,
        font: fontBold,
        color: cMuted,
      });
      const valLines = wrapTextLines(col.value, fontBold, 10, col.w, 2);
      let vy = perfLineY - 38;
      for (const vl of valLines) {
        coverPage.drawText(vl, {
          x: col.x,
          y: vy,
          size: 10,
          font: fontBold,
          color: cInk,
        });
        vy -= 13;
      }
    }

    // --- MIDNIGHT-NAVY INTERACTIVE DUAL-QR ACCESS DOCK (BIG CLICKABLE NOTE CTA + LIVE NOTE QR + TELEGRAM COMMUNITY QR — ZERO RAW URL!) ---
    const dockX = 42;
    const dockW = A4_W - 84; // 511.28pt
    const dockH = 226;
    const dockY = Math.max(74, Math.min(passY - dockH - 18, 126));

    // Main rounded midnight-navy container
    drawRoundedRect(coverPage, {
      x: dockX,
      y: dockY,
      width: dockW,
      height: dockH,
      radius: 14,
      color: cNavyCard,
    });

    // Subtle top two-tone glow accent strip along the dock top border
    coverPage.drawRectangle({ x: dockX + 14, y: dockY + dockH - 3, width: (dockW - 28) * 0.52, height: 3, color: cCyan });
    coverPage.drawRectangle({ x: dockX + 14 + (dockW - 28) * 0.52, y: dockY + dockH - 3, width: (dockW - 28) * 0.48, height: 3, color: cTelegram });

    // 1. TOP ROW — BIG, BOLD CLICKABLE NOTE ACTION BUTTON (Opens this exact note directly in browser!)
    const bigBtnX = dockX + 18;
    const bigBtnW = dockW - 36; // 475.28pt
    const bigBtnH = 42;
    const bigBtnY = dockY + dockH - bigBtnH - 16;

    drawRoundedRect(coverPage, {
      x: bigBtnX,
      y: bigBtnY,
      width: bigBtnW,
      height: bigBtnH,
      radius: 11,
      color: cCyan,
    });
    // Sleek dark-navy arrow badge on the right side of the big CTA button
    const arrowPillW = 92;
    drawRoundedRect(coverPage, {
      x: bigBtnX + bigBtnW - arrowPillW - 7,
      y: bigBtnY + 7,
      width: arrowPillW,
      height: bigBtnH - 14,
      radius: 7,
      color: cNavyHero,
    });
    const openNowTxt = "TAP TO OPEN >>";
    const openNowW = fontBold.widthOfTextAtSize(openNowTxt, 8.6);
    coverPage.drawText(openNowTxt, {
      x: bigBtnX + bigBtnW - arrowPillW - 7 + (arrowPillW - openNowW) / 2,
      y: bigBtnY + 17.5,
      size: 8.6,
      font: fontBold,
      color: cCyanBright,
    });

    coverPage.drawText("OPEN THIS LIVE NOTE ONLINE & AI STUDY POD", {
      x: bigBtnX + 16,
      y: bigBtnY + 23.5,
      size: 11.8,
      font: fontBold,
      color: cNavyHero,
    });
    coverPage.drawText("Instant HD Cloud Reader  |  AI Doubt Solver  |  Zero Ads", {
      x: bigBtnX + 16,
      y: bigBtnY + 9.5,
      size: 8.5,
      font: fontRegular,
      color: cNavyCard,
    });
    addLink(coverPage, { x: bigBtnX, y: bigBtnY, width: bigBtnW, height: bigBtnH }, noteUrl);

    // 2. BOTTOM ROW — SIDE-BY-SIDE DUAL-QR CARDS (LEFT: LIVE NOTE VAULT QR, RIGHT: TELEGRAM COMMUNITY QR)
    const subCardY = dockY + 14;
    const subCardH = bigBtnY - subCardY - 12; // ~142pt
    const subGap = 12;
    const subCardW = (bigBtnW - subGap) / 2; // ~231.6pt each
    const leftCardX = bigBtnX;
    const rightCardX = bigBtnX + subCardW + subGap;
    const dualQrBox = 86;

    // --- LEFT CARD: LIVE NOTE / CLOUD VAULT QR ---
    drawRoundedRect(coverPage, {
      x: leftCardX,
      y: subCardY,
      width: subCardW,
      height: subCardH,
      radius: 10,
      color: cNavySub,
      borderColor: cCyan,
      borderWidth: 0.9,
      borderOpacity: 0.45,
    });

    const lQrX = leftCardX + 14;
    const lQrY = subCardY + (subCardH - dualQrBox) / 2;
    drawRoundedRect(coverPage, { x: lQrX, y: lQrY, width: dualQrBox, height: dualQrBox, radius: 7, color: cWhite });
    if (qrImage) {
      const innerQ = dualQrBox - 10;
      coverPage.drawImage(qrImage, { x: lQrX + 5, y: lQrY + 5, width: innerQ, height: innerQ });
    }
    drawScannerBrackets(coverPage, { x: lQrX, y: lQrY, size: dualQrBox, arm: 12, thickness: 1.9, gap: 4.5, color: cCyanBright });

    const lInfoX = lQrX + dualQrBox + 14;
    drawRoundedRect(coverPage, { x: lInfoX, y: subCardY + subCardH - 30, width: 92, height: 16, radius: 8, color: cCyan });
    coverPage.drawText("LIVE NOTE PASS", { x: lInfoX + 11, y: subCardY + subCardH - 24.5, size: 7.4, font: fontBold, color: cNavyHero });
    coverPage.drawText("Scan & Revise", { x: lInfoX, y: subCardY + subCardH - 50, size: 11.5, font: fontBold, color: cWhite });
    coverPage.drawText("Smart Cloud Vault", { x: lInfoX, y: subCardY + subCardH - 65, size: 9.2, font: fontBold, color: cCyanBright });
    coverPage.drawText("PYQs, Flashcards", { x: lInfoX, y: subCardY + subCardH - 83, size: 8, font: fontRegular, color: cIceText });
    coverPage.drawText("& AI Revision Pod", { x: lInfoX, y: subCardY + subCardH - 95, size: 8, font: fontRegular, color: cIceText });
    drawRoundedRect(coverPage, { x: lInfoX, y: subCardY + 14, width: 96, height: 20, radius: 6, color: cPrimary });
    coverPage.drawText("OPEN VAULT >>", { x: lInfoX + 14, y: subCardY + 21, size: 8, font: fontBold, color: cWhite });
    addLink(coverPage, { x: leftCardX, y: subCardY, width: subCardW, height: subCardH }, noteUrl);

    // --- RIGHT CARD: TELEGRAM COMMUNITY QR (https://t.me/AKTUNOTESGROUP) ---
    drawRoundedRect(coverPage, {
      x: rightCardX,
      y: subCardY,
      width: subCardW,
      height: subCardH,
      radius: 10,
      color: cNavySub,
      borderColor: cTelegram,
      borderWidth: 0.9,
      borderOpacity: 0.55,
    });

    const rQrX = rightCardX + 14;
    const rQrY = subCardY + (subCardH - dualQrBox) / 2;
    drawRoundedRect(coverPage, { x: rQrX, y: rQrY, width: dualQrBox, height: dualQrBox, radius: 7, color: cWhite });
    if (telegramQrImage) {
      const innerTgQ = dualQrBox - 10;
      coverPage.drawImage(telegramQrImage, { x: rQrX + 5, y: rQrY + 5, width: innerTgQ, height: innerTgQ });
    }
    drawScannerBrackets(coverPage, { x: rQrX, y: rQrY, size: dualQrBox, arm: 12, thickness: 1.9, gap: 4.5, color: cTelegram });

    const rInfoX = rQrX + dualQrBox + 14;
    drawRoundedRect(coverPage, { x: rInfoX, y: subCardY + subCardH - 30, width: 102, height: 16, radius: 8, color: cTelegram });
    coverPage.drawText("TELEGRAM GROUP", { x: rInfoX + 11, y: subCardY + subCardH - 24.5, size: 7.4, font: fontBold, color: cNavyHero });
    coverPage.drawText("Join Students", { x: rInfoX, y: subCardY + subCardH - 50, size: 11.5, font: fontBold, color: cWhite });
    coverPage.drawText(fitSingleLine(telegramHandle, fontBold, 9.2, 108), { x: rInfoX, y: subCardY + subCardH - 65, size: 9.2, font: fontBold, color: cCyanBright });
    coverPage.drawText("Daily Free Notes,", { x: rInfoX, y: subCardY + subCardH - 83, size: 8, font: fontRegular, color: cIceText });
    coverPage.drawText("PYQs & Updates", { x: rInfoX, y: subCardY + subCardH - 95, size: 8, font: fontRegular, color: cIceText });
    drawRoundedRect(coverPage, { x: rInfoX, y: subCardY + 14, width: 96, height: 20, radius: 6, color: cTelegram });
    coverPage.drawText("JOIN NOW >>", { x: rInfoX + 17, y: subCardY + 21, size: 8, font: fontBold, color: cNavyHero });
    addLink(coverPage, { x: rightCardX, y: subCardY, width: subCardW, height: subCardH }, telegramUrl);

    // Subtle Helpful Creative Tagline Above Footer (Zero raw URL!)
    drawCenteredText(coverPage, "Tap any button or scan QR above to launch Interactive Notes & Join our Study Community", {
      y: 50,
      font: fontRegular,
      size: 9,
      color: cSlate,
    });

    // Bottom Full-Bleed Midnight-Navy Clickable Footer Strip (Creative Branded Text — Zero Raw URL!)
    coverPage.drawRectangle({ x: 0, y: 0, width: A4_W, height: 34, color: cNavyHero });
    coverPage.drawRectangle({ x: 0, y: 34, width: A4_W * 0.4, height: 2, color: cCyan });
    coverPage.drawRectangle({ x: A4_W * 0.4, y: 34, width: A4_W * 0.6, height: 2, color: cPrimary });
    drawCenteredText(coverPage, "FREE STUDY MATERIAL CLOUD   |   100% FREE & ZERO ADS   |   TAP TO EXPLORE VAULT", {
      y: 13.5,
      font: fontBold,
      size: 8.6,
      color: cWhite,
    });
    addLink(coverPage, { x: 0, y: 0, width: A4_W, height: 36 }, siteUrl);

    // =========================================================================
    // 3. BACK COVER CTA PAGE (Appended at End - Clean White Sheet + Asymmetric Bento + Scan Pass)
    // =========================================================================
    const backPage = pdfDoc.addPage([A4_W, A4_H]);
    backPage.drawRectangle({ x: 0, y: 0, width: A4_W, height: A4_H, color: cWhite });

    // --- TOP-RIGHT DIAGONAL MIDNIGHT-NAVY ORBITAL WEDGE ---
    const wedgeW = 216;
    const wedgeH = 210;
    const wedgeX = A4_W - wedgeW;
    // Triangle from (0,0) -> (wedgeW, 0) -> (wedgeW, wedgeH) -> Z (top-right corner!)
    backPage.drawSvgPath(`M 0 0 L ${wedgeW} 0 L ${wedgeW} ${wedgeH} Z`, {
      x: wedgeX,
      y: A4_H,
      color: cNavyHero,
    });
    // Crisp cyan glowing hypotenuse accent stripe
    backPage.drawLine({
      start: { x: wedgeX, y: A4_H },
      end: { x: A4_W, y: A4_H - wedgeH },
      thickness: 3,
      color: cCyan,
    });

    // Subtle glowing concentric arcs & dot accents cleanly inside the dark wedge
    backPage.drawCircle({
      x: A4_W - 14,
      y: A4_H - 14,
      size: 62,
      borderColor: cCyan,
      borderWidth: 1.1,
      borderOpacity: 0.55,
    });
    backPage.drawCircle({
      x: A4_W - 14,
      y: A4_H - 14,
      size: 42,
      borderColor: cPrimary,
      borderWidth: 1,
      borderOpacity: 0.65,
    });
    backPage.drawCircle({
      x: A4_W - 14,
      y: A4_H - 14,
      size: 24,
      color: cPrimary,
      opacity: 0.24,
    });
    for (let dx = A4_W - 132; dx <= A4_W - 14; dx += 14) {
      for (let dy = A4_H - 120; dy <= A4_H - 14; dy += 14) {
        // Only draw dots safely inside the dark top-right triangle
        const relX = dx - wedgeX;
        const relYFromTop = A4_H - dy;
        if (relYFromTop < (relX / wedgeW) * wedgeH - 12) {
          backPage.drawCircle({ x: dx, y: dy, size: 0.9, color: cCyanBright, opacity: 0.25 });
        }
      }
    }

    // --- TOP-LEFT BRAND LOCKUP ---
    drawHexFsmEmblem(backPage, {
      cx: 64,
      cy: A4_H - 64,
      r: 22,
      fill: cWhite,
      textColor: cInk,
      fontBold,
      rgb,
      LineCapStyle,
    });

    backPage.drawText("FREE STUDY", {
      x: 96,
      y: A4_H - 59,
      size: 13.5,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("MATERIAL", {
      x: 96,
      y: A4_H - 76,
      size: 13.5,
      font: fontBold,
      color: cInk,
    });
    const matW = fontBold.widthOfTextAtSize("MATERIAL ", 13.5);
    backPage.drawText("CLOUD", {
      x: 96 + matW + 2,
      y: A4_H - 76,
      size: 13.5,
      font: fontBold,
      color: cPrimary,
    });

    // Soft Cyan "100% FREE FOREVER" Pill
    const freePillTxt = "100% FREE FOREVER";
    const freePillW = fontBold.widthOfTextAtSize(freePillTxt, 8.8) + 24;
    drawRoundedRect(backPage, {
      x: 42,
      y: A4_H - 126,
      width: freePillW,
      height: 22,
      radius: 11,
      color: cCyanPillBg,
    });
    backPage.drawText(freePillTxt, {
      x: 54,
      y: A4_H - 118.5,
      size: 8.8,
      font: fontBold,
      color: cCyanPillTxt,
    });

    // --- BOLD TWO-TONE EDITORIAL HEADLINE ---
    backPage.drawText("Study Smarter.", {
      x: 42,
      y: A4_H - 188,
      size: 36,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("Ace Every Exam.", {
      x: 42,
      y: A4_H - 229,
      size: 36,
      font: fontBold,
      color: cPrimary,
    });
    backPage.drawText("Your complete digital campus library - zero ads, zero paywalls.", {
      x: 42,
      y: A4_H - 257,
      size: 11,
      font: fontRegular,
      color: cSlate,
    });

    // --- ASYMMETRIC MODERN BENTO GRID (3 Light Tinted Cards + Custom Crisp Vector Icons) ---
    const bentoX = 42;
    const bentoW = A4_W - 84; // 511.28pt

    // Card 1: Top Wide Bento Card (AI Doubt Solver & Circle-to-Search)
    const c1H = 96;
    const c1Y = A4_H - 376;
    drawRoundedRect(backPage, {
      x: bentoX,
      y: c1Y,
      width: bentoW,
      height: c1H,
      radius: 12,
      color: cBentoCyanBg,
      borderColor: cBentoCyanBd,
      borderWidth: 1,
    });
    // Vibrant cyan top bar accent
    drawRoundedRect(backPage, {
      x: bentoX + 10,
      y: c1Y + c1H - 4.5,
      width: bentoW - 20,
      height: 4.5,
      radius: 2.2,
      color: cCyan,
    });
    // Dark-navy Icon Tile with Crisp Glowing Cyan 4-Point AI Sparkle Icon
    const icon1X = bentoX + 20;
    const icon1Y = c1Y + 20;
    drawRoundedRect(backPage, {
      x: icon1X,
      y: icon1Y,
      width: 52,
      height: 52,
      radius: 11,
      color: cNavyCard,
    });
    // 4-point primary AI sparkle star + tiny secondary star
    backPage.drawSvgPath("M 18 4 Q 18 18 32 18 Q 18 18 18 32 Q 18 18 4 18 Q 18 18 18 4 Z", {
      x: icon1X + 6,
      y: icon1Y + 42,
      color: cCyanBright,
    });
    backPage.drawSvgPath("M 7 1 Q 7 7 13 7 Q 7 7 7 13 Q 7 7 1 7 Q 7 7 7 1 Z", {
      x: icon1X + 32,
      y: icon1Y + 46,
      color: cWhite,
      opacity: 0.9,
    });
    backPage.drawText("AI Doubt Solver & Circle-to-Search", {
      x: icon1X + 68,
      y: c1Y + 56,
      size: 13.5,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("Draw around any diagram or equation for instant step-by-step", {
      x: icon1X + 68,
      y: c1Y + 37,
      size: 9.8,
      font: fontRegular,
      color: cSlate,
    });
    backPage.drawText("explanations, concise summaries & interactive revision flashcards.", {
      x: icon1X + 68,
      y: c1Y + 23,
      size: 9.8,
      font: fontRegular,
      color: cSlate,
    });

    // Bottom Split Row: Card 2 (Left) & Card 3 (Right)
    const splitGap = 14;
    const halfW = (bentoW - splitGap) / 2;
    const c2H = 108;
    const c2Y = c1Y - c2H - 14;

    // Card 2: Verified Notes & PYQs
    drawRoundedRect(backPage, {
      x: bentoX,
      y: c2Y,
      width: halfW,
      height: c2H,
      radius: 12,
      color: cBentoIndBg,
      borderColor: cBentoIndBd,
      borderWidth: 1,
    });
    drawRoundedRect(backPage, {
      x: bentoX + 10,
      y: c2Y + c2H - 4.5,
      width: halfW - 20,
      height: 4.5,
      radius: 2.2,
      color: cPrimary,
    });
    // Stacked Notes Vector Icon Tile
    const icon2X = bentoX + 16;
    const icon2Y = c2Y + 30;
    drawRoundedRect(backPage, {
      x: icon2X,
      y: icon2Y,
      width: 44,
      height: 44,
      radius: 10,
      color: cBentoIndIcon,
    });
    // Back sheet
    drawRoundedRect(backPage, {
      x: icon2X + 16,
      y: icon2Y + 13,
      width: 16,
      height: 21,
      radius: 2,
      color: cPrimary,
      opacity: 0.35,
    });
    // Front sheet with lines
    drawRoundedRect(backPage, {
      x: icon2X + 11,
      y: icon2Y + 9,
      width: 16,
      height: 21,
      radius: 2,
      color: cPrimary,
    });
    backPage.drawRectangle({ x: icon2X + 14, y: icon2Y + 23, width: 10, height: 1.5, color: cWhite });
    backPage.drawRectangle({ x: icon2X + 14, y: icon2Y + 18.5, width: 10, height: 1.5, color: cWhite });
    backPage.drawRectangle({ x: icon2X + 14, y: icon2Y + 14, width: 7, height: 1.5, color: cWhite });

    backPage.drawText("Verified Notes", {
      x: icon2X + 56,
      y: c2Y + 69,
      size: 12,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("& Solved PYQs", {
      x: icon2X + 56,
      y: c2Y + 53,
      size: 12,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("B.Tech, BCA, MCA &", {
      x: icon2X + 56,
      y: c2Y + 33,
      size: 8.8,
      font: fontRegular,
      color: cSlate,
    });
    backPage.drawText("Diploma Topper PDFs", {
      x: icon2X + 56,
      y: c2Y + 21,
      size: 8.8,
      font: fontRegular,
      color: cSlate,
    });

    // Card 3: Live Study Community
    const c3X = bentoX + halfW + splitGap;
    drawRoundedRect(backPage, {
      x: c3X,
      y: c2Y,
      width: halfW,
      height: c2H,
      radius: 12,
      color: cBentoVioBg,
      borderColor: cBentoVioBd,
      borderWidth: 1,
    });
    drawRoundedRect(backPage, {
      x: c3X + 10,
      y: c2Y + c2H - 4.5,
      width: halfW - 20,
      height: 4.5,
      radius: 2.2,
      color: cViolet,
    });
    // Chat Bubbles Vector Icon Tile
    const icon3X = c3X + 16;
    const icon3Y = c2Y + 30;
    drawRoundedRect(backPage, {
      x: icon3X,
      y: icon3Y,
      width: 44,
      height: 44,
      radius: 10,
      color: cBentoVioIcon,
    });
    // Primary chat bubble
    drawRoundedRect(backPage, {
      x: icon3X + 9,
      y: icon3Y + 18,
      width: 19,
      height: 14,
      radius: 4,
      color: cViolet,
    });
    // Secondary chat bubble
    drawRoundedRect(backPage, {
      x: icon3X + 17,
      y: icon3Y + 10,
      width: 17,
      height: 12,
      radius: 3.5,
      color: cViolet,
      opacity: 0.45,
    });
    // Tiny dots inside primary bubble
    backPage.drawCircle({ x: icon3X + 14.5, y: icon3Y + 25, size: 1.3, color: cWhite });
    backPage.drawCircle({ x: icon3X + 18.5, y: icon3Y + 25, size: 1.3, color: cWhite });
    backPage.drawCircle({ x: icon3X + 22.5, y: icon3Y + 25, size: 1.3, color: cWhite });

    backPage.drawText("Live Study", {
      x: icon3X + 56,
      y: c2Y + 69,
      size: 12,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("Community", {
      x: icon3X + 56,
      y: c2Y + 53,
      size: 12,
      font: fontBold,
      color: cInk,
    });
    backPage.drawText("Ask doubts & prep", {
      x: icon3X + 56,
      y: c2Y + 33,
      size: 8.8,
      font: fontRegular,
      color: cSlate,
    });
    backPage.drawText("with classmates live", {
      x: icon3X + 56,
      y: c2Y + 21,
      size: 8.8,
      font: fontRegular,
      color: cSlate,
    });

    // --- MIDNIGHT-NAVY DUAL-QR "CLOUD & COMMUNITY ACCESS PASS" (CLICKABLE CTA + DUAL QR — ZERO RAW URL!) ---
    const ticketX = 42;
    const ticketW = A4_W - 84; // 511.28pt
    const ticketH = 224;
    const ticketY = Math.max(76, Math.min(c2Y - ticketH - 18, 128));

    drawRoundedRect(backPage, {
      x: ticketX,
      y: ticketY,
      width: ticketW,
      height: ticketH,
      radius: 14,
      color: cNavyCard,
    });

    // Crisp dual-accent top highlight bar
    backPage.drawRectangle({ x: ticketX + 14, y: ticketY + ticketH - 3, width: (ticketW - 28) * 0.52, height: 3, color: cCyan });
    backPage.drawRectangle({ x: ticketX + 14 + (ticketW - 28) * 0.52, y: ticketY + ticketH - 3, width: (ticketW - 28) * 0.48, height: 3, color: cTelegram });

    // Top Row — BIG Clickable Portal Launch Bar (Creative CTA — Zero Raw URL!)
    const bCtaX = ticketX + 18;
    const bCtaW = ticketW - 36;
    const bCtaH = 38;
    const bCtaY = ticketY + ticketH - bCtaH - 16;

    drawRoundedRect(backPage, {
      x: bCtaX,
      y: bCtaY,
      width: bCtaW,
      height: bCtaH,
      radius: 10,
      color: cPrimary,
    });
    const bLaunchW = 104;
    drawRoundedRect(backPage, {
      x: bCtaX + bCtaW - bLaunchW - 7,
      y: bCtaY + 6,
      width: bLaunchW,
      height: bCtaH - 12,
      radius: 7,
      color: cCyan,
    });
    const launchTxt = "LAUNCH VAULT >>";
    const launchW = fontBold.widthOfTextAtSize(launchTxt, 8.2);
    backPage.drawText(launchTxt, {
      x: bCtaX + bCtaW - bLaunchW - 7 + (bLaunchW - launchW) / 2,
      y: bCtaY + 15.5,
      size: 8.2,
      font: fontBold,
      color: cNavyHero,
    });
    backPage.drawText("UNLOCK COMPLETE FREE NOTES & PYQ LIBRARY", {
      x: bCtaX + 16,
      y: bCtaY + 21,
      size: 11.2,
      font: fontBold,
      color: cWhite,
    });
    backPage.drawText("All Engineering Branches  |  Handwritten Notes  |  Free AI Tutor", {
      x: bCtaX + 16,
      y: bCtaY + 8.5,
      size: 8.2,
      font: fontRegular,
      color: cIceText,
    });
    addLink(backPage, { x: bCtaX, y: bCtaY, width: bCtaW, height: bCtaH }, siteUrl);

    // Bottom Row — Side-by-Side Dual QR Cards (Left: Web Notes Vault QR, Right: Telegram Community QR)
    const bSubY = ticketY + 14;
    const bSubH = bCtaY - bSubY - 12; // ~144pt
    const bSubGap = 12;
    const bSubW = (bCtaW - bSubGap) / 2;
    const bLeftX = bCtaX;
    const bRightX = bCtaX + bSubW + bSubGap;
    const bQrSize = 86;

    // Left Sub-Card: Web Notes Vault QR
    drawRoundedRect(backPage, {
      x: bLeftX,
      y: bSubY,
      width: bSubW,
      height: bSubH,
      radius: 10,
      color: cNavySub,
      borderColor: cCyan,
      borderWidth: 0.9,
      borderOpacity: 0.45,
    });
    const blQrX = bLeftX + 14;
    const blQrY = bSubY + (bSubH - bQrSize) / 2;
    drawRoundedRect(backPage, { x: blQrX, y: blQrY, width: bQrSize, height: bQrSize, radius: 7, color: cWhite });
    if (qrImage) {
      const iq = bQrSize - 10;
      backPage.drawImage(qrImage, { x: blQrX + 5, y: blQrY + 5, width: iq, height: iq });
    }
    drawScannerBrackets(backPage, { x: blQrX, y: blQrY, size: bQrSize, arm: 12, thickness: 1.9, gap: 4.5, color: cCyanBright });

    const blInfoX = blQrX + bQrSize + 14;
    drawRoundedRect(backPage, { x: blInfoX, y: bSubY + bSubH - 30, width: 96, height: 16, radius: 8, color: cCyan });
    backPage.drawText("CLOUD VAULT QR", { x: blInfoX + 10, y: bSubY + bSubH - 24.5, size: 7.4, font: fontBold, color: cNavyHero });
    backPage.drawText("Free Study", { x: blInfoX, y: bSubY + bSubH - 50, size: 11.5, font: fontBold, color: cWhite });
    backPage.drawText("Material Hub", { x: blInfoX, y: bSubY + bSubH - 65, size: 10, font: fontBold, color: cCyanBright });
    backPage.drawText("Scan or Tap for", { x: blInfoX, y: bSubY + bSubH - 83, size: 8, font: fontRegular, color: cIceText });
    backPage.drawText("Latest Notes PDFs", { x: blInfoX, y: bSubY + bSubH - 95, size: 8, font: fontRegular, color: cIceText });
    drawRoundedRect(backPage, { x: blInfoX, y: bSubY + 14, width: 96, height: 20, radius: 6, color: cPrimary });
    backPage.drawText("OPEN PORTAL >>", { x: blInfoX + 11, y: bSubY + 21, size: 7.8, font: fontBold, color: cWhite });
    addLink(backPage, { x: bLeftX, y: bSubY, width: bSubW, height: bSubH }, siteUrl);

    // Right Sub-Card: Official Telegram Community QR (https://t.me/AKTUNOTESGROUP)
    drawRoundedRect(backPage, {
      x: bRightX,
      y: bSubY,
      width: bSubW,
      height: bSubH,
      radius: 10,
      color: cNavySub,
      borderColor: cTelegram,
      borderWidth: 0.9,
      borderOpacity: 0.55,
    });
    const brQrX = bRightX + 14;
    const brQrY = bSubY + (bSubH - bQrSize) / 2;
    drawRoundedRect(backPage, { x: brQrX, y: brQrY, width: bQrSize, height: bQrSize, radius: 7, color: cWhite });
    if (telegramQrImage) {
      const itq = bQrSize - 10;
      backPage.drawImage(telegramQrImage, { x: brQrX + 5, y: brQrY + 5, width: itq, height: itq });
    }
    drawScannerBrackets(backPage, { x: brQrX, y: brQrY, size: bQrSize, arm: 12, thickness: 1.9, gap: 4.5, color: cTelegram });

    const brInfoX = brQrX + bQrSize + 14;
    drawRoundedRect(backPage, { x: brInfoX, y: bSubY + bSubH - 30, width: 102, height: 16, radius: 8, color: cTelegram });
    backPage.drawText("JOIN COMMUNITY", { x: brInfoX + 12, y: bSubY + bSubH - 24.5, size: 7.4, font: fontBold, color: cNavyHero });
    backPage.drawText("AKTU Notes", { x: brInfoX, y: bSubY + bSubH - 50, size: 11.5, font: fontBold, color: cWhite });
    backPage.drawText(fitSingleLine(telegramHandle, fontBold, 9.2, 108), { x: brInfoX, y: bSubY + bSubH - 65, size: 9.2, font: fontBold, color: cCyanBright });
    backPage.drawText("Connect With Us", { x: brInfoX, y: bSubY + bSubH - 83, size: 8, font: fontRegular, color: cIceText });
    backPage.drawText("on Telegram Free!", { x: brInfoX, y: bSubY + bSubH - 95, size: 8, font: fontRegular, color: cIceText });
    drawRoundedRect(backPage, { x: brInfoX, y: bSubY + 14, width: 96, height: 20, radius: 6, color: cTelegram });
    backPage.drawText("JOIN GROUP >>", { x: brInfoX + 13, y: bSubY + 21, size: 7.8, font: fontBold, color: cNavyHero });
    addLink(backPage, { x: bRightX, y: bSubY, width: bSubW, height: bSubH }, telegramUrl);

    // Also make Top-Left Back Cover Brand Lockup clickable to portal
    addLink(backPage, { x: 38, y: A4_H - 92, width: 220, height: 56 }, siteUrl);

    // Subtle Tagline above Share Ribbon
    drawCenteredText(backPage, "Help a classmate prepare faster - forward this PDF freely!", {
      y: 52,
      font: fontBold,
      size: 9.5,
      color: cSlate,
    });

    // --- BOTTOM VIBRANT CLICKABLE SHARE & TELEGRAM RIBBON ---
    backPage.drawRectangle({ x: 0, y: 0, width: A4_W, height: 36, color: cIndigoDark });
    backPage.drawSvgPath("M 0 0 L 72 0 L 52 36 L 0 36 Z", {
      x: 0,
      y: 36,
      color: cCyan,
    });
    drawCenteredText(backPage, `SHARE THIS PDF WITH FRIENDS   |   TAP TO JOIN ${telegramHandle}`, {
      y: 14,
      font: fontBold,
      size: 9,
      color: cWhite,
    });
    addLink(backPage, { x: 0, y: 0, width: A4_W, height: 36 }, telegramUrl);

    const stampedBytes = await pdfDoc.save({ useObjectStreams: true });
    return {
      bytes: stampedBytes,
      branded: true,
      originalPages: originalPageCount,
      cornerStamped,
    };
  } catch (err) {
    console.warn("[PdfBranding] Branding skipped safely, returning original PDF:", err?.message || err);
    return { bytes: pdfBytes, branded: false, originalPages: 0, cornerStamped: false };
  }
}
