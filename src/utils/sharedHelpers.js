/**
 * Shared Backend Utility Helpers (Single Source of Truth)
 * Consolidates identical security, formatting, and bounded-cache helpers
 * previously duplicated across middlewares, routes, services, and Telegram workers.
 */

const crypto = require("crypto");

/**
 * Constant-time string secret comparison (prevents timing side-channel attacks).
 */
function safeSecretEqual(supplied, expected) {
  if (!supplied || !expected || typeof supplied !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Escapes HTML special characters safely for Telegram HTML messages & templates.
 */
function escapeHtml(str) {
  if (!str && str !== 0) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Formats file byte size into human-readable B / KB / MB label.
 */
function formatRealSize(bytes) {
  const num = Number(bytes || 0);
  if (!num || num <= 0) return "PDF";
  if (num < 1024) return `${num} B`;
  const kb = num / 1024;
  const mb = num / (1024 * 1024);
  if (mb < 0.1) {
    return `${kb.toFixed(1)} KB (${mb.toFixed(2)} MB)`;
  }
  return `${mb.toFixed(2)} MB`;
}

/**
 * Normalizes a PDF/note title for duplicate detection across Bot Poller & MTProto.
 */
function normalizeNoteTitle(str) {
  if (!str) return "";
  return String(str)
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[_\-–—]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

/**
 * Inserts into a Map with strict FIFO size cap to prevent unbounded RAM growth.
 */
function boundedMapSet(map, key, value, maxSize = 1000) {
  if (!map) return;
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

/**
 * Inserts into a Set with strict FIFO size cap to prevent unbounded RAM growth.
 */
function boundedSetAdd(set, value, maxSize = 1000) {
  if (!set) return;
  if (set.has(value)) return;
  if (set.size >= maxSize) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(value);
}

module.exports = {
  safeSecretEqual,
  escapeHtml,
  formatRealSize,
  normalizeNoteTitle,
  boundedMapSet,
  boundedSetAdd,
};
