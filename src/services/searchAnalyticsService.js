/**
 * Search Analytics & Content Demand Service
 *
 * Tracks 0-result student searches in an atomic RAM buffer flushed lazily
 * into a single settings document (`settings/search_analytics_v1`), eliminating
 * high-frequency DB writes while aggregating real demand signals across cluster nodes.
 */
const { db } = require("../firebase");
const { getAllCachedNotes } = require("./tursoNotesCacheService");

const ANALYTICS_DOC_ID = "search_analytics_v1";
const MAX_TRACKED_QUERIES = 250;
const FLUSH_INTERVAL_MS = 15000;
const CACHE_TTL_MS = 20000;

const pendingIncrements = new Map(); // queryKey -> { query, count, lastSearchedAt, branch, course, year }
let remoteCache = new Map(); // queryKey -> persisted item
let remotePdfReferrals = {
  totalVisits: 0,
  pdf_qr: 0,
  pdf_mid: 0,
  pdf_cover: 0,
  pdf_back: 0,
  pdf_other: 0,
  topNotes: new Map(), // noteId -> { noteId, title, clicks, qrScans, midClicks, lastVisitedAt }
  updatedAt: null,
};
let pendingPdfReferrals = {
  totalVisits: 0,
  pdf_qr: 0,
  pdf_mid: 0,
  pdf_cover: 0,
  pdf_back: 0,
  pdf_other: 0,
  topNotes: new Map(),
};
let lastLoadedAt = 0;
let flushTimer = null;
let flushingPromise = null;

function normalizePdfSourceTag(rawSrc) {
  const s = String(rawSrc || "").trim().toLowerCase();
  if (s === "pdf_qr" || s === "pdf_mid" || s === "pdf_cover" || s === "pdf_back") return s;
  return "pdf_other";
}

function mergePdfNoteEntry(targetMap, incoming) {
  if (!incoming || !incoming.noteId) return;
  const key = String(incoming.noteId).trim().slice(0, 120);
  if (!key) return;
  const existing = targetMap.get(key);
  if (!existing) {
    targetMap.set(key, {
      noteId: key,
      title: String(incoming.title || "Academic Study Notes").slice(0, 140),
      clicks: Math.max(0, Number(incoming.clicks) || 0),
      qrScans: Math.max(0, Number(incoming.qrScans) || 0),
      midClicks: Math.max(0, Number(incoming.midClicks) || 0),
      lastVisitedAt: incoming.lastVisitedAt || new Date().toISOString(),
    });
    return;
  }
  const newer = safeTimestampMs(incoming.lastVisitedAt) >= safeTimestampMs(existing.lastVisitedAt);
  targetMap.set(key, {
    noteId: key,
    title: newer && incoming.title ? String(incoming.title).slice(0, 140) : existing.title,
    clicks: (Number(existing.clicks) || 0) + (Number(incoming.clicks) || 0),
    qrScans: (Number(existing.qrScans) || 0) + (Number(incoming.qrScans) || 0),
    midClicks: (Number(existing.midClicks) || 0) + (Number(incoming.midClicks) || 0),
    lastVisitedAt: newer ? (incoming.lastVisitedAt || existing.lastVisitedAt) : existing.lastVisitedAt,
  });
}

function clonePdfReferralsState(src) {
  const cloned = {
    totalVisits: Math.max(0, Number(src?.totalVisits) || 0),
    pdf_qr: Math.max(0, Number(src?.pdf_qr) || 0),
    pdf_mid: Math.max(0, Number(src?.pdf_mid) || 0),
    pdf_cover: Math.max(0, Number(src?.pdf_cover) || 0),
    pdf_back: Math.max(0, Number(src?.pdf_back) || 0),
    pdf_other: Math.max(0, Number(src?.pdf_other) || 0),
    topNotes: new Map(),
    updatedAt: src?.updatedAt || null,
  };
  if (src?.topNotes instanceof Map) {
    for (const [k, v] of src.topNotes.entries()) {
      mergePdfNoteEntry(cloned.topNotes, v);
    }
  } else if (Array.isArray(src?.topNotes)) {
    for (const v of src.topNotes) {
      mergePdfNoteEntry(cloned.topNotes, v);
    }
  }
  return cloned;
}

