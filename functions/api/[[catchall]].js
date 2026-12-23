/**
 * Cloudflare Pages Edge Function: Zero-Lag Universal API Proxy & Intelligent Load Balancer
 * Handles GET, POST, PUT, DELETE, OPTIONS, PATCH for /api/* without 405 errors.
 * Multi-Origin Failover with 60s dynamic health circuit-breaker and sub-second failover.
 */

const BACKEND_ORIGINS = [
  "https://freestudymaterial.onrender.com",   // Primary Node #1
  "https://freestudymaterial1.onrender.com",  // Backup Node #2
  "https://freestudymaterial2.onrender.com",  // Backup Node #3
];

// Circuit Breaker: Cache unhealthy origins for 60s to avoid 2-5s retry lag on dead backends
const unhealthyOrigins = new Map();
const UNHEALTHY_COOLDOWN_MS = 60000;

// Route-Scoped Stale-Node Cache: Remember routes returning 404/outdated-schema on a lagging node
// for 2 minutes so newer admin endpoints failover in 0ms without poisoning that node for other routes
const staleRouteOrigins = new Map();
const STALE_ROUTE_COOLDOWN_MS = 120000;

function markRouteStale(origin, method, pathname) {
  if (staleRouteOrigins.size > 500) {
    staleRouteOrigins.clear();
  }
  staleRouteOrigins.set(`${origin}|${method}|${pathname}`, Date.now() + STALE_ROUTE_COOLDOWN_MS);
}

function isRouteStale(origin, method, pathname, now) {
  const exp = staleRouteOrigins.get(`${origin}|${method}|${pathname}`) || 0;
  return exp > now;
}

function fnv1aHash(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rotateArray(arr, offset) {
  if (!arr || arr.length <= 1) return arr;
  const idx = ((offset % arr.length) + arr.length) % arr.length;
  return idx === 0 ? arr : [...arr.slice(idx), ...arr.slice(0, idx)];
}

const TRUSTED_ORIGINS = new Set([
  "https://freestudymaterial.pages.dev",
  "https://freestudymaterial.onrender.com",
  "https://freestudymaterial1.onrender.com",
  "https://freestudymaterial2.onrender.com",
  "https://fsm-edge.jnplotus.workers.dev",
]);

function isTrustedOrigin(origin) {
  if (!origin || origin === "null") return false;
  if (TRUSTED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "freestudymaterial.pages.dev" ||
      host === "freestudymaterial.onrender.com" ||
      host === "freestudymaterial1.onrender.com" ||
      host === "freestudymaterial2.onrender.com" ||
      host === "fsm-edge.jnplotus.workers.dev" ||
      host === "localhost" ||
      host === "127.0.0.1"
    ) {
      return true;
    }
  } catch (_) {}
  return false;
}

/**
 * Detects intentional HTTP 503 Maintenance Mode responses so Cloudflare NEVER treats
 * maintenance lockdown as a dead server or fails over to another cluster node!
 */
async function isMaintenanceLockResponse(res) {
  if (!res || res.status !== 503) return false;
  if (res.headers.get("x-fsm-maintenance") === "1" || res.headers.get("x-maintenance-mode") === "active") {
    return true;
  }
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    try {
      const data = await res.clone().json();
      if (data && (data.maintenance === true || data.maintenanceMode === true)) {
        return true;
      }
    } catch (_) {}
  }
  return false;
}

