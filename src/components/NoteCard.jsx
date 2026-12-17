import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  FileText,
  Download,
  Eye,
  Share2,
  Check,
  Activity,
  HardDrive,
  MessageCircle,
  Pin,
  Trash2,
  Zap,
  ArrowUpRight,
  Sparkles,
  Star,
  CheckCircle2,
  Bookmark,
  Presentation,
  FileArchive,
  FileSpreadsheet,
  Image,
} from "lucide-react";
import { api, getAuthToken, clearLocalAuthSession } from "../api";
import { acquireNoteDocument } from "../utils/cdnFailover";
import { getCachedNoteIdsSet, invalidateCachedNoteIdsSet } from "../utils/p2pMesh";
import { formatFileSize, formatMB, getNotePdfFileName } from "../utils/formatUtils";
import { isNotePinnedOffline, togglePinOfflineNote, deleteSingleOfflineNote } from "../utils/offlineQueue";
import { recordCampusShare, recordStudentAcademicDownload } from "../utils/studentStudyContext";
import {
  getReadingProgressSync,
  isNoteBookmarked,
  toggleNoteBookmark,
  isNoteRevised,
  toggleNoteRevised,
} from "../utils/readerStudyStore";
import { playPop, playChime, playSuccess } from "../utils/soundEffects";

// Pure In-Memory Color Theme Generator for Clean Modern Aesthetic (0 CPU / 0 Server Load)
function getSubjectTheme(subject = "", branch = "") {
  const s = ((subject || "") + " " + (branch || "")).toLowerCase();
  if (s.includes("cs") || s.includes("computer") || s.includes("it") || s.includes("data") || s.includes("algorithm") || s.includes("operating") || s.includes("software") || s.includes("python") || s.includes("java") || s.includes("c++") || s.includes("web") || s.includes("ai")) {
    return {
      accentGradient: "linear-gradient(90deg, #6366f1, #06b6d4)",
      bg: "#eff6ff",
      border: "#bfdbfe",
      color: "#1e40af",
      dot: "#2563eb",
      hoverBorder: "#818cf8",
      hoverShadow: "rgba(99, 102, 241, 0.25)",
      badgeName: "CSE & IT",
    };
  }
  if (s.includes("math") || s.includes("calculus") || s.includes("algebra") || s.includes("stat") || s.includes("discrete") || s.includes("numerical") || s.includes("matrix")) {
    return {
      accentGradient: "linear-gradient(90deg, #10b981, #059669)",
      bg: "#ecfdf5",
      border: "#a7f3d0",
      color: "#065f46",
      dot: "#059669",
      hoverBorder: "#34d399",
      hoverShadow: "rgba(16, 185, 129, 0.25)",
      badgeName: "MATHEMATICS",
    };
  }
  if (s.includes("physics") || s.includes("electronic") || s.includes("circuit") || s.includes("signal") || s.includes("electrical") || s.includes("ee") || s.includes("ece") || s.includes("vlsi") || s.includes("digital")) {
    return {
      accentGradient: "linear-gradient(90deg, #f59e0b, #d97706)",
      bg: "#fffbeb",
      border: "#fde68a",
      color: "#92400e",
      dot: "#d97706",
      hoverBorder: "#fbbf24",
      hoverShadow: "rgba(245, 158, 11, 0.25)",
      badgeName: "ECE & EE",
    };
  }
  if (s.includes("mechanic") || s.includes("thermo") || s.includes("civil") || s.includes("fluid") || s.includes("machine") || s.includes("structure") || s.includes("robotics")) {
    return {
      accentGradient: "linear-gradient(90deg, #f43f5e, #e11d48)",
      bg: "#fff1f2",
      border: "#fecdd3",
      color: "#9f1239",
      dot: "#e11d48",
      hoverBorder: "#fb7185",
      hoverShadow: "rgba(244, 63, 94, 0.25)",
      badgeName: "MECH & CIVIL",
    };
  }
  return {
    accentGradient: "linear-gradient(90deg, #0284c7, #6366f1)",
    bg: "#f0f9ff",
    border: "#bae6fd",
    color: "#0369a1",
    dot: "#0284c7",
    hoverBorder: "#38bdf8",
    hoverShadow: "rgba(2, 132, 199, 0.25)",
    badgeName: "CORE SUBJECT",
  };
}

function getFileFormatMeta(note) {
  const rawName = String(note?.fileName || note?.originalName || note?.title || "").toLowerCase();
  const mime = String(note?.mimeType || "").toLowerCase();
  if (/\.pptx?$/.test(rawName) || mime.includes("presentation") || mime.includes("powerpoint")) {
    return { tag: "📊 PPT DECK", iconColor: "#ea580c", Icon: Presentation };
  }
  if (/\.(docx?|rtf|odt)$/.test(rawName) || mime.includes("wordprocessing") || mime.includes("msword")) {
    return { tag: "📝 DOC NOTES", iconColor: "#2563eb", Icon: FileText };
  }
  if (/\.(zip|rar|7z)$/.test(rawName) || mime.includes("zip") || mime.includes("archive")) {
    return { tag: "🗜️ ARCHIVE", iconColor: "#7c3aed", Icon: FileArchive };
  }
  if (/\.(jpe?g|png|webp)$/.test(rawName) || mime.startsWith("image/")) {
    return { tag: "🖼️ IMAGE", iconColor: "#059669", Icon: Image };
  }
  if (/\.(xlsx?|csv)$/.test(rawName) || mime.includes("spreadsheet") || mime.includes("csv")) {
    return { tag: "📑 SHEET", iconColor: "#16a34a", Icon: FileSpreadsheet };
  }
  return { tag: "📄 VERIFIED PDF", iconColor: "#dc2626", Icon: FileText };
}

