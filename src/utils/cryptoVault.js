/**
 * ============================================================================
 * 🛡️ CRYPTO VAULT - ENTERPRISE MILITARY-GRADE AES-256-GCM ENCRYPTION
 * ============================================================================
 * - Algorithm: AES-256-GCM (Authenticated Encryption with Integrity Check)
 * - Protects: Student Phone Numbers, Security Credentials, Private Messages
 * - Zero Performance Penalty: Hardware-accelerated OpenSSL primitives
 * - Seamless Backward Compatibility: Auto-detects legacy plaintext vs ciphertext
 * - Blind Indexing: HMAC-SHA256 for fast indexed lookups without exposing data
 * ============================================================================
 */

require("dotenv").config();
const crypto = require("crypto");

function stripWrappingQuotes(val) {
  let s = String(val || "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function normalizeMongoVaultSeed(uri) {
  const raw = stripWrappingQuotes(uri);
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return `fsm_cluster_vault_v2:${u.protocol}//${u.username}:${u.password}@${u.host}${u.pathname}`;
  } catch {
    return `fsm_cluster_vault_v2:${raw.split("?")[0]}`;
  }
}

// Master Encryption Key derived from CRYPTO_MASTER_KEY, JWT_SECRET, or ADMIN_PASSWORD (Deterministic across server restarts)
const CONFIGURED_CRYPTO_MASTER_KEY = stripWrappingQuotes(process.env.CRYPTO_MASTER_KEY);
const CONFIGURED_JWT_SECRET = stripWrappingQuotes(process.env.JWT_SECRET);
const CONFIGURED_ADMIN_PASSWORD = stripWrappingQuotes(process.env.ADMIN_PASSWORD);

const MASTER_KEY_SOURCE = CONFIGURED_CRYPTO_MASTER_KEY
  ? "CRYPTO_MASTER_KEY"
  : CONFIGURED_JWT_SECRET
    ? "JWT_SECRET"
    : CONFIGURED_ADMIN_PASSWORD
      ? "ADMIN_PASSWORD"
      : "EPHEMERAL_DEV";

const envMasterKey =
  CONFIGURED_CRYPTO_MASTER_KEY ||
  CONFIGURED_JWT_SECRET ||
  CONFIGURED_ADMIN_PASSWORD;

if (!envMasterKey && process.env.NODE_ENV === "production") {
  throw new Error("CRYPTO_MASTER_KEY, JWT_SECRET, or ADMIN_PASSWORD must be configured in production.");
}

const RAW_KEY = envMasterKey || crypto.randomBytes(32).toString("hex");
const MASTER_KEY_BUFFER = crypto.createHash("sha256").update(RAW_KEY).digest();
const MASTER_KEY_FINGERPRINT = crypto.createHash("sha256").update(MASTER_KEY_BUFFER).digest("hex").slice(0, 12);
const HMAC_KEY_BUFFER = crypto.createHash("sha256").update("hmac_salt_" + RAW_KEY).digest();

const LEGACY_KEYS_LIST = String(process.env.CRYPTO_LEGACY_KEYS || process.env.LEGACY_JWT_SECRETS || "")
  .split(/[\n,]/)
  .map((s) => s.trim())
  .filter(Boolean);

// Fallback candidate keys for zero-downtime decryption across multi-node Render clusters or key rotation
const FALLBACK_KEY_BUFFERS = (() => {
  const rawCandidates = [
    process.env.CRYPTO_MASTER_KEY,
    CONFIGURED_CRYPTO_MASTER_KEY,
    process.env.JWT_SECRET,
    CONFIGURED_JWT_SECRET,
    process.env.ADMIN_PASSWORD,
    CONFIGURED_ADMIN_PASSWORD,
    ...LEGACY_KEYS_LIST,
    ...LEGACY_KEYS_LIST.map(stripWrappingQuotes),
    normalizeMongoVaultSeed(process.env.MONGODB_URI || process.env.MONGO_URI),
  ].filter(Boolean);

  const seen = new Set();
  const bufs = [];
  for (const k of rawCandidates) {
    const strKey = String(k);
    if (!strKey || seen.has(strKey)) continue;
    seen.add(strKey);
    bufs.push(crypto.createHash("sha256").update(strKey).digest());
  }
  if (bufs.length === 0) {
    bufs.push(MASTER_KEY_BUFFER);
  }
  return bufs;
})();

