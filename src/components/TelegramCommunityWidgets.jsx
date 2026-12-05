import React, { useEffect, useState, useRef, useId } from "react";
import { ArrowUpRight, BellRing, Check, Copy, FileText, Sparkles, Users, X, Zap } from "lucide-react";
import { DEFAULT_TELEGRAM_GROUP_URL, getTelegramHandle, normalizeTelegramUrl } from "../config/clientConfig";
import { useTechFlags } from "../utils/techFlagsStore";
import { playPop, playSuccess } from "../utils/soundEffects";

/**
 * Custom hook returning the live-synced Telegram community URL, clean display handle, and visibility flag.
 */
export function useTelegramCommunity() {
  const { enableTelegramConnect, telegramGroupUrl } = useTechFlags();
  const url = normalizeTelegramUrl(telegramGroupUrl, DEFAULT_TELEGRAM_GROUP_URL);
  const handle = getTelegramHandle(url);
  return {
    enabled: enableTelegramConnect !== false,
    url,
    handle,
  };
}

/**
 * High-craft 3D Glossy Ceramic Paper-Plane Vector Emblem
 * Multi-facet shading gives tactile depth at every size (14px navbar up to 58px showcase).
 */
export function TelegramPaperPlane3D({ size = 18, className = "", style = {} }) {
  const uid = useId().replace(/:/g, "");
  const gradLightId = `tgPlaneLight_${uid}`;
  const gradMidId = `tgPlaneMid_${uid}`;
  const gradDeepId = `tgPlaneDeep_${uid}`;
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`telegram-plane-3d-svg ${className}`}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        display: "block",
        flexShrink: 0,
        filter: "drop-shadow(0 3px 6px rgba(2, 132, 199, 0.38))",
        ...style,
      }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradLightId} x1="10" y1="12" x2="54" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e0f2fe" />
        </linearGradient>
        <linearGradient id={gradMidId} x1="24" y1="36" x2="48" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#bae6fd" />
          <stop offset="100%" stopColor="#7dd3fc" />
        </linearGradient>
        <linearGradient id={gradDeepId} x1="22" y1="38" x2="54" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0284c7" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      {/* Main ceramic outer wing */}
      <path
        d="M55.4 10.6C57.1 9.9 58.8 11.4 58.3 13.2L49.5 50.6C49 52.8 46.4 53.7 44.6 52.4L31.4 42.6L24.5 49.4C23.6 50.3 22 49.9 21.7 48.7L19.4 37.8L6.8 33.4C4.9 32.7 4.9 30.1 6.7 29.3L55.4 10.6Z"
        fill={`url(#${gradLightId})`}
      />
      {/* Sculpted deep inner fold for 3D chisel relief */}
      <path
        d="M19.4 37.8L49.9 17.6C50.6 17.1 51.3 18 50.7 18.6L26.8 40.9L24.2 49.3C23.8 50.2 22.3 50 22 48.9L19.4 37.8Z"
        fill={`url(#${gradDeepId})`}
      />
      {/* Lower beveled wing specular highlight */}
      <path
        d="M26.8 40.9L44.6 52.4C46.4 53.7 49 52.8 49.5 50.6L53.6 33.2L26.8 40.9Z"
        fill={`url(#${gradMidId})`}
        fillOpacity="0.45"
      />
    </svg>
  );
}

/**
 * Placement #4: Pre-Footer 3D Isometric Glassmorphism Bento Card + Scannable QR Code
 */
