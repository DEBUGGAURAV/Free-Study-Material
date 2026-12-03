import React, { useState, useEffect, useCallback, lazy, Suspense } from "react";
import { Shield, Lock, ArrowLeft, RefreshCw, LogIn } from "lucide-react";
import { api, restoreAuthSessionFromStorage } from "./api";
import AdminModal from "./components/admin/AdminModal";
import ModalErrorBoundary from "./components/ModalErrorBoundary";

const AuthModal = lazy(() => import("./components/AuthModal"));

// Clean URL slug <-> AdminModal tabId mapping for multi-page /admin/* routes
const SLUG_TO_TAB = {
  "": "notes",
  notes: "notes",
  students: "students",
  "help-desk": "help_desk",
  help_desk: "help_desk",
  helpdesk: "help_desk",
  notices: "notices_board",
  notices_board: "notices_board",
  hardware: "hardware",
  software: "software",
  pipeline: "pipeline",
  performance: "performance",
  cdn: "performance",
  database: "database",
  turso: "turso",
  "restore-vault": "recycle_bin",
  recycle_bin: "recycle_bin",
  chat: "community_chat",
  community_chat: "community_chat",
  "security-bot": "security_bot",
  security_bot: "security_bot",
  "web-security": "web_security",
  web_security: "web_security",
  security: "web_security",
  "tech-nexus": "tech_nexus",
  tech_nexus: "tech_nexus",
  tech: "tech_nexus",
  "ai-engine": "ai_engine",
  ai_engine: "ai_engine",
  ai: "ai_engine",
  activities: "activities",
  analytics: "analytics",
  demand: "analytics",
};

const TAB_TO_SLUG = {
  notes: "notes",
  students: "students",
  help_desk: "help-desk",
  notices_board: "notices",
  hardware: "hardware",
  software: "software",
  pipeline: "pipeline",
  performance: "performance",
  database: "database",
  turso: "turso",
  recycle_bin: "restore-vault",
  community_chat: "chat",
  security_bot: "security-bot",
  web_security: "web-security",
  tech_nexus: "tech-nexus",
  ai_engine: "ai-engine",
  activities: "activities",
  analytics: "analytics",
};

const TAB_PAGE_TITLES = {
  notes: "Notes Vault — Admin Studio",
  students: "Student Registry — Admin Studio",
  help_desk: "Support Desk — Admin Studio",
  notices_board: "Notice Board — Admin Studio",
  hardware: "Server Hardware — Admin Studio",
  software: "Software & Maintenance — Admin Studio",
  pipeline: "Upload Pipeline — Admin Studio",
  performance: "CDN & Performance — Admin Studio",
  database: "Database Studio — Admin Studio",
  turso: "Turso Database — Admin Studio",
  recycle_bin: "Restore Vault — Admin Studio",
  community_chat: "Community Chat — Admin Studio",
  security_bot: "Security Bot — Admin Studio",
  web_security: "Web Security & IP Jail — Admin Studio",
  tech_nexus: "Next-Gen Tech Nexus — Admin Studio",
  ai_engine: "AI Studio — Admin Studio",
  activities: "Student Activities — Admin Studio",
  analytics: "Notes Demand & Analytics — Admin Studio",
};

function parseAdminTabFromPath(pathname) {
  const clean = String(pathname || "/admin").replace(/^\/admin\/?/, "").replace(/\/+$/, "").toLowerCase();
  const firstSegment = clean.split("/")[0] || "";
  return SLUG_TO_TAB[firstSegment] || "notes";
}

function isUserAdminAccount(user) {
  if (!user) return false;
  const masterEmail = (import.meta.env.VITE_ADMIN_EMAIL || "").toLowerCase().trim();
  return Boolean(
    user.role === "admin" ||
      user.role === "half_admin" ||
      user.role === "sub_admin" ||
      user.isMainAdmin ||
      user.isMasterAdmin ||
      user.id === "admin-root" ||
      (masterEmail && user.email && user.email.toLowerCase().trim() === masterEmail) ||
      (Array.isArray(user.permissions) && user.permissions.length > 0) ||
      (Array.isArray(user.allowedTabs) && user.allowedTabs.length > 0)
  );
}

