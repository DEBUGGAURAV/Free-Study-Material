import React from "react";
import { Home, Flame, Zap, Sparkles, HardDrive } from "lucide-react";

/**
 * Sticky translucent bottom navigation bar for mobile (< 768px) PWA UX.
 * Provides thumb-friendly access to Home, Swipe Revise, AirDrop, AI Pod, and Offline Vault.
 */
export default function MobileBottomNav({
  onHome,
  onRevise,
  onAirDrop,
  onAiPod,
  onVault,
}) {
  const items = [
    { id: "home", label: "Home", icon: Home, onClick: onHome, color: "#0284c7" },
    { id: "revise", label: "Revise", icon: Flame, onClick: onRevise, color: "#ea580c" },
    { id: "airdrop", label: "AirDrop", icon: Zap, onClick: onAirDrop, color: "#2563eb" },
    { id: "ai", label: "AI Pod", icon: Sparkles, onClick: onAiPod, color: "#7c3aed" },
    { id: "vault", label: "Vault", icon: HardDrive, onClick: onVault, color: "#059669" },
  ];

  return (
    <nav
      aria-label="Mobile Study Navigation"
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 1050,
        display: "grid",
        gridTemplateColumns: "repeat(5, 1fr)",
        padding: "6px 6px calc(6px + env(safe-area-inset-bottom, 0px))",
        background: "rgba(15, 23, 42, 0.92)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
        borderTop: "1px solid rgba(148, 163, 184, 0.22)",
        boxShadow: "0 -8px 28px rgba(2, 6, 23, 0.35)",
      }}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "3px",
              padding: "5px 2px",
              background: "transparent",
              border: "none",
              color: "#e2e8f0",
              fontSize: "0.66rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <Icon size={18} color={item.color} strokeWidth={2.2} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
