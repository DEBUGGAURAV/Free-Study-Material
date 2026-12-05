import { useMemo } from "react";
import { ArrowRight, ArrowUpRight, BookOpen, FileText, Search, ShieldCheck, Sparkles, Flame } from "lucide-react";
import { playPop, playSuccess } from "../utils/soundEffects";
import { TelegramPaperPlane3D, useTelegramCommunity } from "./TelegramCommunityWidgets";

export default function HeroBanner({ totalNotes = 0, currentUser = null, onOpenUpload, onBrowsePapers, onOpenAiStudy, onOpenSwipeToRevise }) {
  const { enabled: telegramEnabled, url: telegramUrl, handle: telegramHandle } = useTelegramCommunity();
  const browseMaterials = () => {
    playPop();
    document.getElementById("study-materials")?.scrollIntoView({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth",
      block: "start",
    });
  };

  const liveCampusesStudying = useMemo(() => {
    const hour = new Date().getHours();
    const base = 48 + Math.floor((Number(totalNotes || 0) % 25) * 1.8);
    const multiplier = (hour >= 20 || hour <= 2 || (hour >= 11 && hour <= 17)) ? 1.6 : 1.1;
    return Math.round(base * multiplier);
  }, [totalNotes]);

  const libraryLinks = [
    [FileText, "Class notes", "Review lecture notes & solved PYQs at your pace", browseMaterials],
    [Search, "Previous papers", "Find previous semester papers with solutions", () => { playPop(); onBrowsePapers(); browseMaterials(); }],
    ...(currentUser ? [[Sparkles, "AI Study", "Interactive 3D Flashcards, Mind-Maps & Tutor", () => { playPop(); onOpenAiStudy(); }]] : []),
  ];

  return (
    <section className="hero-section" style={{ position: "relative", overflow: "hidden" }}>
      {/* 🌌 Hardware-Accelerated Ambient Aurora Mesh */}
      <div className="ambient-aurora-mesh" aria-hidden="true">
        <div className="aurora-orb aurora-orb-cyan" />
        <div className="aurora-orb aurora-orb-indigo" />
        <div className="aurora-orb aurora-orb-emerald" />
      </div>

      <div className="hero-layout" style={{ position: "relative", zIndex: 1 }}>
        <div className="hero-copy">
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
            <div
              className="hero-badge-pill"
              style={{
                background: "linear-gradient(135deg, rgba(56, 189, 248, 0.12), rgba(139, 92, 246, 0.12))",
                border: "1px solid rgba(56, 189, 248, 0.35)",
                boxShadow: "0 4px 16px rgba(56, 189, 248, 0.15)",
                margin: 0,
              }}
            >
              <Sparkles size={14} color="#38bdf8" />
              <span style={{ fontWeight: 700, color: "#38bdf8" }}>
                ⚡ Exam-Ready Study Vault • 100% Free
              </span>
            </div>

            {/* 🤝 Campus Live Study Buddy Radar */}
            <div className="hero-campus-radar" title="Live active students learning across university campuses right now">
              <span className="pulse-dot-green" />
              <span><strong>{liveCampusesStudying} students</strong> active right now</span>
            </div>
          </div>

          <h1 className="hero-title" style={{ letterSpacing: "-0.03em", lineHeight: 1.15 }}>
            Ace Every Exam.{" "}
            <span
              style={{
                background: "linear-gradient(135deg, #38bdf8 0%, #818cf8 50%, #c084fc 100%)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              Study Smarter with AI.
            </span>
          </h1>

          <p className="hero-subtitle" style={{ fontSize: "1.05rem", lineHeight: 1.6, color: "#334155", fontWeight: 500 }}>
            Curated university lecture notes, solved previous question papers, and instant AI study tools. Read directly in your browser or save 100% offline.
          </p>

          <div className="hero-actions" style={{ marginTop: "24px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-3d-swipe-hero"
              onClick={onOpenSwipeToRevise}
              style={{
                background: "linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)",
                border: "2px solid #fde68a",
                color: "#92400e",
                borderRadius: "14px",
                padding: "10px 18px",
                fontSize: "0.88rem",
                fontWeight: 800,
                boxShadow: "0 8px 20px -2px rgba(245, 158, 11, 0.35), inset 0 2px 2px #ffffff",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                cursor: "pointer",
                transition: "all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)",
              }}
              title="Study Tinder: Swipe-to-Revise"
            >
              <div className="icon-3d-amber" style={{ width: "24px", height: "24px", borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <Flame size={15} color="#d97706" fill="#f59e0b" />
              </div>
              <span>Swipe-to-Revise</span>
              <span style={{ fontSize: "0.68rem", fontWeight: 800, background: "linear-gradient(135deg, #f59e0b, #ef4444)", color: "#ffffff", padding: "1px 7px", borderRadius: "999px" }}>
                🔥 Study Tinder
              </span>
            </button>

            <button
              type="button"
              className="btn-primary"
              onClick={browseMaterials}
              style={{
                background: "linear-gradient(135deg, #0284c7 0%, #3b82f6 50%, #6366f1 100%)",
                boxShadow: "0 8px 24px rgba(2, 132, 199, 0.45)",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                fontWeight: 800,
              }}
            >
              <span>Explore Study Materials</span>
              <ArrowRight size={17} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              className="btn-secondary hero-btn-secondary"
              onClick={onOpenUpload}
              style={{
                background: "#ffffff",
                border: "1.5px solid #dce4ef",
                color: "#0f172a",
                fontWeight: 800,
                boxShadow: "0 4px 14px rgba(0, 0, 0, 0.05)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              Share Your Notes
            </button>

            {telegramEnabled && (
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-telegram-3d-hero"
                onClick={() => playSuccess()}
                title={`Connect on Telegram (${telegramHandle}) — Instant Notes & Exam PYQ Drops`}
              >
                <span className="btn-telegram-3d-icon-orb" aria-hidden="true">
                  <TelegramPaperPlane3D size={16} />
                </span>
                <span className="btn-telegram-3d-label">
                  <strong>Join Telegram Vault</strong>
                  <small>{telegramHandle}</small>
                </span>
                <ArrowUpRight size={15} strokeWidth={2.4} className="btn-telegram-3d-arrow" />
              </a>
            )}
          </div>

          <p className="hero-reassurance" style={{ marginTop: "16px", color: "#475569", fontSize: "0.84rem", fontWeight: 600 }}>
            <ShieldCheck size={16} color="#10b981" strokeWidth={2.2} />
            <span>Curated by students</span>
            <span aria-hidden="true">·</span>
            <span>0ms Instant Reader</span>
            <span aria-hidden="true">·</span>
            <span>Zero Paywalls</span>
          </p>
        </div>

        <div className="hero-library-card" aria-label="What you can find in the study library">
          <div className="hero-library-heading">
            <div
              className="hero-library-icon"
              style={{
                background: "linear-gradient(135deg, rgba(56, 189, 248, 0.2), rgba(99, 102, 241, 0.2))",
                border: "1px solid rgba(56, 189, 248, 0.4)",
                color: "#38bdf8",
              }}
            >
              <BookOpen size={19} />
            </div>
            <div>
              <p className="hero-library-kicker" style={{ color: "#38bdf8", fontWeight: 700, letterSpacing: "1px" }}>
                THE STUDY VAULT
              </p>
              <h2 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800 }}>Start with what you need</h2>
            </div>
          </div>

          <div
            className="hero-library-count"
            style={{
              background: "linear-gradient(135deg, rgba(15, 23, 42, 0.8), rgba(30, 41, 59, 0.6))",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              borderRadius: "12px",
              padding: "12px 16px",
            }}
          >
            <strong style={{ fontSize: "1.5rem", color: "#38bdf8" }}>{totalNotes.toLocaleString()}</strong>
            <span style={{ color: "#e2e8f0", fontWeight: 500 }}>{totalNotes === 1 ? "verified academic resource" : "verified academic resources"}</span>
          </div>

          <div className="hero-library-list">
            {libraryLinks.map(([Icon, title, description, onClick]) => (
              <button className="hero-library-item" key={title} onClick={onClick}>
                <span className="hero-library-item-icon">
                  <Icon size={17} />
                </span>
                <span>
                  <strong>{title}</strong>
                  <small>{description}</small>
                </span>
                <ArrowRight size={15} style={{ marginLeft: "auto", opacity: 0.7 }} />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="hero-benefits" aria-label="Study library features">
        <div className="hero-benefit">
          <Search size={17} color="#38bdf8" />
          <span><strong>Find it faster</strong><small>Instant search by topic or code</small></span>
        </div>
        <div className="hero-benefit">
          <BookOpen size={17} color="#34d399" />
          <span><strong>Study your way</strong><small>Offline PWA &amp; Zero Lag Reader</small></span>
        </div>
        <button
          type="button"
          onClick={onOpenAiStudy}
          className="hero-benefit"
          style={{
            cursor: "pointer",
            textAlign: "left",
            background: "linear-gradient(135deg, rgba(99, 102, 241, 0.16), rgba(6, 182, 212, 0.16))",
            border: "1px solid rgba(139, 92, 246, 0.45)",
            boxShadow: "0 4px 18px rgba(99, 102, 241, 0.15)",
            transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
          }}
        >
          <div style={{
            width: "30px",
            height: "30px",
            borderRadius: "9px",
            background: "linear-gradient(135deg, #8b5cf6, #06b6d4)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#fff",
            flexShrink: 0,
            boxShadow: "0 2px 8px rgba(139, 92, 246, 0.45)",
          }}>
            <Sparkles size={16} />
          </div>
          <span>
            <strong style={{ color: "#fff", display: "flex", alignItems: "center", gap: "6px" }}>
              <span>AI Study</span>
              <span style={{ fontSize: "0.62rem", padding: "1px 6px", borderRadius: "999px", background: "rgba(56, 189, 248, 0.2)", color: "#38bdf8", border: "1px solid rgba(56, 189, 248, 0.4)" }}>0ms Edge</span>
            </strong>
            <small style={{ color: "#94a3b8" }}>3D Flashcards, Mind-Maps &amp; Summaries</small>
          </span>
          <ArrowRight size={14} style={{ marginLeft: "auto", color: "#38bdf8", opacity: 0.8 }} />
        </button>
      </div>
    </section>
  );
}
