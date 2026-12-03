import { useState, useEffect, useRef } from "react";
import {
  X,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Activity,
  ChevronDown,
  Plus,
  BookOpen,
  Trash2,
  Files,
  Wand2,
  Loader2,
} from "lucide-react";
import { api } from "../api";
import { formatFileSize, formatMB, sanitizeNoteTitle } from "../utils/formatUtils";
import { calculateHardwareHash, compressPdfClient } from "../utils/clientCompressor";
import { saveToClientOfflineStorage } from "../utils/cdnFailover";
import { detectPdfMetadataSmart } from "../utils/pdfMetadataDetector";

const DEFAULT_BRANCH_OPTIONS = [
  "CSE",
  "IT",
  "AIML",
  "ECE",
  "EE",
  "ME",
  "CE",
  "Civil",
  "1st Year",
  "General",
];

const COURSE_OPTIONS = [
  { value: "B.Tech", label: "B.Tech / B.E." },
  { value: "BCA", label: "BCA (Bachelor of Comp. Apps)" },
  { value: "MCA", label: "MCA (Master of Comp. Apps)" },
  { value: "Diploma", label: "Diploma / Polytechnic" },
  { value: "M.Tech", label: "M.Tech / M.E." },
  { value: "B.Sc", label: "B.Sc / IT" },
  { value: "MBA", label: "MBA" },
  { value: "General", label: "General / All Courses" },
];

const YEAR_OPTIONS = [
  { value: "All Years / General", label: "All Years / Common" },
  { value: "1st Year", label: "1st Year" },
  { value: "2nd Year", label: "2nd Year" },
  { value: "3rd Year", label: "3rd Year" },
  { value: "4th Year", label: "4th Year (Final Year)" },
];

const ACCEPTED_FILE_TYPES =
  ".pdf,.doc,.docx,.ppt,.pptx,.txt,.rtf,.odt,.csv,.jpg,.jpeg,.png,.webp,.zip,.rar,.7z";

