/**
 * Cloudflare Worker: FreeStudyMaterial Chat Edge Hub & WebSocket Broker
 * Service Name: fsm-chat-edge
 * Purpose: Hardened Edge Chat Proxy with Strict CORS, Auth-Gated WebSockets & 3-Node Failover
 */

function isTrustedOrigin(origin) {
  if (!origin || origin === "null") return false;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return (
      host === "freestudymaterial.pages.dev" ||
      host.endsWith(".freestudymaterial.pages.dev") ||
      host === "freestudymaterial.onrender.com" ||
      host === "freestudymaterial1.onrender.com" ||
      host === "freestudymaterial2.onrender.com" ||
      host === "fsm-edge.jnplotus.workers.dev" ||
      host === "fsm-chat-edge.jnplotus.workers.dev" ||
      host === "fsm-ai-edge.jnplotus.workers.dev" ||
      host === "localhost" ||
      host === "127.0.0.1"
    );
  } catch (_) {
    return false;
  }
}

function applyCors(headers, req) {
  const origin = req ? req.headers.get("Origin") : null;
  if (origin && isTrustedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
  } else {
    headers.set("Access-Control-Allow-Origin", "*");
  }
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS, PUT, DELETE, PATCH");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Device-Id");
  headers.set("Access-Control-Max-Age", "86400");
}

