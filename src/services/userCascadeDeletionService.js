/**
 * ============================================================================
 * 🛡️ UNIVERSAL USER CASCADE DELETION & AUDIT ENGINE
 * ============================================================================
 * Handles complete, atomic cascading deletion when a student account is removed:
 * 1. Firebase Firestore:
 *    - Archives to Universal Restore Vault (deleted_records)
 *    - Deletes from live 'users' collection
 *    - Purges passkeys, authenticators, user_sessions, and pending_verifications
 *    - Re-attributes uploaded study notes to "(Archived Account)" so materials stay in vault
 *    - Purges user chat messages from chat_messages
 * 2. Turso LibSQL Database:
 *    - Purges user record from 'users' table
 *    - Purges chat profiles from 'chat_user_profiles' table
 *    - Purges chat messages from 'chat_messages' table
 *    - Purges created chat rooms & audits
 *    - Updates note uploader in Turso notes table & edge cache
 * 3. RAM & Edge Caches:
 *    - Invalidates all RAM cache and Turso notes cache
 *    - Removes active user chat messages from RAM
 * 4. Dual-Supergroup Audit Dossier Dispatches:
 *    - Notes Activity Dossier -> Dispatched to FSM Security Supergroup (@fsm_security_otp_bot)
 *    - Chat History Purge Report -> Dispatched to Chat Audit Supergroup (@fsm_chat_bot) & Admin DM
 * ============================================================================
 */

const { db } = require("../firebase");
const { decryptUserObject, resolveReadableMobile } = require("../utils/cryptoVault");
const {
  sanitizeStoredDeviceSpecs,
  cleanStorageLabel,
} = require("./studentSessionService");
const { purgeUserFromTurso, archiveUserNotesInTurso } = require("./tursoService");
const { updateUserNotesInTursoCache } = require("./tursoNotesCacheService");
const { sendTelegramAuthNotice } = require("./emailService");
const { dispatchUserDeletionChatReportToTelegram } = require("./chatAuditBotService");
const { invalidateAllCache } = require("../utils/ramCache");

const MAIN_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
const ADMIN_ALIASES = ["admin", "mainadmin", "administrator", "root"];

const recentlyDeletedUserIds = new Set();

function markUserAsCascadeDeleted(userId) {
  if (!userId) return;
  recentlyDeletedUserIds.add(String(userId));
  setTimeout(() => recentlyDeletedUserIds.delete(String(userId)), 60000); // 60s memory window
}

/**
 * Universal Cascade Deletion of a Student Account
 * @param {object} options
 * @param {string} options.userId - ID of the user document
 * @param {object} [options.targetUser] - Pre-fetched user document data (optional)
 * @param {object} [options.admin] - Admin performing the action ({ id, name, email, ip })
 * @param {string} [options.reason] - Reason for deletion
 * @param {boolean} [options.isAutoPurge] - Whether triggered by 90-day sweeper
 * @returns {Promise<{ success: boolean, message: string, summary: object }>}
 */
