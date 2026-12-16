import { useState, useEffect } from "react";
import {
  Cloud,
  Search,
  UploadCloud,
  ShieldCheck,
  LogOut,
  Bell,
  BellRing,
  LogIn,
  Smartphone,
  MessageSquare,
  HelpCircle,
  Users,
  Zap,
  LayoutGrid,
  X,
  Flame,
  HardDrive,
  Sun,
  BookOpen,
  Moon,
  Info,
} from "lucide-react";
import { SITE_NAME, SITE_TAGLINE } from "../config/clientConfig";
import GeminiIcon from "./GeminiIcon";
import FsmHexLogo from "./FsmHexLogo";
import { useTechFlags } from "../utils/techFlagsStore";
import { getWebPushStatus, subscribeWebPush, unsubscribeWebPush } from "../utils/webPushClient";
import { getCampusContributionTier } from "../utils/studentStudyContext";
import { playPop, playSuccess } from "../utils/soundEffects";
import SpotlightModal from "./SpotlightModal";
import { TelegramPaperPlane3D, useTelegramCommunity } from "./TelegramCommunityWidgets";

function checkIsStandalone() {
  if (typeof window === "undefined") return false;
  try {
    const isStandaloneMedia = window.matchMedia ? window.matchMedia("(display-mode: standalone)")?.matches : false;
    const isNavStandalone = window.navigator?.standalone === true;
    const isAndroidApp = typeof document !== "undefined" && Boolean(document.referrer?.includes("android-app://"));
    return Boolean(isStandaloneMedia || isNavStandalone || isAndroidApp);
  } catch (_) {
    return false;
  }
}