function mergePdfReferralsInto(base, delta) {
  base.totalVisits += Number(delta.totalVisits) || 0;
  base.pdf_qr += Number(delta.pdf_qr) || 0;
  base.pdf_mid += Number(delta.pdf_mid) || 0;
  base.pdf_cover += Number(delta.pdf_cover) || 0;
  base.pdf_back += Number(delta.pdf_back) || 0;
  base.pdf_other += Number(delta.pdf_other) || 0;
  if (delta.updatedAt) base.updatedAt = delta.updatedAt;
  if (delta.topNotes instanceof Map) {
    for (const v of delta.topNotes.values()) {
      mergePdfNoteEntry(base.topNotes, v);
    }
  }
  return base;
}

function serializePdfReferrals(state) {
  const topNotesArr = [...(state.topNotes?.values() || [])]
    .sort((a, b) => (b.clicks - a.clicks) || (safeTimestampMs(b.lastVisitedAt) - safeTimestampMs(a.lastVisitedAt)))
    .slice(0, 30);
  return {
    totalVisits: state.totalVisits || 0,
    pdf_qr: state.pdf_qr || 0,
    pdf_mid: state.pdf_mid || 0,
    pdf_cover: state.pdf_cover || 0,
    pdf_back: state.pdf_back || 0,
    pdf_other: state.pdf_other || 0,
    topNotes: topNotesArr,
    updatedAt: state.updatedAt || null,
  };
}

function sanitizeQueryText(rawQuery) {
  if (typeof rawQuery !== "string") return "";
  const cleaned = rawQuery
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 3 || cleaned.length > 90) return "";
  if (!/[a-zA-Z0-9]{2,}/.test(cleaned)) return "";
  return cleaned;
}

