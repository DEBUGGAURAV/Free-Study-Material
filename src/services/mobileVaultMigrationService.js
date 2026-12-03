/**
 * ============================================================================
 * 🔐 MOBILE VAULT AUTO-HEAL & UNIFIED RE-ENCRYPTION MIGRATION SERVICE
 * ============================================================================
 * Permanently standardizes all user mobile records onto the single active
 * primary encryption key (CRYPTO_MASTER_KEY -> JWT_SECRET fallback):
 *  - Re-encrypts legacy-key ciphertexts (e.g. from CRYPTO_LEGACY_KEYS)
 *  - Re-encrypts broken pre-rotation ciphertexts recovered via plainMobile
 *  - Encrypts legacy plaintext mobile numbers
 *  - Clears exposed plainMobile fields & synchronizes blind-index mobileHash
 *  - NEVER modifies or overwrites undecryptable locked records (100% zero-loss)
 * ============================================================================
 */

const { db } = require("../firebase");
const { ramCache } = require("../utils/ramCache");
const {
  needsMobileReencryption,
  buildStandardizedMobileUpdate,
  getVaultKeyStatus,
} = require("../utils/cryptoVault");

// Deduplicate silent background auto-heals per node lifecycle (bounded to 2,000 IDs)
const healedDocIds = new Set();

/**
 * Non-blocking silent auto-heal: when an individual user record is read during login
 * or admin listing and still uses a legacy key / plainMobile / plaintext, standardize it
 * in the background onto the active primary key.
 */
function autoHealUserMobileIfNeeded(docId, rawDoc) {
  if (!db || !docId || !rawDoc || typeof rawDoc !== "object") return false;
  const key = String(docId);
  if (healedDocIds.has(key)) return false;

  const check = needsMobileReencryption(rawDoc);
  if (!check.needsMigration || !check.readableMobile) {
    if (check.reason === "already_unified" || check.reason === "no_mobile") {
      if (healedDocIds.size > 2000) healedDocIds.clear();
      healedDocIds.add(key);
    }
    return false;
  }

  if (healedDocIds.size > 2000) healedDocIds.clear();
  healedDocIds.add(key);

  const updatePayload = buildStandardizedMobileUpdate(check.readableMobile);

  setImmediate(async () => {
    try {
      await db.collection("users").doc(key).update(updatePayload);
      const emailKey = (rawDoc.email || "").toLowerCase().trim();
      if (ramCache && emailKey) {
        ramCache.delete(`auth_user_${emailKey}`);
      }
      try {
        const { cacheUserInTurso } = require("./tursoUserCacheService");
        if (typeof cacheUserInTurso === "function" && emailKey) {
          cacheUserInTurso({ ...rawDoc, ...updatePayload, id: key, email: emailKey, mobile: check.readableMobile }).catch(() => {});
        }
      } catch (_) {}
      console.log(`[MOBILE-VAULT] ✅ Auto-healed mobile encryption (${check.reason}) for user ${key}`);
    } catch (err) {
      healedDocIds.delete(key); // Allow retry later on transient DB error
      console.warn(`[MOBILE-VAULT] Auto-heal skipped for ${key}:`, err?.message || err);
    }
  });

  return true;
}

/**
 * Full Cluster-Safe Migration & Audit across all documents in `users` collection.
 * - dryRun=true: Audits and returns exact breakdown without writing anything
 * - dryRun=false: Standardizes every recoverable user onto MASTER_KEY_BUFFER in safe batches
 */
async function migrateAllUserMobiles({ dryRun = false, executedBy = "Administrator" } = {}) {
  if (!db) {
    throw new Error("Database connection unavailable.");
  }

  const snap = await db.collection("users").get();
  const report = {
    dryRun: Boolean(dryRun),
    executedBy,
    executedAt: new Date().toISOString(),
    vaultKeyStatus: getVaultKeyStatus(),
    totalScanned: 0,
    alreadyUnified: 0,
    migratedTotal: 0,
    migratedFromLegacyKey: 0,
    migratedFromPlainMobile: 0,
    migratedFromPlaintext: 0,
    migratedCleanupOnly: 0,
    unrecoverableLocked: 0,
    noMobile: 0,
    failedUpdates: 0,
  };

  const pendingWrites = [];

  snap.forEach((doc) => {
    report.totalScanned++;
    const raw = doc.data() || {};
    const check = needsMobileReencryption(raw);

    if (!check.needsMigration) {
      if (check.reason === "already_unified") report.alreadyUnified++;
      else if (check.reason === "locked_unknown_key") report.unrecoverableLocked++;
      else report.noMobile++;
      return;
    }

    if (check.reason === "legacy_key" || check.reason === "double_encrypted") {
      report.migratedFromLegacyKey++;
    } else if (check.reason === "recovered_from_plainMobile") {
      report.migratedFromPlainMobile++;
    } else if (check.reason === "plaintext_mobile") {
      report.migratedFromPlaintext++;
    } else {
      report.migratedCleanupOnly++;
    }

    pendingWrites.push({
      id: doc.id,
      email: (raw.email || "").toLowerCase().trim(),
      readableMobile: check.readableMobile,
      reason: check.reason,
      updatePayload: buildStandardizedMobileUpdate(check.readableMobile),
    });
  });

  if (dryRun) {
    report.needsMigrationTotal = pendingWrites.length;
    return report;
  }

  // Execute updates in safe chunks of 10 concurrent writes (Atlas M0 friendly)
  const BATCH_SIZE = 10;
  for (let i = 0; i < pendingWrites.length; i += BATCH_SIZE) {
    const batch = pendingWrites.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (item) => {
        try {
          await db.collection("users").doc(item.id).update(item.updatePayload);
          healedDocIds.add(String(item.id));
          if (ramCache && item.email) {
            ramCache.delete(`auth_user_${item.email}`);
          }
          report.migratedTotal++;
        } catch (err) {
          report.failedUpdates++;
          console.warn(`[MOBILE-VAULT] Failed to migrate user ${item.id}:`, err?.message || err);
        }
      })
    );
  }

  // Re-sync Turso Edge Users Cache in background so all fast-lookup nodes immediately have clean mobiles
  if (report.migratedTotal > 0) {
    try {
      const { syncAllUsersToTursoCache } = require("./tursoUserCacheService");
      if (typeof syncAllUsersToTursoCache === "function") {
        syncAllUsersToTursoCache().catch(() => {});
      }
    } catch (_) {}
  }

  report.needsMigrationTotal = Math.max(0, pendingWrites.length - report.migratedTotal);
  console.log(
    `[MOBILE-VAULT] 🔐 Migration complete by ${executedBy}: migrated=${report.migratedTotal}, alreadyUnified=${report.alreadyUnified}, locked=${report.unrecoverableLocked}, key=${report.vaultKeyStatus.keySource}#${report.vaultKeyStatus.keyFingerprint}`
  );
  return report;
}

module.exports = {
  autoHealUserMobileIfNeeded,
  migrateAllUserMobiles,
};
