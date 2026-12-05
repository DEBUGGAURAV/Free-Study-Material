/**
 * Academic Cloud Global Site & Hosting Configuration (Frontend Client)
 * Centralizes platform branding, domain detection, and multi-cloud hosting settings.
 * 
 * Changing your Site Name or Hosting Platform in the future:
 * Simply set in your .env or hosting environment variables:
 *   VITE_SITE_NAME="Your New Platform Name"
 *   VITE_SITE_VAULT_NAME="Your Vault Name"
 *   VITE_SITE_TAGLINE="Academic Cloud & Notes Vault"
 */

export const SITE_NAME =
  import.meta.env.VITE_SITE_NAME || "Free Study Material";

export const SITE_VAULT_NAME =
  import.meta.env.VITE_SITE_VAULT_NAME || `${SITE_NAME} Vault`;

export const SITE_TAGLINE =
  import.meta.env.VITE_SITE_TAGLINE || "Academic Cloud & Notes Vault";

export const SITE_DESCRIPTION =
  import.meta.env.VITE_SITE_DESCRIPTION ||
  `${SITE_NAME} — High performance university study notes, engineering blueprints, and cloud lecture archives.`;

export const FALLBACK_TELEGRAM_GROUP_URL = "https://t.me/AKTUNOTESGROUP";

/**
 * Safely normalizes any Telegram group/channel link or @handle into an https://t.me/... URL.
 * Rejects dangerous protocols and falls back cleanly when invalid or empty.
 */
export function normalizeTelegramUrl(rawInput, fallback = FALLBACK_TELEGRAM_GROUP_URL) {
  const safeFallback = fallback || FALLBACK_TELEGRAM_GROUP_URL;
  const cleaned = String(rawInput ?? "")
    .replace(/[\r\n\t<>'"`\\\s]/g, "")
    .trim();
  if (!cleaned || /^(?:javascript|data|vbscript):/i.test(cleaned)) {
    return safeFallback;
  }
  if (cleaned.startsWith("@")) {
    const handle = cleaned.slice(1).replace(/[^a-zA-Z0-9_/+_-]/g, "");
    return handle ? `https://t.me/${handle}` : safeFallback;
  }
  if (/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i.test(cleaned)) {
    const withoutProto = cleaned.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
    return `https://${withoutProto.replace(/\/+$/, "")}`;
  }
  if (/^[a-zA-Z0-9_]{3,64}$/.test(cleaned)) {
    return `https://t.me/${cleaned}`;
  }
  try {
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    const parsed = new URL(withProto);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch (_) {}
  return safeFallback;
}

/**
 * Extracts a compact display handle (e.g. @AKTUNOTESGROUP or "Community") from a Telegram URL.
 */
export function getTelegramHandle(url) {
  const normalized = normalizeTelegramUrl(url);
  try {
    const parsed = new URL(normalized);
    const segment = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
    if (!segment || segment.startsWith("+") || segment === "joinchat") {
      return "Official Group";
    }
    return `@${segment}`;
  } catch (_) {
    return "@AKTUNOTESGROUP";
  }
}

export const DEFAULT_TELEGRAM_GROUP_URL = normalizeTelegramUrl(
  import.meta.env.VITE_TELEGRAM_GROUP_URL || FALLBACK_TELEGRAM_GROUP_URL,
  FALLBACK_TELEGRAM_GROUP_URL
);

export const DEFAULT_CLUSTER_URLS = [
  "https://freestudymaterial.onrender.com",
  "https://freestudymaterial1.onrender.com",
  "https://freestudymaterial2.onrender.com",
];

export const BACKEND_CLUSTER_URLS = (() => {
  const canonicalRank = new Map([
    ["freestudymaterial.onrender.com", 0],
    ["freestudymaterial1.onrender.com", 1],
    ["freestudymaterial2.onrender.com", 2],
  ]);
  const envUrls = (import.meta.env.VITE_BACKEND_CLUSTER_URLS || "")
    .split(",")
    .map((url) => {
      try {
        const parsed = new URL(String(url || "").trim());
        return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : "";
      } catch {
        return "";
      }
    })
    .filter((url, index, urls) => url && urls.indexOf(url) === index);

  const merged = [...envUrls];
  for (const def of DEFAULT_CLUSTER_URLS) {
    if (!merged.includes(def)) {
      merged.push(def);
    }
  }
  const list = merged.length > 0 ? merged : DEFAULT_CLUSTER_URLS;
  return [...list].sort((a, b) => {
    let ha = "";
    let hb = "";
    try { ha = new URL(a).hostname.toLowerCase(); } catch {}
    try { hb = new URL(b).hostname.toLowerCase(); } catch {}
    const ra = canonicalRank.has(ha) ? canonicalRank.get(ha) : 99;
    const rb = canonicalRank.has(hb) ? canonicalRank.get(hb) : 99;
    return ra - rb;
  });
})();

/**
 * Returns current browser hostname or configured domain
 */
export function getClientDomain() {
  if (typeof window !== "undefined" && window.location && window.location.host) {
    return window.location.host;
  }
  return import.meta.env.VITE_SITE_DOMAIN || "";
}

/**
 * Returns current browser origin or configured client URL
 */
export function getClientOrigin() {
  if (typeof window !== "undefined" && window.location && window.location.origin) {
    return window.location.origin;
  }
  return import.meta.env.VITE_CLIENT_URL || "";
}
