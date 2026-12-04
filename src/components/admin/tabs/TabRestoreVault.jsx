import { useState } from "react";
import { Eye, Search, Database, UserCheck } from "lucide-react";
import AdminSubModal from "../AdminSubModal";
import { formatRamDisplay, formatGpuDisplay, formatArchDisplay, formatOsDisplay, getDisplayRom } from "./TabStudents";

function getRecycleItemType(item) {
  if (!item) return "notes";
  const col = (item.collectionName || item.originalCollection || "").toLowerCase();
  const id = String(item.id || item.originalId || "");
  const tl = String(item.typeLabel || "").toLowerCase();

  if (col === "users" || col === "students" || id.startsWith("users_") || tl.includes("student") || tl.includes("user") || item.email || item.rollNumber) {
    return "users";
  }
  if (col === "notices" || id.startsWith("notices_") || tl.includes("notice")) {
    return "notices";
  }
  return "notes";
}

export default function TabRestoreVault(props) {
  const [inspectingStudent, setInspectingStudent] = useState(null);
  const {
    filteredRecycleItems,
    handleBatchPurge,
    handleBatchRestore,
    handlePermanentDeleteAllItems,
    handlePermanentDeleteItem,
    handleRestoreAllItems,
    handleRestoreItem,
    isHalfAdmin,
    recycleBinItems,
    recycleBinLoading,
    recycleFilter,
    recycleSearch,
    selectedRecycleIds,
    setActiveTab,
    setPreviewNoteInAdmin,
    setRecycleFilter,
    setRecycleSearch,
    setSelectedRecycleIds,
    toggleSelectRecycleItem,
  } = props;

  

  return (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px", flexWrap: "wrap", gap: "10px" }}>
                <div>
                  <h3 style={{ fontSize: "1.08rem", fontWeight: 800, color: "#0f172a", margin: 0 }}>
                    Restore Vault (Zero Data Loss Archive)
                  </h3>
                  <p style={{ fontSize: "0.78rem", color: "#334155", fontWeight: 500, margin: "2px 0 0" }}>
                    Safely recover or permanently delete archived study notes, student accounts, and notices.
                  </p>
                </div>

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {selectedRecycleIds.length > 0 && (
                    <>
                      <button
                        onClick={handleBatchRestore}
                        className="btn-primary"
                        style={{ padding: "8px 14px", fontSize: "0.82rem" }}
                      >
                        Restore Selected ({selectedRecycleIds.length})
                      </button>
                      {!isHalfAdmin && (
                        <button
                          onClick={handleBatchPurge}
                          className="btn-danger"
                          style={{ padding: "8px 14px", fontSize: "0.82rem" }}
                        >
                          Purge Selected ({selectedRecycleIds.length})
                        </button>
                      )}
                    </>
                  )}

                  <button
                    onClick={handleRestoreAllItems}
                    className="btn-primary"
                    style={{ padding: "8px 14px", fontSize: "0.82rem" }}
                    disabled={recycleBinItems.length === 0}
                  >
                    ♻️ Restore All Items
                  </button>

                  {!isHalfAdmin && (
                    <>
                      {typeof setActiveTab === "function" && (
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              sessionStorage.setItem("fsm_open_firebase_recovery", "1");
                            } catch (_) {}
                            setActiveTab("database");
                          }}
                          style={{ padding: "8px 14px", fontSize: "0.82rem", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px", background: "#e0f2fe", color: "#0369a1", border: "1.5px solid #38bdf8", borderRadius: "8px", cursor: "pointer" }}
                          title="Open Cluster-Safe Firebase Disaster Recovery Console in Database Studio"
                        >
                          <Database size={14} />
                          <span>Firebase Snapshot Recovery →</span>
                        </button>
                      )}
                      <button
                        onClick={handlePermanentDeleteAllItems}
                        className="btn-danger"
                        style={{ padding: "8px 14px", fontSize: "0.82rem" }}
                        disabled={recycleBinItems.length === 0}
                      >
                        🗑️ Empty Restore Vault
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Filters & Search */}
              <div style={{ display: "flex", gap: "10px", marginBottom: "16px", flexWrap: "wrap" }}>
                <div style={{ position: "relative", minWidth: "260px", flex: 1 }}>
                  <Search size={15} style={{ position: "absolute", left: "10px", top: "50%", transform: "translateY(-50%)", color: "#475569" }} />
                  <input
                    type="text"
                    className="form-input"
                    style={{ padding: "8px 12px 8px 32px", fontSize: "0.82rem", background: "#ffffff", border: "1.5px solid #cbd5e1", color: "#0f172a" }}
                    placeholder="Search deleted documents by title or subject..."
                    value={recycleSearch}
                    onChange={(e) => setRecycleSearch(e.target.value)}
                  />
                </div>

                <div style={{ display: "flex", gap: "6px" }}>
                  {["all", "notes", "users", "notices"].map((f) => {
                    const count = f === "all"
                      ? (recycleBinItems || []).length
                      : (recycleBinItems || []).filter((it) => getRecycleItemType(it) === f).length;
                    const isActive = recycleFilter === f;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setRecycleFilter(f)}
                        style={{
                          padding: "6px 14px",
                          borderRadius: "8px",
                          fontSize: "0.78rem",
                          fontWeight: 800,
                          background: isActive ? "#2563eb" : "#f1f5f9",
                          color: isActive ? "#ffffff" : "#1e293b",
                          border: isActive ? "1.5px solid #1d4ed8" : "1.5px solid #cbd5e1",
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                          boxShadow: isActive ? "0 2px 8px rgba(37, 99, 235, 0.25)" : "none",
                        }}
                      >
                        <span>{f.toUpperCase()}</span>
                        <span
                          style={{
                            fontSize: "0.72rem",
                            padding: "1px 7px",
                            borderRadius: "10px",
                            background: isActive ? "rgba(255, 255, 255, 0.25)" : "#e2e8f0",
                            color: isActive ? "#ffffff" : "#0f172a",
                            fontWeight: 800,
                          }}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recycle Bin Table */}
              <div style={{ background: "rgba(15, 23, 42, 0.4)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-lg)", overflow: "hidden" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem", textAlign: "left" }}>
                  <thead>
                    <tr style={{ background: "rgba(255, 255, 255, 0.03)", borderBottom: "1px solid rgba(255, 255, 255, 0.08)", color: "var(--text-dim)" }}>
                      <th style={{ padding: "12px 16px", width: "40px" }}>
                        <input
                          type="checkbox"
                          checked={filteredRecycleItems.length > 0 && selectedRecycleIds.length === filteredRecycleItems.length}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedRecycleIds(filteredRecycleItems.map((x) => x.id));
                            else setSelectedRecycleIds([]);
                          }}
                        />
                      </th>
                      <th style={{ padding: "12px 16px" }}>TYPE &amp; TITLE</th>
                      <th style={{ padding: "12px 16px" }}>ORIGINAL SUBJECT / INFO</th>
                      <th style={{ padding: "12px 16px" }}>DELETION TIMESTAMP</th>
                      <th style={{ padding: "12px 16px", textAlign: "right" }}>RECOVERY ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recycleBinLoading ? (
                      <tr>
                        <td colSpan={5} style={{ padding: "40px", textAlign: "center", color: "#334155", fontWeight: 500 }}>
                          <div className="spinner" style={{ width: "24px", height: "24px", margin: "0 auto 8px" }} />
                          Loading Restore Vault records...
                        </td>
                      </tr>
                    ) : filteredRecycleItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ padding: "40px", textAlign: "center", color: "#334155", fontWeight: 500 }}>
                          Restore Vault is empty. No deleted records found.
                        </td>
                      </tr>
                    ) : (
                      filteredRecycleItems.map((item) => {
                        const itemType = getRecycleItemType(item);
                        const isNote = itemType === "notes";
                        const isUser = itemType === "users";
                        const isNotice = itemType === "notices";
                        const isSelected = selectedRecycleIds.includes(item.id);

                        const badgeBg = isNote
                          ? "#eef2ff"
                          : isUser
                          ? "#ecfdf5"
                          : "#fffbeb";
                        const badgeBorder = isNote
                          ? "1px solid #c7d2fe"
                          : isUser
                          ? "1px solid #a7f3d0"
                          : "1px solid #fde68a";
                        const badgeColor = isNote
                          ? "#3730a3"
                          : isUser
                          ? "#065f46"
                          : "#92400e";
                        const badgeLabel = isNote
                          ? "NOTE"
                          : isUser
                          ? "STUDENT"
                          : isNotice
                          ? "NOTICE"
                          : "RECORD";

                        const timeStr = item.archivedAt || item.deletedAt;
                        const dateFormatted = timeStr
                          ? new Date(timeStr).toLocaleString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "Recently Archived";

                        return (
                          <tr key={item.id} style={{ borderBottom: "1px solid #f1f5f9", background: isSelected ? "#eff6ff" : "transparent" }}>
                            <td style={{ padding: "12px 16px" }}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectRecycleItem(item.id)}
                              />
                            </td>
                            <td style={{ padding: "12px 16px" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span
                                  style={{
                                    fontSize: "0.68rem",
                                    fontWeight: 800,
                                    padding: "2px 8px",
                                    borderRadius: "4px",
                                    background: badgeBg,
                                    border: badgeBorder,
                                    color: badgeColor,
                                    letterSpacing: "0.5px",
                                  }}
                                >
                                  {badgeLabel}
                                </span>
                                <span style={{ fontWeight: 700, color: "#0f172a" }}>
                                  {item.title || item.name || item.id}
                                </span>
                                {isUser && (item.viewsCount > 0 || item.downloadsCount > 0) && (
                                  <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#0369a1", background: "#eff6ff", border: "1px solid #bae6fd", padding: "1px 6px", borderRadius: "4px" }}>
                                    👁️ {item.viewsCount || 0} • 📥 {item.downloadsCount || 0}
                                  </span>
                                )}
                              </div>
                              {isUser && item.deviceSpecs && (
                                <div style={{ fontSize: "0.69rem", color: "#475569", marginTop: "4px", display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                                  <span>{item.deviceSpecs.isMobile ? "📱" : "💻"} {formatOsDisplay(item.deviceSpecs.os || item.deviceSpecs.deviceName || "Device")}{formatArchDisplay(item.deviceSpecs.architecture) ? ` • ${formatArchDisplay(item.deviceSpecs.architecture)}` : ""}</span>
                                  {item.deviceSpecs.cores && <span>• {item.deviceSpecs.cores}T / {formatRamDisplay(item.deviceSpecs)}</span>}
                                  <span>• 💾 {getDisplayRom(item.deviceSpecs)}</span>
                                  {item.deviceSpecs.gpuRenderer && <span>• 🎮 {formatGpuDisplay(item.deviceSpecs.gpuRenderer)}</span>}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: "12px 16px", color: "#1e293b", fontWeight: 500 }}>
                              <div>{item.subject || item.email || item.branch || "Archived Data"}</div>
                              {isUser && (
                                <div style={{ fontSize: "0.7rem", color: "#475569", marginTop: "3px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                                  {(item.mobile || item.resolvedMobile) && (item.mobile || item.resolvedMobile) !== "N/A" && (
                                    <span>📱 {item.resolvedMobile || item.mobile}</span>
                                  )}
                                  {item.college && item.college !== "N/A" && <span>🏛️ {item.college}</span>}
                                  {(item.course || item.branch || item.year) && (
                                    <span>🎓 {[item.course, item.branch, item.year].filter((x) => x && x !== "N/A").join(" • ")}</span>
                                  )}
                                  {item.lastLocation && <span>📍 {item.lastLocation}</span>}
                                </div>
                              )}
                              {isUser && item.deletionReason && (
                                <div style={{ fontSize: "0.68rem", color: "#b45309", marginTop: "2px", fontWeight: 600 }}>
                                  📌 {item.deletionReason}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: "12px 16px", color: "#475569", fontWeight: 500 }}>
                              {dateFormatted}
                            </td>
                            <td style={{ padding: "12px 16px", textAlign: "right" }}>
                              <div style={{ display: "inline-flex", gap: "6px" }}>
                                {isNote && (
                                  <button
                                    onClick={() => setPreviewNoteInAdmin(item)}
                                    className="btn-icon"
                                    style={{ width: "32px", height: "32px", background: "#eef2ff", color: "#3730a3", border: "1px solid #c7d2fe" }}
                                    title="Preview Document with Mozilla PDF Engine"
                                  >
                                    <Eye size={15} />
                                  </button>
                                )}

                                {isUser && (
                                  <button
                                    type="button"
                                    onClick={() => setInspectingStudent(item)}
                                    className="btn-icon"
                                    style={{ width: "32px", height: "32px", background: "#ecfdf5", color: "#065f46", border: "1px solid #a7f3d0" }}
                                    title="Inspect Complete Purged Student Dossier (Hardware, Views & Downloads)"
                                  >
                                    <Eye size={15} />
                                  </button>
                                )}

                                <button
                                  onClick={() => handleRestoreItem(item.id)}
                                  className="btn-primary"
                                  style={{ padding: "6px 12px", fontSize: "0.78rem" }}
                                  title="Restore to Live Database"
                                >
                                  ♻️ Restore
                                </button>

                                {!isHalfAdmin && (
                                  <button
                                    onClick={() => handlePermanentDeleteItem(item.id)}
                                    className="btn-danger"
                                    style={{ padding: "6px 10px", fontSize: "0.78rem" }}
                                    title="Purge Forever"
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* 📦 Archived / Purged Student Forensic Dossier Modal */}
              <AdminSubModal
                isOpen={Boolean(inspectingStudent)}
                onClose={() => setInspectingStudent(null)}
                title={inspectingStudent ? `Purged Student Dossier: ${inspectingStudent.title || inspectingStudent.name || "Student"}` : "Purged Student Dossier"}
                subtitle={inspectingStudent?.email || ""}
                icon={UserCheck}
                accentColor="#059669"
                maxWidth="660px"
                zIndex={1250}
              >
                {inspectingStudent && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", fontSize: "0.8rem" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "10px", padding: "12px" }}>
                      <div>
                        <div style={{ fontSize: "0.66rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Mobile &amp; Security</div>
                        <div style={{ fontWeight: 700, color: "#0284c7", marginTop: "2px" }}>📱 {inspectingStudent.resolvedMobile || inspectingStudent.mobile || "N/A"}</div>
                        <div style={{ fontSize: "0.7rem", color: "#475569" }}>
                          🔐 {(inspectingStudent.authProvider || "email").toUpperCase()} • 🗝️ {inspectingStudent.passkeysCount || 0} Passkey(s) • {inspectingStudent.canDownloadNotes ? "🔓 Download Granted" : "Policy Standard"}
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: "0.66rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Academic Profile</div>
                        <div style={{ fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>🏛️ {inspectingStudent.college || "N/A"}</div>
                        <div style={{ fontSize: "0.7rem", color: "#475569" }}>
                          {[inspectingStudent.course, inspectingStudent.branch, inspectingStudent.year, inspectingStudent.semester, inspectingStudent.rollNumber && inspectingStudent.rollNumber !== "N/A" ? `Roll: ${inspectingStudent.rollNumber}` : ""].filter(Boolean).join(" • ") || "Not Specified"}
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: "0.66rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Purge / Archive Audit</div>
                        <div style={{ fontWeight: 700, color: "#b45309", marginTop: "2px" }}>📌 {inspectingStudent.deletionReason || "Archived Account"}</div>
                        <div style={{ fontSize: "0.7rem", color: "#475569" }}>By: {inspectingStudent.archivedBy || "System"}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: "0.66rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Network &amp; Location</div>
                        <div style={{ fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>🌐 {inspectingStudent.lastIp || inspectingStudent.deviceSpecs?.ip || "N/A"}</div>
                        <div style={{ fontSize: "0.7rem", color: "#475569" }}>📍 {inspectingStudent.lastLocation || inspectingStudent.deviceSpecs?.location || "India"}{inspectingStudent.deviceSpecs?.isp ? ` • ${inspectingStudent.deviceSpecs.isp}` : ""}</div>
                      </div>
                    </div>

                    {inspectingStudent.deviceSpecs && (
                      <div style={{ background: "#ffffff", border: "1px solid #cbd5e1", borderRadius: "10px", padding: "12px" }}>
                        <div style={{ fontSize: "0.68rem", color: "#475569", fontWeight: 800, textTransform: "uppercase", marginBottom: "6px" }}>
                          💻 Last Captured Hardware Telemetry
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", fontSize: "0.75rem" }}>
                          <div><strong>Device &amp; OS:</strong> {formatOsDisplay(inspectingStudent.deviceSpecs.deviceName || inspectingStudent.deviceSpecs.os || "Device")}</div>
                          <div><strong>CPU &amp; RAM:</strong> {inspectingStudent.deviceSpecs.cores ? `${inspectingStudent.deviceSpecs.cores}T • ` : ""}{formatRamDisplay(inspectingStudent.deviceSpecs)} {formatArchDisplay(inspectingStudent.deviceSpecs.architecture)}</div>
                          <div><strong>🎮 GPU:</strong> {formatGpuDisplay(inspectingStudent.deviceSpecs.gpuRenderer) || "Standard Renderer"}</div>
                          <div><strong>💾 Storage:</strong> {getDisplayRom(inspectingStudent.deviceSpecs)}{inspectingStudent.deviceSpecs.browserQuotaGB > 0 ? ` (Quota: ${inspectingStudent.deviceSpecs.browserQuotaGB} GB)` : ""}</div>
                        </div>
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                      <div style={{ background: "#eff6ff", border: "1px solid #bae6fd", borderRadius: "10px", padding: "10px", maxHeight: "180px", overflowY: "auto" }}>
                        <div style={{ fontWeight: 800, color: "#0369a1", marginBottom: "6px" }}>
                          👁️ Viewed / Read Notes ({inspectingStudent.viewsCount || inspectingStudent.viewedNotes?.length || 0})
                        </div>
                        {Array.isArray(inspectingStudent.viewedNotes) && inspectingStudent.viewedNotes.length > 0 ? (
                          inspectingStudent.viewedNotes.slice(0, 12).map((vn, i) => (
                            <div key={i} style={{ fontSize: "0.72rem", color: "#0f172a", marginBottom: "3px" }}>
                              • {vn.title || "Note"} {vn.subject ? `(${vn.subject})` : ""}
                            </div>
                          ))
                        ) : (
                          <div style={{ fontSize: "0.72rem", color: "#64748b" }}>No note views recorded before purge.</div>
                        )}
                      </div>

                      <div style={{ background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: "10px", padding: "10px", maxHeight: "180px", overflowY: "auto" }}>
                        <div style={{ fontWeight: 800, color: "#047857", marginBottom: "6px" }}>
                          📥 Downloaded Notes ({inspectingStudent.downloadsCount || inspectingStudent.downloadedNotes?.length || 0})
                        </div>
                        {Array.isArray(inspectingStudent.downloadedNotes) && inspectingStudent.downloadedNotes.length > 0 ? (
                          inspectingStudent.downloadedNotes.slice(0, 12).map((dn, i) => (
                            <div key={i} style={{ fontSize: "0.72rem", color: "#0f172a", marginBottom: "3px" }}>
                              • {dn.title || "Note"} {dn.subject ? `(${dn.subject})` : ""}
                            </div>
                          ))
                        ) : (
                          <div style={{ fontSize: "0.72rem", color: "#64748b" }}>No downloads recorded before purge.</div>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "8px", borderTop: "1px solid #e2e8f0" }}>
                      <button
                        type="button"
                        onClick={() => {
                          const targetId = inspectingStudent.id;
                          setInspectingStudent(null);
                          handleRestoreItem(targetId);
                        }}
                        className="btn-primary"
                        style={{ padding: "7px 14px", fontSize: "0.8rem" }}
                      >
                        ♻️ Restore Student Account
                      </button>
                      <button
                        type="button"
                        onClick={() => setInspectingStudent(null)}
                        className="btn-secondary"
                        style={{ padding: "7px 14px", fontSize: "0.8rem" }}
                      >
                        Close
                      </button>
                    </div>
                  </div>
                )}
              </AdminSubModal>
            </div>
  );
}
