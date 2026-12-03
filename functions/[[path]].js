/**
 * Cloudflare Pages Hybrid Router (Static Landing '/' + SPA Multi-Page App '/app/' + Edge Google SEO Injection)
 * - Serves Edge-enriched LearningResource JSON-LD, Open Graph, Canonical & Crawler Summary for /note/:id and /branch/:slug
 * - Prevents Cloudflare Pages Pretty-URLs 308 redirect loops that occur with wildcard _redirects -> *.html.
 */

const BACKEND_ORIGINS = [
  "https://freestudymaterial.onrender.com",
  "https://freestudymaterial1.onrender.com",
  "https://freestudymaterial2.onrender.com",
];

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function fetchPublicNoteMetaFromOrigin(noteId, timeoutMs = 1500) {
  const fetchFromOne = async (origin) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${origin}/api/notes/${encodeURIComponent(noteId)}/public-meta`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json?.success || !json?.note) throw new Error("Missing meta");
      return json.note;
    } finally {
      clearTimeout(timer);
    }
  };
  return Promise.any(BACKEND_ORIGINS.map((o) => fetchFromOne(o)));
}

function injectSeoIntoAppHtml(baseHtml, { title, extraMetaHtml, crawlerBodyHtml }) {
  let html = String(baseHtml || "");
  html = html.replace(/<link\s+rel="canonical"[^>]*>/gi, "");
  html = html.replace(/<meta\s+name="(?:description|robots)"[^>]*>/gi, "");
  html = html.replace(/<meta\s+property="og:[^"]+"[^>]*>/gi, "");
  html = html.replace(/<meta\s+name="twitter:[^"]+"[^>]*>/gi, "");
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>${extraMetaHtml}`);
  if (crawlerBodyHtml) {
    html = html.replace(/<div\s+id="root">\s*<\/div>/i, `<div id="root">${crawlerBodyHtml}</div>`);
  }
  return html;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;

  // 0. Serve Google Search Console verification file directly (200 OK, avoids Pages Pretty-URL 308 strip on .html)
  if (pathname === "/googled76ca012d3d130b8.html") {
    return new Response("google-site-verification: googled76ca012d3d130b8.html", {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  // 1. Always serve static landing page ('/') and real static assets directly via Pages CDN
  const isStaticFile =
    pathname === "/" ||
    pathname === "/index.html" ||
    pathname === "/app" ||
    pathname === "/app/" ||
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/tesseract/") ||
    /\.(?:js|mjs|css|map|png|jpg|jpeg|webp|gif|svg|ico|woff2?|ttf|json|xml|txt|wasm|gz)$/i.test(pathname);

  if (isStaticFile) {
    return context.next();
  }

  // 1.5 Dedicated Multi-Page Admin Studio Portal (/admin & /admin/* -> dist/admin/index.html, 200 OK, noindex)
  if (
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    !/\.(?:js|mjs|css|map|png|jpg|jpeg|webp|gif|svg|ico|woff2?|ttf|json|xml|txt|wasm|gz)$/i.test(pathname)
  ) {
    const adminAssetUrl = new URL("/admin/", url.origin);
    const adminRes = await env.ASSETS.fetch(
      new Request(adminAssetUrl.toString(), {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: request.headers,
      })
    );
    const adminHeaders = new Headers(adminRes.headers);
    adminHeaders.set("Cache-Control", "no-cache, no-store, must-revalidate");
    adminHeaders.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return new Response(adminRes.body, {
      status: 200,
      headers: adminHeaders,
    });
  }

  const noteMatch = pathname.match(/^\/note\/([^/]+)\/?$/i);
  const branchMatch = pathname.match(/^\/branch\/([^/]+)\/?$/i);
  const noteIdParam = (noteMatch?.[1] || url.searchParams.get("note") || url.searchParams.get("noteId") || "").trim();
  const branchSlug = branchMatch ? decodeURIComponent(branchMatch[1]).trim() : "";

  // 2. Edge-Cached Dynamic SEO Injection for /note/:id and /branch/:slug landing pages
  const isGetOrHead = request.method === "GET" || request.method === "HEAD";
  const edgeCache = typeof caches !== "undefined" ? caches.default : null;
  if (isGetOrHead && (noteIdParam || branchSlug)) {
    const seoCacheUrl = noteIdParam
      ? `${url.origin}/__seo/note/${encodeURIComponent(noteIdParam)}`
      : `${url.origin}/__seo/branch/${encodeURIComponent(branchSlug.toUpperCase())}`;
    const seoCacheKey = new Request(seoCacheUrl, { method: "GET" });

    if (edgeCache) {
      try {
        const cachedSeo = await edgeCache.match(seoCacheKey);
        if (cachedSeo) {
          return request.method === "HEAD"
            ? new Response(null, { status: 200, headers: cachedSeo.headers })
            : cachedSeo;
        }
      } catch (_) {}
    }

    try {
      const appAssetUrl = new URL("/app/", url.origin);
      const [assetRes, noteMeta] = await Promise.all([
        env.ASSETS.fetch(new Request(appAssetUrl.toString(), { method: "GET", headers: request.headers })),
        noteIdParam ? fetchPublicNoteMetaFromOrigin(noteIdParam, 1500).catch(() => null) : Promise.resolve(null),
      ]);

      const baseHtml = await assetRes.text();
      let title = "Free Study Material — Academic Cloud & Notes Vault";
      let extraMetaHtml = "";
      let crawlerBodyHtml = "";

      if (noteIdParam && noteMeta) {
        const canonicalUrl = `${url.origin}/note/${encodeURIComponent(noteIdParam)}`;
        const ogImage = `${url.origin}/api/notes/${encodeURIComponent(noteMeta.id || noteIdParam)}/og-image.png`;
        const desc = noteMeta.description
          ? `${noteMeta.description} (${[noteMeta.course, noteMeta.branch, noteMeta.subject, noteMeta.sizeLabel].filter(Boolean).join(" • ")})`.slice(0, 300)
          : `${[noteMeta.course, noteMeta.branch, noteMeta.subject, noteMeta.semester || noteMeta.year, noteMeta.college, noteMeta.sizeLabel].filter(Boolean).join(" • ")} | Verified study notes, PYQs & flashcards — read online or download free on Free Study Material.`;
        title = `${escapeHtml(noteMeta.title)} — ${escapeHtml(noteMeta.subject)} | Free Study Material`;

        const ldGraph = {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": ["LearningResource", "DigitalDocument"],
              "@id": `${canonicalUrl}#resource`,
              name: noteMeta.title,
              headline: noteMeta.title,
              description: desc,
              url: canonicalUrl,
              image: ogImage,
              thumbnailUrl: ogImage,
              encodingFormat: "application/pdf",
              learningResourceType: noteMeta.category || "Lecture Notes",
              educationalLevel: [noteMeta.course, noteMeta.semester || noteMeta.year].filter(Boolean).join(" - ") || "University",
              about: { "@type": "Thing", name: noteMeta.subject || noteMeta.branch || "Engineering" },
              keywords: [noteMeta.subject, noteMeta.course, noteMeta.branch, noteMeta.category, ...(Array.isArray(noteMeta.tags) ? noteMeta.tags : [])].filter(Boolean).join(", "),
              inLanguage: "en",
              isAccessibleForFree: true,
              ...(noteMeta.createdAt ? { datePublished: noteMeta.createdAt } : {}),
              ...(noteMeta.updatedAt ? { dateModified: noteMeta.updatedAt } : {}),
              ...(noteMeta.uploaderName ? { author: { "@type": "Person", name: noteMeta.uploaderName } } : {}),
              provider: { "@type": "EducationalOrganization", name: "Free Study Material", url: url.origin },
              interactionStatistic: [
                { "@type": "InteractionCounter", interactionType: { "@type": "DownloadAction" }, userInteractionCount: Number(noteMeta.downloads || 0) },
                { "@type": "InteractionCounter", interactionType: { "@type": "ViewAction" }, userInteractionCount: Number(noteMeta.views || 0) },
              ],
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "Home", item: `${url.origin}/` },
                { "@type": "ListItem", position: 2, name: "Notes Vault", item: `${url.origin}/notes` },
                { "@type": "ListItem", position: 3, name: noteMeta.title, item: canonicalUrl },
              ],
            },
          ],
        };

        extraMetaHtml =
          `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />` +
          `<meta name="description" content="${escapeHtml(desc)}" />` +
          `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />` +
          `<meta property="og:type" content="article" />` +
          `<meta property="og:site_name" content="Free Study Material Vault" />` +
          `<meta property="og:title" content="${title}" />` +
          `<meta property="og:description" content="${escapeHtml(desc)}" />` +
          `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />` +
          `<meta property="og:image" content="${escapeHtml(ogImage)}" />` +
          `<meta property="og:image:width" content="1200" />` +
          `<meta property="og:image:height" content="630" />` +
          `<meta name="twitter:card" content="summary_large_image" />` +
          `<meta name="twitter:title" content="${title}" />` +
          `<meta name="twitter:description" content="${escapeHtml(desc)}" />` +
          `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />` +
          `<script type="application/ld+json">${JSON.stringify(ldGraph).replace(/</g, "\\u003c")}</script>`;

        crawlerBodyHtml = `<main id="fsm-seo-ssr" style="max-width:780px;margin:32px auto;padding:20px;font-family:system-ui,sans-serif"><h1>${escapeHtml(noteMeta.title)}</h1><p><strong>Subject:</strong> ${escapeHtml(noteMeta.subject)} | <strong>Course:</strong> ${escapeHtml(noteMeta.course)} | <strong>Branch:</strong> ${escapeHtml(noteMeta.branch)}</p><p>${escapeHtml(desc)}</p></main>`;
      } else if (branchSlug) {
        const cleanBranch = escapeHtml(branchSlug.toUpperCase());
        const canonicalUrl = `${url.origin}/branch/${encodeURIComponent(branchSlug.toUpperCase())}`;
        const desc = `Download & read free ${cleanBranch} engineering study notes, handwritten lectures, and previous year question papers on Free Study Material.`;
        title = `${cleanBranch} Study Notes & PYQs — Free Study Material`;
        extraMetaHtml =
          `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />` +
          `<meta name="description" content="${escapeHtml(desc)}" />` +
          `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />` +
          `<meta property="og:title" content="${title}" />` +
          `<meta property="og:description" content="${escapeHtml(desc)}" />` +
          `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />` +
          `<script type="application/ld+json">${JSON.stringify({
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            name: `${branchSlug.toUpperCase()} Study Notes & PYQs`,
            description: desc,
            url: canonicalUrl,
          }).replace(/</g, "\\u003c")}</script>`;
        crawlerBodyHtml = `<main id="fsm-seo-ssr" style="max-width:780px;margin:32px auto;padding:20px;font-family:system-ui,sans-serif"><h1>${title}</h1><p>${escapeHtml(desc)}</p></main>`;
      }

      if (extraMetaHtml) {
        const enrichedHtml = injectSeoIntoAppHtml(baseHtml, { title, extraMetaHtml, crawlerBodyHtml });
        const seoHeaders = new Headers({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=120, s-maxage=600, stale-while-revalidate=3600",
        });
        const seoRes = new Response(request.method === "HEAD" ? null : enrichedHtml, { status: 200, headers: seoHeaders });
        if (edgeCache && request.method === "GET") {
          const cacheCopy = new Response(enrichedHtml, { status: 200, headers: seoHeaders });
          const p = edgeCache.put(seoCacheKey, cacheCopy).catch(() => {});
          if (typeof context.waitUntil === "function") context.waitUntil(p);
        }
        return seoRes;
      }
    } catch (_) {}
  }

  // 3. For SPA multi-page routes (/notes, /branch/*, /note/*, /notices, /chat, /help, /vault):
  // Fetch /app/ (dist/app/index.html) directly from Pages ASSETS binding -> returns 200 OK with ZERO 308 redirect!
  const appAssetUrl = new URL("/app/", url.origin);
  const assetRes = await env.ASSETS.fetch(
    new Request(appAssetUrl.toString(), {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: request.headers,
    })
  );

  const headers = new Headers(assetRes.headers);
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  return new Response(assetRes.body, {
    status: 200,
    headers,
  });
}
