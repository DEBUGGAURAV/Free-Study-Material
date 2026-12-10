/**
 * 🔖 Local Browser Study Store (0 Firestore / Backend DB Cost)
 * Powered by IndexedDB (`fsm_reader_study_db`)
 * Persists:
 *   1. Last Read Page per noteId (auto-resume)
 *   2. Page Bookmarks & Text Highlights / Sticky Notes
 *   3. Daily Pomodoro Focus Session Stats
 */

const DB_NAME = "fsm_reader_study_db";
const DB_VERSION = 1;
const STORE_PROGRESS = "reading_progress";
const STORE_ANNOTATIONS = "annotations";
const STORE_POMODORO = "pomodoro_stats";

function openStudyDb(timeoutMs = 1200) {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB unavailable"));
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("IndexedDB open timeout"));
      }
    }, timeoutMs);

    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
          db.createObjectStore(STORE_PROGRESS, { keyPath: "noteId" });
        }
        if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
          const store = db.createObjectStore(STORE_ANNOTATIONS, { keyPath: "id" });
          store.createIndex("byNoteId", "noteId", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_POMODORO)) {
          db.createObjectStore(STORE_POMODORO, { keyPath: "id" });
        }
      };
      req.onsuccess = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (_) {}
          };
          resolve(db);
        }
      };
      req.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(req.error || new Error("IndexedDB error"));
        }
      };
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    }
  });
}

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const progressSyncCache = new Map();
const idSetSyncCache = new Map();

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    const k = e?.key || "";
    if (!k) {
      progressSyncCache.clear();
      idSetSyncCache.clear();
      return;
    }
    if (k.startsWith("fsm_reader_progress_")) {
      progressSyncCache.delete(k.slice("fsm_reader_progress_".length));
    } else if (k === "fsm_bookmarked_note_ids_v1" || k === "fsm_revised_note_ids_v1") {
      idSetSyncCache.delete(k);
    }
  });
}

export function getReadingProgressSync(noteId) {
  if (!noteId || typeof window === "undefined") return null;
  const key = String(noteId);
  if (progressSyncCache.has(key)) {
    return progressSyncCache.get(key);
  }
  try {
    const raw = localStorage.getItem(`fsm_reader_progress_${key}`);
    if (!raw) {
      progressSyncCache.set(key, null);
      return null;
    }
    const parsed = JSON.parse(raw);
    const valid = parsed && parsed.lastPage >= 1 ? parsed : null;
    progressSyncCache.set(key, valid);
    return valid;
  } catch {
    return null;
  }
}

