import { useState } from "react";
import { X, Trash2, Search, Clock, Save, RefreshCw, Database, Cpu, HardDrive, Globe, Zap, ShieldCheck, Flame, Check, Share2, Wifi, Sparkles, FileText, Sliders, Layers, Scissors, RotateCcw, QrCode, Camera, BellRing, Send, Brain } from "lucide-react";
import { api } from "../../../api";
import { detectClientHardwareProfile, DEFAULT_TECH_SETTINGS } from "../../../utils/hardwareAdaptiveEngine";
import { broadcastTechFlagsUpdate, normalizePdfCornerStyle, normalizePdfCornerDestination } from "../../../utils/techFlagsStore";
import { DEFAULT_TELEGRAM_GROUP_URL, normalizeTelegramUrl, getTelegramHandle } from "../../../config/clientConfig";

export default function TabTechNexus(props) {
  const {
    handlePrewarmPopular,
    handlePurgeMemoryCache,
    handleToggleTechSetting,
    handleUpdateTechValue,
    loadTechNexus,
    maintenanceMode,
    renderMaintenanceControlCard,
    saveTechSettings,
    setTechActionMsg,
    setTechSettings,
    techActionMsg,
    techLoading,
    techSaving,
    techSettings,
    techTelemetry,
  } = props;

  const [sweepLoading, setSweepLoading] = useState(false);
  const [pushTitle, setPushTitle] = useState("🔥 New Study Material Alert");
  const [pushBody, setPushBody] = useState("Fresh PYQs & Exam Cheat-Sheets are live now. Tap to open!");
  const [pushUrl, setPushUrl] = useState("/");
  const [pushSending, setPushSending] = useState(false);

  const handleSendPushBroadcast = async () => {
    if (!pushTitle.trim() || !pushBody.trim()) {
      setTechActionMsg("❌ Enter both Notification Title and Message before sending.");
      return;
    }
    setPushSending(true);
    try {
      const res = await api.sendPushBroadcast({
        title: pushTitle.trim(),
        body: pushBody.trim(),
        url: pushUrl.trim() || "/",
        tag: "fsm-admin-manual",
      });
      setTechActionMsg(`🔔 ${res?.message || "Web Push broadcast dispatched!"}`);
      if (typeof loadTechNexus === "function") loadTechNexus();
    } catch (err) {
      setTechActionMsg(`❌ Web Push broadcast failed: ${err?.message || "Server error"}`);
    } finally {
      setPushSending(false);
      setTimeout(() => setTechActionMsg(""), 7000);
    }
  };

  const handleCommitTechSettings = async (overrideObj) => {
    const merged = overrideObj ? { ...techSettings, ...overrideObj } : techSettings;
    const cleanPdfSite = String(merged.pdfBrandingSiteUrl ?? "")
      .replace(/[\r\n\t<>'"`\\]/g, "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "");
    const cleanTelegramUrl = normalizeTelegramUrl(merged.telegramGroupUrl, DEFAULT_TELEGRAM_GROUP_URL);
    const cleanCornerStyle = normalizePdfCornerStyle(merged.pdfCornerStyle);
    const cleanCornerDestination = normalizePdfCornerDestination(merged.pdfCornerDestination);
    broadcastTechFlagsUpdate({
      enableAiMermaid: merged.enableAiMermaid !== false,
      enableWebPush: merged.enableWebPush !== false,
      enableShareRevisionCard: merged.enableShareRevisionCard !== false,
      enablePdfBranding: merged.enablePdfBranding !== false,
      pdfBrandingSiteUrl: cleanPdfSite,
      pdfCornerStyle: cleanCornerStyle,
      pdfCornerDestination: cleanCornerDestination,
      enableTelegramConnect: merged.enableTelegramConnect !== false,
      telegramGroupUrl: cleanTelegramUrl,
    });
    return saveTechSettings(overrideObj);
  };

  const handleVarianceMbChange = (val) => {
    const num = parseFloat(val);
    if (!isNaN(num) && num >= 0) {
      const bytes = Math.round(num * 1024 * 1024);
      setTechSettings((prev) => ({
        ...prev,
        dedupMaxVarianceMB: num,
        dedupMaxVarianceBytes: bytes,
      }));
    } else {
      setTechSettings((prev) => ({
        ...prev,
        dedupMaxVarianceMB: val,
      }));
    }
  };

  const handleVarianceBytesChange = (val) => {
    const bytes = parseInt(val, 10);
    if (!isNaN(bytes) && bytes >= 0) {
      const mb = parseFloat((bytes / (1024 * 1024)).toFixed(2));
      setTechSettings((prev) => ({
        ...prev,
        dedupMaxVarianceMB: mb,
        dedupMaxVarianceBytes: bytes,
      }));
    } else {
      setTechSettings((prev) => ({
        ...prev,
        dedupMaxVarianceBytes: val,
      }));
    }
  };

  const handleRunDedupSweep = async () => {
    if (
      !window.confirm(
        "Run Automated Database Deduplication Sweep?\n\nThis will scan all study materials in Firestore and archive redundant duplicate copies based on your configured size variance tolerance limit."
      )
    )
      return;
    setSweepLoading(true);
    try {
      const res = await api.runDeduplicationSweep();
      if (res && res.success) {
        setTechActionMsg(
          `✅ Deduplication sweep complete! ${res.cleanedCount || 0} duplicate files consolidated & storage reclaimed.`
        );
        if (typeof loadTechNexus === "function") loadTechNexus();
      } else {
        setTechActionMsg("Sweep notice: " + (res?.message || "Finished"));
      }
    } catch (err) {
      setTechActionMsg("❌ Deduplication sweep error: " + err.message);
    } finally {
      setSweepLoading(false);
      setTimeout(() => setTechActionMsg(""), 6000);
    }
  };

  const currentDedupMB = Number(techSettings.dedupMaxVarianceMB ?? 3);
  const currentDedupBytes = Number(techSettings.dedupMaxVarianceBytes ?? (currentDedupMB * 1024 * 1024));

  const isAirDropOn = techSettings.enableP2pAirDrop !== false;
  const isQrMeshOn = techSettings.enableQrMeshConnect !== false;

  return (
            <div>
              {/* Header Bar */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "18px",
                  flexWrap: "wrap",
                  gap: "12px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#fff", margin: 0, display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ color: "var(--accent-cyan)" }}>🧬</span> Next-Gen Technology Nexus (Mission Control)
                    </h3>
                    <span
                      style={{
                        background: "rgba(16, 185, 129, 0.15)",
                        border: "1px solid rgba(16, 185, 129, 0.4)",
                        color: "#10b981",
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        padding: "2px 8px",
                        borderRadius: "999px",
                      }}
                    >
                      ⚡ 15 Technologies Integrated
                    </span>
                    <span
                      style={{
                        background: "rgba(6, 182, 212, 0.15)",
                        border: "1px solid rgba(6, 182, 212, 0.4)",
                        color: "var(--accent-cyan)",
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        padding: "2px 8px",
                        borderRadius: "999px",
                      }}
                    >
                      🚀 Edge CDN 1ms Ready
                    </span>
                    {maintenanceMode && (
                      <span
                        style={{
                          background: "rgba(239, 68, 68, 0.2)",
                          border: "1px solid rgba(239, 68, 68, 0.5)",
                          color: "#f87171",
                          fontSize: "0.72rem",
                          fontWeight: 800,
                          padding: "2px 8px",
                          borderRadius: "999px",
                        }}
                      >
                        🛑 MAINTENANCE ENGAGED
                      </span>
                    )}
                  </div>
                  <p style={{ fontSize: "0.78rem", color: "var(--text-dim)", margin: "4px 0 0" }}>
                    Real-time operational cockpit for Edge CDN caching, P2P AirDrop mesh, In-Browser Neural AI, Client WASM OCR, and Database Quota Shields.
                  </p>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    onClick={() => {
                      const hw = detectClientHardwareProfile();
                      const autoProfile = { ...DEFAULT_TECH_SETTINGS };

                      setTechSettings((prev) => ({
                        ...prev,
                        ...autoProfile,
                      }));

                      handleCommitTechSettings(autoProfile);
                      setTechActionMsg(`🤖 100% Automatic Adaptive Mode Enabled! All technologies will dynamically scale down on old/budget phones and scale up on fast PCs.`);
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      fontSize: "0.82rem",
                      fontWeight: 800,
                      padding: "8px 16px",
                      borderRadius: "8px",
                      background: "linear-gradient(135deg, #06b6d4, #8b5cf6)",
                      border: "none",
                      color: "#fff",
                      cursor: "pointer",
                      boxShadow: "0 2px 10px rgba(139, 92, 246, 0.3)",
                    }}
                    title="Set all settings to 100% Automatic so they dynamically adapt to each student's phone/PC specs"
                  >
                    <Cpu size={15} />
                    <span>⚡ Set 100% Automatic (Device Adaptive)</span>
                  </button>

                  <button
                    onClick={loadTechNexus}
                    disabled={techLoading}
                    className="btn-secondary"
                    style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.82rem", padding: "8px 14px" }}
                  >
                    <RefreshCw size={14} className={techLoading ? "spin" : ""} />
                    <span>Refresh Telemetry</span>
                  </button>

                  <button
                    onClick={() => handleCommitTechSettings()}
                    disabled={techSaving}
                    className="btn-primary"
                    style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.82rem", padding: "8px 16px" }}
                  >
                    <Save size={14} />
                    <span>{techSaving ? "Saving..." : "Save Settings"}</span>
                  </button>
                </div>
              </div>

              {/* Status Alert Banner */}
              {techActionMsg && (
                <div
                  style={{
                    padding: "10px 16px",
                    borderRadius: "8px",
                    marginBottom: "16px",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    background: techActionMsg.includes("❌") ? "rgba(239, 68, 68, 0.15)" : "rgba(16, 185, 129, 0.15)",
                    border: techActionMsg.includes("❌") ? "1px solid rgba(239, 68, 68, 0.3)" : "1px solid rgba(16, 185, 129, 0.3)",
                    color: techActionMsg.includes("❌") ? "#fca5a5" : "#6ee7b7",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span>{techActionMsg}</span>
                  <button onClick={() => setTechActionMsg("")} style={{ background: "none", border: "none", color: "inherit", cursor: "pointer" }}>
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Hardware Anti-Crash & Auto-Adaptation Banner */}
              {(() => {
                const hw = detectClientHardwareProfile();
                return (
                  <div
                    style={{
                      background: "linear-gradient(135deg, rgba(6, 182, 212, 0.12), rgba(139, 92, 246, 0.12))",
                      border: "1px solid rgba(6, 182, 212, 0.35)",
                      borderRadius: "12px",
                      padding: "14px 18px",
                      marginBottom: "18px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "12px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                      <div
                        style={{
                          width: "38px",
                          height: "38px",
                          borderRadius: "10px",
                          background: "rgba(6, 182, 212, 0.2)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: "var(--accent-cyan)",
                        }}
                      >
                        <ShieldCheck size={22} />
                      </div>
                      <div>
                        <div style={{ fontSize: "0.88rem", fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: "8px" }}>
                          <span>🛡️ Client Device Auto-Protection Engine (Anti-Crash Hardware Guard)</span>
                          <span style={{ fontSize: "0.68rem", background: "#ecfdf5", color: "#047857", padding: "2px 8px", borderRadius: "4px", border: "1px solid #a7f3d0", fontWeight: 800 }}>ACTIVE</span>
                        </div>
                        <div style={{ fontSize: "0.76rem", color: "#334155", fontWeight: 500, marginTop: "3px" }}>
                          Prevents old/budget phones from freezing or running out of memory. If you set High parameters, client devices automatically clamp workloads to safe thresholds.
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "8px", background: "#f8fafc", padding: "8px 14px", borderRadius: "8px", border: "1.5px solid #cbd5e1", fontSize: "0.76rem" }}>
                      <span style={{ color: "#334155", fontWeight: 700 }}>This Device:</span>
                      <span style={{ color: "#0284c7", fontWeight: 800 }}>{hw.label}</span>
                      <span style={{ color: "#94a3b8" }}>•</span>
                      <span style={{ color: "#6d28d9", fontWeight: 700 }}>{hw.cores} Cores</span>
                      <span style={{ color: "#94a3b8" }}>•</span>
                      <span style={{ color: "#047857", fontWeight: 700 }}>{hw.memoryGB ? `${hw.memoryGB} GB RAM` : "Standard RAM"}</span>
                      <span style={{ color: "#94a3b8" }}>•</span>
                      <span style={{ color: "#b45309", fontWeight: 800, textTransform: "uppercase" }}>{hw.effectiveType}</span>
                    </div>
                  </div>
                );
              })()}

              {/* 🛠️ SERVER MAINTENANCE MODE EMERGENCY CONTROL CARD (PURE ENGLISH - MIRRORED FROM TAB 4) */}
              {renderMaintenanceControlCard("Tab 10")}

              {/* Top 4 Live Telemetry HUD Cards */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: "12px",
                  marginBottom: "20px",
                }}
              >
                {/* HUD 1: Edge CDN RAM Cache */}
                <div
                  style={{
                    background: "#ffffff",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "12px",
                    padding: "14px",
                    position: "relative",
                    overflow: "hidden",
                    boxShadow: "0 2px 8px rgba(15, 23, 42, 0.04)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <span style={{ fontSize: "0.74rem", color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 800 }}>
                      Edge CDN In-Memory
                    </span>
                    <Globe size={16} color="#0284c7" />
                  </div>
                  <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#0f172a", lineHeight: 1.1 }}>
                    {techTelemetry?.memoryCache?.itemCount ?? 0} <span style={{ fontSize: "0.85rem", color: "#0284c7", fontWeight: 700 }}>Notes ({techTelemetry?.memoryCache?.totalMB ?? "0.00"} MB)</span>
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#334155", fontWeight: 500, marginTop: "4px" }}>
                    1ms instant stream • Max limit: {techSettings.cdnMaxRamItems === "auto" ? "🤖 Auto (Device Adaptive)" : `${techSettings.cdnMaxRamItems || 50} Notes`}
                  </div>
                  <div style={{ display: "flex", gap: "6px", marginTop: "10px" }}>
                    <button
                      onClick={handlePurgeMemoryCache}
                      disabled={techLoading}
                      className="btn-secondary"
                      style={{ fontSize: "0.72rem", padding: "5px 10px", borderColor: "#fca5a5", color: "#dc2626", background: "#fef2f2", fontWeight: 700 }}
                      title="Purge all items from server memory"
                    >
                      <Trash2 size={12} style={{ marginRight: "3px" }} /> Purge RAM
                    </button>
                    <button
                      onClick={handlePrewarmPopular}
                      disabled={techLoading}
                      className="btn-secondary"
                      style={{ fontSize: "0.72rem", padding: "5px 10px", borderColor: "#bfdbfe", color: "#0284c7", background: "#eff6ff", fontWeight: 700 }}
                      title="Pre-warm Top 10 most viewed notes into memory"
                    >
                      <Flame size={12} style={{ marginRight: "3px" }} /> Prewarm Top 10
                    </button>
                  </div>
                </div>

                {/* HUD 2: Database Writes Saved */}
                <div
                  style={{
                    background: "#ffffff",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "12px",
                    padding: "14px",
                    boxShadow: "0 2px 8px rgba(15, 23, 42, 0.04)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <span style={{ fontSize: "0.74rem", color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 800 }}>
                      DB Writes Prevented
                    </span>
                    <ShieldCheck size={16} color="#059669" />
                  </div>
                  <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#047857", lineHeight: 1.1 }}>
                    {techTelemetry?.dbWritesSaved ?? 0} <span style={{ fontSize: "0.85rem", color: "#059669", fontWeight: 700 }}>Writes</span>
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#334155", fontWeight: 500, marginTop: "4px" }}>
                    Range stream storm blocked • 95%+ Firestore quota saved
                  </div>
                  <div style={{ marginTop: "10px", display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "0.72rem", color: "#065f46", background: "#ecfdf5", border: "1px solid #a7f3d0", padding: "3px 8px", borderRadius: "6px", fontWeight: 700 }}>
                    <Check size={13} /> Strict Download Gating Active
                  </div>
                </div>

                {/* HUD 3: P2P Campus Mesh */}
                <div
                  style={{
                    background: "#ffffff",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "12px",
                    padding: "14px",
                    boxShadow: "0 2px 8px rgba(15, 23, 42, 0.04)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <span style={{ fontSize: "0.74rem", color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 800 }}>
                      P2P Campus AirDrop
                    </span>
                    <Share2 size={16} color="#7c3aed" />
                  </div>
                  <div style={{ fontSize: "1.45rem", fontWeight: 800, color: techSettings.enableP2pAirDrop ? "#6d28d9" : "#64748b", lineHeight: 1.1 }}>
                    {techSettings.enableP2pAirDrop ? "Mesh Ready" : "Disabled"}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#334155", fontWeight: 500, marginTop: "4px" }}>
                    WebRTC Local Swarm • Max {techSettings.p2pMaxPeers === "auto" ? "🤖 Auto (Adaptive)" : `${techSettings.p2pMaxPeers || 10} peers`}
                  </div>
                  <div style={{ marginTop: "10px", display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "0.72rem", color: "#6d28d9", background: "#f5f3ff", border: "1px solid #ddd6fe", padding: "3px 8px", borderRadius: "6px", fontWeight: 700 }}>
                    <Wifi size={13} /> College WiFi 0ms Sharing
                  </div>
                </div>

                {/* HUD 4: Client Neural AI */}
                <div
                  style={{
                    background: "#ffffff",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "12px",
                    padding: "14px",
                    boxShadow: "0 2px 8px rgba(15, 23, 42, 0.04)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <span style={{ fontSize: "0.74rem", color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 800 }}>
                      Client Neural AI &amp; WASM
                    </span>
                    <Sparkles size={16} color="#d97706" />
                  </div>
                  <div style={{ fontSize: "1.45rem", fontWeight: 800, color: techSettings.enableClientAi ? "#b45309" : "#64748b", lineHeight: 1.1 }}>
                    {techSettings.enableClientAi ? "Neural RAG Active" : "Disabled"}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#334155", fontWeight: 500, marginTop: "4px" }}>
                    In-Browser Vector Search • Tesseract OCR
                  </div>
                  <div style={{ marginTop: "10px", display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "0.72rem", color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", padding: "3px 8px", borderRadius: "6px", fontWeight: 700 }}>
                    <Zap size={13} /> ₹0 Server AI / GPU Cost
                  </div>
                </div>
              </div>

              {/* Main 2-Column Controls Grid */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))",
                  gap: "16px",
                  marginBottom: "24px",
                }}
              >
                {/* CARD 1: Edge CDN & RAM Cache Settings */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Globe size={18} color="var(--accent-cyan)" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        1. Edge CDN In-Memory Buffer Cache
                      </h4>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.8rem", color: techSettings.enableCdnAutoPrewarm ? "#10b981" : "var(--text-dim)", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableCdnAutoPrewarm)}
                        onChange={() => handleToggleTechSetting("enableCdnAutoPrewarm")}
                        style={{ accentColor: "var(--accent-cyan)", width: "16px", height: "16px" }}
                      />
                      Auto Pre-warm
                    </label>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Automatically warms and caches document buffers into Edge CDN memory on the first preview or download, serving subsequent requests at 1ms.
                  </p>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", fontSize: "0.8rem", padding: "10px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                    <span style={{ color: "var(--text-muted)" }}>Max Notes in RAM Buffer:</span>
                    <select
                      value={techSettings.cdnMaxRamItems ?? "auto"}
                      onChange={(e) => handleUpdateTechValue("cdnMaxRamItems", e.target.value)}
                      style={{ background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.8rem" }}
                    >
                      <option value="auto">🤖 Automatic (Adaptive to Available RAM)</option>
                      <option value="20">20 Notes (~150 MB RAM)</option>
                      <option value="30">30 Notes (~220 MB RAM)</option>
                      <option value="50">50 Notes (~380 MB RAM - Recommended)</option>
                      <option value="100">100 Notes (~750 MB RAM)</option>
                    </select>
                  </div>

                  {/* Resident Items List Preview */}
                  {techTelemetry?.memoryCache?.items && techTelemetry.memoryCache.items.length > 0 && (
                    <div style={{ marginTop: "12px" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-dim)", marginBottom: "6px", fontWeight: 700, textTransform: "uppercase" }}>
                        Currently Resident Notes ({techTelemetry.memoryCache.items.length}):
                      </div>
                      <div style={{ maxHeight: "110px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "4px" }}>
                        {techTelemetry.memoryCache.items.slice(0, 5).map((item, idx) => (
                          <div key={idx} style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", padding: "4px 8px", background: "rgba(0,0,0,0.3)", borderRadius: "4px", color: "#cbd5e1" }}>
                            <span style={{ fontFamily: "monospace", color: "var(--accent-cyan)" }}>ID: {item.id.slice(0, 14)}...</span>
                            <span>{item.sizeMB} MB • {item.ageSeconds}s ago</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* CARD 2: Air-Drop Campus Swarm (Zero-Internet BitTorrent Mesh) */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Share2 size={18} color="#c084fc" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        2. ⚡ Air-Drop Campus Swarm (BitTorrent Mesh)
                      </h4>
                    </div>
                    {/* Dedicated ON/OFF Button Switch */}
                    <button
                      type="button"
                      onClick={() => handleToggleTechSetting("enableP2pAirDrop")}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        padding: "5px 12px",
                        borderRadius: "20px",
                        border: isAirDropOn ? "1px solid #10b981" : "1px solid rgba(239, 68, 68, 0.4)",
                        background: isAirDropOn ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.12)",
                        color: isAirDropOn ? "#34d399" : "#f87171",
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        transition: "all 0.2s ease",
                      }}
                      title={isAirDropOn ? "Click to Turn OFF Air-Drop Swarm" : "Click to Turn ON Air-Drop Swarm"}
                    >
                      <span
                        style={{
                          width: "8px",
                          height: "8px",
                          borderRadius: "50%",
                          background: isAirDropOn ? "#10b981" : "#ef4444",
                          boxShadow: isAirDropOn ? "0 0 8px #10b981" : "none",
                        }}
                      />
                      <span>{isAirDropOn ? "ON (ACTIVE)" : "OFF (DISABLED)"}</span>
                    </button>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Enables BitTorrent-like direct browser-to-browser P2P chunk transfer between students on the same campus WiFi network or Mobile Hotspot at 0ms latency with zero internet consumption.
                  </p>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", fontSize: "0.8rem", padding: "10px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                    <span style={{ color: "var(--text-muted)" }}>Max Peer Swarm Connections:</span>
                    <select
                      value={techSettings.p2pMaxPeers ?? "auto"}
                      onChange={(e) => handleUpdateTechValue("p2pMaxPeers", e.target.value)}
                      style={{ background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.8rem" }}
                    >
                      <option value="auto">🤖 Automatic (Adaptive to Cores & Battery)</option>
                      <option value="3">3 Peers (Conservative - Budget Device Safe)</option>
                      <option value="5">5 Peers (Standard)</option>
                      <option value="10">10 Peers (High Speed Mesh)</option>
                      <option value="20">20 Peers (Campus Swarm Max)</option>
                    </select>
                  </div>

                  <div style={{ marginTop: "10px", padding: "8px 10px", background: "rgba(168, 85, 247, 0.06)", borderRadius: "8px", border: "1px solid rgba(168, 85, 247, 0.15)" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.76rem", color: "#0f172a" }}>
                      <input
                        type="checkbox"
                        checked={techSettings.autoP2pHardwareGuard !== false}
                        onChange={() => handleToggleTechSetting("autoP2pHardwareGuard")}
                        style={{ accentColor: "#c084fc", width: "15px", height: "15px" }}
                      />
                      <span>🛡️ <strong>Hardware Anti-Crash Guard</strong> (Clamp to 3 peers on budget devices even if high is chosen)</span>
                    </label>
                  </div>

                  <div style={{ marginTop: "10px", display: "flex", alignItems: "center", gap: "8px", fontSize: "0.74rem", color: "#94a3b8" }}>
                    <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: isAirDropOn ? "#10b981" : "#64748b" }}></span>
                    Status: {isAirDropOn ? "BitTorrent Swarm Active (₹0 Server Cost)" : "AirDrop Swarm Paused"}
                  </div>
                </div>

                {/* CARD 2B: 1-Tap QR Mesh Connect (Camera/QR Zero-Server Handshake) */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <QrCode size={18} color="#38bdf8" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        2B. 📱 1-Tap QR Mesh Connect
                      </h4>
                    </div>
                    {/* Dedicated ON/OFF Button Switch */}
                    <button
                      type="button"
                      onClick={() => handleToggleTechSetting("enableQrMeshConnect")}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        padding: "5px 12px",
                        borderRadius: "20px",
                        border: isQrMeshOn ? "1px solid #38bdf8" : "1px solid rgba(239, 68, 68, 0.4)",
                        background: isQrMeshOn ? "rgba(56, 189, 248, 0.15)" : "rgba(239, 68, 68, 0.12)",
                        color: isQrMeshOn ? "#38bdf8" : "#f87171",
                        fontSize: "0.78rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        transition: "all 0.2s ease",
                      }}
                      title={isQrMeshOn ? "Click to Turn OFF QR Mesh Connect" : "Click to Turn ON QR Mesh Connect"}
                    >
                      <span
                        style={{
                          width: "8px",
                          height: "8px",
                          borderRadius: "50%",
                          background: isQrMeshOn ? "#38bdf8" : "#ef4444",
                          boxShadow: isQrMeshOn ? "0 0 8px #38bdf8" : "none",
                        }}
                      />
                      <span>{isQrMeshOn ? "ON (ACTIVE)" : "OFF (DISABLED)"}</span>
                    </button>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Replaces central server signaling with 1-Tap Camera &amp; Animated QR handshake. Allows students to establish peer connections even in dead-zones (0% mobile network/jammers).
                  </p>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", fontSize: "0.8rem", padding: "10px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                    <span style={{ color: "var(--text-muted)" }}>Signaling Channel:</span>
                    <span style={{ color: "#38bdf8", fontWeight: 700, fontSize: "0.78rem" }}>
                      📷 Optical Camera &amp; Screen Barcode
                    </span>
                  </div>

                  <div style={{ marginTop: "10px", padding: "8px 10px", background: "rgba(56, 189, 248, 0.06)", borderRadius: "8px", border: "1px solid rgba(56, 189, 248, 0.15)" }}>
                    <div style={{ fontSize: "0.76rem", color: "#bae6fd", display: "flex", alignItems: "center", gap: "6px" }}>
                      <Camera size={14} />
                      <span><strong>Native BarcodeDetector:</strong> Instant 0.1s scanning without uploading frames to cloud.</span>
                    </div>
                  </div>

                  <div style={{ marginTop: "10px", display: "flex", alignItems: "center", gap: "8px", fontSize: "0.74rem", color: "#94a3b8" }}>
                    <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: isQrMeshOn ? "#38bdf8" : "#64748b" }}></span>
                    Status: {isQrMeshOn ? "1-Tap QR Mesh Ready (Zero-Server Handshake)" : "QR Handshake Disabled"}
                  </div>
                </div>

                {/* CARD 3: Client-Side Neural AI & PDF RAG */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Sparkles size={18} color="#f59e0b" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        3. In-Browser Neural AI &amp; Vector RAG
                      </h4>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.8rem", color: techSettings.enableClientAi ? "#10b981" : "var(--text-dim)", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableClientAi)}
                        onChange={() => handleToggleTechSetting("enableClientAi")}
                        style={{ accentColor: "#f59e0b", width: "16px", height: "16px" }}
                      />
                      Neural AI Active
                    </label>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Executes lightweight semantic embeddings and question-answering directly in the student's browser. Eliminates API costs while maintaining 100% data privacy.
                  </p>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "4px" }}>Quantization Mode:</div>
                      <select
                        value={techSettings.aiQuantization || "auto"}
                        onChange={(e) => handleUpdateTechValue("aiQuantization", e.target.value)}
                        style={{ width: "100%", background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.78rem" }}
                      >
                        <option value="auto">🤖 Automatic (int4 on Mobile / int8 on PC)</option>
                        <option value="int4">Int4 (Fastest, Ultra-Low RAM ~150MB)</option>
                        <option value="int8">Int8 (Standard, Balanced ~350MB)</option>
                        <option value="float32">Float32 (High Accuracy ~800MB)</option>
                      </select>
                    </div>

                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "4px" }}>Max RAG Context Chunks:</div>
                      <select
                        value={techSettings.aiMaxContextChunks ?? "auto"}
                        onChange={(e) => handleUpdateTechValue("aiMaxContextChunks", e.target.value)}
                        style={{ width: "100%", background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.78rem" }}
                      >
                        <option value="auto">🤖 Automatic (3 on Mobile / 10 on PC)</option>
                        <option value="3">3 Chunks (Ultra-fast, Budget Phones)</option>
                        <option value="5">5 Chunks (Fast)</option>
                        <option value="10">10 Chunks (Balanced)</option>
                        <option value="20">20 Chunks (Deep Survey)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* CARD 4: Client-Side WASM OCR Engine */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <FileText size={18} color="#38bdf8" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        4. Client-Side WASM OCR Engine
                      </h4>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.8rem", color: techSettings.enableClientOcr ? "#10b981" : "var(--text-dim)", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableClientOcr)}
                        onChange={() => handleToggleTechSetting("enableClientOcr")}
                        style={{ accentColor: "#38bdf8", width: "16px", height: "16px" }}
                      />
                      WASM OCR
                    </label>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Canvas-based Tesseract.js WebAssembly engine extracting searchable text from handwritten notes and camera scans on student devices.
                  </p>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "4px" }}>Max Pages per Document:</div>
                      <select
                        value={techSettings.ocrMaxPages ?? "auto"}
                        onChange={(e) => handleUpdateTechValue("ocrMaxPages", e.target.value)}
                        style={{ width: "100%", background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.78rem" }}
                      >
                        <option value="auto">🤖 Automatic (2 on Mobile / 5 on PC)</option>
                        <option value="2">2 Pages (Budget Phone Safe)</option>
                        <option value="3">3 Pages (Low Mobile Load)</option>
                        <option value="5">5 Pages (Recommended)</option>
                        <option value="10">10 Pages (Thorough)</option>
                      </select>
                    </div>

                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px", display: "flex", alignItems: "center" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.76rem", color: "#0f172a" }}>
                        <input
                          type="checkbox"
                          checked={Boolean(techSettings.ocrBinarization)}
                          onChange={() => handleToggleTechSetting("ocrBinarization")}
                          style={{ accentColor: "#38bdf8", width: "15px", height: "15px" }}
                        />
                        Auto Contrast &amp; Otsu Binarization
                      </label>
                    </div>
                  </div>
                </div>

                {/* CARD 5: Client-Side Adaptive PDF Compressor */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Sliders size={18} color="#ec4899" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        5. Client-Side Adaptive PDF Compressor
                      </h4>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.8rem", color: techSettings.enableClientCompression ? "#10b981" : "var(--text-dim)", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableClientCompression)}
                        onChange={() => handleToggleTechSetting("enableClientCompression")}
                        style={{ accentColor: "#ec4899", width: "16px", height: "16px" }}
                      />
                      Pre-Upload Compress
                    </label>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Downsamples high-DPI scans and purges redundant object cross-references in the user's browser before transmission, cutting upload bandwidth up to 70%.
                  </p>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "4px" }}>Compression Quality:</div>
                      <select
                        value={techSettings.compressionQuality ?? "auto"}
                        onChange={(e) => handleUpdateTechValue("compressionQuality", e.target.value)}
                        style={{ width: "100%", background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.78rem" }}
                      >
                        <option value="auto">🤖 Automatic (Adaptive to 2G/3G/4G & Device)</option>
                        <option value="0.50">0.50 (Maximum Shrink - Fast Upload)</option>
                        <option value="0.65">0.65 (Balanced - Recommended)</option>
                        <option value="0.80">0.80 (High Detail Preservation)</option>
                      </select>
                    </div>

                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.76rem", color: "#0f172a" }}>
                        <input
                          type="checkbox"
                          checked={Boolean(techSettings.removeUnusedXrefs)}
                          onChange={() => handleToggleTechSetting("removeUnusedXrefs")}
                          style={{ accentColor: "#ec4899", width: "15px", height: "15px" }}
                        />
                        Purge Orphan XRefs &amp; Metadata
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.76rem", color: "#cbd5e1" }}>
                        <input
                          type="checkbox"
                          checked={techSettings.autoNetworkAdaptive !== false}
                          onChange={() => handleToggleTechSetting("autoNetworkAdaptive")}
                          style={{ accentColor: "#ec4899", width: "15px", height: "15px" }}
                        />
                        <span>🌐 Auto Boost on Slow 2G/3G</span>
                      </label>
                    </div>
                  </div>
                </div>

                {/* CARD 6: Inactivity Auto-Lock & Session Guardian */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Clock size={18} color="#eab308" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        6. Inactivity Session Guardian
                      </h4>
                    </div>
                    <span style={{ fontSize: "0.74rem", color: "#eab308", background: "rgba(234, 179, 8, 0.15)", padding: "2px 8px", borderRadius: "4px" }}>
                      Lab Protection
                    </span>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Detects idle mouse, keyboard, and touch events on college lab terminals, automatically locking the account to protect student data.
                  </p>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "4px" }}>Auto-Logout Timeout:</div>
                      <select
                        value={techSettings.inactivityTimeoutMinutes ?? "auto"}
                        onChange={(e) => handleUpdateTechValue("inactivityTimeoutMinutes", e.target.value)}
                        style={{ width: "100%", background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.78rem" }}
                      >
                        <option value="auto">🤖 Automatic (15m Mobile / 30m Desktop Lab)</option>
                        <option value="15">15 Minutes</option>
                        <option value="30">30 Minutes (Default)</option>
                        <option value="60">60 Minutes</option>
                        <option value="0">Disabled (Never Auto-Lock)</option>
                      </select>
                    </div>

                    <div style={{ padding: "10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px", display: "flex", alignItems: "center" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.76rem", color: "#0f172a" }}>
                        <input
                          type="checkbox"
                          checked={Boolean(techSettings.enableInactivityWarning)}
                          onChange={() => handleToggleTechSetting("enableInactivityWarning")}
                          style={{ accentColor: "#eab308", width: "15px", height: "15px" }}
                        />
                        Show 2-Min Countdown Warning Dialog
                      </label>
                    </div>
                  </div>
                </div>

                {/* CARD 7: Database Write Shield & Multi-Tab Synchronization */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <ShieldCheck size={18} color="#10b981" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        7. Database Write Shield &amp; Multi-Tab Lock
                      </h4>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.8rem", color: techSettings.enableDbWriteShield ? "#10b981" : "var(--text-dim)", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableDbWriteShield)}
                        onChange={() => handleToggleTechSetting("enableDbWriteShield")}
                        style={{ accentColor: "#10b981", width: "16px", height: "16px" }}
                      />
                      Write Shield
                    </label>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Throttles download counting strictly to full download requests. Prevents byte-range PDF readers from spamming Firestore updates on every chunk.
                  </p>

                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px", fontSize: "0.78rem" }}>
                      <span style={{ color: "var(--text-muted)" }}>Write Shield Protection Mode:</span>
                      <select
                        value={techSettings.dbWriteShieldMode || "auto"}
                        onChange={(e) => handleUpdateTechValue("dbWriteShieldMode", e.target.value)}
                        style={{ background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "4px 8px", fontSize: "0.78rem" }}
                      >
                        <option value="auto">🤖 Automatic (Strict on Mobile / Adaptive)</option>
                        <option value="strict">Strict (Block Range Request Counter Loops)</option>
                        <option value="balanced">Balanced (Count Completed Downloads)</option>
                        <option value="permissive">Permissive (Log Full Preview Stream)</option>
                      </select>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px", fontSize: "0.78rem" }}>
                      <span style={{ color: "var(--text-muted)" }}>Total Writes Prevented:</span>
                      <span style={{ fontWeight: 800, color: "#10b981" }}>{techTelemetry?.dbWritesSaved ?? 0} operations</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px", fontSize: "0.78rem" }}>
                      <span style={{ color: "var(--text-muted)" }}>Tab Leader Election:</span>
                      <span style={{ color: "var(--accent-cyan)", fontWeight: 600 }}>BroadcastChannel + Web Locks API</span>
                    </div>
                  </div>
                </div>

                {/* CARD 8: Auxiliary Modern Features */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
                    <Layers size={18} color="#a855f7" />
                    <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                      8. Formula Clipper, Study Room &amp; Offline Queue
                    </h4>
                  </div>
                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px" }}>
                    Toggle specific UI tools and collaboration micro-services across the platform.
                  </p>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {/* Formula Clipper Toggle */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <Scissors size={15} color="#38bdf8" />
                        <span style={{ fontSize: "0.78rem", color: "#0f172a" }}>1-Click Formula &amp; Diagram Clipper</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableFormulaClipper)}
                        onChange={() => handleToggleTechSetting("enableFormulaClipper")}
                        style={{ accentColor: "#38bdf8", width: "16px", height: "16px" }}
                      />
                    </div>

                    {/* Offline Queue Toggle */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <RotateCcw size={15} color="#10b981" />
                        <span style={{ fontSize: "0.78rem", color: "#0f172a" }}>IndexedDB PWA Offline Queue &amp; Sync</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(techSettings.enableOfflineQueue)}
                        onChange={() => handleToggleTechSetting("enableOfflineQueue")}
                        style={{ accentColor: "#10b981", width: "16px", height: "16px" }}
                      />
                    </div>

                    {/* Smart Page Discussion & QR Bridge Toggle (Preview Mode) */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: "rgba(6, 182, 212, 0.05)", border: "1px solid rgba(6, 182, 212, 0.15)", borderRadius: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <QrCode size={16} color="#06b6d4" />
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#0f172a" }}>Page Discussion &amp; QR Bridge (Preview Mode)</span>
                            <span style={{ fontSize: "0.62rem", background: "rgba(6, 182, 212, 0.2)", color: "#67e8f9", padding: "1px 5px", borderRadius: "3px", fontWeight: 700 }}>
                              Preview Only
                            </span>
                          </div>
                          <span style={{ fontSize: "0.7rem", color: "var(--text-dim)" }}>
                            Shows interactive "Pg X? Discuss" pill &amp; scannable mobile QR on each page in Virtual PDF Reader.
                          </span>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={techSettings.enablePageDiscussionBridge !== false}
                        onChange={() => handleToggleTechSetting("enablePageDiscussionBridge")}
                        style={{ accentColor: "#06b6d4", width: "18px", height: "18px", cursor: "pointer" }}
                      />
                    </div>

                    {/* Remote Client Storage & Cache Purge Controller */}
                    <div style={{ padding: "12px", background: "rgba(168, 85, 247, 0.08)", border: "1px solid rgba(168, 85, 247, 0.25)", borderRadius: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <HardDrive size={16} color="#c084fc" />
                          <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "#0f172a" }}>Student Device Cache &amp; Storage Controller</span>
                        </div>
                        <span style={{ fontSize: "0.68rem", color: "#34d399", background: "rgba(16, 185, 129, 0.15)", padding: "2px 6px", borderRadius: "4px", fontWeight: 700 }}>
                          ⚡ 0 DB Reads/Writes
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: "0.72rem", color: "var(--text-dim)", lineHeight: 1.4 }}>
                        Remotely purges client IndexedDB tables (<code style={{ color: "#c084fc" }}>fsm_offline_vault</code>, <code style={{ color: "#c084fc" }}>fsm_p2p_cache_v1</code>) and Service Worker caches across student devices via real-time WebSocket or CDN epoch headers. 0.0% Server CPU overhead.
                      </p>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" }}>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm("⚠️ Force an offline storage reset on ALL student devices platform-wide?\n\nThis bumps the global cache epoch and triggers an immediate local cache wipe on all student devices with 0 database reads and 0 database writes.")) return;
                            try {
                              const res = await api.resetAllUsersStorageCache();
                              alert(`✅ ${res.message || "Global storage reset dispatched."}`);
                            } catch (err) {
                              alert(`❌ Global reset failed: ${err.message}`);
                            }
                          }}
                          style={{
                            flex: 1,
                            minWidth: "160px",
                            padding: "6px 12px",
                            borderRadius: "6px",
                            background: "rgba(168, 85, 247, 0.2)",
                            border: "1px solid rgba(168, 85, 247, 0.5)",
                            color: "#c084fc",
                            fontWeight: 700,
                            fontSize: "0.74rem",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "6px",
                          }}
                        >
                          <RotateCcw size={13} />
                          <span>Reset All Student Caches</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const query = window.prompt("Enter student email or ID to remotely wipe their device offline cache:");
                            if (!query) return;
                            try {
                              const res = await api.resetSingleUserStorageCache(query, query);
                              alert(`✅ ${res.message || "Targeted storage reset dispatched."}`);
                            } catch (err) {
                              alert(`❌ Reset failed: ${err.message}`);
                            }
                          }}
                          style={{
                            flex: 1,
                            minWidth: "160px",
                            padding: "6px 12px",
                            borderRadius: "6px",
                            background: "rgba(56, 189, 248, 0.15)",
                            border: "1px solid rgba(56, 189, 248, 0.4)",
                            color: "#38bdf8",
                            fontWeight: 700,
                            fontSize: "0.74rem",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: "6px",
                          }}
                        >
                          <Search size={13} />
                          <span>Target Single Student Reset</span>
                        </button>
                      </div>
                    </div>

                    {/* Collaborative Study Room Toggle */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "8px 12px", background: "rgba(255, 255, 255, 0.03)", borderRadius: "8px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <Zap size={15} color="#f59e0b" />
                          <span style={{ fontSize: "0.78rem", color: "#0f172a" }}>WebRTC Collaborative Study Rooms</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(techSettings.enableStudyRoom)}
                          onChange={() => handleToggleTechSetting("enableStudyRoom")}
                          style={{ accentColor: "#f59e0b", width: "16px", height: "16px" }}
                        />
                      </div>
                      {techSettings.enableStudyRoom && (
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "4px", paddingTop: "6px", borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
                          <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>Room Capacity:</span>
                          <select
                            value={techSettings.studyRoomMaxUsers ?? "auto"}
                            onChange={(e) => handleUpdateTechValue("studyRoomMaxUsers", e.target.value)}
                            style={{ background: "#0b0f19", color: "#fff", border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "6px", padding: "3px 8px", fontSize: "0.76rem" }}
                          >
                            <option value="auto">🤖 Automatic (4 Mobile / 8 PC)</option>
                            <option value="4">4 Users (Mobile Safe Mesh)</option>
                            <option value="8">8 Users (Standard Pod)</option>
                            <option value="12">12 Users (Classroom Group)</option>
                            <option value="20">20 Users (Large Room)</option>
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* CARD 9: Smart File Deduplication & Size Variance Shield */}
                <div
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(6, 182, 212, 0.35)",
                    borderRadius: "12px",
                    padding: "18px",
                    boxShadow: "0 8px 24px rgba(6, 182, 212, 0.06)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Database size={18} color="var(--accent-cyan)" />
                      <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 700, color: "#fff" }}>
                        9. Smart File Deduplication &amp; Size Variance Shield
                      </h4>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "0.8rem", color: techSettings.enableSmartDeduplication !== false ? "#10b981" : "var(--text-dim)", fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={techSettings.enableSmartDeduplication !== false}
                        onChange={() => handleToggleTechSetting("enableSmartDeduplication")}
                        style={{ accentColor: "var(--accent-cyan)", width: "16px", height: "16px" }}
                      />
                      Smart Dedup Active
                    </label>
                  </div>

                  <p style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginBottom: "14px", lineHeight: 1.5 }}>
                    Prevents redundant duplicate uploads. If a student uploads a <strong>1.0 MB</strong> document and another uploads the same document at <strong>1.2 MB</strong> (variance &le; configured tolerance limit), the system automatically detects it as a duplicate, avoids wasting cloud storage, and reuses the existing encrypted cloud reference at 0s latency.
                  </p>

                  <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                    {/* Dual Controller: Megabytes (MB) & Exact Bytes */}
                    <div
                      style={{
                        padding: "14px",
                        background: "rgba(15, 23, 42, 0.7)",
                        border: "1px solid rgba(51, 65, 85, 0.6)",
                        borderRadius: "10px",
                        display: "flex",
                        flexDirection: "column",
                        gap: "10px",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                        <div>
                          <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "#fff" }}>
                            Max File Size Variance Tolerance
                          </span>
                          <span style={{ fontSize: "0.72rem", color: "#94a3b8", display: "block", marginTop: "2px" }}>
                            Maximum size difference permitted between duplicate versions of the same document
                          </span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <span style={{ fontSize: "0.75rem", color: "#38bdf8", fontWeight: 700, background: "rgba(56, 189, 248, 0.15)", padding: "2px 8px", borderRadius: "6px" }}>
                            {currentDedupMB} MB
                          </span>
                          <span style={{ fontSize: "0.75rem", color: "#a78bfa", fontWeight: 700, background: "rgba(167, 139, 250, 0.15)", padding: "2px 8px", borderRadius: "6px" }}>
                            {currentDedupBytes.toLocaleString()} Bytes
                          </span>
                        </div>
                      </div>

                      {/* Slider Control for MB */}
                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        <span style={{ fontSize: "0.74rem", color: "#94a3b8", minWidth: "40px" }}>0.1 MB</span>
                        <input
                          type="range"
                          min="0.1"
                          max="20.0"
                          step="0.1"
                          value={currentDedupMB}
                          onChange={(e) => handleVarianceMbChange(e.target.value)}
                          style={{
                            flex: 1,
                            accentColor: "var(--accent-cyan)",
                            cursor: "pointer",
                          }}
                        />
                        <span style={{ fontSize: "0.74rem", color: "#94a3b8", minWidth: "45px" }}>20.0 MB</span>
                      </div>

                      {/* Dual Numeric Input Fields (MB & Bytes) */}
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          gap: "10px",
                          marginTop: "4px",
                        }}
                      >
                        {/* MB Controller Input */}
                        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                          <label style={{ fontSize: "0.72rem", color: "#cbd5e1", fontWeight: 600 }}>
                            Tolerance in Megabytes (MB):
                          </label>
                          <div style={{ position: "relative" }}>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              max="100"
                              value={techSettings.dedupMaxVarianceMB ?? 3}
                              onChange={(e) => handleVarianceMbChange(e.target.value)}
                              style={{
                                width: "100%",
                                padding: "7px 32px 7px 10px",
                                background: "#080c16",
                                border: "1px solid rgba(6, 182, 212, 0.5)",
                                borderRadius: "6px",
                                color: "#38bdf8",
                                fontSize: "0.82rem",
                                fontWeight: 700,
                                outline: "none",
                                boxSizing: "border-box",
                              }}
                            />
                            <span style={{ position: "absolute", right: "8px", top: "7px", fontSize: "0.72rem", color: "#64748b", fontWeight: 700 }}>
                              MB
                            </span>
                          </div>
                        </div>

                        {/* Exact Bytes Controller Input */}
                        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                          <label style={{ fontSize: "0.72rem", color: "#cbd5e1", fontWeight: 600 }}>
                            Tolerance in Exact Bytes (B):
                          </label>
                          <div style={{ position: "relative" }}>
                            <input
                              type="number"
                              step="1024"
                              min="0"
                              value={techSettings.dedupMaxVarianceBytes ?? 3145728}
                              onChange={(e) => handleVarianceBytesChange(e.target.value)}
                              style={{
                                width: "100%",
                                padding: "7px 42px 7px 10px",
                                background: "#080c16",
                                border: "1px solid rgba(167, 139, 250, 0.5)",
                                borderRadius: "6px",
                                color: "#a78bfa",
                                fontSize: "0.82rem",
                                fontWeight: 700,
                                outline: "none",
                                fontFamily: "var(--font-mono, monospace)",
                                boxSizing: "border-box",
                              }}
                            />
                            <span style={{ position: "absolute", right: "8px", top: "7px", fontSize: "0.72rem", color: "#64748b", fontWeight: 700 }}>
                              Bytes
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Quick 1-Tap Presets */}
                      <div style={{ marginTop: "6px" }}>
                        <div style={{ fontSize: "0.7rem", color: "#94a3b8", fontWeight: 600, marginBottom: "5px" }}>
                          ⚡ Quick Preset Tolerances:
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                          {[
                            { label: "0.5 MB (512 KB)", mb: 0.5 },
                            { label: "1.0 MB", mb: 1.0 },
                            { label: "2.0 MB", mb: 2.0 },
                            { label: "3.0 MB (Default 🟢)", mb: 3.0, isDefault: true },
                            { label: "4.0 MB", mb: 4.0 },
                            { label: "5.0 MB", mb: 5.0 },
                            { label: "10.0 MB", mb: 10.0 },
                          ].map((p, idx) => {
                            const isSelected = Math.abs(currentDedupMB - p.mb) < 0.05;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => handleVarianceMbChange(p.mb)}
                                style={{
                                  padding: "3px 8px",
                                  borderRadius: "6px",
                                  fontSize: "0.7rem",
                                  fontWeight: isSelected ? 800 : 600,
                                  cursor: "pointer",
                                  background: isSelected
                                    ? "rgba(6, 182, 212, 0.25)"
                                    : p.isDefault
                                    ? "rgba(16, 185, 129, 0.12)"
                                    : "rgba(255, 255, 255, 0.04)",
                                  border: isSelected
                                    ? "1px solid var(--accent-cyan)"
                                    : p.isDefault
                                    ? "1px solid rgba(16, 185, 129, 0.4)"
                                    : "1px solid rgba(255, 255, 255, 0.08)",
                                  color: isSelected ? "var(--accent-cyan)" : p.isDefault ? "#34d399" : "#cbd5e1",
                                  transition: "all 0.15s ease",
                                }}
                              >
                                {p.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Interactive Live Simulation / Example Card */}
                    <div
                      style={{
                        padding: "12px",
                        background: "rgba(6, 182, 212, 0.06)",
                        border: "1px dashed rgba(6, 182, 212, 0.35)",
                        borderRadius: "8px",
                        fontSize: "0.74rem",
                        color: "#cbd5e1",
                        lineHeight: 1.5,
                      }}
                    >
                      <div style={{ fontWeight: 700, color: "var(--accent-cyan)", marginBottom: "4px", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span>🧪</span> Live Upload Scenario Simulation:
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", margin: "6px 0", background: "rgba(0,0,0,0.3)", padding: "8px 10px", borderRadius: "6px" }}>
                        <div>
                          <span style={{ color: "#94a3b8" }}>Existing File:</span>{" "}
                          <strong style={{ color: "#fff" }}>1.0 MB (1,048,576 B)</strong>
                        </div>
                        <div>
                          <span style={{ color: "#94a3b8" }}>New Upload:</span>{" "}
                          <strong style={{ color: "#fff" }}>1.2 MB (1,258,291 B)</strong>
                        </div>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "4px" }}>
                        <span>
                          Difference: <strong style={{ color: "#fcd34d" }}>0.20 MB (209,715 Bytes)</strong> &le; Limit (
                          <strong style={{ color: "var(--accent-cyan)" }}>{currentDedupMB} MB / {currentDedupBytes.toLocaleString()} B</strong>)
                        </span>
                        <span style={{ color: "#34d399", fontWeight: 800, background: "rgba(16, 185, 129, 0.15)", padding: "2px 8px", borderRadius: "4px" }}>
                          ✅ DUPLICATE DETECTED (0s Dedup Hit)
                        </span>
                      </div>
                    </div>

                    {/* Action Buttons: Run Sweep & Save */}
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" }}>
                      <button
                        type="button"
                        onClick={handleRunDedupSweep}
                        disabled={sweepLoading}
                        style={{
                          flex: 1,
                          minWidth: "180px",
                          padding: "8px 14px",
                          borderRadius: "8px",
                          background: "rgba(6, 182, 212, 0.15)",
                          border: "1px solid rgba(6, 182, 212, 0.45)",
                          color: "var(--accent-cyan)",
                          fontWeight: 700,
                          fontSize: "0.78rem",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: "6px",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <RefreshCw size={13} className={sweepLoading ? "spin" : ""} />
                        <span>{sweepLoading ? "Scanning Redundant Files..." : "Run Database Deduplication Sweep Now"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => saveTechSettings()}
                        disabled={techSaving}
                        style={{
                          padding: "8px 16px",
                          borderRadius: "8px",
                          background: "linear-gradient(135deg, #06b6d4, #3b82f6)",
                          border: "none",
                          color: "#fff",
                          fontWeight: 700,
                          fontSize: "0.78rem",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                      >
                        <Save size={13} />
                        <span>{techSaving ? "Saving..." : "Save Dedup Setting"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* ═══════════════════════════════════════════════════════════════ */}
              {/* 🧠 ZERO-DEMERIT TRIO: MERMAID, NATIVE WEB PUSH, SHARE PNG CARD */}
              {/* ═══════════════════════════════════════════════════════════════ */}
              <div
                style={{
                  marginBottom: "22px",
                  padding: "18px",
                  borderRadius: "14px",
                  background: "linear-gradient(145deg, rgba(15, 23, 42, 0.92), rgba(30, 41, 59, 0.72))",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginBottom: "14px" }}>
                  <div>
                    <div style={{ fontSize: "0.98rem", fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: "8px" }}>
                      <span>✨ Zero-Demerit Student Growth &amp; Revision Controls</span>
                    </div>
                    <div style={{ fontSize: "0.75rem", color: "#94a3b8", marginTop: "2px" }}>
                      100% Free browser-native engines (₹0 extra API/server charges) — Toggle any feature ON/OFF globally in real time.
                    </div>
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: "14px" }}>
                  {/* 1. 🧠 Mermaid.js Flowcharts & Mind-Maps */}
                  <div
                    style={{
                      padding: "14px",
                      borderRadius: "12px",
                      background: "rgba(2, 6, 23, 0.55)",
                      border: techSettings.enableAiMermaid !== false ? "1px solid rgba(56, 189, 248, 0.4)" : "1px solid rgba(148, 163, 184, 0.2)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <Brain size={18} color="#38bdf8" />
                        <div>
                          <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff" }}>
                            Mermaid AI Flowcharts &amp; Mind-Maps
                          </div>
                          <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                            Interactive SVG diagrams inside AI Summary &amp; Study Chat
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCommitTechSettings({ enableAiMermaid: techSettings.enableAiMermaid === false })}
                        style={{
                          padding: "4px 12px",
                          borderRadius: "999px",
                          border: "none",
                          fontWeight: 800,
                          fontSize: "0.72rem",
                          cursor: "pointer",
                          background: techSettings.enableAiMermaid !== false ? "#10b981" : "#475569",
                          color: "#fff",
                        }}
                      >
                        {techSettings.enableAiMermaid !== false ? "ON" : "OFF"}
                      </button>
                    </div>
                    <div style={{ fontSize: "0.73rem", color: "#cbd5e1", lineHeight: 1.5, background: "rgba(15, 23, 42, 0.7)", padding: "8px 10px", borderRadius: "8px" }}>
                      <div>• Engine: Lazy-loaded client Mermaid SVG (`securityLevel: strict`)</div>
                      <div>• AI Prompts: {techSettings.enableAiMermaid !== false ? "Auto-generating diagrams" : "Paused (raw code fallback)"}</div>
                      <div>• Export: Vector `.svg` download + Zoom controls built-in</div>
                    </div>
                  </div>

                  {/* 3. 📸 1-Click Shareable Cheat-Sheet Card */}
                  <div
                    style={{
                      padding: "14px",
                      borderRadius: "12px",
                      background: "rgba(2, 6, 23, 0.55)",
                      border: techSettings.enableShareRevisionCard !== false ? "1px solid rgba(52, 211, 153, 0.4)" : "1px solid rgba(148, 163, 184, 0.2)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <Camera size={18} color="#34d399" />
                        <div>
                          <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff" }}>
                            1-Click Shareable Revision Card (PNG)
                          </div>
                          <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                            Client HTML5 Canvas export with Free Study Material QR
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCommitTechSettings({ enableShareRevisionCard: techSettings.enableShareRevisionCard === false })}
                        style={{
                          padding: "4px 12px",
                          borderRadius: "999px",
                          border: "none",
                          fontWeight: 800,
                          fontSize: "0.72rem",
                          cursor: "pointer",
                          background: techSettings.enableShareRevisionCard !== false ? "#10b981" : "#475569",
                          color: "#fff",
                        }}
                      >
                        {techSettings.enableShareRevisionCard !== false ? "ON" : "OFF"}
                      </button>
                    </div>
                    <div style={{ fontSize: "0.73rem", color: "#cbd5e1", lineHeight: 1.5, background: "rgba(15, 23, 42, 0.7)", padding: "8px 10px", borderRadius: "8px" }}>
                      <div>• Resolution: 1080px HD PNG rendered 100% in browser</div>
                      <div>• Locations: AI Summary, Tutor Chat &amp; PDF Highlights drawer</div>
                      <div>• Viral Hook: Auto-embeds scannable QR link to direct note URL</div>
                    </div>
                  </div>
                </div>

                {/* 4. 📄 Client-Side PDF Branding & QR Site Link Control */}
                <div
                  style={{
                    marginTop: "14px",
                    padding: "16px",
                    borderRadius: "12px",
                    background: "rgba(2, 6, 23, 0.58)",
                    border: techSettings.enablePdfBranding !== false ? "1px solid rgba(6, 182, 212, 0.48)" : "1px solid rgba(148, 163, 184, 0.25)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                      <QrCode size={19} color="#06b6d4" />
                      <div>
                        <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span>Client-Side PDF Branding &amp; QR Watermark</span>
                          <span style={{ fontSize: "0.66rem", fontWeight: 700, color: "#38bdf8", background: "rgba(6, 182, 212, 0.14)", border: "1px solid rgba(6, 182, 212, 0.35)", padding: "2px 7px", borderRadius: "999px" }}>
                            0% Server CPU/RAM
                          </span>
                        </div>
                        <div style={{ fontSize: "0.73rem", color: "#94a3b8", marginTop: "2px" }}>
                          Stamps Creative Front Cover, Top-Right QR + Site Link on every middle page, and Back Cover on Download &amp; Print.
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCommitTechSettings({ enablePdfBranding: techSettings.enablePdfBranding === false })}
                      disabled={techSaving}
                      style={{
                        padding: "5px 15px",
                        borderRadius: "999px",
                        border: "none",
                        fontWeight: 800,
                        fontSize: "0.74rem",
                        cursor: techSaving ? "wait" : "pointer",
                        background: techSettings.enablePdfBranding !== false ? "#10b981" : "#475569",
                        color: "#fff",
                        minWidth: "62px",
                      }}
                    >
                      {techSettings.enablePdfBranding !== false ? "ON" : "OFF"}
                    </button>
                  </div>

                  {/* Site Name / Link Editor Below QR + Live Badge Preview */}
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 1fr) auto", gap: "12px", alignItems: "end" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <label style={{ display: "block", fontSize: "0.73rem", color: "#cbd5e1", fontWeight: 700 }}>
                        Website Name / Link Shown Below QR (All Middle Pages &amp; Covers)
                      </label>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <input
                          type="text"
                          value={techSettings.pdfBrandingSiteUrl ?? "freestudymaterial.pages.dev"}
                          onChange={(e) => handleUpdateTechValue("pdfBrandingSiteUrl", e.target.value)}
                          placeholder="freestudymaterial.pages.dev"
                          maxLength={120}
                          style={{
                            flex: 1,
                            minWidth: "210px",
                            padding: "8px 11px",
                            borderRadius: "8px",
                            border: "1px solid rgba(56, 189, 248, 0.35)",
                            background: "rgba(15, 23, 42, 0.9)",
                            color: "#fff",
                            fontSize: "0.8rem",
                            fontFamily: "var(--font-mono, monospace)",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const cleaned = String(techSettings.pdfBrandingSiteUrl ?? "")
                              .replace(/[\r\n\t<>'"`\\]/g, "")
                              .trim()
                              .replace(/^https?:\/\//i, "")
                              .replace(/\/+$/, "");
                            handleUpdateTechValue("pdfBrandingSiteUrl", cleaned || "freestudymaterial.pages.dev");
                            handleCommitTechSettings({
                              enablePdfBranding: techSettings.enablePdfBranding !== false,
                              pdfBrandingSiteUrl: cleaned || "freestudymaterial.pages.dev",
                              pdfCornerStyle: normalizePdfCornerStyle(techSettings.pdfCornerStyle),
                              pdfCornerDestination: normalizePdfCornerDestination(techSettings.pdfCornerDestination),
                            });
                          }}
                          disabled={techSaving}
                          style={{
                            padding: "8px 14px",
                            borderRadius: "8px",
                            border: "none",
                            background: "linear-gradient(135deg, #06b6d4, #4f46e5)",
                            color: "#fff",
                            fontWeight: 800,
                            fontSize: "0.76rem",
                            cursor: techSaving ? "wait" : "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          <Save size={13} />
                          <span>{techSaving ? "Saving..." : "Save Branding"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleUpdateTechValue("pdfBrandingSiteUrl", "freestudymaterial.pages.dev");
                            handleUpdateTechValue("pdfCornerStyle", "qr_and_link");
                            handleUpdateTechValue("pdfCornerDestination", "note");
                            handleCommitTechSettings({
                              enablePdfBranding: techSettings.enablePdfBranding !== false,
                              pdfBrandingSiteUrl: "freestudymaterial.pages.dev",
                              pdfCornerStyle: "qr_and_link",
                              pdfCornerDestination: "note",
                            });
                          }}
                          disabled={techSaving}
                          title="Reset to default domain & corner preset"
                          style={{
                            padding: "8px 10px",
                            borderRadius: "8px",
                            border: "1px solid rgba(148, 163, 184, 0.3)",
                            background: "rgba(15, 23, 42, 0.7)",
                            color: "#cbd5e1",
                            fontWeight: 700,
                            fontSize: "0.74rem",
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                          }}
                        >
                          <RotateCcw size={12} />
                          <span>Default</span>
                        </button>
                      </div>

                      {/* Middle Page Corner Style & Clickable Destination Controls */}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))", gap: "8px", marginTop: "4px" }}>
                        <div>
                          <label style={{ display: "block", fontSize: "0.69rem", color: "#94a3b8", fontWeight: 700, marginBottom: "4px" }}>
                            Middle Pages Corner Badge Style
                          </label>
                          <select
                            value={normalizePdfCornerStyle(techSettings.pdfCornerStyle)}
                            disabled={techSaving}
                            onChange={(e) => {
                              const nextStyle = normalizePdfCornerStyle(e.target.value);
                              handleUpdateTechValue("pdfCornerStyle", nextStyle);
                              handleCommitTechSettings({ pdfCornerStyle: nextStyle });
                            }}
                            style={{
                              width: "100%",
                              padding: "7px 9px",
                              borderRadius: "8px",
                              border: "1px solid rgba(56, 189, 248, 0.3)",
                              background: "rgba(15, 23, 42, 0.9)",
                              color: "#e2e8f0",
                              fontSize: "0.75rem",
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            <option value="qr_and_link">QR + Clickable Link Badge</option>
                            <option value="link_only">Minimal Text Link Only</option>
                            <option value="off">Corner Off (Covers Only)</option>
                          </select>
                        </div>

                        <div>
                          <label style={{ display: "block", fontSize: "0.69rem", color: "#94a3b8", fontWeight: 700, marginBottom: "4px" }}>
                            Corner Click / QR Destination
                          </label>
                          <select
                            value={normalizePdfCornerDestination(techSettings.pdfCornerDestination)}
                            disabled={techSaving || normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off"}
                            onChange={(e) => {
                              const nextDest = normalizePdfCornerDestination(e.target.value);
                              handleUpdateTechValue("pdfCornerDestination", nextDest);
                              handleCommitTechSettings({ pdfCornerDestination: nextDest });
                            }}
                            style={{
                              width: "100%",
                              padding: "7px 9px",
                              borderRadius: "8px",
                              border: "1px solid rgba(56, 189, 248, 0.3)",
                              background: "rgba(15, 23, 42, 0.9)",
                              color: "#e2e8f0",
                              fontSize: "0.75rem",
                              fontWeight: 700,
                              cursor: normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off" ? "not-allowed" : "pointer",
                              opacity: normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off" ? 0.55 : 1,
                            }}
                          >
                            <option value="note">Open Note Page (?src=pdf_qr / pdf_mid)</option>
                            <option value="join_us">Join Us Community ({getTelegramHandle(techSettings.telegramGroupUrl, "@AKTUNOTESGROUP")})</option>
                          </select>
                        </div>
                      </div>

                      <div style={{ fontSize: "0.7rem", color: "#94a3b8", marginTop: "2px" }}>
                        Status:{" "}
                        <strong style={{ color: techSettings.enablePdfBranding !== false ? "#34d399" : "#f87171" }}>
                          {techSettings.enablePdfBranding !== false ? "Active on Download & Print" : "Disabled (Original untouched PDF downloaded)"}
                        </strong>
                        {" • "}
                        {normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off" ? (
                          <span>Middle corners hidden (Cover + Back Cover only)</span>
                        ) : normalizePdfCornerDestination(techSettings.pdfCornerDestination) === "join_us" ? (
                          <span>Corner opens <code style={{ color: "#38bdf8" }}>{normalizeTelegramUrl(techSettings.telegramGroupUrl, DEFAULT_TELEGRAM_GROUP_URL)}</code></span>
                        ) : (
                          <span>QR &amp; links track <code style={{ color: "#38bdf8" }}>?src=pdf_qr</code> &amp; <code style={{ color: "#38bdf8" }}>?src=pdf_mid</code></span>
                        )}
                      </div>
                    </div>

                    {/* Live Mini Top-Right Corner Badge Preview */}
                    <div
                      style={{
                        background: normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off" ? "rgba(15, 23, 42, 0.65)" : "#ffffff",
                        border: normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off" ? "1px dashed #64748b" : "1px solid #cbd5e1",
                        borderRadius: "6px",
                        padding: "6px 7px",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        minWidth: "106px",
                        maxWidth: "156px",
                        minHeight: "62px",
                        opacity: techSettings.enablePdfBranding !== false ? 1 : 0.45,
                        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.25)",
                      }}
                      title="Live preview of Top-Right corner badge stamped on middle study pages"
                    >
                      {normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "off" ? (
                        <span style={{ fontSize: "0.62rem", fontWeight: 700, color: "#cbd5e1", textAlign: "center" }}>
                          Corner Stamp Off
                          <br />
                          (Covers Only)
                        </span>
                      ) : (
                        <>
                          {normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "qr_and_link" && (
                            <QrCode size={34} color="#0f172a" strokeWidth={1.8} />
                          )}
                          <span
                            style={{
                              marginTop: normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "qr_and_link" ? "3px" : "0",
                              fontSize: "0.58rem",
                              fontWeight: 800,
                              color: "#2563eb",
                              textDecoration: "underline",
                              fontFamily: "system-ui, sans-serif",
                              maxWidth: "140px",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {normalizePdfCornerDestination(techSettings.pdfCornerDestination) === "join_us"
                              ? "Join Us Community ↗"
                              : String(techSettings.pdfBrandingSiteUrl || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "") || "freestudymaterial.pages.dev"}
                          </span>
                          {normalizePdfCornerStyle(techSettings.pdfCornerStyle) === "link_only" && (
                            <span style={{ marginTop: "2px", fontSize: "0.5rem", color: "#64748b", fontWeight: 700 }}>
                              Minimal Link Pill
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* 5. ✈️ Official Telegram Community Link & 3D Website Connect Control */}
                <div
                  style={{
                    marginTop: "14px",
                    padding: "16px",
                    borderRadius: "12px",
                    background: "rgba(2, 6, 23, 0.58)",
                    border: techSettings.enableTelegramConnect !== false ? "1px solid rgba(14, 165, 233, 0.5)" : "1px solid rgba(148, 163, 184, 0.25)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                      <Send size={19} color="#38bdf8" />
                      <div>
                        <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span>Official Telegram Community Link (3D Connect UI)</span>
                          <span style={{ fontSize: "0.66rem", fontWeight: 700, color: "#7dd3fc", background: "rgba(14, 165, 233, 0.16)", border: "1px solid rgba(56, 189, 248, 0.35)", padding: "2px 7px", borderRadius: "999px" }}>
                            {getTelegramHandle(techSettings.telegramGroupUrl)}
                          </span>
                        </div>
                        <div style={{ fontSize: "0.73rem", color: "#94a3b8", marginTop: "2px" }}>
                          Syncs Navbar 3D Pill, Hero Vault Capsule, Bottom-Left Orb, Pre-Footer Bento Card, Post-Download Toast &amp; PDF Covers.
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = techSettings.enableTelegramConnect === false;
                        handleUpdateTechValue("enableTelegramConnect", nextVal);
                        handleCommitTechSettings({ enableTelegramConnect: nextVal });
                      }}
                      disabled={techSaving}
                      style={{
                        padding: "6px 14px",
                        borderRadius: "999px",
                        border: "none",
                        fontWeight: 800,
                        fontSize: "0.74rem",
                        cursor: techSaving ? "wait" : "pointer",
                        background: techSettings.enableTelegramConnect !== false ? "#0ea5e9" : "#475569",
                        color: "#fff",
                        minWidth: "62px",
                      }}
                    >
                      {techSettings.enableTelegramConnect !== false ? "ON" : "OFF"}
                    </button>
                  </div>

                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      type="text"
                      value={techSettings.telegramGroupUrl ?? DEFAULT_TELEGRAM_GROUP_URL}
                      onChange={(e) => handleUpdateTechValue("telegramGroupUrl", e.target.value)}
                      placeholder={DEFAULT_TELEGRAM_GROUP_URL}
                      maxLength={160}
                      style={{
                        flex: 1,
                        minWidth: "230px",
                        padding: "8px 11px",
                        borderRadius: "8px",
                        border: "1px solid rgba(56, 189, 248, 0.35)",
                        background: "rgba(15, 23, 42, 0.9)",
                        color: "#fff",
                        fontSize: "0.8rem",
                        fontFamily: "var(--font-mono, monospace)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const normalized = normalizeTelegramUrl(techSettings.telegramGroupUrl, DEFAULT_TELEGRAM_GROUP_URL);
                        handleUpdateTechValue("telegramGroupUrl", normalized);
                        handleCommitTechSettings({
                          enableTelegramConnect: techSettings.enableTelegramConnect !== false,
                          telegramGroupUrl: normalized,
                        });
                      }}
                      disabled={techSaving}
                      style={{
                        padding: "8px 14px",
                        borderRadius: "8px",
                        border: "none",
                        background: "linear-gradient(135deg, #0284c7, #2563eb)",
                        color: "#fff",
                        fontWeight: 800,
                        fontSize: "0.76rem",
                        cursor: techSaving ? "wait" : "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      <Save size={13} />
                      <span>{techSaving ? "Saving..." : "Save Telegram Link"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleUpdateTechValue("telegramGroupUrl", DEFAULT_TELEGRAM_GROUP_URL);
                        handleCommitTechSettings({
                          enableTelegramConnect: true,
                          telegramGroupUrl: DEFAULT_TELEGRAM_GROUP_URL,
                        });
                      }}
                      disabled={techSaving}
                      title="Reset to default Telegram link"
                      style={{
                        padding: "8px 10px",
                        borderRadius: "8px",
                        border: "1px solid rgba(148, 163, 184, 0.3)",
                        background: "rgba(15, 23, 42, 0.7)",
                        color: "#cbd5e1",
                        fontWeight: 700,
                        fontSize: "0.74rem",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "5px",
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>Default</span>
                    </button>
                  </div>
                </div>

                {/* 2. 🔔 Native Web Push Notifications (Full-width row with Broadcast Console & Live Telemetry) */}
                <div
                  style={{
                    marginTop: "14px",
                    padding: "16px",
                    borderRadius: "12px",
                    background: "rgba(2, 6, 23, 0.55)",
                    border: techSettings.enableWebPush !== false ? "1px solid rgba(139, 92, 246, 0.45)" : "1px solid rgba(148, 163, 184, 0.2)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                      <BellRing size={19} color="#a78bfa" />
                      <div>
                        <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#fff" }}>
                          Native Web Push Notifications (VAPID + Service Worker)
                        </div>
                        <div style={{ fontSize: "0.73rem", color: "#94a3b8" }}>
                          Auto-notifies subscribed students on new Notes, PYQs &amp; Exam Notices with zero Brevo/SMS limit.
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "0.73rem", fontWeight: 700, color: "#c4b5fd", background: "rgba(139, 92, 246, 0.14)", border: "1px solid rgba(139, 92, 246, 0.3)", padding: "4px 10px", borderRadius: "999px" }}>
                        📱 Subscribers: {techTelemetry?.webPush?.subscriberCount ?? 0}
                      </span>
                      <span style={{ fontSize: "0.73rem", fontWeight: 700, color: "#34d399", background: "rgba(16, 185, 129, 0.12)", border: "1px solid rgba(16, 185, 129, 0.3)", padding: "4px 10px", borderRadius: "999px" }}>
                        🚀 Dispatched: {techTelemetry?.webPush?.totalSent ?? 0}
                      </span>
                      <span style={{ fontSize: "0.73rem", fontWeight: 700, color: "#38bdf8", background: "rgba(56, 189, 248, 0.12)", border: "1px solid rgba(56, 189, 248, 0.3)", padding: "4px 10px", borderRadius: "999px" }}>
                        🔑 VAPID: {techTelemetry?.webPush?.vapidReady ? `Ready (${techTelemetry?.webPush?.vapidSource || "db"})` : "Initializing"}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCommitTechSettings({ enableWebPush: techSettings.enableWebPush === false })}
                        style={{
                          padding: "5px 14px",
                          borderRadius: "999px",
                          border: "none",
                          fontWeight: 800,
                          fontSize: "0.74rem",
                          cursor: "pointer",
                          background: techSettings.enableWebPush !== false ? "#10b981" : "#475569",
                          color: "#fff",
                        }}
                      >
                        {techSettings.enableWebPush !== false ? "ON" : "OFF"}
                      </button>
                    </div>
                  </div>

                  {/* Quick Test / Manual Broadcast Form */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "8px", alignItems: "end" }}>
                    <div>
                      <label style={{ display: "block", fontSize: "0.71rem", color: "#94a3b8", marginBottom: "4px", fontWeight: 700 }}>
                        Push Title
                      </label>
                      <input
                        type="text"
                        value={pushTitle}
                        onChange={(e) => setPushTitle(e.target.value)}
                        placeholder="🔥 New CS Unit-4 PYQ Uploaded"
                        style={{ width: "100%", padding: "7px 10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.14)", background: "rgba(15,23,42,0.85)", color: "#fff", fontSize: "0.76rem" }}
                      />
                    </div>
                    <div>
                      <label style={{ display: "block", fontSize: "0.71rem", color: "#94a3b8", marginBottom: "4px", fontWeight: 700 }}>
                        Notification Message
                      </label>
                      <input
                        type="text"
                        value={pushBody}
                        onChange={(e) => setPushBody(e.target.value)}
                        placeholder="Tap to open notes & download offline"
                        style={{ width: "100%", padding: "7px 10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.14)", background: "rgba(15,23,42,0.85)", color: "#fff", fontSize: "0.76rem" }}
                      />
                    </div>
                    <div>
                      <label style={{ display: "block", fontSize: "0.71rem", color: "#94a3b8", marginBottom: "4px", fontWeight: 700 }}>
                        Click Target URL
                      </label>
                      <input
                        type="text"
                        value={pushUrl}
                        onChange={(e) => setPushUrl(e.target.value)}
                        placeholder="/"
                        style={{ width: "100%", padding: "7px 10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.14)", background: "rgba(15,23,42,0.85)", color: "#fff", fontSize: "0.76rem" }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleSendPushBroadcast}
                      disabled={pushSending || techSettings.enableWebPush === false}
                      style={{
                        padding: "8px 14px",
                        borderRadius: "8px",
                        border: "none",
                        background: techSettings.enableWebPush === false ? "#475569" : "linear-gradient(135deg, #8b5cf6, #06b6d4)",
                        color: "#fff",
                        fontWeight: 800,
                        fontSize: "0.76rem",
                        cursor: techSettings.enableWebPush === false ? "not-allowed" : "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                        height: "34px",
                      }}
                    >
                      <Send size={13} />
                      <span>{pushSending ? "Sending..." : "Send Push Broadcast"}</span>
                    </button>
                  </div>
                  {techTelemetry?.webPush?.lastBroadcastAt && (
                    <div style={{ marginTop: "8px", fontSize: "0.71rem", color: "#94a3b8" }}>
                      Last Broadcast: <strong style={{ color: "#0f172a" }}>{techTelemetry.webPush.lastBroadcastTitle || "Alert"}</strong> • {new Date(techTelemetry.webPush.lastBroadcastAt).toLocaleString()}
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom Commit Action Toolbar */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "12px",
                  padding: "16px",
                  background: "rgba(255, 255, 255, 0.03)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: "12px",
                }}
              >
                <div>
                  <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#fff" }}>
                    Commit Configuration to Platform Core
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--text-dim)", marginTop: "2px" }}>
                    Settings are saved to single Firestore document (<code>settings/tech_controls</code>) with zero recurrent read costs.
                  </div>
                </div>

                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    onClick={() => handleCommitTechSettings()}
                    disabled={techSaving}
                    className="btn-primary"
                    style={{ fontSize: "0.85rem", padding: "10px 22px", display: "inline-flex", alignItems: "center", gap: "8px" }}
                  >
                    <Save size={15} />
                    <span>{techSaving ? "Saving to Cloud..." : "Save All Next-Gen Controls"}</span>
                  </button>
                </div>
              </div>
            </div>
  );
}
