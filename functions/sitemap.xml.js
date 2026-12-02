/**
 * Cloudflare Pages Edge Function: Ultra-Fast XML Sitemap Proxy (/sitemap.xml)
 * - Serves Edge-cached live XML in <15ms whenever warm.
 * - On cold PoPs (e.g., Googlebot US Mountain View), races the 3 Render origins with a strict 1.8s ceiling
 *   so Google's Sitemap Fetcher NEVER times out on Render cold starts.
 * - If Render is cold (>1.8s), immediately serves the clean static CDN snapshot (/sitemap-static.xml)
 *   and asynchronously refreshes Edge Cache via context.waitUntil().
 */

const BACKEND_ORIGINS = [
  "https://freestudymaterial1.onrender.com",
  "https://freestudymaterial2.onrender.com",
  "https://freestudymaterial.onrender.com",
];

function normalizeXml(raw) {
  return String(raw || "")
    .replace(/^\uFEFF/, "")
    .trim();
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = (request.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const url = new URL(request.url);
  const edgeCache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`${url.origin}/sitemap.xml`, { method: "GET" });

  const buildXmlResponse = (xml, cacheControl) => {
    const cleanXml = normalizeXml(xml);
    const bytes = new TextEncoder().encode(cleanXml);
    const headers = {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": cacheControl,
      "Last-Modified": new Date().toUTCString(),
      "X-Content-Type-Options": "nosniff",
    };
    return new Response(method === "HEAD" ? null : bytes, { status: 200, headers });
  };

  // 1. Instant Edge Cache Hit (<15ms)
  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        if (method === "HEAD") {
          return new Response(null, { status: 200, headers: hit.headers });
        }
        return hit;
      }
    } catch (_) {}
  }

  const fetchOriginSitemap = async (origin, timeoutMs) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${origin}/sitemap.xml`, {
        method: "GET",
        headers: {
          "X-Forwarded-Host": url.host,
          "X-Forwarded-Proto": "https",
          Accept: "application/xml, text/xml, */*",
        },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = normalizeXml(await res.text());
      if (!xml.startsWith("<?xml") || !xml.includes("<urlset") || !xml.includes("</urlset>")) {
        throw new Error("Invalid sitemap XML");
      }
      return xml;
    } finally {
      clearTimeout(timer);
    }
  };

  const cacheLiveXml = (xml) => {
    if (!edgeCache) return;
    const cleanXml = normalizeXml(xml);
    const bytes = new TextEncoder().encode(cleanXml);
    const cacheableRes = new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400",
        "Last-Modified": new Date().toUTCString(),
        "X-Content-Type-Options": "nosniff",
      },
    });
    const p = edgeCache.put(cacheKey, cacheableRes).catch(() => {});
    if (typeof context.waitUntil === "function") context.waitUntil(p);
  };

  // 2. Fast Live Race (1.8s strict ceiling — fast enough that Googlebot never stalls on sleeping Render nodes)
  try {
    const xml = await Promise.any(BACKEND_ORIGINS.map((origin) => fetchOriginSitemap(origin, 1800)));
    cacheLiveXml(xml);
    return buildXmlResponse(xml, "public, max-age=1800, s-maxage=3600, stale-while-revalidate=86400");
  } catch (_) {
    // Warm Edge Cache asynchronously in the background so the very next crawl gets fresh live XML in <15ms
    if (edgeCache && typeof context.waitUntil === "function") {
      context.waitUntil(
        Promise.any(BACKEND_ORIGINS.map((origin) => fetchOriginSitemap(origin, 8000)))
          .then((liveXml) => cacheLiveXml(liveXml))
          .catch(() => {})
      );
    }
  }

  // 3. Zero-Latency Static CDN Snapshot Fallback (all 128+ URLs straight from Cloudflare Pages Assets)
  if (env && env.ASSETS) {
    try {
      const staticRes = await env.ASSETS.fetch(new Request(`${url.origin}/sitemap-static.xml`, { method: "GET" }));
      if (staticRes && staticRes.ok) {
        const staticXml = normalizeXml(await staticRes.text());
        if (staticXml.includes("<urlset") && staticXml.includes("</urlset>")) {
          return buildXmlResponse(staticXml, "public, max-age=600, s-maxage=600");
        }
      }
    } catch (_) {}
  }

  // 4. Final Emergency Minimal Sitemap
  const today = new Date().toISOString().split("T")[0];
  const fallbackXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${url.origin}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    `  <url><loc>${url.origin}/notes</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.95</priority></url>`,
    `  <url><loc>${url.origin}/notices</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.85</priority></url>`,
    `  <url><loc>${url.origin}/branch/CSE</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.85</priority></url>`,
    `  <url><loc>${url.origin}/branch/IT</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.85</priority></url>`,
    `  <url><loc>${url.origin}/branch/ECE</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.85</priority></url>`,
    `  <url><loc>${url.origin}/branch/ME</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.85</priority></url>`,
    "</urlset>",
  ].join("\n");

  return buildXmlResponse(fallbackXml, "public, max-age=300, s-maxage=300");
}
