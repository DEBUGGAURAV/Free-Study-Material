import React from "react";

/**
 * Official Multicolor 6-Edge Prism Hexagonal FSM Logo
 * - Outer Hexagon: 6 distinct vibrant prism edge colors
 * - Inner Hexagon: 6 distinct coordinated accent edge colors
 * - Pure white interior + crisp dark navy "FSM" monogram (razor-sharp on both light & dark themes)
 */
export default function FsmHexLogo({ size = 38, style = {}, className = "" }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        display: "block",
        flexShrink: 0,
        filter: "drop-shadow(0 3px 8px rgba(37, 99, 235, 0.22))",
        ...style,
      }}
      aria-label="FSM Logo"
    >
      {/* Crisp white hexagonal base */}
      <polygon points="32,3 57,17.5 57,46.5 32,61 7,46.5 7,17.5" fill="#ffffff" />

      {/* Outer Hexagon — 6 Distinct Vibrant Prism Edges */}
      <line x1="32" y1="3" x2="57" y2="17.5" stroke="#06b6d4" strokeWidth="4.5" strokeLinecap="round" />
      <line x1="57" y1="17.5" x2="57" y2="46.5" stroke="#2563eb" strokeWidth="4.5" strokeLinecap="round" />
      <line x1="57" y1="46.5" x2="32" y2="61" stroke="#7c3aed" strokeWidth="4.5" strokeLinecap="round" />
      <line x1="32" y1="61" x2="7" y2="46.5" stroke="#ec4899" strokeWidth="4.5" strokeLinecap="round" />
      <line x1="7" y1="46.5" x2="7" y2="17.5" stroke="#f59e0b" strokeWidth="4.5" strokeLinecap="round" />
      <line x1="7" y1="17.5" x2="32" y2="3" stroke="#10b981" strokeWidth="4.5" strokeLinecap="round" />

      {/* Inner Hexagon — 6 Distinct Coordinated Accent Edges */}
      <line x1="32" y1="9.5" x2="51.5" y2="20.75" stroke="#6366f1" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="51.5" y1="20.75" x2="51.5" y2="43.25" stroke="#d946ef" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="51.5" y1="43.25" x2="32" y2="54.5" stroke="#f43f5e" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="32" y1="54.5" x2="12.5" y2="43.25" stroke="#fb923c" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="12.5" y1="43.25" x2="12.5" y2="20.75" stroke="#14b8a6" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="12.5" y1="20.75" x2="32" y2="9.5" stroke="#0ea5e9" strokeWidth="1.9" strokeLinecap="round" />

      {/* Center Bold Monogram */}
      <text
        x="32"
        y="38.5"
        textAnchor="middle"
        fill="#0f172a"
        fontFamily="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif"
        fontWeight="800"
        fontSize="18.5"
        letterSpacing="-0.5"
      >
        FSM
      </text>
    </svg>
  );
}
