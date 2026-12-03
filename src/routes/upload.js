const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { db } = require("../firebase");
const { authenticateToken, requireAuth } = require("../middleware/auth");
const { sameOriginGuard } = require("../middleware/csrfGuard");
const {
  verifyFileMagicBytes,
  sanitizeAndScanPdf,
  inspectZipBombSafety,
  DIRECT_MTPROTO_SIZE_BYTES,
} = require("../utils/fileSecurityInspector");
const { verifyTurnstileToken } = require("../utils/turnstileGuard");
const { uploadLimiter, getClientIp } = require("../middleware/rateLimit");
const { enqueueUpload, getJobStatus, recordPipelineStart } = require("../services/queueService");
const { ramCache, invalidateAllCache } = require("../utils/ramCache");
const { sendTelegramAuthNotice } = require("../services/emailService");
const { upsertNoteToTurso } = require("../services/tursoService");
const { getSiteUrl, rememberActiveSiteUrl } = require("../config/siteConfig");
const { parseAcademicMetadata } = require("../utils/academicMetadataRules.cjs");
const {
  queryNvidiaText,
  queryGitHubModels,
  queryOpenRouter,
  isProviderConfigured,
} = require("../services/unifiedAiProviders");

// Ensure temp directory exists
const tempDir = path.join(__dirname, "../../temp");
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

// Multer disk storage for fast chunk streaming into temp/
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, tempDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const sanitizedName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, "_");
    cb(null, `${uniqueSuffix}-${sanitizedName}`);
  },
});

const ALLOWED_EXTENSIONS = [
  ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".txt", ".rtf", ".odt", ".csv",
  ".jpg", ".jpeg", ".png", ".webp",
  ".zip", ".rar", ".7z"
];

const upload = multer({
  storage,
  limits: {
    fileSize: 2 * 1024 * 1024 * 1024, // 2GB Max Limit (Files >50MB streamed directly via async MTProto)
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      return cb(new Error(`File format '${ext}' is not permitted. Only academic study documents (.pdf, .doc, .docx, .ppt, .pptx, .txt, .zip, images) are allowed.`));
    }
    const blockedMimes = ["application/x-msdownload", "application/x-sh", "text/html", "image/svg+xml", "application/javascript"];
    if (blockedMimes.includes(file.mimetype?.toLowerCase())) {
      return cb(new Error("Executable and script files are strictly prohibited."));
    }
    cb(null, true);
  },
});

const { formatRealSize } = require("../utils/sharedHelpers");

/**
 * POST /api/upload
 * Accepts files up to 2GB, supports custom branch creation, creates auto-notice, and queues async job
 */