const ALGO = "aes-256-gcm";
const PREFIX = "enc_gcm:";

/**
 * Encrypt a string using AES-256-GCM
 * @param {string} text - Plaintext to encrypt
 * @returns {string} - Formatted ciphertext: enc_gcm:<iv>:<authTag>:<ciphertext>
 */
function encrypt(text) {
  if (text === null || text === undefined || text === "") return text;
  try {
    const str = String(text);
    // 12-byte initialization vector (NIST standard for GCM)
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGO, MASTER_KEY_BUFFER, iv);

    let encrypted = cipher.update(str, "utf8", "hex");
    encrypted += cipher.final("hex");

    const authTag = cipher.getAuthTag().toString("hex");

    return `${PREFIX}${iv.toString("hex")}:${authTag}:${encrypted}`;
  } catch (err) {
    console.warn("[CRYPTO-VAULT] Encryption notice:", err.message);
    return text;
  }
}

/**
 * Decrypt an AES-256-GCM ciphertext
 * @param {string} cipherText - Formatted ciphertext string
 * @returns {string} - Original plaintext
 */
function decryptOnce(cipherText) {
  if (!cipherText || typeof cipherText !== "string") return cipherText;

  // Backward compatibility: If not encrypted with our prefix, return as-is
  if (!cipherText.startsWith(PREFIX)) {
    return cipherText;
  }

  try {
    const raw = cipherText.slice(PREFIX.length);
    const [ivHex, authTagHex, encryptedHex] = raw.split(":");

    if (!ivHex || !authTagHex || !encryptedHex) {
      return cipherText;
    }

    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(authTagHex, "hex");

    // Try primary master key first, then fallback cluster/legacy keys seamlessly
    for (const keyBuf of FALLBACK_KEY_BUFFERS) {
      try {
        const decipher = crypto.createDecipheriv(ALGO, keyBuf, iv);
        decipher.setAuthTag(authTag);
        let decrypted = decipher.update(encryptedHex, "hex", "utf8");
        decrypted += decipher.final("utf8");
        return decrypted;
      } catch (_) {}
    }

    return cipherText;
  } catch (err) {
    // If decryption fails (e.g. wrong key or tampering), return original
    return cipherText;
  }
}

function decrypt(cipherText) {
  if (!cipherText || typeof cipherText !== "string") return cipherText;
  let current = cipherText;
  // Unwrap up to 3 layers cleanly in case a legacy migration double-encrypted a field
  for (let depth = 0; depth < 3; depth++) {
    if (typeof current !== "string" || !current.startsWith(PREFIX)) break;
    const next = decryptOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

function isPlaceholderMobile(val) {
  const s = String(val || "").trim();
  if (!s) return true;
  if (s.startsWith(PREFIX)) return true;
  const lower = s.toLowerCase();
  return (
    lower === "n/a" ||
    lower === "not set" ||
    lower === "none" ||
    lower === "null" ||
    lower === "undefined" ||
    lower.startsWith("encrypted")
  );
}

/**
 * Resolves a clean, human-readable mobile number from a user record.
 * Always prioritizes decrypted `mobile` (so newly updated mobiles win over stale legacy `plainMobile`),
 * and gracefully falls back to `plainMobile`, `phone`, `mobileNumber`, `contact`, or Telegram phone.
 * NEVER leaks raw `enc_gcm:` ciphertext!
 */
function resolveReadableMobile(userObj, fallback = "") {
  if (!userObj || typeof userObj !== "object") return fallback;
  const candidates = [
    userObj.mobile,
    userObj.plainMobile,
    userObj.phone,
    userObj.mobileNumber,
    userObj.contact,
    userObj.telegramDetails?.phone_number,
  ];
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === "") continue;
    const str = String(raw).trim();
    if (!str) continue;
    const dec = str.startsWith(PREFIX) ? decrypt(str) : str;
    if (dec && !isPlaceholderMobile(dec)) {
      return String(dec).trim();
    }
  }
  return fallback;
}

