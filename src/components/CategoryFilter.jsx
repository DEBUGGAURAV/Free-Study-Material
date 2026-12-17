import { useState, useRef, useEffect } from "react";
import { LayoutGrid, List, GraduationCap, Calendar, Layers, Search, Mic, MicOff, Sparkles } from "lucide-react";
import GeminiIcon from "./GeminiIcon";

const COURSES = [
  "All Courses",
  "B.Tech",
  "BCA",
  "MCA",
  "Diploma",
  "M.Tech",
  "B.Sc",
  "Handwritten Notes",
  "Question Papers",
];

const YEARS = ["All Years", "1st Year", "2nd Year", "3rd Year", "4th Year"];

const QUICK_SEARCH_PILLS = [
  { label: "🔥 PYQs & Solved Papers", term: "PYQ" },
  { label: "⚡ Formula Derivations", term: "Formula" },
  { label: "📝 Handwritten Notes", term: "Handwritten" },
  { label: "🎯 Most Downloaded", term: "most_downloaded", isSort: true },
  { label: "📚 Unit-Wise Notes", term: "Unit" },
  { label: "🧪 Lab Manuals & VIVA", term: "Lab" },
];

export default function CategoryFilter({
  selectedCourse = "All Courses",
  setSelectedCourse,
  selectedYear = "All Years",
  setSelectedYear,
  isYearLockedForStudent = false,
  selectedBranch = "All",
  setSelectedBranch,
  availableSubjects = [],
  selectedSubject = "All Subjects",
  setSelectedSubject,
  onSaveSubjectOfflinePack,
  savingOfflinePack = null,
  selectionMode = false,
  onToggleSelectionMode,
  branches = [],
  totalCount,
  viewMode = "grid",
  setViewMode,
  sortBy = "recent",
  setSortBy,
  searchTerm = "",
  setSearchTerm,
  onOpenCircleSearch,
  onOpenAiStudyPod,
  showOnlyOffline = false,
  setShowOnlyOffline,
  offlineCount = 0,
  showOnlyBookmarked = false,
  setShowOnlyBookmarked,
  bookmarkedCount = 0,
  hideRevisedNotes = false,
  setHideRevisedNotes,
  revisedCount = 0,
}) {
  const branchList = ["All", ...(branches.length > 0 ? branches : ["CSE", "IT", "ECE", "ME", "Civil", "BCA", "MCA", "AI/ML"])];

  const [isListening, setIsListening] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const recognitionRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchContainerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (_) {}
        recognitionRef.current = null;
      }
    };
  }, []);

  const handleVoiceSearch = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("🎙️ Voice search is not supported in this browser. Please use Chrome or Edge.");
      return;
    }

    if (isListening) {
      try {
        if (recognitionRef.current) recognitionRef.current.stop();
      } catch (_) {}
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-IN";
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => setIsListening(true);
      recognition.onresult = (event) => {
        setIsListening(false);
        const transcript = event?.results?.[0]?.[0]?.transcript;
        if (transcript && setSearchTerm) {
          setSearchTerm(transcript);
          setIsSearchFocused(true);
        }
      };
      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);

      recognitionRef.current = recognition;
      recognition.start();
    } catch (_) {
      setIsListening(false);
    }
  };

  return (
    <section id="study-materials" className="control-bar-wrapper arcade-paper-card arcade-library-bar">
      <div className="library-heading" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "16px", marginBottom: "14px" }}>
        <div className="library-heading-text" style={{ flex: "1 1 auto", minWidth: "220px" }}>
          <p className="arcade-hand" style={{ margin: 0, color: "#3b4cca", fontSize: "1.14rem", fontWeight: 700, letterSpacing: "0.01em" }}>The Notebook Vault</p>
          <h2 className="font-arcade-display" style={{ margin: "2px 0 4px", fontSize: "clamp(1.4rem, 2.5vw, 1.85rem)", fontWeight: 800, color: "var(--text-main)", letterSpacing: "-0.02em" }}>
            Explore <span className="mark-highlight">study materials</span>
          </h2>
          <span style={{ fontSize: "0.78rem", color: "var(--text-muted)", display: "block", textAlign: "left" }}>Filter by course, year, or branch to find exam-ready resources.</span>
        </div>

        {/* 🔍 Universal Spotlight Search Bar (Warm Notebook Paper Capsule) */}
        <div ref={searchContainerRef} className="library-search-container" style={{ flex: "1 1 auto", maxWidth: "620px", minWidth: "260px", position: "relative" }}>
          <div className="search-wrapper" style={{ width: "100%", maxWidth: "100%", margin: 0, position: "relative" }}>
            <input
              ref={searchInputRef}
              type="text"
              className="search-input library-search-input arcade-search-input"
              placeholder="Search notes, subjects, branch, PYQs..."
              value={searchTerm}
              onFocus={() => setIsSearchFocused(true)}
              onBlur={() => setIsSearchFocused(false)}
              onChange={(e) => {
                if (setSearchTerm) setSearchTerm(e.target.value);
                setIsSearchFocused(true);
              }}
              style={{
                width: "100%",
                background: "var(--bg-primary)",
                border: isSearchFocused ? "1.5px solid var(--accent-indigo)" : "1.5px solid var(--border-subtle)",
                borderRadius: "9999px",
                padding: "10px 175px 10px 20px",
                fontSize: "0.86rem",
                color: "var(--text-main)",
                outline: "none",
                boxShadow: isSearchFocused
                  ? "0 0 0 4px rgba(59, 76, 202, 0.16), 0 10px 26px -6px rgba(59, 76, 202, 0.2)"
                  : "inset 0 1px 2px rgba(28, 25, 23, 0.04)",
                transition: "all 0.22s cubic-bezier(0.16, 1, 0.3, 1)",
                boxSizing: "border-box",
              }}
            />
            <div
              className="search-right-tools"
              style={{
                position: "absolute",
                right: "8px",
                top: "50%",
                transform: "translateY(-50%)",
                display: "flex",
                alignItems: "center",
                gap: "6px",
                pointerEvents: "auto",
              }}
            >
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    if (setSearchTerm) setSearchTerm("");
                    setIsSearchFocused(false);
                  }}
                  className="search-clear-btn"
                  title="Clear search"
                  style={{
                    background: "#f1f5f9",
                    border: "none",
                    color: "#64748b",
                    width: "20px",
                    height: "20px",
                    borderRadius: "50%",
                    fontSize: "0.7rem",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 0,
                  }}
                >
                  ✕
                </button>
              )}
              <button
                type="button"
                onClick={handleVoiceSearch}
                className={`search-mic-btn ${isListening ? "listening" : ""}`}
                title={isListening ? "Listening... Click to stop" : "Voice Search (Speak to search notes)"}
                style={{
                  background: isListening ? "rgba(239, 68, 68, 0.15)" : "transparent",
                  border: isListening ? "1px solid #ef4444" : "none",
                  borderRadius: "50%",
                  width: "26px",
                  height: "26px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  color: isListening ? "#ef4444" : "#94a3b8",
                  transition: "all 0.18s ease",
                  padding: 0,
                }}
              >
                {isListening ? <MicOff size={15} /> : <Mic size={15} />}
              </button>

              {/* ♊ Circle to Search Button (Mint Light Pill with Ring Icon) */}
              {onOpenCircleSearch && (
                <button
                  type="button"
                  className="search-circle-btn"
                  onClick={onOpenCircleSearch}
                  style={{
                    background: "#f0fdf4",
                    border: "1px solid #bbf7d0",
                    color: "#047857",
                    borderRadius: "7px",
                    padding: "3.5px 10px",
                    fontSize: "0.76rem",
                    fontWeight: 800,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    transition: "all 0.18s ease",
                    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.03)",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "#dcfce7";
                    e.currentTarget.style.borderColor = "#86efac";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "#f0fdf4";
                    e.currentTarget.style.borderColor = "#bbf7d0";
                  }}
                  title="Circle to Search: Circle any question or diagram to solve with Gemini AI"
                >
                  <GeminiIcon size={14} withRing ringColor="#10b981" color="#059669" />
                  <span className="search-tool-label">Circle</span>
                </button>
              )}

              {/* ✨ AI Study Pod Popup Button (Sky/Indigo Light Pill with Sparkles) */}
              {onOpenAiStudyPod && (
                <button
                  type="button"
                  className="search-ai-btn"
                  onClick={() => onOpenAiStudyPod("chat")}
                  style={{
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    color: "#2563eb",
                    borderRadius: "7px",
                    padding: "3.5px 11px",
                    fontSize: "0.76rem",
                    fontWeight: 800,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    transition: "all 0.18s ease",
                    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.03)",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "#dbeafe";
                    e.currentTarget.style.borderColor = "#93c5fd";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "#eff6ff";
                    e.currentTarget.style.borderColor = "#bfdbfe";
                  }}
                  title="AI Study: Conversational Tutor, Flashcards & Summary"
                >
                  <Sparkles size={13} color="#2563eb" />
                  <span className="search-tool-label">AI Study</span>
                </button>
              )}
            </div>

          </div>
        </div>
      </div>

      {/* 🏷️ 1-Click Quick Filter Pills (Tactile Sticky Paper Pills) */}
      <div className="quick-find-row" style={{ display: "flex", alignItems: "center", gap: "8px", overflowX: "auto", padding: "2px 0 12px", borderBottom: "1.5px solid var(--border-subtle)", marginBottom: "12px" }}>
        <span className="quick-find-label" style={{ fontSize: "0.72rem", fontWeight: 800, color: "var(--text-dim)", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: "5px", letterSpacing: "0.04em", textTransform: "uppercase" }}>
          <span>Quick Find:</span>
        </span>
        {QUICK_SEARCH_PILLS.map((pill) => {
          const isActive = pill.isSort ? sortBy === "downloads" : searchTerm === pill.term;
          return (
            <button
              key={pill.term}
              type="button"
              className={`quick-find-pill ${isActive ? "active" : ""}`}
              onClick={() => {
                if (pill.isSort) {
                  if (isActive) {
                    if (setSortBy) setSortBy("recent");
                  } else {
                    if (setSortBy) setSortBy("downloads");
                  }
                } else {
                  if (isActive) {
                    if (setSearchTerm) setSearchTerm("");
                  } else {
                    if (setSearchTerm) setSearchTerm(pill.term);
                  }
                }
              }}
            >
              <span>{pill.label}</span>
            </button>
          );
        })}
      </div>
      {/* Dynamic Course & Program Filter Bar (Replaced rigid Semester Scene) */}
      <div className="semester-tabs" style={{ display: "flex", alignItems: "center", gap: "8px", overflowX: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--accent-cyan)", fontSize: "0.78rem", fontWeight: 700, paddingRight: "4px", flexShrink: 0 }}>
          <GraduationCap size={15} />
          <span>Course:</span>
        </div>

        {/* 📴 Luxury Offline Notes Filter Tab */}
        <button
          type="button"
          className={`filter-tab offline-filter-pill ${showOnlyOffline ? "active" : ""}`}
          onClick={() => {
            if (showOnlyBookmarked && setShowOnlyBookmarked) setShowOnlyBookmarked(false);
            if (setShowOnlyOffline) {
              setShowOnlyOffline(!showOnlyOffline);
            }
          }}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            background: showOnlyOffline
              ? "linear-gradient(135deg, #059669, #10b981)"
              : "linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(6, 182, 212, 0.08))",
            color: showOnlyOffline ? "#ffffff" : "#059669",
            border: showOnlyOffline ? "1.5px solid #059669" : "1px solid rgba(16, 185, 129, 0.35)",
            fontWeight: 750,
            boxShadow: showOnlyOffline ? "0 4px 14px rgba(16, 185, 129, 0.35)" : "none",
            flexShrink: 0,
            cursor: "pointer",
            transition: "all 0.2s ease",
          }}
          title={showOnlyOffline ? "Click to show all notes" : "Click to view notes saved offline on this device (0 MB internet needed)"}
        >
          <span style={{ fontSize: "0.95rem" }}>📴</span>
          <span>Offline Notes</span>
          <span
            style={{
              fontSize: "0.72rem",
              padding: "1px 6px",
              borderRadius: "999px",
              background: showOnlyOffline ? "rgba(255, 255, 255, 0.28)" : "rgba(16, 185, 129, 0.16)",
              color: showOnlyOffline ? "#ffffff" : "#047857",
              fontWeight: 800,
            }}
          >
            {offlineCount}
          </span>
        </button>

        {/* ⭐ Saved / Bookmarked Exam Notes Tab */}
        {setShowOnlyBookmarked && (
          <button
            type="button"
            className={`filter-tab bookmark-filter-pill ${showOnlyBookmarked ? "active" : ""}`}
            onClick={() => {
              if (showOnlyOffline && setShowOnlyOffline) setShowOnlyOffline(false);
              setShowOnlyBookmarked(!showOnlyBookmarked);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              background: showOnlyBookmarked
                ? "linear-gradient(135deg, #d97706, #f59e0b)"
                : "linear-gradient(135deg, rgba(245, 158, 11, 0.08), rgba(251, 191, 36, 0.08))",
              color: showOnlyBookmarked ? "#ffffff" : "#b45309",
              border: showOnlyBookmarked ? "1.5px solid #d97706" : "1px solid rgba(245, 158, 11, 0.35)",
              fontWeight: 750,
              boxShadow: showOnlyBookmarked ? "0 4px 14px rgba(245, 158, 11, 0.3)" : "none",
              flexShrink: 0,
              cursor: "pointer",
              transition: "all 0.2s ease",
            }}
            title={showOnlyBookmarked ? "Showing Saved notes — click to show all" : "Show bookmarked notes saved for exam"}
          >
            <span style={{ fontSize: "0.92rem" }}>⭐</span>
            <span>Saved</span>
            <span
              style={{
                fontSize: "0.72rem",
                padding: "1px 6px",
                borderRadius: "999px",
                background: showOnlyBookmarked ? "rgba(255, 255, 255, 0.28)" : "rgba(245, 158, 11, 0.16)",
                color: showOnlyBookmarked ? "#ffffff" : "#92400e",
                fontWeight: 800,
              }}
            >
              {bookmarkedCount}
            </span>
          </button>
        )}

        {COURSES.map((course) => (
          <button
            key={course}
            className={`filter-tab ${selectedCourse === course && !showOnlyOffline && !showOnlyBookmarked ? "active" : ""}`}
            onClick={() => {
              if (showOnlyOffline && setShowOnlyOffline) setShowOnlyOffline(false);
              if (showOnlyBookmarked && setShowOnlyBookmarked) setShowOnlyBookmarked(false);
              setSelectedCourse(course);
            }}
          >
            {course}
          </button>
        ))}
      </div>

      {/* Year / Level Quick Bar */}
      <div className="arcade-year-bar" style={{ display: "flex", alignItems: "center", gap: "8px", padding: "8px 14px", borderBottom: "1px solid var(--border-subtle)", overflowX: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--text-muted)", fontSize: "0.75rem", fontWeight: 700, paddingRight: "4px", flexShrink: 0 }}>
          <Calendar size={13} />
          <span>Year / Level:</span>
        </div>
        {isYearLockedForStudent ? (
          <span
            style={{
              padding: "4px 10px",
              borderRadius: "var(--radius-sm)",
              fontSize: "0.75rem",
              fontWeight: 700,
              background: "rgba(99, 102, 241, 0.18)",
              color: "var(--accent-indigo)",
              border: "1px solid rgba(99, 102, 241, 0.4)",
              whiteSpace: "nowrap",
            }}
            title="Notes are locked to your Profile Year. Only Admins can browse all years."
          >
            🔒 {selectedYear} (Profile Year)
          </span>
        ) : (
          YEARS.map((yr) => (
            <button
              key={yr}
              onClick={() => setSelectedYear(yr)}
              style={{
                padding: "4px 10px",
                borderRadius: "var(--radius-sm)",
                fontSize: "0.75rem",
                fontWeight: 600,
                background: selectedYear === yr ? "rgba(99, 102, 241, 0.2)" : "transparent",
                color: selectedYear === yr ? "var(--accent-indigo)" : "var(--text-dim)",
                border: selectedYear === yr ? "1px solid rgba(99, 102, 241, 0.4)" : "1px solid transparent",
                cursor: "pointer",
                transition: "all 0.15s ease",
                whiteSpace: "nowrap",
              }}
            >
              {yr}
            </button>
          ))
        )}
      </div>

      {/* Year-Wise Subject Name Pills (shown automatically when a specific Year is active) */}
      {selectedYear !== "All Years" && availableSubjects.length > 0 && setSelectedSubject && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            marginBottom: "10px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: "var(--text-muted)", fontSize: "0.75rem", fontWeight: 600, marginRight: "4px" }}>
            <GraduationCap size={13} />
            <span>Subjects ({selectedYear}):</span>
          </div>
          {["All Subjects", ...availableSubjects].map((subj) => {
            const active = selectedSubject === subj;
            return (
              <button
                key={subj}
                type="button"
                onClick={() => setSelectedSubject(subj)}
                style={{
                  padding: "4px 10px",
                  borderRadius: "999px",
                  fontSize: "0.73rem",
                  fontWeight: 700,
                  background: active ? "rgba(16, 185, 129, 0.16)" : "var(--bg-surface-elevated)",
                  color: active ? "#059669" : "var(--text-dim)",
                  border: active ? "1px solid rgba(16, 185, 129, 0.45)" : "1px solid var(--border-subtle)",
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                  whiteSpace: "nowrap",
                }}
              >
                {subj}
              </button>
            );
          })}
          {onSaveSubjectOfflinePack && totalCount > 0 && selectedSubject !== "All Subjects" && (
            <button
              type="button"
              disabled={Boolean(savingOfflinePack?.active)}
              onClick={onSaveSubjectOfflinePack}
              title={`Download & pin all ${Math.min(15, totalCount)} ${selectedSubject} notes to device offline storage`}
              style={{
                padding: "4px 10px",
                borderRadius: "999px",
                fontSize: "0.72rem",
                fontWeight: 800,
                background: savingOfflinePack?.done ? "#dcfce7" : "#eef2ff",
                color: savingOfflinePack?.done ? "#15803d" : "#3730a3",
                border: savingOfflinePack?.done ? "1px solid #86efac" : "1px solid #c7d2fe",
                cursor: savingOfflinePack?.active ? "wait" : "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {savingOfflinePack?.active
                ? `📥 Saving ${savingOfflinePack.current}/${savingOfflinePack.total}...`
                : savingOfflinePack?.done
                ? `✓ Saved ${savingOfflinePack.saved} Offline`
                : `📥 Save ${selectedSubject} Offline (${Math.min(15, totalCount)})`}
            </button>
          )}
        </div>
      )}

      {/* Dynamic Branch / Department Chips & View Mode Switcher */}
      <div className="branch-chips-bar">
        <div className="branch-chips-list">
          <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: "var(--text-muted)", fontSize: "0.75rem", fontWeight: 600, marginRight: "4px" }}>
            <Layers size={13} />
            <span>Branch:</span>
          </div>
          {branchList.map((branch) => (
            <button
              key={branch}
              className={`branch-chip ${selectedBranch === branch ? "active" : ""}`}
              onClick={() => setSelectedBranch(branch)}
            >
              {branch}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexShrink: 0 }}>
          {/* View Mode Switcher */}
          {setViewMode && (
            <div
              className="arcade-view-toggle"
              style={{
                display: "flex",
                background: "var(--bg-surface-elevated)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "var(--radius-sm)",
                padding: "2px",
                gap: "2px",
              }}
            >
              <button
                className={`btn-icon ${viewMode === "grid" ? "active" : ""}`}
                style={{
                  width: "30px",
                  height: "30px",
                  borderRadius: "6px",
                  background: viewMode === "grid" ? "rgba(99, 102, 241, 0.25)" : "transparent",
                  color: viewMode === "grid" ? "var(--accent-indigo)" : "var(--text-dim)",
                }}
                onClick={() => setViewMode("grid")}
                title="Cards Grid View"
              >
                <LayoutGrid size={15} />
              </button>
              <button
                className={`btn-icon ${viewMode === "table" ? "active" : ""}`}
                style={{
                  width: "30px",
                  height: "30px",
                  borderRadius: "6px",
                  background: viewMode === "table" ? "rgba(6, 182, 212, 0.25)" : "transparent",
                  color: viewMode === "table" ? "var(--accent-cyan)" : "var(--text-dim)",
                }}
                onClick={() => setViewMode("table")}
                title="Compact List View"
              >
                <List size={15} />
              </button>
            </div>
          )}

          {/* ⚡ Client-Side Instant Sort (0 Server Load) */}
          {setSortBy && (
            <div style={{ display: "flex", alignItems: "center" }}>
              <select
                className="arcade-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                style={{
                  height: "30px",
                  padding: "0 8px",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  borderRadius: "var(--radius-sm)",
                  border: "1.5px solid var(--border-subtle)",
                  background: "var(--bg-primary)",
                  color: "var(--text-main)",
                  cursor: "pointer",
                  outline: "none",
                }}
                title="Sort Notes (100% Instant Client-Side)"
              >
                <option value="recent">⚡ Recently Added</option>
                <option value="popular">🔥 Most Downloaded</option>
                <option value="size">📦 Smallest Size</option>
                <option value="title">🔤 Title (A-Z)</option>
              </select>
            </div>
          )}

          {/* Hide Revised Filter Pill */}
          {setHideRevisedNotes && (revisedCount > 0 || hideRevisedNotes) && (
            <button
              type="button"
              className={`arcade-revised-pill ${hideRevisedNotes ? "active" : ""}`}
              onClick={() => setHideRevisedNotes(!hideRevisedNotes)}
              style={{
                height: "30px",
                padding: "0 10px",
                fontSize: "0.74rem",
                fontWeight: 700,
                borderRadius: "var(--radius-sm)",
                border: hideRevisedNotes ? "1.5px solid #059669" : "1.5px solid var(--border-subtle)",
                background: hideRevisedNotes ? "#dcfce7" : "var(--bg-primary)",
                color: hideRevisedNotes ? "#065f46" : "var(--text-muted)",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
              title="Toggle hiding notes you already marked Revised ✓"
            >
              {hideRevisedNotes ? `✓ Hiding Revised (${revisedCount})` : `Hide Revised (${revisedCount})`}
            </button>
          )}

          {onToggleSelectionMode && (
            <button
              type="button"
              onClick={onToggleSelectionMode}
              style={{
                height: "30px",
                padding: "0 10px",
                fontSize: "0.74rem",
                fontWeight: 700,
                borderRadius: "var(--radius-sm)",
                border: selectionMode ? "1.5px solid #4f46e5" : "1.5px solid var(--border-subtle)",
                background: selectionMode ? "#eef2ff" : "var(--bg-primary)",
                color: selectionMode ? "#3730a3" : "var(--text-muted)",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
              title="Select multiple notes to save offline or share as a list"
            >
              {selectionMode ? "✓ Selecting" : "☑️ Select Notes"}
            </button>
          )}

          <div style={{ fontSize: "0.82rem", color: "var(--text-dim)", fontWeight: 600 }}>
            {showOnlyOffline ? (
              <span style={{ color: "#059669", fontWeight: 700 }}>
                Showing <span style={{ color: "var(--text-main)", fontWeight: 800 }}>{totalCount}</span> offline saved notes (0 KB Data)
              </span>
            ) : (
              <>Showing <span style={{ color: "var(--text-main)", fontWeight: 800 }}>{totalCount}</span> notes</>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