function timingSafeStringEqual(a, b) {
  if (!a || !b || typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorizedCatalogPurge(request, env) {
  const configuredSecret = (env?.CF_WORKER_SECRET || "").trim();
  const providedSecret = (
    request.headers.get("X-Worker-Secret") ||
    request.headers.get("X-Worker-Signature") ||
    ""
  ).trim();
  const auth = (request.headers.get("Authorization") || "").trim();
  const cookie = request.headers.get("Cookie") || "";
  const hasJwtBearer = /^Bearer\s+[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(auth);
  const hasSessionCookie = /(?:^|;\s*)(?:fsm_token|fsm_admin_token|admin_token|token|vault_token)=[^;\s]+/.test(cookie);
  if (configuredSecret) {
    if (providedSecret && timingSafeStringEqual(providedSecret, configuredSecret)) return true;
    return hasJwtBearer || hasSessionCookie;
  }
  return Boolean(hasJwtBearer || hasSessionCookie);
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // 1. Handle CORS Preflight OPTIONS
  const reqOrigin = request.headers.get("Origin");
  if (request.method === "OPTIONS") {
    const corsHeaders = {
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, PATCH, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, Cache-Control, X-Admin-Bypass, X-Cluster-Sync, X-Direct-Origin, X-Step-Up-Token, Range",
      "Access-Control-Max-Age": "86400",
    };
    if (reqOrigin && isTrustedOrigin(reqOrigin)) {
      corsHeaders["Access-Control-Allow-Origin"] = reqOrigin;
      corsHeaders["Access-Control-Allow-Credentials"] = "true";
    } else {
      corsHeaders["Access-Control-Allow-Origin"] = "*";
    }
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  // 1.1 Cloudflare Edge CDN Cache Check (Tier 2: 1ms Instant Hit for Authenticated PDF streams)
  const noteStreamMatch = url.pathname.match(/^\/api\/notes\/([^/]+)\/(?:stream(?:\.pdf)?|[^/]+\.pdf)$/i);
  const isStreamRequest = request.method === "GET" && Boolean(noteStreamMatch);
  const isDownloadParam = url.searchParams.get("download") === "1";
  const cookieStr = request.headers.get("cookie") || "";
  const hasAuthCredential = Boolean(
    request.headers.get("authorization") ||
    /(?:^|;\s*)(?:fsm_token|fsm_admin_token|admin_token|token|vault_token)=/.test(cookieStr) ||
    url.searchParams.get("token") ||
    url.searchParams.get("ticket")
  );
  const edgeCache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = isStreamRequest
    ? new Request(`${url.origin}/api/notes/${noteStreamMatch[1]}/stream.pdf`, { method: "GET" })
    : null;

  // 🛡️ STRICT LOGIN GATE ("notes sabhi ko dikhein, use wahi kar paaye jo login ho"):
  // Block unauthenticated PDF read & download requests immediately at Cloudflare Pages Edge (0 Render load!)
  if (isStreamRequest && !hasAuthCredential) {
    const unauthHeaders = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": reqOrigin && isTrustedOrigin(reqOrigin) ? reqOrigin : "*",
      ...(reqOrigin && isTrustedOrigin(reqOrigin) ? { "Access-Control-Allow-Credentials": "true" } : {}),
    });
    return new Response(
      JSON.stringify({
        success: false,
        authRequired: true,
        message: "Restricted Access: Please sign in or register to read or download notes.",
      }),
      { status: 401, headers: unauthHeaders }
    );
  }

  // Serve directly from Cloudflare Edge Cache ONLY for authenticated users after verifying /access (Maintenance, Visibility & Download Locks)
  if (isStreamRequest && edgeCache && cacheKey && hasAuthCredential) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const noteId = noteStreamMatch[1];
        const accessHeaders = new Headers();
        for (const hName of ["authorization", "cookie", "cf-connecting-ip", "x-forwarded-for", "user-agent", "accept-language", "sec-ch-ua-platform-version", "sec-ch-ua-model"]) {
          const val = request.headers.get(hName);
          if (val) accessHeaders.set(hName, val);
        }
        const rawUa = request.headers.get("user-agent");
        if (rawUa) accessHeaders.set("x-client-ua", rawUa);
        if (request.cf) {
          if (request.cf.city) accessHeaders.set("x-client-city", String(request.cf.city));
          if (request.cf.region) accessHeaders.set("x-client-region", String(request.cf.region));
          if (request.cf.country) accessHeaders.set("x-client-country", String(request.cf.country));
          if (request.cf.asOrganization) accessHeaders.set("x-client-isp", String(request.cf.asOrganization));
          if (request.cf.timezone) accessHeaders.set("x-client-timezone", String(request.cf.timezone));
        }
        const qTok = url.searchParams.get("token");
        if (!accessHeaders.has("authorization") && qTok) {
          accessHeaders.set("Authorization", `Bearer ${qTok}`);
        }
        let accessVerified = false;
        let lastAuthDenyRes = null;
        const nowCheck = Date.now();
        const accessOrigins = [...BACKEND_ORIGINS].sort((a, b) => {
          const aScore =
            (unhealthyOrigins.get(a) || 0) > nowCheck
              ? 2
              : isRouteStale(a, "GET", `/api/notes/${noteId}/access`, nowCheck)
                ? 1
                : 0;
          const bScore =
            (unhealthyOrigins.get(b) || 0) > nowCheck
              ? 2
              : isRouteStale(b, "GET", `/api/notes/${noteId}/access`, nowCheck)
                ? 1
                : 0;
          return aScore - bScore;
        });
        const isDirectTabNav =
          request.headers.get("sec-fetch-dest") === "document" ||
          request.headers.get("sec-fetch-mode") === "navigate";
        for (let aIdx = 0; aIdx < accessOrigins.length; aIdx++) {
          const accOrigin = accessOrigins[aIdx];
          const accessUrl = new URL(`/api/notes/${encodeURIComponent(noteId)}/access`, accOrigin);
          for (const pName of ["ticket", "download", "attachment", "preview", "view", "print"]) {
            const val = url.searchParams.get(pName);
            if (val) accessUrl.searchParams.set(pName, val);
          }
          if (isDirectTabNav) {
            accessUrl.searchParams.set("download", "1");
          }
          try {
            const ac = new AbortController();
            const tId = setTimeout(() => ac.abort(), 6000);
            const accessRes = await fetch(accessUrl.toString(), {
              method: "GET",
              headers: accessHeaders,
              redirect: "manual",
              signal: ac.signal,
            });
            clearTimeout(tId);
            if (accessRes.ok) {
              accessVerified = true;
              lastAuthDenyRes = null;
              break;
            }
            const accCt = (accessRes.headers.get("content-type") || "").toLowerCase();
            // Fail over past lagging Render nodes that do not expose /access yet
            if (accessRes.status === 404 && aIdx < accessOrigins.length - 1) {
              let isMissingAccessRoute = accCt.includes("text/html");
              if (!isMissingAccessRoute && accCt.includes("application/json")) {
                try {
                  const j404 = await accessRes.clone().json();
                  if (j404?.message === "Resource not found") isMissingAccessRoute = true;
                } catch (_) {}
              }
              if (isMissingAccessRoute) {
                markRouteStale(accOrigin, "GET", `/api/notes/${noteId}/access`);
                continue;
              }
            }
            // If a lagging node rejects a valid credential with 401 (e.g. old cookie-overrides-bearer bug),
            // check remaining updated nodes before rejecting the student!
            if (accessRes.status === 401 && hasAuthCredential && aIdx < accessOrigins.length - 1) {
              lastAuthDenyRes = accessRes;
              continue;
            }
            if ((accessRes.status >= 400 && accessRes.status < 500) || (await isMaintenanceLockResponse(accessRes))) {
              const denyHeaders = new Headers(accessRes.headers);
              denyHeaders.set("Cache-Control", "no-store");
              if (reqOrigin && isTrustedOrigin(reqOrigin)) {
                denyHeaders.set("Access-Control-Allow-Origin", reqOrigin);
                denyHeaders.set("Access-Control-Allow-Credentials", "true");
              } else {
                denyHeaders.set("Access-Control-Allow-Origin", "*");
              }
              return new Response(accessRes.body, { status: accessRes.status, headers: denyHeaders });
            }
            unhealthyOrigins.set(accOrigin, Date.now() + UNHEALTHY_COOLDOWN_MS);
          } catch (_) {
            unhealthyOrigins.set(accOrigin, Date.now() + UNHEALTHY_COOLDOWN_MS);
          }
        }
        if (!accessVerified && lastAuthDenyRes) {
          const denyHeaders = new Headers(lastAuthDenyRes.headers);
          denyHeaders.set("Cache-Control", "no-store");
          if (reqOrigin && isTrustedOrigin(reqOrigin)) {
            denyHeaders.set("Access-Control-Allow-Origin", reqOrigin);
            denyHeaders.set("Access-Control-Allow-Credentials", "true");
          } else {
            denyHeaders.set("Access-Control-Allow-Origin", "*");
          }
          return new Response(lastAuthDenyRes.body, { status: lastAuthDenyRes.status, headers: denyHeaders });
        }
        if (!accessVerified) {
          // Do NOT bypass auth/access verification on backend timeout — fall through to full proxy failover
          throw new Error("ACCESS_CHECK_UNAVAILABLE");
        }

        const cHeaders = new Headers(cached.headers);
        cHeaders.set("CF-Cache-Status", "HIT");
        cHeaders.set("X-Edge-Cache", "HIT");
        cHeaders.set("X-Real-Source", "CLOUDFLARE_WORKER");
        cHeaders.set("X-Source-Label", "Cloudflare Global Edge CDN (1ms Cache HIT)");
        cHeaders.set("X-Data-Source", "cdn");
        cHeaders.set("Accept-Ranges", "bytes");
        if (reqOrigin && isTrustedOrigin(reqOrigin)) {
          cHeaders.set("Access-Control-Allow-Origin", reqOrigin);
          cHeaders.set("Access-Control-Allow-Credentials", "true");
        } else {
          cHeaders.set("Access-Control-Allow-Origin", "*");
        }
        if (isDownloadParam) {
          const reqFilename = url.searchParams.get("filename") || url.searchParams.get("name");
          if (reqFilename) {
            cHeaders.set("Content-Disposition", `attachment; filename="${encodeURIComponent(reqFilename)}"; filename*=UTF-8''${encodeURIComponent(reqFilename)}`);
          } else {
            const curDisp = cHeaders.get("Content-Disposition") || "";
            if (curDisp.startsWith("inline")) {
              cHeaders.set("Content-Disposition", curDisp.replace(/^inline/, "attachment"));
            }
          }
        }
        const rangeHeader = request.headers.get("Range") || request.headers.get("range");
        if (rangeHeader) {
          const buf = await cached.arrayBuffer();
          const totalSize = buf.byteLength;
          const parts = rangeHeader.replace(/bytes=/i, "").split("-");
          let start = parseInt(parts[0], 10);
          let end = parts[1] ? parseInt(parts[1], 10) : totalSize - 1;
          if (isNaN(start) || start < 0) start = 0;
          if (isNaN(end) || end >= totalSize) end = totalSize - 1;
          if (start >= totalSize || start > end) {
            cHeaders.set("Content-Range", `bytes */${totalSize}`);
            return new Response(null, { status: 416, headers: cHeaders });
          }
          cHeaders.set("Content-Range", `bytes ${start}-${end}/${totalSize}`);
          cHeaders.set("Content-Length", String(end - start + 1));
          return new Response(buf.slice(start, end + 1), {
            status: 206,
            headers: cHeaders,
          });
        }
        return new Response(cached.body, {
          status: 200,
          headers: cHeaders,
        });
      }
    } catch (_) {}
  }

  // 1.2 ⚡ Zero-Load Edge Catalog Cache for Public Guest Reads (/api/notes, /api/notices)
  // CRITICAL: /api/admin/tech-flags is intentionally EXCLUDED so maintenanceMode changes apply instantly!
  const PUBLIC_CATALOG_PATHS = new Set([
    "/api/notes",
    "/api/notices",
    "/api/notes/branches",
    "/api/notes/subjects",
  ]);
  const wantsCatalogPurge = (request.method === "PURGE" || url.searchParams.get("purge") === "1") && PUBLIC_CATALOG_PATHS.has(url.pathname) && Boolean(edgeCache);
  const authorizedCatalogPurge = wantsCatalogPurge && isAuthorizedCatalogPurge(request, env);
  if (wantsCatalogPurge && !authorizedCatalogPurge && request.method === "PURGE") {
    return new Response(JSON.stringify({ success: false, message: "Unauthorized catalog purge request" }), {
      status: 403,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": reqOrigin && isTrustedOrigin(reqOrigin) ? reqOrigin : "*",
        ...(reqOrigin && isTrustedOrigin(reqOrigin) ? { "Access-Control-Allow-Credentials": "true" } : {}),
      },
    });
  }
  if (authorizedCatalogPurge) {
    try {
      const cleanUrl = new URL(url.toString());
      cleanUrl.searchParams.delete("purge");
      const purgeKeys = [
        new Request(cleanUrl.origin + cleanUrl.pathname + cleanUrl.search, { method: "GET" }),
        new Request(cleanUrl.origin + cleanUrl.pathname, { method: "GET" }),
      ];
      await Promise.all(purgeKeys.map((k) => edgeCache.delete(k).catch(() => false)));
    } catch (_) {}
    if (request.method === "PURGE") {
      return new Response(JSON.stringify({ success: true, purged: url.pathname }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": reqOrigin && isTrustedOrigin(reqOrigin) ? reqOrigin : "*",
          ...(reqOrigin && isTrustedOrigin(reqOrigin) ? { "Access-Control-Allow-Credentials": "true" } : {}),
        },
      });
    }
  }
  const cleanPublicUrl = new URL(url.origin + url.pathname + url.search);
  cleanPublicUrl.searchParams.delete("purge");
  const isPublicCatalogReq = request.method === "GET" && PUBLIC_CATALOG_PATHS.has(url.pathname) && !hasAuthCredential && !authorizedCatalogPurge && Boolean(edgeCache);
  const catalogCacheKey = isPublicCatalogReq ? new Request(cleanPublicUrl.toString(), { method: "GET" }) : null;
  if (isPublicCatalogReq && catalogCacheKey) {
    try {
      const cachedCatalog = await edgeCache.match(catalogCacheKey);
      if (cachedCatalog) {
        // Bypass stale edge cache for /api/admin/tech-flags if it lacks newer PDF branding flags
        let cachedValid = true;
        if (url.pathname === "/api/admin/tech-flags") {
          try {
            const probeJson = await cachedCatalog.clone().json();
            if (!probeJson?.flags || !("enablePdfBranding" in probeJson.flags)) {
              cachedValid = false;
              await edgeCache.delete(catalogCacheKey).catch(() => false);
            }
          } catch (_) {
            cachedValid = false;
          }
        }
        if (cachedValid) {
          const corsExtra = reqOrigin && isTrustedOrigin(reqOrigin)
            ? { "Access-Control-Allow-Origin": reqOrigin, "Access-Control-Allow-Credentials": "true" }
            : { "Access-Control-Allow-Origin": "*" };
          const clientEtag = request.headers.get("if-none-match");
          const cachedEtag = cachedCatalog.headers.get("etag");
          if (clientEtag && cachedEtag && clientEtag === cachedEtag) {
            return new Response(null, {
              status: 304,
              headers: {
                "ETag": cachedEtag,
                "Cache-Control": cachedCatalog.headers.get("cache-control") || "public, max-age=60, s-maxage=600",
                "X-Edge-Catalog-Cache": "HIT-304",
                ...corsExtra,
              },
            });
          }
          const hitHeaders = new Headers(cachedCatalog.headers);
          hitHeaders.set("X-Edge-Catalog-Cache", "HIT");
          hitHeaders.set("CF-Cache-Status", "HIT");
          if (reqOrigin && isTrustedOrigin(reqOrigin)) {
            hitHeaders.set("Access-Control-Allow-Origin", reqOrigin);
            hitHeaders.set("Access-Control-Allow-Credentials", "true");
          } else {
            hitHeaders.set("Access-Control-Allow-Origin", "*");
          }
          return new Response(cachedCatalog.body, { status: 200, headers: hitHeaders });
        }
      }
    } catch (_) {}
  }

  // 2. Multi-Origin Failover Proxy with Circuit-Breaker Sorting
  const hasBody = !["GET", "HEAD"].includes(request.method);
  const isMutatingMethod = !["GET", "HEAD", "OPTIONS"].includes(request.method);

  // Edge-level CSRF Origin Gate: Block untrusted cross-origin mutating requests immediately at Cloudflare Edge
  if (isMutatingMethod && reqOrigin && !isTrustedOrigin(reqOrigin)) {
    return new Response(
      JSON.stringify({
        success: false,
        error: `Cross-Origin Request Blocked. Origin '${reqOrigin}' is not authorized.`,
        message: "Cross-Origin Request Blocked. Please upload from the official Free Study Material website.",
        code: "EDGE_CSRF_ORIGIN_MISMATCH",
      }),
      {
        status: 403,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  const reqContentType = (request.headers.get("content-type") || "").toLowerCase();
  const isMultipartUpload =
    hasBody &&
    (reqContentType.includes("multipart/form-data") ||
      url.pathname.startsWith("/api/upload") ||
      url.pathname.includes("/upload"));

  // CRITICAL: Never buffer large multipart file uploads with request.arrayBuffer() inside 128MB Worker RAM!
  // Stream upload body directly (duplex: "half") with 120s timeout; only buffer small JSON bodies for failover retry.
  const bodyBytes = hasBody && !isMultipartUpload ? await request.arrayBuffer() : null;

  const now = Date.now();
  // Partition origins into 3 priority tiers: healthy+fresh, healthy+route-stale, unhealthy
  const freshHealthy = [];
  const staleHealthy = [];
  const unhealthyList = [];
  for (const candOrigin of BACKEND_ORIGINS) {
    if ((unhealthyOrigins.get(candOrigin) || 0) > now) {
      unhealthyList.push(candOrigin);
    } else if (isRouteStale(candOrigin, request.method, url.pathname, now)) {
      staleHealthy.push(candOrigin);
    } else {
      freshHealthy.push(candOrigin);
    }
  }

  // Active 3-Way Load Balancing across healthy non-stale nodes (Node #1, #2 & #3):
  // - PDF Streams: hash by noteId so all 3 containers split SSD/RAM cache evenly (3x total capacity)
  // - Stateless read GETs: hash by clientIp + pathname so even low-concurrency traffic uses all 3 nodes
  // - Auth / Session / Mutating routes: Sticky IP-Hash so user sessions stay pinned cleanly
  const clientIpKey =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for") ||
    request.headers.get("user-agent") ||
    "default";
  const isPasskeyRoute = url.pathname.startsWith("/api/auth/passkey/");
  const isStatelessReadGet =
    request.method === "GET" &&
    (url.pathname === "/api/notes" ||
      url.pathname === "/api/notices" ||
      url.pathname === "/api/notes/branches" ||
      url.pathname === "/api/notes/subjects" ||
      url.pathname === "/api/notes/sync-status" ||
      url.pathname === "/api/admin/tech-flags" ||
      url.pathname === "/api/health" ||
      url.pathname.startsWith("/api/ai/"));

  let balancedTier0 = freshHealthy;
  if (freshHealthy.length > 1) {
    const hashSeed = isStreamRequest && noteStreamMatch?.[1]
      ? `stream:${noteStreamMatch[1]}`
      : isStatelessReadGet
        ? `read:${clientIpKey}:${url.pathname}`
        : `sticky:${clientIpKey}`;
    balancedTier0 = rotateArray(freshHealthy, fnv1aHash(hashSeed));
  }

  const sortedOrigins = [...balancedTier0, ...staleHealthy, ...unhealthyList];

  // For streaming multipart uploads, body stream can only be consumed once -> route straight to top healthy node
  const attempts = isMultipartUpload ? [sortedOrigins[0]] : sortedOrigins;

  for (let i = 0; i < attempts.length; i++) {
    const origin = attempts[i];
    try {
      const targetUrl = new URL(url.pathname + url.search, origin);
      const reqHeaders = new Headers(request.headers);
      reqHeaders.delete("host"); // Allow fetch to set correct target host header
      reqHeaders.set("X-Forwarded-Host", url.host);
      reqHeaders.set("X-Forwarded-Proto", "https");
      reqHeaders.set("Connection", "keep-alive");

      // Always preserve the real browser frontend origin for WebAuthn/FIDO2 Passkey rpID & audit logs
      const trueFrontendOrigin = reqOrigin && isTrustedOrigin(reqOrigin) ? reqOrigin : url.origin;
      reqHeaders.set("X-Original-Origin", trueFrontendOrigin);

      // Strip client-spoofable internal trust headers before forwarding to Render origin
      reqHeaders.delete("host");
      reqHeaders.delete("x-worker-secret");
      reqHeaders.delete("x-worker-signature");
      reqHeaders.delete("x-admin-bypass");
      reqHeaders.delete("x-cluster-sync");
      reqHeaders.delete("x-direct-origin");
      reqHeaders.delete("x-via-worker");
      reqHeaders.set("X-Forwarded-Host", url.host);

      // Forward true visitor IP + Cloudflare Geo/ISP metadata so Render logs accurate Location, ISP & Timezone
      const cfClientIp = request.headers.get("cf-connecting-ip");
      if (cfClientIp) {
        reqHeaders.set("X-Real-IP", cfClientIp);
      }
      if (request.cf) {
        if (request.cf.city) reqHeaders.set("CF-IPCity", String(request.cf.city));
        if (request.cf.region) reqHeaders.set("CF-Region", String(request.cf.region));
        if (request.cf.country) reqHeaders.set("CF-IPCountry", String(request.cf.country));
        if (request.cf.asOrganization) reqHeaders.set("CF-ASOrganization", String(request.cf.asOrganization));
        if (request.cf.timezone) reqHeaders.set("CF-Timezone", String(request.cf.timezone));
        if (request.cf.postalCode) reqHeaders.set("CF-Postal-Code", String(request.cf.postalCode));
      }

      // Normalize trusted frontend Origin/Referer/Sec-Fetch-Site when proxying to upstream Render nodes
      // EXCEPT on /api/auth/passkey/* where upstream WebAuthn rpID verification requires the real browser Origin!
      if (!isPasskeyRoute) {
        if (reqOrigin && isTrustedOrigin(reqOrigin)) {
          reqHeaders.set("Origin", origin);
          reqHeaders.set("Sec-Fetch-Site", "same-origin");
        } else if (!reqOrigin && isMutatingMethod) {
          reqHeaders.set("Origin", origin);
          reqHeaders.set("Sec-Fetch-Site", "same-origin");
        }
        const rawRef = request.headers.get("referer");
        if (rawRef) {
          try {
            const parsedRef = new URL(rawRef);
            if (isTrustedOrigin(parsedRef.origin)) {
              reqHeaders.set("Referer", `${origin}${parsedRef.pathname}${parsedRef.search}`);
            }
          } catch (_) {}
        }
      }

      // Realistic timeouts: 120s for file uploads & large 50-100MB PDF streams, 25s for standard API calls
      const timeoutMs = isMultipartUpload || isStreamRequest ? 120000 : 25000;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const init = {
        method: request.method,
        headers: reqHeaders,
        redirect: "follow",
        signal: controller.signal,
      };

      if (isMultipartUpload) {
        init.body = request.body;
        init.duplex = "half";
      } else if (hasBody && bodyBytes) {
        init.body = bodyBytes.slice(0); // Cloned buffer for safe re-use across retries
      }

      let response;
      try {
        response = await fetch(new Request(targetUrl.toString(), init));
      } finally {
        clearTimeout(timeoutId);
      }

      // If backend returns 502/503/504 (or suspended, or server down 520-526, or explicitly disabled by admin), auto-failover
      // CRITICAL: Intentional HTTP 503 Maintenance Lockdown is NEVER "server down" — return immediately without failover!
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const isIntentionalMaintenance = await isMaintenanceLockResponse(response);
      if (isIntentionalMaintenance) {
        unhealthyOrigins.delete(origin);
        const maintHeaders = new Headers(response.headers);
        maintHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
        if (reqOrigin && isTrustedOrigin(reqOrigin)) {
          maintHeaders.set("Access-Control-Allow-Origin", reqOrigin);
          maintHeaders.set("Access-Control-Allow-Credentials", "true");
        } else {
          maintHeaders.set("Access-Control-Allow-Origin", "*");
        }
        return new Response(response.body, { status: 503, headers: maintHeaders });
      }
      const isServerDown =
        (response.status >= 500 && response.status <= 504) ||
        (response.status >= 520 && response.status <= 526) ||
        response.status === 402 ||
        response.headers.get("x-node-disabled") === "true" ||
        (contentType.includes("text/html") && url.pathname.startsWith("/api/") && (response.status >= 500 || response.status === 200));

      // Detect lagging Render nodes missing newer routes/fields (e.g., 404/405 HTML, Express catch-all 404 JSON,
      // stale CSRF 403, lagging-node 401 on authenticated stream/access/me, or outdated tech-flags/tech-controls schema)
      // and failover cleanly WITHOUT poisoning the origin
      const isAuthFailoverEligibleRoute =
        isStreamRequest ||
        url.pathname === "/api/auth/me" ||
        /^\/api\/notes\/[^/]+\/access$/i.test(url.pathname);
      let isStaleNodeResponse = false;
      if (!isServerDown && i < attempts.length - 1 && url.pathname.startsWith("/api/")) {
        if ((response.status === 404 || response.status === 405) && contentType.includes("text/html")) {
          isStaleNodeResponse = true;
        } else if (response.status === 401 && hasAuthCredential && isAuthFailoverEligibleRoute) {
          // Lagging primary node may have older cookie-vs-bearer auth logic; try updated cluster nodes before returning 401
          continue;
        } else if (response.status === 404 && contentType.includes("application/json")) {
          try {
            const j = await response.clone().json();
            if (j && j.message === "Resource not found") {
              isStaleNodeResponse = true;
            }
          } catch (_) {}
        } else if (response.status === 403 && contentType.includes("application/json")) {
          try {
            const j = await response.clone().json();
            const codeStr = `${j?.code || ""} ${j?.error || ""}`.toUpperCase();
            if (codeStr.includes("CSRF")) {
              isStaleNodeResponse = true;
            }
          } catch (_) {}
        } else if (
          response.status === 200 &&
          contentType.includes("application/json") &&
          (url.pathname === "/api/admin/tech-flags" || url.pathname === "/api/admin/tech-controls")
        ) {
          try {
            const j = await response.clone().json();
            const bag = j?.flags || j?.settings || null;
            if (bag && typeof bag === "object" && !("enablePdfBranding" in bag)) {
              isStaleNodeResponse = true;
            }
          } catch (_) {}
        } else if (
          response.status === 200 &&
          contentType.includes("application/json") &&
          (url.pathname === "/api/auth/passkey/login-options" || url.pathname === "/api/auth/passkey/register-options")
        ) {
          // If a lagging node computed the wrong WebAuthn rpId (e.g. onrender.com instead of pages.dev), fail over!
          try {
            const j = await response.clone().json();
            const returnedRpId = String(j?.options?.rpId || j?.options?.rp?.id || "").toLowerCase();
            if (returnedRpId && returnedRpId !== url.hostname.toLowerCase()) {
              isStaleNodeResponse = true;
            }
          } catch (_) {}
        } else if (
          response.status === 200 &&
          contentType.includes("application/json") &&
          url.pathname === "/api/admin/users"
        ) {
          // If a lagging/key-mismatched node returns undecryptable "Not Set" / "enc_gcm:" for >=50% of students,
          // seamlessly failover to an updated cluster node with the active vault key!
          try {
            const j = await response.clone().json();
            const uList = Array.isArray(j?.users) ? j.users : [];
            if (uList.length >= 3) {
              const brokenMobiles = uList.filter((u) => {
                const m = String(u?.mobile || "").trim();
                return m === "Not Set" || m.startsWith("enc_gcm:");
              }).length;
              if (brokenMobiles >= Math.ceil(uList.length * 0.5)) {
                isStaleNodeResponse = true;
              }
            }
          } catch (_) {}
        } else if (
          response.status === 200 &&
          contentType.includes("application/json") &&
          url.pathname === "/api/admin/system/hardware"
        ) {
          // If a lagging node failed to probe peer hardware details for online nodes, fail over to an updated node!
          try {
            const j = await response.clone().json();
            const cNodes = j?.hardware?.clusterTelemetry?.cluster?.nodes;
            if (Array.isArray(cNodes) && cNodes.length >= 2) {
              const onlineNodes = cNodes.filter((n) => n && n.isEnabled !== false && n.isHealthy !== false);
              const onlineWithHw = onlineNodes.filter((n) => Boolean(n.hardware));
              if (onlineNodes.length >= 2 && onlineWithHw.length < onlineNodes.length) {
                isStaleNodeResponse = true;
              }
            }
          } catch (_) {}
        }
      }

      if (isStaleNodeResponse) {
        markRouteStale(origin, request.method, url.pathname);
        continue; // Seamlessly failover to an updated cluster node
      }

      if (isServerDown) {
        // Only cooldown origin on true infra/gateway outage (502/504/520-526/402/disabled/HTML), NOT transient 503 PDF storage warmups
        if (response.status !== 503 || contentType.includes("text/html") || response.headers.get("x-node-disabled") === "true") {
          unhealthyOrigins.set(origin, Date.now() + UNHEALTHY_COOLDOWN_MS);
        }
        if (i < attempts.length - 1) {
          continue; // Seamless failover to next backend
        }
        // If browser iframe/document directly opened a PDF stream during temporary 503, show auto-retrying UI instead of raw JSON!
        const secDest = (request.headers.get("sec-fetch-dest") || "").toLowerCase();
        const acceptHdr = (request.headers.get("accept") || "").toLowerCase();
        if (isStreamRequest && (secDest === "iframe" || secDest === "document" || acceptHdr.includes("text/html"))) {
          return new Response(
            `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reconnecting to Study Vault...</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}.box{max-width:360px;background:#1e293b;border:1px solid rgba(99,102,241,.4);border-radius:16px;padding:24px}h2{margin:0 0 8px;font-size:1.1rem}p{margin:0 0 16px;font-size:.9rem;color:#94a3b8}button{background:#4f46e5;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-weight:700;cursor:pointer}</style></head><body><div class="box"><h2>Cloud Vault Reconnecting...</h2><p>Loading your study note from backup node. Retrying automatically in 3 seconds.</p><button onclick="location.reload()">Retry Now</button></div><script>setTimeout(function(){location.reload();},3000);</script></body></html>`,
            {
              status: 503,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Retry-After": "3",
              },
            }
          );
        }
        // Otherwise return structured JSON to fetch/API callers
        const isTrusted = reqOrigin && isTrustedOrigin(reqOrigin);
        return new Response(
          JSON.stringify({
            success: false,
            error: "CLUSTER_WAKING_UP",
            retryable: true,
            message: "Cloud cluster node is spinning up. Retrying automatically...",
          }),
          {
            status: 503,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
              "Retry-After": "3",
              "Access-Control-Allow-Origin": isTrusted ? reqOrigin : "*",
              ...(isTrusted ? { "Access-Control-Allow-Credentials": "true" } : {}),
            },
          }
        );
      } else {
        // Successful response - clear any past unhealthy marks
        unhealthyOrigins.delete(origin);
      }

      // Build response headers preserving ALL Set-Cookie headers properly
      const resHeaders = new Headers();
      for (const [key, val] of response.headers.entries()) {
        if (key.toLowerCase() !== "set-cookie") {
          resHeaders.set(key, val);
        }
      }

      // Multi-cookie preservation (getSetCookie support in modern Edge runtimes)
      if (typeof response.headers.getSetCookie === "function") {
        for (const cookie of response.headers.getSetCookie()) {
          resHeaders.append("Set-Cookie", cookie);
        }
      } else {
        const rawCookies = response.headers.get("set-cookie");
        if (rawCookies) resHeaders.set("set-cookie", rawCookies);
      }

      if (reqOrigin && isTrustedOrigin(reqOrigin)) {
        resHeaders.set("Access-Control-Allow-Origin", reqOrigin);
        resHeaders.set("Access-Control-Allow-Credentials", "true");
        resHeaders.append("Vary", "Origin");
      } else {
        resHeaders.set("Access-Control-Allow-Origin", "*");
        resHeaders.delete("Access-Control-Allow-Credentials");
      }
      resHeaders.set("X-Load-Balancer", "Cloudflare Edge Intelligent Failover");
      resHeaders.set("X-Served-By", origin);

      // Save streamed PDF document into Cloudflare Edge Cache (Tier 2)
      const isCacheablePdf =
        isStreamRequest &&
        edgeCache &&
        cacheKey &&
        response.status === 200 &&
        response.body &&
        !contentType.includes("text/html") &&
        !contentType.includes("application/json");
      if (isCacheablePdf) {
        try {
          const cacheHeaders = new Headers(resHeaders);
          // CRITICAL: Strip Set-Cookie & Vary so Cloudflare Cache API stores the response instead of silently dropping it!
          cacheHeaders.delete("Set-Cookie");
          cacheHeaders.delete("set-cookie");
          cacheHeaders.delete("Vary");
          cacheHeaders.delete("vary");
          cacheHeaders.delete("Access-Control-Allow-Origin");
          cacheHeaders.delete("Access-Control-Allow-Credentials");
          cacheHeaders.set("Cache-Control", "public, max-age=2592000, s-maxage=2592000, immutable");
          cacheHeaders.set("CF-Cache-Status", "HIT");
          cacheHeaders.set("X-Edge-Cache", "HIT");
          cacheHeaders.set("X-Real-Source", "CLOUDFLARE_WORKER");
          cacheHeaders.set("X-Data-Source", "cdn");
          const [clientBody, cacheBody] = response.body.tee();
          const toCache = new Response(cacheBody, {
            status: 200,
            headers: cacheHeaders,
          });
          if (typeof context.waitUntil === "function") {
            context.waitUntil(edgeCache.put(cacheKey, toCache).catch(() => {}));
          } else {
            edgeCache.put(cacheKey, toCache).catch(() => {});
          }
          return new Response(clientBody, {
            status: 200,
            headers: resHeaders,
          });
        } catch (_) {}
      }

      // Save public catalog JSON into Cloudflare Edge Cache (0 Render load on repeat guest views)
      if (isPublicCatalogReq && catalogCacheKey && response.status === 200 && response.body) {
        const respCC = (response.headers.get("cache-control") || "").toLowerCase();
        if (!respCC.includes("private") && !respCC.includes("no-store")) {
          try {
            const catHeaders = new Headers(resHeaders);
            catHeaders.delete("Set-Cookie");
            catHeaders.delete("set-cookie");
            catHeaders.delete("Vary");
            catHeaders.delete("vary");
            catHeaders.delete("Access-Control-Allow-Origin");
            catHeaders.delete("Access-Control-Allow-Credentials");
            const edgeCC = url.pathname === "/api/admin/tech-flags"
              ? "public, max-age=15, s-maxage=15, stale-while-revalidate=60"
              : "public, max-age=60, s-maxage=600, stale-while-revalidate=1800";
            catHeaders.set("Cache-Control", edgeCC);
            catHeaders.set("X-Edge-Catalog-Cache", "HIT");
            const [clientCatBody, cacheCatBody] = response.body.tee();
            const toCacheCat = new Response(cacheCatBody, { status: 200, headers: catHeaders });
            if (typeof context.waitUntil === "function") {
              context.waitUntil(edgeCache.put(catalogCacheKey, toCacheCat).catch(() => {}));
            } else {
              edgeCache.put(catalogCacheKey, toCacheCat).catch(() => {});
            }
            resHeaders.set("X-Edge-Catalog-Cache", "MISS-SAVED");
            return new Response(clientCatBody, {
              status: 200,
              headers: resHeaders,
            });
          } catch (_) {}
        }
      }

      return new Response(response.body, {
        status: response.status,
        headers: resHeaders,
      });
    } catch (err) {
      unhealthyOrigins.set(origin, Date.now() + UNHEALTHY_COOLDOWN_MS);
      if (i < attempts.length - 1) continue;
      return new Response(JSON.stringify({ error: "Backend cluster unavailable", message: err.message }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
  }
}
