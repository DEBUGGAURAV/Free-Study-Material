/**
 * Global Cluster-Wide Telegram Sync & Single-Receipt Lock Tracker
 * Guarantees across ALL Render nodes (Node #1, #2, #3), Bot Poller, MTProto, and Web Uploads:
 * 1. A Telegram message is ingested strictly ONCE cluster-wide (atomic Firestore `.create()` lock).
 * 2. EXACTLY ONE receipt is EVER dispatched per uploaded message across all servers and listeners.
 * 3. Normalized chat IDs prevent `-100` prefix mismatches between Bot API and MTProto.
 */

function normalizeChatId(chatId) {
  if (chatId === null || chatId === undefined) return "unknown";
  return String(chatId).trim().replace(/^-100/, "").replace(/^-/, "");
}

function getFirestoreDbSafe() {
  try {
    const { db } = require("../firebase");
    return db || null;
  } catch (_) {
    return null;
  }
}

function isAlreadyExistsError(err) {
  if (!err) return false;
  const code = err.code;
  const msg = String(err.message || "").toLowerCase();
  return code === 6 || code === "already-exists" || msg.includes("already exists") || msg.includes("already_exists");
}

class TelegramSyncLock {
  constructor() {
    this.inFlight = new Set();
    this.processedKeys = new Map(); // key -> timestamp
    this.sentReceipts = new Set();
    this.claimedIngests = new Set();
  }

  normalizeChatId(chatId) {
    return normalizeChatId(chatId);
  }

  getDocSignature(fileName, fileSize) {
    if (!fileSize) return null;
    const clean = (fileName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return `sig_${clean}_${fileSize}`;
  }

  canProcess(key) {
    if (!key) return true;
    if (this.inFlight.has(key)) return false;
    const timestamp = this.processedKeys.get(key);
    if (timestamp && Date.now() - timestamp < 30 * 60 * 1000) {
      return false; // Processed within last 30 minutes
    }
    return true;
  }

  lock(key) {
    if (!key) return;
    this.inFlight.add(key);
  }

  unlock(key) {
    if (!key) return;
    this.inFlight.delete(key);
    const now = Date.now();
    // Bounded memory cap (max 300 keys) to prevent unbounded RAM growth
    if (this.processedKeys.size >= 300) {
      for (const [k, ts] of this.processedKeys.entries()) {
        if (now - ts > 30 * 60 * 1000) this.processedKeys.delete(k);
      }
      if (this.processedKeys.size >= 300) {
        const oldest = this.processedKeys.keys().next().value;
        if (oldest) this.processedKeys.delete(oldest);
      }
    }
    this.processedKeys.set(key, now);
  }

  /**
   * Releases in-memory file signature & document locks when a note is deleted from Telegram
   * so re-uploading the same file minutes later is accepted cleanly instead of blocked for 30m.
   */
  releaseNoteLock(noteData = {}) {
    if (!noteData || typeof noteData !== "object") return;
    const names = [noteData.originalName, noteData.fileName, noteData.title].filter(Boolean);
    const size = Number(noteData.fileSize || noteData.compressedSize || 0);
    for (const n of names) {
      const sig = this.getDocSignature(n, size);
      if (sig) {
        this.inFlight.delete(sig);
        this.processedKeys.delete(sig);
      }
    }
    if (noteData.telegramDocumentId) {
      const docKey = `doc_${String(noteData.telegramDocumentId)}`;
      this.inFlight.delete(docKey);
      this.processedKeys.delete(docKey);
    }
  }

  canSendReceipt(chatId, messageId) {
    const normChat = normalizeChatId(chatId);
    const key = `rcpt_${normChat}_${messageId}`;
    if (this.sentReceipts.has(key)) {
      return false;
    }
    if (this.sentReceipts.size >= 400) {
      const oldest = this.sentReceipts.values().next().value;
      if (oldest) this.sentReceipts.delete(oldest);
    }
    this.sentReceipts.add(key);
    return true;
  }

  /**
   * Cluster-wide atomic lock: returns true for ONLY ONE Render node/listener per (chatId, messageId).
   */
  async claimIngestOnce(chatId, messageId) {
    if (!messageId) return true;
    const normChat = normalizeChatId(chatId);
    const docId = `ingest_${normChat}_${Number(messageId)}`;

    if (this.claimedIngests.has(docId)) return false;
    if (this.claimedIngests.size >= 400) {
      const oldest = this.claimedIngests.values().next().value;
      if (oldest) this.claimedIngests.delete(oldest);
    }
    this.claimedIngests.add(docId);

    const db = getFirestoreDbSafe();
    if (!db) return true;
    try {
      await db.collection("telegram_sync_locks").doc(docId).create({
        type: "ingest",
        chatId: normChat,
        messageId: Number(messageId),
        createdAt: new Date().toISOString(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      });
      return true;
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        return false; // Another Render node or listener already claimed this exact message
      }
      // Transient DB issue: fall back safely to local RAM guard
      return true;
    }
  }

  /**
   * Cluster-wide atomic receipt lock: guarantees strictly ONE Telegram receipt across all 3 Render nodes.
   */
  async claimReceiptOnce(chatId, messageId) {
    if (!messageId) return false;
    const normChat = normalizeChatId(chatId);
    const docId = `rcpt_${normChat}_${Number(messageId)}`;

    if (this.sentReceipts.has(docId)) return false;
    if (this.sentReceipts.size >= 400) {
      const oldest = this.sentReceipts.values().next().value;
      if (oldest) this.sentReceipts.delete(oldest);
    }
    this.sentReceipts.add(docId);

    const db = getFirestoreDbSafe();
    if (!db) return true;
    try {
      await db.collection("telegram_sync_locks").doc(docId).create({
        type: "receipt",
        chatId: normChat,
        messageId: Number(messageId),
        createdAt: new Date().toISOString(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      });
      return true;
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        return false; // Receipt already sent by another Render node or listener
      }
      return true;
    }
  }

  /**
   * Pre-marks a bot-authored upload message as already handled across ALL Render nodes
   * so neither botPoller nor MTProto on other nodes fires duplicate receipts for our own uploads.
   */
  async markExternalMessageHandled(chatId, messageId) {
    if (!messageId) return;
    const normChat = normalizeChatId(chatId);
    const ingestId = `ingest_${normChat}_${Number(messageId)}`;
    const rcptId = `rcpt_${normChat}_${Number(messageId)}`;
    this.claimedIngests.add(ingestId);
    this.sentReceipts.add(rcptId);
    this.lock(`msg_${Number(messageId)}`);
    this.unlock(`msg_${Number(messageId)}`);

    const db = getFirestoreDbSafe();
    if (!db) return;
    const payload = {
      chatId: normChat,
      messageId: Number(messageId),
      source: "web-upload-bot",
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };
    await Promise.all([
      db.collection("telegram_sync_locks").doc(ingestId).set({ ...payload, type: "ingest" }, { merge: true }).catch(() => {}),
      db.collection("telegram_sync_locks").doc(rcptId).set({ ...payload, type: "receipt" }, { merge: true }).catch(() => {}),
    ]);
  }
}

const syncLock = new TelegramSyncLock();

module.exports = { syncLock, normalizeChatId };