async function verifyJwtHs256(token, secret) {
  if (!token || !secret) return null;
  try {
    const parts = String(token).trim().split(".");
    if (parts.length !== 3) return null;
    const [hB64, pB64, sB64] = parts;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigStr = atob(sB64.replace(/-/g, "+").replace(/_/g, "/"));
    const sigBytes = new Uint8Array(sigStr.length);
    for (let i = 0; i < sigStr.length; i++) sigBytes[i] = sigStr.charCodeAt(i);
    const ok = await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(`${hB64}.${pB64}`));
    if (!ok) return null;
    const payload = JSON.parse(atob(pB64.replace(/-/g, "+").replace(/_/g, "/")));
    if (payload?.exp && Date.now() / 1000 > payload.exp) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

async function hasValidAuthCredential(request, url, env) {
  const auth = (request.headers.get("Authorization") || "").trim();
  const cookie = request.headers.get("Cookie") || "";
  const qToken = (url.searchParams.get("token") || url.searchParams.get("ticket") || "").trim();
  const bearerMatch = auth.match(/^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i);
  const cookieMatch = cookie.match(/(?:^|;\s*)(?:fsm_token|fsm_admin_token|admin_token|token|vault_token)=([^;\s]+)/);
  const jwtCandidate = bearerMatch?.[1] || cookieMatch?.[1] || (qToken.includes(".") ? qToken : null);

  const jwtSecret = (env?.JWT_SECRET || "").trim();
  if (jwtSecret && jwtCandidate) {
    const payload = await verifyJwtHs256(jwtCandidate, jwtSecret);
    return Boolean(payload && (payload.id || payload.email));
  }
  if (!jwtSecret) {
    // When JWT_SECRET is not bound at edge, still require strong credential shape before forwarding to origin WS verifier
    const hasValidQueryToken = Boolean(qToken && qToken.length >= 16 && qToken !== "null" && qToken !== "undefined");
    return Boolean(bearerMatch || cookieMatch || hasValidQueryToken);
  }
  return false;
}

const failedOrigins = new Map();
const COOLDOWN_MS = 25000;

function getClusterOrigins(env) {
  const e = env || {};
  const raw = [
    e.ORIGIN_URL || "https://freestudymaterial.onrender.com",
    e.BACKUP_ORIGIN_URL_1 || "https://freestudymaterial1.onrender.com",
    e.BACKUP_ORIGIN_URL_2 || "https://freestudymaterial2.onrender.com",
  ];
  const unique = [];
  for (const item of raw) {
    if (item) {
      const clean = String(item).trim().replace(/\/+$/, "");
      if (clean && !unique.includes(clean)) unique.push(clean);
    }
  }
  const now = Date.now();
  const healthy = unique.filter((o) => now - (failedOrigins.get(o) || 0) >= COOLDOWN_MS);
  const cooling = unique.filter((o) => !healthy.includes(o));
  return [...healthy, ...cooling];
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1. Handle CORS Preflight
    if (request.method === "OPTIONS") {
      const headers = new Headers();
      applyCors(headers, request);
      return new Response(null, { status: 204, headers });
    }

    // 2. Health & Diagnostic Check
    if (url.pathname === "/health" || url.pathname === "/edge-status") {
      const headers = new Headers({ "Content-Type": "application/json" });
      applyCors(headers, request);
      return new Response(
        JSON.stringify({
          status: "online",
          service: "fsm-chat-edge",
          region: request.cf?.colo || "Global",
          activeOrigins: getClusterOrigins(env).length,
          timestamp: new Date().toISOString(),
        }),
        { status: 200, headers }
      );
    }

    // 3. Authenticated WebSocket Upgrade for Edge Chat Streaming (CSWSH + DoS hardened)
    const upgradeHeader = request.headers.get("Upgrade");
    if (upgradeHeader && upgradeHeader.toLowerCase() === "websocket") {
      const wsOrigin = request.headers.get("Origin");
      if (wsOrigin && !isTrustedOrigin(wsOrigin)) {
        const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
        applyCors(headers, request);
        return new Response(
          JSON.stringify({ success: false, message: "Forbidden WebSocket origin" }),
          { status: 403, headers }
        );
      }
      if (!(await hasValidAuthCredential(request, url, env))) {
        const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
        applyCors(headers, request);
        return new Response(
          JSON.stringify({
            success: false,
            authRequired: true,
            message: "Authentication required to connect to Student Chat.",
          }),
          { status: 401, headers }
        );
      }

      // Proxy authenticated WebSocket upgrade directly to the healthy Render chat broker
      const wsOrigins = getClusterOrigins(env);
      for (let i = 0; i < wsOrigins.length; i++) {
        const originTarget = wsOrigins[i];
        try {
          const forwardUrl = originTarget + url.pathname + url.search;
          const wsHeaders = new Headers(request.headers);
          wsHeaders.delete("host");
          wsHeaders.delete("x-worker-secret");
          wsHeaders.delete("x-worker-signature");
          wsHeaders.delete("x-admin-bypass");
          wsHeaders.delete("x-cluster-sync");
          wsHeaders.delete("x-direct-origin");
          wsHeaders.delete("x-via-worker");
          wsHeaders.set("X-Forwarded-Host", url.host);
          const upstreamRes = await fetch(new Request(forwardUrl, { method: request.method, headers: wsHeaders }));
          if (upstreamRes.status === 101 || upstreamRes.webSocket) {
            failedOrigins.delete(originTarget);
            return upstreamRes;
          }
          if (upstreamRes.status >= 500 && i < wsOrigins.length - 1) {
            failedOrigins.set(originTarget, Date.now());
            continue;
          }
          return upstreamRes;
        } catch (_) {
          failedOrigins.set(originTarget, Date.now());
          if (i < wsOrigins.length - 1) continue;
        }
      }
      const wsFailHeaders = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
      applyCors(wsFailHeaders, request);
      return new Response(JSON.stringify({ success: false, message: "Chat WebSocket backend temporarily unavailable" }), {
        status: 503,
        headers: wsFailHeaders,
      });
    }

    // 4. Multi-Origin Cascade Failover Proxy (3 -> 2 -> 1)
    const origins = getClusterOrigins(env);
    if (origins.length === 0) {
      const headers = new Headers({ "Content-Type": "application/json" });
      applyCors(headers, request);
      return new Response(JSON.stringify({ success: false, error: "Backend origins are not configured" }), {
        status: 503,
        headers,
      });
    }

    const hasBody = !["GET", "HEAD"].includes(request.method);
    const reqContentType = (request.headers.get("content-type") || "").toLowerCase();
    const isMultipartUpload =
      hasBody &&
      (reqContentType.includes("multipart/form-data") || url.pathname.includes("/upload"));
    // Never buffer large multipart chat media uploads into 128MB Worker RAM
    const bodyBuf = hasBody && !isMultipartUpload ? await request.arrayBuffer() : null;
    const attempts = isMultipartUpload ? [origins[0]] : origins;

    for (let i = 0; i < attempts.length; i++) {
      const originTarget = attempts[i];
      try {
        const forwardUrl = originTarget + url.pathname + url.search;
        const proxyHeaders = new Headers(request.headers);
        proxyHeaders.delete("host");
        proxyHeaders.delete("x-worker-secret");
        proxyHeaders.delete("x-worker-signature");
        proxyHeaders.delete("x-admin-bypass");
        proxyHeaders.delete("x-cluster-sync");
        proxyHeaders.delete("x-direct-origin");
        proxyHeaders.delete("x-via-worker");
        proxyHeaders.set("X-Forwarded-Host", url.host);

        const proxyInit = {
          method: request.method,
          headers: proxyHeaders,
          redirect: "follow",
          signal: AbortSignal.timeout(isMultipartUpload ? 120000 : 25000),
        };
        if (isMultipartUpload) {
          proxyInit.body = request.body;
          proxyInit.duplex = "half";
        } else if (hasBody && bodyBuf) {
          proxyInit.body = bodyBuf.slice(0);
        }

        const response = await fetch(new Request(forwardUrl, proxyInit));
        const cType = (response.headers.get("content-type") || "").toLowerCase();
        const routingHeader = response.headers.get("x-render-routing") || "";
        const isOriginDown =
          (response.status >= 502 && response.status <= 504) ||
          response.status === 402 ||
          routingHeader.includes("suspend") ||
          (cType.includes("text/html") &&
            url.pathname.startsWith("/api/") &&
            (response.status >= 500 || response.status === 200));

        if (isOriginDown) {
          failedOrigins.set(originTarget, Date.now());
          if (i < attempts.length - 1) continue;
          const downHeaders = new Headers({ "Content-Type": "application/json" });
          applyCors(downHeaders, request);
          return new Response(
            JSON.stringify({ success: false, error: "CLUSTER_WAKING_UP", message: "Chat backend node is waking up. Please retry." }),
            { status: 503, headers: downHeaders }
          );
        } else if (response.status < 500) {
          failedOrigins.delete(originTarget);
        }

        const newHeaders = new Headers();
        for (const [k, v] of response.headers.entries()) {
          if (k.toLowerCase() !== "set-cookie") {
            newHeaders.set(k, v);
          }
        }
        if (typeof response.headers.getSetCookie === "function") {
          for (const c of response.headers.getSetCookie()) {
            newHeaders.append("Set-Cookie", c);
          }
        } else {
          const rawCookie = response.headers.get("set-cookie");
          if (rawCookie) newHeaders.set("set-cookie", rawCookie);
        }
        applyCors(newHeaders, request);
        newHeaders.set("X-Edge-Proxied-By", "fsm-chat-edge");
        newHeaders.set("X-Edge-Colo", request.cf?.colo || "Global");
        newHeaders.set("X-Upstream-Origin", originTarget);
        return new Response(response.body, {
          status: response.status,
          headers: newHeaders,
        });
      } catch (err) {
        failedOrigins.set(originTarget, Date.now());
        if (i < attempts.length - 1) continue;
        const errHeaders = new Headers({ "Content-Type": "application/json" });
        applyCors(errHeaders, request);
        return new Response(JSON.stringify({ error: "Edge Proxy Error", details: err.message }), {
          status: 502,
          headers: errHeaders,
        });
      }
    }

    const failHeaders = new Headers({ "Content-Type": "application/json" });
    applyCors(failHeaders, request);
    return new Response(JSON.stringify({ error: "All chat backend nodes temporarily unreachable" }), {
      status: 503,
      headers: failHeaders,
    });
  },
};