router.post(
  "/",
  uploadLimiter,
  sameOriginGuard,
  authenticateToken,
  requireAuth,
  (req, res, next) => {
    // 🛡️ Ensure socket timeout does not cut off slow 4G uploads or large 100MB+ files (10 minutes)
    if (req.setTimeout) req.setTimeout(600000);
    if (res.setTimeout) res.setTimeout(600000);
    upload.single("file")(req, res, (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      next();
    });
  },
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: "No file uploaded." });
      }

      // 🛡️ Category 2 Feature 3: Smart Anti-Bot (Turnstile) Check on uploads
      const turnstileToken = req.body?.turnstileToken || req.headers["x-turnstile-token"];
      const turnstileCheck = await verifyTurnstileToken(turnstileToken, req.ip);
      if (!turnstileCheck.success) {
        try { fs.unlinkSync(req.file.path); } catch (_) {}
        return res.status(400).json({ success: false, message: turnstileCheck.error });
      }

      // 🛡️ Category 2 Feature 1: File Magic Byte / Deep MIME Sniffing
      const magicCheck = verifyFileMagicBytes(req.file.path, req.file.originalname);
      if (!magicCheck.isValid) {
        try { fs.unlinkSync(req.file.path); } catch (_) {}
        return res.status(400).json({ success: false, message: magicCheck.error });
      }

      // 🛡️ Category 2 Feature 6: Decompression & Zip Bomb Shield
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (ext === ".zip" || ext === ".rar" || ext === ".7z") {
        const zipCheck = inspectZipBombSafety(req.file.path);
        if (!zipCheck.isSafe) {
          try { fs.unlinkSync(req.file.path); } catch (_) {}
          return res.status(400).json({ success: false, message: zipCheck.error });
        }
      }

      // 🛡️ Category 2 Feature 2: Malicious PDF Script Stripper
      // <=20MB PDFs scan inline (<100ms); >20MB PDFs never rewrite in-memory (240MB V8 heap guard) -> log async without delaying 202 receipt!
      if (ext === ".pdf") {
        const isOver100MB = req.file.size >= (DIRECT_MTPROTO_SIZE_BYTES || 100 * 1024 * 1024);
        if (isOver100MB) {
          console.log(
            `[UPLOAD] 🚀 File "${req.file.originalname}" is ${(req.file.size / (1024 * 1024)).toFixed(1)}MB (>= 100MB). Bypassing heavy in-memory scan, routing direct to Telegram via MTProto.`
          );
        } else if (req.file.size <= 20 * 1024 * 1024) {
          const pdfScan = await sanitizeAndScanPdf(req.file.path);
          if (pdfScan.strippedCount > 0) {
            console.log(`[UPLOAD-SECURITY] Neutralized ${pdfScan.strippedCount} dangerous script/action tag(s) from "${req.file.originalname}".`);
          }
        } else {
          sanitizeAndScanPdf(req.file.path).catch(() => {});
        }
      }

      const {
        title,
        subject,
        branch,
        customBranch,
        course,
        customCourse,
        year,
        semester,
        description,
        tags,
      } = req.body;

      const sanitizeField = (str, maxLen = 150) => {
        if (!str || typeof str !== "string") return "";
        return str.replace(/<[^>]*>?/gm, "").replace(/["\r\n\\]/g, " ").trim().slice(0, maxLen);
      };

      const file = req.file;

      // Title Sanitization: Strip ONLY real file extensions & university course codes (never chop titles with dots like "Unit 1.5" or "B.Tech")
      const REAL_EXT_RE = /\.(?:pdf|docx?|pptx?|xlsx?|zip|rar|7z|png|jpe?g|webp|txt|md)$/i;
      const COURSE_CODE_RE = /\b(?:KCS|BCS|RCS|KOE|BOE|KAS|BAS|KEE|BEE|KME|BME|KCE|BCE|KIT|BIT|KEC|BEC|KNC|BNC|KVE|BVE|KHU|BHU|CS|IT|EC|EE|ME|CE|AI|DS)[-\s]?0?\d{3}[A-Z]?\b/gi;
      const sanitizeNoteTitle = (rawTitle, fallbackOriginalName = "") => {
        let text = String(rawTitle || fallbackOriginalName || "").replace(REAL_EXT_RE, "").trim();
        text = text.replace(/\s*\(\d+\)\s*$/, "").replace(/\s*\[\d+\]\s*$/, "");
        text = text.replace(/[_\-]+/g, " ");
        text = text.replace(COURSE_CODE_RE, " ");
        text = text.replace(/\bLePic\b/gi, "").replace(/\s+/g, " ").trim();
        return text || String(fallbackOriginalName).replace(REAL_EXT_RE, "").trim() || "Academic Study Material";
      };

      const noteTitle = sanitizeField(sanitizeNoteTitle(title, file.originalname), 180);
      const noteSubject = sanitizeField(subject || "General Academic", 100);
      
      // Determine final branch: customBranch takes precedence if provided!
      const rawBranch = (customBranch && customBranch.trim() !== "") ? customBranch : (branch || "CSE");
      const finalBranch = sanitizeField(rawBranch, 60).toUpperCase();

      // Determine course (e.g. B.Tech, BCA, MCA, Diploma, M.Tech, etc.)
      const rawCourse = (customCourse && customCourse.trim() !== "") ? customCourse : (course || "B.Tech");
      const finalCourse = sanitizeField(rawCourse, 60).toUpperCase();

      const noteYear = sanitizeField(year || semester || "All Years", 40);

      // Create new document reference in Firestore
      let noteId = null;
      if (db) {
        const docRef = db.collection("notes").doc();
        noteId = docRef.id;

        const noteData = {
          id: noteId,
          title: noteTitle,
          subject: noteSubject,
          branch: finalBranch,
          course: finalCourse,
          year: noteYear,
          semester: noteYear, // Backward compatibility for legacy clients
          description: description || "",
          tags: tags ? (Array.isArray(tags) ? tags : typeof tags === "string" ? tags.split(",") : []).map((t) => String(t).trim()).filter(Boolean) : [],
          fileName: file.originalname,
          originalName: file.originalname,
          mimeType: file.mimetype,
          fileSize: file.size,
          compressedSize: file.size,
          savingsPercent: 0,
          status: "processing",
          isCdnCached: file.size <= 50 * 1024 * 1024,
          uploadedBy: req.user?.email || "student@freestudymaterial.com",
          uploaderName: req.user?.name || "Student Contributor",
          viewsCount: 0,
          downloadsCount: 0,
          isVisible: true,
          downloadUrl: `/api/notes/${noteId}/stream`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          _sortTimestamp: Date.now(),
        };

        // 💽 Immediate Tier 3 Server SSD Disk Pre-Seed (for files <= 50MB)
        // For 25MB-50MB (where server compression is skipped), use 0ms zero-copy hard link (copyFile fallback)!
        if (file.size <= 50 * 1024 * 1024 && file.path && fs.existsSync(file.path)) {
          try {
            const cdnCacheDir = path.join(process.cwd(), "cache", "cdn");
            if (!fs.existsSync(cdnCacheDir)) fs.mkdirSync(cdnCacheDir, { recursive: true });
            const targetBin = path.join(cdnCacheDir, `${noteId}.bin`);
            const targetMeta = path.join(cdnCacheDir, `${noteId}.meta.json`);
            if (file.size > 25 * 1024 * 1024) {
              await fs.promises.link(file.path, targetBin).catch(() => fs.promises.copyFile(file.path, targetBin));
            } else {
              await fs.promises.copyFile(file.path, targetBin);
            }
            await fs.promises.writeFile(
              targetMeta,
              JSON.stringify({
                id: noteId,
                title: noteTitle,
                mimeType: file.mimetype || "application/pdf",
                totalSize: file.size,
                cachedAt: Date.now(),
              }),
              "utf8"
            );
          } catch (preSeedErr) {
            console.warn("[UPLOAD] Immediate SSD pre-seed notice:", preSeedErr.message);
          }
        }

        await docRef.set(noteData);
        upsertNoteToTurso(noteData).catch((e) => console.warn("[TURSO-UPLOAD] Sync notice:", e.message));
        try {
          const { upsertNoteInCache } = require("../services/tursoNotesCacheService");
          if (typeof upsertNoteInCache === "function") {
            upsertNoteInCache(noteData).catch(() => {});
          }
        } catch (_) {}
        invalidateAllCache({ keepNotesRam: true });
        try {
          const adminRoutes = require("./admin");
          if (typeof adminRoutes.purgeEdgeCatalogCache === "function") {
            adminRoutes.purgeEdgeCatalogCache(["/api/notes", "/api/notices", "/api/notes/branches", "/api/notes/subjects"]);
          }
        } catch (_) {}
        try {
          const { broadcastCatalogEvent } = require("../services/realtimeEventService");
          broadcastCatalogEvent({ event: "note_created", note: noteData });
        } catch (_) {}

        const isOver100MB = file.size >= (DIRECT_MTPROTO_SIZE_BYTES || 100 * 1024 * 1024);
        const isLargeFile = file.size > 50 * 1024 * 1024;

        // 🧠 Smart Caching: Under 50MB cached in RAM for 0ms latency; >=50MB bypasses RAM cache to protect 512MB limit
        if (file.size <= 50 * 1024 * 1024) {
          ramCache.set(`note_${noteId}`, noteData, 1800);
          console.log(`[UPLOAD] 🧠 Note ${noteId} (${formatRealSize(file.size)}) cached in RAM Cache (Under 50MB Tier).`);
        } else if (isOver100MB) {
          console.log(`[UPLOAD] 🚀 Note ${noteId} (${formatRealSize(file.size)}) >= 100MB: Bypassing RAM cache completely, streaming direct async via MTProto to Telegram.`);
        } else {
          console.log(`[UPLOAD] ⚡ Note ${noteId} (${formatRealSize(file.size)}) > 50MB: Bypassing RAM Cache, streaming direct async to Telegram.`);
        }

        // Auto-create notice on the Notice Board asynchronously so HTTP 202 receipt returns immediately (<0.5s!)
        const uploadNoticeData = {
          title: `📚 New Material: ${noteTitle}`,
          content: `New study material has been uploaded for ${finalCourse} (${finalBranch} • ${noteYear}) — Subject: ${noteSubject}. Click below to view and download!`,
          link: `/api/notes/${noteId}/stream`,
          linkText: "Click Here to Read & Download Note",
          type: "new_material",
          isPinned: false,
          createdBy: req.user?.name || "System Vault",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.collection("notices")
          .add(uploadNoticeData)
          .then((noticeRef) => {
            if (noticeRef && noticeRef.id) {
              try {
                const { upsertNoticeInCache } = require("../services/tursoNoticesCacheService");
                if (typeof upsertNoticeInCache === "function") {
                  upsertNoticeInCache({ id: noticeRef.id, ...uploadNoticeData }).catch(() => {});
                }
              } catch (_) {}
            }
          })
          .catch((e) => console.warn("[UPLOAD] Notice creation notice:", e.message));

        // Auto-remember active frontend origin so Telegram receipts always match your current host!
        const activeSiteUrl = getSiteUrl(req);
        rememberActiveSiteUrl(activeSiteUrl);

        // Real-time Telegram Notice to Security Bot (Notice text only, strictly zero PDF file attached)
        sendTelegramAuthNotice({
          event: "NOTE_UPLOAD",
          siteUrl: activeSiteUrl,
          user: {
            id: req.user?.id,
            name: req.user?.name || "Student Contributor",
            email: req.user?.email,
            mobile: req.user?.mobile,
            college: req.user?.college,
            year: req.user?.year,
          },
          note: {
            id: noteId,
            title: noteTitle,
            subject: noteSubject,
            course: finalCourse,
            branch: finalBranch,
            year: noteYear,
            fileSize: file.size,
            originalName: file.originalname,
            filePath: file.path,
          },
          method: isOver100MB
            ? "Direct MTProto High-Speed Stream (>=100MB Zero-RAM)"
            : (isLargeFile ? "Direct Async MTProto (>50MB)" : "Student Web Portal Upload"),
        }).catch((err) => console.warn("[UPLOAD-TELEGRAM-NOTICE] Dispatch error:", err.message));
      } else {
        noteId = `note-${Date.now()}`;
      }

      const isOver100MB = file.size >= (DIRECT_MTPROTO_SIZE_BYTES || 100 * 1024 * 1024);
      const isLargeFile = file.size > 50 * 1024 * 1024; // Files >50MB bypass memory cache and stream directly via async MTProto

      // Initialize Realtime Pipeline Tracking
      recordPipelineStart({
        noteId,
        title: noteTitle,
        originalName: file.originalname,
        fileSize: file.size,
        formattedSize: formatRealSize(file.size),
        mimeType: file.mimetype,
        branch: finalBranch,
        subject: noteSubject,
        course: finalCourse,
        year: noteYear,
        uploaderEmail: req.user?.email || "student@freestudymaterial.com",
        uploaderName: req.user?.name || "Student Contributor",
        uploaderIp: getClientIp(req),
        clientSpeed: req.body.clientSpeed || (isOver100MB ? "Direct MTProto Stream (>=100MB Zero-RAM)" : (isLargeFile ? "Async MTProto Direct Stream (>50MB)" : "High Speed Direct Transfer")),
        clientElapsed: req.body.clientElapsed || "1.2s",
      });

      // Enqueue to Async Background Processing Worker
      enqueueUpload({
        noteId,
        tempFilePath: file.path,
        originalName: file.originalname,
        mimeType: file.mimetype,
        isLargeFile,
        isDirectMtproto: isOver100MB,
        fileSize: file.size,
        clientCompressed: req.body?.clientCompressed === "true",
        meta: {
          title: noteTitle,
          subject: noteSubject,
          branch: finalBranch,
          course: finalCourse,
          year: noteYear,
          isDirectMtproto: isOver100MB,
          clientCompressed: req.body?.clientCompressed === "true",
        },
      });

      // Instant receipt response (< 2 seconds)
      return res.status(202).json({
        success: true,
        message: "Note uploaded successfully! Background engine is optimizing & syncing.",
        noteId,
        status: "processing",
        meta: {
          title: noteTitle,
          branch: finalBranch,
          size: file.size,
        },
      });
    } catch (err) {
      console.error("[UPLOAD] Ingestion error:", err);
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(500).json({ success: false, message: "Upload failed: " + err.message });
    }
  }
);