function normalizeQueryKey(cleanQuery) {
  return String(cleanQuery || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s+#.-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function safeTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val.toMillis === "function") return val.toMillis();
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function mergeEntry(targetMap, incoming) {
  if (!incoming || !incoming.queryKey) return;
  const existing = targetMap.get(incoming.queryKey);
  if (!existing) {
    targetMap.set(incoming.queryKey, {
      queryKey: incoming.queryKey,
      query: incoming.query,
      count: Math.max(1, Number(incoming.count) || 1),
      lastSearchedAt: incoming.lastSearchedAt || new Date().toISOString(),
      branch: incoming.branch || "All",
      course: incoming.course || "All",
      year: incoming.year || "All",
    });
    return;
  }
  const existingTs = safeTimestampMs(existing.lastSearchedAt);
  const incomingTs = safeTimestampMs(incoming.lastSearchedAt);
  const isIncomingNewer = incomingTs >= existingTs;
  targetMap.set(incoming.queryKey, {
    queryKey: incoming.queryKey,
    query: isIncomingNewer && incoming.query ? incoming.query : existing.query,
    count: (Number(existing.count) || 0) + (Number(incoming.count) || 0),
    lastSearchedAt: isIncomingNewer ? (incoming.lastSearchedAt || existing.lastSearchedAt) : existing.lastSearchedAt,
    branch: isIncomingNewer && incoming.branch ? incoming.branch : existing.branch,
    course: isIncomingNewer && incoming.course ? incoming.course : existing.course,
    year: isIncomingNewer && incoming.year ? incoming.year : existing.year,
  });
}

function sortAndTrimEntries(entries, maxItems = MAX_TRACKED_QUERIES) {
  return [...entries]
    .sort((a, b) => {
      if ((b.count || 0) !== (a.count || 0)) return (b.count || 0) - (a.count || 0);
      return safeTimestampMs(b.lastSearchedAt) - safeTimestampMs(a.lastSearchedAt);
    })
    .slice(0, maxItems);
}

async function loadPersistedAnalytics(force = false) {
  const now = Date.now();
  if (!force && now - lastLoadedAt < CACHE_TTL_MS && remoteCache.size > 0) {
    return remoteCache;
  }
  if (!db) {
    lastLoadedAt = now;
    return remoteCache;
  }
  try {
    const snap = await db.collection("settings").doc(ANALYTICS_DOC_ID).get();
    const freshMap = new Map();
      if (snap && snap.exists) {
      const data = snap.data() || {};
      const list = Array.isArray(data.zeroResultSearches) ? data.zeroResultSearches : [];
      for (const item of list) {
        const cleanQuery = sanitizeQueryText(item?.query || "");
        const key = normalizeQueryKey(item?.queryKey || cleanQuery);
        if (!key || !cleanQuery) continue;
        freshMap.set(key, {
          queryKey: key,
          query: cleanQuery,
          count: Math.max(1, Number(item.count) || 1),
          lastSearchedAt: item.lastSearchedAt || new Date().toISOString(),
          branch: String(item.branch || "All").slice(0, 40),
          course: String(item.course || "All").slice(0, 40),
          year: String(item.year || "All").slice(0, 40),
        });
      }
      if (data.pdfReferrals && typeof data.pdfReferrals === "object") {
        remotePdfReferrals = clonePdfReferralsState(data.pdfReferrals);
      }
    }
    remoteCache = freshMap;
    lastLoadedAt = now;
  } catch (err) {
    console.warn("[SEARCH-ANALYTICS] Failed to load persisted analytics:", err.message);
  }
  return remoteCache;
}

async function flushPendingSearchAnalytics() {
  if (flushingPromise) return flushingPromise;
  const hasPendingPdf = pendingPdfReferrals.totalVisits > 0;
  if (pendingIncrements.size === 0 && !hasPendingPdf) return { flushed: 0 };

  flushingPromise = (async () => {
    const batch = new Map(pendingIncrements);
    const pdfBatch = clonePdfReferralsState(pendingPdfReferrals);
    pendingIncrements.clear();
    pendingPdfReferrals = clonePdfReferralsState(null);
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }

    await loadPersistedAnalytics(true);
    const mergedMap = new Map(remoteCache);
    for (const entry of batch.values()) {
      mergeEntry(mergedMap, entry);
    }

    const sortedList = sortAndTrimEntries(mergedMap.values());
    remoteCache = new Map(sortedList.map((item) => [item.queryKey, item]));
    const nextPdfState = mergePdfReferralsInto(clonePdfReferralsState(remotePdfReferrals), pdfBatch);
    if (pdfBatch.totalVisits > 0) {
      nextPdfState.updatedAt = new Date().toISOString();
    }
    remotePdfReferrals = nextPdfState;
    lastLoadedAt = Date.now();

    if (db) {
      try {
        await db.collection("settings").doc(ANALYTICS_DOC_ID).set(
          {
            zeroResultSearches: sortedList,
            pdfReferrals: serializePdfReferrals(nextPdfState),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      } catch (err) {
        // Re-queue failed increments so data is not lost on transient errors
        for (const [, v] of batch.entries()) {
          mergeEntry(pendingIncrements, v);
        }
        if (pdfBatch.totalVisits > 0) {
          mergePdfReferralsInto(pendingPdfReferrals, pdfBatch);
        }
        console.warn("[SEARCH-ANALYTICS] Flush error:", err.message);
      }
    }
    return { flushed: batch.size + pdfBatch.totalVisits };
  })().finally(() => {
    flushingPromise = null;
  });

  return flushingPromise;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushPendingSearchAnalytics().catch(() => {});
  }, FLUSH_INTERVAL_MS);
  if (flushTimer.unref) flushTimer.unref();
}

function recordZeroResultSearch({ query, branch = "All", course = "All", year = "All" } = {}) {
  const cleanQuery = sanitizeQueryText(query);
  if (!cleanQuery) return { recorded: false, reason: "invalid_or_too_short" };
  const queryKey = normalizeQueryKey(cleanQuery);
  if (!queryKey || queryKey.length < 3) return { recorded: false, reason: "invalid_key" };

  mergeEntry(pendingIncrements, {
    queryKey,
    query: cleanQuery,
    count: 1,
    lastSearchedAt: new Date().toISOString(),
    branch: String(branch || "All").trim().slice(0, 40) || "All",
    course: String(course || "All").trim().slice(0, 40) || "All",
    year: String(year || "All").trim().slice(0, 40) || "All",
  });

  scheduleFlush();
  return { recorded: true, queryKey, query: cleanQuery };
}

async function getCombinedZeroSearches(forceRefresh = true) {
  if (pendingIncrements.size > 0 || pendingPdfReferrals.totalVisits > 0) {
    await flushPendingSearchAnalytics();
  } else {
    await loadPersistedAnalytics(forceRefresh);
  }
  const combined = new Map(remoteCache);
  for (const item of pendingIncrements.values()) {
    mergeEntry(combined, item);
  }
  return sortAndTrimEntries(combined.values());
}

function recordPdfReferral({ src, noteId = "", noteTitle = "" } = {}) {
  const tag = normalizePdfSourceTag(src);
  const cleanId = String(noteId || "").trim().slice(0, 120);
  const nowIso = new Date().toISOString();

  pendingPdfReferrals.totalVisits += 1;
  pendingPdfReferrals[tag] = (pendingPdfReferrals[tag] || 0) + 1;
  pendingPdfReferrals.updatedAt = nowIso;

  if (cleanId) {
    mergePdfNoteEntry(pendingPdfReferrals.topNotes, {
      noteId: cleanId,
      title: String(noteTitle || "Study Note").trim().slice(0, 140),
      clicks: 1,
      qrScans: tag === "pdf_qr" ? 1 : 0,
      midClicks: tag === "pdf_mid" ? 1 : 0,
      lastVisitedAt: nowIso,
    });
  }

  scheduleFlush();
  return { recorded: true, src: tag, noteId: cleanId || null };
}

function getCombinedPdfReferralsSnapshot() {
  const combined = mergePdfReferralsInto(
    clonePdfReferralsState(remotePdfReferrals),
    pendingPdfReferrals
  );
  return serializePdfReferrals(combined);
}

async function clearPdfReferralAnalytics() {
  pendingPdfReferrals = clonePdfReferralsState(null);
  remotePdfReferrals = clonePdfReferralsState(null);
  lastLoadedAt = Date.now();
  if (db) {
    await db.collection("settings").doc(ANALYTICS_DOC_ID).set(
      {
        pdfReferrals: serializePdfReferrals(remotePdfReferrals),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }
  return { cleared: true };
}

async function clearZeroSearchQuery(rawKey) {
  const targetKey = normalizeQueryKey(rawKey);
  if (!targetKey) return { removed: false };
  pendingIncrements.delete(targetKey);
  await loadPersistedAnalytics(true);
  const removed = remoteCache.delete(targetKey);
  const updatedList = sortAndTrimEntries(remoteCache.values());
  if (db) {
    await db.collection("settings").doc(ANALYTICS_DOC_ID).set(
      {
        zeroResultSearches: updatedList,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }
  return { removed, remaining: updatedList.length };
}

async function clearAllZeroSearches() {
  pendingIncrements.clear();
  remoteCache.clear();
  lastLoadedAt = Date.now();
  if (db) {
    await db.collection("settings").doc(ANALYTICS_DOC_ID).set(
      {
        zeroResultSearches: [],
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }
  return { cleared: true };
}

function summarizeNoteForAnalytics(note) {
  const createdMs = safeTimestampMs(note.createdAt || note.uploadedAt);
  const ageDays = createdMs > 0 ? Math.max(0, Math.floor((Date.now() - createdMs) / 86400000)) : 0;
  return {
    id: note.id,
    title: note.title || "Untitled Note",
    subject: note.subject || "General",
    branch: note.branch || "All",
    course: note.course || "B.Tech",
    year: note.year || "All",
    viewsCount: Math.max(0, Number(note.viewsCount) || 0),
    downloadsCount: Math.max(0, Number(note.downloadsCount) || 0),
    fileSize: Number(note.fileSize) || 0,
    ageDays,
    createdAt: note.createdAt || note.uploadedAt || null,
  };
}

function computeCatalogAnalytics(notesList = [], { deadDays = 14, limit = 25 } = {}) {
  const activeNotes = (Array.isArray(notesList) ? notesList : [])
    .filter((n) => n && !n.deleted && !n.isDeleted && n.status !== "archived")
    .map(summarizeNoteForAnalytics);

  let totalViews = 0;
  let totalDownloads = 0;
  let zeroViewsCount = 0;
  const branchMap = new Map();

  for (const n of activeNotes) {
    totalViews += n.viewsCount;
    totalDownloads += n.downloadsCount;
    if (n.viewsCount === 0 && n.downloadsCount === 0) zeroViewsCount++;

    const branchKey = n.branch || "General";
    const cur = branchMap.get(branchKey) || { branch: branchKey, notesCount: 0, views: 0, downloads: 0 };
    cur.notesCount += 1;
    cur.views += n.viewsCount;
    cur.downloads += n.downloadsCount;
    branchMap.set(branchKey, cur);
  }

  const mostViewed = [...activeNotes]
    .sort((a, b) => (b.viewsCount - a.viewsCount) || (b.downloadsCount - a.downloadsCount))
    .slice(0, limit);

  const mostDownloaded = [...activeNotes]
    .sort((a, b) => (b.downloadsCount - a.downloadsCount) || (b.viewsCount - a.viewsCount))
    .slice(0, limit);

  const deadThreshold = Math.max(1, Number(deadDays) || 14);
  const deadNotesAll = activeNotes
    .filter((n) => n.ageDays >= deadThreshold && n.downloadsCount === 0 && n.viewsCount <= 1)
    .sort((a, b) => (a.viewsCount - b.viewsCount) || (b.ageDays - a.ageDays));

  const branchStats = [...branchMap.values()].sort(
    (a, b) => (b.views + b.downloads * 2) - (a.views + a.downloads * 2)
  );

  return {
    totalNotes: activeNotes.length,
    totalViews,
    totalDownloads,
    zeroViewsCount,
    deadNotesCount: deadNotesAll.length,
    mostViewed,
    mostDownloaded,
    deadNotes: deadNotesAll.slice(0, 100),
    branchStats,
  };
}

async function getNotesInsightsAnalytics({ deadDays = 14, limit = 25 } = {}) {
  let rawNotes = [];
  try {
    const cached = await getAllCachedNotes();
    if (Array.isArray(cached) && cached.length > 0) {
      rawNotes = cached;
    }
  } catch (_) {}

  if (rawNotes.length === 0 && db) {
    try {
      const snap = await db.collection("notes").limit(1500).get();
      rawNotes = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    } catch (err) {
      console.warn("[SEARCH-ANALYTICS] Fallback Firestore notes scan failed:", err.message);
    }
  }

  const [catalogInsights, zeroResultSearches] = await Promise.all([
    Promise.resolve(computeCatalogAnalytics(rawNotes, { deadDays, limit })),
    getCombinedZeroSearches(true),
  ]);

  // Enrich any recorded PDF referral note IDs missing a title using cached catalog titles
  const pdfReferrals = getCombinedPdfReferralsSnapshot();
  if (Array.isArray(pdfReferrals.topNotes) && pdfReferrals.topNotes.length > 0 && Array.isArray(rawNotes) && rawNotes.length > 0) {
    const titleById = new Map();
    for (const n of rawNotes) {
      if (n && n.id) titleById.set(String(n.id), n.title || "Academic Study Notes");
    }
    for (const item of pdfReferrals.topNotes) {
      if (titleById.has(item.noteId) && (!item.title || item.title === "Study Note" || item.title === "Academic Study Notes")) {
        item.title = titleById.get(item.noteId);
      }
    }
  }

  const totalZeroResultSearches = zeroResultSearches.reduce((sum, item) => sum + (Number(item.count) || 0), 0);

  return {
    summary: {
      totalNotes: catalogInsights.totalNotes,
      totalViews: catalogInsights.totalViews,
      totalDownloads: catalogInsights.totalDownloads,
      zeroViewsCount: catalogInsights.zeroViewsCount,
      deadNotesCount: catalogInsights.deadNotesCount,
      uniqueZeroKeywords: zeroResultSearches.length,
      totalZeroResultSearches,
      totalPdfReferralVisits: pdfReferrals.totalVisits || 0,
      deadDaysThreshold: Math.max(1, Number(deadDays) || 14),
    },
    mostViewed: catalogInsights.mostViewed,
    mostDownloaded: catalogInsights.mostDownloaded,
    deadNotes: catalogInsights.deadNotes,
    zeroResultSearches,
    pdfReferrals,
    branchStats: catalogInsights.branchStats,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  sanitizeQueryText,
  normalizeQueryKey,
  recordZeroResultSearch,
  recordPdfReferral,
  flushPendingSearchAnalytics,
  clearZeroSearchQuery,
  clearAllZeroSearches,
  clearPdfReferralAnalytics,
  computeCatalogAnalytics,
  getNotesInsightsAnalytics,
};