function formatRelativeAge(dateVal) {
  if (!dateVal) return "";
  const ts = typeof dateVal === "number" ? dateVal : Date.parse(String(dateVal));
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diffDays = Math.floor((Date.now() - ts) / 86400000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "1d ago";
  if (diffDays < 14) return `${diffDays}d ago`;
  if (diffDays < 60) return `${Math.floor(diffDays / 7)}w ago`;
  return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function SubjectBadgePill({ cleanSubject, subjectTheme, onFilterSubject }) {
  const interactive = typeof onFilterSubject === "function";
  return (
    <button
      type="button"
      className={`note-subject ${interactive ? "note-subject-clickable" : ""}`}
      onClick={
        interactive
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onFilterSubject(cleanSubject);
            }
          : undefined
      }
      title={interactive ? `Filter notes by subject: ${cleanSubject}` : cleanSubject}
      style={{
        display: "inline-flex",
        alignItems: "flex-start",
        gap: "6px",
        background: subjectTheme.bg,
        color: subjectTheme.color,
        border: `1.5px solid ${subjectTheme.border}`,
        borderRadius: "7px",
        padding: "3px 8px",
        fontSize: "0.72rem",
        fontWeight: 800,
        marginTop: "5px",
        maxWidth: "100%",
        boxSizing: "border-box",
        lineHeight: 1.35,
        cursor: interactive ? "pointer" : "inherit",
        textAlign: "left",
      }}
    >
      <span
        style={{
          width: "7px",
          height: "7px",
          borderRadius: "50%",
          background: subjectTheme.dot,
          display: "inline-block",
          flexShrink: 0,
          marginTop: "4px",
        }}
      />
      <span
        style={{
          minWidth: 0,
          flex: 1,
          wordBreak: "break-word",
          overflowWrap: "anywhere",
          whiteSpace: "normal",
          lineHeight: 1.35,
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {cleanSubject}
      </span>
    </button>
  );
}

function NoteCard({
  note,
  onPreview,
  currentUser,
  onRequireAuth,
  allowNotesDownload = true,
  downloadDisabledReason = "",
  onToggleNoteDownload,
  onFilterBranch,
  onFilterCourse,
  onFilterSubject,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
}) {
  const isAdmin =
    currentUser?.role === "admin" ||
    currentUser?.role === "half_admin" ||
    currentUser?.isMainAdmin;

  const isMountedRef = useRef(true);
  const timersRef = useRef([]);
  const cardRef = useRef(null);
  const glareRef = useRef(null);
  const tiltRafRef = useRef(0);
  const pendingPointerRef = useRef({ x: 0, y: 0 });
  const syncedNoteIdRef = useRef(note?.id ? String(note.id) : null);

  const scheduleSafeTimeout = (fn, delay) => {
    const id = setTimeout(() => {
      if (isMountedRef.current) fn();
    }, delay);
    timersRef.current.push(id);
    return id;
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (tiltRafRef.current) {
        cancelAnimationFrame(tiltRafRef.current);
        tiltRafRef.current = 0;
      }
      timersRef.current.forEach((id) => clearTimeout(id));
      timersRef.current = [];
      if (abortControllerRef.current) {
        try {
          abortControllerRef.current.abort();
        } catch (_) {}
      }
    };
  }, []);

  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const abortControllerRef = useRef(null);
  const [downloadProgress, setDownloadProgress] = useState(null);

  // Device Dynamic LRU & 48h Cache State
  const [isCachedOffline, setIsCachedOffline] = useState(() => Boolean(note?.isOfflineCached));
  const [isPinned, setIsPinned] = useState(() => isNotePinnedOffline(note?.id));

  // Personal Study Tracker State (Bookmark, Revised Checklist, Last Read Page)
  const [bookmarked, setBookmarked] = useState(() => isNoteBookmarked(note?.id));
  const [revised, setRevised] = useState(() => isNoteRevised(note?.id));
  const [readingProgress, setReadingProgress] = useState(() => getReadingProgressSync(note?.id));
  const [showResumeChoice, setShowResumeChoice] = useState(false);

  // Zero-re-render 60fps 3D Interactive Card Tilt & Specular Reflection (RAF-throttled to avoid layout thrashing)
  const handleCardMouseMove = (e) => {
    if (typeof window !== "undefined") {
      if (window.innerWidth < 768) return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    }
    pendingPointerRef.current.x = e.clientX;
    pendingPointerRef.current.y = e.clientY;
    if (tiltRafRef.current) return;
    tiltRafRef.current = window.requestAnimationFrame(() => {
      tiltRafRef.current = 0;
      const cardEl = cardRef.current;
      if (!cardEl) return;
      const rect = cardEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = pendingPointerRef.current.x - rect.left;
      const y = pendingPointerRef.current.y - rect.top;
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      const rotX = ((y - centerY) / centerY) * -4.2;
      const rotY = ((x - centerX) / centerX) * 4.2;

      cardEl.style.transform = `perspective(900px) translateY(-7px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateZ(6px)`;
      if (glareRef.current) {
        const pctX = Math.round((x / rect.width) * 100);
        const pctY = Math.round((y / rect.height) * 100);
        glareRef.current.style.opacity = "0.18";
        glareRef.current.style.background = `radial-gradient(circle at ${pctX}% ${pctY}%, rgba(56, 189, 248, 0.16) 0%, rgba(255, 255, 255, 0) 62%)`;
      }
    });
  };

  const handleCardMouseLeave = () => {
    if (tiltRafRef.current) {
      cancelAnimationFrame(tiltRafRef.current);
      tiltRafRef.current = 0;
    }
    if (cardRef.current) cardRef.current.style.transform = "";
    if (glareRef.current) glareRef.current.style.opacity = "0";
  };

  useEffect(() => {
    if (!note?.id) return;
    const noteKey = String(note.id);
    if (syncedNoteIdRef.current !== noteKey) {
      syncedNoteIdRef.current = noteKey;
      setIsCachedOffline(Boolean(note.isOfflineCached));
      setIsPinned(isNotePinnedOffline(note.id));
      setBookmarked(isNoteBookmarked(note.id));
      setRevised(isNoteRevised(note.id));
      setReadingProgress(getReadingProgressSync(note.id));
      setShowResumeChoice(false);
    } else if (note.isOfflineCached) {
      setIsCachedOffline(true);
    }

    getCachedNoteIdsSet()
      .then((keySet) => {
        if (isMountedRef.current) {
          setIsCachedOffline(keySet.has(noteKey) || Boolean(note.isOfflineCached));
        }
      })
      .catch(() => {});

    const handleOfflineSync = (e) => {
      if (!isMountedRef.current || !note?.id) return;
      if (e?.detail?.noteId && String(e.detail.noteId) !== noteKey) return;
      setIsPinned(isNotePinnedOffline(note.id));
      if (e?.type === "fsm:offline-notes-changed") {
        invalidateCachedNoteIdsSet();
      }
      getCachedNoteIdsSet(e?.type === "fsm:offline-notes-changed")
        .then((keySet) => {
          if (isMountedRef.current) setIsCachedOffline(keySet.has(noteKey));
        })
        .catch(() => {});
    };

    const handleBookmarksSync = (e) => {
      if (!isMountedRef.current) return;
      if (!e?.detail?.noteId || String(e.detail.noteId) === noteKey) {
        setBookmarked(isNoteBookmarked(note.id));
      }
    };

    const handleRevisedSync = (e) => {
      if (!isMountedRef.current) return;
      if (!e?.detail?.noteId || String(e.detail.noteId) === noteKey) {
        setRevised(isNoteRevised(note.id));
      }
    };

    const handleProgressSync = (e) => {
      if (!isMountedRef.current) return;
      if (!e?.detail?.noteId || String(e.detail.noteId) === noteKey) {
        setReadingProgress(e?.detail?.progress || getReadingProgressSync(note.id));
      }
    };

    window.addEventListener("fsm:offline-notes-changed", handleOfflineSync);
    window.addEventListener("fsm:pinned-notes-changed", handleOfflineSync);
    window.addEventListener("fsm:bookmarks-changed", handleBookmarksSync);
    window.addEventListener("fsm:revised-changed", handleRevisedSync);
    window.addEventListener("fsm:reading-progress-changed", handleProgressSync);
    return () => {
      window.removeEventListener("fsm:offline-notes-changed", handleOfflineSync);
      window.removeEventListener("fsm:pinned-notes-changed", handleOfflineSync);
      window.removeEventListener("fsm:bookmarks-changed", handleBookmarksSync);
      window.removeEventListener("fsm:revised-changed", handleRevisedSync);
      window.removeEventListener("fsm:reading-progress-changed", handleProgressSync);
    };
  }, [note?.id, note?.isOfflineCached]);

  const handleToggleCardPin = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const nextPinned = togglePinOfflineNote(note.id);
    setIsPinned(nextPinned);
    window.dispatchEvent(
      new CustomEvent("fsm:pinned-notes-changed", {
        detail: { noteId: note.id, isPinned: nextPinned },
      })
    );
  };

  const handleToggleBookmark = (e) => {
    e.preventDefault();
    e.stopPropagation();
    playPop();
    const res = toggleNoteBookmark(note.id);
    setBookmarked(res.active);
  };

  const handleToggleRevised = (e) => {
    e.preventDefault();
    e.stopPropagation();
    playPop();
    const res = toggleNoteRevised(note.id);
    setRevised(res.active);
  };

  const handleDeleteOfflineCopy = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    playPop();
    await deleteSingleOfflineNote(note.id);
    if (!isMountedRef.current) return;
    setIsCachedOffline(false);
    setIsPinned(false);
    window.dispatchEvent(new CustomEvent("fsm:offline-notes-changed", { detail: { noteId: note.id } }));
  };

  const formattedSize = useMemo(
    () => formatFileSize(note?.compressedSize || note?.fileSize),
    [note?.compressedSize, note?.fileSize]
  );
  const relativeAge = useMemo(() => formatRelativeAge(note?.createdAt || note?.uploadedAt), [note?.createdAt, note?.uploadedAt]);
  const formatMeta = useMemo(() => getFileFormatMeta(note), [note?.fileName, note?.originalName, note?.mimeType, note?.title]);

  const isSingleNoteDisabled =
    note?.allowDownload === false ||
    note?.allowDownload === "false" ||
    note?.allowDownload === 0 ||
    note?.allowDownload === "0";
  const isAdminUser = Boolean(
    isAdmin ||
    currentUser?.role === "admin" ||
    currentUser?.isMainAdmin ||
    currentUser?.isMasterAdmin ||
    (currentUser?.permissions && currentUser.permissions.includes("all"))
  );
  const hasPersonalDownloadGrant = Boolean(currentUser?.canDownloadNotes === true);
  const isNoteDownloadBlocked = isAdminUser
    ? Boolean(isSingleNoteDisabled)
    : Boolean(isSingleNoteDisabled || ((allowNotesDownload === false || allowNotesDownload === "false") && !hasPersonalDownloadGrant));

  // Direct Device Native Share (Lazy-loaded canvas + QRCode generator)
  const handleShareNote = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    playSuccess();
    recordCampusShare(note);

    const noteUrl = `${window.location.origin}/note/${encodeURIComponent(note.id)}`;
    try {
      const { shareWhatsAppStoryCard } = await import("../utils/revisionCardCanvas");
      const res = await shareWhatsAppStoryCard(note, noteUrl);
      if (isMountedRef.current && (res?.method === "shared" || res?.method === "copied")) {
        setCopied(true);
        scheduleSafeTimeout(() => setCopied(false), 2500);
      }
    } catch (err) {
      console.warn("[SHARE] Direct device share error:", err);
    }
  };

  // One-Tap Share Note in Student Study Chat
  const [sharedToChat, setSharedToChat] = useState(false);
  const handleShareToChat = (e) => {
    e.preventDefault();
    e.stopPropagation();
    playPop();
    if (!currentUser) {
      if (onRequireAuth) onRequireAuth("signin");
      return;
    }
    window.dispatchEvent(new CustomEvent("open_student_chat"));
    scheduleSafeTimeout(() => {
      window.dispatchEvent(new CustomEvent("share_note_to_chat", { detail: note }));
    }, 150);
    setSharedToChat(true);
    scheduleSafeTimeout(() => setSharedToChat(false), 2000);
  };

  const handleCancelDownload = (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setDownloading(false);
    setDownloadProgress(null);
  };

  const handleTrackedDownload = async (e) => {
    e.preventDefault();
    if (!currentUser) {
      if (onRequireAuth) onRequireAuth("signin");
      return;
    }
    if (isNoteDownloadBlocked) {
      const reasonMsg =
        note.downloadDisabledReason ||
        downloadDisabledReason ||
        (isSingleNoteDisabled
          ? "Downloads for this specific note have been disabled by the administrator. You can still preview and read all pages in the Online Reader."
          : "Notes download has been temporarily paused by the administrator. You can still read notes in the Online Reader.");
      alert(reasonMsg);
      return;
    }
    if (downloading) return;

    recordStudentAcademicDownload(note);

    const fileName = getNotePdfFileName(note);

    abortControllerRef.current = new AbortController();
    setDownloading(true);
    setDownloadProgress({
      tier: 1,
      tierLabel: "Tier 1: IndexedDB (Client Local Storage)...",
      icon: "📱",
      percent: 5,
      speed: "Checking local cache (0ms)...",
      loadedMB: "0",
      totalMB: formatMB(note.compressedSize || note.fileSize || 1048576),
      timeRemaining: "Estimating...",
    });

    try {
      const activeToken = getAuthToken() || "";
      await acquireNoteDocument(note.id, {
        mode: "download",
        fileName,
        note,
        token: activeToken,
        signal: abortControllerRef.current.signal,
        onProgress: (metrics) => {
          if (isMountedRef.current) setDownloadProgress(metrics);
        },
      });
      if (!isMountedRef.current) return;
      setIsCachedOffline(true);
      playChime();
      window.dispatchEvent(new CustomEvent("fsm:offline-notes-changed"));
      window.dispatchEvent(new CustomEvent("fsm:note-downloaded", { detail: { note } }));
    } catch (err) {
      if (err.name === "AbortError" || err.message?.includes("aborted")) {
        return;
      }
      console.warn("[DOWNLOAD] Download stream error:", err.message);
      if (err.status === 403 || err.status === 404) {
        alert(err.message || "Download is currently unavailable for this note.");
        return;
      }
      const isAuthed = Boolean(
        currentUser ||
        (typeof window !== "undefined" && (window.__FSM_AUTH_TOKEN__ || window.__FSM_CURRENT_USER__)) ||
        (typeof getAuthToken === "function" ? getAuthToken() : null)
      );
      if (
        err.status === 401 ||
        err.authExpired ||
        err.message?.includes("401") ||
        err.message?.includes("Restricted") ||
        err.message?.includes("exclusively for registered")
      ) {
        clearLocalAuthSession();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("fsm:session-expired"));
        }
        if (onRequireAuth) {
          onRequireAuth("signin", true);
        } else {
          alert(err.message || "Your session expired. Please sign in to download notes.");
        }
        return;
      }
      if (!isAuthed) {
        if (onRequireAuth) onRequireAuth("signin", true);
        return;
      }
      const fallbackUrl = api.getDownloadUrl(note.id, fileName, true);
      const a = document.createElement("a");
      a.href = fallbackUrl;
      a.download = fileName;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try { if (a.parentNode) document.body.removeChild(a); } catch (_) {}
      }, 2000);
    } finally {
      scheduleSafeTimeout(() => {
        setDownloading(false);
        setDownloadProgress(null);
      }, 900);
    }
  };

  const handleDocumentPreviewClick = (e, targetPage = undefined) => {
    e.preventDefault();
    e.stopPropagation();
    playPop();
    const savedLastPage = Number(readingProgress?.lastPage || 0);
    if (targetPage === undefined && savedLastPage > 1) {
      setShowResumeChoice((prev) => !prev);
      return;
    }
    setShowResumeChoice(false);
    if (targetPage === 1 && savedLastPage > 1) {
      onPreview({ ...note, _startFromPageOne: true }, 1);
      return;
    }
    const resumePage = targetPage || (savedLastPage > 1 ? savedLastPage : 1);
    onPreview(note, resumePage);
  };

  const cleanDescription = useMemo(() => {
    const raw = String(note?.description || "").trim();
    if (
      !raw ||
      raw.toLowerCase().includes("telegram") ||
      raw.includes("TECH TITAN STORAGE") ||
      raw.toLowerCase().startsWith("imported and synchronized") ||
      raw.toLowerCase().includes("cloud storage")
    ) {
      return "";
    }
    return raw;
  }, [note?.description]);

  const cleanSubject = useMemo(() => {
    let raw = String(note?.subject || "").trim();
    if (!raw) return "General Academic";
    raw = raw.replace(/^[\p{Emoji}\p{Extended_Pictographic}\s\-_|:]+/gu, "").trim();
    raw = raw.replace(/[\s\-_|:]*(Study\s*Material|Lecture\s*Notes|Handwritten\s*Notes|Materials?|Materia|Notes?|PDFs?|PYQs?|Books?)[\p{Emoji}\p{Extended_Pictographic}\s\-_|:]*$/iu, "").trim();
    raw = raw.replace(/[\p{Emoji}\p{Extended_Pictographic}\s\-_|:]+$/gu, "").trim();
    return raw || "General Academic";
  }, [note?.subject]);

  if (!note || !note.id) return null;

  const subjectTheme = getSubjectTheme(cleanSubject, note.branch);
  const FormatIcon = formatMeta.Icon;
  const downloadsNum = Math.max(0, Number(note.downloadsCount) || 0);
  const viewsNum = Math.max(0, Number(note.viewsCount) || 0);

  return (
    <article
      ref={cardRef}
      className={`note-card arcade-note-card ${revised ? "note-card-revised" : ""}`}
      onMouseMove={handleCardMouseMove}
      onMouseLeave={handleCardMouseLeave}
      onClick={selectionMode && onToggleSelect ? (e) => { e.preventDefault(); onToggleSelect(note.id); } : undefined}
      style={{
        "--card-theme-border": subjectTheme.hoverBorder,
        "--card-theme-shadow": subjectTheme.hoverShadow,
        ...(selectionMode && isSelected
          ? { outline: "2.5px solid #4f46e5", boxShadow: "0 10px 28px rgba(79, 70, 229, 0.22)" }
          : {}),
        ...(selectionMode ? { cursor: "pointer" } : {}),
      }}
    >
      {/* Subject Signature Top Accent Bar */}
      <div
        style={{
          height: "3.5px",
          background: revised ? "linear-gradient(90deg, #10b981, #059669)" : subjectTheme.accentGradient,
          borderRadius: "18px 18px 0 0",
          margin: "-12px -13px 8px -13px",
          flexShrink: 0,
        }}
        aria-hidden="true"
      />

      {/* Dynamic Specular Glare Reflection Layer (updated directly via ref for 0 React re-renders) */}
      <div ref={glareRef} className="card-specular-glare" aria-hidden="true" />

      {/* UPPER CONTENT FLOW */}
      <div className="note-card-top">
        {/* 1. Top Metadata (Clickable Course & Branch Filter Pills) & Admin Status Strip */}
        <div className="card-header">
          <div className="note-badges-row">
            {note.isLatest && (
              <span className="tech-pill pill-latest-glow arcade-latest-sticky">✨ LATEST</span>
            )}
            {note.course && (
              <button
                type="button"
                className="tech-pill pill-course tech-pill-clickable"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onFilterCourse?.(note.course);
                }}
                title={`Filter course: ${note.course}`}
              >
                {note.course}
              </button>
            )}
            {note.branch && (
              <button
                type="button"
                className="tech-pill branch tech-pill-clickable"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onFilterBranch?.(note.branch);
                }}
                title={`Filter branch: ${note.branch}`}
              >
                {note.branch}
              </button>
            )}
            {note.foundViaOcr && (
              <span className="tech-pill compress">🔍 OCR</span>
            )}
            {note.isDuplicate && (
              <span className="tech-pill dedup">⚡ Dedup</span>
            )}
            {note.savingsPercent > 0 && !note.isDuplicate && (
              <span className="tech-pill compress">🗜️ -{note.savingsPercent}%</span>
            )}
          </div>

          <div className="card-header-status">
            {selectionMode && onToggleSelect && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleSelect(note.id);
                }}
                style={{
                  padding: "3px 9px",
                  borderRadius: "999px",
                  fontSize: "0.68rem",
                  fontWeight: 800,
                  border: isSelected ? "1.5px solid #4f46e5" : "1.5px solid #cbd5e1",
                  background: isSelected ? "#4f46e5" : "#ffffff",
                  color: isSelected ? "#ffffff" : "#475569",
                  cursor: "pointer",
                }}
              >
                {isSelected ? "✓ Selected" : "☐ Select"}
              </button>
            )}
            {isAdmin && onToggleNoteDownload && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleNoteDownload(note);
                }}
                className={`admin-status-toggle ${isSingleNoteDisabled ? "locked" : "active"}`}
                title={
                  isSingleNoteDisabled
                    ? "Admin: Click to ENABLE downloads for this note"
                    : "Admin: Click to LOCK / DISABLE downloads for this note"
                }
              >
                <span className={`status-dot ${isSingleNoteDisabled ? "locked" : "active"}`} />
                <span>{isSingleNoteDisabled ? "Locked" : "Active"}</span>
              </button>
            )}
            {(!isAdmin || !onToggleNoteDownload) && isSingleNoteDisabled && (
              <span
                className="pill-readonly"
                title={
                  note.downloadDisabledReason ||
                  "Download disabled for this note (Online preview available)"
                }
              >
                <span className="status-dot locked" />
                <span>Read-Only</span>
              </span>
            )}
          </div>
        </div>

        {/* 2. Unified Interactive Document Showcase */}
        <div
          className="note-showcase-box"
          onClick={(e) => handleDocumentPreviewClick(e)}
          title="Click to Open in Virtual PDF Reader"
        >
          {note.thumbnailUrl ? (
            <>
              <div className="card-thumbnail-box">
                <img src={note.thumbnailUrl} alt={note.title} loading="lazy" />
                <span className="thumbnail-preview-chip">
                  Preview <ArrowUpRight size={12} />
                </span>
              </div>
              <div className="showcase-text-body" style={{ marginTop: "8px" }}>
                <h3 className="note-title font-arcade-display" title={note.title}>
                  {note.title}
                </h3>
                <SubjectBadgePill
                  cleanSubject={cleanSubject}
                  subjectTheme={subjectTheme}
                  onFilterSubject={onFilterSubject}
                />
              </div>
            </>
          ) : (
            <>
              <div className="showcase-top-meta">
                <span className="showcase-verified-tag">
                  {formatMeta.tag}
                  {relativeAge ? ` • ${relativeAge}` : ""}
                </span>
                <span className="showcase-preview-cta">
                  Preview <ArrowUpRight size={12} />
                </span>
              </div>
              <div className="showcase-doc-row">
                <div className="showcase-doc-icon notecard-pdf-3d">
                  <FormatIcon size={22} color={formatMeta.iconColor} strokeWidth={2.4} />
                </div>
                <div className="showcase-text-body">
                  <h3 className="note-title font-arcade-display" title={note.title}>
                    {note.title}
                  </h3>
                  <SubjectBadgePill
                    cleanSubject={cleanSubject}
                    subjectTheme={subjectTheme}
                    onFilterSubject={onFilterSubject}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {/* 3. Unclipped Clean Description */}
        {cleanDescription && (
          <p className="note-desc" title={cleanDescription}>
            {cleanDescription}
          </p>
        )}

        {/* Interactive Student Study Strip (Bookmark, Revised Checklist & Live Continue Page) */}
        <div className="note-study-strip">
          <button
            type="button"
            className={`note-study-pill bookmark ${bookmarked ? "active" : ""}`}
            onClick={handleToggleBookmark}
            title={bookmarked ? "Remove from Saved Exam Notes" : "Bookmark / Save for Exam"}
          >
            <Star size={12} fill={bookmarked ? "currentColor" : "none"} />
            <span>{bookmarked ? "Saved" : "Save"}</span>
          </button>

          <button
            type="button"
            className={`note-study-pill revised ${revised ? "active" : ""}`}
            onClick={handleToggleRevised}
            title={revised ? "Unmark Revised status" : "Mark this note as Revised / Completed"}
          >
            <CheckCircle2 size={12} />
            <span>{revised ? "Revised ✓" : "Mark Done"}</span>
          </button>

          <button
            type="button"
            className="note-study-pill"
            onClick={(e) => {
              e.stopPropagation();
              if (!currentUser && onRequireAuth) {
                onRequireAuth("signin");
                return;
              }
              window.dispatchEvent(
                new CustomEvent("open_ai_study_pod", {
                  detail: { note, initialTab: "summary" },
                })
              );
            }}
            title="Generate instant AI Summary & Key Exam Points for this note"
            style={{
              background: "linear-gradient(135deg, rgba(124, 58, 237, 0.14), rgba(236, 72, 153, 0.14))",
              borderColor: "rgba(168, 85, 247, 0.35)",
              color: "#7c3aed",
            }}
          >
            <Sparkles size={11} />
            <span>AI Summary</span>
          </button>

          {readingProgress?.lastPage > 1 && (
            <button
              type="button"
              className="note-study-pill resume"
              onClick={(e) => handleDocumentPreviewClick(e)}
              title={`Choose: Resume from Page ${readingProgress.lastPage} or Start from Page 1`}
            >
              <Bookmark size={11} />
              <span>
                Resume Pg {readingProgress.lastPage}
                {readingProgress.numPages ? `/${readingProgress.numPages}` : ""}
              </span>
            </button>
          )}
        </div>

        {/* Mini Smart Reading Progress Bar */}
        {readingProgress?.lastPage > 1 && (
          <div
            style={{
              margin: "2px 0 6px 0",
              display: "flex",
              flexDirection: "column",
              gap: "3px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.66rem",
                fontWeight: 700,
                color: "#4f46e5",
              }}
            >
              <span>📖 Last read: Page {readingProgress.lastPage}</span>
              <span>
                {readingProgress.numPages > 0
                  ? `${Math.min(100, Math.round((readingProgress.lastPage / readingProgress.numPages) * 100))}%`
                  : "In Progress"}
              </span>
            </div>
            <div
              style={{
                width: "100%",
                height: "4px",
                borderRadius: "999px",
                background: "rgba(99, 102, 241, 0.14)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${
                    readingProgress.numPages > 0
                      ? Math.min(100, Math.max(6, Math.round((readingProgress.lastPage / readingProgress.numPages) * 100)))
                      : 35
                  }%`,
                  height: "100%",
                  borderRadius: "999px",
                  background: "linear-gradient(90deg, #6366f1, #06b6d4)",
                  transition: "width 0.25s ease",
                }}
              />
            </div>
          </div>
        )}

        {/* 4. Crisp 3-Column Authentic Specs Strip */}
        <div className="note-specs-hud">
          <div className="note-specs-item">
            <span className="note-specs-label">Term</span>
            <span className="note-specs-val">
              {note.year || note.semester || "All Years"}
            </span>
          </div>
          <div className="note-specs-item specs-divider">
            <span className="note-specs-label">File Size</span>
            <span className="note-specs-val" style={{ color: "#087c70" }}>
              {formattedSize}
            </span>
          </div>
          <div className="note-specs-item">
            <span className="note-specs-label">{viewsNum > 0 ? "Views / DL" : "Downloads"}</span>
            <span className="note-specs-val">
              {viewsNum > 0 ? `${viewsNum} • ${downloadsNum}` : `${downloadsNum}+`}
            </span>
          </div>
        </div>
      </div>

      {/* LOWER ANCHORED SECTION */}
      <div className="note-card-bottom">
        {/* LIVE IN-CARD DOWNLOAD PROGRESS BAR */}
        {downloading && downloadProgress && (
          <div className="note-live-progress-box">
            <div className="progress-top-row">
              <span className="progress-status-left">
                <Activity size={12} style={{ color: "var(--accent-cyan)" }} />
                <span>{downloadProgress.percent}%</span>
                <span
                  className={`source-mini-tag tag-${downloadProgress.tier === 1 ? "ram" : downloadProgress.tier === 2 ? "worker" : downloadProgress.tier === 3 ? "disk" : "storage"}`}
                  title={downloadProgress.tierLabel || "Waterfall Pipeline"}
                >
                  {downloadProgress.icon || "⚡"}{" "}
                  {downloadProgress.tierLabel || (downloadProgress.tier === 1 ? "Client Cache (0ms)" : downloadProgress.tier === 2 ? "Edge CDN (1ms)" : downloadProgress.tier === 3 ? "Server SSD (100ms)" : "Cloud Vault")}
                </span>
              </span>

              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ color: "var(--accent-cyan)", fontFamily: "var(--font-mono)", fontSize: "0.68rem" }}>
                  {downloadProgress.speed}
                </span>
                <button
                  type="button"
                  onClick={handleCancelDownload}
                  className="btn-cancel-dl"
                  title="Cancel Download"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="progress-track-bar">
              <div
                className="progress-track-fill"
                style={{ width: `${downloadProgress.percent}%` }}
              />
            </div>

            <div className="progress-sub-row">
              <span>
                {downloadProgress.loadedMB} / {downloadProgress.totalMB} MB
              </span>
              <span>{downloadProgress.timeRemaining}</span>
            </div>
          </div>
        )}

        {/* Unified Device Offline Sync Status Pill (P2P Cache + Offline Queue) */}
        {(isCachedOffline || isPinned) && (
          <div className={`note-offline-bar ${isPinned ? "pinned" : "expiring"}`}>
            <span
              className="offline-bar-label"
              title={
                isCachedOffline
                  ? isPinned
                    ? `Saved Offline (${formattedSize}) • Pinned Forever (exempt from 48h auto-cleanup)`
                    : `Saved Offline (${formattedSize}) • Auto-cleans after 48h unless pinned`
                  : "Pinned in Offline Queue • Click Read or Download to re-sync local cache"
              }
            >
              <HardDrive size={13} className="offline-icon" />
              <span>
                {isCachedOffline
                  ? isPinned
                    ? `Pinned Offline • ${formattedSize}`
                    : `Saved Offline • ${formattedSize}`
                  : `Pinned • Re-sync (${formattedSize})`}
              </span>
            </span>

            <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
              <button
                type="button"
                onClick={handleToggleCardPin}
                title={isPinned ? "Unpin (allow 48h auto-cleanup)" : "Pin forever in offline vault"}
                className={`btn-offline-pin ${isPinned ? "active" : ""}`}
              >
                <Pin size={11} style={{ transform: isPinned ? "rotate(-45deg)" : "none" }} />
                <span>{isPinned ? "Pinned" : "Pin"}</span>
              </button>

              {isCachedOffline && (
                <button
                  type="button"
                  onClick={handleDeleteOfflineCopy}
                  title="Remove offline cache from this device"
                  className="btn-offline-trash"
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Smart Resume vs Start from Page 1 Prompt */}
        {showResumeChoice && readingProgress?.lastPage > 1 && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "6px",
              padding: "6px 8px",
              marginBottom: "6px",
              borderRadius: "10px",
              background: "linear-gradient(135deg, rgba(79, 70, 229, 0.12), rgba(6, 182, 212, 0.10))",
              border: "1px solid rgba(99, 102, 241, 0.35)",
              fontSize: "0.72rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap", flex: 1 }}>
              <button
                type="button"
                onClick={(e) => handleDocumentPreviewClick(e, readingProgress.lastPage)}
                style={{
                  padding: "4px 9px",
                  borderRadius: "7px",
                  border: "none",
                  background: "linear-gradient(135deg, #4f46e5, #6366f1)",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: "0.71rem",
                  cursor: "pointer",
                }}
              >
                ▶ Resume Pg {readingProgress.lastPage}
              </button>
              <button
                type="button"
                onClick={(e) => handleDocumentPreviewClick(e, 1)}
                style={{
                  padding: "4px 9px",
                  borderRadius: "7px",
                  border: "1px solid rgba(99, 102, 241, 0.35)",
                  background: "rgba(255, 255, 255, 0.85)",
                  color: "#1e293b",
                  fontWeight: 700,
                  fontSize: "0.71rem",
                  cursor: "pointer",
                }}
              >
                ⏮ Page 1
              </button>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowResumeChoice(false);
              }}
              aria-label="Close resume options"
              style={{
                background: "transparent",
                border: "none",
                color: "#64748b",
                fontWeight: 800,
                cursor: "pointer",
                padding: "2px 4px",
              }}
            >
              ✕
            </button>
          </div>
        )}

        {/* STREAMLINED ACTION MATRIX */}
        <div className="card-action-matrix">
          <div className="action-row-dual">
            <button
              type="button"
              className="btn-action-read"
              onClick={(e) => handleDocumentPreviewClick(e)}
              title={
                readingProgress?.lastPage > 1
                  ? `Resume in Online Reader (Page ${readingProgress.lastPage})`
                  : "Open full document in Online Reader"
              }
            >
              <Eye size={15} strokeWidth={2.2} />
              <span>{readingProgress?.lastPage > 1 ? `Continue (Pg ${readingProgress.lastPage})` : "Read Online"}</span>
            </button>

            {isNoteDownloadBlocked ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const reasonMsg =
                    note.downloadDisabledReason ||
                    downloadDisabledReason ||
                    (isSingleNoteDisabled
                      ? "Downloads for this specific note have been disabled by the administrator. You can still preview and read all pages in the Online Reader."
                      : "Notes download has been temporarily paused by the administrator. You can still read notes in the Online Reader.");
                  alert(reasonMsg);
                }}
                className="btn-action-download blocked"
                title={
                  isSingleNoteDisabled
                    ? "Downloads disabled for this note. Online Reader is active."
                    : "Downloads paused by administrator. Online Reader is active."
                }
              >
                <Download size={15} strokeWidth={2.2} style={{ opacity: 0.85 }} />
                <span>{isSingleNoteDisabled ? "🔒 Read-Only" : "🔒 Paused"}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleTrackedDownload}
                className="btn-action-download btn-download-3d"
                title="Download note via Local Server"
                disabled={downloading}
              >
                {downloading ? (
                  <>
                    <div className="spinner" style={{ width: "14px", height: "14px" }}></div>
                    <span>{downloadProgress?.percent || 0}%</span>
                  </>
                ) : (
                  <>
                    <Download size={15} strokeWidth={2.2} />
                    <span>Download</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="action-row-ribbon">
            {currentUser && (
              <button
                type="button"
                className="btn-card-micro btn-card-ai"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  window.dispatchEvent(
                    new CustomEvent("open_ai_study_pod", {
                      detail: { note, tab: "flashcards" },
                    })
                  );
                }}
                title="✨ AI Study: Instant 3D Flashcards & Summary for this note"
              >
                <Sparkles size={14} color="#9333ea" strokeWidth={2.2} />
                <span>AI Study</span>
              </button>
            )}

            <button
              type="button"
              className="btn-card-micro btn-card-chat"
              onClick={handleShareToChat}
              title={
                sharedToChat
                  ? "Dropped in Student Study Chat!"
                  : "Drop note directly into Student Study Chat"
              }
            >
              {sharedToChat ? (
                <Check size={14} strokeWidth={2.2} style={{ color: "#16a34a" }} />
              ) : (
                <MessageCircle size={14} strokeWidth={2.2} />
              )}
              <span>{sharedToChat ? "Sent" : "Chat"}</span>
            </button>

            <button
              type="button"
              className="btn-card-micro btn-card-airdrop"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                window.dispatchEvent(
                  new CustomEvent("open_campus_airdrop", {
                    detail: { note, initialMode: "qr" },
                  })
                );
              }}
              title="AirDrop: Beam note offline via 1-Tap QR Mesh"
            >
              <Zap size={14} strokeWidth={2.2} />
              <span>AirDrop</span>
            </button>

            <button
              type="button"
              className={`btn-card-micro btn-card-share ${
                copied
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                  : ""
              }`}
              onClick={handleShareNote}
              title="Share Note: PNG Poster, Copy Link & Device Share Option"
            >
              {copied ? (
                <Check size={14} strokeWidth={2.4} className="text-emerald-400" />
              ) : (
                <Share2 size={14} strokeWidth={2.2} />
              )}
              <span>{copied ? "Shared" : "Share"}</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default React.memo(NoteCard);