/**
 * GET /api/upload/status/:id
 */
router.get("/status/:id", (req, res) => {
  const { id } = req.params;
  const status = getJobStatus(id);

  if (!status) {
    return res.json({
      noteId: id,
      status: "ready",
      stage: "Completed & Ready in Cloud",
      progress: 100,
    });
  }

  return res.json(status);
});

/**
 * POST /api/upload/detect-metadata
 * Reads PDF filename + Page-1 extracted text to return clean Title, Subject, Branch, Course, Year & Description.
 * Uses free LLM providers when configured, always falling back safely to deterministic parser rules.
 */
router.post("/detect-metadata", authenticateToken, requireAuth, async (req, res) => {
  try {
    const filename = String(req.body?.filename || "").slice(0, 180);
    const firstPageText = String(req.body?.firstPageText || "").slice(0, 2200);
    const existingBranches = Array.isArray(req.body?.existingBranches)
      ? req.body.existingBranches.slice(0, 40).map((b) => String(b).trim()).filter(Boolean)
      : [];

    const fallback = parseAcademicMetadata({ filename, firstPageText, existingBranches });

    // Skip slow external LLM call if there is no text beyond filename and local parser is already confident
    if (firstPageText.trim().length < 30 && fallback.confidence === "high") {
      return res.json({ success: true, metadata: fallback, source: "smart-parser" });
    }

    const prompt = `Extract clean academic metadata from this study PDF filename and Page-1 excerpt.
Return STRICT JSON ONLY (no markdown fences, no commentary) with exact keys:
{"title":"...", "subject":"...", "branch":"...", "course":"B.Tech|M.Tech|BCA|MCA|B.Sc|Diploma|MBA", "year":"1st Year|2nd Year|3rd Year|4th Year|All Years / General", "description":"..."}

Rules:
- Allowed branch examples: ${existingBranches.length ? existingBranches.join(", ") : "CSE, AIML, ECE, EE, ME, CE, IT, 1st Year, All"}.
- Title should be crisp, readable, max 80 chars, removing junk like "compressed", "ilovepdf", underscores.
- Description should be a helpful 1-line summary (max 160 chars).

Filename: ${filename || "Unknown.pdf"}
Page-1 Text:
${firstPageText || "(none)"}`;

    const providers = [
      isProviderConfigured("nvidia") ? queryNvidiaText : null,
      isProviderConfigured("github") ? queryGitHubModels : null,
      isProviderConfigured("openrouter") ? queryOpenRouter : null,
    ].filter(Boolean);

    for (const callAi of providers) {
      try {
        const aiReply = await callAi(prompt, "", null, null, {
          rawPrompt: "You output strict, valid single-line JSON only.",
          timeoutMs: 6500,
          maxTokens: 260,
        });
        const rawText = String(aiReply?.answer || "")
          .replace(/^```(?:json)?/i, "")
          .replace(/```$/i, "")
          .trim();
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          const merged = {
            title: String(parsed.title || fallback.title).trim().slice(0, 120) || fallback.title,
            subject: String(parsed.subject || fallback.subject).trim().slice(0, 80) || fallback.subject,
            branch: String(parsed.branch || fallback.branch).trim().slice(0, 40) || fallback.branch,
            course: String(parsed.course || fallback.course).trim().slice(0, 30) || fallback.course,
            year: String(parsed.year || fallback.year).trim().slice(0, 40) || fallback.year,
            description: String(parsed.description || fallback.description).trim().slice(0, 220) || fallback.description,
            unitTag: fallback.unitTag,
            subjectCode: fallback.subjectCode,
            confidence: "high",
            source: aiReply.provider || "ai-detected",
          };
          return res.json({ success: true, metadata: merged, source: merged.source });
        }
      } catch (_) {}
    }

    return res.json({ success: true, metadata: fallback, source: "smart-parser" });
  } catch (err) {
    return res.json({
      success: true,
      metadata: parseAcademicMetadata({ filename: req.body?.filename || "" }),
      source: "smart-parser-fallback",
    });
  }
});

module.exports = router;