export async function getReadingProgress(noteId) {
  if (!noteId) return null;
  const key = String(noteId);
  const localRecord = getReadingProgressSync(key);
  let db = null;
  try {
    db = await openStudyDb();
    const idbRecord = await new Promise((resolve) => {
      const tx = db.transaction([STORE_PROGRESS], "readonly");
      const req = tx.objectStore(STORE_PROGRESS).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    if (idbRecord && localRecord) {
      const best = (localRecord.updatedAt || 0) > (idbRecord.updatedAt || 0) ? localRecord : idbRecord;
      progressSyncCache.set(key, best && best.lastPage >= 1 ? best : null);
      try { localStorage.setItem(`fsm_reader_progress_${key}`, JSON.stringify(best)); } catch (_) {}
      return best;
    }
    const chosen = idbRecord || localRecord || null;
    if (idbRecord && !localRecord) {
      progressSyncCache.set(key, idbRecord && idbRecord.lastPage >= 1 ? idbRecord : null);
      try { localStorage.setItem(`fsm_reader_progress_${key}`, JSON.stringify(idbRecord)); } catch (_) {}
    }
    return chosen;
  } catch {
    return localRecord;
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

export async function saveReadingProgress(noteId, lastPage, numPages = 0) {
  if (!noteId || !lastPage || lastPage < 1) return false;
  const key = String(noteId);
  const record = {
    noteId: key,
    lastPage: Number(lastPage),
    numPages: Number(numPages) || 0,
    updatedAt: Date.now(),
  };
  // Always persist synchronously to RAM cache + localStorage first (0ms, survives instant tab/modal close)
  progressSyncCache.set(key, record);
  try {
    localStorage.setItem(`fsm_reader_progress_${key}`, JSON.stringify(record));
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("fsm:reading-progress-changed", {
          detail: { noteId: key, progress: record },
        })
      );
    }
  } catch (_) {}

  let db = null;
  try {
    db = await openStudyDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_PROGRESS], "readwrite");
      tx.objectStore(STORE_PROGRESS).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return true;
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

export async function getNoteAnnotations(noteId) {
  if (!noteId) return [];
  const key = String(noteId);
  let db = null;
  try {
    db = await openStudyDb();
    const list = await new Promise((resolve) => {
      const tx = db.transaction([STORE_ANNOTATIONS], "readonly");
      const idx = tx.objectStore(STORE_ANNOTATIONS).index("byNoteId");
      const req = idx.getAll(key);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    });
    return list.sort((a, b) => (a.pageNum - b.pageNum) || (b.createdAt - a.createdAt));
  } catch {
    try {
      const raw = localStorage.getItem(`fsm_reader_annotations_${key}`);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

export async function togglePageBookmark(noteId, pageNum, label = "") {
  if (!noteId || !pageNum) return { bookmarked: false, annotations: [] };
  const key = String(noteId);
  const pNum = Number(pageNum);
  const existingList = await getNoteAnnotations(key);
  const existingBookmark = existingList.find((a) => a.type === "bookmark" && Number(a.pageNum) === pNum);

  let db = null;
  try {
    db = await openStudyDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ANNOTATIONS], "readwrite");
      const store = tx.objectStore(STORE_ANNOTATIONS);
      if (existingBookmark) {
        store.delete(existingBookmark.id);
      } else {
        store.put({
          id: `bm_${key}_${pNum}`,
          noteId: key,
          type: "bookmark",
          pageNum: pNum,
          text: label || `Page ${pNum} Bookmark`,
          noteText: "",
          color: "#f59e0b",
          createdAt: Date.now(),
        });
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    const updated = await getNoteAnnotations(key);
    return { bookmarked: !existingBookmark, annotations: updated };
  } catch {
    const next = existingBookmark
      ? existingList.filter((a) => a.id !== existingBookmark.id)
      : [
          ...existingList,
          {
            id: `bm_${key}_${pNum}`,
            noteId: key,
            type: "bookmark",
            pageNum: pNum,
            text: label || `Page ${pNum} Bookmark`,
            noteText: "",
            color: "#f59e0b",
            createdAt: Date.now(),
          },
        ];
    try {
      localStorage.setItem(`fsm_reader_annotations_${key}`, JSON.stringify(next));
    } catch (_) {}
    return { bookmarked: !existingBookmark, annotations: next };
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

export async function addPageHighlight(noteId, { pageNum, text, noteText = "", color = "#fde047" }) {
  if (!noteId || !pageNum || (!text && !noteText)) return null;
  const key = String(noteId);
  const record = {
    id: `hl_${key}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    noteId: key,
    type: "highlight",
    pageNum: Number(pageNum),
    text: String(text || "").trim(),
    noteText: String(noteText || "").trim(),
    color: color || "#fde047",
    createdAt: Date.now(),
  };

  let db = null;
  try {
    db = await openStudyDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ANNOTATIONS], "readwrite");
      tx.objectStore(STORE_ANNOTATIONS).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = await getNoteAnnotations(key);
    try {
      localStorage.setItem(`fsm_reader_annotations_${key}`, JSON.stringify([...existing, record]));
    } catch (_) {}
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
  return getNoteAnnotations(key);
}

export async function deleteNoteAnnotation(noteId, annotationId) {
  if (!noteId || !annotationId) return getNoteAnnotations(noteId);
  const key = String(noteId);
  let db = null;
  try {
    db = await openStudyDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ANNOTATIONS], "readwrite");
      tx.objectStore(STORE_ANNOTATIONS).delete(annotationId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = await getNoteAnnotations(key);
    const filtered = existing.filter((a) => a.id !== annotationId);
    try {
      localStorage.setItem(`fsm_reader_annotations_${key}`, JSON.stringify(filtered));
    } catch (_) {}
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
  return getNoteAnnotations(key);
}

export async function getPomodoroStats() {
  const today = getTodayKey();
  const fallback = { id: "daily", date: today, completedSessions: 0, totalFocusMinutes: 0 };
  let db = null;
  try {
    db = await openStudyDb();
    const res = await new Promise((resolve) => {
      const tx = db.transaction([STORE_POMODORO], "readonly");
      const req = tx.objectStore(STORE_POMODORO).get("daily");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    if (!res || res.date !== today) return fallback;
    return res;
  } catch {
    return fallback;
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

export async function recordPomodoroCompletion(minutes = 25) {
  const today = getTodayKey();
  const current = await getPomodoroStats();
  const next = {
    id: "daily",
    date: today,
    completedSessions: (current.date === today ? current.completedSessions : 0) + 1,
    totalFocusMinutes: (current.date === today ? current.totalFocusMinutes : 0) + Number(minutes || 25),
    updatedAt: Date.now(),
  };
  let db = null;
  try {
    db = await openStudyDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_POMODORO], "readwrite");
      tx.objectStore(STORE_POMODORO).put(next);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {}
  finally {
    try { if (db) db.close(); } catch (_) {}
  }
  return next;
}

// ============================================================================
// Bookmarks ("Save for Exam") & Revision Completion Checklist ("Mark Revised")
// ============================================================================
const BOOKMARKS_KEY = "fsm_bookmarked_note_ids_v1";
const REVISED_KEY = "fsm_revised_note_ids_v1";

function readIdSetCached(storageKey) {
  if (typeof window === "undefined") return new Set();
  if (idSetSyncCache.has(storageKey)) {
    return idSetSyncCache.get(storageKey);
  }
  try {
    const raw = localStorage.getItem(storageKey);
    const arr = raw ? JSON.parse(raw) : null;
    const set = Array.isArray(arr) ? new Set(arr.map((x) => String(x))) : new Set();
    idSetSyncCache.set(storageKey, set);
    return set;
  } catch {
    return new Set();
  }
}

function writeIdSet(storageKey, idSet, eventName, noteId, active) {
  if (typeof window === "undefined") return;
  idSetSyncCache.set(storageKey, idSet);
  try {
    const list = [...idSet];
    localStorage.setItem(storageKey, JSON.stringify(list));
    window.dispatchEvent(
      new CustomEvent(eventName, {
        detail: { noteId: String(noteId), active, ids: list },
      })
    );
  } catch (_) {}
}

export function getBookmarkedNoteIds() {
  return new Set(readIdSetCached(BOOKMARKS_KEY));
}

export function isNoteBookmarked(noteId) {
  if (!noteId) return false;
  return readIdSetCached(BOOKMARKS_KEY).has(String(noteId));
}

export function toggleNoteBookmark(noteId) {
  if (!noteId) return { active: false, ids: [] };
  const key = String(noteId);
  const set = new Set(readIdSetCached(BOOKMARKS_KEY));
  const nextActive = !set.has(key);
  if (nextActive) set.add(key);
  else set.delete(key);
  writeIdSet(BOOKMARKS_KEY, set, "fsm:bookmarks-changed", key, nextActive);
  return { active: nextActive, ids: [...set] };
}

export function getRevisedNoteIds() {
  return new Set(readIdSetCached(REVISED_KEY));
}

export function isNoteRevised(noteId) {
  if (!noteId) return false;
  return readIdSetCached(REVISED_KEY).has(String(noteId));
}

export function toggleNoteRevised(noteId) {
  if (!noteId) return { active: false, ids: [] };
  const key = String(noteId);
  const set = new Set(readIdSetCached(REVISED_KEY));
  const nextActive = !set.has(key);
  if (nextActive) set.add(key);
  else set.delete(key);
  writeIdSet(REVISED_KEY, set, "fsm:revised-changed", key, nextActive);
  return { active: nextActive, ids: [...set] };
}

function deleteIdbStoreSafe(dbName, storeName) {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !window.indexedDB) return resolve(false);
    try {
      const req = window.indexedDB.open(dbName);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          try { db.close(); } catch (_) {}
          return resolve(true);
        }
        try {
          const tx = db.transaction([storeName], "readwrite");
          tx.objectStore(storeName).clear();
          tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(true); };
          tx.onerror = () => { try { db.close(); } catch (_) {} resolve(false); };
        } catch (_) {
          try { db.close(); } catch (_) {}
          resolve(false);
        }
      };
      req.onerror = () => resolve(false);
    } catch (_) {
      resolve(false);
    }
  });
}

export async function clearSelectiveBrowserCaches({ clearOcrSearch = false, clearP2p = false } = {}) {
  const tasks = [];
  if (clearOcrSearch) {
    tasks.push(deleteIdbStoreSafe("fsm_circle_search_vault", "cache"));
    tasks.push(deleteIdbStoreSafe("fsm_notes_catalog", "catalog"));
  }
  if (clearP2p) {
    tasks.push(deleteIdbStoreSafe("fsm_p2p_cache_v1", "cached_notes"));
  }
  await Promise.all(tasks);
  return true;
}

export async function exportStudyDataSnapshot() {
  const bookmarkedIds = [...readIdSetCached(BOOKMARKS_KEY)];
  const revisedIds = [...readIdSetCached(REVISED_KEY)];
  let readingProgress = [];
  let annotations = [];
  let pomodoro = null;

  let db = null;
  try {
    db = await openStudyDb();
    const readAll = (storeName) =>
      new Promise((resolve) => {
        const tx = db.transaction([storeName], "readonly");
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      });
    const [progRows, annRows, pomRows] = await Promise.all([
      readAll(STORE_PROGRESS),
      readAll(STORE_ANNOTATIONS),
      readAll(STORE_POMODORO),
    ]);
    readingProgress = progRows;
    annotations = annRows;
    pomodoro = pomRows.find((r) => r && r.id === "daily") || null;
  } catch (_) {} finally {
    try { if (db) db.close(); } catch (_) {}
  }

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    bookmarkedIds,
    revisedIds,
    readingProgress,
    annotations,
    pomodoro,
  };
}

export async function importStudyDataSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    throw new Error("Invalid study backup JSON file.");
  }
  const incomingBookmarks = Array.isArray(snapshot.bookmarkedIds)
    ? snapshot.bookmarkedIds.slice(0, 500).map((v) => String(v || "").slice(0, 128)).filter(Boolean)
    : [];
  const incomingRevised = Array.isArray(snapshot.revisedIds)
    ? snapshot.revisedIds.slice(0, 500).map((v) => String(v || "").slice(0, 128)).filter(Boolean)
    : [];
  const incomingProgress = Array.isArray(snapshot.readingProgress)
    ? snapshot.readingProgress
        .filter((p) => p && p.noteId && Number.isFinite(Number(p.lastPage)) && Number(p.lastPage) >= 1)
        .slice(0, 500)
        .map((p) => ({
          noteId: String(p.noteId).slice(0, 128),
          lastPage: Math.max(1, Math.floor(Number(p.lastPage))),
          numPages: Math.max(0, Math.floor(Number(p.numPages) || 0)),
          updatedAt: String(p.updatedAt || new Date().toISOString()).slice(0, 64),
        }))
    : [];
  const incomingAnnotations = Array.isArray(snapshot.annotations)
    ? snapshot.annotations.filter((a) => a && a.id).slice(0, 500)
    : [];

  const mergedBookmarks = new Set([...readIdSetCached(BOOKMARKS_KEY), ...incomingBookmarks]);
  const mergedRevised = new Set([...readIdSetCached(REVISED_KEY), ...incomingRevised]);
  idSetSyncCache.set(BOOKMARKS_KEY, mergedBookmarks);
  idSetSyncCache.set(REVISED_KEY, mergedRevised);

  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify([...mergedBookmarks]));
    localStorage.setItem(REVISED_KEY, JSON.stringify([...mergedRevised]));
  } catch (_) {}

  for (const p of incomingProgress) {
    if (p && p.noteId && Number(p.lastPage) >= 1) {
      const k = String(p.noteId);
      progressSyncCache.set(k, p);
      try { localStorage.setItem(`fsm_reader_progress_${k}`, JSON.stringify(p)); } catch (_) {}
    }
  }

  let db = null;
  try {
    db = await openStudyDb();
    await new Promise((resolve) => {
      const tx = db.transaction([STORE_PROGRESS, STORE_ANNOTATIONS, STORE_POMODORO], "readwrite");
      const pStore = tx.objectStore(STORE_PROGRESS);
      const aStore = tx.objectStore(STORE_ANNOTATIONS);
      for (const p of incomingProgress) {
        if (p && p.noteId) pStore.put(p);
      }
      for (const a of incomingAnnotations) {
        if (a && a.id) aStore.put(a);
      }
      if (snapshot.pomodoro && snapshot.pomodoro.id) {
        tx.objectStore(STORE_POMODORO).put(snapshot.pomodoro);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (_) {} finally {
    try { if (db) db.close(); } catch (_) {}
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("fsm:bookmarks-changed", { detail: { ids: [...mergedBookmarks] } }));
    window.dispatchEvent(new CustomEvent("fsm:revised-changed", { detail: { ids: [...mergedRevised] } }));
    window.dispatchEvent(new CustomEvent("fsm:reading-progress-changed", { detail: {} }));
  }

  return {
    bookmarksCount: mergedBookmarks.size,
    revisedCount: mergedRevised.size,
    progressCount: incomingProgress.length,
    annotationsCount: incomingAnnotations.length,
  };
}
