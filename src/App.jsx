import React, { useState, useEffect, useRef, useCallback, useMemo, useDeferredValue } from "react";
import Navbar from "./components/Navbar";
import HeroBanner from "./components/HeroBanner";
import StudentCommandCenter from "./components/StudentCommandCenter";
import CategoryFilter from "./components/CategoryFilter";
import NoteCard from "./components/NoteCard";
import "./components/GlobalErrorBoundary";
import QueueStatusPill from "./components/QueueStatusPill";
import { api, getCurrentUser, getAuthToken, restoreAuthSessionFromStorage, clearLocalAuthSession } from "./api";
import { BookOpen, ChevronDown, ChevronUp, Bell, Lock, ShieldCheck, Zap, Share2, Sparkles, FileText, CheckCircle, ArrowRight, ArrowUpRight, Cpu, Database, X, Clock, MessageSquare, HelpCircle, Fingerprint, UploadCloud } from "lucide-react";
import { playPop } from "./utils/soundEffects";
import { startP2PBackgroundSeeder, getCachedNoteIdsSet } from "./utils/p2pMesh";
import { formatFileSize, getNotePdfFileName } from "./utils/formatUtils";
import { initTabLeaderElection } from "./utils/tabLeaderLock";
import { syncStudentProfileContext } from "./utils/studentStudyContext";
import { triggerClientLockdown } from "./utils/antiTamperDefense";
import { SITE_NAME, SITE_VAULT_NAME, SITE_TAGLINE, getClientDomain } from "./config/clientConfig";
import { runOfflineVaultAutoMaintenance, wipeAllDeviceOfflineStorage, getAllStoredOfflineNotes, getAnyCachedNoteBuffer, togglePinOfflineNote } from "./utils/offlineQueue";
import { acquireNoteDocument } from "./utils/cdnFailover";
import { triggerIdleCatalogPrecache } from "./utils/intelligentNoteCacher";
import { clearStudySessionHistory } from "./utils/studentSessionHistory";
import { broadcastTechFlagsUpdate } from "./utils/techFlagsStore";
import { getBookmarkedNoteIds, getRevisedNoteIds, importStudyDataSnapshot } from "./utils/readerStudyStore";
import {
  hydrateNotesCatalogFromIdb,
  saveNotesCatalogToIdb,
  searchNotesCatalogLocally,
  hasLocalCatalogReady,
} from "./utils/smartNotesSearchCache";
import GeminiIcon from "./components/GeminiIcon";
import {
  TelegramPreFooterBento,
  TelegramPostDownloadToast,
  TelegramFooterCluster,
} from "./components/TelegramCommunityWidgets";

import ModalErrorBoundary from "./components/ModalErrorBoundary";
// AdminModal is dynamically lazy-loaded below

// ⚡ Heavy Modals: Code-split with retry & recovery (100% offline-safe: NEVER reloads page when offline!)
function lazyWithRetry(componentFactory, retries = 2, interval = 700) {
  return React.lazy(() =>
    new Promise((resolve, reject) => {
      const attempt = (remainingRetries) => {
        componentFactory()
          .then(resolve)
          .catch((error) => {
            const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
            console.warn(`[LazyImport] Chunk load attempt failed (${remainingRetries} retries left, online=${isOnline}):`, error?.message || error);

            // 📴 Offline Guard: NEVER trigger window.location.reload() while offline!
            // Reject cleanly so ModalErrorBoundary / OfflinePdfFallbackViewer opens the cached note immediately.
            if (!isOnline) {
              reject(error);
              return;
            }

            if (remainingRetries > 0) {
              setTimeout(() => attempt(remainingRetries - 1), interval);
            } else {
              const reloadKey = "fsm_lazy_reload_" + (typeof window !== "undefined" ? window.location.pathname : "");
              const hasRefreshed = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(reloadKey) : null;
              if (!hasRefreshed && typeof window !== "undefined") {
                sessionStorage.setItem(reloadKey, "true");
                console.log("[LazyImport] Auto-reloading page to fetch latest application chunks...");
                window.location.reload();
                return;
              }
              reject(error);
            }
          });
      };
      attempt(retries);
    })
  );
}