export default function UploadModal({
  isOpen,
  onClose,
  onUploadQueued,
  existingBranches = [],
  initialPrefill = null,
}) {
  // Single-file state
  const [file, setFile] = useState(null);
  const [hardwareHash, setHardwareHash] = useState(null);
  const [clientCompressMsg, setClientCompressMsg] = useState("");
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [branch, setBranch] = useState("CSE");
  const [isCustomBranch, setIsCustomBranch] = useState(false);
  const [customBranchName, setCustomBranchName] = useState("");
  const [course, setCourse] = useState("B.Tech");
  const [year, setYear] = useState("All Years / General");
  const [description, setDescription] = useState("");

  // Auto-detection & AI assist state
  const [detectingSingle, setDetectingSingle] = useState(false);
  const [autoDetectedBadge, setAutoDetectedBadge] = useState("");
  const [useAiMetadata, setUseAiMetadata] = useState(true);

  // Bulk upload queue state (activated automatically when 2+ files are dropped/selected)
  const [bulkItems, setBulkItems] = useState([]);
  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkSummary, setBulkSummary] = useState(null);
  const [batchBranch, setBatchBranch] = useState("");
  const [batchCourse, setBatchCourse] = useState("");
  const [batchYear, setBatchYear] = useState("");

  const [subjectOptions, setSubjectOptions] = useState([]);
  const [isSubjectDropdownOpen, setIsSubjectDropdownOpen] = useState(false);
  const subjectDropdownRef = useRef(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successData, setSuccessData] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({
    percent: 0,
    loaded: 0,
    total: 0,
    speedMBs: 0,
    etaSeconds: 0,
  });

  const fileInputRef = useRef(null);
  const bulkAddInputRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const branchOptions = Array.from(
    new Set([...DEFAULT_BRANCH_OPTIONS, ...(Array.isArray(existingBranches) ? existingBranches : [])])
  ).filter(Boolean);

  // Apply initial prefill (e.g., opened from Admin Zero-Result Demand button)
  useEffect(() => {
    if (!isOpen || !initialPrefill) return;
    if (initialPrefill.title) setTitle(String(initialPrefill.title));
    if (initialPrefill.subject) setSubject(String(initialPrefill.subject));
    if (initialPrefill.description) setDescription(String(initialPrefill.description));
    if (initialPrefill.course) setCourse(String(initialPrefill.course));
    if (initialPrefill.year) setYear(String(initialPrefill.year));
    if (initialPrefill.branch && initialPrefill.branch !== "All") {
      const targetBranch = String(initialPrefill.branch).trim();
      const matched = branchOptions.find((b) => b.toLowerCase() === targetBranch.toLowerCase());
      if (matched) {
        setBranch(matched);
        setIsCustomBranch(false);
      } else {
        setBranch("CUSTOM_NEW");
        setIsCustomBranch(true);
        setCustomBranchName(targetBranch);
      }
    }
  }, [isOpen, initialPrefill]);

  // Fetch existing subjects from backend on open
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    api
      .getSubjects()
      .then((res) => {
        if (active && res && Array.isArray(res.subjects)) {
          setSubjectOptions(res.subjects);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch subjects:", err);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  // Close subject dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (subjectDropdownRef.current && !subjectDropdownRef.current.contains(e.target)) {
        setIsSubjectDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const isBulkMode = bulkItems.length > 0;

  const trimmedSubject = subject.trim();
  const filteredSubjects = subjectOptions.filter((s) =>
    s.toLowerCase().includes(trimmedSubject.toLowerCase())
  );
  const isExactMatch = subjectOptions.some(
    (s) => s.toLowerCase() === trimmedSubject.toLowerCase()
  );
  const showCreateOption = trimmedSubject.length > 0 && !isExactMatch;

  const resolveBranchFields = (rawBranch, rawCustom = "") => {
    if (rawBranch === "CUSTOM_NEW") {
      const cleaned = String(rawCustom || "").trim().toUpperCase();
      return {
        finalBranch: cleaned || "GENERAL",
        customBranch: cleaned,
      };
    }
    return { finalBranch: String(rawBranch || "CSE"), customBranch: "" };
  };

  const applyDetectedToSingle = (meta) => {
    if (!meta || !isMountedRef.current) return;
    if (meta.title) setTitle(meta.title);
    if (meta.subject) setSubject(meta.subject);
    if (meta.course) setCourse(meta.course);
    if (meta.year) setYear(meta.year);
    if (meta.description) setDescription(meta.description);
    if (meta.branch) {
      const matched = branchOptions.find(
        (b) => b.toLowerCase() === String(meta.branch).trim().toLowerCase()
      );
      if (matched) {
        setBranch(matched);
        setIsCustomBranch(false);
        setCustomBranchName("");
      } else {
        setBranch("CUSTOM_NEW");
        setIsCustomBranch(true);
        setCustomBranchName(String(meta.branch).trim().toUpperCase());
      }
    }
    setAutoDetectedBadge(
      meta.source && meta.source.includes("smart-parser")
        ? meta.hasFirstPageText
          ? "Auto-Detected from Page 1"
          : "Auto-Filled from Filename"
        : `AI Auto-Detected (${meta.source || "AI"})`
    );
  };

  const runSingleAutoDetect = async (targetFile, forceAi = false) => {
    if (!targetFile) return;
    setDetectingSingle(true);
    setAutoDetectedBadge("");
    try {
      const detected = await detectPdfMetadataSmart(targetFile, {
        existingBranches: branchOptions,
        detectWithServerAi: forceAi || useAiMetadata ? api.detectUploadMetadata : null,
      });
      applyDetectedToSingle(detected);
    } catch (_) {
    } finally {
      if (isMountedRef.current) setDetectingSingle(false);
    }
  };

  const handleSingleFileSelect = (selected) => {
    if (!selected) return;
    setBulkItems([]);
    setBulkSummary(null);
    setFile(selected);
    setError(null);
    setHardwareHash(null);

    if (selected.size <= 35 * 1024 * 1024) {
      calculateHardwareHash(selected)
        .then((hash) => {
          if (hash && isMountedRef.current) setHardwareHash(hash);
        })
        .catch(() => {});
    }

    runSingleAutoDetect(selected, false);
  };

  const analyzeBulkQueueItems = async (itemsToAnalyze, forceAi = false) => {
    const queue = [...itemsToAnalyze];
    const worker = async () => {
      while (queue.length > 0 && isMountedRef.current) {
        const nextItem = queue.shift();
        if (!nextItem) break;
        try {
          const detected = await detectPdfMetadataSmart(nextItem.file, {
            existingBranches: branchOptions,
            detectWithServerAi: forceAi || useAiMetadata ? api.detectUploadMetadata : null,
          });
          if (!isMountedRef.current) return;
          setBulkItems((prev) =>
            prev.map((it) =>
              it.id === nextItem.id
                ? {
                    ...it,
                    title: detected.title || it.title,
                    subject: detected.subject || it.subject,
                    branch: detected.branch || it.branch,
                    course: detected.course || it.course,
                    year: detected.year || it.year,
                    description: detected.description || it.description,
                    detectSource: detected.source || "smart-parser",
                    hasFirstPageText: Boolean(detected.hasFirstPageText),
                    analyzing: false,
                  }
                : it
            )
          );
        } catch (_) {
          if (!isMountedRef.current) return;
          setBulkItems((prev) =>
            prev.map((it) => (it.id === nextItem.id ? { ...it, analyzing: false } : it))
          );
        }
      }
    };
    await Promise.all([worker(), worker()]);
  };

  const handleFilesSelected = (fileList) => {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return;
    if (files.length === 1 && bulkItems.length === 0) {
      handleSingleFileSelect(files[0]);
      return;
    }

    // Enter / append to Bulk Queue Mode (capped cleanly at 25 files per batch)
    setError(null);
    setSuccessData(null);
    setBulkSummary(null);

    const baseFiles = file ? [file, ...files] : files;
    if (file) setFile(null);

    const createdItems = baseFiles.slice(0, 25).map((f, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file: f,
      title: sanitizeNoteTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ")),
      subject: initialPrefill?.subject || "General",
      branch: initialPrefill?.branch || branch || "CSE",
      course: course || "B.Tech",
      year: year || "All Years / General",
      description: "",
      analyzing: true,
      detectSource: "",
      hasFirstPageText: false,
      status: "ready", // ready | uploading | done | error
      progress: 0,
      speedMBs: 0,
      errorMsg: "",
      noteId: null,
    }));

    setBulkItems((prev) => [...prev, ...createdItems].slice(0, 25));
    analyzeBulkQueueItems(createdItems, false);
  };

  const handleBranchChange = (e) => {
    const val = e.target.value;
    setBranch(val);
    if (val === "CUSTOM_NEW") {
      setIsCustomBranch(true);
    } else {
      setIsCustomBranch(false);
      setCustomBranchName("");
    }
  };

  /**
   * Shared upload helper used by BOTH Single Upload and Bulk Upload items.
   */
  const uploadSingleItemToVault = async (
    {
      rawFile,
      rawTitle,
      rawSubject,
      rawBranch,
      rawCustomBranch = "",
      rawCourse,
      rawYear,
      rawDescription,
      precomputedHash = null,
    },
    onProgressMetrics,
    onCompressionStage
  ) => {
    let uploadFile = rawFile;
    let isClientCompressed = false;

    const isPdfFile =
      rawFile.name.toLowerCase().endsWith(".pdf") || rawFile.type === "application/pdf";
    if (isPdfFile && rawFile.size <= 12 * 1024 * 1024) {
      try {
        const savedQuality =
          typeof localStorage !== "undefined"
            ? localStorage.getItem("vault_compression_quality") || "auto"
            : "auto";
        const comp = await compressPdfClient(
          rawFile,
          (p, msg) => onCompressionStage?.(msg),
          { quality: savedQuality }
        );
        if (comp && comp.file) {
          uploadFile = comp.file;
          isClientCompressed = Boolean(comp.compressed);
        }
      } catch (_) {}
    }

    onCompressionStage?.("");

    let fileHash = precomputedHash;
    if (!fileHash && rawFile.size <= 35 * 1024 * 1024) {
      try {
        fileHash = await calculateHardwareHash(rawFile);
      } catch (_) {}
    }

    const { finalBranch, customBranch } = resolveBranchFields(rawBranch, rawCustomBranch);
    const cleanTitle = sanitizeNoteTitle(rawTitle || uploadFile.name || rawFile.name);
    const cleanSubject = String(rawSubject || "General").trim() || "General";

    const formData = new FormData();
    formData.append("file", uploadFile);
    formData.append("clientCompressed", isClientCompressed ? "true" : "false");
    if (fileHash) {
      formData.append("fileHash", fileHash);
    }
    formData.append("title", cleanTitle);
    formData.append("subject", cleanSubject);
    formData.append("branch", finalBranch);
    formData.append("customBranch", customBranch);
    formData.append("course", rawCourse || "B.Tech");
    formData.append("year", rawYear || "All Years / General");
    formData.append("semester", rawYear || "All Years / General");
    formData.append("description", rawDescription || "");

    const startTime = performance.now();
    const res = await api.uploadNoteWithProgress(formData, (metrics) => {
      onProgressMetrics?.(metrics);
    });
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);

    if (res?.noteId) {
      if (uploadFile.size <= 18 * 1024 * 1024) {
        uploadFile
          .arrayBuffer()
          .then((buf) => {
            saveToClientOfflineStorage(
              res.noteId,
              {
                id: res.noteId,
                title: cleanTitle,
                subject: cleanSubject,
                course: rawCourse || "B.Tech",
                branch: finalBranch,
              },
              buf
            );
          })
          .catch(() => {});
      }
      onUploadQueued?.(res.noteId, cleanTitle);
    }

    return { res, cleanTitle, elapsed };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) return setError("Please select a file first.");
    if (isCustomBranch && !customBranchName.trim()) {
      return setError("Please enter the custom branch name.");
    }

    setLoading(true);
    setError(null);
    setUploadProgress({
      percent: 0,
      loaded: 0,
      total: file.size,
      speedMBs: 0,
      etaSeconds: 0,
    });

    try {
      const { res, cleanTitle, elapsed } = await uploadSingleItemToVault(
        {
          rawFile: file,
          rawTitle: title,
          rawSubject: subject,
          rawBranch: branch,
          rawCustomBranch: customBranchName,
          rawCourse: course,
          rawYear: year,
          rawDescription: description,
          precomputedHash: hardwareHash,
        },
        (metrics) => setUploadProgress(metrics),
        (msg) => setClientCompressMsg(msg)
      );

      setSuccessData({
        noteId: res.noteId,
        title: cleanTitle,
        elapsed,
      });
    } catch (err) {
      setError(err.message || "Failed to upload file.");
    } finally {
      setLoading(false);
    }
  };

  const handleBulkUploadAll = async () => {
    const pendingItems = bulkItems.filter((it) => it.status === "ready" || it.status === "error");
    if (pendingItems.length === 0) return;

    setBulkUploading(true);
    setError(null);
    let succeeded = 0;
    let failed = 0;

    for (const item of pendingItems) {
      if (!isMountedRef.current) break;
      setBulkItems((prev) =>
        prev.map((x) =>
          x.id === item.id ? { ...x, status: "uploading", progress: 0, errorMsg: "" } : x
        )
      );

      try {
        const { res } = await uploadSingleItemToVault(
          {
            rawFile: item.file,
            rawTitle: item.title,
            rawSubject: item.subject,
            rawBranch: item.branch,
            rawCourse: item.course,
            rawYear: item.year,
            rawDescription: item.description,
          },
          (metrics) => {
            if (!isMountedRef.current) return;
            setBulkItems((prev) =>
              prev.map((x) =>
                x.id === item.id
                  ? { ...x, progress: metrics.percent || 0, speedMBs: metrics.speedMBs || 0 }
                  : x
              )
            );
          }
        );

        succeeded += 1;
        if (!isMountedRef.current) break;
        setBulkItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, status: "done", progress: 100, noteId: res?.noteId || null }
              : x
          )
        );
      } catch (err) {
        failed += 1;
        if (!isMountedRef.current) break;
        setBulkItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, status: "error", errorMsg: err?.message || "Upload failed" }
              : x
          )
        );
      }
    }

    if (isMountedRef.current) {
      setBulkUploading(false);
      setBulkSummary({ succeeded, failed });
    }
  };

  const applyBatchFieldsToAll = () => {
    setBulkItems((prev) =>
      prev.map((it) => ({
        ...it,
        branch: batchBranch || it.branch,
        course: batchCourse || it.course,
        year: batchYear || it.year,
      }))
    );
  };

  const updateBulkItemField = (id, key, val) => {
    setBulkItems((prev) => prev.map((it) => (it.id === id ? { ...it, [key]: val } : it)));
  };

  const removeBulkItem = (id) => {
    setBulkItems((prev) => prev.filter((it) => it.id !== id));
  };

  const resetForm = () => {
    if (bulkUploading || loading) return;
    setFile(null);
    setHardwareHash(null);
    setClientCompressMsg("");
    setTitle("");
    setSubject("");
    setDescription("");
    setIsCustomBranch(false);
    setCustomBranchName("");
    setAutoDetectedBadge("");
    setBulkItems([]);
    setBulkSummary(null);
    setError(null);
    setSuccessData(null);
    setIsSubjectDropdownOpen(false);
    setUploadProgress({ percent: 0, loaded: 0, total: 0, speedMBs: 0, etaSeconds: 0 });
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay upload-modal-overlay" onClick={resetForm}>
      <div
        className="modal-box upload-modal-box"
        style={{ maxWidth: isBulkMode ? "780px" : "580px" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0, fontSize: "1.15rem", display: "flex", alignItems: "center", gap: "8px" }}>
              <UploadCloud size={22} color="#3b82f6" />
              {isBulkMode ? `Bulk Note Uploader (${bulkItems.length} Files)` : "Upload Academic Notes"}
            </h2>
            <p style={{ margin: "2px 0 0", fontSize: "0.76rem", color: "#94a3b8" }}>
              Drop 1 or multiple PDFs — Page-1 Auto-Metadata fills Title, Subject, Branch &amp; Semester
            </p>
          </div>
          <button type="button" className="modal-close-btn" onClick={resetForm}>
            <X size={20} />
          </button>
        </div>

        {successData ? (
          <div className="modal-body" style={{ textAlign: "center", padding: "30px 20px" }}>
            <CheckCircle2 size={54} color="#10b981" style={{ marginBottom: "12px" }} />
            <h3 style={{ margin: "0 0 8px", fontSize: "1.25rem", color: "#10b981" }}>
              Upload Queued in {successData.elapsed}s!
            </h3>
            <p style={{ margin: "0 0 18px", color: "#94a3b8", fontSize: "0.9rem" }}>
              "{successData.title}" is now processing asynchronously via background cloud workers.
            </p>
            <button type="button" className="btn-primary" onClick={resetForm}>
              Done &amp; Return
            </button>
          </div>
        ) : isBulkMode ? (
          /* ================= BULK QUEUE MODE UI ================= */
          <>
            <div className="modal-body">
              {error && (
                <div
                  className="alert-banner error"
                  style={{ marginBottom: "14px", display: "flex", alignItems: "center", gap: "8px" }}
                >
                  <AlertCircle size={18} />
                  <span>{error}</span>
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              {/* Top Bulk Controls & Batch Override */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  padding: "12px",
                  borderRadius: "12px",
                  background: "rgba(59, 130, 246, 0.08)",
                  border: "1px solid rgba(59, 130, 246, 0.25)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.78rem", fontWeight: 700 }}>Batch Apply:</span>
                  <select
                    className="form-control"
                    style={{ width: "auto", padding: "4px 8px", fontSize: "0.76rem" }}
                    value={batchBranch}
                    onChange={(e) => setBatchBranch(e.target.value)}
                  >
                    <option value="">Keep Branch</option>
                    {branchOptions.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                  <select
                    className="form-control"
                    style={{ width: "auto", padding: "4px 8px", fontSize: "0.76rem" }}
                    value={batchCourse}
                    onChange={(e) => setBatchCourse(e.target.value)}
                  >
                    <option value="">Keep Course</option>
                    {COURSE_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>{c.value}</option>
                    ))}
                  </select>
                  <select
                    className="form-control"
                    style={{ width: "auto", padding: "4px 8px", fontSize: "0.76rem" }}
                    value={batchYear}
                    onChange={(e) => setBatchYear(e.target.value)}
                  >
                    <option value="">Keep Year</option>
                    {YEAR_OPTIONS.map((y) => (
                      <option key={y.value} value={y.value}>{y.value}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={applyBatchFieldsToAll}
                    disabled={bulkUploading}
                    className="btn-secondary"
                    style={{ padding: "4px 10px", fontSize: "0.75rem" }}
                  >
                    Apply to All
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <input
                    ref={bulkAddInputRef}
                    type="file"
                    multiple
                    hidden
                    accept={ACCEPTED_FILE_TYPES}
                    onChange={(e) => {
                      if (e.target.files?.length) handleFilesSelected(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    disabled={bulkUploading || bulkItems.length >= 25}
                    onClick={() => bulkAddInputRef.current?.click()}
                    className="btn-secondary"
                    style={{ padding: "5px 10px", fontSize: "0.76rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                  >
                    <Plus size={13} /> Add PDFs
                  </button>
                  <button
                    type="button"
                    disabled={bulkUploading}
                    onClick={() => {
                      setBulkItems([]);
                      setBulkSummary(null);
                    }}
                    className="btn-secondary"
                    style={{ padding: "5px 10px", fontSize: "0.76rem" }}
                  >
                    Switch Single
                  </button>
                </div>
              </div>

              {bulkSummary && (
                <div
                  style={{
                    padding: "10px 14px",
                    borderRadius: "10px",
                    background: bulkSummary.failed > 0 ? "rgba(245, 158, 11, 0.14)" : "rgba(16, 185, 129, 0.14)",
                    border: bulkSummary.failed > 0 ? "1px solid #f59e0b" : "1px solid #10b981",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                  }}
                >
                  Batch Completed: {bulkSummary.succeeded} queued successfully
                  {bulkSummary.failed > 0 ? `, ${bulkSummary.failed} failed (click Retry below)` : "!"}
                </div>
              )}

              {/* Bulk Items Queue Cards */}
              <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxHeight: "46vh", overflowY: "auto", paddingRight: "4px" }}>
                {bulkItems.map((item, index) => (
                  <div
                    key={item.id}
                    style={{
                      padding: "12px",
                      borderRadius: "12px",
                      border:
                        item.status === "done"
                          ? "1px solid #10b981"
                          : item.status === "error"
                          ? "1px solid #ef4444"
                          : "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(148, 163, 184, 0.06)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                        <span style={{ fontSize: "0.75rem", fontWeight: 800, color: "#6366f1" }}>
                          #{index + 1}
                        </span>
                        <span style={{ fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {item.file.name} ({formatFileSize(item.file.size)})
                        </span>
                        {item.analyzing ? (
                          <span style={{ fontSize: "0.7rem", color: "#3b82f6", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                            <Loader2 size={11} className="spin" /> Reading Page 1...
                          </span>
                        ) : (
                          <span style={{ fontSize: "0.68rem", padding: "2px 6px", borderRadius: "999px", background: "rgba(16, 185, 129, 0.14)", color: "#10b981", fontWeight: 700 }}>
                            {item.hasFirstPageText ? "Page-1 Auto-Filled" : "Smart-Filled"}
                          </span>
                        )}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                        {item.status === "done" && (
                          <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#10b981" }}>
                            Queued
                          </span>
                        )}
                        {item.status === "uploading" && (
                          <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#3b82f6" }}>
                            {item.progress}% ({item.speedMBs} MB/s)
                          </span>
                        )}
                        {!bulkUploading && item.status !== "uploading" && (
                          <button
                            type="button"
                            onClick={() => removeBulkItem(item.id)}
                            style={{ background: "transparent", border: "none", cursor: "pointer", color: "#ef4444", padding: "2px" }}
                            title="Remove from queue"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="upload-bulk-grid">
                      <input
                        type="text"
                        className="form-control"
                        style={{ padding: "6px 8px", fontSize: "0.78rem" }}
                        placeholder="Title"
                        value={item.title}
                        disabled={bulkUploading || item.status === "done"}
                        onChange={(e) => updateBulkItemField(item.id, "title", e.target.value)}
                      />
                      <input
                        type="text"
                        className="form-control"
                        style={{ padding: "6px 8px", fontSize: "0.78rem" }}
                        placeholder="Subject"
                        value={item.subject}
                        disabled={bulkUploading || item.status === "done"}
                        onChange={(e) => updateBulkItemField(item.id, "subject", e.target.value)}
                      />
                      <select
                        className="form-control"
                        style={{ padding: "6px 6px", fontSize: "0.76rem" }}
                        value={branchOptions.includes(item.branch) ? item.branch : branchOptions[0]}
                        disabled={bulkUploading || item.status === "done"}
                        onChange={(e) => updateBulkItemField(item.id, "branch", e.target.value)}
                      >
                        {branchOptions.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                      <select
                        className="form-control"
                        style={{ padding: "6px 6px", fontSize: "0.76rem" }}
                        value={item.course}
                        disabled={bulkUploading || item.status === "done"}
                        onChange={(e) => updateBulkItemField(item.id, "course", e.target.value)}
                      >
                        {COURSE_OPTIONS.map((c) => (
                          <option key={c.value} value={c.value}>{c.value}</option>
                        ))}
                      </select>
                      <select
                        className="form-control"
                        style={{ padding: "6px 6px", fontSize: "0.76rem" }}
                        value={item.year}
                        disabled={bulkUploading || item.status === "done"}
                        onChange={(e) => updateBulkItemField(item.id, "year", e.target.value)}
                      >
                        {YEAR_OPTIONS.map((y) => (
                          <option key={y.value} value={y.value}>{y.value}</option>
                        ))}
                      </select>
                    </div>

                    {item.status === "uploading" && (
                      <div className="progress-bar-bg" style={{ height: "5px", marginTop: "8px" }}>
                        <div className="progress-bar-fill" style={{ width: `${item.progress}%` }} />
                      </div>
                    )}
                    {item.status === "error" && item.errorMsg && (
                      <div style={{ marginTop: "5px", fontSize: "0.72rem", color: "#ef4444" }}>
                        {item.errorMsg}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            </div>

            {/* Pinned Bulk Footer Buttons (Always visible on Mobile & Desktop) */}
            <div className="upload-modal-footer">
              <span className="upload-modal-footer-meta" style={{ fontSize: "0.78rem", color: "#94a3b8" }}>
                Ready: {bulkItems.filter((i) => i.status === "ready" || i.status === "error").length} • Completed: {bulkItems.filter((i) => i.status === "done").length}
              </span>
              <div className="upload-modal-footer-actions" style={{ display: "flex", gap: "10px", marginLeft: "auto" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={resetForm}
                  disabled={bulkUploading}
                >
                  {bulkItems.every((i) => i.status === "done") ? "Done & Close" : "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={handleBulkUploadAll}
                  disabled={
                    bulkUploading ||
                    bulkItems.some((i) => i.analyzing) ||
                    bulkItems.every((i) => i.status === "done")
                  }
                  className="btn-primary"
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <Files size={16} />
                  {bulkUploading
                    ? "Uploading Queue..."
                    : bulkItems.some((i) => i.status === "error")
                    ? "Retry Failed & Pending"
                    : `Upload All (${bulkItems.filter((i) => i.status !== "done").length})`}
                </button>
              </div>
            </div>
          </>
          ) : (
            /* ================= SINGLE FILE MODE UI ================= */
            <form onSubmit={handleSubmit} className="upload-modal-form">
              <div className="modal-body">
                {error && (
                  <div
                    className="alert-banner error"
                    style={{ marginBottom: "14px", display: "flex", alignItems: "center", gap: "8px" }}
                  >
                    <AlertCircle size={18} />
                    <span>{error}</span>
                  </div>
                )}
              {/* Drag & Drop Area (Accepts 1 or Multiple PDFs) */}
              <div
                className={`upload-dropzone ${isDragging ? "dragging" : ""} ${file ? "has-file" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) handleFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  accept={ACCEPTED_FILE_TYPES}
                  onChange={(e) => {
                    if (e.target.files?.length) handleFilesSelected(e.target.files);
                  }}
                />
                {file ? (
                  <div>
                    <Sparkles size={28} color="#3b82f6" style={{ marginBottom: "8px" }} />
                    <div style={{ fontWeight: "700", fontSize: "0.95rem" }}>{file.name}</div>
                    <div style={{ fontSize: "0.8rem", color: "#94a3b8", marginTop: "4px" }}>
                      {formatFileSize(file.size)}
                      {hardwareHash ? ` • Hash Ready` : ""}
                      {file.size >= 100 * 1024 * 1024
                        ? " • Direct MTProto Zero-RAM Stream (100MB+)"
                        : file.size > 50 * 1024 * 1024
                        ? " • MTProto High-Speed Stream (>50MB)"
                        : ""}
                    </div>
                  </div>
                ) : (
                  <div>
                    <UploadCloud size={34} color="#64748b" style={{ marginBottom: "8px" }} />
                    <div style={{ fontWeight: "600", fontSize: "0.95rem" }}>
                      Click or Drag &amp; Drop 1 or Multiple Study Files
                    </div>
                    <div style={{ fontSize: "0.75rem", color: "#64748b", marginTop: "4px" }}>
                      Drop multiple PDFs for Bulk Upload + Page-1 AI Title, Subject &amp; Branch Detection
                    </div>
                  </div>
                )}
              </div>

              {/* Auto-Detection Status & AI Assist Bar */}
              {file && (
                <div
                  style={{
                    marginTop: "10px",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    padding: "8px 12px",
                    borderRadius: "10px",
                    background: "rgba(99, 102, 241, 0.08)",
                    border: "1px solid rgba(99, 102, 241, 0.22)",
                    fontSize: "0.76rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    {detectingSingle ? (
                      <>
                        <Loader2 size={14} className="spin" color="#6366f1" />
                        <span>Scanning PDF Page 1 for Title, Subject &amp; Semester...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 size={14} color="#6366f1" />
                        <span>{autoDetectedBadge || "Ready for Smart Metadata Fill"}</span>
                      </>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={useAiMetadata}
                        onChange={(e) => setUseAiMetadata(e.target.checked)}
                      />
                      <span>AI Polish</span>
                    </label>
                    <button
                      type="button"
                      disabled={detectingSingle}
                      onClick={() => runSingleAutoDetect(file, true)}
                      style={{
                        background: "#4f46e5",
                        color: "#ffffff",
                        border: "none",
                        borderRadius: "6px",
                        padding: "3px 9px",
                        fontSize: "0.72rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Re-Detect
                    </button>
                  </div>
                </div>
              )}

              {/* Live Client Compression & High-Speed Progress */}
              {loading && (
                <div style={{ marginTop: "16px", background: "rgba(59, 130, 246, 0.1)", padding: "12px", borderRadius: "10px" }}>
                  {clientCompressMsg && (
                    <div style={{ fontSize: "0.75rem", color: "#34d399", marginBottom: "6px", fontWeight: "700" }}>
                      {clientCompressMsg}
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.82rem", marginBottom: "6px" }}>
                    <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <Activity size={14} className="spin" /> Uploading to Server...
                    </span>
                    <span style={{ fontWeight: "700" }}>{uploadProgress.percent}%</span>
                  </div>
                  <div className="progress-bar-bg">
                    <div className="progress-bar-fill" style={{ width: `${uploadProgress.percent}%` }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", color: "#94a3b8", marginTop: "6px" }}>
                    <span>
                      {formatMB(uploadProgress.loaded)} MB / {formatMB(uploadProgress.total)} MB
                    </span>
                    <span>
                      {uploadProgress.speedMBs} MB/s • ETA {uploadProgress.etaSeconds}s
                    </span>
                  </div>
                </div>
              )}

              {/* Form Fields */}
              <div className="form-group" style={{ marginTop: "16px" }}>
                <label className="form-label">Document Title *</label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="e.g. Data Structures Unit 1 Handwritten"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginTop: "12px", position: "relative" }} ref={subjectDropdownRef}>
                <label className="form-label">Subject *</label>
                <div style={{ position: "relative" }}>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Type or select a subject (e.g. Computer Networks)..."
                    value={subject}
                    onFocus={() => setIsSubjectDropdownOpen(true)}
                    onChange={(e) => {
                      setSubject(e.target.value);
                      setIsSubjectDropdownOpen(true);
                    }}
                    required
                    style={{ paddingRight: "32px" }}
                  />
                  <ChevronDown
                    size={16}
                    style={{
                      position: "absolute",
                      right: "10px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "#64748b",
                      cursor: "pointer",
                    }}
                    onClick={() => setIsSubjectDropdownOpen((prev) => !prev)}
                  />
                </div>

                {isSubjectDropdownOpen && (
                  <div
                    style={{
                      position: "absolute",
                      top: "100%",
                      left: 0,
                      right: 0,
                      zIndex: 50,
                      maxHeight: "200px",
                      overflowY: "auto",
                      background: "#0f172a",
                      border: "1px solid rgba(255, 255, 255, 0.15)",
                      borderRadius: "10px",
                      marginTop: "4px",
                      boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
                    }}
                  >
                    {filteredSubjects.length > 0 ? (
                      filteredSubjects.map((subj) => (
                        <div
                          key={subj}
                          onClick={() => {
                            setSubject(subj);
                            setIsSubjectDropdownOpen(false);
                          }}
                          style={{
                            padding: "8px 12px",
                            fontSize: "0.85rem",
                            color: "#e2e8f0",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            borderBottom: "1px solid rgba(255,255,255,0.05)",
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(59, 130, 246, 0.15)")}
                          onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                        >
                          <BookOpen size={14} color="#3b82f6" />
                          <span>{subj}</span>
                        </div>
                      ))
                    ) : (
                      !showCreateOption && (
                        <div style={{ padding: "10px 12px", fontSize: "0.8rem", color: "#94a3b8" }}>
                          Start typing to search or add a new subject
                        </div>
                      )
                    )}

                    {showCreateOption && (
                      <div
                        onClick={() => {
                          setSubject(trimmedSubject);
                          setIsSubjectDropdownOpen(false);
                        }}
                        style={{
                          padding: "10px 12px",
                          fontSize: "0.85rem",
                          color: "#10b981",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          background: "rgba(16, 185, 129, 0.08)",
                          fontWeight: 600,
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(16, 185, 129, 0.18)")}
                        onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(16, 185, 129, 0.08)")}
                      >
                        <Plus size={14} />
                        <span>Add "{trimmedSubject}" as New Subject</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="form-group" style={{ marginTop: "12px" }}>
                <label className="form-label">Branch / Category *</label>
                <select className="form-control" value={branch} onChange={handleBranchChange}>
                  {branchOptions.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                  <option value="CUSTOM_NEW">+ Create New Branch...</option>
                </select>
              </div>

              {isCustomBranch && (
                <div className="form-group" style={{ marginTop: "12px" }}>
                  <label className="form-label" style={{ color: "#3b82f6" }}>
                    New Branch Name *
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. DATA SCIENCE, ROBOTICS"
                    value={customBranchName}
                    onChange={(e) => setCustomBranchName(e.target.value)}
                    required
                  />
                </div>
              )}

              <div className="form-row-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginTop: "12px" }}>
                <div className="form-group">
                  <label className="form-label">Course</label>
                  <select className="form-control" value={course} onChange={(e) => setCourse(e.target.value)}>
                    {COURSE_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Academic Year / Semester</label>
                  <select className="form-control" value={year} onChange={(e) => setYear(e.target.value)}>
                    {YEAR_OPTIONS.map((y) => (
                      <option key={y.value} value={y.value}>{y.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginTop: "12px" }}>
                <label className="form-label">Short Description (Optional)</label>
                <textarea
                  className="form-control"
                  rows={2}
                  placeholder="Unit details, chapters covered, professor name..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              </div>

              {/* Pinned Single Upload Footer (Always visible on Mobile & Desktop above keyboard/dock) */}
              <div className="upload-modal-footer">
                <div className="upload-modal-footer-actions" style={{ display: "flex", gap: "10px", marginLeft: "auto" }}>
                  <button type="button" className="btn-secondary" onClick={resetForm} disabled={loading}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={loading || !file}>
                    <UploadCloud size={16} />
                    <span>{loading ? `Uploading (${uploadProgress.percent || 0}%)...` : "Upload Notes"}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
      </div>
    </div>
  );
}