export function TelegramPreFooterBento({ totalNotes = 0 }) {
  const { enabled, url, handle } = useTelegramCommunity();
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });
  const copyTimerRef = useRef(null);

  useEffect(() => {
    if (!enabled || !url) return;
    let cancelled = false;
    import("qrcode")
      .then((mod) => {
        const QRCode = mod.default || mod;
        return QRCode.toDataURL(url, {
          width: 176,
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#0f172a", light: "#ffffff" },
        });
      })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, url]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (!enabled) return null;

  const handleMouseMove = (e) => {
    if (typeof window === "undefined" || window.innerWidth < 860) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rx = (((y - rect.height / 2) / (rect.height / 2)) * -3.5).toFixed(2);
    const ry = (((x - rect.width / 2) / (rect.width / 2)) * 3.5).toFixed(2);
    setTilt({
      rx: Number(rx),
      ry: Number(ry),
      gx: Math.round((x / rect.width) * 100),
      gy: Math.round((y / rect.height) * 100),
      active: true,
    });
  };

  const handleMouseLeave = () => {
    setTilt((prev) => ({ ...prev, rx: 0, ry: 0, active: false }));
  };

  const handleCopyInvite = async () => {
    playPop();
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2200);
    } catch (_) {}
  };

  return (
    <section className="telegram-bento-section" aria-label="Connect With Us on Telegram">
      <div
        className={`telegram-bento-card ${tilt.active ? "is-tilted" : ""}`}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{
          transform: tilt.active
            ? `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateZ(4px)`
            : undefined,
        }}
      >
        {/* Dynamic specular glare */}
        <div
          className="telegram-bento-glare"
          aria-hidden="true"
          style={{
            opacity: tilt.active ? 0.24 : 0,
            background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(125, 211, 252, 0.35), transparent 58%)`,
          }}
        />

        {/* Ambient aurora depth spheres */}
        <div className="telegram-bento-orb orb-left" aria-hidden="true" />
        <div className="telegram-bento-orb orb-right" aria-hidden="true" />

        <div className="telegram-bento-grid">
          {/* LEFT STAGE: COPY & 3D CTA */}
          <div className="telegram-bento-copy">
            <div className="telegram-bento-kicker">
              <span className="pulse-dot-green" />
              <span>OFFICIAL TELEGRAM STUDY VAULT • LIVE DROPS</span>
            </div>

            <h2 className="telegram-bento-title">
              Connect With Us on{" "}
              <span className="telegram-bento-title-accent">Telegram</span>
            </h2>

            <p className="telegram-bento-desc">
              Instant unit-wise PDF uploads, university exam timetables, solved PYQs &amp; direct missing-note requests — straight to your phone with zero spam.
            </p>

            <div className="telegram-bento-perks">
              <span className="telegram-perk-chip">
                <Zap size={13} color="#38bdf8" />
                <span>Instant PDF Drops</span>
              </span>
              <span className="telegram-perk-chip">
                <BellRing size={13} color="#34d399" />
                <span>Exam &amp; PYQ Alerts</span>
              </span>
              <span className="telegram-perk-chip">
                <Users size={13} color="#a78bfa" />
                <span>Request Any Notes</span>
              </span>
            </div>

            <div className="telegram-bento-actions">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="telegram-bento-cta-3d"
                onClick={() => playSuccess()}
              >
                <span className="telegram-bento-cta-icon">
                  <TelegramPaperPlane3D size={20} />
                </span>
                <span className="telegram-bento-cta-text">
                  <strong>Join {handle}</strong>
                  <small>Open Telegram Group</small>
                </span>
                <ArrowUpRight size={17} strokeWidth={2.4} className="telegram-bento-cta-arrow" />
              </a>

              <button
                type="button"
                className={`telegram-bento-copy-btn ${copied ? "is-copied" : ""}`}
                onClick={handleCopyInvite}
                title={`Copy ${url}`}
              >
                {copied ? <Check size={15} color="#34d399" /> : <Copy size={15} />}
                <span>{copied ? "Link Copied!" : "Copy Invite Link"}</span>
              </button>
            </div>
          </div>

          {/* RIGHT STAGE: 3D ISOMETRIC SHIELD + FLOATING PDF CARDS + SCANNABLE QR */}
          <div className="telegram-bento-stage">
            <div className="telegram-stage-backdrop-ring" aria-hidden="true" />

            {/* Floating isometric mini PDF card 1 */}
            <div className="telegram-iso-card iso-card-top" aria-hidden="true">
              <div className="iso-pdf-badge">PDF</div>
              <div>
                <strong>Unit 1–5 PYQs</strong>
                <small>Solved • Fresh Drop</small>
              </div>
              <span className="iso-live-tag">NEW</span>
            </div>

            {/* Center 3D Glassmorphic Shield + Oversized Glossy Paper Plane */}
            <div className="telegram-3d-shield-wrap">
              <div className="telegram-3d-shield">
                <div className="telegram-3d-shield-inner">
                  <TelegramPaperPlane3D size={52} />
                </div>
              </div>
              <div className="telegram-shield-shadow" aria-hidden="true" />
            </div>

            {/* Floating isometric mini counter card 2 */}
            <div className="telegram-iso-card iso-card-bottom" aria-hidden="true">
              <div className="iso-pdf-badge is-emerald">
                <FileText size={13} />
              </div>
              <div>
                <strong>{totalNotes > 0 ? `${totalNotes.toLocaleString()}+ PDFs` : "100% Free Cloud"}</strong>
                <small>{handle}</small>
              </div>
            </div>

            {/* Scannable Phone QR Mini Card */}
            {qrDataUrl && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="telegram-bento-qr-card"
                title={`Scan QR with phone camera or click to join ${handle}`}
              >
                <img src={qrDataUrl} alt={`QR Code to join ${handle}`} width={74} height={74} />
                <span>
                  <Sparkles size={10} color="#0284c7" />
                  Scan on Phone
                </span>
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Placement #5A: Respectful 7s Smart Post-Download Telegram Toast
 * Triggered cleanly via window CustomEvent("fsm:note-downloaded", { detail: { note } })
 */
export function TelegramPostDownloadToast() {
  const { enabled, url, handle } = useTelegramCommunity();
  const [toastData, setToastData] = useState(null);
  const [isPaused, setIsPaused] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!enabled) {
      setToastData(null);
      return;
    }

    const handleNoteDownloaded = (e) => {
      try {
        const muteUntil = Number(window.sessionStorage.getItem("fsm_tg_toast_mute_until") || 0);
        if (muteUntil && Date.now() < muteUntil) return;
      } catch (_) {}

      const noteTitle = String(e?.detail?.note?.title || "").replace(/\.pdf$/i, "").trim();
      setToastData({
        id: Date.now(),
        noteTitle: noteTitle.length > 36 ? `${noteTitle.slice(0, 34)}…` : noteTitle,
      });
    };

    window.addEventListener("fsm:note-downloaded", handleNoteDownloaded);
    return () => window.removeEventListener("fsm:note-downloaded", handleNoteDownloaded);
  }, [enabled]);

  useEffect(() => {
    if (!toastData || isPaused) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      try {
        window.sessionStorage.setItem("fsm_tg_toast_mute_until", String(Date.now() + 25000));
      } catch (_) {}
      setToastData(null);
    }, 6800);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [toastData, isPaused]);

  const handleDismiss = () => {
    try {
      window.sessionStorage.setItem("fsm_tg_toast_mute_until", String(Date.now() + 10 * 60 * 1000));
    } catch (_) {}
    setToastData(null);
  };

  if (!enabled || !toastData) return null;

  return (
    <div
      className="telegram-download-toast"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div className="telegram-toast-orb">
        <TelegramPaperPlane3D size={18} />
      </div>

      <div className="telegram-toast-body">
        <strong>PDF Ready! Get next Unit notes first on Telegram</strong>
        <small>
          {toastData.noteTitle ? `${toastData.noteTitle} • ` : ""}
          Join {handle} for solved PYQs
        </small>
      </div>

      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="telegram-toast-btn"
        onClick={() => playSuccess()}
      >
        <span>Join Now</span>
        <ArrowUpRight size={13} strokeWidth={2.5} />
      </a>

      <button
        type="button"
        className="telegram-toast-close"
        onClick={handleDismiss}
        aria-label="Dismiss Telegram notification"
        title="Dismiss for 10 minutes"
      >
        <X size={14} />
      </button>

      <div className={`telegram-toast-progress ${isPaused ? "is-paused" : ""}`} key={toastData.id} />
    </div>
  );
}

/**
 * Placement #5B: Crisp 3D Glass Telegram Pill for Footer
 */
export function TelegramFooterCluster() {
  const { enabled, url, handle } = useTelegramCommunity();
  const [copied, setCopied] = useState(false);

  if (!enabled) return null;

  const handleCopy = async () => {
    playPop();
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {}
  };

  return (
    <div className="telegram-footer-cluster">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="telegram-footer-pill-3d"
        onClick={() => playPop()}
        title={`Connect on Telegram (${url})`}
      >
        <span className="telegram-footer-pill-icon">
          <TelegramPaperPlane3D size={14} />
        </span>
        <span>Telegram • {handle}</span>
        <span className="telegram-live-dot" aria-hidden="true" />
      </a>

      <button
        type="button"
        className="telegram-footer-copy-btn"
        onClick={handleCopy}
        title="Copy Telegram invite link"
        aria-label="Copy Telegram invite link"
      >
        {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
      </button>
    </div>
  );
}
