import React, { useState, useEffect, useCallback } from "react";
import {
  BarChart3,
  SearchX,
  Flame,
  AlertTriangle,
  RefreshCw,
  UploadCloud,
  CheckCircle2,
  Trash2,
  Eye,
  Download,
  TrendingUp,
  Layers,
  Clock,
  QrCode,
  ArrowUpRight,
} from "lucide-react";
import { api } from "../../../api";
import { formatFileSize } from "../../../utils/formatUtils";

function formatShortDate(iso) {
  if (!iso) return "Just now";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "Recently";
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export default function TabAnalytics({
  onOpenUploadWithPrefill,
  setPreviewNoteInAdmin,
  notes: vaultNotes = [],
  setActiveTab,
}) {
  const [insights, setInsights] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deadDays, setDeadDays] = useState(14);
  const [activeSubTab, setActiveSubTab] = useState("demand"); // "demand" | "popular" | "dead"
  const [busyKey, setBusyKey] = useState("");

  const loadAnalytics = useCallback(async (daysVal = deadDays) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.getNotesAnalyticsInsights(daysVal, 25);
      if (res && res.success) {
        setInsights(res);
      } else {
        setError(res?.message || "Failed to load catalog analytics.");
      }
    } catch (err) {
      setError(err.message || "Unable to fetch analytics from server.");
    } finally {
      setLoading(false);
    }
  }, [deadDays]);

  useEffect(() => {
    loadAnalytics(deadDays);
  }, [deadDays, loadAnalytics]);

  const handleResolveKeyword = async (item) => {
    if (!item?.queryKey) return;
    setBusyKey(item.queryKey);
    try {
      await api.clearZeroResultQuery(item.queryKey);
      setInsights((prev) => {
        if (!prev) return prev;
        const nextList = (prev.zeroResultSearches || []).filter((x) => x.queryKey !== item.queryKey);
        return {
          ...prev,
          zeroResultSearches: nextList,
          summary: {
            ...prev.summary,
            uniqueZeroKeywords: nextList.length,
            totalZeroResultSearches: nextList.reduce((s, x) => s + (Number(x.count) || 0), 0),
          },
        };
      });
    } catch (err) {
      alert(err.message || "Failed to clear keyword");
    } finally {
      setBusyKey("");
    }
  };

  const handleClearAllKeywords = async () => {
    if (!window.confirm("Clear all recorded 0-result search keywords?")) return;
    setBusyKey("__ALL__");
    try {
      await api.clearAllZeroResultQueries();
      setInsights((prev) =>
        prev
          ? {
              ...prev,
              zeroResultSearches: [],
              summary: { ...prev.summary, uniqueZeroKeywords: 0, totalZeroResultSearches: 0 },
            }
          : prev
      );
    } catch (err) {
      alert(err.message || "Failed to clear search demand logs");
    } finally {
      setBusyKey("");
    }
  };

  const handleUploadForKeyword = (item) => {
    const cleanBranch = item?.branch && item.branch !== "All" ? item.branch : "";
    if (typeof onOpenUploadWithPrefill === "function") {
      onOpenUploadWithPrefill({
        title: item?.query || "",
        subject: item?.query || "",
        branch: cleanBranch,
      });
    }
  };

  const handleClearPdfReferrals = async () => {
    if (!window.confirm("Reset all PDF QR & Back-Link referral counters?")) return;
    setBusyKey("__PDF_REF__");
    try {
      await api.clearPdfReferralStats();
      setInsights((prev) =>
        prev
          ? {
              ...prev,
              summary: { ...prev.summary, totalPdfReferralVisits: 0 },
              pdfReferrals: {
                totalVisits: 0,
                pdf_qr: 0,
                pdf_mid: 0,
                pdf_cover: 0,
                pdf_back: 0,
                pdf_other: 0,
                topNotes: [],
                updatedAt: new Date().toISOString(),
              },
            }
          : prev
      );
    } catch (err) {
      alert(err.message || "Failed to clear PDF referral stats");
    } finally {
      setBusyKey("");
    }
  };

  const handlePreviewNoteById = (noteSummary) => {
    if (!noteSummary || typeof setPreviewNoteInAdmin !== "function") return;
    const fullNote = (vaultNotes || []).find((n) => n.id === noteSummary.id) || noteSummary;
    setPreviewNoteInAdmin(fullNote);
  };

  const summary = insights?.summary || {
    totalNotes: vaultNotes.length || 0,
    totalViews: 0,
    totalDownloads: 0,
    deadNotesCount: 0,
    uniqueZeroKeywords: 0,
    totalZeroResultSearches: 0,
    totalPdfReferralVisits: 0,
  };
  const pdfReferrals = insights?.pdfReferrals || {
    totalVisits: 0,
    pdf_qr: 0,
    pdf_mid: 0,
    pdf_cover: 0,
    pdf_back: 0,
    pdf_other: 0,
    topNotes: [],
    updatedAt: null,
  };

  const zeroSearches = insights?.zeroResultSearches || [];
  const mostViewed = insights?.mostViewed || [];
  const mostDownloaded = insights?.mostDownloaded || [];
  const deadNotes = insights?.deadNotes || [];
  const branchStats = insights?.branchStats || [];

  const maxBranchScore = Math.max(
    1,
    ...branchStats.map((b) => (b.views || 0) + (b.downloads || 0) * 2)
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", color: "#0f172a" }}>
      {/* Header Toolbar */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          padding: "16px 18px",
          background: "#f8fafc",
          border: "1px solid #e2e8f0",
          borderRadius: "14px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <div
            style={{
              width: "42px",
              height: "42px",
              borderRadius: "12px",
              background: "#eef2ff",
              color: "#4338ca",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1px solid #c7d2fe",
            }}
          >
            <BarChart3 size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.02rem", fontWeight: 800, color: "#0f172a" }}>
              Notes Demand &amp; Usage Analytics Studio
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: "0.78rem", color: "#475569" }}>
              Live student demand gaps (0-result searches), top performing notes &amp; stale catalog audit
            </p>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              fontSize: "0.78rem",
              fontWeight: 600,
              color: "#334155",
              background: "#ffffff",
              padding: "6px 10px",
              borderRadius: "8px",
              border: "1px solid #cbd5e1",
            }}
          >
            Dead threshold:
            <select
              value={deadDays}
              onChange={(e) => setDeadDays(Number(e.target.value) || 14)}
              style={{
                border: "none",
                background: "transparent",
                fontWeight: 700,
                color: "#0f172a",
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value={7}>7+ Days</option>
              <option value={14}>14+ Days</option>
              <option value={30}>30+ Days</option>
              <option value={60}>60+ Days</option>
            </select>
          </label>

          {typeof onOpenUploadWithPrefill === "function" && (
            <button
              type="button"
              onClick={() => onOpenUploadWithPrefill({})}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: "7px 13px",
                borderRadius: "9px",
                border: "none",
                background: "linear-gradient(135deg, #4f46e5, #0ea5e9)",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              <UploadCloud size={15} /> Bulk Upload Notes
            </button>
          )}

          <button
            type="button"
            onClick={() => loadAnalytics(deadDays)}
            disabled={loading}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "7px 12px",
              borderRadius: "9px",
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#0f172a",
              fontWeight: 700,
              fontSize: "0.8rem",
              cursor: loading ? "wait" : "pointer",
            }}
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
          gap: "12px",
        }}
      >
        <div style={{ padding: "14px 16px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 700, color: "#64748b" }}>
            <span>CATALOG VIEWS</span>
            <Eye size={15} color="#0284c7" />
          </div>
          <div style={{ marginTop: "6px", fontSize: "1.45rem", fontWeight: 900, color: "#0f172a" }}>
            {Number(summary.totalViews || 0).toLocaleString()}
          </div>
          <div style={{ marginTop: "2px", fontSize: "0.74rem", color: "#475569" }}>
            Across {Number(summary.totalNotes || 0).toLocaleString()} active study notes
          </div>
        </div>

        <div style={{ padding: "14px 16px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 700, color: "#64748b" }}>
            <span>TOTAL DOWNLOADS</span>
            <Download size={15} color="#059669" />
          </div>
          <div style={{ marginTop: "6px", fontSize: "1.45rem", fontWeight: 900, color: "#0f172a" }}>
            {Number(summary.totalDownloads || 0).toLocaleString()}
          </div>
          <div style={{ marginTop: "2px", fontSize: "0.74rem", color: "#047857", fontWeight: 600 }}>
            {summary.totalViews > 0
              ? `${Math.min(100, Math.round((summary.totalDownloads / summary.totalViews) * 100))}% view-to-download`
              : "Tracking live downloads"}
          </div>
        </div>

        <div
          onClick={() => setActiveSubTab("demand")}
          style={{
            padding: "14px 16px",
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: "12px",
            cursor: "pointer",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 700, color: "#b45309" }}>
            <span>0-RESULT SEARCHES</span>
            <SearchX size={15} color="#d97706" />
          </div>
          <div style={{ marginTop: "6px", fontSize: "1.45rem", fontWeight: 900, color: "#78350f" }}>
            {Number(summary.uniqueZeroKeywords || 0).toLocaleString()} keywords
          </div>
          <div style={{ marginTop: "2px", fontSize: "0.74rem", color: "#92400e", fontWeight: 600 }}>
            {Number(summary.totalZeroResultSearches || 0).toLocaleString()} unmet student searches
          </div>
        </div>

        <div
          onClick={() => setActiveSubTab("dead")}
          style={{
            padding: "14px 16px",
            background: "#fff1f2",
            border: "1px solid #fecdd3",
            borderRadius: "12px",
            cursor: "pointer",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 700, color: "#be123c" }}>
            <span>DEAD NOTES ({deadDays}D+)</span>
            <AlertTriangle size={15} color="#e11d48" />
          </div>
          <div style={{ marginTop: "6px", fontSize: "1.45rem", fontWeight: 900, color: "#881337" }}>
            {Number(summary.deadNotesCount || 0).toLocaleString()}
          </div>
          <div style={{ marginTop: "2px", fontSize: "0.74rem", color: "#9f1239", fontWeight: 600 }}>
            0 downloads &amp; &le;1 view after {deadDays} days
          </div>
        </div>

        <div
          onClick={() => setActiveSubTab("pdf")}
          style={{
            padding: "14px 16px",
            background: "#eef2ff",
            border: "1px solid #c7d2fe",
            borderRadius: "12px",
            cursor: "pointer",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 700, color: "#4338ca" }}>
            <span>PDF BACK-LINKS</span>
            <QrCode size={15} color="#4f46e5" />
          </div>
          <div style={{ marginTop: "6px", fontSize: "1.45rem", fontWeight: 900, color: "#312e81" }}>
            {Number(summary.totalPdfReferralVisits ?? pdfReferrals.totalVisits ?? 0).toLocaleString()}
          </div>
          <div style={{ marginTop: "2px", fontSize: "0.74rem", color: "#3730a3", fontWeight: 600 }}>
            {Number(pdfReferrals.pdf_qr || 0)} QR scans &bull; {Number((pdfReferrals.pdf_mid || 0) + (pdfReferrals.pdf_cover || 0) + (pdfReferrals.pdf_back || 0))} link clicks
          </div>
        </div>
      </div>

      {error && (
        <div style={{ padding: "12px 14px", borderRadius: "10px", background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: "0.84rem", fontWeight: 600 }}>
          {error}
        </div>
      )}

      {/* Sub-Navigation Pills */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", borderBottom: "1px solid #e2e8f0", paddingBottom: "10px" }}>
        {[
          { id: "demand", label: `🔍 Missing Demand (${zeroSearches.length})`, icon: SearchX },
          { id: "popular", label: "🔥 Most Viewed & Downloaded", icon: Flame },
          { id: "dead", label: `💤 Dead Notes (${deadNotes.length})`, icon: Clock },
          { id: "pdf", label: `📲 PDF QR & Links (${Number(pdfReferrals.totalVisits || 0)})`, icon: QrCode },
        ].map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              style={{
                padding: "8px 14px",
                borderRadius: "999px",
                fontSize: "0.82rem",
                fontWeight: 700,
                cursor: "pointer",
                border: active ? "1px solid #4338ca" : "1px solid #cbd5e1",
                background: active ? "#4338ca" : "#ffffff",
                color: active ? "#ffffff" : "#334155",
                transition: "all 0.15s ease",
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* SECTION 1: ZERO-RESULT SEARCH DEMAND */}
      {activeSubTab === "demand" && (
        <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "14px", padding: "16px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px", marginBottom: "14px" }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "#0f172a" }}>
                Students Searched These Keywords — 0 Notes Found
              </h4>
              <p style={{ margin: "3px 0 0", fontSize: "0.76rem", color: "#475569" }}>
                Upload notes matching the highest-demand keywords directly from here to turn 0-result searches into downloads.
              </p>
            </div>
            {zeroSearches.length > 0 && (
              <button
                type="button"
                disabled={busyKey === "__ALL__"}
                onClick={handleClearAllKeywords}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "6px 11px",
                  borderRadius: "8px",
                  border: "1px solid #fca5a5",
                  background: "#fef2f2",
                  color: "#b91c1c",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                <Trash2 size={13} /> Clear All Demand Logs
              </button>
            )}
          </div>

          {loading && !insights ? (
            <div style={{ padding: "28px", textAlign: "center", color: "#64748b", fontSize: "0.86rem" }}>
              Loading missing search analytics...
            </div>
          ) : zeroSearches.length === 0 ? (
            <div style={{ padding: "32px 16px", textAlign: "center", background: "#f8fafc", borderRadius: "12px", border: "1px dashed #cbd5e1" }}>
              <CheckCircle2 size={28} color="#10b981" style={{ marginBottom: "8px" }} />
              <div style={{ fontWeight: 800, color: "#0f172a", fontSize: "0.92rem" }}>
                No Unmet Search Gaps Right Now!
              </div>
              <div style={{ color: "#64748b", fontSize: "0.8rem", marginTop: "4px" }}>
                Whenever a student searches for a topic missing from your catalog, it appears here automatically ranked by demand.
              </div>
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ background: "#f8fafc", color: "#475569", textAlign: "left", borderBottom: "1px solid #e2e8f0" }}>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Searched Keyword</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Demand Count</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Filter Context</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Last Searched</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800, textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {zeroSearches.map((item) => (
                    <tr key={item.queryKey} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "10px", fontWeight: 700, color: "#0f172a" }}>
                        “{item.query}”
                      </td>
                      <td style={{ padding: "10px" }}>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            padding: "3px 9px",
                            borderRadius: "999px",
                            background: item.count >= 5 ? "#fef2f2" : "#fef3c7",
                            color: item.count >= 5 ? "#b91c1c" : "#92400e",
                            fontWeight: 800,
                            fontSize: "0.75rem",
                            border: item.count >= 5 ? "1px solid #fecaca" : "1px solid #fde68a",
                          }}
                        >
                          <TrendingUp size={12} /> {item.count} searches
                        </span>
                      </td>
                      <td style={{ padding: "10px", color: "#475569", fontSize: "0.76rem" }}>
                        {[item.branch, item.course, item.year].filter((v) => v && v !== "All" && v !== "All Courses" && v !== "All Years").join(" • ") || "All Branches"}
                      </td>
                      <td style={{ padding: "10px", color: "#64748b", fontSize: "0.76rem" }}>
                        {formatShortDate(item.lastSearchedAt)}
                      </td>
                      <td style={{ padding: "10px", textAlign: "right" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          {typeof onOpenUploadWithPrefill === "function" && (
                            <button
                              type="button"
                              onClick={() => handleUploadForKeyword(item)}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                padding: "5px 10px",
                                borderRadius: "7px",
                                border: "none",
                                background: "#4f46e5",
                                color: "#ffffff",
                                fontWeight: 700,
                                fontSize: "0.74rem",
                                cursor: "pointer",
                              }}
                            >
                              <UploadCloud size={12} /> Upload This Note
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyKey === item.queryKey}
                            onClick={() => handleResolveKeyword(item)}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              padding: "5px 9px",
                              borderRadius: "7px",
                              border: "1px solid #cbd5e1",
                              background: "#ffffff",
                              color: "#334155",
                              fontWeight: 700,
                              fontSize: "0.74rem",
                              cursor: "pointer",
                            }}
                          >
                            <CheckCircle2 size={12} color="#10b981" /> Resolve
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: MOST VIEWED & DOWNLOADED + BRANCH ENGAGEMENT */}
      {activeSubTab === "popular" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "14px" }}>
            {/* Top Viewed */}
            <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "14px", padding: "16px" }}>
              <h4 style={{ margin: "0 0 12px", display: "flex", alignItems: "center", gap: "6px", fontSize: "0.92rem", fontWeight: 800, color: "#0f172a" }}>
                <Eye size={16} color="#0284c7" /> Top Viewed Notes
              </h4>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {mostViewed.length === 0 ? (
                  <div style={{ fontSize: "0.82rem", color: "#64748b" }}>No views recorded yet.</div>
                ) : (
                  mostViewed.slice(0, 12).map((n, idx) => (
                    <div
                      key={n.id}
                      onClick={() => handlePreviewNoteById(n)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "10px",
                        padding: "9px 11px",
                        borderRadius: "10px",
                        background: "#f8fafc",
                        border: "1px solid #e2e8f0",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          <span style={{ color: "#4f46e5", marginRight: "6px" }}>#{idx + 1}</span>
                          {n.title}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "2px" }}>
                          {n.branch} • {n.subject}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, fontSize: "0.75rem", fontWeight: 800 }}>
                        <span style={{ color: "#0284c7" }}>{n.viewsCount} views</span>
                        <span style={{ color: "#059669" }}>{n.downloadsCount} dl</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Top Downloaded */}
            <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "14px", padding: "16px" }}>
              <h4 style={{ margin: "0 0 12px", display: "flex", alignItems: "center", gap: "6px", fontSize: "0.92rem", fontWeight: 800, color: "#0f172a" }}>
                <Download size={16} color="#059669" /> Most Downloaded Notes
              </h4>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {mostDownloaded.length === 0 ? (
                  <div style={{ fontSize: "0.82rem", color: "#64748b" }}>No downloads recorded yet.</div>
                ) : (
                  mostDownloaded.slice(0, 12).map((n, idx) => (
                    <div
                      key={n.id}
                      onClick={() => handlePreviewNoteById(n)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "10px",
                        padding: "9px 11px",
                        borderRadius: "10px",
                        background: "#f8fafc",
                        border: "1px solid #e2e8f0",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          <span style={{ color: "#059669", marginRight: "6px" }}>#{idx + 1}</span>
                          {n.title}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "2px" }}>
                          {n.branch} • {n.subject}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, fontSize: "0.75rem", fontWeight: 800 }}>
                        <span style={{ color: "#059669" }}>{n.downloadsCount} dl</span>
                        <span style={{ color: "#64748b" }}>{n.viewsCount} views</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Branch Traffic Distribution */}
          {branchStats.length > 0 && (
            <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "14px", padding: "16px" }}>
              <h4 style={{ margin: "0 0 12px", display: "flex", alignItems: "center", gap: "6px", fontSize: "0.92rem", fontWeight: 800, color: "#0f172a" }}>
                <Layers size={16} color="#7c3aed" /> Branch Traffic &amp; Catalog Share
              </h4>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: "10px" }}>
                {branchStats.slice(0, 12).map((b) => {
                  const score = (b.views || 0) + (b.downloads || 0) * 2;
                  const pct = Math.max(4, Math.round((score / maxBranchScore) * 100));
                  return (
                    <div key={b.branch} style={{ padding: "10px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", fontWeight: 700, color: "#0f172a" }}>
                        <span>{b.branch}</span>
                        <span style={{ color: "#4f46e5" }}>{b.notesCount} notes</span>
                      </div>
                      <div style={{ height: "6px", background: "#e2e8f0", borderRadius: "999px", overflow: "hidden", margin: "7px 0 5px" }}>
                        <div style={{ width: `${pct}%`, height: "100%", background: "linear-gradient(90deg, #4f46e5, #0ea5e9)", borderRadius: "999px" }} />
                      </div>
                      <div style={{ fontSize: "0.72rem", color: "#475569" }}>
                        {Number(b.views || 0).toLocaleString()} views • {Number(b.downloads || 0).toLocaleString()} downloads
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: DEAD NOTES INSPECTOR */}
      {activeSubTab === "dead" && (
        <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "14px", padding: "16px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px", marginBottom: "12px" }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "#0f172a" }}>
                Dead &amp; Low-Engagement Notes ({deadDays}+ Days Old, 0 Downloads, &le;1 View)
              </h4>
              <p style={{ margin: "3px 0 0", fontSize: "0.76rem", color: "#475569" }}>
                Notes with missing titles/tags or wrong branch often end up here — preview or rename them in Notes Vault to boost discovery.
              </p>
            </div>
            {typeof setActiveTab === "function" && (
              <button
                type="button"
                onClick={() => setActiveTab("notes")}
                style={{
                  padding: "6px 12px",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#0f172a",
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Open Notes Vault &rarr;
              </button>
            )}
          </div>

          {deadNotes.length === 0 ? (
            <div style={{ padding: "28px 16px", textAlign: "center", background: "#f0fdf4", borderRadius: "12px", border: "1px solid #bbf7d0" }}>
              <CheckCircle2 size={26} color="#16a34a" style={{ marginBottom: "6px" }} />
              <div style={{ fontWeight: 800, color: "#14532d", fontSize: "0.9rem" }}>
                Zero Dead Notes at {deadDays}+ Days Threshold!
              </div>
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8rem" }}>
                <thead>
                  <tr style={{ background: "#f8fafc", color: "#475569", textAlign: "left", borderBottom: "1px solid #e2e8f0" }}>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Note Title &amp; Subject</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Branch / Year</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Age</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800 }}>Stats</th>
                    <th style={{ padding: "9px 10px", fontWeight: 800, textAlign: "right" }}>Preview</th>
                  </tr>
                </thead>
                <tbody>
                  {deadNotes.map((n) => (
                    <tr key={n.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "9px 10px" }}>
                        <div style={{ fontWeight: 700, color: "#0f172a" }}>{n.title}</div>
                        <div style={{ fontSize: "0.72rem", color: "#64748b" }}>
                          {n.subject} • {formatFileSize(n.fileSize || 0)}
                        </div>
                      </td>
                      <td style={{ padding: "9px 10px", color: "#475569", fontSize: "0.76rem" }}>
                        {n.branch} • {n.year}
                      </td>
                      <td style={{ padding: "9px 10px", color: "#be123c", fontWeight: 700, fontSize: "0.76rem" }}>
                        {n.ageDays}d old
                      </td>
                      <td style={{ padding: "9px 10px", color: "#64748b", fontSize: "0.76rem" }}>
                        {n.viewsCount} views / {n.downloadsCount} dl
                      </td>
                      <td style={{ padding: "9px 10px", textAlign: "right" }}>
                        <button
                          type="button"
                          onClick={() => handlePreviewNoteById(n)}
                          style={{
                            padding: "5px 10px",
                            borderRadius: "7px",
                            border: "1px solid #cbd5e1",
                            background: "#ffffff",
                            color: "#0f172a",
                            fontWeight: 700,
                            fontSize: "0.74rem",
                            cursor: "pointer",
                          }}
                        >
                          Preview PDF
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: PDF QR & LINK BACK-TRAFFIC */}
      {activeSubTab === "pdf" && (
        <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "14px", padding: "16px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px", marginBottom: "14px" }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "#0f172a" }}>
                Downloaded PDF Back-Traffic (?src=pdf_qr / ?src=pdf_mid / Covers)
              </h4>
              <p style={{ margin: "3px 0 0", fontSize: "0.76rem", color: "#475569" }}>
                Tracks how many students return to your portal by scanning PDF QR codes or clicking links inside middle and cover pages.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClearPdfReferrals}
              disabled={busyKey === "__PDF_REF__" || !pdfReferrals.totalVisits}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                padding: "6px 12px",
                borderRadius: "8px",
                border: "1px solid #fecaca",
                background: "#fff1f2",
                color: "#b91c1c",
                fontWeight: 700,
                fontSize: "0.76rem",
                cursor: busyKey === "__PDF_REF__" || !pdfReferrals.totalVisits ? "not-allowed" : "pointer",
                opacity: !pdfReferrals.totalVisits ? 0.55 : 1,
              }}
            >
              <Trash2 size={13} /> Reset PDF Stats
            </button>
          </div>

          {/* Source Breakdown Cards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: "10px", marginBottom: "16px" }}>
            {[
              { key: "pdf_qr", label: "QR Code Scans", hint: "?src=pdf_qr", count: pdfReferrals.pdf_qr || 0, accent: "#4f46e5", bg: "#eef2ff" },
              { key: "pdf_mid", label: "Middle Page Links", hint: "?src=pdf_mid", count: pdfReferrals.pdf_mid || 0, accent: "#0284c7", bg: "#f0f9ff" },
              { key: "pdf_cover", label: "Front Cover Links", hint: "?src=pdf_cover", count: pdfReferrals.pdf_cover || 0, accent: "#059669", bg: "#ecfdf5" },
              { key: "pdf_back", label: "Back Cover Links", hint: "?src=pdf_back", count: pdfReferrals.pdf_back || 0, accent: "#7c3aed", bg: "#f5f3ff" },
            ].map((item) => {
              const total = Math.max(1, Number(pdfReferrals.totalVisits || 0));
              const pct = pdfReferrals.totalVisits ? Math.round((item.count / total) * 100) : 0;
              return (
                <div key={item.key} style={{ padding: "12px", borderRadius: "10px", background: item.bg, border: "1px solid #e2e8f0" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.72rem", fontWeight: 700, color: "#334155" }}>
                    <span>{item.label}</span>
                    <ArrowUpRight size={13} color={item.accent} />
                  </div>
                  <div style={{ marginTop: "4px", fontSize: "1.25rem", fontWeight: 900, color: "#0f172a" }}>
                    {Number(item.count).toLocaleString()}
                  </div>
                  <div style={{ marginTop: "6px", height: "5px", borderRadius: "999px", background: "rgba(15,23,42,0.08)", overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: item.accent, borderRadius: "999px" }} />
                  </div>
                  <div style={{ marginTop: "4px", fontSize: "0.68rem", color: "#475569", fontWeight: 600 }}>
                    <code>{item.hint}</code> &bull; {pct}%
                  </div>
                </div>
              );
            })}
          </div>

          {/* Top Returning Notes Table */}
          {(!pdfReferrals.topNotes || pdfReferrals.topNotes.length === 0) ? (
            <div style={{ padding: "26px 16px", textAlign: "center", color: "#64748b", background: "#f8fafc", borderRadius: "10px", border: "1px dashed #cbd5e1", fontSize: "0.84rem" }}>
              No PDF referral return visits recorded yet. Scans &amp; link taps from downloaded PDFs (<code>?src=pdf_qr</code>, <code>?src=pdf_mid</code>, <code>?src=pdf_cover</code>, <code>?src=pdf_back</code>) will appear here automatically.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid #e2e8f0", textAlign: "left", color: "#64748b", fontSize: "0.72rem", textTransform: "uppercase" }}>
                    <th style={{ padding: "8px 10px" }}>Study Note / Destination</th>
                    <th style={{ padding: "8px 10px" }}>QR Scans</th>
                    <th style={{ padding: "8px 10px" }}>Clickable Links</th>
                    <th style={{ padding: "8px 10px" }}>Total Visits</th>
                    <th style={{ padding: "8px 10px" }}>Last Return</th>
                    <th style={{ padding: "8px 10px", textAlign: "right" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pdfReferrals.topNotes.map((row) => (
                    <tr key={row.noteId || "__portal"} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "9px 10px", fontWeight: 700, color: "#0f172a" }}>
                        {row.title || (row.noteId ? `Note #${row.noteId}` : "Main Portal Homepage")}
                        {row.noteId && (
                          <div style={{ fontSize: "0.7rem", color: "#64748b", fontWeight: 500 }}>
                            ID: {row.noteId}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "9px 10px", fontWeight: 700, color: "#4338ca" }}>{Number(row.qrScans || 0).toLocaleString()}</td>
                      <td style={{ padding: "9px 10px", fontWeight: 700, color: "#0284c7" }}>{Number(row.midClicks || 0).toLocaleString()}</td>
                      <td style={{ padding: "9px 10px", fontWeight: 800, color: "#0f172a" }}>{Number(row.clicks || 0).toLocaleString()}</td>
                      <td style={{ padding: "9px 10px", color: "#64748b", fontSize: "0.76rem" }}>{formatShortDate(row.lastVisitedAt)}</td>
                      <td style={{ padding: "9px 10px", textAlign: "right" }}>
                        {row.noteId && row.noteId !== "__portal" ? (
                          <button
                            type="button"
                            onClick={() => handlePreviewNoteById({ id: row.noteId, title: row.title })}
                            style={{
                              padding: "5px 10px",
                              borderRadius: "7px",
                              border: "1px solid #cbd5e1",
                              background: "#ffffff",
                              color: "#0f172a",
                              fontWeight: 700,
                              fontSize: "0.74rem",
                              cursor: "pointer",
                            }}
                          >
                            Preview PDF
                          </button>
                        ) : (
                          <span style={{ fontSize: "0.72rem", color: "#94a3b8" }}>Portal Root</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
