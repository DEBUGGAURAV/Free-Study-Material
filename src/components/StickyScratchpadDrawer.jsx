import React, { useState, useEffect } from "react";
import { X, StickyNote, Trash2 } from "lucide-react";

const SCRATCHPAD_KEY = "fsm_arcade_scratchpad_v1";

export default function StickyScratchpadDrawer({ isOpen, onClose }) {
  const [text, setText] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return (
        window.localStorage.getItem(SCRATCHPAD_KEY) ||
        "OS Formula: Turnaround = Completion - Arrival\nDBMS: BCNF => LHS of X -> Y is always a Superkey\nDAA: Master Theorem T(n) = aT(n/b) + f(n)"
      );
    } catch {
      return "";
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(SCRATCHPAD_KEY, text);
    } catch (_) {}
  }, [text]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1320 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Exam Cheat Pad"
        className="modal-box scratchpad-modal-card"
        style={{ maxWidth: "480px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header scratchpad-modal-header" style={{ background: "rgba(254, 243, 199, 0.55)", borderBottom: "1px solid rgba(217, 119, 6, 0.25)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: "#fef3c7",
                border: "1px solid #f59e0b",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <StickyNote size={18} color="#b45309" />
            </span>
            <div>
              <h3 className="font-arcade-display" style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800 }}>
                Quick Exam Cheat Pad
              </h3>
              <span className="scratchpad-modal-subtitle" style={{ fontSize: "0.72rem", color: "#92400e", fontWeight: 700 }}>
                Auto-saved locally on this device (0 KB Data)
              </span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <button
              type="button"
              onClick={() => setText("")}
              className="modal-close-btn"
              title="Clear Scratchpad"
              aria-label="Clear Scratchpad"
            >
              <Trash2 size={16} color="#dc2626" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="modal-close-btn"
              aria-label="Close Cheat Pad"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ padding: "16px 20px" }}>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            placeholder="Yahan exam ke important formulas, theorems ya quick revision notes likho..."
            className="form-control arcade-notebook-lines scratchpad-textarea"
            style={{
              width: "100%",
              minHeight: "240px",
              resize: "vertical",
              borderRadius: "14px",
              padding: "12px 14px",
              fontSize: "0.88rem",
            }}
          />
        </div>
      </div>
    </div>
  );
}