export default function Navbar({
  searchTerm,
  setSearchTerm,
  notes = [],
  onPreview,
  onOpenUpload,
  onOpenAdmin,
  onOpenNotices,
  onOpenAuth,
  onOpenProfile,
  onOpenChat,
  onOpenHelp,
  onOpenGuide,
  onOpenStudyPod,
  onOpenAirDrop,
  onOpenSwipeToRevise,
  onOpenAiStudyPod,
  onOpenCircleSearch,
  currentUser,
  onLogout,
  noticeCount = 0,
}) {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [showMobileMoreSheet, setShowMobileMoreSheet] = useState(false);
  const [isSpotlightOpen, setIsSpotlightOpen] = useState(false);
  const [contributionTier, setContributionTier] = useState(() => getCampusContributionTier());

  // ☀️ / 📖 / 🌙 Universal Day, Eye-Comfort Sepia & Night Theme State (Syncs across devices & reader)
  const [themeMode, setThemeMode] = useState(() => {
    if (typeof window === "undefined") return "light";
    try {
      const saved = localStorage.getItem("fsm_theme");
      return saved === "dark" || saved === "sepia" ? saved : "light";
    } catch (_) {
      return "light";
    }
  });
  const isDark = themeMode === "dark";
  const isSepia = themeMode === "sepia";
  const [isThemeRotating, setIsThemeRotating] = useState(false);

  const applyThemeToDom = (mode) => {
    if (typeof document === "undefined") return;
    const themeStr = mode === "dark" || mode === "sepia" ? mode : "light";
    document.documentElement.setAttribute("data-theme", themeStr);
    document.body.setAttribute("data-theme", themeStr);
    document.documentElement.classList.remove("dark-theme", "sepia-theme");
    document.body.classList.remove("dark-theme", "sepia-theme");
    if (themeStr === "dark") {
      document.documentElement.classList.add("dark-theme");
      document.body.classList.add("dark-theme");
    } else if (themeStr === "sepia") {
      document.documentElement.classList.add("sepia-theme");
      document.body.classList.add("sepia-theme");
    }
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute(
        "content",
        themeStr === "dark" ? "#090d16" : themeStr === "sepia" ? "#f5ebd6" : "#f5f8ff"
      );
    }
  };

  useEffect(() => {
    applyThemeToDom(themeMode);
  }, [themeMode]);

  useEffect(() => {
    const onExternalThemeChange = (e) => {
      const extTheme = e?.detail?.theme;
      if (extTheme === "light" || extTheme === "sepia" || extTheme === "dark") {
        setThemeMode((prev) => (prev === extTheme ? prev : extTheme));
      }
    };
    window.addEventListener("fsm_theme_change", onExternalThemeChange);
    return () => window.removeEventListener("fsm_theme_change", onExternalThemeChange);
  }, []);

  const toggleTheme = () => {
    setIsThemeRotating(true);
    const nextTheme = themeMode === "light" ? "sepia" : themeMode === "sepia" ? "dark" : "light";
    setThemeMode(nextTheme);
    try {
      localStorage.setItem("fsm_theme", nextTheme);
      applyThemeToDom(nextTheme);
      playPop();
      window.dispatchEvent(new CustomEvent("fsm_theme_change", { detail: { theme: nextTheme } }));
    } catch (_) {}
    setTimeout(() => setIsThemeRotating(false), 600);
  };

  useEffect(() => {
    const handleTierUpdate = () => {
      setContributionTier(getCampusContributionTier());
    };
    window.addEventListener("fsm:campus-contributions-updated", handleTierUpdate);
    return () => window.removeEventListener("fsm:campus-contributions-updated", handleTierUpdate);
  }, []);
  const { enableWebPush } = useTechFlags();
  const { enabled: telegramEnabled, url: telegramUrl, handle: telegramHandle } = useTelegramCommunity();
  const [pushStatus, setPushStatus] = useState({ supported: false, subscribed: false });
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    getWebPushStatus().then((st) => {
      if (mounted) setPushStatus(st);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [currentUser]);

  const handlePrefetchProfile = () => {
    try { import("./ProfileModal"); } catch (_) {}
  };
  const handlePrefetchAdmin = () => {
    // Admin Studio now lives on its own dedicated multi-page entry (/admin) — zero Admin JS loaded in Student Vault!
  };

  const handleToggleWebPush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (pushStatus.subscribed) {
        await unsubscribeWebPush();
        setPushStatus((prev) => ({ ...prev, subscribed: false }));
      } else {
        await subscribeWebPush();
        setPushStatus((prev) => ({ ...prev, subscribed: true, permission: "granted" }));
      }
    } catch (err) {
      alert(`🔔 Notification Setup:\n${err?.message || "Could not update push notifications."}`);
    } finally {
      setPushBusy(false);
    }
  };

  const [isInstalled, setIsInstalled] = useState(checkIsStandalone);

  // Global Keyboard Shortcut: ⌘K or Ctrl+K opens the Spotlight Center Modal
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSpotlightOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    const syncStandalone = () => {
      if (checkIsStandalone()) {
        setIsInstalled(true);
      }
    };
    syncStandalone();
    let mediaQuery = null;
    try {
      mediaQuery = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(display-mode: standalone)") : null;
      if (mediaQuery && mediaQuery.addEventListener) {
        mediaQuery.addEventListener("change", syncStandalone);
      }
    } catch (_) {}
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", onAppInstalled);
      if (mediaQuery && mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener("change", syncStandalone);
      }
    };
  }, []);

  const handleInstallClick = async () => {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        setIsInstalled(true);
      }
      setInstallPrompt(null);
    } else {
      alert("📲 To Install FreeStudyMaterial App:\n\n1. Tap the browser menu (3 dots or share button).\n2. Select 'Add to Home screen' or 'Install App'.\n\nEnjoy instant 0ms offline access!");
    }
  };

  const isAdminOrManager = Boolean(
    currentUser?.isMainAdmin ||
    currentUser?.isAdmin ||
    currentUser?.role === "admin" ||
    currentUser?.role === "half_admin" ||
    currentUser?.role === "sub_admin" ||
    (Array.isArray(currentUser?.permissions) && (
      currentUser.permissions.includes("all") ||
      currentUser.permissions.includes("manage_notes") ||
      currentUser.permissions.includes("manage_users") ||
      currentUser.permissions.includes("manage_chat") ||
      currentUser.permissions.includes("delete_records")
    ))
  );

  return (
    <>
      {/* ══════════════════════════════════════════════════════════════════════
          DUAL-DECK HOLOGRAPHIC COMMAND LAUNCHPAD
          • Deck 1: Brand Identity + Full-Width Spotlight Search + Upload & Auth
          • Deck 2: Centered Floating Feature Ribbon (Icon + Clear Text Labels)
          • Zero Hidden Dropdowns • Zero Overlapping • Zero Mystery Icons
          ══════════════════════════════════════════════════════════════════════ */}
      <header className="navbar-wrapper">
        {/* DECK 1: PRIMARY COMMAND CAPSULE */}
        <div className="navbar-content">
          {/* Top Row on Mobile / Left Section on Desktop: Brand Identity */}
          <div className="nav-brand-row">
            <div
              className="brand-section"
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              title="Scroll to Top • Free Study Material Cloud"
            >
              <div
                className="brand-logo-glow"
                style={{
                  background: "transparent",
                  boxShadow: "none",
                  border: "none",
                  width: "38px",
                  height: "38px",
                  padding: 0,
                  flexShrink: 0,
                }}
              >
                <FsmHexLogo size={38} />
              </div>
              <div className="brand-text-block">
                <div className="brand-title">{SITE_NAME}</div>
                <div className="brand-status-tag">
                  <span className="pulse-dot"></span>
                  <span>{SITE_TAGLINE}</span>
                </div>
              </div>
            </div>

            {/* Top-Right Cluster on Mobile: Profile / Sign Out / Auth Actions */}
            <div className="mobile-top-right">
              {currentUser ? (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button
                    type="button"
                    className="mobile-profile-avatar-pill"
                    onClick={onOpenProfile}
                    onMouseEnter={handlePrefetchProfile}
                    onTouchStart={handlePrefetchProfile}
                    title={`Logged in as ${currentUser.name || "Student"} • Tap to View Profile & Settings`}
                    style={{
                      width: "32px",
                      height: "32px",
                      borderRadius: "50%",
                      background: "linear-gradient(135deg, #4f46e5, #06b6d4)",
                      border: "2px solid #ffffff",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "#ffffff",
                      fontWeight: 900,
                      fontSize: "0.82rem",
                      cursor: "pointer",
                      boxShadow: "0 2px 8px rgba(79, 70, 229, 0.35)",
                      flexShrink: 0,
                      padding: 0,
                    }}
                  >
                    {currentUser.name ? currentUser.name[0].toUpperCase() : "U"}
                  </button>
                  <button
                    type="button"
                    className="mobile-nav-logout-btn"
                    onClick={onLogout}
                    title="Sign Out / Logout"
                  >
                    <LogOut size={12} strokeWidth={2.4} />
                    <span>Logout</span>
                  </button>
                </div>
              ) : (
                <div className="nav-auth-actions nav-auth-actions-mobile">
                  <button type="button" className="btn-signup-nav" onClick={() => onOpenAuth("signup")}>
                    Sign Up
                  </button>
                  <button type="button" className="btn-signin-nav" onClick={() => onOpenAuth("signin")}>
                    <LogIn size={13} />
                    <span>Sign In</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Mobile Second Line ("Free Study ke niche line"): Full Search Bar + Action Pills */}
          <div className="mobile-second-row">
            <button
              type="button"
              className="mobile-search-pill"
              onClick={() => setIsSpotlightOpen(true)}
              title="Spotlight Search (⌘K / Ctrl+K)"
            >
              <Search size={14} strokeWidth={2.4} className="mobile-search-pill-icon" />
              <span className="mobile-search-pill-text">Search notes...</span>
              <kbd className="mobile-search-pill-kbd">⌘K</kbd>
            </button>

            <div className="mobile-second-row-actions">
              {isAdminOrManager && (
                <button
                  type="button"
                  className="btn-admin-mobile-header"
                  onClick={onOpenAdmin}
                  onMouseEnter={handlePrefetchAdmin}
                  onTouchStart={handlePrefetchAdmin}
                  style={{
                    background: "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #6366f1, #a855f7, #ec4899) border-box",
                    border: "1.5px solid transparent",
                    color: "#0f172a",
                    borderRadius: "999px",
                    padding: "4.5px 9px",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    boxShadow: "0 2px 8px rgba(124, 58, 237, 0.2)",
                    flexShrink: 0,
                  }}
                  title="Admin Studio Control Panel"
                >
                  <ShieldCheck size={14} color="#7c3aed" strokeWidth={2.25} />
                  <span>Admin</span>
                </button>
              )}

              <button
                type="button"
                className="btn-swipe-mobile-compact"
                onClick={onOpenSwipeToRevise}
                style={{
                  background: "linear-gradient(135deg, #fffbeb, #fef3c7)",
                  border: "1.5px solid #fde68a",
                  color: "#92400e",
                  borderRadius: "999px",
                  padding: "4.5px 9px",
                  fontSize: "0.72rem",
                  fontWeight: 800,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  cursor: "pointer",
                  boxShadow: "0 2px 8px rgba(245, 158, 11, 0.2)",
                  flexShrink: 0,
                }}
                title="Study Tinder: Swipe-to-Revise"
              >
                <Flame size={13} color="#f59e0b" fill="#f59e0b" />
                <span>Revise</span>
              </button>

              {onOpenGuide && (
                <button
                  type="button"
                  onClick={onOpenGuide}
                  style={{
                    background: "linear-gradient(135deg, #eef2ff, #e0e7ff)",
                    border: "1.5px solid #c7d2fe",
                    color: "#3730a3",
                    borderRadius: "999px",
                    padding: "4.5px 9px",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                  title="About & Student Guide"
                >
                  <Info size={13} color="#4f46e5" />
                  <span>About</span>
                </button>
              )}

              {/* ☀️ / 📖 / 🌙 Day, Eye-Comfort Sepia & Night Theme Toggle (Beside Revise button) */}
              <button
                type="button"
                className={`btn-theme-toggle mobile-theme-toggle ${isThemeRotating ? "theme-icon-rotate" : ""}`}
                onClick={toggleTheme}
                title={
                  isDark
                    ? "Night Mode Active — Tap for Day Light Mode (☀️)"
                    : isSepia
                    ? "Eye-Comfort Sepia Active — Tap for Night Dark Mode (🌙)"
                    : "Day Mode Active — Tap for Eye-Comfort Sepia (📖)"
                }
                aria-label="Cycle study theme (Day, Eye-Comfort Sepia, Night Dark)"
              >
                {isDark ? (
                  <Moon size={15} className="theme-icon moon-icon" strokeWidth={2.4} />
                ) : isSepia ? (
                  <BookOpen size={15} className="theme-icon sepia-icon" strokeWidth={2.4} style={{ color: "#b45309" }} />
                ) : (
                  <Sun size={15} className="theme-icon sun-icon" strokeWidth={2.4} />
                )}
              </button>

              {currentUser && !isAdminOrManager && (
                <button
                  type="button"
                  className="btn-upload-mobile-compact"
                  onClick={onOpenUpload}
                  title="Upload Notes"
                  style={{
                    padding: "4.5px 9px",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    flexShrink: 0,
                    borderRadius: "999px",
                    background: "linear-gradient(135deg, #4361ee, #3a0ca3)",
                    color: "#ffffff",
                    border: "none",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    boxShadow: "0 2px 8px rgba(67, 97, 238, 0.25)",
                  }}
                >
                  <UploadCloud size={13} />
                  <span>Upload</span>
                </button>
              )}
            </div>
          </div>

          {/* Desktop Center Spotlight Search Bar Capsule (Option 2) */}
          <div
            className="nav-spotlight-capsule"
            onClick={() => setIsSpotlightOpen(true)}
            title="Search notes, subjects, branch, PYQs... (⌘K / Ctrl+K)"
          >
            <Search size={15} className="nav-spotlight-icon" strokeWidth={2.4} />
            <span className="nav-spotlight-placeholder">Search notes, subjects, PYQs...</span>
            <kbd className="nav-spotlight-kbd">⌘K</kbd>
          </div>

          {/* Right Section (Desktop): Core Publish, Admin & User Identity */}
          <div className="nav-core-right">
            {/* ☀️ / 📖 / 🌙 Desktop Day-Sepia-Night Study Theme Toggle (Cycles cleanly & syncs PDF Reader) */}
            <button
              type="button"
              className={`btn-theme-toggle desktop-theme-toggle ${isThemeRotating ? "theme-icon-rotate" : ""}`}
              onClick={toggleTheme}
              title={
                isDark
                  ? "Night Mode Active — Click for Day Light Mode (☀️)"
                  : isSepia
                  ? "Eye-Comfort Sepia Active — Click for Night Dark Mode (🌙)"
                  : "Day Mode Active — Click for Eye-Comfort Sepia (📖)"
              }
              aria-label="Cycle study theme (Day, Eye-Comfort Sepia, Night Dark)"
            >
              {isDark ? (
                <Moon size={16} className="theme-icon moon-icon" strokeWidth={2.4} />
              ) : isSepia ? (
                <BookOpen size={16} className="theme-icon sepia-icon" strokeWidth={2.4} style={{ color: "#b45309" }} />
              ) : (
                <Sun size={16} className="theme-icon sun-icon" strokeWidth={2.4} />
              )}
            </button>

            {currentUser && (
              <button
                type="button"
                className="btn-upload-notes"
                onClick={onOpenUpload}
                title="Upload Notes, PYQs or Solutions to Cloud Vault"
              >
                <UploadCloud size={15} />
                <span>Upload Notes</span>
              </button>
            )}

            {isAdminOrManager && (
              <button
                type="button"
                className="nav-capsule-btn btn-admin"
                onClick={onOpenAdmin}
                onMouseEnter={handlePrefetchAdmin}
                style={{
                  background: "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #6366f1, #a855f7, #ec4899) border-box",
                  border: "1.5px solid transparent",
                  color: "#0f172a",
                  boxShadow: "0 4px 16px -2px rgba(124, 58, 237, 0.28), 0 2px 6px -1px rgba(0, 0, 0, 0.05)",
                  fontWeight: 800,
                  borderRadius: "999px",
                }}
                title="Admin Security Studio: Notes, Telemetry & Vault Management"
              >
                <ShieldCheck size={16} color="#7c3aed" strokeWidth={2.25} />
                <span>Admin Studio</span>
              </button>
            )}

            {currentUser ? (
              <div className="nav-user-profile-cluster">
                <div
                  className="nav-user-chip"
                  onClick={onOpenProfile}
                  onMouseEnter={handlePrefetchProfile}
                  title="Edit My Profile & Account Settings"
                >
                  <div className="nav-avatar-circle">
                    {currentUser.name ? currentUser.name[0].toUpperCase() : "U"}
                  </div>
                  <div className="nav-user-meta">
                    <span className="nav-user-name">
                      {currentUser.name?.split(" ")[0] || currentUser.email?.split("@")[0]}
                    </span>
                    <span className="nav-user-role">
                      {currentUser.role === "admin" ? "Admin" : contributionTier?.badge || "Student"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="nav-capsule-btn btn-logout-pill"
                  onClick={onLogout}
                  title="Log Out from Cloud Vault"
                >
                  <LogOut size={13} />
                  <span>Logout</span>
                </button>
              </div>
            ) : (
              <div className="nav-auth-actions">
                <button type="button" className="btn-signup-nav" onClick={() => onOpenAuth("signup")}>
                  Sign Up
                </button>
                <button
                  type="button"
                  className="btn-signin-nav"
                  onClick={() => onOpenAuth("signin")}
                  title="Sign In as Student"
                >
                  <LogIn size={15} />
                  <span>Sign In</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* DECK 2: SUSPENDED HOLOGRAPHIC FEATURE LAUNCHPAD (Desktop & Tablet)
            Every feature shows BOTH Icon + Explicit Label — super easy to find! */}
        {currentUser && <nav className="nav-feature-launchpad" aria-label="Academic Tools & Live Features">
          {/* 3D Swipe-to-Revise (Study Tinder) Pill */}
          <button
            type="button"
            className="launchpad-pill pill-3d-swipe"
            onClick={onOpenSwipeToRevise}
            style={{
              background: "linear-gradient(135deg, #fffbeb, #ffffff) padding-box, linear-gradient(135deg, #f59e0b, #ec4899, #6366f1) border-box",
              border: "1.5px solid transparent",
              color: "#0f172a",
              boxShadow: "0 6px 18px -2px rgba(245, 158, 11, 0.3), 0 2px 5px rgba(0, 0, 0, 0.05)",
              fontWeight: 800,
              borderRadius: "999px",
            }}
            title="Study Tinder: Swipe-to-Revise Dopamine Flashcards"
          >
            <div className="icon-3d-amber" style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Flame size={14} color="#d97706" fill="#f59e0b" />
            </div>
            <span>Swipe Revise</span>
            <span style={{ fontSize: "0.65rem", fontWeight: 800, background: "linear-gradient(135deg, #f59e0b, #ef4444)", color: "#ffffff", padding: "1px 6px", borderRadius: "999px", boxShadow: "0 2px 6px rgba(239, 68, 68, 0.35)" }}>
              HOT
            </span>
          </button>

          <button
            type="button"
            className="launchpad-pill pill-airdrop"
            onClick={onOpenAirDrop}
            style={{
              background: "#ffffff",
              border: "1.5px solid #bae6fd",
              color: "#0369a1",
              boxShadow: "0 4px 14px -2px rgba(2, 132, 199, 0.22)",
              fontWeight: 800,
              borderRadius: "999px",
            }}
            title="Campus AirDrop: Peer-to-Peer offline note transfer via QR Mesh"
          >
            <div className="icon-3d-cyan" style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Zap size={14} color="#0284c7" />
            </div>
            <span>Campus AirDrop</span>
          </button>

          <span className="launchpad-divider" aria-hidden="true" />

          <button
            type="button"
            className="launchpad-pill pill-chat"
            onClick={onOpenChat}
            style={{
              background: "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #0284c7, #2563eb, #6366f1) border-box",
              border: "1.5px solid transparent",
              color: "#0f172a",
              boxShadow: "0 4px 16px -2px rgba(37, 99, 235, 0.25), 0 2px 6px -1px rgba(0, 0, 0, 0.05)",
              fontWeight: 800,
              borderRadius: "999px",
            }}
            title="Student Chat & Live Study Discussions"
          >
            <div className="icon-3d-indigo" style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <MessageSquare size={14} color="#2563eb" />
            </div>
            <span>Chat</span>
            <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: "linear-gradient(135deg, #10b981, #06b6d4)", boxShadow: "0 0 10px #10b981", display: "inline-block" }} />
          </button>

          <button
            type="button"
            className="launchpad-pill pill-studypod"
            onClick={onOpenStudyPod}
            style={{
              background: "#ffffff",
              border: "1.5px solid #ddd6fe",
              color: "#5b21b6",
              boxShadow: "0 4px 14px -2px rgba(124, 58, 237, 0.2)",
              fontWeight: 800,
              borderRadius: "999px",
            }}
            title="Collaborative Live Study Pod"
          >
            <div className="icon-3d-violet" style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Users size={14} color="#7c3aed" />
            </div>
            <span>Study Pod</span>
            <span className="live-pill">LIVE</span>
          </button>

          <span className="launchpad-divider" aria-hidden="true" />

          <button
            type="button"
            className="launchpad-pill pill-notices"
            onClick={onOpenNotices}
            style={{
              background: "#ffffff",
              border: "1.5px solid #fde68a",
              color: "#92400e",
              boxShadow: "0 4px 14px -2px rgba(245, 158, 11, 0.2)",
              fontWeight: 800,
              borderRadius: "999px",
            }}
            title="University Notice Board & Announcements"
          >
            <div className="icon-3d-amber" style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Bell size={14} color="#d97706" />
            </div>
            <span>Notices</span>
            {noticeCount > 0 && (
              <span className="launchpad-count-badge">
                {noticeCount > 9 ? "9+" : noticeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="launchpad-pill pill-help"
            onClick={onOpenHelp}
            style={{
              background: "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #059669, #10b981, #06b6d4) border-box",
              border: "1.5px solid transparent",
              color: "#0f172a",
              boxShadow: "0 4px 16px -2px rgba(16, 185, 129, 0.25), 0 2px 6px -1px rgba(0, 0, 0, 0.05)",
              fontWeight: 800,
              borderRadius: "999px",
            }}
            title="24/7 Student Help & Support Desk"
          >
            <div className="icon-3d-emerald" style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <HelpCircle size={14} color="#059669" />
            </div>
            <span>Help Desk</span>
            <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: "linear-gradient(135deg, #10b981, #06b6d4)", boxShadow: "0 0 10px #10b981", display: "inline-block" }} />
          </button>

          {onOpenGuide && (
            <button
              type="button"
              className="launchpad-pill pill-about"
              onClick={onOpenGuide}
              style={{
                background: "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #4f46e5, #6366f1, #06b6d4) border-box",
                border: "1.5px solid transparent",
                color: "#0f172a",
                boxShadow: "0 4px 16px -2px rgba(79, 70, 229, 0.22), 0 2px 6px -1px rgba(0, 0, 0, 0.05)",
                fontWeight: 800,
                borderRadius: "999px",
              }}
              title="Complete Student Guide & About App (Shortcut: G)"
            >
              <div style={{ width: "22px", height: "22px", borderRadius: "8px", background: "#eef2ff", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <Info size={14} color="#4f46e5" />
              </div>
              <span>About</span>
            </button>
          )}

          {enableWebPush && (
            <button
              type="button"
              className="launchpad-pill pill-push"
              onClick={handleToggleWebPush}
              disabled={pushBusy}
              style={{
                background: pushStatus.subscribed
                  ? "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #059669, #10b981) border-box"
                  : "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #0284c7, #2563eb) border-box",
                border: "1.5px solid transparent",
                color: "#0f172a",
                boxShadow: pushStatus.subscribed
                  ? "0 4px 16px -2px rgba(16, 185, 129, 0.25), 0 2px 6px -1px rgba(0, 0, 0, 0.05)"
                  : "0 4px 16px -2px rgba(2, 132, 199, 0.25), 0 2px 6px -1px rgba(0, 0, 0, 0.05)",
                fontWeight: 800,
                borderRadius: "999px",
              }}
              title={pushStatus.subscribed ? "Push Alerts Active (Click to mute)" : "Enable instant exam & note push alerts"}
            >
              <div
                className={pushStatus.subscribed ? "icon-3d-emerald" : "icon-3d-cyan"}
                style={{ width: "22px", height: "22px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
              >
                <BellRing size={14} color={pushStatus.subscribed ? "#059669" : "#0284c7"} />
              </div>
              <span>{pushBusy ? "Saving..." : pushStatus.subscribed ? "Alerts On" : "Push Alerts"}</span>
              {pushStatus.subscribed && (
                <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: "#10b981", boxShadow: "0 0 10px #10b981", display: "inline-block" }} />
              )}
            </button>
          )}

          {!isInstalled && (
            <button
              type="button"
              className="launchpad-pill pill-install"
              onClick={handleInstallClick}
              title="Install Free Study Material App (PWA) for fast offline access"
            >
              <Smartphone size={14} />
              <span>Install App</span>
            </button>
          )}
        </nav>}
      </header>

      {/* ══════════════════════════════════════════════════════════════════════
          MOBILE FLOATING BOTTOM DOCK (6 Tabs: Upload, Install, AirDrop, Push, Chat, More)
          ══════════════════════════════════════════════════════════════════════ */}
      {currentUser && (
        <>
          <nav className="mobile-floating-island-dock" aria-label="Mobile Quick Navigation">
            {/* 1. 📤 Upload Notes */}
            <button
              type="button"
              className="dock-item dock-upload"
              onClick={onOpenUpload}
              title="Upload Notes, PYQs or Solutions"
            >
              <UploadCloud size={18} />
              <span>Upload</span>
            </button>

            {/* 2. 📲 Install App */}
            <button
              type="button"
              className="dock-item dock-install"
              onClick={handleInstallClick}
              title="Install Free Study Material App (PWA)"
            >
              <Smartphone size={18} />
              <span>Install</span>
            </button>

            {/* 3. ⚡ Campus AirDrop */}
            <button
              type="button"
              className="dock-item dock-airdrop"
              onClick={onOpenAirDrop}
              title="Campus AirDrop (Offline P2P Mesh File Sharing)"
            >
              <Zap size={18} />
              <span>AirDrop</span>
            </button>

            {/* 4. 🔔 Push Notification */}
            <button
              type="button"
              className="dock-item dock-push"
              onClick={handleToggleWebPush}
              title={pushStatus.subscribed ? "Push Notifications Active (Tap to Mute)" : "Enable Real-time Push Notifications"}
            >
              <div style={{ position: "relative", display: "inline-flex" }}>
                {pushStatus.subscribed ? (
                  <BellRing size={18} />
                ) : (
                  <Bell size={18} />
                )}
                {pushStatus.subscribed && (
                  <span style={{
                    position: "absolute",
                    top: "-2px",
                    right: "-3px",
                    width: "7px",
                    height: "7px",
                    borderRadius: "50%",
                    background: "#10b981",
                    border: "1.5px solid #ffffff",
                    boxShadow: "0 0 6px #10b981",
                  }} />
                )}
              </div>
              <span>{pushStatus.subscribed ? "Push On" : "Push Alert"}</span>
            </button>

            {/* 5. 💬 Student Chat */}
            <button
              type="button"
              className="dock-item dock-chat"
              onClick={onOpenChat}
              title="Student Study Chat"
            >
              <MessageSquare size={18} />
              <span>Chat</span>
            </button>

            {/* 6. ⚡ More Hub (Drawer) */}
            <button
              type="button"
              className="dock-item dock-more"
              onClick={() => setShowMobileMoreSheet(true)}
              title="More Academic Tools (Vault, Notices, Pod, Help, Settings)"
            >
              <div style={{ position: "relative", display: "inline-flex" }}>
                <LayoutGrid size={18} />
                {noticeCount > 0 && (
                  <span className="dock-notice-dot">{noticeCount > 9 ? "9+" : noticeCount}</span>
                )}
              </div>
              <span>More</span>
            </button>
          </nav>

          {/* ══════════════════════════════════════════════════════════════════════
              MOBILE 'MORE' ACTION DRAWER / SHEET
              ══════════════════════════════════════════════════════════════════════ */}
          {showMobileMoreSheet && (
            <div
              className="mobile-more-backdrop"
              onClick={() => setShowMobileMoreSheet(false)}
            >
              <div
                className="mobile-more-sheet"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mobile-sheet-drag-handle" />
                <div className="mobile-sheet-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <LayoutGrid size={17} color="#0284c7" />
                    <span style={{ fontWeight: 800, fontSize: "0.96rem", color: "#1e293b" }}>
                      Academic Studio &amp; Tools
                    </span>
                  </div>
                  <button
                    type="button"
                    className="mobile-sheet-close"
                    onClick={() => setShowMobileMoreSheet(false)}
                    title="Close"
                  >
                    <X size={17} />
                  </button>
                </div>

                <div className="mobile-more-grid">
                  {/* Swipe to Revise */}
                  <button
                    type="button"
                    className="mobile-more-card"
                    onClick={() => {
                      setShowMobileMoreSheet(false);
                      onOpenSwipeToRevise();
                    }}
                    style={{
                      background: "linear-gradient(135deg, #fffbeb, #ffffff)",
                      border: "1.5px solid #fde68a",
                    }}
                  >
                    <div className="icon-3d-amber" style={{ width: "36px", height: "36px", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Flame size={20} color="#d97706" fill="#f59e0b" />
                    </div>
                    <div className="more-card-info">
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <strong style={{ color: "#92400e" }}>Swipe-to-Revise</strong>
                        <span style={{ fontSize: "0.62rem", padding: "1px 6px", borderRadius: "999px", background: "linear-gradient(135deg, #f59e0b, #ef4444)", color: "#ffffff", fontWeight: 800 }}>HOT</span>
                      </div>
                      <small>Study Tinder dopamine flashcards</small>
                    </div>
                  </button>

                  {/* Circle to Search */}
                  <button
                    type="button"
                    className="mobile-more-card"
                    onClick={() => {
                      setShowMobileMoreSheet(false);
                      onOpenCircleSearch && onOpenCircleSearch();
                    }}
                    style={{ background: "#ffffff", border: "1.5px solid #c7d2fe" }}
                  >
                    <div className="more-card-icon" style={{ background: "rgba(53, 82, 197, 0.12)", color: "#3552c5" }}>
                      <GeminiIcon size={20} />
                    </div>
                    <div className="more-card-info">
                      <strong style={{ color: "#1e293b" }}>Circle to Search</strong>
                      <small>Ask questions &amp; solve diagrams with Gemini AI</small>
                    </div>
                  </button>

                  {/* Offline Notes Vault */}
                  <button
                    type="button"
                    className="mobile-more-card"
                    onClick={() => {
                      setShowMobileMoreSheet(false);
                      window.dispatchEvent(new CustomEvent("fsm:toggle-offline-filter"));
                    }}
                    style={{ background: "#ffffff", border: "1.5px solid #a7f3d0", boxShadow: "0 4px 14px rgba(16, 185, 129, 0.08)" }}
                  >
                    <div className="more-card-icon" style={{ background: "rgba(16, 185, 129, 0.12)", color: "#059669" }}>
                      <HardDrive size={20} />
                    </div>
                    <div className="more-card-info">
                      <strong style={{ color: "#1e293b" }}>Offline Notes Vault</strong>
                      <small>View &amp; read cached notes without internet</small>
                    </div>
                  </button>

                  {/* Study Pod */}
                  <button
                    type="button"
                    className="mobile-more-card"
                    onClick={() => {
                      setShowMobileMoreSheet(false);
                      onOpenStudyPod();
                    }}
                  >
                    <div className="more-card-icon" style={{ background: "rgba(99, 102, 241, 0.12)", color: "#6366f1" }}>
                      <Users size={20} />
                    </div>
                    <div className="more-card-info">
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <strong>Live Study Pod</strong>
                        <span className="live-pill" style={{ fontSize: "0.62rem", padding: "1px 5px" }}>LIVE</span>
                      </div>
                      <small>Study room with peers</small>
                    </div>
                  </button>

                  {/* Notices */}
                  <button
                    type="button"
                    className="mobile-more-card"
                    onClick={() => {
                      setShowMobileMoreSheet(false);
                      onOpenNotices();
                    }}
                  >
                    <div className="more-card-icon" style={{ background: "rgba(245, 158, 11, 0.12)", color: "#d97706" }}>
                      <Bell size={20} />
                    </div>
                    <div className="more-card-info">
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <strong>University Notices</strong>
                        {noticeCount > 0 && (
                          <span className="launchpad-count-badge" style={{ position: "static" }}>
                            {noticeCount > 9 ? "9+" : noticeCount}
                          </span>
                        )}
                      </div>
                      <small>Exam dates, timetables &amp; announcements</small>
                    </div>
                  </button>

                  {/* Admin Studio */}
                  {isAdminOrManager && (
                    <button
                      type="button"
                      className="mobile-more-card"
                      onClick={() => {
                        setShowMobileMoreSheet(false);
                        onOpenAdmin();
                      }}
                      style={{ background: "#ffffff", border: "1.5px solid #e0e7ff", boxShadow: "0 4px 14px rgba(79, 70, 229, 0.08)" }}
                    >
                      <div className="more-card-icon" style={{ background: "rgba(79, 70, 229, 0.12)", color: "#4f46e5" }}>
                        <ShieldCheck size={20} />
                      </div>
                      <div className="more-card-info">
                        <strong style={{ color: "#1e293b" }}>Admin Studio</strong>
                        <small>Security, notes, vault &amp; telemetry</small>
                      </div>
                    </button>
                  )}

                  {/* Official Telegram Community (Signed-in Users Only) */}
                  {Boolean(currentUser) && telegramEnabled && (
                    <a
                      href={telegramUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mobile-more-card mobile-more-card-telegram"
                      onClick={() => {
                        playSuccess();
                        setShowMobileMoreSheet(false);
                      }}
                    >
                      <div className="more-card-icon telegram-drawer-icon">
                        <TelegramPaperPlane3D size={20} />
                      </div>
                      <div className="more-card-info">
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <strong style={{ color: "#0369a1" }}>Join Us</strong>
                          <span className="telegram-drawer-badge">LIVE</span>
                        </div>
                        <small>{telegramHandle} • Instant PDFs &amp; PYQs</small>
                      </div>
                    </a>
                  )}

                  {/* Help Desk */}
                  <button
                    type="button"
                    className="mobile-more-card"
                    onClick={() => {
                      setShowMobileMoreSheet(false);
                      onOpenHelp();
                    }}
                    style={{ background: "#ffffff", border: "1.5px solid #d1fae5", boxShadow: "0 4px 14px rgba(16, 185, 129, 0.08)" }}
                  >
                    <div className="more-card-icon" style={{ background: "rgba(16, 185, 129, 0.12)", color: "#059669" }}>
                      <HelpCircle size={20} />
                    </div>
                    <div className="more-card-info">
                      <strong style={{ color: "#1e293b" }}>Student Help Desk</strong>
                      <small>24/7 technical &amp; syllabus assistance</small>
                    </div>
                  </button>

                  {/* About & Student Guide */}
                  {onOpenGuide && (
                    <button
                      type="button"
                      className="mobile-more-card"
                      onClick={() => {
                        setShowMobileMoreSheet(false);
                        onOpenGuide();
                      }}
                      style={{ background: "#ffffff", border: "1.5px solid #c7d2fe", boxShadow: "0 4px 14px rgba(79, 70, 229, 0.08)" }}
                    >
                      <div className="more-card-icon" style={{ background: "rgba(79, 70, 229, 0.12)", color: "#4f46e5" }}>
                        <Info size={20} />
                      </div>
                      <div className="more-card-info">
                        <strong style={{ color: "#1e293b" }}>About &amp; Guide</strong>
                        <small>How Free Study Material works &amp; features</small>
                      </div>
                    </button>
                  )}

                  {/* My Profile & Settings */}
                  {currentUser && (
                    <button
                      type="button"
                      className="mobile-more-card"
                      onClick={() => {
                        setShowMobileMoreSheet(false);
                        onOpenProfile();
                      }}
                      style={{ background: "#ffffff", border: "1.5px solid #dbeafe" }}
                    >
                      <div className="more-card-icon" style={{ background: "linear-gradient(135deg, #4f46e5, #06b6d4)", color: "#ffffff", borderRadius: "50%", width: "32px", height: "32px", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 900, fontSize: "0.82rem" }}>
                        {currentUser.name ? currentUser.name[0].toUpperCase() : "U"}
                      </div>
                      <div className="more-card-info">
                        <strong style={{ color: "#1e293b" }}>{currentUser.name || "Student Profile"}</strong>
                        <small>{currentUser.year || "View Level, XP & Account Settings"}</small>
                      </div>
                    </button>
                  )}

                  {/* Sign Out */}
                  {currentUser && (
                    <button
                      type="button"
                      className="mobile-more-card"
                      onClick={() => {
                        setShowMobileMoreSheet(false);
                        onLogout();
                      }}
                      style={{ background: "#fef2f2", border: "1.5px solid #fecaca" }}
                    >
                      <div className="more-card-icon" style={{ background: "rgba(239, 68, 68, 0.12)", color: "#dc2626" }}>
                        <LogOut size={20} />
                      </div>
                      <div className="more-card-info">
                        <strong style={{ color: "#991b1b" }}>Sign Out</strong>
                        <small>Safely end current device session</small>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
      {/* ⌘K Spotlight Center Modal (Apple / Raycast Style - Option 2) */}
      <SpotlightModal
        isOpen={isSpotlightOpen}
        onClose={() => setIsSpotlightOpen(false)}
        notes={notes}
        onPreview={onPreview}
        onOpenAiStudyPod={onOpenAiStudyPod}
        onOpenCircleSearch={onOpenCircleSearch}
        onOpenSwipeToRevise={onOpenSwipeToRevise}
        onOpenUpload={onOpenUpload}
        currentUser={currentUser}
      />
    </>
  );
}