/**
 * Deterministic Blind Index for fast database searches without revealing plaintext
 * @param {string} text - Plaintext (e.g. mobile number)
 * @returns {string} - Blind index hash e.g. bidx_7f8a...
 */
function blindIndex(text) {
  if (!text) return "";
  const clean = String(text).trim().toLowerCase();
  return "bidx_" + crypto.createHmac("sha256", HMAC_KEY_BUFFER).update(clean).digest("hex");
}

/**
 * Encrypt sensitive fields of a user object before saving to Database
 */
function encryptUserObject(user) {
  if (!user || typeof user !== "object") return user;
  const clone = { ...user };

  if (clone.mobile) {
    clone.mobileHash = blindIndex(clone.mobile);
    clone.mobile = encrypt(clone.mobile);
    delete clone.plainMobile;
  }

  if (clone.telegramDetails && typeof clone.telegramDetails === "object") {
    clone.telegramDetailsEnc = encrypt(JSON.stringify(clone.telegramDetails));
  }

  return clone;
}

/**
 * Decrypt sensitive fields of a user object when reading from Database
 */
function decryptUserObject(user) {
  if (!user || typeof user !== "object") return user;
  const clone = { ...user };

  if (clone.telegramDetailsEnc) {
    try {
      const dec = decrypt(clone.telegramDetailsEnc);
      clone.telegramDetails = JSON.parse(dec);
    } catch (_) {}
  }

  const resolvedMobile = resolveReadableMobile(clone, "");
  if (resolvedMobile) {
    clone.mobile = resolvedMobile;
  } else if (clone.mobile && typeof clone.mobile === "string" && clone.mobile.startsWith(PREFIX)) {
    const dec = decrypt(clone.mobile);
    clone.mobile = dec && !dec.startsWith(PREFIX) ? dec : (clone.plainMobile || clone.mobile);
  }

  return clone;
}

function decryptWithSingleKey(cipherText, keyBuf) {
  if (!cipherText || typeof cipherText !== "string" || !cipherText.startsWith(PREFIX)) return null;
  try {
    const raw = cipherText.slice(PREFIX.length);
    const [ivHex, authTagHex, encryptedHex] = raw.split(":");
    if (!ivHex || !authTagHex || !encryptedHex) return null;
    const decipher = crypto.createDecipheriv(ALGO, keyBuf, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
    let decrypted = decipher.update(encryptedHex, "hex", "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  } catch (_) {
    return null;
  }
}

/**
 * Decrypts a ciphertext while reporting whether it was already cleanly encrypted with the active primary key,
 * required a legacy/fallback key, was plaintext, or failed all keys.
 */
function decryptWithKeyInfo(cipherText) {
  if (!cipherText || typeof cipherText !== "string") {
    return { plaintext: cipherText || "", decrypted: false, usedPrimaryKey: false, wasPlaintext: false, layers: 0 };
  }
  if (!cipherText.startsWith(PREFIX)) {
    return { plaintext: cipherText, decrypted: true, usedPrimaryKey: false, wasPlaintext: true, layers: 0 };
  }

  // Fast path: check single-layer decryption with active primary MASTER_KEY_BUFFER
  const primaryOut = decryptWithSingleKey(cipherText, MASTER_KEY_BUFFER);
  if (primaryOut !== null && !primaryOut.startsWith(PREFIX)) {
    return { plaintext: primaryOut, decrypted: true, usedPrimaryKey: true, wasPlaintext: false, layers: 1 };
  }

  let current = cipherText;
  let layers = 0;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof current !== "string" || !current.startsWith(PREFIX)) break;
    const next = decryptOnce(current);
    if (next === current) break;
    current = next;
    layers += 1;
  }
  const ok = typeof current === "string" && !current.startsWith(PREFIX);
  return {
    plaintext: current,
    decrypted: ok,
    usedPrimaryKey: false,
    wasPlaintext: false,
    layers,
  };
}

