import React, { useState } from "react";
import { X, BookOpen, HardDrive, UploadCloud, Bell, Sparkles, Flame, ShieldCheck, Search, CheckCircle2 } from "lucide-react";

const QUICK_TAGS = ["All", "Download", "Offline", "Upload", "Alerts", "AI", "Quiz", "Eye Comfort"];

const GUIDE_SECTIONS = [
  {
    id: "notes",
    tag: "Download",
    icon: BookOpen,
    color: "#0284c7",
    title: "1. Notes Search, View & Download",
    where: "Home Feed • Top Search Bar (Ctrl+K) • Branch/Semester Filters",
    steps: [
      "Top Search Bar ya Ctrl+K par subject/unit naam type karein (ya Mic se bolkar search karein).",
      "Card par View/Read click karke Virtual PDF Reader kholein — Last Read Page auto-save hota hai.",
      "Download button par click karke Front & Back Cover QR Pass wala PDF save karein; Save (Bookmark) aur Mark Done se progress track karein.",
    ],
  },
  {
    id: "offline",
    tag: "Offline",
    icon: HardDrive,
    color: "#059669",
    title: "2. Install App (PWA) & Offline Storage Vault",
    where: "Navbar → Install App • Profile → Offline Storage Vault (Mobile: Vault tab)",
    steps: [
      "Top Navbar mein Install App par tap karke Chrome/Edge se Android ya Desktop app install karein.",
      "Kisi bhi NoteCard ko offline save karein ya Swipe Revise kholein — saare PDFs & Flashcards IndexedDB mein save rehte hain.",
      "Profile → Offline Storage Vault mein saved MB, Export (.pdf / .json), aur 1-click Clear Old PDFs use karein.",
    ],
  },
  {
    id: "upload",
    tag: "Upload",
    icon: UploadCloud,
    color: "#4f46e5",
    title: "3. Upload Notes & Contribute",
    where: "Top Navbar → Upload Notes (Login required)",
    steps: [
      "Account mein Sign In karke Top Navbar ke Upload Notes button par click karein.",
      "Apna PDF select karein aur Subject, Branch, Course & Semester details fill karein.",
      "Submit karne ke baad bottom progress pill mein live upload status dekhein; verify hote hi notes live ho jaate hain.",
    ],
  },
  {
    id: "alerts",
    tag: "Alerts",
    icon: Bell,
    color: "#d97706",
    title: "4. Notice Board & Push Alerts",
    where: "Top Bar → Notices • Push Alerts",
    steps: [
      "Top bar mein Notices button par click karke latest university exam circulars & datesheets dekhein.",
      "Push Alerts button par tap karke browser notification permission Allow karein.",
      "Ab naye uploaded PYQs, notes aur exam reminders bina website khole seedha phone par milenge.",
    ],
  },
  {
    id: "ai",
    tag: "AI",
    icon: Sparkles,
    color: "#7c3aed",
    title: "5. AI Study Pod, Diagrams, TTS & A4 Cheat Sheet",
    where: "Floating AI Study / Circle Search • Reader → Explain Page • Summary → Listen / A4 Sheet",
    steps: [
      "NoteCard par AI Summary ya PDF Reader mein Explain Page dabakar instant explanation paayein.",
      "Summary tab par Listen (1x | 1.5x | 2x) se audio revision sunein aur Diagrams tab mein Mermaid flowcharts dekhein.",
      "A4 Cheat Sheet button se Flashcards + Summaries + Custom Notes ko 2-Column A4 PDF mein print/save karein.",
    ],
  },
  {
    id: "revise",
    tag: "Quiz",
    icon: Flame,
    color: "#ea580c",
    title: "6. Swipe Revise, 5-Min Quiz & Campus AirDrop",
    where: "Top Bar / Mobile Bottom Nav → Revise & AirDrop",
    steps: [
      "Revise kholkar Right Swipe (Pata Hai +15 XP), Left Swipe (Revise Later), ya Add Offline Card use karein.",
      "Upar 5-Min Quiz button par click karke timer-based MCQ exam practice aur live scorecard dekhein.",
      "AirDrop → Flashcard Deck ya Share Note se bina internet QR code scan karke doston ko notes & cards bhejein.",
    ],
  },
  {
    id: "controls",
    tag: "Eye Comfort",
    icon: ShieldCheck,
    color: "#0f766e",
    title: "7. Eye Comfort, Reading Ruler, Zen Mode & Shortcuts",
    where: "Shortcuts HUD (?) • Reader → Sepia / Ruler • Profile → Passkey",
    steps: [
      "E key dabakar puri website par Warm Blue-Light Eye-Comfort Filter lagayein; PDF Reader mein Sepia aur Ruler ON karein.",
      "Z key se distraction-free Zen Focus Mode, D se Dark/Light Theme, aur F se Fullscreen toggle karein.",
      "? key dabakar saare keyboard shortcuts dekhein aur Profile → Security mein Biometric Passkey add karein.",
    ],
  },
];