// 📴 Zero-Chunk Built-In Offline PDF Viewer Fallback:
// Even if PreviewModal/PDF.js JS chunks were not cached before going offline,
// this opens the locally saved PDF directly from IndexedDB / CacheStorage with ZERO page refresh!
function OfflinePdfFallbackViewer({ note, onClose }) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [status, setStatus] = useState("loading"); // 'loading' | 'ready' | 'missing'

  useEffect(() => {
    let active = true;
    let createdUrl = null;

    async function loadOfflinePdf() {
      if (!note?.id) {
        if (active) setStatus("missing");
        return;
      }
      try {
        const buf = await getAnyCachedNoteBuffer(String(note.id));
        if (!active) return;
        if (buf && buf.byteLength > 200) {
          const blob = new Blob([buf], { type: "application/pdf" });
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
          setStatus("ready");
        } else {
          setStatus("missing");
        }
      } catch (_) {
        if (active) setStatus("missing");
      }
    }

    loadOfflinePdf();
    return () => {
      active = false;
      if (createdUrl) {
        try { URL.revokeObjectURL(createdUrl); } catch (_) {}
      }
    };
  }, [note?.id]);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        background: "#020617",
        display: "flex",
        flexDirection: "column",
        color: "#f8fafc",
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          padding: "12px 16px",
          background: "#0f172a",
          borderBottom: "1px solid rgba(56, 189, 248, 0.25)",
          flexShrink: 0,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#34d399", marginBottom: "2px" }}>
            📴 OFFLINE VAULT READER (LOCAL DEVICE STORAGE)
          </div>
          <div style={{ fontSize: "0.95rem", fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {note?.title || "Offline Study Material"}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
          {blobUrl && (
            <a
              href={blobUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                padding: "8px 14px",
                borderRadius: "8px",
                background: "linear-gradient(135deg, #0284c7, #2563eb)",
                color: "#fff",
                fontSize: "0.8rem",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              Open Fullscreen
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "8px 12px",
              borderRadius: "8px",
              background: "rgba(255, 255, 255, 0.1)",
              border: "1px solid rgba(255, 255, 255, 0.18)",
              color: "#fff",
              fontSize: "0.82rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            ✕ Close
          </button>
        </div>
      </div>

      <div style={{ flex: 1, position: "relative", background: "#0b1120", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {status === "loading" && (
          <div style={{ textAlign: "center", padding: "24px" }}>
            <div className="spinner" style={{ width: "32px", height: "32px", margin: "0 auto 12px" }} />
            <div style={{ color: "#94a3b8", fontSize: "0.88rem" }}>Opening cached PDF from offline storage...</div>
          </div>
        )}
        {status === "ready" && blobUrl && (
          <object
            data={`${blobUrl}#toolbar=1&navpanes=0`}
            type="application/pdf"
            style={{ width: "100%", height: "100%", border: "none" }}
          >
            <iframe
              src={blobUrl}
              title={note?.title || "Offline PDF"}
              style={{ width: "100%", height: "100%", border: "none" }}
            />
          </object>
        )}
        {status === "missing" && (
          <div style={{ maxWidth: "420px", textAlign: "center", padding: "28px 22px", background: "#0f172a", borderRadius: "16px", border: "1px solid rgba(248, 113, 113, 0.35)" }}>
            <div style={{ fontSize: "2rem", marginBottom: "10px" }}>📴</div>
            <h3 style={{ margin: "0 0 8px", fontSize: "1.05rem", color: "#fff" }}>Note Not Saved on Device Yet</h3>
            <p style={{ margin: "0 0 18px", fontSize: "0.84rem", color: "#94a3b8", lineHeight: 1.55 }}>
              This PDF is not in your device's offline storage. Please connect to the internet once and open or download it to save it for offline reading.
            </p>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "9px 20px",
                borderRadius: "8px",
                background: "#3b82f6",
                border: "none",
                color: "#fff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Back to Notes
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// 🚀 Dynamic Lazy Modals: Bypasses 1.2MB of PDF viewer, auth and admin libraries on initial page load!
const AuthModal = lazyWithRetry(() => import("./components/AuthModal"));
const PreviewModal = lazyWithRetry(() => import("./components/PreviewModal"));
const NoticeBoardModal = lazyWithRetry(() => import("./components/NoticeBoardModal"));
const ProfileModal = lazyWithRetry(() => import("./components/ProfileModal"));
const UploadModal = lazyWithRetry(() => import("./components/UploadModal"));
const HelpCenterModal = lazyWithRetry(() => import("./components/HelpCenterModal"));
const StudentChatModal = lazyWithRetry(() => import("./components/StudentChatModal"));
const StudyPodModal = lazyWithRetry(() => import("./components/StudyPodModal"));
const CampusAirdropModal = lazyWithRetry(() => import("./components/CampusAirdropModal"));
const SwipeToReviseModal = lazyWithRetry(() => import("./components/SwipeToReviseModal"));
const AiStudyPodModal = lazyWithRetry(() => import("./components/AiStudyPodModal"));
const CircleSearchModal = lazyWithRetry(() => import("./components/CircleSearchModal"));
const StickyScratchpadDrawer = lazyWithRetry(() => import("./components/StickyScratchpadDrawer"));
const FreehandCircleOverlay = lazyWithRetry(() => import("./components/FreehandCircleOverlay"));
import Movable3DFloatingWidget from "./components/Movable3DFloatingWidget";
import KeyboardShortcutsHud from "./components/KeyboardShortcutsHud";
import AboutGuideModal from "./components/AboutGuideModal";

const MASTER_ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || "").toLowerCase();
export const isMasterAdminUser = (user) => {
  if (!user) return false;
  if (user.isMasterAdmin || user.isMainAdmin) return true;
  if (MASTER_ADMIN_EMAIL && user.email && user.email.toLowerCase() === MASTER_ADMIN_EMAIL) return true;
  return false;
};

const safeStorage = {
  getItem: (key) => {
    try {
      const val = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
      if (val !== null && val !== undefined) return val;
      // Cookie fallback for mobile browsers & isolated webviews
      if (typeof document !== "undefined" && document.cookie) {
        const match = document.cookie.match(new RegExp("(^|; )" + key + "=([^;]+)"));
        if (match) return decodeURIComponent(match[2]);
      }
      return null;
    } catch (_) {
      return null;
    }
  },
  setItem: (key, val) => {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(key, val);
      if (typeof document !== "undefined") {
        document.cookie = `${key}=${encodeURIComponent(val)}; path=/; max-age=604800; SameSite=Lax`;
      }
    } catch (_) {}
  },
  removeItem: (key) => {
    try {
      if (typeof localStorage !== "undefined") localStorage.removeItem(key);
      if (typeof document !== "undefined") {
        document.cookie = `${key}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`;
      }
    } catch (_) {}
  },
};

function getCachedArray(key) {
  try {
    const raw = safeStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

const VALID_STUDY_YEARS = ["1st Year", "2nd Year", "3rd Year", "4th Year"];

function hasAnyAdminAccess(user) {
  if (!user) return false;
  return Boolean(
    user.role === "admin" ||
    user.role === "half_admin" ||
    user.role === "sub_admin" ||
    isMasterAdminUser(user) ||
    (Array.isArray(user.permissions) && user.permissions.includes("all"))
  );
}

function getInitialYearFilter() {
  const savedUser = getCurrentUser();
  if (!hasAnyAdminAccess(savedUser) && savedUser?.year && VALID_STUDY_YEARS.includes(String(savedUser.year).trim())) {
    return String(savedUser.year).trim();
  }
  if (typeof window !== "undefined") {
    const urlYear = new URLSearchParams(window.location.search).get("year");
    if (urlYear && urlYear.trim()) return urlYear.trim();
  }
  if (savedUser?.year && VALID_STUDY_YEARS.includes(String(savedUser.year).trim())) {
    return String(savedUser.year).trim();
  }
  return "All Years";
}

export default function App() {
  const [notes, setNotes] = useState(() => getCachedArray("fsm_cached_notes"));
  const [branches, setBranches] = useState(() => getCachedArray("fsm_cached_branches"));
  const [loading, setLoading] = useState(() => notes.length === 0);
  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [selectedCourse, setSelectedCourse] = useState("All Courses");
  const [selectedYear, setSelectedYear] = useState(getInitialYearFilter);
  const [selectedBranch, setSelectedBranch] = useState("All");
  const [selectedSubject, setSelectedSubject] = useState("All Subjects");
  const [savingOfflinePack, setSavingOfflinePack] = useState(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState(() => new Set());
  const [selectedListCopied, setSelectedListCopied] = useState(false);
  const NOTES_PAGE_SIZE = 18;
  const [visibleNotesCount, setVisibleNotesCount] = useState(NOTES_PAGE_SIZE);
  const [autoPaginatePaused, setAutoPaginatePaused] = useState(false);
  const loadMoreSentinelRef = useRef(null);
  const [viewMode, setViewMode] = useState("grid"); // 'grid' or 'table'
  const [sortBy, setSortBy] = useState("recent"); // 'recent' | 'popular' | 'size' | 'title'

  // Modals
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploadPrefill, setUploadPrefill] = useState(null);
  const loggedZeroSearchesRef = useRef(new Set());
  const [isNoticeBoardOpen, setIsNoticeBoardOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState("signin");
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isStudyPodOpen, setIsStudyPodOpen] = useState(false);
  const [studyPodRoomCode, setStudyPodRoomCode] = useState("");
  const [studyPodNote, setStudyPodNote] = useState(null);
  const [previewNote, setPreviewNote] = useState(null);
  const [previewInitialPage, setPreviewInitialPage] = useState(1);
  const [isAirdropOpen, setIsAirdropOpen] = useState(false);
  const [airdropTargetNote, setAirdropTargetNote] = useState(null);
  const [airdropInitialMode, setAirdropInitialMode] = useState("qr");
  const [isSwipeToReviseOpen, setIsSwipeToReviseOpen] = useState(false);

  // 🌟 Home Page AI Study Pod State (Conversational Chatbox First + Flashcards & Summary)
  const [isHomeAiPodOpen, setIsHomeAiPodOpen] = useState(false);
  const [homeAiPodNote, setHomeAiPodNote] = useState(null);
  const [homeAiPodInitialTab, setHomeAiPodInitialTab] = useState("chat");

  // ⭕ Home Page Live Screen Pencil & Circle to Search State
  const [isScreenPencilActive, setIsScreenPencilActive] = useState(false);
  const [isCircleSearchOpen, setIsCircleSearchOpen] = useState(false);
  const [circleSearchData, setCircleSearchData] = useState(null);

  // 📝 Quick Formula Scratchpad & Highlighter Scroll Progress (Zero-re-render DOM ref + RAF)
  const [isScratchpadOpen, setIsScratchpadOpen] = useState(false);
  const scrollProgressRef = useRef(null);

  useEffect(() => {
    let rafId = 0;
    let lastPct = -1;
    const applyScrollProgress = () => {
      rafId = 0;
      const el = scrollProgressRef.current;
      if (!el) return;
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const pct = scrollable > 0 ? Math.min(100, (window.scrollY / scrollable) * 100) : 0;
      if (Math.abs(pct - lastPct) >= 0.25 || pct === 0 || pct === 100) {
        lastPct = pct;
        el.style.width = `${pct.toFixed(1)}%`;
      }
    };
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(applyScrollProgress);
    };
    applyScrollProgress();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, []);

  // User & Notices
  const [currentUser, setCurrentUser] = useState(getCurrentUser());
  const [notices, setNotices] = useState([]);

  // 🌐 SEO-Friendly Public Note Overview Card (rendered on /note/:id for guests & Googlebot without blocking crawlers)
  const [publicNoteLanding, setPublicNoteLanding] = useState(() => {
    if (
      typeof window !== "undefined" &&
      window.__FSM_SSR_NOTE__ &&
      /^\/note\/[^/]+\/?$/i.test(window.location.pathname)
    ) {
      return window.__FSM_SSR_NOTE__;
    }
    return null;
  });
  const [isResolvingDeepNote, setIsResolvingDeepNote] = useState(
    () => typeof window !== "undefined" && /^\/note\/[^/]+\/?$/i.test(window.location.pathname)
  );

  // Inactivity Auto-Logout State (30 Minutes = 1,800,000 ms)
  const [autoLogoutNotice, setAutoLogoutNotice] = useState(null);
  const currentUserRef = useRef(currentUser);
  const lastActivityRef = useRef(Date.now());
  const lastStorageSyncRef = useRef(Date.now());
  const previewNoteRef = useRef(previewNote);

  useEffect(() => {
    previewNoteRef.current = previewNote;
  }, [previewNote]);

  // Active Background Upload Job
  const [activeJob, setActiveJob] = useState(null);

  // 📴 PWA & Village/2G Resilience Offline State
  const [isOffline, setIsOffline] = useState(typeof navigator !== "undefined" ? !navigator.onLine : false);
  const [showOnlyOffline, setShowOnlyOffline] = useState(false);
  const [offlineNotesCount, setOfflineNotesCount] = useState(0);
  const [cachedOfflineIds, setCachedOfflineIds] = useState(() => new Set());
  const [showOnlyBookmarked, setShowOnlyBookmarked] = useState(false);
  const [hideRevisedNotes, setHideRevisedNotes] = useState(false);
  const [bookmarkedNoteIds, setBookmarkedNoteIds] = useState(() => getBookmarkedNoteIds());
  const [revisedNoteIds, setRevisedNoteIds] = useState(() => getRevisedNoteIds());

  // 📱 Mobile Viewport + Collapsible Floating Glass Dock + Modal Tab Helpers
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 768
  );
  const [floatingDockExpanded, setFloatingDockExpanded] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState("profile");
  const [zenMode, setZenMode] = useState(false);
  const [isShortcutsHudOpen, setIsShortcutsHudOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [eyeComfort, setEyeComfort] = useState(() => {
    try {
      return localStorage.getItem("fsm_eye_comfort_v1") === "true";
    } catch (_) {
      return false;
    }
  });

  const toggleEyeComfort = useCallback(() => {
    setEyeComfort((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("fsm_eye_comfort_v1", String(next));
      } catch (_) {}
      return next;
    });
  }, []);

  const toggleGlobalTheme = useCallback(() => {
    try {
      const current = document.documentElement.getAttribute("data-theme") || "dark";
      const next = current === "dark" ? "light" : "dark";
      localStorage.setItem("fsm_theme", next);
      document.documentElement.setAttribute("data-theme", next);
      document.body.setAttribute("data-theme", next);
      window.dispatchEvent(new CustomEvent("fsm_theme_change", { detail: { theme: next } }));
    } catch (_) {}
  }, []);

  const toggleFullscreenMode = useCallback(() => {
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onGlobalShortcut = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) {
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setIsShortcutsHudOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        if (isGuideOpen) {
          setIsGuideOpen(false);
        } else if (isShortcutsHudOpen) {
          setIsShortcutsHudOpen(false);
        } else if (zenMode) {
          setZenMode(false);
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        setZenMode((v) => !v);
      } else if (k === "e") {
        e.preventDefault();
        toggleEyeComfort();
      } else if (k === "g") {
        e.preventDefault();
        setIsGuideOpen((v) => !v);
      } else if (k === "d") {
        e.preventDefault();
        toggleGlobalTheme();
      } else if (k === "f") {
        e.preventDefault();
        toggleFullscreenMode();
      }
    };
    window.addEventListener("keydown", onGlobalShortcut);
    return () => window.removeEventListener("keydown", onGlobalShortcut);
  }, [isGuideOpen, isShortcutsHudOpen, zenMode, toggleEyeComfort, toggleGlobalTheme, toggleFullscreenMode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOpenAiPodEvent = (e) => {
      if (!currentUserRef.current) {
        openAuth("signin");
        return;
      }
      const detail = e?.detail || {};
      setHomeAiPodNote(detail.note || null);
      setHomeAiPodInitialTab(detail.initialTab || detail.tab || "summary");
      setIsHomeAiPodOpen(true);
    };
    const handleOpenVaultEvent = () => {
      setProfileInitialTab("storage");
      setIsProfileOpen(true);
    };
    const handleFilterSubjectEvent = (e) => {
      const subj = e?.detail?.subject;
      if (subj) {
        setShowOnlyOffline(false);
        setShowOnlyBookmarked(false);
        setSearchTerm(String(subj));
        document.getElementById("study-materials")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    window.addEventListener("open_ai_study_pod", handleOpenAiPodEvent);
    window.addEventListener("open_storage_vault", handleOpenVaultEvent);
    window.addEventListener("fsm:filter-subject", handleFilterSubjectEvent);
    return () => {
      window.removeEventListener("open_ai_study_pod", handleOpenAiPodEvent);
      window.removeEventListener("open_storage_vault", handleOpenVaultEvent);
      window.removeEventListener("fsm:filter-subject", handleFilterSubjectEvent);
    };
  }, []);

  // 🛠️ Platform Maintenance Mode State (Live Host Pause)
  const [maintenanceState, setMaintenanceState] = useState({
    active: false,
    title: "",
    message: "",
    estimatedEnd: "",
  });

  // 📥 Student Notes Download Master Control Flag
  const [allowNotesDownload, setAllowNotesDownload] = useState(true);
  const [downloadDisabledReason, setDownloadDisabledReason] = useState("");
  const [tableDownloads, setTableDownloads] = useState({});

  // 🔑 Non-blocking Post-Registration Passkey Consent Prompt (Never blocks Notes page!)
  const [passkeyPromptUser, setPasskeyPromptUser] = useState(null);
  const [passkeyPromptLoading, setPasskeyPromptLoading] = useState(false);
  const [passkeyPromptSuccess, setPasskeyPromptSuccess] = useState(false);

  // 🛡️ Zero-Trust Security Quarantine Shield State (Strict Full-Page Lockdown Mode)
  const [securityDetention, setSecurityDetention] = useState(null);

  const pendingNoteActionRef = useRef(null);

  const openAuth = useCallback((tab = "signin", forceReauth = false) => {
    if (forceReauth) {
      clearLocalAuthSession();
      setCurrentUser(null);
      currentUserRef.current = null;
    }
    setAuthInitialTab(tab);
    setIsAuthOpen(true);
  }, []);

  // 🔄 Sync global session refresh / expiry events emitted by 4-Tier Document Waterfall
  useEffect(() => {
    const handleSessionExpired = () => {
      clearLocalAuthSession();
      setCurrentUser(null);
      currentUserRef.current = null;
    };
    const handleTokenRefreshed = (ev) => {
      const refreshedUser = ev?.detail?.user;
      if (refreshedUser) {
        setCurrentUser(refreshedUser);
        currentUserRef.current = refreshedUser;
      }
    };
    window.addEventListener("fsm:session-expired", handleSessionExpired);
    window.addEventListener("fsm:auth-token-refreshed", handleTokenRefreshed);
    return () => {
      window.removeEventListener("fsm:session-expired", handleSessionExpired);
      window.removeEventListener("fsm:auth-token-refreshed", handleTokenRefreshed);
    };
  }, []);

  // 🛡️ STRICT LOGIN GATE ("notes sabhi ko dikhein, use wahi kar paaye jo login ho") + Auto-Open After Login
  const handleGuardedPreviewNote = useCallback(
    (targetNote, initialPage = 1) => {
      if (!targetNote) return;
      const isAuthed = Boolean(
        currentUserRef.current ||
        (typeof window !== "undefined" && (window.__FSM_AUTH_TOKEN__ || window.__FSM_CURRENT_USER__)) ||
        getAuthToken()
      );
      if (!isAuthed) {
        pendingNoteActionRef.current = { type: "preview", note: targetNote, initialPage };
        openAuth("signin");
        return;
      }
      setPreviewInitialPage(initialPage && initialPage > 1 ? initialPage : 1);
      setPreviewNote(initialPage && initialPage > 1 ? { ...targetNote, _initialPage: initialPage } : targetNote);
    },
    [openAuth]
  );

  // 🛡️ Strict Login-Gating Guard for AI Study & Circle to Search
  useEffect(() => {
    if ((isHomeAiPodOpen || isCircleSearchOpen || isScreenPencilActive) && !currentUser) {
      setIsHomeAiPodOpen(false);
      setIsCircleSearchOpen(false);
      setIsScreenPencilActive(false);
      openAuth("signin");
    }
  }, [isHomeAiPodOpen, isCircleSearchOpen, isScreenPencilActive, currentUser, openAuth]);

  // 🔄 Hydrate session from IndexedDB if not found in memory/localStorage (Prevents false login prompts)
  useEffect(() => {
    restoreAuthSessionFromStorage()
      .then((session) => {
        if (session?.user && !currentUserRef.current) {
          setCurrentUser(session.user);
        }
      })
      .catch(() => {});
  }, []);

  // 🟢 Live Presence Pulse & One-Time Session Hardware Sync (0 DB bloat)
  useEffect(() => {
    if (!currentUser?.id) return;
    api.sendHeartbeat().catch(() => {});

    // Sync full accurate hardware specs (OS, GPU, RAM, Quota, Network, Screen) once per session
    try {
      const syncKey = `fsm_hw_synced_v3_${currentUser.id}`;
      if (typeof sessionStorage !== "undefined" && !sessionStorage.getItem(syncKey)) {
        sessionStorage.setItem(syncKey, "1");
        setTimeout(() => {
          if (typeof navigator === "undefined" || navigator.onLine !== false) {
            api.syncDeviceSpecs().catch(() => {});
          }
        }, 1200);
      }
    } catch (_) {}

    const hbInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        api.sendHeartbeat().catch(() => {});
      }
    }, 60000);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        api.sendHeartbeat().catch(() => {});
      }
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(hbInterval);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [currentUser?.id]);

  useEffect(() => {
    try {
      document.title = `${SITE_NAME} — ${SITE_TAGLINE}`;
    } catch (_) {}
    const handleOpenChat = () => setIsChatOpen(true);
    const handleOpenHelp = () => setIsHelpOpen(true);
    const handleOpenPod = (e) => {
      if (e?.detail?.roomCode) setStudyPodRoomCode(e.detail.roomCode);
      if (e?.detail?.note) {
        const pageNum = e?.detail?.page || e.detail.note?._page || "";
        setStudyPodNote(pageNum ? { ...e.detail.note, _page: pageNum } : e.detail.note);
      }
      setIsStudyPodOpen(true);
    };
    const handleOpenAirdrop = (e) => {
      setAirdropTargetNote(e?.detail?.note || null);
      setAirdropInitialMode("qr");
      setIsAirdropOpen(true);
    };
    const handleOpenAiPod = (e) => {
      if (!currentUserRef.current) {
        openAuth("signin");
        return;
      }
      const detail = e?.detail || {};
      setHomeAiPodNote(detail.note || null);
      setHomeAiPodInitialTab(typeof detail.tab === "string" ? detail.tab : "chat");
      setIsHomeAiPodOpen(true);
    };
    const handleOpenCircleSearchEvent = (e) => {
      if (!currentUserRef.current) {
        openAuth("signin");
        return;
      }
      const payload = e?.detail;
      if (payload && (payload.text || payload.croppedImage)) {
        setCircleSearchData(payload);
        setIsCircleSearchOpen(true);
      } else {
        setIsScreenPencilActive(true);
      }
    };
    const handleOpenAuthModal = (e) => {
      openAuth(e?.detail?.mode || "signin");
    };
    window.addEventListener("open_student_chat", handleOpenChat);
    window.addEventListener("open_help_desk", handleOpenHelp);
    window.addEventListener("open_study_pod", handleOpenPod);
    window.addEventListener("open_campus_airdrop", handleOpenAirdrop);
    window.addEventListener("open_airdrop", handleOpenAirdrop);
    window.addEventListener("open_ai_study_pod", handleOpenAiPod);
    window.addEventListener("open_circle_search", handleOpenCircleSearchEvent);
    window.addEventListener("open_auth_modal", handleOpenAuthModal);

    // Auto-open chat, help, notices, study pod, or specific note page if URL path or query matches
    const params = new URLSearchParams(window.location.search);
    const curPath = window.location.pathname.replace(/\/+$/, "") || "/";
    if (curPath === "/notices") {
      setIsNoticeBoardOpen(true);
    }
    if (curPath === "/chat" || params.get("chat") || params.get("code") || params.get("chat_join")) {
      setIsChatOpen(true);
    }
    if (curPath === "/help" || params.get("help") || params.get("ticket") || params.get("support")) {
      setIsHelpOpen(true);
    }
    const podParam = params.get("pod") || params.get("studypod") || params.get("room");
    if (podParam && podParam !== "true") {
      setStudyPodRoomCode(podParam);
      setIsStudyPodOpen(true);
    }

    // 🔗 Clean SEO Multi-Page Routes (/notes, /branch/CSE, /notices, /chat, /help) & Filter Query Sync (?q=&year=&course=&sort=)
    const branchPathMatch = curPath.match(/^\/branch\/([^/]+)$/i);
    if (branchPathMatch && branchPathMatch[1]) {
      setSelectedBranch(decodeURIComponent(branchPathMatch[1]).trim().toUpperCase());
    }
    const urlSearchQuery = params.get("q");
    if (urlSearchQuery && urlSearchQuery.trim()) {
      setSearchTerm(urlSearchQuery.trim());
    }
    const urlYear = params.get("year");
    if (urlYear && urlYear.trim()) {
      setSelectedYear(urlYear.trim());
    }
    const urlCourse = params.get("course");
    if (urlCourse && urlCourse.trim()) {
      setSelectedCourse(urlCourse.trim());
    }
    const urlSort = params.get("sort");
    if (urlSort && ["recent", "popular", "size", "title"].includes(urlSort)) {
      setSortBy(urlSort);
    }

    // Smart Page QR Code / Direct Note Link Handler (Respects Strict Login Gate + Auto-Opens After Sign-In)
    const notePathMatch = window.location.pathname.match(/^\/note\/([^/]+)\/?$/i);
    const urlNoteId = params.get("noteId") || params.get("note") || (notePathMatch && notePathMatch[1]);
    const urlPage = parseInt(params.get("page") || "1", 10);

    // Track returning students arriving from branded PDF QR scans or clickable middle/cover links
    const rawPdfRefSrc = String(params.get("src") || "").trim().toLowerCase();
    if (rawPdfRefSrc.startsWith("pdf_")) {
      const pdfRefTrackKey = `fsm_tracked_pdf_ref_${rawPdfRefSrc}_${urlNoteId || "portal"}`;
      try {
        if (!window.sessionStorage.getItem(pdfRefTrackKey)) {
          window.sessionStorage.setItem(pdfRefTrackKey, "1");
          api.logPdfReferral({ src: rawPdfRefSrc, noteId: urlNoteId || "" });
        }
      } catch {
        api.logPdfReferral({ src: rawPdfRefSrc, noteId: urlNoteId || "" });
      }
    }
    if (urlNoteId) {
      if (urlPage > 0) setPreviewInitialPage(urlPage);
      function applyScannedNote(foundNote) {
        if (!foundNote) return;
        setIsResolvingDeepNote(false);
        const isAuthed = Boolean(
          currentUserRef.current ||
          (typeof window !== "undefined" && (window.__FSM_AUTH_TOKEN__ || window.__FSM_CURRENT_USER__)) ||
          getAuthToken()
        );
        if (!isAuthed) {
          pendingNoteActionRef.current = { type: "preview", note: foundNote, initialPage: urlPage };
          setPublicNoteLanding(foundNote);
          return;
        }
        setPublicNoteLanding(null);
        setPreviewNote({ ...foundNote, _initialPage: urlPage });
        if (podParam) {
          if (podParam === "true") {
            const slug = (foundNote.subject || foundNote.title || "study")
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "")
              .slice(0, 10);
            const idTail = String(foundNote.id || urlNoteId).slice(-4) || "live";
            setStudyPodRoomCode(`pod-${slug}-${idTail}-p${urlPage}`);
          }
          setStudyPodNote({ ...foundNote, _page: urlPage });
          setIsStudyPodOpen(true);
        }
      }

      const tryOpenFromLocalOfflineCache = async () => {
        try {
          const cachedNotes = safeStorage.getItem("all_raw_notes") || safeStorage.getItem("fsm_cached_notes");
          if (cachedNotes) {
            const list = JSON.parse(cachedNotes);
            const found = Array.isArray(list) ? list.find((n) => String(n?.id) === String(urlNoteId)) : null;
            if (found) {
              applyScannedNote(found);
              return true;
            }
          }
        } catch (_) {}
        try {
          const offlineNotes = await getAllStoredOfflineNotes();
          const foundOffline = Array.isArray(offlineNotes)
            ? offlineNotes.find((n) => String(n?.id) === String(urlNoteId))
            : null;
          if (foundOffline) {
            applyScannedNote(foundOffline);
            return true;
          }
        } catch (_) {}
        return false;
      };

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        tryOpenFromLocalOfflineCache().then((ok) => {
          if (!ok) setIsResolvingDeepNote(false);
        });
      } else {
        api.getNoteById(urlNoteId)
          .then((res) => {
            if (res?.note) {
              applyScannedNote(res.note);
            } else {
              setIsResolvingDeepNote(false);
            }
          })
          .catch(() => {
            // Guest/offline fallback: fetch public-meta (0 PII) or open directly from local offline cache
            fetch(`/api/notes/${encodeURIComponent(urlNoteId)}/public-meta`)
              .then((r) => (r.ok ? r.json() : null))
              .then((metaRes) => {
                if (metaRes?.note) {
                  applyScannedNote(metaRes.note);
                  return;
                }
                return tryOpenFromLocalOfflineCache().then((ok) => {
                  if (!ok) setIsResolvingDeepNote(false);
                });
              })
              .catch(() => {
                tryOpenFromLocalOfflineCache().then((ok) => {
                  if (!ok) setIsResolvingDeepNote(false);
                });
              });
          });
      }
    }

    return () => {
      window.removeEventListener("open_student_chat", handleOpenChat);
      window.removeEventListener("open_help_desk", handleOpenHelp);
      window.removeEventListener("open_study_pod", handleOpenPod);
      window.removeEventListener("open_campus_airdrop", handleOpenAirdrop);
      window.removeEventListener("open_airdrop", handleOpenAirdrop);
      window.removeEventListener("open_ai_study_pod", handleOpenAiPod);
      window.removeEventListener("open_circle_search", handleOpenCircleSearchEvent);
      window.removeEventListener("open_auth_modal", handleOpenAuthModal);
    };
  }, []);

  // 🔗 Hybrid SPA Multi-Page URL Sync + Browser Back/Forward (popstate) + Dynamic SEO Title/Canonical
  const urlSyncReadyRef = useRef(false);
  const isPopstateSyncRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = () => {
      isPopstateSyncRef.current = true;
      try {
        const curPath = window.location.pathname.replace(/\/+$/, "") || "/notes";
        const sp = new URLSearchParams(window.location.search);

        setIsNoticeBoardOpen(curPath === "/notices");
        setIsChatOpen(curPath === "/chat" || Boolean(sp.get("chat") || sp.get("code")));
        setIsHelpOpen(curPath === "/help" || Boolean(sp.get("help") || sp.get("ticket")));

        const noteMatch = curPath.match(/^\/note\/([^/]+)$/i);
        if (!noteMatch) {
          setPreviewNote(null);
          setPublicNoteLanding(null);
          setIsResolvingDeepNote(false);
        }

        const brMatch = curPath.match(/^\/branch\/([^/]+)$/i);
        if (brMatch && brMatch[1]) {
          setSelectedBranch(decodeURIComponent(brMatch[1]).trim().toUpperCase());
        } else if (curPath === "/notes" || curPath === "/vault") {
          setSelectedBranch("All");
        }

        setSearchTerm((sp.get("q") || "").trim());
        setSelectedYear((sp.get("year") || "All Years").trim() || "All Years");
        setSelectedCourse((sp.get("course") || "All Courses").trim() || "All Courses");
        const s = sp.get("sort");
        setSortBy(s && ["recent", "popular", "size", "title"].includes(s) ? s : "recent");
      } finally {
        setTimeout(() => {
          isPopstateSyncRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!urlSyncReadyRef.current) {
      urlSyncReadyRef.current = true;
      return;
    }
    if (isPopstateSyncRef.current) return;

    const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
    // Preserve deep-linked /note/:id while resolving or showing guest Public Note Overview Card
    if (!previewNote && currentPath.startsWith("/note/") && (isAuthOpen || isResolvingDeepNote)) {
      return;
    }

    let nextPath = "/notes";
    let nextTitle = "Notes Vault — Free Study Material";
    const nextParams = new URLSearchParams();

    if (previewNote && previewNote.id) {
      nextPath = `/note/${encodeURIComponent(previewNote.id)}`;
      nextTitle = `${previewNote.title || "Study Note"} — Free Study Material`;
    } else if (publicNoteLanding && publicNoteLanding.id) {
      nextPath = `/note/${encodeURIComponent(publicNoteLanding.id)}`;
      nextTitle = `${publicNoteLanding.title || "Study Note"} — Free Study Material`;
    } else if (isNoticeBoardOpen) {
      nextPath = "/notices";
      nextTitle = "University Notices — Free Study Material";
    } else if (isChatOpen) {
      nextPath = "/chat";
      nextTitle = "Student Study Chat — Free Study Material";
    } else if (isHelpOpen) {
      nextPath = "/help";
      nextTitle = "Help Center — Free Study Material";
    } else {
      if (selectedBranch && selectedBranch !== "All") {
        nextPath = `/branch/${encodeURIComponent(selectedBranch)}`;
        nextTitle = `${selectedBranch} Study Notes & PYQs — Free Study Material`;
      }
      if (deferredSearchTerm && deferredSearchTerm.trim()) {
        nextParams.set("q", deferredSearchTerm.trim());
      }
      if (selectedYear && selectedYear !== "All Years") {
        nextParams.set("year", selectedYear);
      }
      if (selectedCourse && selectedCourse !== "All Courses") {
        nextParams.set("course", selectedCourse);
      }
      if (sortBy && sortBy !== "recent") {
        nextParams.set("sort", sortBy);
      }
    }

    const nextSearch = nextParams.toString() ? `?${nextParams.toString()}` : "";
    const nextFull = `${nextPath}${nextSearch}`;
    const curFull = `${currentPath}${window.location.search || ""}`;

    if (nextFull !== curFull) {
      try {
        if (nextPath !== currentPath) {
          window.history.pushState({ path: nextPath }, nextTitle, nextFull);
        } else {
          window.history.replaceState({ path: nextPath }, nextTitle, nextFull);
        }
      } catch (_) {}
    }

    try {
      document.title = nextTitle;
      const canonicalEl = document.querySelector('link[rel="canonical"]');
      if (canonicalEl) {
        canonicalEl.setAttribute("href", `${window.location.origin}${nextPath}`);
      }
    } catch (_) {}
  }, [
    previewNote,
    publicNoteLanding,
    isResolvingDeepNote,
    isNoticeBoardOpen,
    isChatOpen,
    isHelpOpen,
    isAuthOpen,
    selectedBranch,
    deferredSearchTerm,
    selectedYear,
    selectedCourse,
    sortBy,
  ]);

  // ⚡ 0ms Instant Modal & Offline Reader Opening: Background idle prefetching while online (respects 2G / Save-Data)
  useEffect(() => {
    const prefetchKeyModals = () => {
      if (typeof navigator !== "undefined") {
        if (navigator.onLine === false) return;
        const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (conn?.saveData || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g") return;
      }
      try {
        // Warm PreviewModal + VirtualPdfReader + PDF.js + share canvas chunks after initial interactive paint
        // Admin Studio lives on its own dedicated multi-page entry (/admin) — zero Admin JS prefetched here.
        import("./components/PreviewModal").catch(() => {});
        import("./components/ProfileModal").catch(() => {});
        import("./utils/revisionCardCanvas").catch(() => {});
      } catch (_) {}
    };

    if (typeof window !== "undefined") {
      if ("requestIdleCallback" in window) {
        const idleId = window.requestIdleCallback(prefetchKeyModals, { timeout: 2500 });
        return () => window.cancelIdleCallback?.(idleId);
      }
      const timerId = setTimeout(prefetchKeyModals, 2000);
      return () => clearTimeout(timerId);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tg = window.Telegram?.WebApp;
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
    } catch (_) {}

    if (tg.initData && !getAuthToken() && api?.telegramWebAppLogin) {
      api.telegramWebAppLogin(tg.initData)
        .then((res) => {
          if (res?.success && res?.linked && res?.user) {
            try {
              if (res.token) localStorage.setItem("vault_token", res.token);
              localStorage.setItem("vault_user", JSON.stringify(res.user));
            } catch (_) {}
            setCurrentUser(res.user);
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    let cookieDetained = null;
    try {
      const match = document.cookie.match(/fsm_security_detained=([^;]+)/);
      if (match && match[1]) {
        const decoded = JSON.parse(decodeURIComponent(match[1]));
        if (decoded && (decoded.isDetained || decoded.incidentId)) {
          cookieDetained = decoded;
          setSecurityDetention(decoded);
          triggerClientLockdown(decoded.reasonStr || "Security quarantine active.", {
            policyName: decoded.policyName || "Client Script / DevTools Tamper (Strike 3)",
            durationLabel: decoded.durationLabel || "24 Hours",
            autoReleasePolicy: decoded.autoReleasePolicy || "✅ Auto-release after 24h",
            targetTimestamp: decoded.unjailTime || (Date.now() + (decoded.remainingSec || 86400) * 1000),
            incidentId: decoded.incidentId,
          });
        }
      }
    } catch (_) {}

    // Always verify live server status (so Admin unblocking a device releases stale cookie/localStorage immediately!)
    if (api && api.getSecurityStatus) {
      api.getSecurityStatus()
        .then((res) => {
          if (res && res.isJailed) {
            setSecurityDetention(res);
            triggerClientLockdown(res.reason || "Security violation detected", {
              policyName: res.policyName || "Client Script / DevTools Tamper (Strike 3)",
              durationLabel: res.durationLabel || "24 Hours",
              autoReleasePolicy: res.autoReleasePolicy || "✅ Auto-release after 24h",
              targetTimestamp: res.unjailTime || (Date.now() + (res.remainingSec || 86400) * 1000),
              incidentId: res.incidentId,
            });
          } else if (res && !res.isJailed && cookieDetained && !String(cookieDetained.incidentId || "").startsWith("FSM-BAN-")) {
            // Admin already unblocked this device/IP on the server — clear stale client detention immediately
            setSecurityDetention(null);
            try {
              document.cookie = "fsm_security_detained=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
              localStorage.removeItem("fsm_lockdown_until");
              localStorage.removeItem("fsm_lockdown_policy");
              localStorage.removeItem("fsm_lockdown_reason");
              localStorage.removeItem("fsm_lockdown_label");
              localStorage.removeItem("fsm_lockdown_release");
              localStorage.removeItem("fsm_lockdown_incident");
              sessionStorage.removeItem("fsm_strike_count");
              document.getElementById("fsm-security-quarantine-overlay")?.remove();
            } catch (_) {}
          }
        })
        .catch(() => {});
    }

    const handleDetentionEvent = (e) => {
      if (e?.detail) {
        setSecurityDetention(e.detail);
        triggerClientLockdown(e.detail.reasonStr || e.detail.reason || e.detail.message || "Security violation detected", {
          policyName: e.detail.policyName || "Client Script / DevTools Tamper (Strike 3)",
          durationLabel: e.detail.durationLabel || "24 Hours",
          autoReleasePolicy: e.detail.autoReleasePolicy || "✅ Auto-release after 24h",
          targetTimestamp: e.detail.unjailTime || (e.detail.autoReleaseAt ? new Date(e.detail.autoReleaseAt).getTime() : Date.now() + (e.detail.remainingSec || 86400) * 1000),
          incidentId: e.detail.incidentId,
        });
      }
    };
    window.addEventListener("fsm:security-detained", handleDetentionEvent);
    return () => window.removeEventListener("fsm:security-detained", handleDetentionEvent);
  }, []);

  // 🚫 Full Lockdown if Logged-in User Account is Blocked in Database
  useEffect(() => {
    if (currentUser && currentUser.isBlocked) {
      // 🛡️ Live Server Verification: Check if Admin unblocked the user in DB
      api.getMe()
        .then((res) => {
          if (res && res.user && !res.user.isBlocked) {
            // User was unblocked in Database! Restore access instantly
            setCurrentUser(res.user);
            setSecurityDetention(null);
            try {
              localStorage.removeItem("fsm_lockdown_until");
              localStorage.removeItem("fsm_lockdown_policy");
              localStorage.removeItem("fsm_lockdown_reason");
              localStorage.removeItem("fsm_lockdown_label");
              localStorage.removeItem("fsm_lockdown_release");
              localStorage.removeItem("fsm_lockdown_incident");
              sessionStorage.removeItem("fsm_strike_count");
            } catch (_) {}
            return;
          }
          enforceAccountLockdown();
        })
        .catch(() => {
          enforceAccountLockdown();
        });

      function enforceAccountLockdown() {
        setSecurityDetention({
          isBlocked: true,
          reason: currentUser.blockedReason || "Account blocked by Administrator",
        });
        triggerClientLockdown(
          currentUser.blockedReason || "Security Violation: Your student account has been blocked by the Administrator.",
          {
            policyName: "Account Block Policy (Administrative Ban)",
            durationLabel: "Permanent / Admin Review",
            autoReleasePolicy: "Contact Administrator via Help Desk",
            adminPardon: "Can be instantly pardoned by Administrator upon review",
            incidentId: `FSM-BAN-${(currentUser.id || currentUser.email || "ACC").toString().replace(/[^a-zA-Z0-9]/g, "").slice(0, 10).toUpperCase()}`,
          }
        );
      }
    }
  }, [currentUser]);

  useEffect(() => {
    const handlePasskeyPrompt = (e) => {
      if (e?.detail) {
        setPasskeyPromptUser(e.detail);
      }
    };
    window.addEventListener("fsm:prompt-passkey", handlePasskeyPrompt);
    return () => window.removeEventListener("fsm:prompt-passkey", handlePasskeyPrompt);
  }, []);

  // 🛡️ Inactivity Session Guardian Setting ("auto", 15, 30, 60, 0)
  const [inactivityTimeoutSetting, setInactivityTimeoutSetting] = useState("auto");
  const inactivitySettingRef = useRef(inactivityTimeoutSetting);
  useEffect(() => {
    inactivitySettingRef.current = inactivityTimeoutSetting;
  }, [inactivityTimeoutSetting]);

  useEffect(() => {
    async function checkMaintenanceStatus() {
      try {
        const res = await api.getPublicTechFlags();
        if (res && res.flags) {
          if (res.flags.inactivityTimeoutMinutes !== undefined) {
            setInactivityTimeoutSetting(res.flags.inactivityTimeoutMinutes);
          }
          if (res.flags.allowNotesDownload !== undefined) {
            setAllowNotesDownload(Boolean(res.flags.allowNotesDownload));
          }
          if (res.flags.downloadDisabledReason) {
            setDownloadDisabledReason(res.flags.downloadDisabledReason);
          }
          broadcastTechFlagsUpdate(res.flags);

          if (res.flags.maintenanceMode) {
            setMaintenanceState({
              active: true,
              title: res.flags.maintenanceTitle || "Scheduled System Upgrade in Progress",
              message: res.flags.maintenanceMessage || `We are currently performing scheduled platform upgrades. ${SITE_NAME} will be back online shortly!`,
              estimatedEnd: res.flags.maintenanceEstimatedEnd || "",
            });
          } else {
            setMaintenanceState((prev) => ({ ...prev, active: false }));
          }
        }
      } catch (err) {
        if (err.maintenance) {
          setMaintenanceState({
            active: true,
            title: err.title || "Scheduled System Upgrade in Progress",
            message: err.message || "We are currently performing scheduled platform upgrades.",
            estimatedEnd: err.estimatedEnd || "",
          });
        }
      }
    }
    checkMaintenanceStatus();
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      checkMaintenanceStatus();
    }, 60000);
    const handleVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        checkMaintenanceStatus();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem("fsm_lazy_reload_" + window.location.pathname);
        sessionStorage.removeItem("fsm_boundary_chunk_reload");
      }
    } catch (_) {}

    // 👑 Multi-Tab Leader Sync (Web Locks API + BroadcastChannel)
    initTabLeaderElection(() => {
      console.log("[FSM] 👑 Active tab elected as primary sync leader.");
    });

    // 🕒 Run 48-Hour Auto-Delete & Device-Aware Dynamic LRU maintenance silently in background
    const executeVaultMaintenance = () => {
      try {
        runOfflineVaultAutoMaintenance().catch(() => {});
      } catch (_) {}
    };
    setTimeout(executeVaultMaintenance, 2000);
    const vaultMaintenanceInterval = setInterval(executeVaultMaintenance, 30 * 60 * 1000);

    // ⏰ Catch-up 6 AM Exam Pre-fetch if device was offline or sleeping at 6 AM
    const triggerCatchUpPrefetch = () => {
      try {
        const todayKey = new Date().toISOString().slice(0, 10);
        const lastPrefetch = safeStorage.getItem("fsm_last_exam_prefetch_date");
        if (
          lastPrefetch !== todayKey &&
          typeof navigator !== "undefined" &&
          navigator.onLine &&
          navigator.serviceWorker &&
          navigator.serviceWorker.controller
        ) {
          safeStorage.setItem("fsm_last_exam_prefetch_date", todayKey);
          navigator.serviceWorker.controller.postMessage({ type: "TRIGGER_EXAM_PREFETCH" });
        }
      } catch (_) {}
    };

    const handleOnline = () => {
      setIsOffline(false);
      triggerCatchUpPrefetch();
    };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // 📴 Active Network & PWA Standalone Connectivity Probe
    const probeConnectivity = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOffline(true);
        return;
      }
      try {
        const token = typeof window !== "undefined" ? (localStorage.getItem("vault_token") || "") : "";
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch("/api/health", { method: "GET", headers, cache: "no-store", signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          setIsOffline(false);
          // Zero-Cost Automatic Cache Epoch Verification (0 DB reads/writes)
          const serverEpoch = Number(res.headers.get("x-fsm-cache-epoch") || 1);
          const localEpoch = Number(localStorage.getItem("fsm_device_cache_epoch") || 1);
          const forceWipe = res.headers.get("x-fsm-wipe-cache") === "1";

          if (forceWipe || serverEpoch > localEpoch) {
            localStorage.setItem("fsm_device_cache_epoch", String(serverEpoch));
            try {
              wipeAllDeviceOfflineStorage().catch(() => {});
            } catch (_) {}
          }
        } else {
          setIsOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);
        }
      } catch (_) {
        setIsOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);
      }
    };

    probeConnectivity();
    const probeTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      probeConnectivity();
    }, 45000);

    // 📡 Listen for Service Worker Offline broadcasts
    const handleSwMessage = (e) => {
      if (e.data?.type === "FSM_NETWORK_STATUS") {
        setIsOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);
      }
    };
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
    }

    if (typeof window !== "undefined" && typeof window.cacheAllActiveResources === "function") {
      setTimeout(() => {
        window.cacheAllActiveResources();
      }, 2000);
    }

    setTimeout(() => {
      triggerCatchUpPrefetch();
    }, 3500);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      clearInterval(probeTimer);
      clearInterval(vaultMaintenanceInterval);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      }
    };
  }, []);

  // 📴 Sync Offline Vault Count and Cache IDs (Auto updates on download/delete/precache)
  const refreshOfflineNotesStats = useCallback(async () => {
    try {
      const [stored, keySet] = await Promise.all([
        getAllStoredOfflineNotes(),
        getCachedNoteIdsSet(true),
      ]);
      const validStored = Array.isArray(stored) ? stored : [];
      setOfflineNotesCount(validStored.length);
      const combinedSet = new Set([...keySet, ...validStored.map((s) => String(s.id))]);
      setCachedOfflineIds(combinedSet);
    } catch (_) {}
  }, []);

  useEffect(() => {
    refreshOfflineNotesStats();
    const handleSync = () => refreshOfflineNotesStats();
    window.addEventListener("fsm:offline-notes-changed", handleSync);
    window.addEventListener("fsm:pinned-notes-changed", handleSync);
    const handleToggleFilter = () => {
      setShowOnlyOffline((prev) => !prev);
      const el = document.getElementById("study-materials");
      if (el) el.scrollIntoView({ behavior: "smooth" });
    };
    window.addEventListener("fsm:toggle-offline-filter", handleToggleFilter);
    const syncStudySets = () => {
      setBookmarkedNoteIds(getBookmarkedNoteIds());
      setRevisedNoteIds(getRevisedNoteIds());
    };
    window.addEventListener("fsm:bookmarks-changed", syncStudySets);
    window.addEventListener("fsm:revised-changed", syncStudySets);
    return () => {
      window.removeEventListener("fsm:offline-notes-changed", handleSync);
      window.removeEventListener("fsm:pinned-notes-changed", handleSync);
      window.removeEventListener("fsm:toggle-offline-filter", handleToggleFilter);
      window.removeEventListener("fsm:bookmarks-changed", syncStudySets);
      window.removeEventListener("fsm:revised-changed", syncStudySets);
    };
  }, [refreshOfflineNotesStats]);

  // Keep ref updated to avoid stale state in async timers
  useEffect(() => {
    currentUserRef.current = currentUser;
    if (currentUser) {
      const storedLast = parseInt(safeStorage.getItem("vault_last_active") || "0", 10);
      if (!storedLast || isNaN(storedLast) || storedLast <= 0) {
        lastActivityRef.current = Date.now();
        safeStorage.setItem("vault_last_active", String(Date.now()));
      } else {
        lastActivityRef.current = storedLast;
      }
      try {
        syncStudentProfileContext(currentUser);
      } catch (_) {}
    } else {
      safeStorage.removeItem("vault_last_active");
    }
  }, [currentUser]);

  // ⏱️ Inactivity Auto-Logout Handler (Public PC Shield)
  const triggerAutoLogout = useCallback(async () => {
    const userToLogout = currentUserRef.current;
    if (!userToLogout) return;

    // Immediately revoke local session
    setCurrentUser(null);
    setIsUploadOpen(false);
    setIsProfileOpen(false);
    // Non-intrusive: Do NOT forcibly close previewNote so student can continue reading offline/cached material
    safeStorage.removeItem("vault_last_active");

    const timeString = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    setAutoLogoutNotice({
      time: timeString,
      userEmail: userToLogout.email || "",
      userName: userToLogout.name || "Student",
    });

    // Notify backend to clear auth cookies and dispatch real-time Telegram security alert
    try {
      await api.logout("Auto-Logout (Session Inactivity)", userToLogout);
    } catch (e) {
      console.warn("[AUTO-LOGOUT] Logout dispatch notice:", e.message);
    }
  }, []);

  // Track Inactivity with PWA Standalone Long Session Shield (30 Days for PWA vs 30 Mins for Public Browser)
  useEffect(() => {
    if (!currentUser) return;

    // 📱 Helper to detect if student is in installed PWA standalone mode
    const isPwaStandaloneMode = () => {
      if (typeof window === "undefined") return false;
      return Boolean(
        (window.matchMedia && (
          window.matchMedia("(display-mode: standalone)").matches ||
          window.matchMedia("(display-mode: fullscreen)").matches ||
          window.matchMedia("(display-mode: minimal-ui)").matches
        )) ||
        window.navigator?.standalone === true ||
        document.referrer?.includes("android-app://") ||
        window.__FSM_PWA_STANDALONE__ === true
      );
    };

    const getEffectiveTimeoutMs = () => {
      const setting = inactivitySettingRef.current;
      if (setting === 0 || setting === "0") return 0; // Explicitly Disabled in settings
      if (typeof setting === "number" && setting > 0) return setting * 60 * 1000;
      if (typeof setting === "string" && !isNaN(parseInt(setting, 10)) && parseInt(setting, 10) > 0) {
        return parseInt(setting, 10) * 60 * 1000;
      }

      // 📱 Installed PWA on student's personal phone: 30-day persistent session (Kindle / Telegram Style)
      if (isPwaStandaloneMode()) {
        return 30 * 24 * 60 * 60 * 1000; // 30 Days (720 Hours)
      }

      // 💻 Normal Browser Tab (Library / Cyber Cafe shared computer safeguard)
      return 30 * 60 * 1000; // 30 Minutes standard
    };

    const checkInactivityAndTimeout = () => {
      if (!currentUserRef.current) return false;

      // 📖 Deep Study Exemption: If student is actively inside the Virtual PDF Reader,
      // pause auto-logout so their reading flow is never interrupted
      if (previewNoteRef.current) {
        lastActivityRef.current = Date.now();
        safeStorage.setItem("vault_last_active", String(Date.now()));
        return false;
      }

      const timeoutMs = getEffectiveTimeoutMs();
      if (timeoutMs === 0) return false;

      const storedLast = parseInt(safeStorage.getItem("vault_last_active") || "0", 10);
      const effectiveLast = Math.max(lastActivityRef.current || 0, storedLast || 0);

      if (effectiveLast > 0 && Date.now() - effectiveLast >= timeoutMs) {
        const elapsedMins = Math.round((Date.now() - effectiveLast) / 60000);
        console.log(`[AUTO-LOGOUT] ⏱️ Inactivity timeout (${elapsedMins}m >= ${timeoutMs / 60000}m). Logging out.`);
        triggerAutoLogout();
        return true;
      }
      return false;
    };

    let lastRecordedActivityCheck = 0;
    const recordUserActivity = () => {
      if (!currentUserRef.current) return;
      const now = Date.now();
      // Fast throttle: skip redundant localStorage/inactivity math during high-frequency mousemove/scroll frames
      if (now - lastRecordedActivityCheck < 1000) return;
      lastRecordedActivityCheck = now;

      // Check in-memory timestamp first before touching localStorage
      if (lastActivityRef.current > 0 && now - lastActivityRef.current >= getEffectiveTimeoutMs()) {
        if (checkInactivityAndTimeout()) return;
      }

      lastActivityRef.current = now;
      if (now - lastStorageSyncRef.current > 10000) {
        lastStorageSyncRef.current = now;
        safeStorage.setItem("vault_last_active", String(now));
      }
    };

    const handleLifecycleResume = () => {
      if (!currentUserRef.current) return;
      checkInactivityAndTimeout();
    };

    const handleLifecyclePause = () => {
      // When screen locks or tab hides on mobile, save exact timestamp
      if (currentUserRef.current) {
        safeStorage.setItem("vault_last_active", String(Date.now()));
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        handleLifecycleResume();
      } else if (document.visibilityState === "hidden") {
        handleLifecyclePause();
      }
    };

    const activityEvents = ["mousedown", "mousemove", "keydown", "scroll", "touchstart", "touchend", "pointerdown", "click"];
    activityEvents.forEach((evt) => {
      window.addEventListener(evt, recordUserActivity, { passive: true });
    });

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", handleLifecycleResume);
    window.addEventListener("focus", handleLifecycleResume);
    window.addEventListener("pagehide", handleLifecyclePause);
    window.addEventListener("blur", handleLifecyclePause);

    const intervalId = setInterval(checkInactivityAndTimeout, 10000);

    return () => {
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, recordUserActivity);
      });
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", handleLifecycleResume);
      window.removeEventListener("focus", handleLifecycleResume);
      window.removeEventListener("pagehide", handleLifecyclePause);
      window.removeEventListener("blur", handleLifecyclePause);
      clearInterval(intervalId);
    };
  }, [currentUser, triggerAutoLogout]);

  useEffect(() => {
    fetchBranches();
    fetchNotices();
    // Start WebRTC Peer-to-Peer Mesh Seeder on device
    startP2PBackgroundSeeder();

    // Check if redirected from restricted link gate
    const urlParams = new URLSearchParams(window.location.search);
    const authAction = urlParams.get("auth");
    if (authAction && !currentUser) {
      openAuth(authAction === "signup" ? "signup" : "signin");
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("auth");
        window.history.replaceState({}, document.title, cleanUrl.pathname + (cleanUrl.search ? cleanUrl.search : ""));
      } catch (_) {}
    }

    // 🛡️ Zero-Downtime Session Re-hydration: Restore from IndexedDB & Cookie
    restoreAuthSessionFromStorage().then((session) => {
      if (session && session.user && !currentUserRef.current) {
        setCurrentUser(session.user);
      }
      // Verify session cookie via httpOnly cookie
      return api.getMe();
    }).then((res) => {
      if (res && res.user) {
        // Check if session has exceeded 30-min inactivity from previous visit
        const storedLast = parseInt(safeStorage.getItem("vault_last_active") || "0", 10);
        if (storedLast > 0 && Date.now() - storedLast >= 30 * 60 * 1000) {
          api.logout("Auto-Logout (30 Min Inactivity)", res.user);
          setCurrentUser(null);
          safeStorage.removeItem("vault_last_active");
          setAutoLogoutNotice({
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            userEmail: res.user.email || "",
            userName: res.user.name || "Student",
          });
          return;
        }
        setCurrentUser(res.user);
        lastActivityRef.current = storedLast > 0 ? storedLast : Date.now();
        safeStorage.setItem("vault_last_active", String(lastActivityRef.current));
      }
    }).catch((err) => {
      const errMsg = String(err?.message || "");
      if (
        err?.status === 401 ||
        errMsg.includes("401") ||
        errMsg.includes("Not authenticated") ||
        errMsg.includes("Authentication required") ||
        errMsg.includes("inactivity") ||
        errMsg.includes("INACTIVITY")
      ) {
        const wasLoggedIn = Boolean(safeStorage.getItem("vault_last_active"));
        clearLocalAuthSession();
        setCurrentUser(null);
        currentUserRef.current = null;
        safeStorage.removeItem("vault_last_active");
        if (wasLoggedIn && (errMsg.includes("inactivity") || errMsg.includes("INACTIVITY"))) {
          setAutoLogoutNotice({
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            userEmail: "",
            userName: "Student",
          });
        }
      }
    });
  }, []);

  const allCatalogNotesRef = useRef([]);
  const filterStateRef = useRef({ searchTerm, selectedBranch, selectedCourse, selectedYear });
  filterStateRef.current = { searchTerm, selectedBranch, selectedCourse, selectedYear };

  const sortNotesByTimestamp = useCallback((rawList = []) => {
    const len = rawList.length;
    for (let i = 0; i < len; i++) {
      const n = rawList[i];
      if (!n) continue;
      if (n._sortTimestamp === undefined) {
        const val = n.createdAt || n.updatedAt;
        if (typeof val === "number") n._sortTimestamp = val;
        else if (val && val._seconds !== undefined) n._sortTimestamp = val._seconds * 1000;
        else if (val) {
          const t = new Date(val).getTime();
          n._sortTimestamp = isNaN(t) ? 0 : t;
        } else {
          n._sortTimestamp = 0;
        }
      }
    }
    const sorted = rawList.slice().sort((a, b) => (b._sortTimestamp || 0) - (a._sortTimestamp || 0));
    if (sorted.length > 0) sorted[0].isLatest = true;
    return sorted;
  }, []);

  // ⚡ Hydrate full catalog from IndexedDB + build MiniSearch index on startup (0ms offline-ready)
  useEffect(() => {
    let active = true;
    hydrateNotesCatalogFromIdb().then((cached) => {
      if (!active || !cached?.notes?.length) return;
      const sorted = sortNotesByTimestamp(cached.notes);
      allCatalogNotesRef.current = sorted;
      const f = filterStateRef.current;
      const filtered = searchNotesCatalogLocally({
        query: f.searchTerm,
        branch: f.selectedBranch,
        course: f.selectedCourse,
        year: f.selectedYear,
        fallbackNotes: sorted,
      });
      setNotes(filtered);
      setLoading(false);
    }).catch(() => {});
    return () => { active = false; };
  }, [sortNotesByTimestamp]);

  // Fetch master catalog from backend ONLY when auth sign-in state flips (avoid duplicate refetch when getMe() refreshes user object)
  const isUserSignedIn = Boolean(currentUser);
  useEffect(() => {
    fetchNotes(currentUserRef.current, false);
  }, [isUserSignedIn]);

  // ⚡ Zero-Firestore-Read Local MiniSearch + Facet Filtering (<1ms non-blocking deferred query)
  useEffect(() => {
    if (showOnlyOffline) {
      let active = true;
      (async () => {
        try {
          const stored = await getAllStoredOfflineNotes();
          if (!active) return;
          const catalog = allCatalogNotesRef.current || [];
          const catalogMap = new Map(catalog.map((c) => [String(c.id), c]));
          const merged = [];
          for (const item of stored) {
            const id = String(item.id);
            const cat = catalogMap.get(id);
            if (cat) {
              merged.push({
                ...cat,
                isOfflineCached: true,
                offlineSizeMB: item.sizeMB,
              });
            } else {
              merged.push({
                id: item.id,
                title: item.title,
                subject: item.subject,
                course: item.course || "B.Tech",
                branch: item.branch || "General",
                year: item.year || "All Years",
                semester: item.semester || "",
                fileSize: item.sizeBytes,
                compressedSize: item.sizeBytes,
                isOfflineCached: true,
                allowDownload: true,
                source: item.source,
              });
            }
          }
          let finalNotes = merged;
          if (deferredSearchTerm && deferredSearchTerm.trim()) {
            const q = deferredSearchTerm.trim().toLowerCase();
            finalNotes = finalNotes.filter((n) =>
              [n.title, n.subject, n.branch, n.course, n.category].some((f) =>
                String(f || "").toLowerCase().includes(q)
              )
            );
          }
          setNotes(finalNotes);
          setVisibleNotesCount(NOTES_PAGE_SIZE);
        } catch (_) {
          if (active) setNotes([]);
        }
      })();
      return () => { active = false; };
    }

    if (hasLocalCatalogReady() || allCatalogNotesRef.current.length > 0) {
      const filtered = searchNotesCatalogLocally({
        query: deferredSearchTerm,
        branch: selectedBranch,
        course: selectedCourse,
        year: selectedYear,
        fallbackNotes: allCatalogNotesRef.current,
      });
      setNotes(filtered);
    }
  }, [selectedCourse, selectedYear, selectedBranch, deferredSearchTerm, showOnlyOffline, cachedOfflineIds]);

  const fetchBranches = async () => {
    try {
      const res = await api.getBranches();
      const bList = res.branches || [];
      setBranches(bList);
      try {
        safeStorage.setItem("fsm_cached_branches", JSON.stringify(bList));
      } catch (_) {}
    } catch {}
  };

  const fetchNotices = async () => {
    try {
      const res = await api.getNotices();
      setNotices(res.notices || []);
    } catch {}
  };

  const handleToggleNoteDownloadInState = useCallback((noteOrId, allowDownload, reason) => {
    const targetId = typeof noteOrId === "object" ? noteOrId?.id : noteOrId;
    const targetTitle = typeof noteOrId === "object" ? (noteOrId?.title || "").toLowerCase().trim() : "";
    const targetSubject = typeof noteOrId === "object" ? (noteOrId?.subject || "").toLowerCase().trim() : "";

    setNotes((prevNotes) =>
      prevNotes.map((n) => {
        const isMatch =
          n.id === targetId ||
          (targetTitle && (n.title || "").toLowerCase().trim() === targetTitle && (!targetSubject || (n.subject || "").toLowerCase().trim() === targetSubject));
        if (isMatch) {
          return {
            ...n,
            allowDownload: Boolean(allowDownload),
            downloadDisabledReason: allowDownload ? "" : (reason || n.downloadDisabledReason || ""),
          };
        }
        return n;
      })
    );
  }, []);

  const handleQuickToggleNoteDownload = useCallback(async (note) => {
    const user = currentUserRef.current;
    const isUserAdmin = user?.role === "admin" || user?.role === "half_admin" || isMasterAdminUser(user);
    if (!isUserAdmin) return;
    const isCurrentlyAllowed = note.allowDownload !== false && String(note.allowDownload) !== "false" && note.allowDownload !== 0 && String(note.allowDownload) !== "0";
    const newAllowed = !isCurrentlyAllowed;
    const reason = note.downloadDisabledReason || (newAllowed ? "" : "Downloads for this note are paused. You can study in the Online Reader.");

    // Optimistic instant state update in App
    handleToggleNoteDownloadInState(note, newAllowed, reason);

    try {
      const res = await api.toggleNoteDownload(note.id, newAllowed, reason);
      if (!res || !res.success) {
        throw new Error(res?.message || "Failed to toggle download permission");
      }
    } catch (err) {
      handleToggleNoteDownloadInState(note, isCurrentlyAllowed, note.downloadDisabledReason);
      alert("Failed to update download permission: " + err.message);
    }
  }, [handleToggleNoteDownloadInState]);

  const handleCardFilterBranch = useCallback((b) => {
    setShowOnlyOffline(false);
    setShowOnlyBookmarked(false);
    setSelectedBranch(b);
    document.getElementById("study-materials")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const handleCardFilterCourse = useCallback((c) => {
    setShowOnlyOffline(false);
    setShowOnlyBookmarked(false);
    setSelectedCourse(c);
    document.getElementById("study-materials")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const handleCardFilterSubject = useCallback((subj) => {
    setShowOnlyOffline(false);
    setShowOnlyBookmarked(false);
    setSearchTerm(subj);
    document.getElementById("study-materials")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const removeNoteFromCatalogAndState = useCallback((noteId) => {
    if (!noteId) return;
    if (allCatalogNotesRef.current.length > 0) {
      const updatedCatalog = allCatalogNotesRef.current.filter((n) => n.id !== noteId);
      allCatalogNotesRef.current = updatedCatalog;
      saveNotesCatalogToIdb(updatedCatalog).catch(() => {});
      try {
        safeStorage.setItem("fsm_cached_notes", JSON.stringify(updatedCatalog));
      } catch (_) {}
      const f = filterStateRef.current;
      setNotes(searchNotesCatalogLocally({
        query: f.searchTerm,
        branch: f.selectedBranch,
        course: f.selectedCourse,
        year: f.selectedYear,
        fallbackNotes: updatedCatalog,
      }));
    } else {
      setNotes((prevNotes) => {
        const next = prevNotes.filter((n) => n.id !== noteId);
        try {
          safeStorage.setItem("fsm_cached_notes", JSON.stringify(next));
        } catch (_) {}
        return next;
      });
    }
    setPreviewNote((prev) => (prev && prev.id === noteId ? null : prev));
  }, []);

  const addOrUpdateNoteInCatalogAndState = useCallback((newNote) => {
    if (!newNote || !newNote.id) return;
    const prev = allCatalogNotesRef.current || [];
    const filteredPrev = prev.filter((n) => n.id !== newNote.id);
    const updated = [newNote, ...filteredPrev];
    const sorted = sortNotesByTimestamp(updated);
    allCatalogNotesRef.current = sorted;
    saveNotesCatalogToIdb(sorted).catch(() => {});
    try {
      safeStorage.setItem("fsm_cached_notes", JSON.stringify(sorted.map(({ ocrText, ...meta }) => meta)));
    } catch (_) {}
    const f = filterStateRef.current;
    setNotes(searchNotesCatalogLocally({
      query: f.searchTerm,
      branch: f.selectedBranch,
      course: f.selectedCourse,
      year: f.selectedYear,
      fallbackNotes: sorted,
    }));
    triggerIdleCatalogPrecache(sorted);
  }, [sortNotesByTimestamp]);

  const handleDeleteNoteFromState = (noteId) => {
    removeNoteFromCatalogAndState(noteId);
  };

  // ⚡ Pillar: Real-Time Instant 0ms Two-Way Sync Engine (SSE + Heartbeat Guard)
  // Ensures ANY event (upload in Telegram, delete in Telegram, web upload/delete) instantly reflects on UI without manual click
  useEffect(() => {
    let es = null;
    let isMounted = true;
    let lastSeenSyncStamp = null;

    const connectLiveStream = () => {
      if (typeof window === "undefined" || !("EventSource" in window)) return;
      try {
        es = new EventSource("/api/notes/live-stream");

        es.onmessage = (event) => {
          if (!isMounted || !event?.data) return;
          try {
            const data = JSON.parse(event.data);
            if (data.event === "note_created" && data.note) {
              console.log("[LIVE-SYNC] ⚡ Real-time note created:", data.note.title);
              addOrUpdateNoteInCatalogAndState(data.note);
            } else if (data.event === "note_deleted" && data.noteId) {
              console.log("[LIVE-SYNC] 🗑️ Real-time note deleted/hidden:", data.noteId);
              removeNoteFromCatalogAndState(data.noteId);
            } else if (data.event === "note_updated" || data.event === "catalog_synced") {
              console.log("[LIVE-SYNC] 🔄 Real-time catalog reconciled:", data);
              fetchNotes(currentUserRef.current, true);
            } else if (data.event === "control_updated") {
              console.log("[LIVE-SYNC] 🛡️ Real-time Admin control update received:", data);
              if (typeof data.allowNotesDownload === "boolean") {
                setAllowNotesDownload(data.allowNotesDownload);
              }
              if (typeof data.downloadDisabledReason === "string") {
                setDownloadDisabledReason(data.downloadDisabledReason);
              }
              if (typeof data.maintenanceMode === "boolean") {
                setMaintenanceState((prev) => ({
                  ...prev,
                  active: data.maintenanceMode,
                  title: data.maintenanceTitle || prev.title,
                  message: data.maintenanceMessage || prev.message,
                }));
              }
            }
          } catch (_) {}
        };

        es.onerror = () => {
          // Automatic browser reconnection per SSE spec
        };
      } catch (_) {}
    };

    connectLiveStream();

    // 🛡️ Event-driven sync on Tab Focus or Window Visibility Return (0 background timers)
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && !document.hidden && isMounted) {
        api.getSyncStatus().then((res) => {
          const stamp = res?.lastSync?.timestamp;
          if (stamp && lastSeenSyncStamp && lastSeenSyncStamp !== stamp) {
            console.log("[LIVE-SYNC] 🔄 Window focused; new Telegram sync detected. Refreshing...");
            fetchNotes(currentUserRef.current, true);
          }
          if (stamp) lastSeenSyncStamp = stamp;
        }).catch(() => {});
      }
    };

    window.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleVisibilityChange);

    return () => {
      isMounted = false;
      if (es) {
        try { es.close(); } catch (_) {}
      }
      window.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleVisibilityChange);
    };
  }, [addOrUpdateNoteInCatalogAndState, removeNoteFromCatalogAndState]);

  useEffect(() => {
    const handleNotesSynced = (e) => {
      if (e.detail && Array.isArray(e.detail) && e.detail.length > 0) {
        const prev = allCatalogNotesRef.current;
        const incoming = e.detail;
        // Skip redundant re-sort/MiniSearch rebuild if catalog length & boundary items match
        if (
          prev.length === incoming.length &&
          prev[0]?.id === incoming[0]?.id &&
          prev[prev.length - 1]?.id === incoming[incoming.length - 1]?.id
        ) {
          return;
        }
        const sorted = sortNotesByTimestamp(incoming);
        allCatalogNotesRef.current = sorted;
        saveNotesCatalogToIdb(sorted).catch(() => {});
        const f = filterStateRef.current;
        setNotes(searchNotesCatalogLocally({
          query: f.searchTerm,
          branch: f.selectedBranch,
          course: f.selectedCourse,
          year: f.selectedYear,
          fallbackNotes: sorted,
        }));
        triggerIdleCatalogPrecache(sorted);
      }
    };

    const handleNoteDeleted = (e) => {
      const { noteId } = e.detail || {};
      if (noteId) {
        removeNoteFromCatalogAndState(noteId);
      }
    };

    window.addEventListener("fsm:notes-synced", handleNotesSynced);
    window.addEventListener("fsm:note-deleted", handleNoteDeleted);
    return () => {
      window.removeEventListener("fsm:notes-synced", handleNotesSynced);
      window.removeEventListener("fsm:note-deleted", handleNoteDeleted);
    };
  }, [removeNoteFromCatalogAndState, sortNotesByTimestamp]);

  const fetchNotes = async (activeUser = null, forceBypass = false) => {
    try {
      if (notes.length === 0 && allCatalogNotesRef.current.length === 0) {
        setLoading(true);
      }
      // Fetch full unfiltered catalog once so MiniSearch + IndexedDB handles all search/filter locally with 0 Firestore reads
      const res = await api.getNotes({
        all: true,
        bypassCache: forceBypass,
      }, forceBypass);
      if (res && res.offline && typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOffline(true);
      } else if (typeof navigator !== "undefined" && navigator.onLine) {
        setIsOffline(false);
      }
      const rawNotes = res.notes || [];
      const sorted = sortNotesByTimestamp(rawNotes);
      allCatalogNotesRef.current = sorted;
      saveNotesCatalogToIdb(sorted).catch(() => {});

      const f = filterStateRef.current;
      const filtered = searchNotesCatalogLocally({
        query: f.searchTerm,
        branch: f.selectedBranch,
        course: f.selectedCourse,
        year: f.selectedYear,
        fallbackNotes: sorted,
      });
      setNotes(filtered);

      // Defer lightweight metadata backup to idle frame so login render stays instant
      const writeCompactStorageBackup = () => {
        try {
          const compact = sorted.map(({ ocrText, ...meta }) => meta);
          safeStorage.setItem("fsm_cached_notes", JSON.stringify(compact));
        } catch (_) {}
      };
      if (typeof window !== "undefined" && "requestIdleCallback" in window) {
        window.requestIdleCallback(writeCompactStorageBackup, { timeout: 2500 });
      } else {
        setTimeout(writeCompactStorageBackup, 400);
      }

      if (sorted.length > 0) {
        triggerIdleCatalogPrecache(sorted);
      }
    } catch (err) {
      console.error("[APP] Error fetching notes:", err.message);
    } finally {
      setLoading(false);
    }
  };

  // 📊 Track 0-Result Searches (Missing Notes Demand for Admin Analytics Studio)
  useEffect(() => {
    const rawQuery = String(deferredSearchTerm || "").trim();
    if (rawQuery.length < 3) return;
    if (!hasLocalCatalogReady() && allCatalogNotesRef.current.length === 0) return;
    if (loading || notes.length > 0) return;

    const dedupKey = `${rawQuery.toLowerCase()}|${selectedBranch}|${selectedCourse}|${selectedYear}`;
    if (loggedZeroSearchesRef.current.has(dedupKey)) return;

    const timer = setTimeout(() => {
      if (loggedZeroSearchesRef.current.size > 80) loggedZeroSearchesRef.current.clear();
      loggedZeroSearchesRef.current.add(dedupKey);
      api.logZeroResultSearch({
        query: rawQuery,
        branch: selectedBranch,
        course: selectedCourse,
        year: selectedYear,
      });
    }, 1500);

    return () => clearTimeout(timer);
  }, [deferredSearchTerm, notes.length, loading, selectedBranch, selectedCourse, selectedYear]);

  // 📤 Deep-link support for pre-filled Upload Modal (?uploadKeyword=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const kw = (sp.get("uploadKeyword") || "").trim();
      if (kw) {
        const branch = (sp.get("uploadBranch") || "").trim();
        setUploadPrefill({ title: kw, subject: kw, branch: branch && branch !== "All" ? branch : "" });
        setIsUploadOpen(true);
        sp.delete("uploadKeyword");
        sp.delete("uploadBranch");
        const cleanQuery = sp.toString();
        const nextUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash || ""}`;
        window.history.replaceState({}, "", nextUrl);
      }
    } catch (_) {}
  }, []);

  const handleUploadQueued = (noteId, title) => {
    setActiveJob({ noteId, title });
    fetchNotes();
    fetchBranches();
    fetchNotices();
  };

  const handleQueueCompleted = (noteId) => {
    fetchNotes(null, true);
    fetchBranches();
  };

  const handleLogout = async () => {
    const user = currentUser;
    safeStorage.removeItem("vault_last_active");
    setAutoLogoutNotice(null);
    setCurrentUser(null);
    clearStudySessionHistory();
    setIsHomeAiPodOpen(false);
    setHomeAiPodNote(null);
    await api.logout("Manual Session Logout", user);
  };

  const handleOpenNoteFromNotice = async (noteIdOrUrl) => {
    let noteId = noteIdOrUrl;
    const match = String(noteIdOrUrl).match(/\/api\/notes\/([^\/\?#]+)/);
    if (match) noteId = match[1];

    setIsNoticeBoardOpen(false);

    if (!currentUser) {
      openAuth("signup");
      return;
    }

    let found = notes.find((n) => n.id === noteId);
    if (!found) {
      try {
        const res = await api.getNoteById(noteId);
        if (res && res.note) found = res.note;
      } catch (err) {
        console.warn("[APP] Could not fetch note details:", err.message);
      }
    }

    if (found) {
      setPreviewNote(found);
    } else {
      alert("⚠️ Note not found: This document may have been deleted or moved to the Restore Vault by an administrator.");
    }
  };

  const handleTableDownload = async (note) => {
    if (!currentUser) {
      pendingNoteActionRef.current = { type: "preview", note, initialPage: 1 };
      openAuth("signin");
      return;
    }
    const isAdminUser = Boolean(
      currentUser?.role === "admin" ||
      currentUser?.role === "half_admin" ||
      currentUser?.isMainAdmin ||
      currentUser?.isMasterAdmin ||
      (Array.isArray(currentUser?.permissions) && currentUser.permissions.includes("all"))
    );
    const isSingleNoteDisabled = note.allowDownload === false || note.allowDownload === "false" || note.allowDownload === 0 || note.allowDownload === "0";
    const hasPersonalDownloadGrant = Boolean(currentUser?.canDownloadNotes === true);
    const isNoteDownloadBlocked = isAdminUser
      ? Boolean(isSingleNoteDisabled)
      : Boolean(isSingleNoteDisabled || ((!allowNotesDownload || allowNotesDownload === "false") && !hasPersonalDownloadGrant));
    if (isNoteDownloadBlocked) {
      const reasonMsg = note.downloadDisabledReason || downloadDisabledReason || (isSingleNoteDisabled ? "Downloads for this specific note have been disabled by the administrator. You can still read notes in the Online Reader." : "Notes download has been temporarily paused by the administrator. You can still read notes in the Online Reader.");
      alert(reasonMsg);
      return;
    }
    if (note.driveLink && !note.telegramMessageId) {
      const safeDriveUrl = String(note.driveLink || "").trim();
      if (/^https?:\/\//i.test(safeDriveUrl)) {
        window.open(safeDriveUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }

    const fileName = getNotePdfFileName(note);

    let fileHandle = null;
    if (typeof window !== "undefined" && "showSaveFilePicker" in window) {
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: "PDF Document", accept: { "application/pdf": [".pdf"] } }],
        });
      } catch (pickerErr) {
        if (pickerErr.name === "AbortError") return;
      }
    }

    setTableDownloads((prev) => ({ ...prev, [note.id]: { percent: 0, speed: "Calculating..." } }));
    try {
      await api.downloadNoteWithProgress(
        note.id,
        fileName,
        (metrics) => {
          setTableDownloads((prev) => ({ ...prev, [note.id]: metrics }));
        },
        null,
        fileHandle,
        note
      );
    } catch (err) {
      if (err?.name === "AbortError" || err?.message?.includes("aborted")) {
        return;
      }
      if (err?.status === 403 || err?.status === 404) {
        alert(err.message || "Download is currently unavailable for this note.");
        return;
      }
      if (
        err?.status === 401 ||
        err?.authExpired ||
        /401|Restricted|exclusively for registered/i.test(String(err?.message || ""))
      ) {
        openAuth("signin", true);
        return;
      }
      console.warn("Table download error, fallback to direct url:", err.message);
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
      setTableDownloads((prev) => {
        const copy = { ...prev };
        delete copy[note.id];
        return copy;
      });
    }
  };

  // ⚡ Progressive Pagination + Full-Catalog Sort (Never renders 1000+ DOM nodes at once on mobile!)
  const cloudRestoredUserIdRef = useRef(null);
  useEffect(() => {
    const uid = currentUser?.id ? String(currentUser.id) : "";
    if (!uid || uid === "admin-root" || cloudRestoredUserIdRef.current === uid) return;
    cloudRestoredUserIdRef.current = uid;
    api.getStudySync()
      .then((res) => {
        if (res?.studySync) {
          return importStudyDataSnapshot(res.studySync);
        }
      })
      .catch(() => {});
  }, [currentUser?.id]);

  useEffect(() => {
    const isAdminNow = hasAnyAdminAccess(currentUser);
    const userYr = String(currentUser?.year || "").trim();
    if (!isAdminNow && VALID_STUDY_YEARS.includes(userYr) && selectedYear !== userYr) {
      setSelectedYear(userYr);
    }
  }, [currentUser, selectedYear]);

  useEffect(() => {
    setSelectedSubject("All Subjects");
  }, [selectedYear]);

  useEffect(() => {
    setVisibleNotesCount(NOTES_PAGE_SIZE);
    setAutoPaginatePaused(false);
  }, [selectedCourse, selectedYear, selectedBranch, selectedSubject, deferredSearchTerm, sortBy, showOnlyOffline, showOnlyBookmarked, hideRevisedNotes]);

  const availableSubjects = useMemo(() => {
    if (!selectedYear || selectedYear === "All Years") return [];
    const seen = new Map();
    for (const n of notes || []) {
      const raw = String(n?.subject || "").trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (!seen.has(key)) seen.set(key, raw);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [notes, selectedYear]);

  const sortedNotes = useMemo(() => {
    let list = (notes || []).filter(Boolean);
    if (selectedSubject && selectedSubject !== "All Subjects") {
      const targetSubj = selectedSubject.toLowerCase();
      list = list.filter((n) => String(n.subject || "").trim().toLowerCase() === targetSubj);
    }
    if (showOnlyBookmarked) {
      list = list.filter((n) => bookmarkedNoteIds.has(String(n.id)));
    }
    if (hideRevisedNotes) {
      list = list.filter((n) => !revisedNoteIds.has(String(n.id)));
    }
    if (sortBy === "popular") {
      return [...list].sort((a, b) => (b.downloadsCount || 0) - (a.downloadsCount || 0));
    }
    if (sortBy === "size") {
      return [...list].sort((a, b) => (a.compressedSize || a.fileSize || 0) - (b.compressedSize || b.fileSize || 0));
    }
    if (sortBy === "title") {
      return [...list].sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
    }
    return list;
  }, [notes, selectedSubject, sortBy, showOnlyBookmarked, hideRevisedNotes, bookmarkedNoteIds, revisedNoteIds]);

  const displayedNotes = useMemo(
    () => sortedNotes.slice(0, visibleNotesCount),
    [sortedNotes, visibleNotesCount]
  );

  const handleSaveSubjectOfflinePack = useCallback(async () => {
    if (!currentUser) {
      openAuth("signin");
      return;
    }
    const batch = (sortedNotes || []).slice(0, 15);
    if (batch.length === 0) return;
    setSavingOfflinePack({ active: true, current: 0, total: batch.length, saved: 0, done: false });
    const activeToken = getAuthToken() || "";
    let savedCount = 0;
    for (let i = 0; i < batch.length; i++) {
      const n = batch[i];
      setSavingOfflinePack({ active: true, current: i + 1, total: batch.length, saved: savedCount, done: false });
      try {
        const fileName = getNotePdfFileName(n);
        await acquireNoteDocument(n.id, { mode: "preview", fileName, note: n, token: activeToken });
        togglePinOfflineNote(n.id, true);
        savedCount++;
      } catch (_) {}
    }
    window.dispatchEvent(new CustomEvent("fsm:offline-notes-changed"));
    window.dispatchEvent(new CustomEvent("fsm:pinned-notes-changed"));
    setSavingOfflinePack({ active: false, current: batch.length, total: batch.length, saved: savedCount, done: true });
    setTimeout(() => setSavingOfflinePack(null), 4000);
  }, [currentUser, openAuth, sortedNotes]);

  const handleToggleSelectNote = useCallback((noteId) => {
    const key = String(noteId || "");
    if (!key) return;
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleSaveSelectedOfflinePack = useCallback(async () => {
    if (!currentUser) {
      openAuth("signin");
      return;
    }
    const chosen = (sortedNotes || []).filter((n) => selectedNoteIds.has(String(n.id))).slice(0, 20);
    if (chosen.length === 0) return;
    setSavingOfflinePack({ active: true, current: 0, total: chosen.length, saved: 0, done: false });
    const activeToken = getAuthToken() || "";
    let savedCount = 0;
    for (let i = 0; i < chosen.length; i++) {
      const n = chosen[i];
      setSavingOfflinePack({ active: true, current: i + 1, total: chosen.length, saved: savedCount, done: false });
      try {
        const fileName = getNotePdfFileName(n);
        await acquireNoteDocument(n.id, { mode: "preview", fileName, note: n, token: activeToken });
        togglePinOfflineNote(n.id, true);
        savedCount++;
      } catch (_) {}
    }
    window.dispatchEvent(new CustomEvent("fsm:offline-notes-changed"));
    window.dispatchEvent(new CustomEvent("fsm:pinned-notes-changed"));
    setSavingOfflinePack({ active: false, current: chosen.length, total: chosen.length, saved: savedCount, done: true });
    setTimeout(() => setSavingOfflinePack(null), 4000);
  }, [currentUser, openAuth, sortedNotes, selectedNoteIds]);

  const handleShareSelectedNotes = useCallback(async () => {
    const chosen = (sortedNotes || []).filter((n) => selectedNoteIds.has(String(n.id)));
    if (chosen.length === 0) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const text = chosen
      .map((n, idx) => `${idx + 1}. ${n.title} (${n.subject || "Notes"})\n${origin}/note/${encodeURIComponent(n.id)}`)
      .join("\n\n");
    try {
      if (navigator.share) {
        await navigator.share({ title: `${chosen.length} Study Notes Pack`, text });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      setSelectedListCopied(true);
      setTimeout(() => setSelectedListCopied(false), 2500);
    } catch (_) {}
  }, [sortedNotes, selectedNoteIds]);

  useEffect(() => {
    if (loading || autoPaginatePaused || sortedNotes.length <= visibleNotesCount) return;
    const target = loadMoreSentinelRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleNotesCount((prev) => Math.min(sortedNotes.length, prev + NOTES_PAGE_SIZE));
        }
      },
      { rootMargin: "320px 0px" }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, autoPaginatePaused, sortedNotes.length, visibleNotesCount]);

  const isAdminUser = hasAnyAdminAccess(currentUser);
  const isYearLockedForStudent = !isAdminUser && VALID_STUDY_YEARS.includes(String(currentUser?.year || "").trim());

  // 🛠️ Full-Screen Maintenance Curtain: Site remains 100% hosted, public access paused, only authenticated admins bypass
  if (maintenanceState.active && !isAdminUser) {
    return (
      <div
        style={{
          minHeight: "100vh",
          background: "radial-gradient(ellipse at top, #0f172a 0%, #090d16 100%)",
          color: "#fff",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            width: "500px",
            height: "500px",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(6, 182, 212, 0.12) 0%, transparent 70%)",
            filter: "blur(60px)",
            top: "20%",
            left: "50%",
            transform: "translateX(-50%)",
            pointerEvents: "none",
          }}
        />

        <div
          style={{
            maxWidth: "600px",
            width: "100%",
            background: "rgba(15, 23, 42, 0.65)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
            borderRadius: "20px",
            padding: "36px 30px",
            textAlign: "center",
            boxShadow: "0 24px 64px rgba(0, 0, 0, 0.8)",
            backdropFilter: "blur(16px)",
            position: "relative",
            zIndex: 1,
            animation: "fadeIn 0.4s ease",
          }}
        >
          {/* Header Status Badge */}
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "6px 14px",
              borderRadius: "999px",
              background: "rgba(239, 68, 68, 0.15)",
              border: "1px solid rgba(239, 68, 68, 0.4)",
              color: "#f87171",
              fontSize: "0.78rem",
              fontWeight: 700,
              marginBottom: "20px",
              letterSpacing: "0.5px",
              textTransform: "uppercase",
            }}
          >
            <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#ef4444" }} />
            <span>Platform Maintenance Mode Active</span>
          </div>

          <h2 style={{ fontSize: "1.75rem", fontWeight: 800, color: "#fff", marginBottom: "12px", letterSpacing: "-0.5px" }}>
            {maintenanceState.title || "Scheduled System Upgrade"}
          </h2>

          <p style={{ fontSize: "0.92rem", color: "var(--text-muted)", lineHeight: "1.6", marginBottom: "24px" }}>
            {maintenanceState.message || `We are currently performing scheduled platform upgrades to optimize performance, cloud CDN caching, and security. ${SITE_NAME} will be back online shortly!`}
          </p>

          {/* Estimated End Box */}
          {maintenanceState.estimatedEnd && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "8px 16px",
                borderRadius: "8px",
                background: "rgba(6, 182, 212, 0.12)",
                border: "1px solid rgba(6, 182, 212, 0.3)",
                color: "var(--accent-cyan)",
                fontSize: "0.84rem",
                fontWeight: 600,
                marginBottom: "24px",
              }}
            >
              <Clock size={16} />
              <span>Estimated Return: {maintenanceState.estimatedEnd}</span>
            </div>
          )}

          {/* Status Checkpoints */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "10px",
              textAlign: "left",
              padding: "16px",
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid rgba(255, 255, 255, 0.06)",
              borderRadius: "12px",
              marginBottom: "28px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "0.82rem", color: "#34d399" }}>
              <CheckCircle size={15} style={{ flexShrink: 0 }} />
              <span>Server Nodes 100% Online &amp; Hosted</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "0.82rem", color: "#34d399" }}>
              <CheckCircle size={15} style={{ flexShrink: 0 }} />
              <span>All Academic Notes &amp; Student Accounts 100% Preserved</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "0.82rem", color: "#34d399" }}>
              <CheckCircle size={15} style={{ flexShrink: 0 }} />
              <span>Upgrading Infrastructure &amp; Dynamic Network Adapters</span>
            </div>
          </div>

          {/* Admin Login Portal & Help Buttons */}
          <div style={{ display: "flex", justifyContent: "center", gap: "12px", flexWrap: "wrap" }}>
            <button
              onClick={() => openAuth("signin")}
              className="btn-secondary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                fontSize: "0.84rem",
                padding: "10px 20px",
                borderRadius: "8px",
                borderColor: "rgba(255, 255, 255, 0.2)",
              }}
            >
              <Lock size={15} color="var(--accent-cyan)" />
              <span>Administrator Portal Access</span>
            </button>

            <button
              onClick={() => setIsHelpOpen(true)}
              className="btn-secondary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                fontSize: "0.84rem",
                padding: "10px 20px",
                borderRadius: "8px",
                borderColor: "rgba(56, 189, 248, 0.3)",
                color: "#38bdf8",
              }}
            >
              <HelpCircle size={15} color="#38bdf8" />
              <span>Need Help? / Ask Admin</span>
            </button>
          </div>
        </div>

        <React.Suspense fallback={null}>
          {isHelpOpen && (
            <HelpCenterModal
              isOpen={isHelpOpen}
              onClose={() => setIsHelpOpen(false)}
              currentUser={currentUser}
              securityDetention={securityDetention}
            />
          )}

          {isAuthOpen && (
            <AuthModal
              isOpen={isAuthOpen}
              currentUser={currentUser}
              initialTab={authInitialTab}
              isMaintenanceMode={Boolean(maintenanceState?.active)}
              onClose={() => setIsAuthOpen(false)}
              onAuthSuccess={(user) => {
                setCurrentUser(user);
                setIsAuthOpen(false);
              }}
            />
          )}
        </React.Suspense>
      </div>
    );
  }

  // 🔒 If connection or account is detained/blocked, don't render normal website underneath
  if (securityDetention || (currentUser && currentUser.isBlocked)) {
    return null;
  }

  return (
    <div className={`app-shell ${currentUser ? "authenticated" : "guest"}`} style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Top Highlighter Reading Progress Bar */}
      <div className="highlighter-scroll-track" aria-hidden="true">
        <div ref={scrollProgressRef} className="highlighter-scroll-fill" style={{ width: "0%" }} />
      </div>
      {/* Top Navbar (Hidden in 100% distraction-free Zen Focus Mode) */}
      {!zenMode && (
        <Navbar
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        notes={notes}
        onPreview={handleGuardedPreviewNote}
        onOpenUpload={() => {
          if (!currentUser) {
            openAuth("signup");
          } else {
            setIsUploadOpen(true);
          }
        }}
        onOpenAdmin={() => {
          if (!currentUser) {
            openAuth("signin");
          } else {
            window.location.assign("/admin");
          }
        }}
        onOpenNotices={() => setIsNoticeBoardOpen(true)}
        onOpenChat={() => {
          if (!currentUser) {
            openAuth("signin");
          } else {
            setIsChatOpen(true);
          }
        }}
        onOpenStudyPod={() => setIsStudyPodOpen(true)}
        onOpenAirDrop={() => {
          setAirdropTargetNote(null);
          setAirdropInitialMode("qr");
          setIsAirdropOpen(true);
        }}
        onOpenSwipeToRevise={() => setIsSwipeToReviseOpen(true)}
        onOpenHelp={() => setIsHelpOpen(true)}
        onOpenGuide={() => setIsGuideOpen(true)}
        onOpenAuth={(mode) => openAuth(mode || "signin")}
        onOpenProfile={() => setIsProfileOpen(true)}
        onOpenAiStudyPod={(targetTab = "chat", note = null) => {
          if (!currentUser) {
            openAuth("signin");
            return;
          }
          setHomeAiPodNote(note && note.id ? note : null);
          setHomeAiPodInitialTab(typeof targetTab === "string" ? targetTab : "chat");
          setIsHomeAiPodOpen(true);
        }}
        onOpenCircleSearch={(data = null) => {
          if (!currentUser) {
            openAuth("signin");
            return;
          }
          if (data && typeof data === "object" && (data.text || data.croppedImage)) {
            setCircleSearchData(data);
            setIsCircleSearchOpen(true);
          } else {
            setIsScreenPencilActive(true);
          }
        }}
        currentUser={currentUser}
        onLogout={handleLogout}
        noticeCount={notices.length}
      />
      )}

      {/* 🧘 Zen Focus Mode Exit Pill */}
      {zenMode && (
        <div
          style={{
            position: "fixed",
            top: "14px",
            right: "16px",
            zIndex: 1080,
            display: "flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <button
            type="button"
            onClick={() => setZenMode(false)}
            style={{
              padding: "7px 14px",
              borderRadius: "999px",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              background: "rgba(15, 23, 42, 0.9)",
              backdropFilter: "blur(10px)",
              color: "#38bdf8",
              fontSize: "0.75rem",
              fontWeight: 800,
              cursor: "pointer",
              boxShadow: "0 8px 24px rgba(2, 6, 23, 0.35)",
            }}
          >
            🧘 Zen Mode • Exit (Z)
          </button>
          <button
            type="button"
            onClick={() => setIsShortcutsHudOpen(true)}
            title="Keyboard Shortcuts (?)"
            style={{
              width: "32px",
              height: "32px",
              borderRadius: "999px",
              border: "1px solid rgba(148, 163, 184, 0.35)",
              background: "rgba(15, 23, 42, 0.9)",
              color: "#e2e8f0",
              fontSize: "0.8rem",
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            ?
          </button>
        </div>
      )}

      <main className="app-container" style={{ flex: 1 }}>
        {/* 30-Minute Inactivity Auto-Logout Alert Banner */}
        {autoLogoutNotice && (
          <div
            style={{
              margin: "16px 0 14px",
              padding: "14px 18px",
              background: "#fef2f2",
              border: "1.5px solid #f87171",
              borderRadius: "var(--radius-md)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "14px",
              boxShadow: "0 6px 20px -4px rgba(220, 38, 38, 0.22)",
              backdropFilter: "blur(10px)",
              animation: "fadeIn 0.3s ease",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: 1, minWidth: 0 }}>
              <div
                style={{
                  width: "38px",
                  height: "38px",
                  borderRadius: "50%",
                  background: "#fee2e2",
                  border: "1.5px solid #fca5a5",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Clock size={20} style={{ color: "#dc2626", strokeWidth: 2.2 }} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#991b1b", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span>Session Auto-Terminated (30 Min Inactivity)</span>
                  <span style={{ fontSize: "0.72rem", fontWeight: 800, background: "#fee2e2", border: "1px solid #fca5a5", padding: "1px 8px", borderRadius: "10px", color: "#b91c1c" }}>
                    Security Bot Notice Sent ⏱️
                  </span>
                </div>
                <div style={{ fontSize: "0.82rem", color: "#7f1d1d", fontWeight: 500, marginTop: "3px" }}>
                  Logged out automatically at <strong>{autoLogoutNotice.time}</strong> due to 30 minutes of web inactivity. Your academic vault session and credentials remain safeguarded.
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
              <button
                className="btn-primary"
                onClick={() => {
                  setAutoLogoutNotice(null);
                  openAuth("signin");
                }}
                style={{
                  fontSize: "0.8rem",
                  padding: "7px 14px",
                  background: "linear-gradient(135deg, #ef4444, #dc2626)",
                  boxShadow: "0 2px 8px rgba(239, 68, 68, 0.3)",
                }}
              >
                Sign In Again
              </button>
              <button
                onClick={() => setAutoLogoutNotice(null)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: "6px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "6px",
                }}
                title="Dismiss Alert"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        {/* Offline Mode Banner (Village / 2G Resilience - strictly shown when actually disconnected) */}
        {Boolean(isOffline && typeof navigator !== "undefined" && !navigator.onLine) && (
          <div
            style={{
              margin: "14px 0",
              background: "rgba(245, 158, 11, 0.12)",
              border: "1px solid rgba(245, 158, 11, 0.35)",
              borderRadius: "var(--radius-md)",
              padding: "10px 18px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "1.1rem" }}>📴</span>
              <span style={{ fontSize: "0.82rem", color: "#fbbf24", fontWeight: 700 }}>
                Offline Mode Active (PWA):
              </span>
              <span style={{ fontSize: "0.8rem", color: "#cbd5e1" }}>
                Reading cached notes from local device storage.
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => {
                  setShowOnlyOffline(true);
                  const el = document.getElementById("study-materials");
                  if (el) el.scrollIntoView({ behavior: "smooth" });
                }}
                style={{
                  background: showOnlyOffline ? "#059669" : "rgba(16, 185, 129, 0.22)",
                  color: "#ffffff",
                  border: "1px solid rgba(16, 185, 129, 0.45)",
                  borderRadius: "6px",
                  padding: "5px 12px",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
                title="Filter and show notes saved in local device offline storage"
              >
                <span>📴</span>
                <span>View Offline Notes ({offlineNotesCount})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAirdropTargetNote(null);
                  setAirdropInitialMode("qr");
                  setIsAirdropOpen(true);
                }}
                style={{
                  background: "rgba(56, 189, 248, 0.15)",
                  color: "#38bdf8",
                  border: "1px solid rgba(56, 189, 248, 0.35)",
                  borderRadius: "6px",
                  padding: "5px 12px",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
                title="Receive or Send notes offline with nearby classmates via 1-Tap QR Mesh"
              >
                <span>⚡</span>
                <span>QR AirDrop (0 KB)</span>
              </button>
              <span className="tech-pill dedup" style={{ fontSize: "0.68rem" }}>
                ⚡ 100% Free Offline Vault
              </span>
            </div>
          </div>
        )}

        {/* 🌐 SEO-Indexable Public Note Overview Card (visible to guests & Googlebot on /note/:id, preserves strict login gate for PDF reading) */}
        {publicNoteLanding && !currentUser && !previewNote && (
          <article
            aria-label="Study Material Overview"
            style={{
              margin: "14px 0 18px",
              padding: "22px 24px",
              background: "var(--surface, #ffffff)",
              border: "1.5px solid var(--border-color, #d6e2f5)",
              borderRadius: "18px",
              boxShadow: "0 10px 30px -12px rgba(29, 43, 66, 0.14)",
              position: "relative",
            }}
          >
            <nav
              aria-label="Breadcrumb"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                flexWrap: "wrap",
                fontSize: "0.76rem",
                color: "var(--text-muted, #5c6b80)",
                marginBottom: "10px",
              }}
            >
              <a href="/" style={{ color: "inherit", textDecoration: "none" }}>Home</a>
              <span>/</span>
              <a
                href="/notes"
                onClick={(e) => {
                  e.preventDefault();
                  setPublicNoteLanding(null);
                  setIsResolvingDeepNote(false);
                }}
                style={{ color: "inherit", textDecoration: "none" }}
              >
                Notes Vault
              </a>
              {publicNoteLanding.branch && (
                <>
                  <span>/</span>
                  <a
                    href={`/branch/${encodeURIComponent(publicNoteLanding.branch)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      setSelectedBranch(String(publicNoteLanding.branch).toUpperCase());
                      setPublicNoteLanding(null);
                      setIsResolvingDeepNote(false);
                    }}
                    style={{ color: "var(--primary, #3552c5)", fontWeight: 700, textDecoration: "none" }}
                  >
                    {publicNoteLanding.branch}
                  </a>
                </>
              )}
            </nav>

            <h1
              style={{
                margin: "0 0 10px",
                fontSize: "clamp(1.25rem, 2.5vw, 1.7rem)",
                lineHeight: 1.25,
                fontWeight: 800,
                color: "var(--text-primary, #172338)",
              }}
            >
              {publicNoteLanding.title}
            </h1>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
              {[
                publicNoteLanding.subject && `Subject: ${publicNoteLanding.subject}`,
                publicNoteLanding.course,
                publicNoteLanding.branch,
                publicNoteLanding.semester || publicNoteLanding.year,
                publicNoteLanding.college,
                publicNoteLanding.sizeLabel || (publicNoteLanding.fileSize ? formatFileSize(publicNoteLanding.fileSize) : ""),
              ]
                .filter(Boolean)
                .map((tag, idx) => (
                  <span
                    key={idx}
                    style={{
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "4px 10px",
                      borderRadius: "999px",
                      background: "rgba(67, 97, 238, 0.1)",
                      color: "var(--primary, #3552c5)",
                      border: "1px solid rgba(67, 97, 238, 0.2)",
                    }}
                  >
                    {tag}
                  </span>
                ))}
            </div>

            <p
              style={{
                margin: "0 0 16px",
                fontSize: "0.9rem",
                lineHeight: 1.6,
                color: "var(--text-secondary, #43546b)",
              }}
            >
              Verified {publicNoteLanding.course || "B.Tech"}{" "}
              {publicNoteLanding.branch ? `${publicNoteLanding.branch} ` : ""}
              study material for <strong>{publicNoteLanding.subject || publicNoteLanding.title}</strong>
              {publicNoteLanding.college ? ` (${publicNoteLanding.college})` : ""}. Sign in free on Free Study Material to read this PDF online with AI revision tools, flashcards, or download for offline exam preparation.
            </p>

            <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  pendingNoteActionRef.current = {
                    type: "preview",
                    note: publicNoteLanding,
                    initialPage: previewInitialPage || 1,
                  };
                  openAuth("signin");
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "10px 18px",
                  fontSize: "0.86rem",
                  fontWeight: 750,
                }}
              >
                <Lock size={15} />
                <span>Sign In Free to Read &amp; Download PDF</span>
                <ArrowRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPublicNoteLanding(null);
                  setIsResolvingDeepNote(false);
                }}
                style={{
                  padding: "10px 16px",
                  borderRadius: "10px",
                  border: "1px solid var(--border-color, #cbd5e1)",
                  background: "transparent",
                  color: "var(--text-primary, #172338)",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Browse All Notes
              </button>
            </div>
          </article>
        )}

        {/* Notice Board Ticker Bar (if notices exist) */}
        {notices.length > 0 && (
          <div
            className="notice-ticker"
            style={{
              margin: "10px 0 10px",
              background: "linear-gradient(110deg, #edf6ff, #eaf7f4)",
              border: "1px solid #bdd7e5",
              borderRadius: "14px",
              padding: "9px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              cursor: "pointer",
              position: "relative",
              zIndex: 1,
            }}
            onClick={() => setIsNoticeBoardOpen(true)}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", overflow: "hidden" }}>
              <Bell size={16} style={{ color: "#087c70", flexShrink: 0 }} />
              <span style={{ fontSize: "0.82rem", color: "#1d2b42", fontWeight: 750 }}>
                Latest Notice:
              </span>
              <span style={{ fontSize: "0.82rem", color: "#43546b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {notices[0].title}
              </span>
            </div>

            <span style={{ fontSize: "0.75rem", color: "#3552c5", fontWeight: 750, flexShrink: 0 }}>
              View Notice Board &rarr;
            </span>
          </div>
        )}

        {!currentUser ? (
          <div className="visitor-landing" style={{ padding: "20px 0 60px" }}>
            {/* Restricted Access Hero */}
            <div
              className="visitor-access-card"
              style={{
                background: "linear-gradient(135deg, rgba(18, 27, 48, 0.96) 0%, rgba(9, 15, 29, 0.98) 100%)",
                border: "1px solid rgba(129, 140, 248, 0.24)",
                borderRadius: "var(--radius-xl)",
                padding: "clamp(26px, 5vw, 56px)",
                textAlign: "left",
                boxShadow: "0 24px 70px -35px rgba(0, 0, 0, 0.9), inset 0 1px 0 rgba(255, 255, 255, 0.05)",
                position: "relative",
                overflow: "hidden",
                marginBottom: "36px",
              }}
            >
              <div className="visitor-access-glow"
                style={{
                  position: "absolute",
                  top: "-60px",
                  right: "-60px",
                  width: "240px",
                  height: "240px",
                  borderRadius: "50%",
                  background: "radial-gradient(circle, rgba(99, 102, 241, 0.25) 0%, transparent 70%)",
                  filter: "blur(40px)",
                  pointerEvents: "none",
                }}
              />
              <div
                className="visitor-access-glow-secondary"
                style={{
                  position: "absolute",
                  bottom: "-60px",
                  left: "-60px",
                  width: "240px",
                  height: "240px",
                  borderRadius: "50%",
                  background: "radial-gradient(circle, rgba(6, 182, 212, 0.2) 0%, transparent 70%)",
                  filter: "blur(40px)",
                  pointerEvents: "none",
                }}
              />

              {/* Lock Badge */}
              <div
                className="visitor-kicker"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  background: "rgba(99, 102, 241, 0.15)",
                  border: "1px solid rgba(99, 102, 241, 0.4)",
                  borderRadius: "var(--radius-full)",
                  padding: "8px 18px",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  color: "var(--accent-indigo)",
                  marginBottom: "18px",
                  letterSpacing: "0.04em",
                  textTransform: "uppercase",
                }}
              >
                <Lock size={15} />
                <span>Free study library for students</span>
              </div>

              <h1
                style={{
                  fontSize: "clamp(2rem, 5vw, 3.4rem)",
                  fontWeight: 800,
                  letterSpacing: "-0.05em",
                  lineHeight: 1.08,
                  marginBottom: "16px",
                  background: "linear-gradient(135deg, #ffffff 30%, #a5b4fc 70%, #06b6d4 100%)",
                  WebkitBackgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                  maxWidth: "760px",
                  margin: "0 0 16px",
                }}
              >
                Study smarter with resources from your campus community.
              </h1>

              <p
                style={{
                  color: "var(--text-muted)",
                  fontSize: "1.02rem",
                  lineHeight: 1.6,
                  maxWidth: "680px",
                  margin: "0 0 26px",
                }}
              >
                Create a free student account to browse shared notes, previous question papers, and built-in study tools. Already have an account? Sign in to continue.
              </p>

              {/* Primary CTAs */}
              <div className="visitor-actions" style={{ display: "flex", justifyContent: "flex-start", gap: "12px", flexWrap: "wrap", marginBottom: "26px" }}>
                <button
                  className="btn-primary"
                  style={{ padding: "13px 22px", fontSize: "0.9rem", fontWeight: 700, borderRadius: "var(--radius-md)" }}
                  onClick={() => openAuth("signup")}
                >
                  <Sparkles size={18} />
                  <span>Create a free account</span>
                  <ArrowRight size={18} />
                </button>

                <button
                  className="btn-secondary"
                  style={{ padding: "13px 20px", fontSize: "0.9rem", fontWeight: 600, borderRadius: "var(--radius-md)" }}
                  onClick={() => openAuth("signin")}
                >
                  <Lock size={16} />
                  <span>Already a student? Sign in</span>
                </button>
              </div>

              {/* Quick Trust Points */}
              <div className="visitor-trust-points" style={{ display: "flex", justifyContent: "flex-start", gap: "16px 22px", flexWrap: "wrap", fontSize: "0.78rem", color: "var(--text-dim)" }}>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <CheckCircle size={15} style={{ color: "#34d399" }} /> Free to join
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <CheckCircle size={15} style={{ color: "#34d399" }} /> Notes and past papers
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <CheckCircle size={15} style={{ color: "#34d399" }} /> Search by course and branch
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <CheckCircle size={15} style={{ color: "#34d399" }} /> Online study tools
                </span>
              </div>
            </div>

            {/* Platform Technology Highlights */}
            <div className="visitor-tech-highlights" style={{ marginBottom: "36px" }}>
              <h3 style={{ fontSize: "1.15rem", fontWeight: 700, textAlign: "center", marginBottom: "20px", color: "#fff" }}>
                🚀 Exclusive Benefits Inside The Vault
              </h3>
              <div className="tech-hud-grid">
                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <Zap size={22} style={{ color: "var(--accent-cyan)" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>Ultra-Fast Academic Cloud Engine</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Unlimited direct cloud streaming through High-Performance Academic Storage Nodes and Local Server for 1ms cached downloads.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <Share2 size={22} style={{ color: "var(--accent-indigo)" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>WebRTC P2P Mesh Network</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Direct 100 MB/s peer-to-peer file transfer between students on the same campus Wi-Fi without server bandwidth limits.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <FileText size={22} style={{ color: "#34d399" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>Mozilla PDF.js Virtual Reader</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Read handwritten notes and textbooks instantly in your browser with Night Mode, page jump, and zero download waiting time.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <ShieldCheck size={22} style={{ color: "#fbbf24" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>Tesseract OCR Deep Search</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Universal search matches typed titles as well as handwritten formulas scanned directly inside students' handwritten PDF pages.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <Cpu size={22} style={{ color: "#a855f7" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>In-Memory LRU RAM &amp; Brotli Booster</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Dedicated 500 MB in-memory RAM cache pool delivering microsecond document streaming with dual Brotli &amp; Gzip compression for 25% extra bandwidth savings.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <Database size={22} style={{ color: "#38bdf8" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>Distributed Multi-Worker Vault &amp; Zero-Loss Archiving</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    High-speed parallel multi-worker streaming engine with automated snapshot recovery, ensuring accident-proof note preservation and zero-loss cloud archiving.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <ShieldCheck size={22} style={{ color: "#10b981" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>Brevo SMTP &amp; Zero-Threat Security Shield</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Cryptographic 6-digit email OTP verification, 10-round bcrypt salted encryption, and multi-tiered DDoS protection for 100% student data safety.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <Zap size={22} style={{ color: "#f59e0b" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>Real-Time Cloud Sync &amp; Fast Ingest</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    Snappy real-time cloud ingest &amp; SHA-256 deduplication for instant study material publishing.
                  </p>
                </div>

                <div className="vault-benefit-card">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                    <Lock size={22} style={{ color: "#ec4899" }} />
                    <strong style={{ fontSize: "0.95rem", color: "#fff" }}>100% Autonomous &amp; Zero Data Sharing</strong>
                  </div>
                  <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", lineHeight: 1.5, margin: 0 }}>
                    This platform operates completely autonomously with zero human intervention. All student data, credentials, and activity logs are strictly private and will never be shared, sold, or tracked.
                  </p>
                </div>
              </div>
            </div>

            {/* Sample Locked Vault Teaser Cards */}
            <div className="visitor-preview-section">
              <div className="visitor-preview-heading">
                <h4 className="visitor-preview-title">Inside your study library</h4>
                <button className="visitor-preview-signup" onClick={() => openAuth("signup")}>
                  Create free account <ArrowRight size={15} />
                </button>
              </div>

              <div className="tech-hud-grid visitor-material-grid">
                {notes.length ? notes.slice(0, 6).map((item) => {
                  const sizeStr = item.size || formatFileSize(item.compressedSize || item.fileSize || 1048576);
                  return (
                    <div
                      key={item.id || item.title}
                      style={{
                        background: "var(--bg-glass-card)",
                        border: "1px dashed rgba(255, 255, 255, 0.15)",
                        borderRadius: "var(--radius-md)",
                        padding: "18px",
                        opacity: 0.9,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "10px" }}>
                        <span className="tech-pill branch">{item.branch || "All Branches"}</span>
                        <span style={{ fontSize: "0.75rem", color: "#f87171", display: "flex", alignItems: "center", gap: "4px", fontWeight: 600 }}>
                          <Lock size={12} /> Locked
                        </span>
                      </div>
                      <h4 style={{ fontSize: "0.95rem", fontWeight: 700, color: "#fff", marginBottom: "4px" }}>{item.title}</h4>
                      <p style={{ fontSize: "0.78rem", color: "var(--accent-cyan)", marginBottom: "14px" }}>{item.subject || item.course || "Study Material"}</p>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid rgba(255, 255, 255, 0.05)", paddingTop: "10px" }}>
                        <span style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}>{sizeStr} • Verified</span>
                        <button
                          className="btn-secondary"
                          style={{ fontSize: "0.75rem", padding: "6px 14px", fontWeight: 600 }}
                          onClick={() => openAuth("signin")}
                        >
                          ⚡ Unlock
                        </button>
                      </div>
                    </div>
                  );
                }) : (
                  <>
                    <article className="visitor-preview-card">
                      <span className="visitor-preview-icon"><BookOpen size={20} /></span>
                      <span className="visitor-preview-label">STUDENT LIBRARY</span>
                      <h4>Shared course notes</h4>
                      <p>Find class notes by subject and branch, then preview or download materials shared by students.</p>
                      <button onClick={() => openAuth("signup")}>Explore the library <ArrowRight size={14} /></button>
                    </article>
                    <article className="visitor-preview-card">
                      <span className="visitor-preview-icon"><FileText size={20} /></span>
                      <span className="visitor-preview-label">EXAM PREP</span>
                      <h4>Past question papers</h4>
                      <p>Browse previous papers alongside your course resources and prepare with more confidence.</p>
                      <button onClick={() => openAuth("signup")}>Get started <ArrowRight size={14} /></button>
                    </article>
                    <article className="visitor-preview-card">
                      <span className="visitor-preview-icon"><Sparkles size={20} /></span>
                      <span className="visitor-preview-label">BUILT-IN TOOLS</span>
                      <h4>Study in one place</h4>
                      <p>Use the PDF reader and study tools together with the materials you need for class.</p>
                      <button onClick={() => openAuth("signup")}>See study tools <ArrowRight size={14} /></button>
                    </article>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Header: Student Command Center (Logged-In) or Hero Banner (Guest) */}
            {currentUser ? (
              <StudentCommandCenter
                currentUser={currentUser}
                notes={notes}
                onOpenSwipeToRevise={() => setIsSwipeToReviseOpen(true)}
                onOpenAirDrop={() => {
                  setAirdropTargetNote(null);
                  setAirdropInitialMode("qr");
                  setIsAirdropOpen(true);
                }}
                onOpenPreview={(note, page = 1) => {
                  setPreviewInitialPage(page);
                  setPreviewNote(note);
                }}
                onOpenAiStudyPod={(targetTab = "chat", note = null) => {
                  setHomeAiPodNote(note && note.id ? note : null);
                  setHomeAiPodInitialTab(targetTab || "chat");
                  setIsHomeAiPodOpen(true);
                }}
                onOpenUpload={() => setIsUploadOpen(true)}
                onOpenScratchpad={() => setIsScratchpadOpen(true)}
                onBrowseMaterials={() => {
                  document.getElementById("study-materials")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                }}
              />
            ) : (
              <HeroBanner
                totalNotes={notes.length}
                currentUser={currentUser}
                onBrowsePapers={() => setSelectedCourse("Question Papers")}
                onOpenSwipeToRevise={() => setIsSwipeToReviseOpen(true)}
                onOpenAiStudy={() => {
                  setHomeAiPodNote(null);
                  setHomeAiPodInitialTab("chat");
                  setIsHomeAiPodOpen(true);
                }}
                onOpenUpload={() => {
                  if (!currentUser) {
                    openAuth("signup");
                  } else {
                    setIsUploadOpen(true);
                  }
                }}
              />
            )}

            {/* Filter Bar (With Dynamic Custom Branches & View Switcher) */}
            <CategoryFilter
              selectedCourse={selectedCourse}
              setSelectedCourse={setSelectedCourse}
              selectedYear={selectedYear}
              setSelectedYear={(nextYr) => {
                if (isYearLockedForStudent) return;
                setSelectedYear(nextYr);
              }}
              isYearLockedForStudent={isYearLockedForStudent}
              selectedBranch={selectedBranch}
              setSelectedBranch={setSelectedBranch}
              availableSubjects={availableSubjects}
              selectedSubject={selectedSubject}
              setSelectedSubject={setSelectedSubject}
              onSaveSubjectOfflinePack={handleSaveSubjectOfflinePack}
              savingOfflinePack={savingOfflinePack}
              selectionMode={selectionMode}
              onToggleSelectionMode={() => {
                setSelectionMode((prev) => {
                  if (prev) setSelectedNoteIds(new Set());
                  return !prev;
                });
              }}
              branches={branches}
              totalCount={sortedNotes.length}
              viewMode={viewMode}
              setViewMode={setViewMode}
              sortBy={sortBy}
              setSortBy={setSortBy}
              showOnlyOffline={showOnlyOffline}
              setShowOnlyOffline={setShowOnlyOffline}
              offlineCount={offlineNotesCount}
              showOnlyBookmarked={showOnlyBookmarked}
              setShowOnlyBookmarked={setShowOnlyBookmarked}
              bookmarkedCount={bookmarkedNoteIds.size}
              hideRevisedNotes={hideRevisedNotes}
              setHideRevisedNotes={setHideRevisedNotes}
              revisedCount={revisedNoteIds.size}
              searchTerm={searchTerm}
              setSearchTerm={setSearchTerm}
              onOpenCircleSearch={() => {
                if (!currentUser) {
                  openAuth("signin");
                  return;
                }
                setIsScreenPencilActive(true);
              }}
              onOpenAiStudyPod={(targetTab = "chat", note = null) => {
                if (!currentUser) {
                  openAuth("signin");
                  return;
                }
                setHomeAiPodNote(note && note.id ? note : null);
                setHomeAiPodInitialTab(typeof targetTab === "string" ? targetTab : "chat");
                setIsHomeAiPodOpen(true);
              }}
            />

            {/* Notes View (Grid or Compact List with Instant Shimmer Skeletons) */}
            {loading ? (
              viewMode === "grid" ? (
                <div className="notes-grid" aria-busy="true" aria-label="Loading study notes">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div key={idx} className="note-skeleton-card">
                      <div className="skeleton-row-badges">
                        <span className="skeleton-block skeleton-pill" />
                        <span className="skeleton-block skeleton-pill short" />
                      </div>
                      <div className="skeleton-block skeleton-title" />
                      <div className="skeleton-block skeleton-title half" />
                      <div className="skeleton-block skeleton-subject" />
                      <div className="skeleton-specs-box">
                        <span className="skeleton-block skeleton-spec" />
                        <span className="skeleton-block skeleton-spec" />
                        <span className="skeleton-block skeleton-spec" />
                      </div>
                      <div className="skeleton-actions-row">
                        <span className="skeleton-block skeleton-btn" />
                        <span className="skeleton-block skeleton-btn" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="note-skeleton-table" aria-busy="true">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="note-skeleton-table-row">
                      <span className="skeleton-block skeleton-title" style={{ width: "44%" }} />
                      <span className="skeleton-block skeleton-pill" style={{ width: "20%" }} />
                      <span className="skeleton-block skeleton-pill short" style={{ width: "12%" }} />
                    </div>
                  ))}
                </div>
              )
            ) : sortedNotes.length > 0 ? (
              <>
                {viewMode === "grid" ? (
                  <div className="notes-grid">
                    {displayedNotes.map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        onPreview={handleGuardedPreviewNote}
                        currentUser={currentUser}
                        allowNotesDownload={allowNotesDownload}
                        downloadDisabledReason={downloadDisabledReason}
                        onToggleNoteDownload={handleQuickToggleNoteDownload}
                        onRequireAuth={openAuth}
                        onFilterBranch={handleCardFilterBranch}
                        onFilterCourse={handleCardFilterCourse}
                        onFilterSubject={handleCardFilterSubject}
                        selectionMode={selectionMode}
                        isSelected={selectedNoteIds.has(String(note.id))}
                        onToggleSelect={handleToggleSelectNote}
                      />
                    ))}
                  </div>
                ) : (
                  /* Compact Table / List View */
                  <div className="notes-table-shell" style={{ border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-md)", overflowX: "auto", background: "var(--bg-glass-card)" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                      <thead>
                        <tr className="notes-table-header" style={{ textAlign: "left" }}>
                          <th style={{ padding: "12px 16px" }}>Material Title & Subject</th>
                          <th style={{ padding: "12px 16px" }}>Program & Branch</th>
                          <th style={{ padding: "12px 16px" }}>File Size</th>
                          <th style={{ padding: "12px 16px" }}>Downloads</th>
                          <th style={{ padding: "12px 16px", textAlign: "right" }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedNotes.map((note) => (
                          <tr key={note.id} style={{ borderTop: "1px solid var(--border-subtle)" }}>
                            <td style={{ padding: "12px 16px", color: "var(--text-main)", fontWeight: 600 }}>
                              <div>{note.title}</div>
                              <div style={{ fontSize: "0.75rem", color: "#087c70", fontWeight: 500 }}>{note.subject}</div>
                            </td>
                            <td style={{ padding: "12px 16px" }}>
                              <span className="tech-pill branch">{note.branch}</span> {note.course || "B.Tech"} • {note.year || note.semester || "All"}
                            </td>
                            <td style={{ padding: "12px 16px", color: "var(--text-dim)" }}>
                              {formatFileSize(note.compressedSize || note.fileSize)}
                              {note.savingsPercent > 0 && <span style={{ color: "#34d399", fontSize: "0.72rem", marginLeft: "6px" }}>(-{note.savingsPercent}%)</span>}
                            </td>
                            <td style={{ padding: "12px 16px", color: "var(--text-dim)" }}>
                              {note.downloadsCount || 0}
                            </td>
                            <td style={{ padding: "12px 16px", textAlign: "right" }}>
                              <div style={{ display: "inline-flex", gap: "6px", alignItems: "center" }}>
                                {isAdminUser && (
                                  <button
                                    onClick={() => handleQuickToggleNoteDownload(note)}
                                    style={{
                                      padding: "5px 9px",
                                      fontSize: "0.74rem",
                                      fontWeight: 700,
                                      borderRadius: "var(--radius-sm)",
                                      border: (note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "1px solid rgba(239, 68, 68, 0.45)" : "1px solid rgba(52, 211, 153, 0.45)",
                                      background: (note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "rgba(239, 68, 68, 0.18)" : "rgba(52, 211, 153, 0.15)",
                                      color: (note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "#fca5a5" : "#6ee7b7",
                                      cursor: "pointer",
                                      transition: "all 0.15s ease",
                                    }}
                                    title={(note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "Admin: Downloads Locked. Click to Enable." : "Admin: Downloads Active. Click to Lock."}
                                  >
                                    {(note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "🔒 Locked" : "🟢 Active"}
                                  </button>
                                )}
                                <button
                                  onClick={() => handleTableDownload(note)}
                                  className="btn-card-download"
                                  disabled={Boolean(tableDownloads[note.id])}
                                  style={{
                                    padding: "6px 12px",
                                    fontSize: "0.78rem",
                                    opacity: (((!allowNotesDownload || allowNotesDownload === "false") && !currentUser?.canDownloadNotes) || note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? 0.75 : 1,
                                    cursor: "pointer",
                                    background: (((!allowNotesDownload || allowNotesDownload === "false") && !currentUser?.canDownloadNotes) || note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "rgba(239, 68, 68, 0.15)" : undefined,
                                    borderColor: (((!allowNotesDownload || allowNotesDownload === "false") && !currentUser?.canDownloadNotes) || note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "rgba(239, 68, 68, 0.4)" : undefined,
                                    color: (((!allowNotesDownload || allowNotesDownload === "false") && !currentUser?.canDownloadNotes) || note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "#fca5a5" : undefined,
                                  }}
                                  title={(((!allowNotesDownload || allowNotesDownload === "false") && !currentUser?.canDownloadNotes) || note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? ((note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "Downloads disabled for this note. Online Reader active." : "Downloads paused by administrator. Online Reader active.") : "Download Document"}
                                >
                                  {(((!allowNotesDownload || allowNotesDownload === "false") && !currentUser?.canDownloadNotes) || note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? (
                                    (note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0") ? "🔒 Disabled" : "🔒 Paused"
                                  ) : tableDownloads[note.id] ? (
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                                      <div className="spinner" style={{ width: "11px", height: "11px" }}></div>
                                      <span>{tableDownloads[note.id].percent}%</span>
                                    </span>
                                  ) : (
                                    "⚡ Download"
                                  )}
                                </button>
                                <button
                                  className="btn-card-preview"
                                  style={{ width: "32px", height: "32px" }}
                                  onClick={() => handleGuardedPreviewNote(note)}
                                  title="Preview Document"
                                >
                                  👁️
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Progressive Scroll Pagination + Load More / Collapse Controls (Zero 1000-node DOM freeze) */}
                {sortedNotes.length > NOTES_PAGE_SIZE && (
                  <div ref={loadMoreSentinelRef} className="notes-pagination-footer">
                    <div className="notes-pagination-meta">
                      <span>
                        Showing <strong>{displayedNotes.length}</strong> of <strong>{sortedNotes.length}</strong> study materials
                      </span>
                      <div className="notes-pagination-bar">
                        <div
                          className="notes-pagination-fill"
                          style={{ width: `${Math.min(100, Math.round((displayedNotes.length / sortedNotes.length) * 100))}%` }}
                        />
                      </div>
                    </div>
                    <div className="notes-pagination-actions">
                      {displayedNotes.length < sortedNotes.length && (
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: "10px 22px", fontSize: "0.88rem", fontWeight: 700 }}
                          onClick={() => {
                            setAutoPaginatePaused(false);
                            setVisibleNotesCount((prev) => Math.min(sortedNotes.length, prev + NOTES_PAGE_SIZE));
                          }}
                        >
                          <span>Load More Notes</span>
                          <ChevronDown size={16} />
                        </button>
                      )}
                      {displayedNotes.length > NOTES_PAGE_SIZE && (
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: "10px 18px", fontSize: "0.84rem", fontWeight: 600 }}
                          onClick={() => {
                            setAutoPaginatePaused(true);
                            setVisibleNotesCount(NOTES_PAGE_SIZE);
                            requestAnimationFrame(() => {
                              document.getElementById("study-materials")?.scrollIntoView({ behavior: "smooth", block: "start" });
                            });
                          }}
                        >
                          <span>Collapse to {NOTES_PAGE_SIZE}</span>
                          <ChevronUp size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="search-rescue-hub arcade-paper-card">
                <div className="rescue-hub-badge">
                  <Sparkles size={14} color="#0284c7" />
                  <span>Smart Academic Rescue</span>
                </div>

                <h3 className="rescue-hub-title font-arcade-display">
                  {showOnlyOffline
                    ? "No notes saved in offline storage yet"
                    : showOnlyBookmarked
                    ? "No bookmarked notes saved yet"
                    : searchTerm
                    ? `No notes found matching "${searchTerm}"`
                    : `No study notes found in ${selectedBranch || "this category"} (${selectedYear}) yet`}
                </h3>
                <p className="rescue-hub-desc">
                  {showOnlyOffline
                    ? "Click the download or pin button on any note while online to keep it cached for 100% offline reading without internet."
                    : showOnlyBookmarked
                    ? "Tap the ⭐ Save button on any note card to add it to your personal Exam Favorites."
                    : "Don't leave empty-handed! Free Study Material connects you to 4 instant pathways right now:"}
                </p>

                <div className="rescue-actions-grid">
                  {/* 1. Instant AI 1-Page Cheat Sheet */}
                  <div className="rescue-card rescue-ai">
                    <div className="rescue-card-icon" style={{ background: "rgba(139, 92, 246, 0.12)", color: "#7c3aed" }}>
                      <Sparkles size={22} />
                    </div>
                    <div className="rescue-card-body">
                      <strong>Instant AI 1-Page Cheat Sheet</strong>
                      <p>Generate high-yield exam points, key formulas and definitions with Gemini AI immediately.</p>
                      <button
                        type="button"
                        className="btn-rescue btn-rescue-ai"
                        onClick={() => {
                          playPop();
                          const targetTopic = searchTerm || selectedBranch || "Exam Topics";
                          window.dispatchEvent(
                            new CustomEvent("open_ai_study_pod", {
                              detail: {
                                note: {
                                  id: "ai-rescue-" + Date.now(),
                                  title: `Cheat Sheet: ${targetTopic}`,
                                  subject: selectedBranch || "University Exam",
                                },
                                tab: "chat",
                                initialQuery: `Give me a comprehensive 1-page high-yield exam revision sheet for "${targetTopic}" with core concepts, formulas, diagrams overview, and top 3 university exam questions with answers.`,
                              },
                            })
                          );
                        }}
                      >
                        <Sparkles size={14} />
                        <span>Generate with AI</span>
                      </button>
                    </div>
                  </div>

                  {/* 2. Ask Classmates in Student Chat */}
                  <div className="rescue-card rescue-chat">
                    <div className="rescue-card-icon" style={{ background: "rgba(99, 102, 241, 0.12)", color: "#4f46e5" }}>
                      <MessageSquare size={22} />
                    </div>
                    <div className="rescue-card-body">
                      <strong>Ask Peers in Campus Chat</strong>
                      <p>Drop a note request in the live student chat hub so classmates or seniors can share their PDFs.</p>
                      <button
                        type="button"
                        className="btn-rescue btn-rescue-chat"
                        onClick={() => {
                          playPop();
                          setIsChatOpen(true);
                          setTimeout(() => {
                            window.dispatchEvent(
                              new CustomEvent("prefill_student_chat_request", {
                                detail: { topic: searchTerm || selectedBranch || "Subject Notes" },
                              })
                            );
                          }, 250);
                        }}
                      >
                        <MessageSquare size={14} />
                        <span>Ask in Student Chat</span>
                      </button>
                    </div>
                  </div>

                  {/* 3. Official Help Desk Note Request */}
                  <div className="rescue-card rescue-help">
                    <div className="rescue-card-icon" style={{ background: "rgba(16, 185, 129, 0.12)", color: "#059669" }}>
                      <HelpCircle size={22} />
                    </div>
                    <div className="rescue-card-body">
                      <strong>Request via Help Desk</strong>
                      <p>Submit an official note request ticket to our faculty coordinators and syllabus team.</p>
                      <button
                        type="button"
                        className="btn-rescue btn-rescue-help"
                        onClick={() => {
                          playPop();
                          setIsHelpOpen(true);
                        }}
                      >
                        <HelpCircle size={14} />
                        <span>Submit to Help Desk</span>
                      </button>
                    </div>
                  </div>

                  {/* 4. Upload & Earn Contributor Badge */}
                  <div className="rescue-card rescue-upload">
                    <div className="rescue-card-icon" style={{ background: "rgba(2, 132, 199, 0.12)", color: "#0284c7" }}>
                      <UploadCloud size={22} />
                    </div>
                    <div className="rescue-card-body">
                      <strong>Have Notes for This?</strong>
                      <p>Upload your lecture notes or solved PYQs to earn the "Top Campus Contributor" badge!</p>
                      <button
                        type="button"
                        className="btn-rescue btn-rescue-upload"
                        onClick={() => {
                          playPop();
                          setIsUploadOpen(true);
                        }}
                      >
                        <UploadCloud size={14} />
                        <span>Upload &amp; Earn Badge</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* ✈️ Placement #4: Pre-Footer 3D Isometric Telegram Showcase Card (Signed-in Users Only) */}
      {Boolean(currentUser) && <TelegramPreFooterBento totalNotes={notes.length} />}

      {/* Footer */}
      <footer
        className="app-footer arcade-footer"
        style={{
          borderTop: "1px solid var(--border-subtle)",
          padding: "24px",
          textAlign: "center",
          fontSize: "0.8rem",
        }}
      >
        <div style={{ maxWidth: "1380px", margin: "0 auto", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "14px" }}>
          <div>
            <strong>{SITE_VAULT_NAME}</strong> • Domain: <strong>{getClientDomain()}</strong>{" "}
            <span className="arcade-hand" style={{ fontSize: "1.05rem", color: "#3b4cca", marginLeft: "8px" }}>
              Padhai bhi, progress bhi. ✦
            </span>
          </div>

          {Boolean(currentUser) && <TelegramFooterCluster />}

          <div>
            100% Free Lifetime Academic Cloud • High-Speed Distributed Storage
          </div>
        </div>
      </footer>

      {/* Modals & Overlays - Ultra-Fast Lazy Loaded */}
      <React.Suspense fallback={null}>
        {isScratchpadOpen && (
          <ModalErrorBoundary onClose={() => setIsScratchpadOpen(false)}>
            <StickyScratchpadDrawer
              isOpen={isScratchpadOpen}
              onClose={() => setIsScratchpadOpen(false)}
            />
          </ModalErrorBoundary>
        )}
        {isUploadOpen && (
          <UploadModal
            isOpen={isUploadOpen}
            initialPrefill={uploadPrefill}
            onClose={() => {
              setIsUploadOpen(false);
              setUploadPrefill(null);
            }}
            onUploadQueued={handleUploadQueued}
            existingBranches={branches}
          />
        )}

        {previewNote && (
          <ModalErrorBoundary
            key={`preview-boundary-${previewNote.id || "note"}`}
            onClose={() => {
              setPreviewNote(null);
              setPreviewInitialPage(1);
            }}
            fallbackRender={({ close }) => (
              <OfflinePdfFallbackViewer note={previewNote} onClose={close} />
            )}
          >
            <PreviewModal
              note={previewNote}
              onClose={() => {
                setPreviewNote(null);
                setPreviewInitialPage(1);
              }}
              currentUser={currentUser}
              allowNotesDownload={allowNotesDownload}
              downloadDisabledReason={downloadDisabledReason}
              initialPage={previewInitialPage || previewNote?._initialPage || 1}
              onOpenAuth={(mode) => {
                setPreviewNote(null);
                setPreviewInitialPage(1);
                openAuth(mode || "signin", true);
              }}
              onOpenChat={() => {
                if (!currentUser) {
                  openAuth("signin");
                } else {
                  setIsChatOpen(true);
                }
              }}
              onOpenHelp={() => setIsHelpOpen(true)}
            />
          </ModalErrorBoundary>
        )}

        {isNoticeBoardOpen && (
          <NoticeBoardModal
            isOpen={isNoticeBoardOpen}
            onClose={() => setIsNoticeBoardOpen(false)}
            currentUser={currentUser}
            onOpenNote={handleOpenNoteFromNotice}
            onOpenAuth={(mode) => {
              setIsNoticeBoardOpen(false);
              openAuth(mode || "signup");
            }}
          />
        )}

        {isAuthOpen && (
          <AuthModal
            isOpen={isAuthOpen}
            currentUser={currentUser}
            onClose={() => setIsAuthOpen(false)}
            initialTab={authInitialTab}
            isMaintenanceMode={Boolean(maintenanceState?.active)}
            onAuthSuccess={(user) => {
              setAutoLogoutNotice(null);
              setCurrentUser(user);
              currentUserRef.current = user;
              setIsAuthOpen(false);
              const userYr = String(user?.year || "").trim();
              if (VALID_STUDY_YEARS.includes(userYr)) {
                setSelectedYear(userYr);
                setSelectedSubject("All Subjects");
              }
              safeStorage.setItem("vault_last_active", String(Date.now()));
              try {
                const cleanUrl = new URL(window.location.href);
                cleanUrl.searchParams.delete("auth");
                window.history.replaceState({}, document.title, cleanUrl.pathname + (cleanUrl.search ? cleanUrl.search : ""));
              } catch (_) {}
              fetchNotes(user);

              // ⚡ Auto-Resume: If guest clicked Read/Download on a note before signing in, open it immediately!
              setPublicNoteLanding(null);
              setIsResolvingDeepNote(false);
              const pending = pendingNoteActionRef.current;
              if (pending && pending.note) {
                pendingNoteActionRef.current = null;
                if (pending.initialPage && pending.initialPage > 1) {
                  setPreviewInitialPage(pending.initialPage);
                }
                setPreviewNote(
                  pending.initialPage && pending.initialPage > 1
                    ? { ...pending.note, _initialPage: pending.initialPage }
                    : pending.note
                );
              }
            }}
          />
        )}

        {isProfileOpen && (
          <ProfileModal
            isOpen={isProfileOpen}
            initialTab={profileInitialTab}
            onClose={() => {
              setIsProfileOpen(false);
              setProfileInitialTab("profile");
            }}
            currentUser={currentUser}
            onProfileUpdated={(updated) => {
              const prevYr = String(currentUser?.year || "").trim();
              const nextYr = String(updated?.year || "").trim();
              setCurrentUser(updated);
              if (VALID_STUDY_YEARS.includes(nextYr) && nextYr !== prevYr) {
                setSelectedYear(nextYr);
                setSelectedSubject("All Subjects");
              }
            }}
          />
        )}

        {isChatOpen && (
          <ModalErrorBoundary onClose={() => setIsChatOpen(false)}>
            <StudentChatModal
              isOpen={isChatOpen}
              onClose={() => setIsChatOpen(false)}
              currentUser={currentUser}
              onPreviewNote={(note) => setPreviewNote(note)}
              onOpenAuth={(mode) => openAuth(mode || "signin")}
            />
          </ModalErrorBoundary>
        )}

        {/* Collaborative Live Study Pod with Real-time Canvas & PDF Sync */}
        {isStudyPodOpen && (
          <ModalErrorBoundary
            onClose={() => {
              setIsStudyPodOpen(false);
              setStudyPodNote(null);
            }}
          >
            <StudyPodModal
              isOpen={isStudyPodOpen}
              onClose={() => {
                setIsStudyPodOpen(false);
                setStudyPodNote(null);
              }}
              currentUser={currentUser}
              note={studyPodNote}
              initialRoomCode={studyPodRoomCode}
            />
          </ModalErrorBoundary>
        )}

        {/* ⚡ Campus AirDrop Modal (Direct P2P Offline Note Transfer via 1-Tap QR Mesh) */}
        {isAirdropOpen && (
          <ModalErrorBoundary
            onClose={() => {
              setIsAirdropOpen(false);
              setAirdropTargetNote(null);
            }}
          >
            <CampusAirdropModal
              initialMode={airdropInitialMode}
              isOpen={isAirdropOpen}
              onClose={() => {
                setIsAirdropOpen(false);
                setAirdropTargetNote(null);
              }}
              currentNote={airdropTargetNote}
              onNoteReceived={(receivedData) => {
                if (receivedData?.noteId) {
                  setIsAirdropOpen(false);
                  const found = notes.find((n) => n.id === receivedData.noteId);
                  if (found) {
                    setPreviewNote(found);
                  }
                }
              }}
            />
          </ModalErrorBoundary>
        )}

        {/* 🃏 Swipe-to-Revise / Study Tinder Dopamine Flashcards */}
        {isSwipeToReviseOpen && (
          <ModalErrorBoundary onClose={() => setIsSwipeToReviseOpen(false)}>
            <SwipeToReviseModal
              isOpen={isSwipeToReviseOpen}
              onClose={() => setIsSwipeToReviseOpen(false)}
            />
          </ModalErrorBoundary>
        )}

        {/* 🌟 AI Study Modal (Instant 3D Flashcards, Structured Summary & Global Note Filter) */}
        {isHomeAiPodOpen && currentUser && (
          <ModalErrorBoundary
            onClose={() => {
              setIsHomeAiPodOpen(false);
              setHomeAiPodNote(null);
            }}
          >
            <AiStudyPodModal
              isOpen={isHomeAiPodOpen}
              onClose={() => {
                setIsHomeAiPodOpen(false);
                setHomeAiPodNote(null);
              }}
              noteId={homeAiPodNote?.id}
              noteTitle={homeAiPodNote?.title}
              subject={homeAiPodNote?.subject}
              context={homeAiPodNote?.ocrText || ""}
              allNotes={notes}
              isHomePage={true}
              initialTab={homeAiPodInitialTab}
              onOpenCircleSearch={() => {
                setIsHomeAiPodOpen(false);
                setIsScreenPencilActive(true);
              }}
              onOpenNote={(note) => {
                setIsHomeAiPodOpen(false);
                setPreviewNote(note);
              }}
            />
          </ModalErrorBoundary>
        )}

        {/* ⭕ Circle to Search & Visual AI Modal (Interactive Question & Diagram Solver) */}
        {isCircleSearchOpen && currentUser && (
          <ModalErrorBoundary
            onClose={() => {
              setIsCircleSearchOpen(false);
              setCircleSearchData(null);
            }}
          >
            <CircleSearchModal
              isOpen={isCircleSearchOpen}
              onClose={() => {
                setIsCircleSearchOpen(false);
                setCircleSearchData(null);
              }}
              circleData={circleSearchData}
              allNotes={notes}
              onRedrawWithPencil={() => {
                setIsCircleSearchOpen(false);
                setIsScreenPencilActive(true);
              }}
              onOpenNote={(targetNote) => {
                setIsCircleSearchOpen(false);
                setPreviewNote(targetNote);
              }}
            />
          </ModalErrorBoundary>
        )}

        {/* Hybrid Smart Help & Support Center Modal */}
        {isHelpOpen && (
          <HelpCenterModal
            isOpen={isHelpOpen}
            onClose={() => setIsHelpOpen(false)}
            currentUser={currentUser}
            securityDetention={securityDetention}
          />
        )}


      </React.Suspense>

      {/* 🛸 4 Movable 3D Floating Action Widgets — Desktop: always expanded; Mobile: collapsible Glass FAB above Bottom Nav */}
      {!previewNote && !zenMode && isMobileViewport && (
        <button
          type="button"
          onClick={() => setFloatingDockExpanded((v) => !v)}
          title={floatingDockExpanded ? "Collapse Study Tools" : "Expand Study Tools (AI, Circle Search, Chat, Help)"}
          style={{
            position: "fixed",
            bottom: "74px",
            right: "14px",
            zIndex: 1060,
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            padding: "9px 14px",
            borderRadius: "999px",
            border: "1px solid rgba(196, 181, 253, 0.55)",
            background: floatingDockExpanded
              ? "rgba(15, 23, 42, 0.92)"
              : "linear-gradient(135deg, #7c3aed 0%, #2563eb 100%)",
            backdropFilter: "blur(10px)",
            color: "#ffffff",
            fontSize: "0.75rem",
            fontWeight: 800,
            boxShadow: "0 8px 24px rgba(124, 58, 237, 0.45)",
            cursor: "pointer",
          }}
        >
          <Sparkles size={14} />
          <span>{floatingDockExpanded ? "Close Tools" : "Study Tools"}</span>
        </button>
      )}

      {!previewNote && !zenMode && (!isMobileViewport || floatingDockExpanded) && (
        <>
          {/* 1. ✨ AI Study (Movable 3D Cyberpunk Violet-Magenta) */}
          <Movable3DFloatingWidget
            id="ai"
            animIndex={2}
            defaultPos={{
              bottom: isMobileViewport ? (activeJob ? 344 : 292) : (activeJob ? 248 : 192),
              right: 16,
            }}
            onClick={() => {
              if (!currentUser) {
                openAuth("signin");
                return;
              }
              setHomeAiPodNote(previewNote || null);
              setHomeAiPodInitialTab("chat");
              setIsHomeAiPodOpen(true);
            }}
            title="Open AI Study Chatbox, 3D Flashcards & Summary"
            icon={<Sparkles size={17} color="#ffffff" style={{ filter: "drop-shadow(0 0 6px rgba(255,255,255,0.9))" }} />}
            label="AI Study"
            bgGradient="linear-gradient(135deg, #7c3aed 0%, #a855f7 50%, #ec4899 100%)"
            glowColor="rgba(168, 85, 247, 0.5)"
            borderGradient="rgba(244, 114, 182, 0.55)"
          />

          {/* 2. ⭕ Circle Search (Movable 3D Gemini Galaxy AI: Indigo, Cyan & Emerald Mint) */}
          <Movable3DFloatingWidget
            id="circle"
            animIndex={3}
            defaultPos={{
              bottom: isMobileViewport ? (activeJob ? 290 : 238) : (activeJob ? 192 : 136),
              right: 16,
            }}
            onClick={() => {
              if (!currentUser) {
                openAuth("signin");
                return;
              }
              setIsScreenPencilActive(true);
            }}
            title="Pencil & Circle Search: Draw any shape with Pencil to get instant AI search"
            icon={<GeminiIcon size={18} withRing ringColor="#ffffff" color="#ffffff" />}
            label="Circle Search"
            bgGradient="linear-gradient(135deg, #4f46e5 0%, #06b6d4 50%, #10b981 100%)"
            glowColor="rgba(6, 182, 212, 0.55)"
            borderGradient="rgba(165, 243, 252, 0.65)"
          />

          {/* 3. 💬 Chat (Movable 3D Sapphire Ocean & Indigo) */}
          {!isChatOpen && (
            <Movable3DFloatingWidget
              id="chat"
              animIndex={4}
              defaultPos={{
                bottom: isMobileViewport ? (activeJob ? 236 : 184) : (activeJob ? 136 : 80),
                right: 16,
              }}
              onClick={() => {
                if (!currentUser) {
                  openAuth("signin");
                } else {
                  setIsChatOpen(true);
                }
              }}
              title="Open Live Student Chat Hub & Study Pods"
              icon={<MessageSquare size={17} color="#ffffff" style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.4))" }} />}
              label="Chat"
              bgGradient="linear-gradient(135deg, #0284c7 0%, #2563eb 50%, #4f46e5 100%)"
              glowColor="rgba(37, 99, 235, 0.52)"
              borderGradient="rgba(147, 197, 253, 0.55)"
              badge={
                <span
                  style={{
                    position: "absolute",
                    top: "-3px",
                    right: "-3px",
                    width: "8px",
                    height: "8px",
                    borderRadius: "50%",
                    background: "#10b981",
                    boxShadow: "0 0 7px #10b981",
                  }}
                />
              }
            />
          )}

          {/* 4. ❓ Need Help? (Movable 3D Sunset Amber Glow) */}
          <Movable3DFloatingWidget
            id="help"
            animIndex={1}
            defaultPos={{
              bottom: isMobileViewport ? (activeJob ? 182 : 130) : (activeJob ? 80 : 24),
              right: 16,
            }}
            onClick={() => setIsHelpOpen(true)}
            title="Need Help? Instant FAQs, Request Missing Notes & 2-Way Admin Support"
            icon={<HelpCircle size={18} color="#ffffff" style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,0.4))" }} />}
            label="Need Help?"
            bgGradient="linear-gradient(135deg, #f59e0b 0%, #ea580c 50%, #dc2626 100%)"
            glowColor="rgba(234, 88, 12, 0.48)"
            borderGradient="rgba(254, 215, 170, 0.55)"
            badge={<span style={{ position: "absolute", top: "-2px", right: "-2px", width: "7px", height: "7px", borderRadius: "50%", background: "#ffffff", boxShadow: "0 0 8px #ffffff" }} />}
          />
        </>
      )}

      {/* ☑️ Sticky Multi-Note Selection Action Bar */}
      {selectionMode && (
        <div
          style={{
            position: "fixed",
            bottom: isMobileViewport ? "72px" : "18px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1120,
            display: "flex",
            alignItems: "center",
            gap: "8px",
            flexWrap: "wrap",
            padding: "9px 14px",
            borderRadius: "14px",
            background: "#0f172a",
            color: "#ffffff",
            border: "1px solid rgba(129, 140, 248, 0.5)",
            boxShadow: "0 12px 32px rgba(15, 23, 42, 0.4)",
            maxWidth: "94vw",
            fontSize: "0.75rem",
            fontWeight: 700,
          }}
        >
          <span>{selectedNoteIds.size} Selected</span>
          <button
            type="button"
            onClick={() => setSelectedNoteIds(new Set((displayedNotes || []).map((n) => String(n.id))))}
            style={{ padding: "4px 9px", borderRadius: "7px", border: "1px solid #475569", background: "#1e293b", color: "#e2e8f0", cursor: "pointer", fontSize: "0.72rem", fontWeight: 700 }}
          >
            Select Visible
          </button>
          <button
            type="button"
            disabled={selectedNoteIds.size === 0 || Boolean(savingOfflinePack?.active)}
            onClick={handleSaveSelectedOfflinePack}
            style={{ padding: "4px 10px", borderRadius: "7px", border: "none", background: "#4f46e5", color: "#ffffff", cursor: "pointer", fontSize: "0.72rem", fontWeight: 800, opacity: selectedNoteIds.size === 0 ? 0.5 : 1 }}
          >
            {savingOfflinePack?.active ? `Saving ${savingOfflinePack.current}/${savingOfflinePack.total}...` : "📥 Save Offline"}
          </button>
          <button
            type="button"
            disabled={selectedNoteIds.size === 0}
            onClick={handleShareSelectedNotes}
            style={{ padding: "4px 10px", borderRadius: "7px", border: "none", background: "#059669", color: "#ffffff", cursor: "pointer", fontSize: "0.72rem", fontWeight: 800, opacity: selectedNoteIds.size === 0 ? 0.5 : 1 }}
          >
            {selectedListCopied ? "✓ Copied List!" : "🔗 Share List"}
          </button>
          <button
            type="button"
            onClick={() => { setSelectionMode(false); setSelectedNoteIds(new Set()); }}
            style={{ padding: "4px 8px", borderRadius: "7px", border: "1px solid #475569", background: "transparent", color: "#cbd5e1", cursor: "pointer", fontSize: "0.72rem", fontWeight: 700 }}
          >
            ✕ Done
          </button>
        </div>
      )}

      {/* ⌨️ Keyboard Shortcuts HUD (? Key) */}
      <KeyboardShortcutsHud
        isOpen={isShortcutsHudOpen}
        onClose={() => setIsShortcutsHudOpen(false)}
        zenMode={zenMode}
        eyeComfort={eyeComfort}
        onToggleZen={() => setZenMode((v) => !v)}
        onToggleEyeComfort={toggleEyeComfort}
        onToggleTheme={toggleGlobalTheme}
        onToggleFullscreen={toggleFullscreenMode}
        onOpenGuide={() => setIsGuideOpen(true)}
      />

      {/* 🎓 Complete Student Guide / About Modal (G Key) */}
      <AboutGuideModal isOpen={isGuideOpen} onClose={() => setIsGuideOpen(false)} />

      {/* 👁️ Global Website Eye-Comfort Blue-Light Warm Filter */}
      {eyeComfort && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            pointerEvents: "none",
            background: "rgba(255, 178, 72, 0.14)",
            mixBlendMode: "multiply",
          }}
        />
      )}

      {/* Placement #5A: Respectful 7s Smart Post-Download Telegram Toast (Signed-in Users Only) */}
      {Boolean(currentUser) && <TelegramPostDownloadToast />}

      {/* ✏️ Global Live Screen Freehand Pencil Overlay (Lazy-loaded on demand!) */}
      {isScreenPencilActive && Boolean(currentUser) && (
        <React.Suspense fallback={null}>
          <ModalErrorBoundary onClose={() => setIsScreenPencilActive(false)}>
            <FreehandCircleOverlay
              isActive={isScreenPencilActive && Boolean(currentUser)}
              allNotes={notes}
              onCancel={() => setIsScreenPencilActive(false)}
              onOpenDirectModal={() => {
                setIsScreenPencilActive(false);
                setCircleSearchData(null);
                setIsCircleSearchOpen(true);
              }}
              onComplete={(data) => {
                setIsScreenPencilActive(false);
                setCircleSearchData(data);
                setIsCircleSearchOpen(true);
              }}
            />
          </ModalErrorBoundary>
        </React.Suspense>
      )}

      <QueueStatusPill
        activeJob={activeJob}
        onCompleted={handleQueueCompleted}
        onDismiss={() => setActiveJob(null)}
      />

      {/* 🔑 Non-blocking Post-Registration Passkey Consent Prompt (Student is ALREADY on Notes Page!) */}
      {passkeyPromptUser && (
        <div
          className="dark-modal-surface"
          style={{
            position: "fixed",
            bottom: "24px",
            right: "24px",
            maxWidth: "380px",
            width: "calc(100% - 48px)",
            background: "linear-gradient(135deg, rgba(15, 23, 42, 0.98), rgba(30, 41, 59, 0.98))",
            border: "1.5px solid rgba(56, 189, 248, 0.45)",
            borderRadius: "14px",
            padding: "16px 18px",
            boxShadow: "0 10px 30px rgba(0, 0, 0, 0.55), 0 0 20px rgba(56, 189, 248, 0.25)",
            zIndex: 9999,
            animation: "fadeIn 0.3s ease",
            backdropFilter: "blur(12px)",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "10px",
                background: "linear-gradient(135deg, rgba(6, 182, 212, 0.2), rgba(99, 102, 241, 0.25))",
                border: "1px solid rgba(56, 189, 248, 0.4)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Fingerprint size={22} color="#38bdf8" />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: "0.92rem", color: "#fff", marginBottom: "3px" }}>
                Enable 1-Click Biometric Login?
              </div>
              <div style={{ fontSize: "0.78rem", color: "var(--text-dim)", lineHeight: 1.4, marginBottom: "12px" }}>
                Welcome, <strong>{passkeyPromptUser.name || "Scholar"}</strong>! Would you like to activate Passkey on this device to sign in instantly next time with <strong>Fingerprint</strong> or <strong>Face ID</strong>?
              </div>
              {passkeyPromptSuccess ? (
                <div style={{ color: "#34d399", fontSize: "0.8rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "6px" }}>
                  <CheckCircle size={15} /> Passkey enrolled successfully!
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    type="button"
                    disabled={passkeyPromptLoading}
                    onClick={async () => {
                      try {
                        setPasskeyPromptLoading(true);
                        const { registerDevicePasskey } = await import("./utils/passkeyClient");
                        await registerDevicePasskey("", "registration");
                        localStorage.setItem("academic_vault_has_passkey", "true");
                        localStorage.setItem("academic_vault_login_pref", "passkey");
                        setPasskeyPromptSuccess(true);
                        setTimeout(() => setPasskeyPromptUser(null), 1800);
                      } catch (err) {
                        if (err.message && err.message.includes("cancelled")) {
                          setPasskeyPromptUser(null);
                        } else {
                          alert(err.message || "Failed to set up passkey.");
                          setPasskeyPromptUser(null);
                        }
                      } finally {
                        setPasskeyPromptLoading(false);
                      }
                    }}
                    style={{
                      background: "linear-gradient(135deg, #0284c7, #38bdf8)",
                      color: "#fff",
                      border: "none",
                      borderRadius: "6px",
                      padding: "7px 14px",
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    {passkeyPromptLoading ? "Waiting for Sensor..." : "⚡ Enable Passkey"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPasskeyPromptUser(null)}
                    style={{
                      background: "transparent",
                      color: "var(--text-dim)",
                      border: "none",
                      padding: "7px 10px",
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    Skip
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPasskeyPromptUser(null)}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-dim)",
                cursor: "pointer",
                padding: "2px",
                display: "flex",
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