/**
 * Inspects a raw user document to determine if its mobile field should be silently standardized
 * onto the active primary encryption key (zero data loss: never flags undecryptable records!).
 */
function needsMobileReencryption(userObj) {
  if (!userObj || typeof userObj !== "object") {
    return { needsMigration: false, reason: "no_user", readableMobile: "" };
  }
  const readableMobile = resolveReadableMobile(userObj, "");
  if (!readableMobile) {
    const rawEncLocked = typeof userObj.mobile === "string" && userObj.mobile.startsWith(PREFIX);
    return {
      needsMigration: false,
      reason: rawEncLocked ? "locked_unknown_key" : "no_mobile",
      readableMobile: "",
    };
  }

  const rawMobile = typeof userObj.mobile === "string" ? userObj.mobile.trim() : "";
  const hasLeftoverPlainMobile = Boolean(userObj.plainMobile && String(userObj.plainMobile).trim());
  const expectedHash = blindIndex(readableMobile);
  const hashMismatch = userObj.mobileHash !== expectedHash;

  if (!rawMobile || !rawMobile.startsWith(PREFIX)) {
    return { needsMigration: true, reason: "plaintext_mobile", readableMobile };
  }

  const info = decryptWithKeyInfo(rawMobile);
  if (!info.decrypted) {
    // Recovered via plainMobile / phone fallback while `mobile` held a broken legacy ciphertext
    return { needsMigration: true, reason: "recovered_from_plainMobile", readableMobile };
  }
  if (info.layers > 1) {
    return { needsMigration: true, reason: "double_encrypted", readableMobile };
  }
  if (!info.usedPrimaryKey) {
    return { needsMigration: true, reason: "legacy_key", readableMobile };
  }
  if (hasLeftoverPlainMobile || hashMismatch) {
    return { needsMigration: true, reason: hasLeftoverPlainMobile ? "cleanup_plainMobile" : "sync_mobileHash", readableMobile };
  }

  return { needsMigration: false, reason: "already_unified", readableMobile };
}

/**
 * Builds the canonical DB update payload to standardize a verified readable mobile onto MASTER_KEY_BUFFER.
 */
function buildStandardizedMobileUpdate(readableMobile) {
  const clean = String(readableMobile || "").trim();
  return {
    mobile: clean ? encrypt(clean) : "",
    mobileHash: clean ? blindIndex(clean) : "",
    plainMobile: "",
    mobileVaultKeyFp: MASTER_KEY_FINGERPRINT,
    mobileMigratedAt: new Date().toISOString(),
  };
}

/**
 * Safe, non-secret diagnostic snapshot of the active encryption vault key on this node.
 */
function getVaultKeyStatus() {
  return {
    keySource: MASTER_KEY_SOURCE,
    keyFingerprint: MASTER_KEY_FINGERPRINT,
    hasDedicatedMasterKey: Boolean(CONFIGURED_CRYPTO_MASTER_KEY),
    legacyKeysCount: LEGACY_KEYS_LIST.length,
    totalDecryptCandidates: FALLBACK_KEY_BUFFERS.length,
  };
}

module.exports = {
  encrypt,
  decrypt,
  decryptWithKeyInfo,
  blindIndex,
  encryptUserObject,
  decryptUserObject,
  resolveReadableMobile,
  isPlaceholderMobile,
  needsMobileReencryption,
  buildStandardizedMobileUpdate,
  getVaultKeyStatus,
};