function StepIllustration({ id }) {
  switch (id) {
    case "notes":
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="Search and Download Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#f0f9ff" stroke="#bae6fd" strokeWidth="2" />
          <rect x="16" y="16" width="188" height="24" rx="8" fill="#ffffff" stroke="#7dd3fc" />
          <circle cx="30" cy="28" r="5" fill="none" stroke="#0284c7" strokeWidth="2" />
          <rect x="42" y="24" width="90" height="8" rx="4" fill="#cbd5e1" />
          <rect x="158" y="21" width="38" height="14" rx="4" fill="#e0f2fe" />
          <text x="164" y="31" fontSize="8" fontWeight="700" fill="#0369a1">Ctrl+K</text>
          <rect x="16" y="48" width="90" height="56" rx="8" fill="#ffffff" stroke="#cbd5e1" />
          <rect x="24" y="56" width="52" height="7" rx="3" fill="#0f172a" />
          <rect x="24" y="68" width="70" height="5" rx="2" fill="#94a3b8" />
          <rect x="24" y="84" width="36" height="13" rx="6" fill="#0284c7" />
          <text x="31" y="93" fontSize="7" fontWeight="700" fill="#fff">Read</text>
          <rect x="64" y="84" width="34" height="13" rx="6" fill="#e0f2fe" />
          <text x="69" y="93" fontSize="7" fontWeight="700" fill="#0369a1">PDF</text>
          <rect x="114" y="48" width="90" height="56" rx="8" fill="#ffffff" stroke="#cbd5e1" />
          <rect x="122" y="56" width="60" height="7" rx="3" fill="#0f172a" />
          <rect x="122" y="68" width="68" height="5" rx="2" fill="#94a3b8" />
          <rect x="122" y="84" width="44" height="13" rx="6" fill="#7c3aed" />
          <text x="127" y="93" fontSize="7" fontWeight="700" fill="#fff">Summary</text>
        </svg>
      );
    case "offline":
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="Offline Vault and PWA Install Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#ecfdf5" stroke="#a7f3d0" strokeWidth="2" />
          <rect x="16" y="16" width="84" height="22" rx="11" fill="#059669" />
          <text x="27" y="30" fontSize="8" fontWeight="700" fill="#ffffff">Install App</text>
          <rect x="112" y="16" width="92" height="22" rx="6" fill="#ffffff" stroke="#6ee7b7" />
          <text x="120" y="30" fontSize="8" fontWeight="700" fill="#047857">Offline Vault</text>
          <rect x="16" y="46" width="188" height="58" rx="10" fill="#ffffff" stroke="#6ee7b7" />
          <rect x="26" y="56" width="92" height="8" rx="4" fill="#0f172a" />
          <rect x="26" y="70" width="168" height="7" rx="3" fill="#d1fae5" />
          <rect x="26" y="70" width="110" height="7" rx="3" fill="#10b981" />
          <rect x="26" y="84" width="52" height="13" rx="5" fill="#ecfdf5" stroke="#6ee7b7" />
          <text x="33" y="93" fontSize="7" fontWeight="700" fill="#047857">Export PDF</text>
          <rect x="84" y="84" width="58" height="13" rx="5" fill="#fffbeb" stroke="#fcd34d" />
          <text x="90" y="93" fontSize="7" fontWeight="700" fill="#b45309">Clear Old</text>
        </svg>
      );
    case "upload":
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="Upload Notes Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#eef2ff" stroke="#c7d2fe" strokeWidth="2" />
          <rect x="20" y="16" width="180" height="56" rx="10" fill="#ffffff" stroke="#818cf8" strokeDasharray="5 3" strokeWidth="1.5" />
          <path d="M110 28 L100 40 H107 V52 H113 V40 H120 Z" fill="#4f46e5" />
          <text x="72" y="64" fontSize="8" fontWeight="700" fill="#3730a3">Drop PDF / Lecture Notes</text>
          <rect x="20" y="80" width="180" height="24" rx="8" fill="#ffffff" stroke="#c7d2fe" />
          <rect x="28" y="88" width="115" height="8" rx="4" fill="#e0e7ff" />
          <rect x="28" y="88" width="84" height="8" rx="4" fill="#4f46e5" />
          <text x="150" y="95" fontSize="8" fontWeight="800" fill="#4f46e5">74%</text>
        </svg>
      );
    case "alerts":
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="Notices and Push Alerts Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#fffbeb" stroke="#fde68a" strokeWidth="2" />
          <rect x="18" y="16" width="86" height="22" rx="11" fill="#d97706" />
          <text x="30" y="30" fontSize="8" fontWeight="700" fill="#ffffff">Push Alerts</text>
          <rect x="112" y="16" width="90" height="22" rx="11" fill="#ffffff" stroke="#fcd34d" />
          <text x="128" y="30" fontSize="8" fontWeight="700" fill="#92400e">Notices 9+</text>
          <rect x="18" y="46" width="184" height="26" rx="8" fill="#ffffff" stroke="#fcd34d" />
          <circle cx="32" cy="59" r="5" fill="#ef4444" />
          <text x="44" y="62" fontSize="8" fontWeight="700" fill="#0f172a">Exam Datesheet Updated</text>
          <rect x="18" y="78" width="184" height="26" rx="8" fill="#ffffff" stroke="#fcd34d" />
          <circle cx="32" cy="91" r="5" fill="#10b981" />
          <text x="44" y="94" fontSize="8" fontWeight="700" fill="#0f172a">New DBMS PYQ Added</text>
        </svg>
      );
    case "ai":
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="AI Study Pod, Diagrams and A4 Sheet Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#f5f3ff" stroke="#ddd6fe" strokeWidth="2" />
          <rect x="16" y="16" width="188" height="22" rx="8" fill="#ffffff" stroke="#ddd6fe" />
          <text x="26" y="30" fontSize="7.5" fontWeight="700" fill="#6d28d9">Chat  •  Diagrams  •  Summary</text>
          <rect x="16" y="46" width="92" height="58" rx="8" fill="#0f172a" />
          <rect x="34" y="54" width="56" height="14" rx="4" fill="#1e293b" stroke="#38bdf8" />
          <line x1="62" y1="68" x2="62" y2="78" stroke="#38bdf8" strokeWidth="1.5" />
          <rect x="26" y="78" width="72" height="14" rx="4" fill="#1e293b" stroke="#a855f7" />
          <rect x="116" y="46" width="88" height="26" rx="7" fill="#ffffff" stroke="#c4b5fd" />
          <text x="124" y="62" fontSize="8" fontWeight="700" fill="#6d28d9">Listen 1.5x</text>
          <rect x="116" y="78" width="88" height="26" rx="7" fill="#059669" />
          <text x="125" y="94" fontSize="8" fontWeight="700" fill="#ffffff">A4 Cheat Sheet</text>
        </svg>
      );
    case "revise":
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="Swipe Revise, Quiz and AirDrop Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#fff7ed" stroke="#fed7aa" strokeWidth="2" />
          <rect x="18" y="18" width="94" height="84" rx="10" fill="#ffffff" stroke="#fb923c" strokeWidth="1.8" />
          <text x="30" y="36" fontSize="8" fontWeight="800" fill="#c2410c">Swipe / Quiz</text>
          <rect x="28" y="46" width="74" height="7" rx="3" fill="#0f172a" />
          <rect x="28" y="58" width="60" height="6" rx="3" fill="#94a3b8" />
          <rect x="28" y="76" width="34" height="14" rx="6" fill="#dcfce7" />
          <text x="34" y="86" fontSize="7" fontWeight="700" fill="#15803d">+15 XP</text>
          <rect x="66" y="76" width="36" height="14" rx="6" fill="#fef3c7" />
          <text x="72" y="86" fontSize="7" fontWeight="700" fill="#b45309">Quiz</text>
          <rect x="124" y="18" width="78" height="84" rx="10" fill="#ffffff" stroke="#93c5fd" strokeWidth="1.8" />
          <text x="135" y="36" fontSize="8" fontWeight="800" fill="#1d4ed8">AirDrop QR</text>
          <rect x="142" y="44" width="42" height="42" rx="4" fill="#0f172a" />
          <rect x="148" y="50" width="12" height="12" fill="#ffffff" />
          <rect x="166" y="68" width="12" height="12" fill="#ffffff" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 220 120" width="100%" height="110" aria-label="Eye Comfort, Zen Mode and Shortcuts Preview">
          <rect x="4" y="4" width="212" height="112" rx="12" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
          <rect x="16" y="20" width="188" height="22" rx="6" fill="rgba(56,189,248,0.16)" stroke="#38bdf8" />
          <text x="26" y="34" fontSize="8" fontWeight="700" fill="#7dd3fc">Reading Ruler Spotlight</text>
          <rect x="16" y="52" width="44" height="22" rx="6" fill="#1e293b" stroke="#fbbf24" />
          <text x="26" y="66" fontSize="8" fontWeight="800" fill="#fcd34d">E Eye</text>
          <rect x="66" y="52" width="44" height="22" rx="6" fill="#1e293b" stroke="#34d399" />
          <text x="76" y="66" fontSize="8" fontWeight="800" fill="#6ee7b7">Z Zen</text>
          <rect x="116" y="52" width="44" height="22" rx="6" fill="#1e293b" stroke="#a855f7" />
          <text x="123" y="66" fontSize="8" fontWeight="800" fill="#e9d5ff">D Dark</text>
          <rect x="166" y="52" width="38" height="22" rx="6" fill="#1e293b" stroke="#38bdf8" />
          <text x="180" y="66" fontSize="8" fontWeight="800" fill="#bae6fd">?</text>
          <text x="18" y="96" fontSize="8" fontWeight="600" fill="#94a3b8">Biometric Passkey • Warm Blue-Light Filter</text>
        </svg>
      );
  }
}

