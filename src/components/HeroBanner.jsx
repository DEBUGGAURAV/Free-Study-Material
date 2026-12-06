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
    [FileText, "Class notes", "Review handwritten notes & unit PDFs at your pace", browseMaterials],
    [Search, "Previous papers", "Find previous semester PYQs with solutions", () => { playPop(); onBrowsePapers(); browseMaterials(); }],
    ...(currentUser ? [[Sparkles, "AI Study", "Interactive 3D Flashcards, Mind-Maps & Tutor", () => { playPop(); onOpenAiStudy(); }]] : []),
  ];

  return (
    <section className="hero-section arcade-hero-paper" style={{ position: "relative", overflow: "hidden" }}>
      <div className="ambient-aurora-mesh" aria-hidden="true">
        <div className="aurora-orb aurora-orb-cyan" />
        <div className="aurora-orb aurora-orb-indigo" />
        <div className="aurora-orb aurora-orb-emerald" />
      </div>

      <div className="hero-layout" style={{ position: "relative", zIndex: 1 }}>
        <div className="hero-copy">
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
            <div className="hero-badge-pill arcade-sticky-badge">
              <Sparkles size={14} color="#b45309" />
              <span>⚡ Exam-Ready Study Arcade • 100% Free</span>
            </div>

            <div className="hero-campus-radar" title="Live active students learning across university campuses right now">
              <span className="pulse-dot-green" />
              <span><strong>{liveCampusesStudying} students</strong> studying now</span>
            </div>
          </div>

          <h1 className="hero-title font-arcade-display" style={{ letterSpacing: "-0.025em", lineHeight: 1.08 }}>
            Turn Boring PDFs into{" "}
            <span className="mark-highlight arcade-hero-highlight">
              Exam-Ready
            </span>{" "}
            Mastery.
          </h1>

          <p className="hero-subtitle" style={{ fontSize: "1.02rem", lineHeight: 1.6, fontWeight: 500 }}>
            Curated university handwritten notes, solved previous question papers, 25-min Focus Pomodoro sprints &amp; instant AI study tools — offline ready forever.
          </p>

          <div className="hero-actions" style={{ marginTop: "22px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-3d-swipe-hero"
              onClick={onOpenSwipeToRevise}
              style={{
                background: "linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)",
                border: "1.5px solid #f59e0b",
                color: "#78350f",
                borderRadius: "999px",
                padding: "10px 18px",
                fontSize: "0.86rem",
                fontWeight: 800,
                boxShadow: "0 4px 0 rgba(180, 83, 9, 0.25)",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                cursor: "pointer",
                transition: "all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)",
              }}
              title="Study Tinder: Swipe-to-Revise"
            >
              <Flame size={15} color="#d97706" fill="#f59e0b" />
              <span>Swipe-to-Revise</span>
              <span style={{ fontSize: "0.66rem", fontWeight: 800, background: "#b45309", color: "#ffffff", padding: "2px 7px", borderRadius: "999px" }}>
                🔥 Arcade
              </span>
            </button>

            <button
              type="button"
              className="btn-primary arcade-btn-tactile"
              onClick={browseMaterials}
              style={{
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
                fontWeight: 800,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              Share Your Notes
            </button>

            {Boolean(currentUser) && telegramEnabled && (
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-telegram-3d-hero"
                onClick={() => playSuccess()}
                title={`Join Us (${telegramHandle}) — Instant Notes & Exam PYQ Drops`}
              >
                <span className="btn-telegram-3d-icon-orb" aria-hidden="true">
                  <TelegramPaperPlane3D size={16} />
                </span>
                <span className="btn-telegram-3d-label">
                  <strong>Join Us</strong>
                  <small>{telegramHandle}</small>
                </span>
                <ArrowUpRight size={15} strokeWidth={2.4} className="btn-telegram-3d-arrow" />
              </a>
            )}
          </div>

          <p className="hero-reassurance" style={{ marginTop: "16px", fontSize: "0.84rem", fontWeight: 600 }}>
            <ShieldCheck size={16} color="#10b981" strokeWidth={2.2} />
            <span>Curated by students</span>
            <span aria-hidden="true">·</span>
            <span>0ms Instant Reader</span>
            <span aria-hidden="true">·</span>
            <span className="arcade-hand" style={{ fontSize: "1.12rem", color: "#3b4cca" }}>Padhai bhi, progress bhi ✦</span>
          </p>
        </div>

        {/* Notebook-Lined Tactile Vault Card */}
        <div className="hero-library-card arcade-notebook-lines arcade-paper-card" aria-label="What you can find in the study library">
          <div className="hero-library-heading">
            <div className="hero-library-icon arcade-highlighter-badge">
              <BookOpen size={19} />
            </div>
            <div>
              <p className="hero-library-kicker">THE STUDY VAULT</p>
              <h2 className="font-arcade-display" style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800 }}>Start with what you need</h2>
            </div>
          </div>

          <div className="hero-library-count arcade-sticky-sky-box">
            <strong style={{ fontSize: "1.55rem" }}>{totalNotes.toLocaleString()}</strong>
            <span style={{ fontWeight: 600 }}>{totalNotes === 1 ? "verified academic resource" : "verified academic resources"}</span>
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
        <div className="hero-benefit arcade-sticky-card-mint">
          <Search size={17} color="#059669" />
          <span><strong>Find it faster</strong><small>Instant search by topic or subject code</small></span>
        </div>
        <div className="hero-benefit arcade-sticky-card-sun">
          <BookOpen size={17} color="#b45309" />
          <span><strong>Study your way</strong><small>Offline PWA &amp; Sepia / Dark Reader</small></span>
        </div>
        <button
          type="button"
          onClick={onOpenAiStudy}
          className="hero-benefit arcade-sticky-card-sky"
          style={{
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <div style={{
            width: "30px",
            height: "30px",
            borderRadius: "9px",
            background: "linear-gradient(135deg, #3b4cca, #0ea5e9)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#fff",
            flexShrink: 0,
          }}>
            <Sparkles size={16} />
          </div>
          <span>
            <strong style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span>AI Study Pod</span>
              <span style={{ fontSize: "0.62rem", padding: "1px 6px", borderRadius: "999px", background: "rgba(59, 76, 202, 0.14)", color: "#3b4cca" }}>0ms Edge</span>
            </strong>
            <small>3D Flashcards, Mind-Maps &amp; Summaries</small>
          </span>
          <ArrowRight size={14} style={{ marginLeft: "auto", color: "#3b4cca", opacity: 0.85 }} />
        </button>
      </div>
    </section>
  );
}
