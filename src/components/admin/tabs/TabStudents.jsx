import { useState } from "react";
import { Trash2, Eye, Edit3, UserCheck, UserX, Activity, Search, ChevronLeft, ChevronRight, RefreshCw, RotateCcw, Smartphone, Laptop, BookOpen, Shield, Sliders, X, Filter, Download, Lock } from "lucide-react";
import { api } from "../../../api";
import AdminSubModal from "../AdminSubModal";

const MASTER_ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || "").toLowerCase();
const isMasterAdminStudent = (student) => {
  if (!student) return false;
  if (student.isMainAdmin || student.isMasterAdmin) return true;
  if (MASTER_ADMIN_EMAIL && student.email && student.email.toLowerCase() === MASTER_ADMIN_EMAIL) return true;
  return false;
};

export function formatRamDisplay(specs) {
  if (!specs) return "N/A";
  if (typeof specs === "string") {
    const cleaned = specs.trim();
    if (!cleaned || /\b(?:null|undefined|nan)\s*gb\b/i.test(cleaned)) return "Browser Hidden";
    return cleaned
      .replace(/(\d+)\s*GB\+\s*RAM\+/gi, "$1+ GB RAM")
      .replace(/(\d+)\+\s*GB\s*RAM\+/gi, "$1+ GB RAM")
      .replace(/(\d+)\s*GB\+\s*RAM/gi, "$1+ GB RAM")
      .replace(/\s*RAM\+\s*\(/gi, " RAM (")
      .replace(/\(\s*x86\s*\(64-bit\)\s*\)/gi, "(x64)")
      .replace(/x86\s*\(64-bit\)/gi, "x64")
      .replace(" (Browser Cap)", " (Cap)");
  }
  const mem = specs.memoryGB !== null && specs.memoryGB !== undefined ? Number(specs.memoryGB) : 0;
  const isCapped = Boolean(specs.memoryCapped || mem >= 8);
  if (mem > 0) {
    return isCapped ? `${mem}+ GB RAM (Cap)` : `${mem} GB RAM`;
  }
  if (specs.memoryLabel && typeof specs.memoryLabel === "string" && specs.memoryLabel.trim()) {
    const raw = specs.memoryLabel.trim();
    if (/\b(?:null|undefined|nan)\s*gb\b/i.test(raw)) return "Browser Hidden";
    return raw
      .replace(/(\d+)\s*GB\+\s*RAM\+/gi, "$1+ GB RAM")
      .replace(/(\d+)\+\s*GB\s*RAM\+/gi, "$1+ GB RAM")
      .replace(/(\d+)\s*GB\+\s*RAM/gi, "$1+ GB RAM")
      .replace(/\s*RAM\+\s*\(/gi, " RAM (")
      .replace(" (Browser Cap)", " (Cap)")
      .replace("Hidden by Safari/Firefox", "Hidden")
      .replace("Hidden by Safari", "Hidden");
  }
  return "Browser Hidden";
}

export function formatGpuDisplay(gpuRenderer) {
  const s = String(gpuRenderer || "").trim();
  if (!s || /^(?:null|undefined|n\/a|unknown)$/i.test(s)) return "";
  if (/^intel\s*\(\s*r?$/i.test(s)) return "Intel Graphics";
  if (/^adreno\s*\(\s*t?m?$/i.test(s)) return "Adreno GPU";
  if (/^radeon\s*\(\s*t?m?$/i.test(s)) return "AMD Radeon Graphics";
  if (/^brave$/i.test(s)) return "Privacy-Masked GPU (Brave)";
  return s
    .replace(/\((?:R|TM)$/i, "")
    .replace(/\((?:R|TM)\)/gi, "")
    .replace(/\s*\(\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatArchDisplay(arch) {
  const s = String(arch || "").trim();
  if (!s || /^(?:null|undefined)$/i.test(s)) return "";
  if (/^\(?\s*x86\s*\(64-bit\)\s*\)?$/i.test(s) || /^x64\s*\(64-bit\)$/i.test(s)) return "x64";
  if (/^\(?\s*arm\s*\(64-bit\)\s*\)?$/i.test(s) || /^arm64/i.test(s)) return "ARM64";
  return s.replace(/^\((.+)\)$/, "$1").trim();
}

export function formatOsDisplay(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  return s
    .replace(/\(\s*x86\s*\(64-bit\)\s*\)/gi, "(x64)")
    .replace(/x86\s*\(64-bit\)/gi, "x64")
    .replace(/\(\s*arm\s*\(64-bit\)\s*\)/gi, "(ARM64)")
    .replace(/arm\s*\(64-bit\)/gi, "ARM64")
    .replace(/•\s*x64\s*•\s*x64/gi, "• x64")
    .replace(/\s+/g, " ")
    .trim();
}

export function getDisplayRom(specs) {
  if (!specs) return "N/A";
  const label = `${specs.label || ""} ${specs.deviceName || ""} ${specs.brand || ""} ${specs.os || ""}`.toLowerCase();
  const isDesktopOs = /windows|macintosh|mac\s*os|macbook|linux|ubuntu|fedora|chromeos|chromebook/i.test(label) && !/android|iphone|ipad/i.test(label);
  const isMobile = isDesktopOs ? false : (typeof specs.isMobile === "boolean" ? specs.isMobile : /android|iphone|mobile/i.test(label));
  const isLegacyQuotaText = (v) => !v || /\b(?:null|undefined)gb\b|fast storage|quota|\d+\s*gb\s*q\b/i.test(String(v).trim());

  if (specs.realRomLabel && typeof specs.realRomLabel === "string" && !isLegacyQuotaText(specs.realRomLabel)) {
    return specs.realRomLabel.trim();
  }

  const romNum = Number(specs.realRomGB || specs.romGB || (Number(specs.storageGB) >= 32 ? specs.storageGB : 0));
  if (romNum >= 32) {
    return `~${romNum >= 1024 ? "1 TB" : `${romNum} GB`} ${isMobile ? "ROM" : "SSD"} (Est.)`;
  }

  const quotaGB = Number(specs.browserQuotaGB || 0);
  if (quotaGB > 0) {
    if (!isMobile) {
      if (quotaGB >= 420) return "~1 TB SSD (Est.)";
      if (quotaGB >= 200) return "~512 GB SSD (Est.)";
      if (quotaGB >= 90) return "~256 GB SSD (Est.)";
    } else {
      if (quotaGB >= 220) return "~512 GB ROM (Est.)";
      if (quotaGB >= 95) return "~256 GB ROM (Est.)";
      if (quotaGB >= 35) return "~128 GB ROM (Est.)";
    }
  }

  if (specs.storage && typeof specs.storage === "string" && !isLegacyQuotaText(specs.storage)) {
    return specs.storage.trim();
  }

  return isMobile ? "~128 GB ROM (Est.)" : "~256 GB SSD (Est.)";
}

export default function TabStudents(props) {
  const {
    DASHBOARD_TABS = [],
    dbRetentionDays = 90,
    handleAdjustStudentPurgeDays,
    handleDeleteAllStudents,
    handleDeleteStudent,
    handleToggleBlock,
    isHalfAdmin,
    loadStudentActivities,
    setEditingStudent,
    setStudentFilters,
    setStudentPage,
    setStudentSearch,
    resetStudentFilters,
    studentFilterFacets = null,
    studentFilters = null,
    studentPage = 1,
    studentSearch = "",
    students = [],
    studentsAllTotal = 0,
    studentsError,
    studentsLoading,
    studentsTotal = 0,
    studentsOnlineCount = 0,
    loadStudents,
  } = props;

  // Modals state
  const [viewingStudent, setViewingStudent] = useState(null);
  const [logStudent, setLogStudent] = useState(null);
  const [studentLogsLoading, setStudentLogsLoading] = useState(false);
  const [studentLogs, setStudentLogs] = useState({ sessions: [], securityLogs: [], activities: [] });
  const [activeLogSubTab, setActiveLogSubTab] = useState("sessions"); // sessions, security, activities
  const [terminatingSessionId, setTerminatingSessionId] = useState(null);
  const [terminatingAll, setTerminatingAll] = useState(false);

  // Filters state (synced server-side via AdminModal, with local fallback if standalone)
  const [localFilters, setLocalFilters] = useState({
    role: "all",
    status: "all",
    downloadPerm: "all",
    branch: "all",
    year: "all",
    mobileStatus: "all",
    device: "all",
    authProvider: "all",
    sort: "newest",
  });
  const activeFilters = studentFilters || localFilters;
  const updateFilter = (key, value) => {
    const applyNext = (prev) => ({ ...prev, [key]: value });
    if (typeof setStudentFilters === "function") {
      setStudentFilters(applyNext);
    } else {
      setLocalFilters(applyNext);
    }
    if (typeof setStudentPage === "function") {
      setStudentPage(1);
    }
  };
  const handleClearAllFilters = () => {
    if (typeof resetStudentFilters === "function") {
      resetStudentFilters();
    } else {
      setLocalFilters({
        role: "all",
        status: "all",
        downloadPerm: "all",
        branch: "all",
        year: "all",
        mobileStatus: "all",
        device: "all",
        authProvider: "all",
        sort: "newest",
      });
      if (typeof setStudentSearch === "function") setStudentSearch("");
      if (typeof setStudentPage === "function") setStudentPage(1);
    }
  };
  const roleFilter = activeFilters.role || "all";
  const statusFilter = activeFilters.status || "all";
  const downloadPermFilter = activeFilters.downloadPerm || "all";
  const branchFilter = activeFilters.branch || "all";
  const yearFilter = activeFilters.year || "all";
  const mobileStatusFilter = activeFilters.mobileStatus || "all";
  const deviceFilter = activeFilters.device || "all";
  const authProviderFilter = activeFilters.authProvider || "all";
  const sortFilter = activeFilters.sort || "newest";
  const activeFilterCount =
    (String(studentSearch || "").trim() ? 1 : 0) +
    (roleFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (downloadPermFilter !== "all" ? 1 : 0) +
    (branchFilter !== "all" ? 1 : 0) +
    (yearFilter !== "all" ? 1 : 0) +
    (mobileStatusFilter !== "all" ? 1 : 0) +
    (deviceFilter !== "all" ? 1 : 0) +
    (authProviderFilter !== "all" ? 1 : 0) +
    (sortFilter !== "newest" ? 1 : 0);

  const [migratingMobiles, setMigratingMobiles] = useState(false);
  const [mobileVaultReport, setMobileVaultReport] = useState(null);

  const handleSyncAndEncryptMobiles = async () => {
    if (migratingMobiles) return;
    if (
      !window.confirm(
        "🔐 Unify & Re-Encrypt All Student Mobiles?\n\n" +
          "This safely migrates all legacy-key, plainMobile, and plaintext numbers onto the active primary encryption key (CRYPTO_MASTER_KEY / JWT_SECRET), cleans exposed plainMobile fields, and refreshes Turso + RAM caches.\n\n" +
          "Zero Data Loss: Undecryptable locked records are never modified."
      )
    ) {
      return;
    }
    try {
      setMigratingMobiles(true);
      const res = await api.reencryptAllStudentMobiles();
      setMobileVaultReport({
        type: "success",
        message: res?.message || "Mobile encryption standardization completed.",
        report: res?.report || null,
      });
      if (typeof loadStudents === "function") {
        loadStudents(studentPage, studentSearch);
      }
    } catch (err) {
      setMobileVaultReport({
        type: "error",
        message: err?.message || "Mobile vault standardization failed.",
        report: null,
      });
    } finally {
      setMigratingMobiles(false);
    }
  };

  // Helper to format last seen or active time with precise hour & minute (hh:mm a)
  const formatLastSeen = (dateStr) => {
    if (!dateStr) return "Never logged in";
    const date = new Date(dateStr);
    const diffMs = Date.now() - date.getTime();
    if (isNaN(diffMs)) return "Never logged in";

    const timeStr = date.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });

    if (diffMs < 60000 && diffMs >= 0) return `Just now • ${timeStr}`;
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `${mins}m ago (${timeStr})`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) {
      const isToday = new Date().toDateString() === date.toDateString();
      return isToday ? `Today at ${timeStr} (${hours}h ago)` : `Yesterday at ${timeStr} (${hours}h ago)`;
    }
    const days = Math.floor(hours / 24);
    const dateFormatted = date.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
    });
    if (days === 1) return `Yesterday at ${timeStr}`;
    if (days < 30) return `${dateFormatted} at ${timeStr} (${days}d ago)`;
    return `${dateFormatted} at ${timeStr}`;
  };

  // Open Quick Logs Modal
  const handleOpenStudentLogs = async (student) => {
    setLogStudent(student);
    setStudentLogsLoading(true);
    setActiveLogSubTab("sessions");
    try {
      const [sessRes, actRes] = await Promise.all([
        api.getStudentSessions(student.id).catch(() => ({ sessions: [], securityLogs: [] })),
        api.getUserActivities(student.id).catch(() => ({ activities: [] }))
      ]);
      setStudentLogs({
        sessions: sessRes?.sessions || [],
        securityLogs: sessRes?.securityLogs || [],
        activities: actRes?.activities || []
      });
    } catch (err) {
      console.error("Failed to load logs:", err);
    } finally {
      setStudentLogsLoading(false);
    }
  };

  // Terminate Single Device in Quick Logs
  const handleTerminateQuickSingle = async (sessionId, deviceName) => {
    if (!logStudent) return;
    if (!window.confirm(`Logout & disconnect active device "${deviceName}" for ${logStudent.name}?`)) return;
    setTerminatingSessionId(sessionId);
    try {
      const res = await api.terminateStudentSession(logStudent.id, sessionId);
      if (res?.success) {
        setStudentLogs((prev) => ({
          ...prev,
          sessions: prev.sessions.filter((s) => s.sessionId !== sessionId)
        }));
      } else {
        alert(res?.message || "Failed to disconnect session");
      }
    } catch (err) {
      alert("Error: " + err.message);
    } finally {
      setTerminatingSessionId(null);
    }
  };

  // Terminate All Devices in Quick Logs
  const handleTerminateQuickAll = async () => {
    if (!logStudent) return;
    if (!window.confirm(`Terminate and logout ALL active devices for ${logStudent.name}?`)) return;
    setTerminatingAll(true);
    try {
      const res = await api.terminateAllStudentSessions(logStudent.id);
      if (res?.success) {
        setStudentLogs((prev) => ({ ...prev, sessions: [] }));
        alert("✅ All active devices logged out successfully.");
      } else {
        alert(res?.message || "Failed to disconnect all devices");
      }
    } catch (err) {
      alert("Error: " + err.message);
    } finally {
      setTerminatingAll(false);
    }
  };

  const hasReadableMobile = (s) => {
    const m = String(s?.mobile || "").trim();
    if (!m || m.startsWith("enc_gcm:")) return false;
    const low = m.toLowerCase();
    return low !== "n/a" && low !== "not set" && low !== "none" && low !== "null";
  };

  // Client-side safety filter (mirrors server-side filtering seamlessly across all facets)
  const filteredStudents = (students || []).filter((s) => {
    if (roleFilter !== "all") {
      if (roleFilter === "master" && !isMasterAdminStudent(s)) return false;
      if (roleFilter === "admin" && s.role !== "admin") return false;
      if (roleFilter === "half_admin" && s.role !== "half_admin") return false;
      if (roleFilter === "student" && (s.role === "admin" || s.role === "half_admin" || isMasterAdminStudent(s))) return false;
    }
    if (statusFilter !== "all") {
      if (statusFilter === "online" && !s.isOnline) return false;
      if (statusFilter === "recent" && !s.isOnline && !s.isRecentlyActive) return false;
      if (statusFilter === "active" && s.isBlocked) return false;
      if (statusFilter === "blocked" && !s.isBlocked) return false;
      if (statusFilter === "immune" && !s.neverPurge) return false;
      if (statusFilter === "expiring" && (s.neverPurge || (s.daysRemaining ?? 90) > 30)) return false;
      if (statusFilter === "download_allowed" && !s.canDownloadNotes) return false;
      if (statusFilter === "download_locked" && s.canDownloadNotes) return false;
    }
    if (downloadPermFilter === "allowed" && !s.canDownloadNotes) return false;
    if (downloadPermFilter === "locked" && s.canDownloadNotes) return false;
    if (branchFilter !== "all" && String(s.branch || "").trim().toLowerCase() !== branchFilter.toLowerCase()) return false;
    if (yearFilter !== "all" && String(s.year || "").trim().toLowerCase() !== yearFilter.toLowerCase()) return false;
    if (mobileStatusFilter === "has_mobile" && !hasReadableMobile(s)) return false;
    if (mobileStatusFilter === "no_mobile" && hasReadableMobile(s)) return false;
    if (deviceFilter === "mobile" && !s.deviceSpecs?.isMobile) return false;
    if (deviceFilter === "desktop" && (!s.deviceSpecs || s.deviceSpecs.isMobile)) return false;
    if (deviceFilter === "unknown" && s.deviceSpecs) return false;
    if (authProviderFilter === "google" && String(s.authProvider || "").toLowerCase() !== "google") return false;
    if (authProviderFilter === "email" && String(s.authProvider || "email").toLowerCase() === "google") return false;
    if (authProviderFilter === "passkey" && !(Number(s.passkeysCount) > 0)) return false;
    return true;
  });

  // Realtime global facet counts (platform-wide from server, with page fallback)
  const onlineCount = typeof studentsOnlineCount === "number" ? studentsOnlineCount : (students || []).filter((s) => s.isOnline).length;
  const downloadAllowedCount =
    typeof studentFilterFacets?.downloadAllowedCount === "number"
      ? studentFilterFacets.downloadAllowedCount
      : (students || []).filter((s) => Boolean(s.canDownloadNotes)).length;
  const downloadLockedCount =
    typeof studentFilterFacets?.downloadLockedCount === "number"
      ? studentFilterFacets.downloadLockedCount
      : (students || []).filter((s) => !s.canDownloadNotes).length;
  const blockedCount =
    typeof studentFilterFacets?.blockedCount === "number"
      ? studentFilterFacets.blockedCount
      : (students || []).filter((s) => Boolean(s.isBlocked)).length;
  const missingMobileCount =
    typeof studentFilterFacets?.missingMobileCount === "number"
      ? studentFilterFacets.missingMobileCount
      : (students || []).filter((s) => !hasReadableMobile(s)).length;
  const passkeyUsersCount =
    typeof studentFilterFacets?.passkeyUsersCount === "number"
      ? studentFilterFacets.passkeyUsersCount
      : (students || []).filter((s) => Number(s.passkeysCount) > 0).length;
  const branchOptions =
    Array.isArray(studentFilterFacets?.branches) && studentFilterFacets.branches.length > 0
      ? studentFilterFacets.branches
      : Array.from(new Set((students || []).map((s) => String(s.branch || "").trim()).filter((b) => b && b.toLowerCase() !== "n/a"))).sort();
  const yearOptions =
    Array.isArray(studentFilterFacets?.years) && studentFilterFacets.years.length > 0
      ? studentFilterFacets.years
      : Array.from(new Set((students || []).map((s) => String(s.year || "").trim()).filter((y) => y && y.toLowerCase() !== "n/a" && y.toLowerCase() !== "year n/a"))).sort();
  const platformTotalUsers = studentFilterFacets?.totalUsers || studentsAllTotal || studentsTotal || 0;

  // Export Students (CSV or JSON)
  const handleExportStudents = (format = "csv") => {
    if (!filteredStudents || filteredStudents.length === 0) {
      alert("No student records available to export.");
      return;
    }
    if (format === "csv") {
      const headers = [
        "Student ID", "Name", "Email", "Mobile", "College", "Branch",
        "Year", "Semester", "Roll Number", "Role", "Download & Print", "Status", "Immune",
        "Device & OS", "CPU & RAM", "GPU", "Screen", "Device Storage", "Last IP & Location",
        "Inactivity Threshold", "Days Remaining", "Scheduled Purge Date",
        "Registered At", "Last Login At"
      ];
      // CWE-1236: Neutralize Excel CSV Formula Injection (=, +, -, @, tab, CR)
      const safeCsvCell = (val) => {
        let s = String(val ?? "").replace(/"/g, '""');
        if (/^[=+@\-\t\r]/.test(s)) s = `'${s}`;
        return `"${s}"`;
      };
      const rows = filteredStudents.map((s) => [
        safeCsvCell(s.id || ""),
        safeCsvCell(s.name || ""),
        safeCsvCell(s.email || ""),
        safeCsvCell(s.mobile || ""),
        safeCsvCell(s.college || ""),
        safeCsvCell(s.branch || ""),
        safeCsvCell(s.year || ""),
        safeCsvCell(s.semester || ""),
        safeCsvCell(s.rollNumber || ""),
        safeCsvCell(s.role || "student"),
        safeCsvCell(s.canDownloadNotes ? "Allowed" : "Locked"),
        safeCsvCell(s.isBlocked ? "Blocked" : "Active"),
        safeCsvCell(s.neverPurge ? "Yes" : "No"),
        safeCsvCell(formatOsDisplay(s.deviceSpecs?.deviceName || s.deviceSpecs?.os || s.deviceSpecs?.label || "")),
        safeCsvCell(s.deviceSpecs?.cores ? `${s.deviceSpecs.cores} Threads, ${formatRamDisplay(s.deviceSpecs)}` : ""),
        safeCsvCell(formatGpuDisplay(s.deviceSpecs?.gpuRenderer) || ""),
        safeCsvCell(s.deviceSpecs?.screen || ""),
        safeCsvCell(`${getDisplayRom(s.deviceSpecs)}${s.deviceSpecs?.browserQuotaGB ? ` (${s.deviceSpecs.browserQuotaGB}GB Quota)` : ""}`),
        safeCsvCell([s.lastIp || s.deviceSpecs?.ip, s.lastLocation || s.deviceSpecs?.location].filter(Boolean).join(" • ")),
        safeCsvCell(`${s.effectiveThreshold || s.customInactivityDays || 90} days`),
        safeCsvCell(s.daysRemaining != null ? s.daysRemaining : 90),
        safeCsvCell(s.scheduledPurgeDate || ""),
        safeCsvCell(s.createdAt || ""),
        safeCsvCell(s.lastLoginAt || "")
      ]);
      const csvString = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
      const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `student_registry_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      document.body.removeChild(link);
    } else {
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(filteredStudents, null, 2));
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", `student_registry_${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    }
  };

  const getDeviceIcon = (deviceType) => {
    if (deviceType === "mobile") return <Smartphone size={16} color="#38bdf8" />;
    return <Laptop size={16} color="#34d399" />;
  };

  return (
    <div>
      {/* Top Search & Primary Actions Row */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", gap: "10px", flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: "8px", flex: 1, minWidth: "280px", flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ position: "relative", flex: 1, minWidth: "250px" }}>
            <Search size={15} style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#0284c7" }} />
            <input
              type="text"
              className="form-input"
              style={{ padding: "8px 34px 8px 34px", fontSize: "0.82rem", width: "100%" }}
              placeholder="Search name, email, mobile, roll no, college, branch, year, or IP..."
              value={studentSearch}
              onChange={(e) => {
                setStudentSearch(e.target.value);
                setStudentPage(1);
              }}
            />
            {studentSearch && (
              <button
                type="button"
                onClick={() => {
                  setStudentSearch("");
                  setStudentPage(1);
                }}
                style={{
                  position: "absolute",
                  right: "8px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "transparent",
                  border: "none",
                  color: "#64748b",
                  cursor: "pointer",
                  padding: "2px",
                  display: "inline-flex",
                  alignItems: "center",
                }}
                title="Clear search text"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Refresh Button */}
          {typeof loadStudents === "function" && (
            <button
              onClick={() => loadStudents(studentPage, studentSearch, activeFilters)}
              className="btn-secondary"
              style={{ padding: "8px 12px", fontSize: "0.82rem", display: "inline-flex", alignItems: "center", gap: "5px" }}
              title="Refresh students list from server"
            >
              <RefreshCw size={13} className={studentsLoading ? "spin" : ""} />
              <span>Refresh</span>
            </button>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          {/* Export Dropdown / Buttons */}
          <div style={{ display: "inline-flex", borderRadius: "6px", overflow: "hidden", border: "1px solid rgba(148, 163, 184, 0.35)" }}>
            <button
              onClick={() => handleExportStudents("csv")}
              className="btn-secondary"
              style={{ fontSize: "0.78rem", padding: "7px 11px", borderRadius: 0, border: "none", background: "rgba(255, 255, 255, 0.04)" }}
              title="Export currently filtered students to CSV"
            >
              📥 CSV Export
            </button>
            <button
              onClick={() => handleExportStudents("json")}
              className="btn-secondary"
              style={{ fontSize: "0.78rem", padding: "7px 10px", borderRadius: 0, borderLeft: "1px solid rgba(148, 163, 184, 0.25)", background: "rgba(255, 255, 255, 0.04)" }}
              title="Export currently filtered students to JSON"
            >
              JSON
            </button>
          </div>

          <button
            onClick={async () => {
              if (!window.confirm("⚠️ Remotely wipe and reset offline storage & IndexedDB cache for ALL students across the platform?\n\nThis increments the global cache epoch and triggers a background reset on all student phones with 0 database reads and 0 database writes.")) return;
              try {
                const res = await api.resetAllUsersStorageCache();
                alert(`✅ ${res.message || "Global storage reset dispatched."}`);
              } catch (err) {
                alert(`❌ Global reset failed: ${err.message}`);
              }
            }}
            className="btn-secondary"
            style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.8rem", padding: "7px 12px", border: "1px solid rgba(168, 85, 247, 0.4)", color: "#7e22ce", background: "rgba(168, 85, 247, 0.08)" }}
            title="Zero Database Cost: Remote-purges IndexedDB & Service Worker caches on all student phones"
          >
            <RotateCcw size={13} />
            <span>Reset All Caches</span>
          </button>

          {!isHalfAdmin && (
            <button
              type="button"
              onClick={handleSyncAndEncryptMobiles}
              disabled={migratingMobiles}
              className="btn-secondary"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "0.8rem",
                padding: "7px 12px",
                border: "1px solid rgba(16, 185, 129, 0.45)",
                color: "#047857",
                background: "rgba(16, 185, 129, 0.1)",
                cursor: migratingMobiles ? "wait" : "pointer",
                fontWeight: 700,
              }}
              title="Re-encrypt & standardize all student mobile numbers onto one unified encryption key and refresh caches"
            >
              <Shield size={13} />
              <span>{migratingMobiles ? "Syncing Mobiles..." : "🔐 Sync & Encrypt Mobiles"}</span>
            </button>
          )}

          {!isHalfAdmin && (
            <button
              onClick={handleDeleteAllStudents}
              className="btn-danger"
              style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.8rem", padding: "7px 12px" }}
            >
              <Trash2 size={13} />
              <span>Move All to Vault</span>
            </button>
          )}
        </div>
      </div>

      {/* Clear-Find Quick Filter Chips + Structured Multi-Facet Filter Bar */}
      <div
        style={{
          marginBottom: "14px",
          padding: "11px 13px",
          borderRadius: "12px",
          background: "rgba(248, 250, 252, 0.92)",
          border: "1px solid #e2e8f0",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
        }}
      >
        {/* Row A: 1-Click Quick-Find Pills with Platform-Wide Counts */}
        <div style={{ display: "flex", alignItems: "center", gap: "7px", flexWrap: "wrap" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "0.73rem", fontWeight: 800, color: "#475569", marginRight: "2px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
            <Filter size={12} color="#0284c7" /> Quick Find:
          </span>

          {/* 🟢 Online Users */}
          <button
            type="button"
            onClick={() => updateFilter("status", statusFilter === "online" ? "all" : "online")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "5px 11px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: 700,
              background: statusFilter === "online" ? "#10b981" : "#ecfdf5",
              color: statusFilter === "online" ? "#ffffff" : "#047857",
              border: `1.5px solid ${statusFilter === "online" ? "#10b981" : "#a7f3d0"}`,
              cursor: "pointer",
              boxShadow: statusFilter === "online" ? "0 2px 8px rgba(16, 185, 129, 0.3)" : "none",
              transition: "all 0.15s ease",
            }}
            title="Show students currently active / online on the site"
          >
            <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: statusFilter === "online" ? "#ffffff" : "#10b981", display: "inline-block" }} />
            <span>Online ({onlineCount})</span>
          </button>

          {/* 🔓 Download & Print Allowed (Dedicated 1-Click Filter) */}
          <button
            type="button"
            onClick={() => updateFilter("downloadPerm", downloadPermFilter === "allowed" ? "all" : "allowed")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 11px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: 700,
              background: downloadPermFilter === "allowed" ? "#0284c7" : "#f0f9ff",
              color: downloadPermFilter === "allowed" ? "#ffffff" : "#0369a1",
              border: `1.5px solid ${downloadPermFilter === "allowed" ? "#0284c7" : "#7dd3fc"}`,
              cursor: "pointer",
              boxShadow: downloadPermFilter === "allowed" ? "0 2px 8px rgba(2, 132, 199, 0.3)" : "none",
              transition: "all 0.15s ease",
            }}
            title="Find all students granted per-student Download & Print permission"
          >
            <Download size={12} />
            <span>🔓 Download &amp; Print Allowed ({downloadAllowedCount})</span>
          </button>

          {/* 🔒 Download & Print Locked (Read-Only) */}
          <button
            type="button"
            onClick={() => updateFilter("downloadPerm", downloadPermFilter === "locked" ? "all" : "locked")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 11px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: 700,
              background: downloadPermFilter === "locked" ? "#d97706" : "#fffbeb",
              color: downloadPermFilter === "locked" ? "#ffffff" : "#b45309",
              border: `1.5px solid ${downloadPermFilter === "locked" ? "#d97706" : "#fde68a"}`,
              cursor: "pointer",
              transition: "all 0.15s ease",
            }}
            title="Find all students in Read-Only mode (Download & Print locked)"
          >
            <Lock size={12} />
            <span>🔒 Read-Only / Locked ({downloadLockedCount})</span>
          </button>

          {/* 🚫 Blocked Accounts */}
          <button
            type="button"
            onClick={() => updateFilter("status", statusFilter === "blocked" ? "all" : "blocked")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 11px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: 700,
              background: statusFilter === "blocked" ? "#dc2626" : "#fef2f2",
              color: statusFilter === "blocked" ? "#ffffff" : "#b91c1c",
              border: `1.5px solid ${statusFilter === "blocked" ? "#dc2626" : "#fecaca"}`,
              cursor: "pointer",
              transition: "all 0.15s ease",
            }}
            title="Show blocked accounts"
          >
            <span>🚫 Blocked ({blockedCount})</span>
          </button>

          {/* 📞 Missing Mobile */}
          <button
            type="button"
            onClick={() => updateFilter("mobileStatus", mobileStatusFilter === "no_mobile" ? "all" : "no_mobile")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 11px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: 700,
              background: mobileStatusFilter === "no_mobile" ? "#7c3aed" : "#f5f3ff",
              color: mobileStatusFilter === "no_mobile" ? "#ffffff" : "#6d28d9",
              border: `1.5px solid ${mobileStatusFilter === "no_mobile" ? "#7c3aed" : "#ddd6fe"}`,
              cursor: "pointer",
              transition: "all 0.15s ease",
            }}
            title="Find accounts without a readable mobile number"
          >
            <span>📞 Missing Mobile ({missingMobileCount})</span>
          </button>

          {/* 🔐 Passkey Users */}
          <button
            type="button"
            onClick={() => updateFilter("authProvider", authProviderFilter === "passkey" ? "all" : "passkey")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 11px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: 700,
              background: authProviderFilter === "passkey" ? "#0f766e" : "#f0fdfa",
              color: authProviderFilter === "passkey" ? "#ffffff" : "#0f766e",
              border: `1.5px solid ${authProviderFilter === "passkey" ? "#0f766e" : "#99f6e4"}`,
              cursor: "pointer",
              transition: "all 0.15s ease",
            }}
            title="Find users with FIDO2 biometric passkeys registered"
          >
            <span>🔐 Passkeys ({passkeyUsersCount})</span>
          </button>

          {/* Match Summary & Clear All Button */}
          <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#475569" }}>
              {activeFilterCount > 0
                ? `Found ${studentsTotal} of ${platformTotalUsers} students`
                : `Total ${platformTotalUsers} students`}
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleClearAllFilters}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  padding: "4px 10px",
                  borderRadius: "16px",
                  fontSize: "0.74rem",
                  fontWeight: 800,
                  background: "#fee2e2",
                  color: "#b91c1c",
                  border: "1px solid #fca5a5",
                  cursor: "pointer",
                }}
                title="Reset all active search and dropdown filters"
              >
                <X size={12} />
                <span>Clear Filters ({activeFilterCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Row B: Structured Multi-Facet Dropdown Filters for Clear Finding */}
        <div style={{ display: "flex", gap: "7px", flexWrap: "wrap", alignItems: "center" }}>
          {/* Role Filter */}
          <select
            className="form-input"
            value={roleFilter}
            onChange={(e) => updateFilter("role", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: roleFilter !== "all" ? 700 : 500, borderColor: roleFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by user role"
          >
            <option value="all">All Roles</option>
            <option value="student">🎓 Students Only</option>
            <option value="half_admin">⚡ Half Admins Only</option>
            <option value="admin">👑 Full Admins Only</option>
            <option value="master">👑 Master Admin Only</option>
          </select>

          {/* Status Filter */}
          <select
            className="form-input"
            value={statusFilter}
            onChange={(e) => updateFilter("status", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: statusFilter !== "all" ? 700 : 500, borderColor: statusFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by account status & activity"
          >
            <option value="all">All Statuses</option>
            <option value="online">🟢 Online Now (Active on Site)</option>
            <option value="recent">🟡 Recently Active (&lt;15m)</option>
            <option value="active">✅ Active Accounts</option>
            <option value="blocked">🚫 Blocked Accounts</option>
            <option value="immune">🛡️ Immune (Never Purged)</option>
            <option value="expiring">⏳ Expiring Soon (&lt;30d)</option>
          </select>

          {/* Download & Print Permission Filter */}
          <select
            className="form-input"
            value={downloadPermFilter}
            onChange={(e) => updateFilter("downloadPerm", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: downloadPermFilter !== "all" ? 700 : 500, borderColor: downloadPermFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by per-student Download & Print permission"
          >
            <option value="all">All Download &amp; Print</option>
            <option value="allowed">🔓 Download &amp; Print Allowed ({downloadAllowedCount})</option>
            <option value="locked">🔒 Download &amp; Print Locked ({downloadLockedCount})</option>
          </select>

          {/* Branch Filter */}
          <select
            className="form-input"
            value={branchFilter}
            onChange={(e) => updateFilter("branch", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: branchFilter !== "all" ? 700 : 500, borderColor: branchFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by academic branch"
          >
            <option value="all">All Branches</option>
            {branchOptions.map((br) => (
              <option key={br} value={br}>
                📚 {br}
              </option>
            ))}
          </select>

          {/* Year Filter */}
          <select
            className="form-input"
            value={yearFilter}
            onChange={(e) => updateFilter("year", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: yearFilter !== "all" ? 700 : 500, borderColor: yearFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by academic year"
          >
            <option value="all">All Years</option>
            {yearOptions.map((yr) => (
              <option key={yr} value={yr}>
                🎓 {yr}
              </option>
            ))}
          </select>

          {/* Mobile Filter */}
          <select
            className="form-input"
            value={mobileStatusFilter}
            onChange={(e) => updateFilter("mobileStatus", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: mobileStatusFilter !== "all" ? 700 : 500, borderColor: mobileStatusFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by mobile number status"
          >
            <option value="all">All Mobiles</option>
            <option value="has_mobile">📞 Mobile Available</option>
            <option value="no_mobile">⚠️ Missing Mobile ({missingMobileCount})</option>
          </select>

          {/* Device Type Filter */}
          <select
            className="form-input"
            value={deviceFilter}
            onChange={(e) => updateFilter("device", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: deviceFilter !== "all" ? 700 : 500, borderColor: deviceFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by student device type"
          >
            <option value="all">All Devices</option>
            <option value="mobile">📱 Mobile{typeof studentFilterFacets?.mobileDeviceCount === "number" ? ` (${studentFilterFacets.mobileDeviceCount})` : ""}</option>
            <option value="desktop">💻 Desktop{typeof studentFilterFacets?.desktopDeviceCount === "number" ? ` (${studentFilterFacets.desktopDeviceCount})` : ""}</option>
            <option value="unknown">❓ Not Synced</option>
          </select>

          {/* Login / Security Method Filter */}
          <select
            className="form-input"
            value={authProviderFilter}
            onChange={(e) => updateFilter("authProvider", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: authProviderFilter !== "all" ? 700 : 500, borderColor: authProviderFilter !== "all" ? "#0284c7" : undefined }}
            title="Filter by login method or FIDO2 passkey"
          >
            <option value="all">All Logins</option>
            <option value="google">🔵 Google Sign-In</option>
            <option value="email">📧 Email / Password</option>
            <option value="passkey">🔐 Has Passkey ({passkeyUsersCount})</option>
          </select>

          {/* Sort Order */}
          <select
            className="form-input"
            value={sortFilter}
            onChange={(e) => updateFilter("sort", e.target.value)}
            style={{ width: "auto", fontSize: "0.78rem", padding: "6px 10px", fontWeight: sortFilter !== "newest" ? 700 : 500, borderColor: sortFilter !== "newest" ? "#0284c7" : undefined }}
            title="Sort student list"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="last_active">Sort: Recently Active</option>
            <option value="name_asc">Sort: Name (A → Z)</option>
            <option value="expiring_soon">Sort: Expiring Soonest</option>
            <option value="oldest">Sort: Oldest First</option>
          </select>
        </div>
      </div>

      {mobileVaultReport && (
        <div
          style={{
            marginBottom: "12px",
            padding: "11px 14px",
            borderRadius: "10px",
            background:
              mobileVaultReport.type === "error"
                ? "rgba(239, 68, 68, 0.14)"
                : "rgba(16, 185, 129, 0.12)",
            border:
              mobileVaultReport.type === "error"
                ? "1px solid rgba(239, 68, 68, 0.4)"
                : "1px solid rgba(16, 185, 129, 0.35)",
            color: mobileVaultReport.type === "error" ? "#fca5a5" : "#a7f3d0",
            fontSize: "0.8rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "12px",
          }}
        >
          <div style={{ lineHeight: 1.5 }}>
            <div style={{ fontWeight: 800 }}>
              {mobileVaultReport.type === "error" ? "❌" : "🔐"} {mobileVaultReport.message}
            </div>
            {mobileVaultReport.report && (
              <div style={{ fontSize: "0.74rem", opacity: 0.92, marginTop: "4px" }}>
                Scanned: <strong>{mobileVaultReport.report.totalScanned}</strong> • Migrated:{" "}
                <strong>{mobileVaultReport.report.migratedTotal}</strong> (Legacy Key:{" "}
                {mobileVaultReport.report.migratedFromLegacyKey}, PlainMobile:{" "}
                {mobileVaultReport.report.migratedFromPlainMobile}, Plaintext:{" "}
                {mobileVaultReport.report.migratedFromPlaintext}) • Already Unified:{" "}
                <strong>{mobileVaultReport.report.alreadyUnified}</strong> • Locked (Needs Legacy Key):{" "}
                <strong>{mobileVaultReport.report.unrecoverableLocked}</strong> • Key:{" "}
                <code>
                  {mobileVaultReport.report.vaultKeyStatus?.keySource}#
                  {mobileVaultReport.report.vaultKeyStatus?.keyFingerprint}
                </code>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMobileVaultReport(null)}
            style={{
              background: "transparent",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              fontWeight: 800,
              fontSize: "0.9rem",
              padding: "0 4px",
            }}
            title="Dismiss notice"
          >
            ✕
          </button>
        </div>
      )}

      {studentsError && (
        <div
          style={{
            background: "rgba(244, 63, 94, 0.12)",
            border: "1px solid rgba(244, 63, 94, 0.35)",
            color: "#fca5a5",
            padding: "12px 16px",
            borderRadius: "10px",
            marginBottom: "16px",
            fontSize: "0.86rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ fontSize: "1.1rem" }}>⚠️</span>
            <span>
              {String(studentsError).includes("<") || String(studentsError).includes("Suspended") || String(studentsError).includes("DOCTYPE") || String(studentsError).includes("html")
                ? "Backend cluster node is waking up from sleep. Click Refresh below to load students."
                : studentsError}
            </span>
          </div>
          {typeof loadStudents === "function" && (
            <button
              type="button"
              onClick={() => loadStudents()}
              disabled={studentsLoading}
              style={{
                background: "linear-gradient(135deg, #0284c7 0%, #3b82f6 100%)",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                padding: "6px 14px",
                fontSize: "0.8rem",
                fontWeight: 700,
                cursor: studentsLoading ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <RefreshCw size={12} className={studentsLoading ? "spin" : ""} />
              <span>{studentsLoading ? "Loading..." : "Refresh Student Registry"}</span>
            </button>
          )}
        </div>
      )}

      {/* Student Registry Table */}
      <div style={{ background: "rgba(15, 23, 42, 0.55)", border: "1px solid rgba(56, 189, 248, 0.2)", borderRadius: "var(--radius-lg)", overflow: "hidden", boxShadow: "0 8px 30px rgba(0, 0, 0, 0.35)" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem", textAlign: "left" }}>
          <thead>
            <tr style={{ background: "rgba(255, 255, 255, 0.04)", borderBottom: "1px solid rgba(56, 189, 248, 0.2)", color: "#cbd5e1", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.5px" }}>
              <th style={{ padding: "12px 16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <UserCheck size={13} style={{ color: "#38bdf8" }} />
                  <span>STUDENT NAME &amp; EMAIL</span>
                </div>
              </th>
              <th style={{ padding: "12px 16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <BookOpen size={13} style={{ color: "#818cf8" }} />
                  <span>COLLEGE, BRANCH &amp; YEAR</span>
                </div>
              </th>
              <th style={{ padding: "12px 16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <Laptop size={13} style={{ color: "#38bdf8" }} />
                  <span>DEVICE, HARDWARE &amp; NETWORK</span>
                </div>
              </th>
              <th style={{ padding: "12px 16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <Shield size={13} style={{ color: "#fbbf24" }} />
                  <span>ROLE</span>
                </div>
              </th>
              <th style={{ padding: "12px 16px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <Activity size={13} style={{ color: "#34d399" }} />
                  <span>STATUS</span>
                </div>
              </th>
              <th style={{ padding: "12px 16px", textAlign: "right" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "6px" }}>
                  <Sliders size={13} style={{ color: "#c084fc" }} />
                  <span>ACTIONS</span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {studentsLoading ? (
              <tr>
                <td colSpan={6} style={{ padding: "40px", textAlign: "center", color: "var(--text-dim)" }}>
                  <div className="spinner" style={{ width: "24px", height: "24px", margin: "0 auto 8px" }} />
                  Loading student registry...
                </td>
              </tr>
            ) : filteredStudents.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: "40px", textAlign: "center", color: "var(--text-dim)" }}>
                  <div style={{ marginBottom: activeFilterCount > 0 ? "10px" : 0 }}>
                    No students found matching your search or filters.
                  </div>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllFilters}
                      className="btn-secondary"
                      style={{ padding: "6px 14px", fontSize: "0.78rem", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "5px" }}
                    >
                      <X size={13} />
                      <span>Clear All Filters ({activeFilterCount})</span>
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              filteredStudents.map((student) => (
                <tr key={student.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                  <td style={{ padding: "12px 16px" }}>
                    <div
                      style={{ fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}
                      onClick={() => setViewingStudent(student)}
                      title="Click to view complete student profile and details"
                    >
                      <span className="student-name-text" style={{ color: "#0f172a", fontWeight: 800, textDecoration: "underline", textDecorationColor: "#64748b" }}>
                        {student.name || "Student"}
                      </span>
                      {isMasterAdminStudent(student) && (
                        <span style={{ color: "#92400e", background: "#fef3c7", border: "1px solid #fcd34d", padding: "1px 6px", borderRadius: "4px", fontSize: "0.7rem", fontWeight: 800 }}>👑 Master Admin</span>
                      )}
                    </div>
                    <div style={{ fontSize: "0.75rem", color: "#0284c7", marginTop: "2px", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", fontWeight: 600 }}>
                      <span style={{ color: "#0284c7" }}>{student.email}</span>
                      <span
                        onClick={() => setEditingStudent && setEditingStudent(student)}
                        title="Click to view or update student mobile number"
                        style={{
                          color: student.mobile && !student.mobile.startsWith("enc_gcm:") && student.mobile !== "N/A" && student.mobile !== "Not Set" ? "#0369a1" : "#92400e",
                          fontWeight: 700,
                          cursor: "pointer",
                          background: student.mobile && !student.mobile.startsWith("enc_gcm:") && student.mobile !== "N/A" && student.mobile !== "Not Set" ? "#f0f9ff" : "#fffbeb",
                          padding: "1px 6px",
                          borderRadius: "4px",
                          border: `1px solid ${student.mobile && !student.mobile.startsWith("enc_gcm:") && student.mobile !== "N/A" && student.mobile !== "Not Set" ? "#bae6fd" : "#fde68a"}`,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "3px",
                        }}
                      >
                        📞 {student.mobile && !student.mobile.startsWith("enc_gcm:") && student.mobile !== "N/A" && student.mobile !== "Not Set" ? student.mobile : "Set Mobile"}
                      </span>
                      {student.deviceSpecs && (
                        <span
                          style={{
                            fontSize: "0.68rem",
                            color: "#0369a1",
                            background: "#e0f2fe",
                            border: "1px solid #7dd3fc",
                            padding: "1px 7px",
                            borderRadius: "4px",
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                          onClick={() => setViewingStudent(student)}
                          title={[
                            formatOsDisplay(student.deviceSpecs.deviceName || student.deviceSpecs.label || ""),
                            student.deviceSpecs.cores ? `${student.deviceSpecs.cores} Threads • ${formatRamDisplay(student.deviceSpecs)}` : "",
                            student.deviceSpecs.gpuRenderer ? `GPU: ${formatGpuDisplay(student.deviceSpecs.gpuRenderer)}` : "",
                            student.deviceSpecs.browserQuotaGB ? `Quota: ${student.deviceSpecs.browserQuotaGB}GB` : "",
                            student.deviceSpecs.screen ? `Screen: ${student.deviceSpecs.screen}` : "",
                          ].filter(Boolean).join(" | ")}
                        >
                          <span>{student.deviceSpecs.isMobile ? "📱" : "💻"} {formatOsDisplay(student.deviceSpecs.os) || (student.deviceSpecs.isMobile ? "Mobile" : "Desktop")}</span>
                          {student.deviceSpecs.cores ? (
                            <>
                              <span style={{ color: "#0284c7" }}>•</span>
                              <span>{student.deviceSpecs.cores}T / {formatRamDisplay(student.deviceSpecs)}</span>
                            </>
                          ) : null}
                          <span style={{ color: "#0284c7" }}>•</span>
                          <span style={{ color: "#0284c7" }}>
                            💾 {getDisplayRom(student.deviceSpecs)}
                          </span>
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "3px", flexWrap: "wrap" }}>
                      <span
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          padding: "1px 6px",
                          borderRadius: "4px",
                          background: student.neverPurge ? "#ecfdf5" : "#fffbeb",
                          color: student.neverPurge ? "#047857" : "#b45309",
                          border: `1px solid ${student.neverPurge ? "#a7f3d0" : "#fde68a"}`,
                        }}
                      >
                        ⏳ {student.neverPurge ? "🛡️ Immune (Never Purged)" : `${student.daysRemaining != null ? student.daysRemaining : (dbRetentionDays || 90)}d to purge`}
                      </span>
                      {!student.neverPurge && student.scheduledPurgeDate && (
                        <span style={{ fontSize: "0.68rem", color: "#475569", fontWeight: 500 }}>
                          • Scheduled: {student.scheduledPurgeDate}
                        </span>
                      )}
                      {((student.viewsCount || 0) > 0 || (student.downloadsCount || 0) > 0 || student.lastNoteActivity) && (
                        <button
                          type="button"
                          onClick={() => handleOpenStudentLogs(student)}
                          title="Click to inspect Note Views vs Downloads & Academic Trail"
                          style={{
                            fontSize: "0.68rem",
                            fontWeight: 700,
                            padding: "1px 7px",
                            borderRadius: "4px",
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            background: student.lastNoteActivity?.type === "download" ? "#ecfdf5" : "#eff6ff",
                            color: student.lastNoteActivity?.type === "download" ? "#047857" : "#0369a1",
                            border: `1px solid ${student.lastNoteActivity?.type === "download" ? "#a7f3d0" : "#bae6fd"}`,
                          }}
                        >
                          <span>👁️ {student.viewsCount || 0}</span>
                          <span>•</span>
                          <span>📥 {student.downloadsCount || 0}</span>
                          {student.lastNoteActivity && (
                            <>
                              <span>•</span>
                              <span style={{ maxWidth: "155px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {student.lastNoteActivity.type === "download" ? "DL:" : "Read:"} {student.lastNoteActivity.noteTitle}
                              </span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "12px 16px" }}>
                    <div style={{ fontWeight: 700, color: "#0f172a" }}>{student.college || "General University"}</div>
                    <div style={{ fontSize: "0.74rem", color: "#334155", marginTop: "2px", display: "flex", gap: "6px", flexWrap: "wrap", fontWeight: 500 }}>
                      {student.course && (
                        <span style={{ color: "#4f46e5", fontWeight: 700 }}>{student.course}</span>
                      )}
                      {student.branch && (
                        <span style={{ color: "#0284c7", fontWeight: 700 }}>{student.branch}</span>
                      )}
                      <span style={{ color: "#475569", fontWeight: 600 }}>{student.year || "Year N/A"}</span>
                      {student.rollNumber && student.rollNumber !== "N/A" && (
                        <span style={{ color: "#64748b", fontFamily: "monospace", fontSize: "0.7rem" }}>#{student.rollNumber}</span>
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "12px 16px", maxWidth: "290px" }}>
                    {student.deviceSpecs ? (
                      <div
                        onClick={() => setViewingStudent(student)}
                        style={{ cursor: "pointer", display: "flex", flexDirection: "column", gap: "3px" }}
                        title="Click to inspect complete Hardware, GPU, Display, Storage & Network Telemetry"
                      >
                        <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "#0f172a", display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                          <span>{student.deviceSpecs.isMobile ? "📱" : "💻"}</span>
                          <span>
                            {formatOsDisplay(student.deviceSpecs.os) || (student.deviceSpecs.isMobile ? "Mobile" : "Desktop")}
                            {formatArchDisplay(student.deviceSpecs.architecture) ? ` • ${formatArchDisplay(student.deviceSpecs.architecture)}` : ""}
                          </span>
                          {(student.deviceSpecs.browserWithVer || student.deviceSpecs.browser) && (
                            <span style={{ fontSize: "0.68rem", color: "#0284c7", fontWeight: 600 }}>
                              • {student.deviceSpecs.browserWithVer || student.deviceSpecs.browser}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: "0.7rem", color: "#334155", fontWeight: 600, display: "flex", gap: "5px", flexWrap: "wrap" }}>
                          {student.deviceSpecs.cores ? <span>⚡ {student.deviceSpecs.cores}T / {formatRamDisplay(student.deviceSpecs)}</span> : null}
                          <span
                            style={{ color: "#0891b2" }}
                            title={student.deviceSpecs.browserQuotaGB > 0 ? `Browser Web Cache Quota: ${student.deviceSpecs.browserQuotaGB} GB` : undefined}
                          >
                            💾 {getDisplayRom(student.deviceSpecs)}
                          </span>
                          {student.deviceSpecs.batteryLevel !== null && student.deviceSpecs.batteryLevel !== undefined && (
                            <span>🔋 {student.deviceSpecs.batteryLevel}%{student.deviceSpecs.batteryCharging ? "⚡" : ""}</span>
                          )}
                        </div>
                        {student.deviceSpecs.gpuRenderer && (
                          <div style={{ fontSize: "0.67rem", color: "#475569", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "260px" }} title={formatGpuDisplay(student.deviceSpecs.gpuRenderer)}>
                            🎮 {formatGpuDisplay(student.deviceSpecs.gpuRenderer)}
                          </div>
                        )}
                        {(student.lastIp || student.deviceSpecs.ip || student.lastLocation || student.deviceSpecs.location) && (
                          <div style={{ fontSize: "0.67rem", color: "#64748b", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                            {(student.lastIp || student.deviceSpecs.ip) && (
                              <span>🌐 <code>{student.lastIp || student.deviceSpecs.ip}</code></span>
                            )}
                            {(student.lastLocation || student.deviceSpecs.location) && (
                              <span>📍 {student.lastLocation || student.deviceSpecs.location}</span>
                            )}
                            {student.deviceSpecs.networkType && (
                              <span>📶 {student.deviceSpecs.networkType}</span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                        {student.lastIp ? (
                          <div>🌐 <code>{student.lastIp}</code>{student.lastLocation ? ` • 📍 ${student.lastLocation}` : ""}</div>
                        ) : (
                          <span>Awaiting next login sync</span>
                        )}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "12px 16px" }}>
                    <span
                      style={{
                        padding: "3px 9px",
                        borderRadius: "6px",
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        background:
                          isMasterAdminStudent(student)
                            ? "#fef3c7"
                            : student.role === "admin"
                            ? "#fffbeb"
                            : student.role === "half_admin"
                            ? "#ede9fe"
                            : "#f1f5f9",
                        color:
                          isMasterAdminStudent(student)
                            ? "#92400e"
                            : student.role === "admin"
                            ? "#b45309"
                            : student.role === "half_admin"
                            ? "#6d28d9"
                            : "#1e293b",
                        border: `1px solid ${
                          isMasterAdminStudent(student)
                            ? "#fcd34d"
                            : student.role === "admin"
                            ? "#fde68a"
                            : student.role === "half_admin"
                            ? "#c4b5fd"
                            : "#cbd5e1"
                        }`,
                      }}
                    >
                      {isMasterAdminStudent(student)
                        ? "👑 MASTER ADMIN"
                        : student.role === "admin"
                        ? "👑 FULL ADMIN"
                        : student.role === "half_admin"
                        ? "⚡ HALF ADMIN"
                        : "🎓 STUDENT"}
                    </span>
                    <div style={{ marginTop: "5px" }}>
                      {student.canDownloadNotes ? (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "3px",
                            padding: "2px 7px",
                            borderRadius: "5px",
                            fontSize: "0.67rem",
                            fontWeight: 800,
                            background: "#ecfdf5",
                            color: "#047857",
                            border: "1px solid #a7f3d0",
                          }}
                          title="Special per-student Download & Print access granted"
                        >
                          🔓 Download &amp; Print
                        </span>
                      ) : (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "3px",
                            padding: "2px 7px",
                            borderRadius: "5px",
                            fontSize: "0.66rem",
                            fontWeight: 600,
                            background: "#f8fafc",
                            color: "#64748b",
                            border: "1px solid #e2e8f0",
                          }}
                          title="Read-Only mode when global downloads are paused"
                        >
                          🔒 Read-Only
                        </span>
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "12px 16px" }}>
                    {student.isBlocked ? (
                      <span style={{ color: "#b91c1c", fontWeight: 800, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        <UserX size={14} /> Blocked
                      </span>
                    ) : student.isOnline ? (
                      <div>
                        <span
                          style={{
                            background: "#ecfdf5",
                            color: "#047857",
                            border: "1px solid #a7f3d0",
                            padding: "3px 9px",
                            borderRadius: "20px",
                            fontWeight: 800,
                            fontSize: "0.72rem",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                            boxShadow: "0 1px 4px rgba(16, 185, 129, 0.2)",
                          }}
                        >
                          <span
                            style={{
                              width: "7px",
                              height: "7px",
                              borderRadius: "50%",
                              background: "#10b981",
                              boxShadow: "0 0 8px #10b981",
                              display: "inline-block",
                            }}
                          />
                          Online Now
                        </span>
                        <div style={{ fontSize: "0.68rem", color: "#059669", fontWeight: 600, marginTop: "2px" }}>
                          Active on site • Live ({new Date(student.lastActiveAt || Date.now()).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })})
                        </div>
                      </div>
                    ) : student.isRecentlyActive ? (
                      <div>
                        <span
                          style={{
                            background: "#fef3c7",
                            color: "#b45309",
                            border: "1px solid #fcd34d",
                            padding: "3px 9px",
                            borderRadius: "20px",
                            fontWeight: 700,
                            fontSize: "0.72rem",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                          }}
                        >
                          <span
                            style={{
                              width: "7px",
                              height: "7px",
                              borderRadius: "50%",
                              background: "#f59e0b",
                              display: "inline-block",
                            }}
                          />
                          Away (&lt;15m)
                        </span>
                        <div style={{ fontSize: "0.68rem", color: "#64748b", fontWeight: 500, marginTop: "2px" }}>
                          Seen {formatLastSeen(student.lastActiveAt || student.lastLoginAt)}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <span
                          style={{
                            color: "#64748b",
                            fontWeight: 600,
                            fontSize: "0.74rem",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                          }}
                        >
                          <span
                            style={{
                              width: "6px",
                              height: "6px",
                              borderRadius: "50%",
                              background: "#94a3b8",
                              display: "inline-block",
                            }}
                          />
                          Offline
                        </span>
                        <div style={{ fontSize: "0.68rem", color: "#94a3b8", fontWeight: 500, marginTop: "2px" }}>
                          {formatLastSeen(student.lastActiveAt || student.lastLoginAt)}
                        </div>
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "12px 16px", textAlign: "right" }}>
                    <div style={{ display: "inline-flex", gap: "5px", alignItems: "center" }}>
                      {/* View Details Modal Trigger */}
                      <button
                        onClick={() => setViewingStudent(student)}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(56, 189, 248, 0.12)", color: "#38bdf8" }}
                        title="View Complete Student Details"
                      >
                        <Eye size={14} />
                      </button>

                      {/* Quick Logs & Devices Inspector */}
                      <button
                        onClick={() => handleOpenStudentLogs(student)}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(6, 182, 212, 0.15)", color: "var(--accent-cyan)" }}
                        title="Quick View Activity Logs, Security Events & Active Devices"
                      >
                        <Activity size={14} />
                      </button>

                      {/* Edit Student Profile */}
                      <button
                        onClick={() => {
                          const initialAllowedTabs = Array.isArray(student.allowedTabs) && student.allowedTabs.length > 0
                            ? student.allowedTabs
                            : (student.role === "admin"
                                ? DASHBOARD_TABS.map((t) => t.id)
                                : student.role === "half_admin"
                                ? ["notes", "students", "pipeline", "performance", "recycle_bin", "community_chat"]
                                : []);
                          setEditingStudent({ ...student, allowedTabs: initialAllowedTabs });
                        }}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(255, 255, 255, 0.05)" }}
                        title="Edit Student Profile, Branch, Year & Role"
                      >
                        <Edit3 size={14} />
                      </button>

                      {/* Inactivity Threshold Quick Buttons */}
                      <button
                        onClick={() => handleAdjustStudentPurgeDays(student, "increase", 15)}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(34, 197, 94, 0.15)", color: "#4ade80", fontSize: "0.68rem", fontWeight: 800 }}
                        title="Add +15 Days Grace to Purge Inactivity Limit"
                      >
                        +15d
                      </button>

                      <button
                        onClick={() => handleAdjustStudentPurgeDays(student, "decrease", 15)}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171", fontSize: "0.68rem", fontWeight: 800 }}
                        title="Reduce 15 Days from Purge Inactivity Limit"
                      >
                        -15d
                      </button>

                      <button
                        onClick={() => {
                          const input = window.prompt(
                            `Adjust purge / inactivity days for ${student.name} (${student.email}):\n\nEnter number of days (e.g. 60) or relative (+30, -15), or type 'never' for permanent immunity:`,
                            "30"
                          );
                          if (!input) return;
                          const clean = input.trim().toLowerCase();
                          if (clean === "never") {
                            handleAdjustStudentPurgeDays(student, "set", 9999);
                          } else if (clean.startsWith("+")) {
                            handleAdjustStudentPurgeDays(student, "increase", Math.abs(parseInt(clean, 10)) || 15);
                          } else if (clean.startsWith("-")) {
                            handleAdjustStudentPurgeDays(student, "decrease", Math.abs(parseInt(clean, 10)) || 15);
                          } else {
                            handleAdjustStudentPurgeDays(student, "set", parseInt(clean, 10) || 30);
                          }
                        }}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(56, 189, 248, 0.15)", color: "#38bdf8", fontSize: "0.68rem", fontWeight: 800 }}
                        title="Set Custom Inactivity / Purge Days or Grant Immunity"
                      >
                        ⏱️
                      </button>

                      {/* Per-Student Download & Print Permission Toggle */}
                      <button
                        onClick={async () => {
                          const nextAllow = !Boolean(student.canDownloadNotes);
                          const actionWord = nextAllow ? "GRANT Download & Print permission to" : "REVOKE Download & Print permission from";
                          if (!window.confirm(`${actionWord} ${student.name} (${student.email})?`)) return;
                          try {
                            const res = await api.setUserDownloadPermission(student.id, nextAllow);
                            alert(`✅ ${res.message || "Updated download permission."}`);
                            if (typeof loadStudents === "function") loadStudents();
                          } catch (err) {
                            alert(`❌ Failed to update permission: ${err.message}`);
                          }
                        }}
                        className="btn-icon"
                        style={{
                          width: "30px",
                          height: "30px",
                          background: student.canDownloadNotes ? "rgba(16, 185, 129, 0.2)" : "rgba(239, 68, 68, 0.14)",
                          border: student.canDownloadNotes ? "1px solid rgba(16, 185, 129, 0.45)" : "1px solid rgba(239, 68, 68, 0.35)",
                          color: student.canDownloadNotes ? "#34d399" : "#fca5a5",
                          fontSize: "0.75rem",
                        }}
                        title={
                          student.canDownloadNotes
                            ? "Download & Print ALLOWED for this student (Click to Revoke)"
                            : "Download & Print LOCKED for this student (Click to Grant Permission)"
                        }
                      >
                        {student.canDownloadNotes ? "🔓" : "🔒"}
                      </button>

                      {/* Block / Unblock */}
                      <button
                        onClick={() => handleToggleBlock(student)}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(255, 255, 255, 0.05)" }}
                        title={student.isBlocked ? "Unblock Account" : "Block Account"}
                      >
                        {student.isBlocked ? <UserCheck size={14} style={{ color: "#34d399" }} /> : <UserX size={14} style={{ color: "#f87171" }} />}
                      </button>

                      {/* Remote Storage Wipe */}
                      <button
                        onClick={async () => {
                          if (!window.confirm(`Remotely wipe and reset offline IndexedDB storage & caches for ${student.name} (${student.email})?\n\nThis executes immediately over WebSocket or when they next open the app with 0 database cost.`)) return;
                          try {
                            const res = await api.resetSingleUserStorageCache(student.id, student.email);
                            alert(`✅ ${res.message || "Storage reset command dispatched."}`);
                          } catch (err) {
                            alert(`❌ Reset failed: ${err.message}`);
                          }
                        }}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(168, 85, 247, 0.15)", color: "#c084fc", fontSize: "0.8rem" }}
                        title="Remotely Wipe & Reset Student's Device Offline Storage (0 DB Cost)"
                      >
                        🧹
                      </button>

                      {/* Delete to Restore Vault */}
                      <button
                        onClick={() => handleDeleteStudent(student)}
                        className="btn-icon"
                        style={{ width: "30px", height: "30px", background: "rgba(244, 63, 94, 0.1)", color: "#f43f5e" }}
                        title="Move Account to Restore Vault"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {studentsTotal > 10 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "14px" }}>
          <span style={{ fontSize: "0.78rem", color: "var(--text-dim)" }}>
            Showing page {studentPage} of {Math.ceil(studentsTotal / 10)} ({studentsTotal} total students)
          </span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              className="btn-secondary"
              onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
              disabled={studentPage <= 1}
              style={{ padding: "6px 12px", fontSize: "0.78rem" }}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <button
              className="btn-secondary"
              onClick={() => setStudentPage((p) => p + 1)}
              disabled={studentPage >= Math.ceil(studentsTotal / 10)}
              style={{ padding: "6px 12px", fontSize: "0.78rem" }}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* 👁️ MODAL 1: VIEW STUDENT COMPLETE PROFILE DETAILS */}
      <AdminSubModal
        isOpen={Boolean(viewingStudent)}
        onClose={() => setViewingStudent(null)}
        title={viewingStudent?.name || "Student Profile"}
        subtitle={viewingStudent?.email || ""}
        icon={UserCheck}
        accentColor="#4f46e5"
        maxWidth="600px"
        zIndex={1250}
      >
        {viewingStudent && (
          <div>
            {/* Badges Row */}
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
              <span
                style={{
                  fontSize: "0.74rem",
                  fontWeight: 800,
                  padding: "3px 10px",
                  borderRadius: "6px",
                  background: isMasterAdminStudent(viewingStudent) ? "#fef3c7" : viewingStudent.role === "admin" ? "#fef3c7" : viewingStudent.role === "half_admin" ? "#f3e8ff" : "#eff6ff",
                  color: isMasterAdminStudent(viewingStudent) ? "#92400e" : viewingStudent.role === "admin" ? "#92400e" : viewingStudent.role === "half_admin" ? "#7e22ce" : "#1d4ed8",
                  border: `1px solid ${isMasterAdminStudent(viewingStudent) ? "#fde68a" : viewingStudent.role === "admin" ? "#fde68a" : viewingStudent.role === "half_admin" ? "#d8b4fe" : "#bfdbfe"}`,
                }}
              >
                {isMasterAdminStudent(viewingStudent) ? "👑 MASTER ADMIN" : viewingStudent.role === "admin" ? "👑 FULL ADMIN" : viewingStudent.role === "half_admin" ? "⚡ HALF ADMIN" : "🎓 STUDENT"}
              </span>

              <span
                style={{
                  fontSize: "0.74rem",
                  fontWeight: 800,
                  padding: "3px 10px",
                  borderRadius: "6px",
                  background: viewingStudent.isBlocked ? "#fef2f2" : viewingStudent.isOnline ? "#ecfdf5" : viewingStudent.isRecentlyActive ? "#fef3c7" : "#f1f5f9",
                  color: viewingStudent.isBlocked ? "#dc2626" : viewingStudent.isOnline ? "#059669" : viewingStudent.isRecentlyActive ? "#b45309" : "#64748b",
                  border: `1px solid ${viewingStudent.isBlocked ? "#fecaca" : viewingStudent.isOnline ? "#a7f3d0" : viewingStudent.isRecentlyActive ? "#fcd34d" : "#cbd5e1"}`,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                {viewingStudent.isBlocked ? (
                  "🚫 Account Blocked"
                ) : viewingStudent.isOnline ? (
                  <>
                    <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: "#10b981", boxShadow: "0 0 6px #10b981" }} />
                    🟢 Online Now (Active on Site)
                  </>
                ) : viewingStudent.isRecentlyActive ? (
                  <>
                    <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: "#f59e0b" }} />
                    🟡 Away (&lt;15m)
                  </>
                ) : (
                  <>
                    <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#94a3b8" }} />
                    ⚪ Offline
                  </>
                )}
              </span>

              <span
                style={{
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  padding: "3px 10px",
                  borderRadius: "6px",
                  background: viewingStudent.neverPurge ? "#ecfdf5" : "#fffbeb",
                  color: viewingStudent.neverPurge ? "#059669" : "#d97706",
                  border: `1px solid ${viewingStudent.neverPurge ? "#a7f3d0" : "#fde68a"}`,
                }}
              >
                {viewingStudent.neverPurge ? "🛡️ Immunity Shield (Never Purged)" : `⏳ ${viewingStudent.daysRemaining != null ? viewingStudent.daysRemaining : 90}d to Auto-Purge`}
              </span>
            </div>

            {/* Profile Information Grid */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", background: "#f8fafc", border: "1.5px solid #e2e8f0", borderRadius: "12px", padding: "14px", marginBottom: "16px" }}>
              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Mobile Number</div>
                <div style={{ fontSize: "0.85rem", fontWeight: 750, color: "#0284c7", marginTop: "2px" }}>
                  {viewingStudent.mobile && !viewingStudent.mobile.startsWith("enc_gcm:") ? viewingStudent.mobile : "Not Set"}
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>College / University</div>
                <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>
                  {viewingStudent.college || "General University"}
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Branch / Course</div>
                <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>
                  {[viewingStudent.course, viewingStudent.branch || "General / Not Specified"].filter(Boolean).join(" • ")}
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Academic Year &amp; Semester</div>
                <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>
                  {[viewingStudent.year || "Year N/A", viewingStudent.semester, viewingStudent.rollNumber && viewingStudent.rollNumber !== "N/A" ? `Roll: ${viewingStudent.rollNumber}` : ""].filter(Boolean).join(" • ")}
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Auth Provider &amp; Security</div>
                <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>
                  🔐 {(viewingStudent.authProvider || "email").toUpperCase()} • 🗝️ {viewingStudent.passkeysCount || 0} Passkey(s) • 📱 {viewingStudent.activeSessionsCount || 0} Active Session(s)
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Account UID</div>
                <div style={{ fontSize: "0.78rem", color: "#64748b", fontFamily: "monospace", marginTop: "2px" }}>
                  {viewingStudent.id}
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Registered Date</div>
                <div style={{ fontSize: "0.8rem", color: "#334155", marginTop: "2px" }}>
                  {viewingStudent.createdAt ? new Date(viewingStudent.createdAt).toLocaleString("en-IN") : "N/A"}
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>Realtime Activity / Seen</div>
                <div style={{ fontSize: "0.8rem", color: viewingStudent.isOnline ? "#059669" : "#0f172a", fontWeight: 700, marginTop: "2px" }}>
                  {viewingStudent.isOnline
                    ? "🟢 Active on Site Right Now"
                    : viewingStudent.lastActiveAt
                    ? new Date(viewingStudent.lastActiveAt).toLocaleString("en-IN")
                    : viewingStudent.lastLoginAt
                    ? new Date(viewingStudent.lastLoginAt).toLocaleString("en-IN")
                    : "Never Logged In"}
                </div>
              </div>

              {viewingStudent.deviceSpecs && (
                <div style={{ gridColumn: "1 / -1", borderTop: "1.5px solid #e2e8f0", paddingTop: "10px" }}>
                  <div style={{ fontSize: "0.7rem", color: "#475569", textTransform: "uppercase", fontWeight: 800, marginBottom: "8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                    <span>{viewingStudent.deviceSpecs.isMobile ? "📱" : "💻"} Hardware, Device &amp; Network Telemetry</span>
                    {viewingStudent.deviceSpecs.updatedAt && (
                      <span style={{ fontSize: "0.66rem", fontWeight: 600, color: "#64748b", textTransform: "none" }}>
                        Synced: {new Date(viewingStudent.deviceSpecs.updatedAt).toLocaleString("en-IN")}
                      </span>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", fontSize: "0.75rem" }}>
                    <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px 10px" }}>
                      <div style={{ fontSize: "0.65rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Device &amp; OS</div>
                      <div style={{ color: "#0f172a", fontWeight: 700, marginTop: "2px", wordBreak: "break-word" }}>
                        {formatOsDisplay(viewingStudent.deviceSpecs.deviceName || viewingStudent.deviceSpecs.label || `${viewingStudent.deviceSpecs.brand || "Device"} • ${viewingStudent.deviceSpecs.os || "OS"}`)}
                      </div>
                      {(viewingStudent.deviceSpecs.os || viewingStudent.deviceSpecs.architecture) && (
                        <div style={{ fontSize: "0.68rem", color: "#0284c7", marginTop: "2px", fontWeight: 600 }}>
                          {[formatOsDisplay(viewingStudent.deviceSpecs.os), formatArchDisplay(viewingStudent.deviceSpecs.architecture)].filter(Boolean).join(" • ")}
                        </div>
                      )}
                    </div>

                    <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px 10px" }}>
                      <div style={{ fontSize: "0.65rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>CPU &amp; Memory</div>
                      <div style={{ color: "#0f172a", fontWeight: 700, marginTop: "2px" }}>
                        {viewingStudent.deviceSpecs.cores ? `${viewingStudent.deviceSpecs.cores} Logical Threads` : "CPU N/A"} • {formatRamDisplay(viewingStudent.deviceSpecs)}
                      </div>
                      <div style={{ fontSize: "0.68rem", color: "#475569", marginTop: "2px" }}>
                        {[viewingStudent.deviceSpecs.browserWithVer || viewingStudent.deviceSpecs.browser, viewingStudent.deviceSpecs.appMode].filter(Boolean).join(" • ") || "Web Client"}
                      </div>
                    </div>

                    <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px 10px" }}>
                      <div style={{ fontSize: "0.65rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>GPU &amp; Display</div>
                      <div style={{ color: "#0f172a", fontWeight: 700, marginTop: "2px", wordBreak: "break-word" }}>
                        {formatGpuDisplay(viewingStudent.deviceSpecs.gpuRenderer) || "Standard Web Renderer"}
                      </div>
                      <div style={{ fontSize: "0.68rem", color: "#475569", marginTop: "2px" }}>
                        {[
                          viewingStudent.deviceSpecs.screen ? `${viewingStudent.deviceSpecs.screen}${viewingStudent.deviceSpecs.pixelRatio ? ` @ ${viewingStudent.deviceSpecs.pixelRatio}x` : ""}` : "",
                          viewingStudent.deviceSpecs.isTouch ? `Touch (${viewingStudent.deviceSpecs.maxTouchPoints || 1}pt)` : "Pointer",
                        ].filter(Boolean).join(" • ") || "Display N/A"}
                      </div>
                    </div>

                    <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px 10px" }}>
                      <div style={{ fontSize: "0.65rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Storage &amp; Quota</div>
                      <div style={{ color: "#0891b2", fontWeight: 700, marginTop: "2px" }}>
                        💾 {getDisplayRom(viewingStudent.deviceSpecs)}
                      </div>
                      <div style={{ fontSize: "0.68rem", color: "#475569", marginTop: "2px" }}>
                        {Number(viewingStudent.deviceSpecs.browserQuotaGB) > 0
                          ? `Browser Quota: ${viewingStudent.deviceSpecs.browserQuotaGB} GB (${viewingStudent.deviceSpecs.browserUsageMB || 0} MB used)`
                          : "Browser quota not reported yet"}
                      </div>
                    </div>

                    {(viewingStudent.lastIp || viewingStudent.deviceSpecs.ip || viewingStudent.lastLocation || viewingStudent.deviceSpecs.location || viewingStudent.deviceSpecs.networkType || viewingStudent.deviceSpecs.batteryLevel !== null) && (
                      <div style={{ gridColumn: "1 / -1", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px 10px", display: "flex", flexWrap: "wrap", gap: "10px", fontSize: "0.72rem", color: "#334155" }}>
                        {(viewingStudent.lastIp || viewingStudent.deviceSpecs.ip) && (
                          <span>🌐 <strong>IP:</strong> <code>{viewingStudent.lastIp || viewingStudent.deviceSpecs.ip}</code></span>
                        )}
                        {(viewingStudent.lastLocation || viewingStudent.deviceSpecs.location) && (
                          <span>📍 <strong>Location:</strong> {viewingStudent.lastLocation || viewingStudent.deviceSpecs.location}</span>
                        )}
                        {viewingStudent.deviceSpecs.isp && (
                          <span>🏢 <strong>ISP:</strong> {viewingStudent.deviceSpecs.isp}</span>
                        )}
                        {(viewingStudent.deviceSpecs.networkType || viewingStudent.deviceSpecs.downlinkMbps !== null) && (
                          <span>📶 <strong>Net:</strong> {[viewingStudent.deviceSpecs.networkType, viewingStudent.deviceSpecs.downlinkMbps !== null ? `${viewingStudent.deviceSpecs.downlinkMbps} Mbps` : "", viewingStudent.deviceSpecs.rttMs !== null ? `${viewingStudent.deviceSpecs.rttMs}ms` : ""].filter(Boolean).join(" • ")}</span>
                        )}
                        {viewingStudent.deviceSpecs.batteryLevel !== null && viewingStudent.deviceSpecs.batteryLevel !== undefined && (
                          <span>🔋 <strong>Battery:</strong> {viewingStudent.deviceSpecs.batteryLevel}%{viewingStudent.deviceSpecs.batteryCharging ? " ⚡" : ""}</span>
                        )}
                        {viewingStudent.deviceSpecs.timezone && (
                          <span>🕒 <strong>TZ:</strong> {viewingStudent.deviceSpecs.timezone}</span>
                        )}
                        {viewingStudent.deviceSpecs.language && (
                          <span>🗣️ <strong>Lang:</strong> {viewingStudent.deviceSpecs.language}</span>
                        )}
                        {viewingStudent.deviceSpecs.viewport && (
                          <span>📐 <strong>Viewport:</strong> {viewingStudent.deviceSpecs.viewport}</span>
                        )}
                        {viewingStudent.deviceSpecs.pagePath && (
                          <span>🧭 <strong>Page:</strong> <code>{viewingStudent.deviceSpecs.pagePath}</code></span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Bottom Actions */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", borderTop: "1.5px solid #f1f5f9", paddingTop: "14px" }}>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => {
                    const st = viewingStudent;
                    setViewingStudent(null);
                    handleOpenStudentLogs(st);
                  }}
                  className="adm-btn-pill"
                >
                  <Activity size={13} style={{ color: "#0284c7" }} />
                  <span>Activity &amp; Devices</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const st = viewingStudent;
                    setViewingStudent(null);
                    setEditingStudent(st);
                  }}
                  className="adm-btn-pill"
                >
                  <Edit3 size={13} />
                  <span>Edit Profile</span>
                </button>
              </div>

              <button
                type="button"
                className="adm-btn-pill primary"
                onClick={() => setViewingStudent(null)}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </AdminSubModal>

      {/* 📊 MODAL 2: QUICK STUDENT ACTIVITY, SECURITY & SESSIONS INSPECTOR */}
      <AdminSubModal
        isOpen={Boolean(logStudent)}
        onClose={() => setLogStudent(null)}
        title={logStudent ? `Activity & Devices: ${logStudent.name}` : "Activity Logs"}
        subtitle={logStudent?.email || ""}
        icon={Activity}
        accentColor="#0284c7"
        maxWidth="700px"
        zIndex={1250}
      >
        {logStudent && (
          <div>
            {/* Sub-Tab Navigation Bar */}
            <div style={{ display: "flex", gap: "8px", borderBottom: "1.5px solid #f1f5f9", paddingBottom: "10px", marginBottom: "14px" }}>
              <button
                type="button"
                onClick={() => setActiveLogSubTab("sessions")}
                className="adm-btn-pill"
                style={{
                  background: activeLogSubTab === "sessions" ? "#eff6ff" : "#ffffff",
                  borderColor: activeLogSubTab === "sessions" ? "#2563eb" : "#cbd5e1",
                  color: activeLogSubTab === "sessions" ? "#1d4ed8" : "#475569",
                  padding: "4px 10px",
                }}
              >
                📱 Active Devices ({studentLogs.sessions.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveLogSubTab("security")}
                className="adm-btn-pill"
                style={{
                  background: activeLogSubTab === "security" ? "#eff6ff" : "#ffffff",
                  borderColor: activeLogSubTab === "security" ? "#2563eb" : "#cbd5e1",
                  color: activeLogSubTab === "security" ? "#1d4ed8" : "#475569",
                  padding: "4px 10px",
                }}
              >
                🛡️ Security Events ({studentLogs.securityLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveLogSubTab("activities")}
                className="adm-btn-pill"
                style={{
                  background: activeLogSubTab === "activities" ? "#eff6ff" : "#ffffff",
                  borderColor: activeLogSubTab === "activities" ? "#2563eb" : "#cbd5e1",
                  color: activeLogSubTab === "activities" ? "#1d4ed8" : "#475569",
                  padding: "4px 10px",
                }}
              >
                📚 Academic Trail ({studentLogs.activities.length})
              </button>
            </div>

            {/* Sub-Tab Body */}
            {studentLogsLoading ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#64748b" }}>
                <div className="spinner" style={{ width: "22px", height: "22px", margin: "0 auto 8px" }} />
                Loading student telemetry...
              </div>
            ) : (
              <div style={{ maxHeight: "380px", overflowY: "auto", paddingRight: "4px" }}>
                {/* 1. SESSIONS SUB-TAB */}
                {activeLogSubTab === "sessions" && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                      <span style={{ fontSize: "0.76rem", color: "#64748b" }}>
                        Current active sessions and connected phones/PCs
                      </span>
                      {studentLogs.sessions.length > 0 && (
                        <button
                          type="button"
                          onClick={handleTerminateQuickAll}
                          disabled={terminatingAll}
                          className="adm-btn-pill danger"
                          style={{ padding: "4px 10px", fontSize: "0.74rem" }}
                        >
                          Logout All Devices
                        </button>
                      )}
                    </div>

                    {studentLogs.sessions.length === 0 ? (
                      <div style={{ textAlign: "center", padding: "30px", color: "#64748b", fontSize: "0.8rem", background: "#f8fafc", border: "1.5px solid #e2e8f0", borderRadius: "8px" }}>
                        No active device sessions found. Student is logged out.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        {studentLogs.sessions.map((sess) => (
                          <div
                            key={sess.sessionId}
                            style={{ background: "#ffffff", border: "1.5px solid #e2e8f0", borderRadius: "8px", padding: "10px 12px", display: "flex", justifyContent: "space-between", alignItems: "center" }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                              {getDeviceIcon(sess.deviceType)}
                              <div>
                                <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#0f172a" }}>
                                  {formatOsDisplay(sess.deviceName) || "Student Device"}
                                </div>
                                <div style={{ fontSize: "0.7rem", color: "#64748b", display: "flex", gap: "8px", marginTop: "3px", flexWrap: "wrap", alignItems: "center" }}>
                                  <span>🌐 {sess.ipAddress || "Active IP"}</span>
                                  {sess.location && <span>📍 {sess.location}</span>}
                                  <span>• Active: {sess.lastActiveAt ? new Date(sess.lastActiveAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) : (sess.createdAt ? new Date(sess.createdAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) : "Active")}</span>
                                  <span style={{ color: "#0284c7", background: "#e0f2fe", border: "1px solid #bae6fd", padding: "1px 6px", borderRadius: "4px", fontWeight: 700 }}>
                                    💻 {sess.hardwareCapability && !/\b(?:null|undefined)gb\b/i.test(sess.hardwareCapability) ? formatRamDisplay(sess.hardwareCapability) : (logStudent?.deviceSpecs?.cores ? `${logStudent.deviceSpecs.cores}T • ${formatRamDisplay(logStudent.deviceSpecs)}` : "Multi-Core Client")}
                                  </span>
                                  <span style={{ color: "#0891b2", background: "#ecfeff", border: "1px solid #a5f3fc", padding: "1px 6px", borderRadius: "4px", fontWeight: 700 }}>
                                    💾 {sess.storage && !/\b(?:null|undefined)gb\b|fast storage|quota|\d+\s*gb\s*q\b/i.test(sess.storage) ? sess.storage : getDisplayRom(logStudent?.deviceSpecs)}
                                  </span>
                                  {(sess.gpuRenderer || logStudent?.deviceSpecs?.gpuRenderer) && (
                                    <span style={{ color: "#4f46e5", background: "#eef2ff", border: "1px solid #c7d2fe", padding: "1px 6px", borderRadius: "4px", fontWeight: 700 }}>
                                      🎮 {formatGpuDisplay(sess.gpuRenderer || logStudent?.deviceSpecs?.gpuRenderer)}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={terminatingSessionId === sess.sessionId}
                              onClick={() => handleTerminateQuickSingle(sess.sessionId, sess.deviceName)}
                              className="adm-btn-pill danger"
                              style={{ padding: "3px 8px", fontSize: "0.7rem" }}
                            >
                              Disconnect
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 2. SECURITY EVENTS SUB-TAB */}
                {activeLogSubTab === "security" && (
                  <div>
                    {studentLogs.securityLogs.length === 0 ? (
                      <div style={{ textAlign: "center", padding: "30px", color: "#64748b", fontSize: "0.8rem", background: "#f8fafc", border: "1.5px solid #e2e8f0", borderRadius: "8px" }}>
                        No security logs recorded yet for this student.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {studentLogs.securityLogs.slice(0, 15).map((log) => (
                          <div
                            key={log.id}
                            style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "7px 10px", borderRadius: "6px", background: "#ffffff", border: "1.5px solid #e2e8f0", fontSize: "0.75rem" }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                              <span style={{ padding: "2px 6px", borderRadius: "4px", background: log.action === "LOGIN" ? "#ecfdf5" : log.action.includes("TERMINATE") ? "#fef2f2" : "#eff6ff", color: log.action === "LOGIN" ? "#059669" : log.action.includes("TERMINATE") ? "#dc2626" : "#2563eb", fontWeight: 750, fontSize: "0.68rem" }}>
                                {log.action}
                              </span>
                              <span style={{ color: "#334155" }}>{log.details || log.deviceName}</span>
                            </div>
                            <span style={{ color: "#64748b", fontSize: "0.7rem" }}>
                              {log.createdAt ? new Date(log.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Recent"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 3. ACADEMIC ACTIVITIES SUB-TAB */}
                {activeLogSubTab === "activities" && (
                  <div>
                    {studentLogs.activities.length === 0 ? (
                      <div style={{ textAlign: "center", padding: "30px", color: "#64748b", fontSize: "0.8rem", background: "#f8fafc", border: "1.5px solid #e2e8f0", borderRadius: "8px" }}>
                        No academic activities recorded yet for this student.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {studentLogs.activities.slice(0, 25).map((act, idx) => {
                          const isDlAct = act.type === "download" || act.action === "NOTE_DOWNLOAD";
                          const isViewAct = act.type === "view" || act.action === "NOTE_VIEW";
                          return (
                            <div
                              key={act.id || idx}
                              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", padding: "7px 10px", borderRadius: "6px", background: "#ffffff", border: "1.5px solid #e2e8f0", fontSize: "0.75rem" }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span
                                  style={{
                                    padding: "2px 7px",
                                    borderRadius: "4px",
                                    fontSize: "0.67rem",
                                    fontWeight: 800,
                                    background: isDlAct ? "#ecfdf5" : isViewAct ? "#eff6ff" : "#f5f3ff",
                                    color: isDlAct ? "#047857" : isViewAct ? "#0369a1" : "#6d28d9",
                                    border: `1px solid ${isDlAct ? "#a7f3d0" : isViewAct ? "#bae6fd" : "#ddd6fe"}`,
                                  }}
                                >
                                  {isDlAct ? "📥 DOWNLOAD" : isViewAct ? "👁️ VIEW / READ" : (act.action || act.type || "ACTION")}
                                </span>
                                <span style={{ color: "#0f172a", fontWeight: 600 }}>{act.noteTitle || act.title || act.subject || act.detail || "Academic item"}</span>
                                {act.subject && (
                                  <span style={{ fontSize: "0.68rem", color: "#64748b" }}>({act.subject})</span>
                                )}
                              </div>
                              <span style={{ color: "#64748b", fontSize: "0.7rem", whiteSpace: "nowrap" }}>
                                {act.timestamp ? new Date(act.timestamp).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Bottom Actions */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1.5px solid #f1f5f9", paddingTop: "12px", marginTop: "14px" }}>
              <button
                type="button"
                onClick={() => {
                  const target = logStudent;
                  setLogStudent(null);
                  loadStudentActivities(target);
                }}
                className="adm-btn-pill"
              >
                <span>Full Activity Studio →</span>
              </button>

              <button
                type="button"
                onClick={() => setLogStudent(null)}
                className="adm-btn-pill primary"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </AdminSubModal>
    </div>
  );
}
