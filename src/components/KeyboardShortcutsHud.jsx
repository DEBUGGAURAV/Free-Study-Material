import React from "react";
import { X, Keyboard, Moon, Maximize2, EyeOff, Sun, BookOpen } from "lucide-react";

const SHORTCUTS = [
  { keys: ["Ctrl", "K"], label: "Quick Spotlight Search (Notes, Cards & Actions)" },
  { keys: ["Space"], label: "Flip Active Flashcard (Swipe Revise)" },
  { keys: ["F"], label: "Toggle Fullscreen Mode" },
  { keys: ["D"], label: "Toggle Dark / Light Theme" },
  { keys: ["E"], label: "Toggle Global Eye-Comfort Blue-Light Filter" },
  { keys: ["Z"], label: "Toggle Zen Focus Mode (Hide Navbar & Widgets)" },
  { keys: ["G"], label: "Open Complete Student Guide (About App)" },
  { keys: ["?"], label: "Show / Hide Keyboard Shortcuts HUD" },
  { keys: ["Esc"], label: "Close Overlay or Exit Zen Mode" },
];

/**
 * Sleek translucent Keyboard Shortcuts HUD (`?` key) with quick-action toggles
 * for Zen Focus Mode, Eye Comfort, Dark Mode, Student Guide, and Fullscreen.
 */
export default function KeyboardShortcutsHud({
  isOpen,
  onClose,
  zenMode = false,
  eyeComfort = false,
  onToggleZen,
  onToggleEyeComfort,
  onToggleTheme,
  onToggleFullscreen,
  onOpenGuide,
}) {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts HUD"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2500,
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
          maxWidth: "480px",
          borderRadius: "20px",
          background: "linear-gradient(145deg, rgba(15, 23, 42, 0.96), rgba(30, 41, 59, 0.96))",
          border: "1px solid rgba(56, 189, 248, 0.35)",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.55)",
          color: "#f8fafc",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 18px",
            borderBottom: "1px solid rgba(148, 163, 184, 0.18)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 800, fontSize: "0.95rem" }}>
            <Keyboard size={18} color="#38bdf8" />
            <span>Keyboard Shortcuts &amp; Zen Controls</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Shortcuts HUD"
            style={{
              width: "30px",
              height: "30px",
              borderRadius: "8px",
              border: "1px solid rgba(148, 163, 184, 0.25)",
              background: "rgba(255, 255, 255, 0.06)",
              color: "#cbd5e1",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: "8px" }}>
          {SHORTCUTS.map((item) => (
            <div
              key={item.label}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                padding: "7px 10px",
                borderRadius: "10px",
                background: "rgba(255, 255, 255, 0.04)",
                border: "1px solid rgba(148, 163, 184, 0.12)",
              }}
            >
              <span style={{ fontSize: "0.78rem", color: "#e2e8f0", fontWeight: 600 }}>{item.label}</span>
              <div style={{ display: "inline-flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    style={{
                      padding: "2px 7px",
                      borderRadius: "6px",
                      background: "#0f172a",
                      border: "1px solid rgba(56, 189, 248, 0.45)",
                      color: "#38bdf8",
                      fontSize: "0.72rem",
                      fontWeight: 800,
                      fontFamily: "var(--font-mono, monospace)",
                    }}
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            padding: "12px 18px",
            borderTop: "1px solid rgba(148, 163, 184, 0.18)",
            display: "flex",
            gap: "8px",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            background: "rgba(2, 6, 23, 0.45)",
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (onToggleEyeComfort) onToggleEyeComfort();
            }}
            style={{
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid rgba(251, 191, 36, 0.45)",
              background: eyeComfort ? "#d97706" : "rgba(251, 191, 36, 0.16)",
              color: "#fef3c7",
              fontSize: "0.74rem",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <Sun size={13} />
            <span>{eyeComfort ? "Eye Comfort ON" : "Eye Comfort"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onOpenGuide) onOpenGuide();
              onClose();
            }}
            style={{
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              background: "rgba(56, 189, 248, 0.16)",
              color: "#bae6fd",
              fontSize: "0.74rem",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <BookOpen size={13} />
            <span>About Guide</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onToggleZen) onToggleZen();
              onClose();
            }}
            style={{
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid rgba(16, 185, 129, 0.45)",
              background: zenMode ? "#059669" : "rgba(16, 185, 129, 0.16)",
              color: "#ffffff",
              fontSize: "0.74rem",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <EyeOff size={13} />
            <span>{zenMode ? "Exit Zen Mode" : "Enter Zen Mode"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onToggleTheme) onToggleTheme();
            }}
            style={{
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid rgba(168, 85, 247, 0.45)",
              background: "rgba(168, 85, 247, 0.16)",
              color: "#e9d5ff",
              fontSize: "0.74rem",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <Moon size={13} />
            <span>Toggle Theme</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onToggleFullscreen) onToggleFullscreen();
              onClose();
            }}
            style={{
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              background: "rgba(56, 189, 248, 0.16)",
              color: "#bae6fd",
              fontSize: "0.74rem",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <Maximize2 size={13} />
            <span>Fullscreen</span>
          </button>
        </div>
      </div>
    </div>
  );
}