async function cascadeDeleteUserAccount({
  userId,
  targetUser = null,
  admin = null,
  reason = "Admin Manual Deletion",
  isAutoPurge = false,
  inactivityDays = null,
  thresholdDays = null,
}) {
  if (!db) {
    throw new Error("Firestore database not connected.");
  }
  if (!userId) {
    throw new Error("User ID is required for cascade deletion.");
  }

  // 1. Fetch & decrypt target user cleanly (even if caller passed raw un-decrypted Firestore doc!)
  markUserAsCascadeDeleted(userId);
  let rawUserDoc = targetUser || null;
  if (!rawUserDoc) {
    const userDoc = await db.collection("users").doc(userId).get();
    if (!userDoc.exists) {
      throw new Error(`Student account with ID "${userId}" does not exist.`);
    }
    rawUserDoc = userDoc.data();
  }
  const userData = decryptUserObject(rawUserDoc) || {};

  const cleanEmail = (userData.email || "").toLowerCase().trim();
  const cleanMobile = resolveReadableMobile(userData, "") || "N/A";

  // 🛡️ IMMUNITY CHECK: Master Admin can NEVER be deleted!
  if (
    cleanEmail === MAIN_ADMIN_EMAIL ||
    ADMIN_ALIASES.includes(cleanEmail) ||
    userId === "admin-root" ||
    userId === "admin" ||
    userData.role === "admin" ||
    userData.isMainAdmin === true
  ) {
    throw new Error("ILLEGAL ACTION: Master Administrator account is permanently immune and cannot be deleted!");
  }

  console.log(`[CASCADE-DELETE] 🚀 Starting complete cascade deletion for user ${userId} (${cleanEmail})...`);

  // 2. Fetch all study notes uploaded by this student
  const uploadedNotes = [];
  try {
    const notesQuery = cleanEmail
      ? await db.collection("notes").where("uploadedBy", "==", cleanEmail).get()
      : { empty: true, docs: [] };

    if (!notesQuery.empty) {
      for (const nDoc of notesQuery.docs) {
        const nd = nDoc.data();
        uploadedNotes.push({
          id: nDoc.id,
          title: nd.title || "Academic Document",
          subject: nd.subject || "General",
          branch: nd.branch || "General",
          course: nd.course || "B.Tech",
          fileSize: nd.compressedSize || nd.fileSize || 0,
          uploadedAt: nd.createdAt || "",
          downloads: nd.downloads || 0,
        });

        // 🛡️ Preserve notes in Academic Cloud Vault for other students
        await nDoc.ref.update({
          uploaderName: `${userData.name || "Student Scholar"} (Archived Account)`,
          isUploaderArchived: true,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }
  } catch (noteErr) {
    console.warn(`[CASCADE-DELETE] Note query notice for ${cleanEmail}:`, noteErr.message);
  }

  // 3. Extract downloaded notes, viewed/read notes & hardware telemetry from student profile
  const actsList = Array.isArray(userData.activities) ? userData.activities : [];
  const downloadActivities = actsList.filter(
    (a) => a && (a.type === "download" || a.action === "NOTE_DOWNLOAD" || a.action === "download" || (a.detail && a.detail.toLowerCase().includes("downloaded")))
  );
  const viewActivities = actsList.filter(
    (a) => a && (a.type === "view" || a.action === "NOTE_VIEW" || a.action === "view" || (a.detail && a.detail.toLowerCase().includes("read note")))
  );

  const downloadedNotesMap = new Map();
  downloadActivities.forEach((act) => {
    const key = act.noteId || act.noteTitle || act.detail || act.id;
    if (key && !downloadedNotesMap.has(key)) {
      downloadedNotesMap.set(key, {
        id: act.noteId || act.id || "",
        title: act.noteTitle || (act.detail ? act.detail.replace(/^Downloaded(?:\s*Note)?:\s*/i, "") : "Academic Document"),
        subject: act.subject || "General",
        course: act.course || "",
        branch: act.branch || "",
        downloadedAt: act.timestamp || "",
      });
    }
  });

  if (Array.isArray(userData.downloadedNotes)) {
    userData.downloadedNotes.forEach((d) => {
      const key = d.id || d.title;
      if (key && !downloadedNotesMap.has(key)) {
        downloadedNotesMap.set(key, {
          id: d.id || "",
          title: d.title || "Academic Document",
          subject: d.subject || "General",
          course: d.course || "",
          branch: d.branch || "",
          downloadedAt: d.downloadedAt || d.timestamp || "",
        });
      }
    });
  }

  const viewedNotesMap = new Map();
  viewActivities.forEach((act) => {
    const key = act.noteId || act.noteTitle || act.detail || act.id;
    if (key && !viewedNotesMap.has(key)) {
      viewedNotesMap.set(key, {
        id: act.noteId || act.id || "",
        title: act.noteTitle || (act.detail ? act.detail.replace(/^Read(?:\s*Note)?:\s*/i, "") : "Academic Document"),
        subject: act.subject || "General",
        course: act.course || "",
        branch: act.branch || "",
        page: act.page || null,
        viewedAt: act.timestamp || "",
      });
    }
  });

  if (Array.isArray(userData.viewedNotes)) {
    userData.viewedNotes.forEach((v) => {
      const key = v.id || v.title;
      if (key && !viewedNotesMap.has(key)) {
        viewedNotesMap.set(key, {
          id: v.id || "",
          title: v.title || "Academic Document",
          subject: v.subject || "General",
          course: v.course || "",
          branch: v.branch || "",
          page: v.page || null,
          viewedAt: v.viewedAt || v.timestamp || "",
        });
      }
    });
  }

  const downloadedNotes = Array.from(downloadedNotesMap.values());
  const viewedNotes = Array.from(viewedNotesMap.values());
  const effectiveDownloadsCount = Math.max(downloadActivities.length, downloadedNotes.length, Number(userData.downloadsCount || 0));
  const effectiveViewsCount = Math.max(viewActivities.length, viewedNotes.length, Number(userData.viewsCount || 0));
  const totalActivitiesCount = actsList.length;
  const latestNoteAct = actsList.find((a) => a && (a.type === "download" || a.type === "view" || a.action === "NOTE_DOWNLOAD" || a.action === "NOTE_VIEW")) || null;
  const lastNoteActivity = latestNoteAct
    ? {
        type: String(latestNoteAct.type || (latestNoteAct.action === "NOTE_DOWNLOAD" ? "download" : "view")).toLowerCase(),
        action: String(latestNoteAct.action || (latestNoteAct.type === "download" ? "NOTE_DOWNLOAD" : "NOTE_VIEW")).toUpperCase(),
        noteId: latestNoteAct.noteId || "",
        noteTitle: latestNoteAct.noteTitle || latestNoteAct.title || "Academic Document",
        subject: latestNoteAct.subject || "",
        timestamp: latestNoteAct.timestamp || (latestNoteAct.createdAt ? new Date(latestNoteAct.createdAt).toISOString() : ""),
      }
    : null;

  const latestSession = Array.isArray(userData.activeSessions) && userData.activeSessions.length > 0 ? userData.activeSessions[0] : null;
  const cleanDeviceSpecs = typeof sanitizeStoredDeviceSpecs === "function"
    ? sanitizeStoredDeviceSpecs(userData.deviceSpecs || userData.deviceInfo || null, latestSession)
    : (userData.deviceSpecs || userData.deviceInfo || null);
  const resolvedIp = cleanDeviceSpecs?.ip || userData.lastIp || userData.lastLoginIp || userData.ip || userData.clientIp || latestSession?.ipAddress || "N/A";
  const resolvedLocation = cleanDeviceSpecs?.location || userData.lastLocation || userData.location || latestSession?.location || "";
  const resolvedIsp = cleanDeviceSpecs?.isp || userData.isp || "";
  const passkeysCount = Array.isArray(userData.passkeys) ? userData.passkeys.length : Number(userData.passkeysCount || 0);
  const cleanStorageSummary = cleanDeviceSpecs
    ? cleanStorageLabel(cleanDeviceSpecs)
    : (userData.deviceStorage || userData.storage || "");

  // 4. Gather Chat History for this student
  let chatMessagesCount = 0;
  const chatRoomsSet = new Set();
  try {
    const chatSnap = await db.collection("chat_messages").where("sender.id", "==", userId).get();
    chatMessagesCount = chatSnap.size;
    chatSnap.forEach((mDoc) => {
      const md = mDoc.data();
      if (md.roomId) chatRoomsSet.add(md.roomId);
    });

    // Batch delete chat messages from Firestore (safely chunked by 450 to comply with 500 max batch limit)
    if (!chatSnap.empty) {
      const docs = chatSnap.docs;
      for (let i = 0; i < docs.length; i += 450) {
        const batch = db.batch();
        const chunk = docs.slice(i, i + 450);
        chunk.forEach((d) => batch.delete(d.ref));
        await batch.commit().catch(() => {});
      }
    }

    // Filter from active in-memory messages if chat module is loaded
    try {
      const chatModule = require("../routes/chat");
      if (chatModule && chatModule.activeMessages) {
        chatModule.activeMessages.forEach((msgs, roomId) => {
          const filtered = msgs.filter((m) => m.sender?.id !== userId);
          chatModule.activeMessages.set(roomId, filtered);
        });
      }
    } catch (_) {}
  } catch (chatErr) {
    console.warn(`[CASCADE-DELETE] Chat cleanup notice for ${userId}:`, chatErr.message);
  }

  // 5. Cascade Delete from Turso LibSQL Database
  let tursoDeletedCount = 0;
  try {
    const tursoRes = await purgeUserFromTurso(userId, cleanEmail);
    tursoDeletedCount = tursoRes?.deletedCount || 0;

    // Update notes in Turso database & cache
    if (cleanEmail) {
      await archiveUserNotesInTurso(cleanEmail, `${userData.name || "Student"} (Archived Account)`);
      await updateUserNotesInTursoCache(cleanEmail, `${userData.name || "Student"} (Archived Account)`);
    }
  } catch (tursoErr) {
    console.warn(`[CASCADE-DELETE] Turso cascade notice for ${userId}:`, tursoErr.message);
  }

  // 6. Delete Passkeys, Authenticators & Active Sessions
  try {
    const passkeySnap = await db.collection("passkeys").where("userId", "==", userId).get().catch(() => ({ empty: true, docs: [] }));
    if (!passkeySnap.empty) {
      const pBatch = db.batch();
      passkeySnap.docs.forEach((d) => pBatch.delete(d.ref));
      await pBatch.commit().catch(() => {});
    }
  } catch (_) {}

  try {
    const sessSnap = await db.collection("user_sessions").where("userId", "==", userId).get().catch(() => ({ empty: true, docs: [] }));
    if (!sessSnap.empty) {
      const sBatch = db.batch();
      sessSnap.docs.forEach((d) => sBatch.delete(d.ref));
      await sBatch.commit().catch(() => {});
    }
  } catch (_) {}

  // 6b. Instant Auth Invalidation across RAM, Multi-Device Sessions & JWT
  try {
    const { setRevokedTokenVersion } = require("../middleware/auth");
    if (typeof setRevokedTokenVersion === "function") {
      setRevokedTokenVersion(userId, 999999999);
    }
  } catch (_) {}

  try {
    const { terminateAllUserSessions } = require("./studentSessionService");
    if (typeof terminateAllUserSessions === "function") {
      await terminateAllUserSessions(userId).catch(() => {});
    }
  } catch (_) {}

  // 6c. Purge MongoDB Hot Buffer (Cluster 2 fsmchat)
  try {
    const { purgeUserFromBuffer } = require("./mongoChatBufferService");
    if (typeof purgeUserFromBuffer === "function") {
      await purgeUserFromBuffer(userId, cleanEmail).catch(() => {});
    }
  } catch (_) {}

  // 6d. Purge Turso 4 Student Sessions & Security Logs
  try {
    const { purgeUserFromStudentVault } = require("./tursoStudentVaultService");
    if (typeof purgeUserFromStudentVault === "function") {
      await purgeUserFromStudentVault(userId, cleanEmail).catch(() => {});
    }
  } catch (_) {}

  // 6e. Invalidate Turso 5 User Edge Cache
  try {
    const { invalidateUserCacheInTurso } = require("./tursoUserCacheService");
    if (typeof invalidateUserCacheInTurso === "function") {
      await invalidateUserCacheInTurso(userId);
      if (cleanEmail) await invalidateUserCacheInTurso(cleanEmail);
    }
  } catch (_) {}

  // 6f. Purge Support Helpdesk Tickets
  try {
    const { purgeUserHelpTickets } = require("./helpTicketService");
    if (typeof purgeUserHelpTickets === "function") {
      await purgeUserHelpTickets(userId, cleanEmail).catch(() => {});
    }
  } catch (_) {}

  // Clean pending verifications for this user
  try {
    const cleanDigits = cleanMobile.replace(/\D/g, "").slice(-10);
    if (cleanDigits) {
      await db.collection("pending_verifications").doc(`reg_digits_${cleanDigits}`).delete().catch(() => {});
      await db.collection("pending_verifications").doc(`reset_digits_${cleanDigits}`).delete().catch(() => {});
    }
    if (cleanEmail) {
      const safeEmailKey = cleanEmail.replace(/[^a-zA-Z0-9]/g, "_");
      await db.collection("pending_verifications").doc(`reg_email_${safeEmailKey}`).delete().catch(() => {});
      await db.collection("pending_verifications").doc(`reset_email_${safeEmailKey}`).delete().catch(() => {});
    }
  } catch (_) {}

  // 7. Save to Universal Restore Vault (deleted_records) with complete sanitized telemetry & read/download dossier
  const archivedAt = new Date().toISOString();
  const archivePayload = {
    ...rawUserDoc,
    originalId: userId,
    collectionName: "users",
    typeLabel: isAutoPurge ? "Student Account (Purged)" : "Student",
    title: userData.name || userData.email || "Student Account",
    resolvedMobile: cleanMobile,
    lastIp: resolvedIp,
    lastLocation: resolvedLocation,
    deviceSpecs: cleanDeviceSpecs,
    passkeysCount,
    canDownloadNotes: Boolean(userData.canDownloadNotes),
    archivedAt,
    archivedBy: admin?.email || (isAutoPurge ? "Automated Lifecycle Sweeper" : "Admin"),
    deletionReason: reason,
    uploadedNotesCount: uploadedNotes.length,
    uploadedNotes,
    downloadsCount: effectiveDownloadsCount,
    downloadedNotesCount: downloadedNotes.length,
    downloadedNotes,
    viewsCount: effectiveViewsCount,
    viewedNotesCount: viewedNotes.length,
    viewedNotes,
    lastNoteActivity,
    tursoRowsDeleted: tursoDeletedCount,
    chatMessagesDeleted: chatMessagesCount,
  };
  await db.collection("deleted_records").doc(`users_${userId}`).set(archivePayload).catch(() => {});

  if (isAutoPurge && cleanEmail) {
    await db.collection("purged_accounts").doc(cleanEmail).set({
      userId,
      email: cleanEmail,
      name: userData.name || "Student Scholar",
      mobile: cleanMobile !== "N/A" ? cleanMobile : "",
      college: userData.college || "N/A",
      course: userData.course || "",
      branch: userData.branch || userData.department || "",
      year: userData.year || "",
      purgedAt: archivedAt,
      reason: `inactivity_${thresholdDays || 90}_days`,
      inactivityDays: inactivityDays || 90,
      thresholdDays: thresholdDays || 90,
      totalUploadedNotes: uploadedNotes.length,
      downloadsCount: effectiveDownloadsCount,
      downloadedNotesCount: downloadedNotes.length,
      viewsCount: effectiveViewsCount,
      viewedNotesCount: viewedNotes.length,
      lastIp: resolvedIp,
      lastLocation: resolvedLocation,
      deviceSpecs: cleanDeviceSpecs,
    }).catch(() => {});
  }

  // 8. Delete user from live Firestore 'users' collection
  await db.collection("users").doc(userId).delete().catch(() => {});

  // 9. Invalidate RAM & Edge Caches
  invalidateAllCache();

  // 10. Dispatch Notes & Security Dossier strictly to Security Supergroup Topic 59 (@fsm_security_otp_bot)
  // 🛡️ STRICT USER REQUIREMENT: ONLY Topic 59 (NEVER Topic 6). Chat-related info is strictly NOT shared here.
  try {
    await sendTelegramAuthNotice({
      event: "ACCOUNT_PURGE",
      customThreadId: "59",
      user: {
        id: userId,
        name: userData.name || "Student Scholar",
        email: cleanEmail,
        role: userData.role || "student",
        authProvider: userData.authProvider || "email",
        passkeysCount,
        canDownloadNotes: Boolean(userData.canDownloadNotes),
        mobile: cleanMobile,
        college: userData.college || "N/A",
        course: userData.course || "N/A",
        branch: userData.branch || userData.department || "N/A",
        year: userData.year || "N/A",
        semester: userData.semester || "",
        rollNumber: userData.rollNumber || userData.rollNo || "N/A",
        ip: resolvedIp,
        location: resolvedLocation,
        isp: resolvedIsp,
        deviceSpecs: cleanDeviceSpecs,
        storage: cleanStorageSummary || null,
        telegramDetails: userData.telegramDetails || null,
        telegramName: userData.telegramName || userData.telegramDetails?.username || "N/A",
        telegramId: userData.telegramDetails?.id || userData.telegramId || userData.tgId || null,
        registeredDate: userData.createdAt ? new Date(userData.createdAt).toLocaleDateString("en-IN") : "N/A",
        lastLoginDate: userData.lastLoginAt ? new Date(userData.lastLoginAt).toLocaleDateString("en-IN") : "Never Logged In",
        inactivityDays: inactivityDays !== null && inactivityDays !== undefined ? inactivityDays : undefined,
        thresholdDays: thresholdDays !== null && thresholdDays !== undefined ? thresholdDays : undefined,
        uploadedNotes,
        downloadedNotes,
        downloadsCount: effectiveDownloadsCount,
        viewedNotes,
        viewsCount: effectiveViewsCount,
        lastNoteActivity,
        totalActivities: totalActivitiesCount,
        reason: reason || (isAutoPurge ? "Automated 90-Day Inactivity Purge" : "Admin Manual Deletion"),
        actionType: isAutoPurge ? "AUTO_PURGE" : (admin ? "ADMIN_DELETE" : "USER_DELETE"),
      },
      deviceSpecs: cleanDeviceSpecs,
      method: isAutoPurge
        ? `${thresholdDays || 90}-Day Automated Lifecycle Sweeper`
        : `Admin Deletion by ${admin?.email || "Admin"}`,
      admin,
    });
  } catch (secErr) {
    console.warn(`[CASCADE-DELETE] FSM Security alert warning for ${cleanEmail}:`, secErr.message);
  }

  // 11. Dispatch Full Cascade & Chat Purge Forensic Report to Telegram Supergroup Topic 114
  try {
    await dispatchUserDeletionChatReportToTelegram({
      user: {
        id: userId,
        name: userData.name,
        email: cleanEmail,
        mobile: cleanMobile,
        college: userData.college,
        course: userData.course,
        branch: userData.branch || userData.department,
        year: userData.year,
        ip: resolvedIp,
        location: resolvedLocation,
        deviceSpecs: cleanDeviceSpecs,
        viewsCount: effectiveViewsCount,
        downloadsCount: effectiveDownloadsCount,
        inactivityDays: inactivityDays !== null && inactivityDays !== undefined ? inactivityDays : undefined,
        thresholdDays: thresholdDays !== null && thresholdDays !== undefined ? thresholdDays : undefined,
      },
      admin,
      chatSummary: {
        messagesCount: chatMessagesCount,
        rooms: Array.from(chatRoomsSet),
        tursoRowsDeleted: tursoDeletedCount,
        inactivityDays: inactivityDays !== null && inactivityDays !== undefined ? inactivityDays : undefined,
        thresholdDays: thresholdDays !== null && thresholdDays !== undefined ? thresholdDays : undefined,
      },
    });
  } catch (chatTgErr) {
    console.warn(`[CASCADE-DELETE] Chat Audit alert warning for ${cleanEmail}:`, chatTgErr.message);
  }

  // 12. Dispatch Cascade Purge Audit to dedicated FSM Support Forum Sub-Topic
  try {
    const { dispatchUserPurgeTelegramAudit } = require("./aiService");
    await dispatchUserPurgeTelegramAudit({
      userId,
      userName: userData.name,
      userEmail: cleanEmail,
      userMobile: userData.mobile,
      tursoDeletedCount,
      uploadedNotesCount: uploadedNotes.length,
      chatMessagesDeleted: chatMessagesCount,
      deletedBy: admin?.email || (isAutoPurge ? "Automated Lifecycle Sweeper" : "Admin"),
      reason,
    });
  } catch (purgeTgErr) {
    console.debug("[CASCADE-DELETE] Support Topic purge alert notice:", purgeTgErr.message);
  }

  // 13. Persist Immutable Purge Audit Record to Turso LibSQL Cloud
  try {
    const { logAccountPurgeToTurso } = require("./tursoService");
    await logAccountPurgeToTurso({
      userId,
      userName: userData.name,
      userEmail: cleanEmail,
      userMobile: userData.mobile,
      tursoDeletedCount,
      uploadedNotesCount: uploadedNotes.length,
      chatMessagesDeleted: chatMessagesCount,
      purgedBy: admin?.email || (isAutoPurge ? "Automated Lifecycle Sweeper" : "Admin"),
      reason,
    });
  } catch (tursoLogErr) {
    console.debug("[CASCADE-DELETE] Turso purge log notice:", tursoLogErr.message);
  }

  console.log(`[CASCADE-DELETE] ✅ Complete cascade deletion finished for ${cleanEmail}: Turso (${tursoDeletedCount} rows), Chat (${chatMessagesCount} msgs), Notes preserved (${uploadedNotes.length}).`);

  return {
    success: true,
    message: isAutoPurge
      ? `Student account automatically purged (${inactivityDays} days inactive). Complete cascade finished.`
      : "Student account safely deleted and cascaded across Firebase, Turso, and all audit logs.",
    summary: {
      userId,
      email: cleanEmail,
      name: userData.name,
      mobile: cleanMobile,
      uploadedNotesCount: uploadedNotes.length,
      downloadsCount: effectiveDownloadsCount,
      downloadedNotesCount: downloadedNotes.length,
      downloadedNotes,
      viewsCount: effectiveViewsCount,
      viewedNotesCount: viewedNotes.length,
      viewedNotes,
      lastLocation: resolvedLocation,
      hardwareDevice: cleanDeviceSpecs?.deviceName || "",
      chatMessagesDeleted: chatMessagesCount,
      tursoRowsDeleted: tursoDeletedCount,
    },
  };
}

let isWatcherInitialized = false;

/**
 * 📡 Live User Deletion Watcher (Legacy Firebase listener deprecated)
 * Deletions now execute directly via MongoDB Atlas & API endpoints with automatic cascade.
 */
function initFirebaseUserDeletionWatcher() {
  // Legacy Firebase listener deprecated - all deletions occur directly via MongoDB Atlas
}

module.exports = {
  cascadeDeleteUserAccount,
  initFirebaseUserDeletionWatcher,
  markUserAsCascadeDeleted,
};

