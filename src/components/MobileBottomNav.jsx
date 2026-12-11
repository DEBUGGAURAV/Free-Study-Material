import React from "react";
import { Home, Flame, Zap, Sparkles, HardDrive, MessageSquare, PlusCircle } from "lucide-react";

/**
 * Sticky translucent bottom navigation bar for mobile (< 768px) PWA UX.
 * Compact centered width with all essential quick actions:
 * Home, AI Pod, Chat, Upload, Revise, AirDrop, and Vault.
 */
export default function MobileBottomNav({
  onHome,
  onRevise,
  onAirDrop,
  onChat,
  onUpload,
  onAiPod,
  onVault,
}) {
  const items = [
    { id: "home", label: "Home", icon: Home, onClick: onHome, color: "#38bdf8" },
    { id: "ai", label: "AI Pod", icon: Sparkles, onClick: onAiPod, color: "#a855f7" },
    { id: "chat", label: "Chat", icon: MessageSquare, onClick: onChat, color: "#60a5fa" },
    { id: "upload", label: "Upload", icon: PlusCircle, onClick: onUpload, color: "#fbbf24" },
    { id: "revise", label: "Revise", icon: Flame, onClick: onRevise, color: "#fb923c" },
    { id: "airdrop", label: "AirDrop", icon: Zap, onClick: onAirDrop, color: "#22d3ee" },
    { id: "vault", label: "Vault", icon: HardDrive, onClick: onVault, color: "#34d399" },
  ];

  return (
    <nav
      aria-label="Mobile Study Navigation"
      style={{
        position: "fixed",
        left: "8px",
        right: "8px",
        bottom: "6px",
        maxWidth: "460px",
        margin: "0 auto",
        zIndex: 1050,
        display: "grid",
        gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
        padding: "5px 4px calc(5px + env(safe-area-inset-bottom, 0px))",
        borderRadius: "16px",
        background: "rgba(15, 23, 42, 0.92)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
        border: "1px solid rgba(148, 163, 184, 0.25)",
        boxShadow: "0 8px 28px rgba(2, 6, 23, 0.38)",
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
              gap: "2px",
              padding: "4px 1px",
              minWidth: 0,
              background: "transparent",
              border: "none",
              color: "#e2e8f0",
              fontSize: "0.58rem",
              fontWeight: 700,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            <Icon size={16} color={item.color} strokeWidth={2.2} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
