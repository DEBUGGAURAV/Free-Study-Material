const DEFAULT_CLUSTER_URLS = [
  "https://freestudymaterial.onrender.com",
  "https://freestudymaterial1.onrender.com",
  "https://freestudymaterial2.onrender.com",
];

const CANONICAL_NODE_ORDER = new Map([
  ["freestudymaterial.onrender.com", 0],
  ["freestudymaterial1.onrender.com", 1],
  ["freestudymaterial2.onrender.com", 2],
]);

function sortCanonicalClusterUrls(urls = []) {
  return [...urls].sort((a, b) => {
    let hostA = "";
    let hostB = "";
    try { hostA = new URL(a).hostname.toLowerCase(); } catch {}
    try { hostB = new URL(b).hostname.toLowerCase(); } catch {}
    const rankA = CANONICAL_NODE_ORDER.has(hostA) ? CANONICAL_NODE_ORDER.get(hostA) : 99;
    const rankB = CANONICAL_NODE_ORDER.has(hostB) ? CANONICAL_NODE_ORDER.get(hostB) : 99;
    return rankA - rankB;
  });
}

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function getBackendClusterUrls() {
  const configuredUrls = (process.env.BACKEND_CLUSTER_URLS || "")
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);

  if (configuredUrls.length >= 3) {
    return sortCanonicalClusterUrls([...new Set(configuredUrls)]);
  }

  const fallbackUrl =
    process.env.CLIENT_URL ||
    process.env.SITE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    (process.env.RENDER_EXTERNAL_HOSTNAME
      ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}`
      : "");
  const normalizedFallback = normalizeOrigin(fallbackUrl);

  const result = [];
  if (configuredUrls.length > 0) {
    result.push(...configuredUrls);
  } else if (normalizedFallback && !normalizedFallback.includes("pages.dev")) {
    result.push(normalizedFallback);
  }

  for (const def of DEFAULT_CLUSTER_URLS) {
    if (!result.includes(def) && result.length < 3) {
      result.push(def);
    }
  }

  return sortCanonicalClusterUrls(result.length >= 3 ? [...new Set(result)] : DEFAULT_CLUSTER_URLS);
}

module.exports = { getBackendClusterUrls, DEFAULT_CLUSTER_URLS };