/**
 * Complete student-friendly About & How-It-Works Guide Modal with step cards,
 * inline visual UI illustrations, quick filter pills, and live search bar.
 */
export default function AboutGuideModal({ isOpen, onClose }) {
  const [filterText, setFilterText] = useState("");
  const [activeTag, setActiveTag] = useState("All");
  if (!isOpen) return null;

  const q = filterText.trim().toLowerCase();
  const visibleSections = GUIDE_SECTIONS.filter((sec) => {
    if (activeTag !== "All" && sec.tag !== activeTag) return false;
    if (!q) return true;
    return (
      sec.title.toLowerCase().includes(q) ||
      sec.where.toLowerCase().includes(q) ||
      sec.tag.toLowerCase().includes(q) ||
      sec.steps.some((st) => st.toLowerCase().includes(q))
    );
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="About and Student Guide"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2450,
        background: "rgba(2, 6, 23, 0.72)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: "820px",
          maxHeight: "90vh",
          borderRadius: "20px",
          background: "#ffffff",
          border: "1px solid #e2e8f0",
          boxShadow: "0 24px 60px rgba(15, 23, 42, 0.35)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "16px 20px",
            background: "linear-gradient(135deg, #0f172a, #1e1b4b)",
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800 }}>
              🎓 Free Study Material — Complete Step-by-Step Guide
            </h2>
            <div style={{ fontSize: "0.75rem", color: "#cbd5e1", marginTop: "2px" }}>
              Har feature ka visual preview + step-by-step instructions (Press G anytime)
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Student Guide"
            style={{
              width: "32px",
              height: "32px",
              borderRadius: "8px",
              border: "1px solid rgba(255,255,255,0.2)",
              background: "rgba(255,255,255,0.08)",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Search Bar + Quick Topic Filter Pills */}
        <div style={{ padding: "12px 20px", borderBottom: "1px solid #e2e8f0", background: "#f8fafc", display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ position: "relative" }}>
            <Search size={14} color="#64748b" style={{ position: "absolute", left: "10px", top: "50%", transform: "translateY(-50%)" }} />
            <input
              type="text"
              placeholder="Search any step or feature (e.g. download, offline, upload, alerts, quiz, cheat sheet)..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 12px 8px 32px",
                borderRadius: "10px",
                border: "1px solid #cbd5e1",
                fontSize: "0.8rem",
                color: "#0f172a",
                boxSizing: "border-box",
              }}
            />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            {QUICK_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setActiveTag(tag)}
                style={{
                  padding: "3px 10px",
                  borderRadius: "999px",
                  border: activeTag === tag ? "1px solid #4f46e5" : "1px solid #cbd5e1",
                  background: activeTag === tag ? "#4f46e5" : "#ffffff",
                  color: activeTag === tag ? "#ffffff" : "#475569",
                  fontSize: "0.7rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        <div style={{ padding: "16px 20px", overflowY: "auto", display: "grid", gap: "14px" }}>
          {visibleSections.length === 0 ? (
            <div style={{ padding: "28px", textAlign: "center", color: "#64748b", fontSize: "0.84rem" }}>
              No matching guide steps found. Try clearing the search filter.
            </div>
          ) : (
            visibleSections.map((sec) => {
              const Icon = sec.icon;
              return (
                <div
                  key={sec.id}
                  style={{
                    padding: "14px 16px",
                    borderRadius: "14px",
                    border: "1px solid #e2e8f0",
                    background: "#f8fafc",
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: "14px",
                    alignItems: "center",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.9rem", fontWeight: 800, color: "#0f172a" }}>
                      <Icon size={16} color={sec.color} />
                      <span>{sec.title}</span>
                    </div>
                    <div style={{ fontSize: "0.72rem", fontWeight: 700, color: sec.color, marginTop: "4px", marginBottom: "8px" }}>
                      📍 {sec.where}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {sec.steps.map((stepText, idx) => (
                        <div key={`${sec.id}-s-${idx}`} style={{ display: "flex", alignItems: "flex-start", gap: "6px", fontSize: "0.76rem", color: "#334155", lineHeight: 1.45 }}>
                          <CheckCircle2 size={13} color={sec.color} style={{ flexShrink: 0, marginTop: "2px" }} />
                          <span>
                            <strong>Step {idx + 1}:</strong> {stepText}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div style={{ maxWidth: "240px", width: "100%", justifySelf: "center" }}>
                    <StepIllustration id={sec.id} />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