export default function AdminPortalApp() {
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [isAuthOpen, setIsAuthOpen] = useState(false);

  const [notes, setNotes] = useState([]);
  const [branches, setBranches] = useState([]);
  const [allowNotesDownload, setAllowNotesDownload] = useState(true);
  const [maintenanceState, setMaintenanceState] = useState({
    active: false,
    title: "Scheduled System Upgrade in Progress",
    message: "We are currently performing scheduled platform upgrades. Free Study Material will be back online shortly!",
    estimatedEnd: "",
  });

  const [activeTabFromUrl, setActiveTabFromUrl] = useState(() =>
    typeof window !== "undefined" ? parseAdminTabFromPath(window.location.pathname) : "notes"
  );

  // Sync URL cleanly whenever admin switches tabs (/admin/notes, /admin/students, /admin/ai-engine, ...)
  const handleAdminTabChange = useCallback((tabId) => {
    setActiveTabFromUrl(tabId);
    const slug = TAB_TO_SLUG[tabId] || "notes";
    const targetPath = `/admin/${slug}`;
    if (typeof window !== "undefined") {
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ adminTab: tabId }, "", targetPath);
      }
      document.title = TAB_PAGE_TITLES[tabId] || "Admin Studio — Free Study Material";
    }
  }, []);

  // Support browser Back / Forward across /admin/* pages
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const nextTab = parseAdminTabFromPath(window.location.pathname);
      setActiveTabFromUrl(nextTab);
      document.title = TAB_PAGE_TITLES[nextTab] || "Admin Studio — Free Study Material";
    };
    window.addEventListener("popstate", onPopState);
    // Normalize bare /admin or /admin/ to /admin/<tab>
    const initTab = parseAdminTabFromPath(window.location.pathname);
    const initSlug = TAB_TO_SLUG[initTab] || "notes";
    if (window.location.pathname === "/admin" || window.location.pathname === "/admin/") {
      window.history.replaceState({ adminTab: initTab }, "", `/admin/${initSlug}`);
    }
    document.title = TAB_PAGE_TITLES[initTab] || "Admin Studio — Free Study Material";
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Load admin workspace catalog & platform flags
  const loadAdminWorkspaceData = useCallback(async (forceFresh = false) => {
    try {
      const [notesRes, flagsRes] = await Promise.all([
        api.getNotes({ all: true, bypassCache: forceFresh }, forceFresh).catch(() => null),
        api.getPublicTechFlags().catch(() => null),
      ]);
      const list = Array.isArray(notesRes?.notes)
        ? notesRes.notes
        : Array.isArray(notesRes)
        ? notesRes
        : [];
      setNotes(list);
      const uniqueBranches = Array.from(
        new Set(list.map((n) => (n?.branch || "").trim()).filter(Boolean))
      ).sort();
      setBranches(uniqueBranches);

      const flags = flagsRes?.flags || flagsRes || null;
      if (flags) {
        if (flags.allowNotesDownload !== undefined) {
          setAllowNotesDownload(flags.allowNotesDownload !== false);
        }
        setMaintenanceState({
          active: Boolean(flags.maintenanceMode),
          title: flags.maintenanceTitle || "Scheduled System Upgrade in Progress",
          message:
            flags.maintenanceMessage ||
            "We are currently performing scheduled platform upgrades. Free Study Material will be back online shortly!",
          estimatedEnd: flags.maintenanceEstimatedEnd || "",
        });
      }
    } catch (err) {
      console.warn("[ADMIN-PORTAL] Data load warning:", err.message);
    }
  }, []);

  // Hydrate & verify Admin session on boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const stored = await restoreAuthSessionFromStorage().catch(() => null);
        const meRes = await api.getMe().catch(() => null);
        if (!active) return;
        const user = meRes?.user || stored?.user || null;
        if (user) {
          setCurrentUser(user);
          if (isUserAdminAccount(user)) {
            await loadAdminWorkspaceData(true);
          }
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadAdminWorkspaceData]);

  const handleToggleNoteDownloadInState = useCallback((noteOrId, allowDownload, reason) => {
    const targetId = typeof noteOrId === "string" ? noteOrId : noteOrId?.id;
    if (!targetId) return;
    setNotes((prev) =>
      prev.map((n) =>
        n && n.id === targetId
          ? {
              ...n,
              allowDownload: Boolean(allowDownload),
              downloadDisabledReason: allowDownload ? "" : reason || "",
            }
          : n
      )
    );
  }, []);

  const handleDeleteNoteFromState = useCallback((noteId) => {
    if (!noteId) return;
    setNotes((prev) => prev.filter((n) => n && n.id !== noteId));
  }, []);

  const handleReturnToVault = useCallback(() => {
    window.location.assign("/notes");
  }, []);

  if (authLoading) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#f8fafc",
          color: "#0f172a",
          gap: "14px",
          padding: "24px",
          textAlign: "center",
        }}
      >
        <RefreshCw size={28} className="spin" style={{ color: "#4f46e5" }} />
        <div style={{ fontWeight: 800, fontSize: "1.05rem" }}>Loading Dedicated Admin Studio...</div>
        <div style={{ fontSize: "0.82rem", color: "#64748b" }}>Authenticating administrator credentials...</div>
      </div>
    );
  }

  const isAdmin = isUserAdminAccount(currentUser);

  if (!currentUser || !isAdmin) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(145deg, #f8fafc 0%, #eef2ff 50%, #f1f5f9 100%)",
          padding: "24px",
        }}
      >
        <div
          style={{
            maxWidth: "440px",
            width: "100%",
            background: "#ffffff",
            border: "1.5px solid #e2e8f0",
            borderRadius: "20px",
            padding: "32px 28px",
            textAlign: "center",
            boxShadow: "0 20px 50px rgba(15, 23, 42, 0.08)",
          }}
        >
          <div
            style={{
              width: "56px",
              height: "56px",
              borderRadius: "16px",
              margin: "0 auto 16px",
              background: currentUser ? "rgba(239, 68, 68, 0.12)" : "linear-gradient(135deg, #4f46e5, #0ea5e9)",
              color: currentUser ? "#ef4444" : "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {currentUser ? <Lock size={26} /> : <Shield size={26} />}
          </div>
          <h1 style={{ margin: "0 0 8px", fontSize: "1.3rem", fontWeight: 800, color: "#0f172a" }}>
            {currentUser ? "Administrator Access Required" : "Admin Studio Sign In"}
          </h1>
          <p style={{ margin: "0 0 22px", fontSize: "0.88rem", color: "#64748b", lineHeight: 1.55 }}>
            {currentUser
              ? `Signed in as ${currentUser.email || currentUser.name}. This dedicated /admin portal is restricted to authorized platform administrators.`
              : "Sign in with your administrator account to access the standalone multi-page Academic Cloud Control Center."}
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <button
              type="button"
              onClick={() => setIsAuthOpen(true)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                padding: "12px 18px",
                borderRadius: "12px",
                border: "none",
                background: "linear-gradient(135deg, #4f46e5, #2563eb)",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: "0.92rem",
                cursor: "pointer",
                boxShadow: "0 8px 20px rgba(79, 70, 229, 0.28)",
              }}
            >
              <LogIn size={17} /> {currentUser ? "Switch to Admin Account" : "Sign In as Administrator"}
            </button>
            <button
              type="button"
              onClick={handleReturnToVault}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                padding: "11px 18px",
                borderRadius: "12px",
                border: "1.5px solid #e2e8f0",
                background: "#f8fafc",
                color: "#334155",
                fontWeight: 700,
                fontSize: "0.88rem",
                cursor: "pointer",
              }}
            >
              <ArrowLeft size={16} /> Back to Notes Vault
            </button>
          </div>
        </div>

        {isAuthOpen && (
          <Suspense fallback={null}>
            <AuthModal
              isOpen={isAuthOpen}
              currentUser={currentUser}
              initialTab="signin"
              isMaintenanceMode={Boolean(maintenanceState?.active)}
              onClose={() => setIsAuthOpen(false)}
              onAuthSuccess={(user) => {
                setIsAuthOpen(false);
                setCurrentUser(user);
                if (isUserAdminAccount(user)) {
                  loadAdminWorkspaceData(true);
                }
              }}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <ModalErrorBoundary onClose={handleReturnToVault}>
      <AdminModal
        isOpen={true}
        standalonePage={true}
        initialTab={activeTabFromUrl}
        onTabChange={handleAdminTabChange}
        onClose={handleReturnToVault}
        currentUser={currentUser}
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          if (isUserAdminAccount(user)) {
            loadAdminWorkspaceData(true);
          }
        }}
        notes={notes}
        onRefreshNotes={() => loadAdminWorkspaceData(true)}
        onDeleteNote={handleDeleteNoteFromState}
        branches={branches}
        allowNotesDownload={allowNotesDownload}
        onToggleDownloadAllowed={(val) => setAllowNotesDownload(Boolean(val))}
        onToggleNoteDownload={handleToggleNoteDownloadInState}
        maintenanceState={maintenanceState}
        onMaintenanceChange={setMaintenanceState}
      />
    </ModalErrorBoundary>
  );
}
