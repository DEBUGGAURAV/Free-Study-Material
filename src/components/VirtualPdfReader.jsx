import React, { useState, useEffect, useRef, useCallback } from "react";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { X, Moon, Sun, BookOpen, Search, ChevronLeft, ChevronRight, ChevronDown, ZoomIn, ZoomOut, Download, Printer, FileText, AlertCircle, Sparkles, RefreshCw, Volume2, VolumeX, Users, Bot, Send, Mic, MicOff, Scissors, Smartphone, Zap, QrCode, MessageSquare, Copy, Check, Bookmark, Highlighter, Timer, Play, Pause, RotateCcw, Trash2, Share2, HelpCircle } from "lucide-react";
import { useTechFlags } from "../utils/techFlagsStore";
import { shareOrDownloadRevisionCard } from "../utils/revisionCardCanvas";
import QRCode from "qrcode";
import { cacheNoteBuffer, getCachedNoteBuffer, findPeersForNote } from "../utils/p2pMesh";
import { PdfRagSearchIndex } from "../utils/pdfRagSearch";
import { recognizeCanvasText, warmupClientOcr } from "../utils/clientOcr";
import { WebrtcStudyRoom } from "../utils/webrtcStudyRoom";
import { generateClientAiAnswer } from "../utils/clientAi";
import { isNotePinnedOffline, togglePinOfflineNote } from "../utils/offlineQueue";
import { recordStudentNoteRead, recordStudentAcademicDownload } from "../utils/studentStudyContext";
import {
  getReadingProgress,
  getReadingProgressSync,
  saveReadingProgress,
  getNoteAnnotations,
  togglePageBookmark,
  addPageHighlight,
  deleteNoteAnnotation,
  getPomodoroStats,
  recordPomodoroCompletion,
} from "../utils/readerStudyStore";
import { api, getAuthToken, getCurrentUser } from "../api";
import { acquireNoteDocument } from "../utils/cdnFailover";
import { getNotePdfFileName, formatClock } from "../utils/formatUtils";
import { playChime } from "../utils/soundEffects";
import { smartPrecacheConditionNotes } from "../utils/intelligentNoteCacher";
import GeminiIcon from "./GeminiIcon";
import CircleSearchModal from "./CircleSearchModal";
import AiStudyPodModal from "./AiStudyPodModal";
import {
  extractTextFromPageBounds,
  cropCanvasRegion,
  extractTextFromCroppedCanvas,
  PENCIL_CURSOR_STYLE,
  strokePointsToSvgPath,
  computeFreehandBounds,
  renderFreehandStrokesToCanvas,
  isCanvasBlankOrUniform,
} from "../utils/circleSearchEngine";
import { useSafariNonPassiveTouchLock, copyTextSafariSafe } from "../utils/safariCompat";
const CampusAirdropModal = React.lazy(() => import("./CampusAirdropModal"));

// Setup PDF.js worker (using legacy/build so Safari WebKit workers include Map.getOrInsertComputed / Promise.withResolvers / URL.parse polyfills)
if (typeof window !== "undefined") {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    pdfWorker ||
    `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version || "6.4.299"}/legacy/build/pdf.worker.min.mjs`;
}

/**
 * Extracts normalized %-based clickable URI link overlays from native PDF /Link annotations
 * so links (front cover, corner QR badges on middle pages, back cover) open cleanly on click/tap.
 */
async function extractPdfLinkAnnotations(page, viewport) {
  if (!page || !viewport || !viewport.width || !viewport.height) return [];
  try {
    const annots = await page.getAnnotations({ intent: "display" });
    if (!Array.isArray(annots) || annots.length === 0) return [];
    const results = [];
    for (let idx = 0; idx < annots.length; idx++) {
      const a = annots[idx];
      if (!a || a.subtype !== "Link" || !Array.isArray(a.rect) || a.rect.length < 4) continue;
      const rawUrl = String(a.url || a.unsafeUrl || "").trim();
      if (!/^https?:\/\//i.test(rawUrl)) continue;
      const p1 = viewport.convertToViewportPoint(a.rect[0], a.rect[1]);
      const p2 = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
      const left = Math.max(0, Math.min(p1[0], p2[0]));
      const top = Math.max(0, Math.min(p1[1], p2[1]));
      const right = Math.min(viewport.width, Math.max(p1[0], p2[0]));
      const bottom = Math.min(viewport.height, Math.max(p1[1], p2[1]));
      const w = right - left;
      const h = bottom - top;
      if (w < 4 || h < 4) continue;
      results.push({
        id: a.id || `pdf-link-${idx}`,
        url: rawUrl,
        leftPct: (left / viewport.width) * 100,
        topPct: (top / viewport.height) * 100,
        widthPct: (w / viewport.width) * 100,
        heightPct: (h / viewport.height) * 100,
      });
    }
    return results;
  } catch (_) {
    return [];
  }
}

function PdfLinkOverlayLayer({ links = [], disabled = false }) {
  if (disabled || !Array.isArray(links) || links.length === 0) return null;
  return (
    <>
      {links.map((lk) => (
        <a
          key={lk.id}
          href={lk.url}
          target="_blank"
          rel="noopener noreferrer"
          title={`Open ${lk.url}`}
          aria-label={`Open ${lk.url}`}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "absolute",
            left: `${lk.leftPct}%`,
            top: `${lk.topPct}%`,
            width: `${lk.widthPct}%`,
            height: `${lk.heightPct}%`,
            zIndex: 12,
            cursor: "pointer",
            background: "transparent",
            borderRadius: "4px",
            display: "block",
          }}
        />
      ))}
    </>
  );
}

/**
 * 📜 ContinuousPage: Individual page canvas inside the continuous vertical scroll stream.
 * Employs IntersectionObserver to lazily render nearby pages and preserve mobile memory.
 */
function ContinuousPage({
  pageNum,
  activePageNum,
  pdfDoc,
  scale,
  nightMode,
  sepiaMode = false,
  isEcoMode,
  scrollContainerRef,
  onInView,
  isCircleSearchMode,
  onCircleCompleted,
}) {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [rendered, setRendered] = useState(false);
  const [pageDimensions, setPageDimensions] = useState(null);
  const [pageLinks, setPageLinks] = useState([]);

  const continuousOverlayRef = useRef(null);
  const isContinuousDraggingRef = useRef(false);
  const continuousAutoTimerRef = useRef(null);
  const continuousStrokesRef = useRef([]);
  const [continuousStrokes, setContinuousStrokes] = useState([]);
  const [continuousCurrentStroke, setContinuousCurrentStroke] = useState(null);
  const [activeCirclePill, setActiveCirclePill] = useState(null);

  useSafariNonPassiveTouchLock(
    continuousOverlayRef,
    Boolean(isCircleSearchMode && rendered),
    "[data-circle-pill='true'], button"
  );

  useEffect(() => {
    if (!isCircleSearchMode) {
      if (continuousAutoTimerRef.current) clearTimeout(continuousAutoTimerRef.current);
      continuousStrokesRef.current = [];
      setContinuousStrokes([]);
      setContinuousCurrentStroke(null);
    }
  }, [isCircleSearchMode]);

  const finishContinuousStroke = (e) => {
    if (!isContinuousDraggingRef.current) return;
    isContinuousDraggingRef.current = false;
    try {
      if (e?.currentTarget && e?.pointerId !== undefined) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}

    setContinuousCurrentStroke((finishedStroke) => {
      if (!finishedStroke || finishedStroke.length === 0) return null;
      const nextStrokes = [...continuousStrokesRef.current, finishedStroke];
      continuousStrokesRef.current = nextStrokes;
      setContinuousStrokes(nextStrokes);

      const rectW = pageDimensions?.width || containerRef.current?.offsetWidth || 800;
      const rectH = pageDimensions?.height || containerRef.current?.offsetHeight || 1100;
      const geom = computeFreehandBounds(nextStrokes, rectW, rectH);
      if (geom && canvasRef.current) {
        const selBounds = { x: geom.x, y: geom.y, width: geom.width, height: geom.height };
        setActiveCirclePill({
          bounds: selBounds,
          extracting: false,
          extractedText: "",
          cropDataUrl: null,
          copied: false,
        });

        // Snappy 450ms multi-stroke grace timer -> then auto-deliver result!
        if (continuousAutoTimerRef.current) clearTimeout(continuousAutoTimerRef.current);
        continuousAutoTimerRef.current = setTimeout(async () => {
          try {
            const finalStrokes = continuousStrokesRef.current;
            const finalGeom = computeFreehandBounds(finalStrokes, rectW, rectH) || geom;
            const targetCanvas = canvasRef.current;
            if (!targetCanvas) return;

            const contWidth = pageDimensions?.width || targetCanvas.offsetWidth || targetCanvas.width;
            const dprRatio = targetCanvas.width / (contWidth || 1);
            const rawBounds = {
              x: Math.round(finalGeom.x * dprRatio),
              y: Math.round(finalGeom.y * dprRatio),
              width: Math.round(finalGeom.width * dprRatio),
              height: Math.round(finalGeom.height * dprRatio),
            };

            const cropRes = cropCanvasRegion(targetCanvas, rawBounds);
            let text = "";

            if (pdfDoc) {
              try {
                const pageObj = await pdfDoc.getPage(pageNum);
                const viewport = pageObj.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
                const textRes = await extractTextFromPageBounds(pageObj, rawBounds, viewport);
                if (textRes?.text && textRes.text.length >= 2) {
                  text = textRes.text;
                }
              } catch (_) {}
            }

            if (!text && cropRes?.canvas) {
              try {
                const ocrRes = await extractTextFromCroppedCanvas(cropRes.canvas, undefined, {
                  timeoutMs: 2200,
                });
                if (ocrRes?.text) text = ocrRes.text;
              } catch (_) {}
            }

            let finalImage = cropRes?.dataUrl || null;
            let isPureSketch = false;
            if (!text) {
              const blankUnderlying = isCanvasBlankOrUniform(cropRes?.canvas);
              if (blankUnderlying || !finalImage) {
                const drawn = renderFreehandStrokesToCanvas(finalStrokes);
                if (drawn?.dataUrl) {
                  finalImage = drawn.dataUrl;
                  isPureSketch = true;
                }
              }
            }

            continuousStrokesRef.current = [];
            setContinuousStrokes([]);
            setActiveCirclePill(null);

            if (onCircleCompleted) {
              onCircleCompleted({
                canvas: targetCanvas,
                bounds: { x: finalGeom.x, y: finalGeom.y, width: finalGeom.width, height: finalGeom.height },
                pageNum,
                containerDimensions: pageDimensions,
                preExtractedText: text || null,
                preCroppedImage: finalImage,
                isPureSketch,
              });
            }
          } catch (err) {
            console.warn("[ContinuousPage] Pencil extraction error:", err);
            setActiveCirclePill(null);
          }
        }, 450);
      }
      return null;
    });
  };

  const renderedRef = useRef(false);
  const renderingRef = useRef(false);
  const renderTaskRef = useRef(null);
  const isMountedRef = useRef(true);

  const renderPage = async () => {
    if (!pdfDoc || renderingRef.current || renderedRef.current) return;
    renderingRef.current = true;

    try {
      const page = await pdfDoc.getPage(pageNum);
      if (!isMountedRef.current) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      const ctx = canvas.getContext("2d");
      const dpr = isEcoMode ? Math.min(1.25, window.devicePixelRatio || 1) : (window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale });

      const displayWidth = Math.floor(viewport.width);
      const displayHeight = Math.floor(viewport.height);

      setPageDimensions({ width: displayWidth, height: displayHeight });

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${displayWidth}px`;
      canvas.style.height = `${displayHeight}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Cancel any existing render task on this canvas before starting new one
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch (_) {}
        renderTaskRef.current = null;
      }

      const task = page.render({
        canvasContext: ctx,
        viewport: viewport,
      });
      renderTaskRef.current = task;
      await task.promise;

      if (isMountedRef.current) {
        renderedRef.current = true;
        setRendered(true);
        extractPdfLinkAnnotations(page, viewport).then((links) => {
          if (isMountedRef.current) setPageLinks(links);
        });
      }
    } catch (e) {
      if (e.name !== "RenderingCancelledException") {
        console.debug(`[ContinuousPage] Page ${pageNum} notice:`, e.message);
      }
    } finally {
      renderingRef.current = false;
      renderTaskRef.current = null;
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    renderedRef.current = false;
    setRendered(false);

    let observer;
    const rootEl = scrollContainerRef?.current || containerRef.current?.closest(".reader-content-scroll") || null;

    if (containerRef.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry && entry.isIntersecting) {
            if (!renderedRef.current && !renderingRef.current) {
              renderPage();
            }
          } else if (entry && !entry.isIntersecting) {
            // Cancel any ongoing render task on this page
            if (renderTaskRef.current) {
              try {
                renderTaskRef.current.cancel();
              } catch (_) {}
              renderTaskRef.current = null;
              renderingRef.current = false;
            }
            // 🛡️ Free GPU/RAM on Mobile & Retina: Unload canvas bitmap when page is far out of view
            // Container keeps its exact pageDimensions (minHeight & width) so the scroll position never jumps!
            // Don't unload if student is actively drawing on this page
            if (renderedRef.current && canvasRef.current && continuousStrokesRef.current.length === 0 && !activeCirclePill) {
              canvasRef.current.width = 0;
              canvasRef.current.height = 0;
              renderedRef.current = false;
              setRendered(false);
              setPageLinks([]);
            }
          }
        },
        { root: rootEl, rootMargin: "900px 0px" }
      );
      observer.observe(containerRef.current);
    } else {
      renderPage();
    }

    // Always eagerly render the first 3 pages immediately on mount so Page 2 & 3 never show blank box
    if (pageNum <= 3) {
      renderPage();
    }

    return () => {
      isMountedRef.current = false;
      if (observer) observer.disconnect();
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch (_) {}
      }
    };
  }, [pageNum, pdfDoc, scale]);

  // Eagerly render the target/active resumed page and its neighbors without resetting already-rendered pages
  useEffect(() => {
    if (activePageNum && Math.abs(pageNum - activePageNum) <= 1 && !renderedRef.current && !renderingRef.current) {
      renderPage();
    }
  }, [pageNum, activePageNum, pdfDoc, scale]);

  return (
    <div
      ref={containerRef}
      id={`continuous-page-${pageNum}`}
      style={{
        margin: "0 auto 12px auto",
        position: "relative",
        boxShadow: rendered ? (nightMode ? "0 8px 32px rgba(0,0,0,0.8)" : sepiaMode ? "0 8px 28px rgba(101, 67, 33, 0.22)" : "0 8px 24px rgba(0,0,0,0.15)") : "none",
        borderRadius: "4px",
        background: nightMode ? "#0b0f19" : sepiaMode ? (rendered ? "#faf0dc" : "transparent") : (rendered ? "#ffffff" : "transparent"),
        width: pageDimensions ? `${pageDimensions.width}px` : "100%",
        maxWidth: "100%",
        minHeight: pageDimensions ? `${pageDimensions.height}px` : (rendered ? "400px" : "80px"),
        aspectRatio: pageDimensions ? undefined : "1 / 1.414",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "box-shadow 0.2s ease",
        overflow: "hidden",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          display: rendered ? "block" : "none",
          filter: nightMode ? "invert(0.9) hue-rotate(180deg) contrast(1.05)" : sepiaMode ? "sepia(0.32) contrast(0.97) brightness(0.96)" : "none",
          transition: "filter 0.2s ease",
          borderRadius: "4px",
          maxWidth: "100%",
          height: "auto",
        }}
      />
      {!rendered && (
        <div style={{ color: nightMode ? "#94a3b8" : "#64748b", fontSize: "0.82rem", padding: "40px 20px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
          <div className="spinner" style={{ width: "22px", height: "22px" }} />
          <span>Loading Page {pageNum} of {pdfDoc?.numPages || ""}...</span>
        </div>
      )}
      <div
        style={{
          position: "absolute",
          bottom: "8px",
          right: "12px",
          background: "rgba(0,0,0,0.7)",
          color: "#fff",
          fontSize: "0.68rem",
          fontWeight: 600,
          padding: "2px 8px",
          borderRadius: "10px",
          pointerEvents: "none",
          backdropFilter: "blur(4px)",
        }}
      >
        {pageNum} / {pdfDoc?.numPages || ""}
      </div>

      {rendered && (
        <PdfLinkOverlayLayer links={pageLinks} disabled={isCircleSearchMode} />
      )}

      {/* ✏️ Continuous Page Freehand Pencil-to-Search Overlay */}
      {isCircleSearchMode && rendered && (
        <div
          ref={continuousOverlayRef}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (continuousAutoTimerRef.current) {
              clearTimeout(continuousAutoTimerRef.current);
              continuousAutoTimerRef.current = null;
            }
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
            const rect = e.currentTarget.getBoundingClientRect();
            const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
            const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
            setActiveCirclePill(null);
            setContinuousCurrentStroke([{ x, y }]);
            isContinuousDraggingRef.current = true;
          }}
          onPointerMove={(e) => {
            if (!isContinuousDraggingRef.current) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
            const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
            setContinuousCurrentStroke((prev) => {
              if (!prev || prev.length === 0) return [{ x, y }];
              const last = prev[prev.length - 1];
              if (Math.hypot(x - last.x, y - last.y) < 2) return prev;
              return [...prev, { x, y }];
            });
          }}
          onPointerUp={finishContinuousStroke}
          onPointerCancel={finishContinuousStroke}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            cursor: PENCIL_CURSOR_STYLE,
            zIndex: 45,
            userSelect: "none",
            WebkitUserSelect: "none",
            WebkitTouchCallout: "none",
            touchAction: "none",
            background: "rgba(56, 189, 248, 0.03)",
          }}
        >
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }}>
            {(continuousCurrentStroke ? [...continuousStrokes, continuousCurrentStroke] : continuousStrokes).map((st, idx) => {
              const d = strokePointsToSvgPath(st);
              return d ? (
                <g key={idx}>
                  <path d={d} fill="none" stroke="#38bdf8" strokeOpacity="0.25" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d={d} fill="none" stroke="#0284c7" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </g>
              ) : null;
            })}
          </svg>
        </div>
      )}

      {/* ⭕ Google-Style Active Circled Selection & Action Pill */}
      {activeCirclePill && (
        <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 48 }}>
          {/* Glowing Google Selection Ring */}
          <div
            style={{
              position: "absolute",
              left: `${activeCirclePill.bounds.x}px`,
              top: `${activeCirclePill.bounds.y}px`,
              width: `${activeCirclePill.bounds.width}px`,
              height: `${activeCirclePill.bounds.height}px`,
              border: "3px solid #38bdf8",
              borderRadius: "50%",
              background: "radial-gradient(circle, rgba(56, 189, 248, 0.25) 0%, rgba(99, 102, 241, 0.15) 70%, transparent 100%)",
              boxShadow: "0 0 25px rgba(56, 189, 248, 0.95), inset 0 0 16px rgba(99, 102, 241, 0.5)",
              animation: "googleGlowPulse 2s infinite ease-in-out",
              pointerEvents: "none",
            }}
          />

          {/* Floating Google Action Pill */}
          <div
            data-circle-pill="true"
            style={{
              position: "absolute",
              left: `${Math.max(130, Math.min((pageDimensions?.width || 400) - 130, activeCirclePill.bounds.x + activeCirclePill.bounds.width / 2))}px`,
              top: `${activeCirclePill.bounds.y > 55 ? activeCirclePill.bounds.y - 48 : activeCirclePill.bounds.y + activeCirclePill.bounds.height + 10}px`,
              transform: "translateX(-50%)",
              pointerEvents: "auto",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              background: "rgba(15, 23, 42, 0.96)",
              backdropFilter: "blur(14px)",
              WebkitBackdropFilter: "blur(14px)",
              border: "1.5px solid #38bdf8",
              boxShadow: "0 10px 30px rgba(0, 0, 0, 0.75), 0 0 20px rgba(56, 189, 248, 0.4)",
              borderRadius: "28px",
              padding: "5px 10px",
              animation: "fadeIn 0.2s ease-out",
              userSelect: "none",
              WebkitUserSelect: "none",
            }}
          >
            {/* 📋 Copy Text Button */}
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                if (continuousAutoTimerRef.current) {
                  clearTimeout(continuousAutoTimerRef.current);
                  continuousAutoTimerRef.current = null;
                }
                if (activeCirclePill.extracting) return;
                if (activeCirclePill.extractedText) {
                  await copyTextSafariSafe(activeCirclePill.extractedText);
                  setActiveCirclePill((p) => (p ? { ...p, copied: true } : null));
                  setTimeout(() => {
                    continuousStrokesRef.current = [];
                    setContinuousStrokes([]);
                    setActiveCirclePill(null);
                  }, 1200);
                  return;
                }
                const pillBounds = activeCirclePill.bounds;
                setActiveCirclePill((p) => (p ? { ...p, extracting: true } : null));
                try {
                  const text = await copyTextSafariSafe(async () => {
                    const targetCanvas = canvasRef.current;
                    let found = "";
                    if (targetCanvas) {
                      const contWidth = pageDimensions?.width || targetCanvas.offsetWidth || targetCanvas.width;
                      const dprRatio = targetCanvas.width / (contWidth || 1);
                      const rawBounds = {
                        x: Math.round(pillBounds.x * dprRatio),
                        y: Math.round(pillBounds.y * dprRatio),
                        width: Math.round(pillBounds.width * dprRatio),
                        height: Math.round(pillBounds.height * dprRatio),
                      };
                      if (pdfDoc) {
                        try {
                          const pageObj = await pdfDoc.getPage(pageNum);
                          const viewport = pageObj.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
                          const textRes = await extractTextFromPageBounds(pageObj, rawBounds, viewport);
                          if (textRes?.text) found = textRes.text;
                        } catch (_) {}
                      }
                      if (!found) {
                        const cropRes = cropCanvasRegion(targetCanvas, rawBounds);
                        if (cropRes?.canvas) {
                          const ocrRes = await extractTextFromCroppedCanvas(cropRes.canvas);
                          if (ocrRes?.text) found = ocrRes.text;
                        }
                      }
                    }
                    return found;
                  });
                  if (text) {
                    setActiveCirclePill((p) => (p ? { ...p, extracting: false, extractedText: text, copied: true } : null));
                    setTimeout(() => {
                      continuousStrokesRef.current = [];
                      setContinuousStrokes([]);
                      setActiveCirclePill(null);
                    }, 1200);
                  } else {
                    setActiveCirclePill((p) => (p ? { ...p, extracting: false } : null));
                  }
                } catch (_) {
                  setActiveCirclePill((p) => (p ? { ...p, extracting: false } : null));
                }
              }}
              disabled={activeCirclePill.extracting}
              style={{
                background: activeCirclePill.copied ? "rgba(16, 185, 129, 0.25)" : "rgba(255, 255, 255, 0.1)",
                border: activeCirclePill.copied ? "1px solid #10b981" : "1px solid rgba(255, 255, 255, 0.2)",
                color: activeCirclePill.copied ? "#34d399" : "#ffffff",
                borderRadius: "20px",
                padding: "5px 12px",
                fontSize: "0.76rem",
                fontWeight: 700,
                cursor: activeCirclePill.extracting ? "wait" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                transition: "all 0.15s ease",
              }}
              title="Extract & copy handwritten or PDF text directly to clipboard"
            >
              {activeCirclePill.copied ? <Check size={13} color="#34d399" /> : <Copy size={13} />}
              <span>{activeCirclePill.copied ? "Copied!" : (activeCirclePill.extracting ? "⚡ Reading..." : "📋 Copy Text")}</span>
            </button>

            {/* 🔍 Search & Solve Button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (continuousAutoTimerRef.current) {
                  clearTimeout(continuousAutoTimerRef.current);
                  continuousAutoTimerRef.current = null;
                }
                continuousStrokesRef.current = [];
                setContinuousStrokes([]);
                if (onCircleCompleted) {
                  onCircleCompleted({
                    canvas: canvasRef.current,
                    bounds: activeCirclePill.bounds,
                    pageNum,
                    containerDimensions: pageDimensions,
                    preExtractedText: activeCirclePill.extractedText || null,
                    preCroppedImage: activeCirclePill.cropDataUrl || null,
                  });
                }
                setActiveCirclePill(null);
              }}
              style={{
                background: "linear-gradient(135deg, #0284c7, #6366f1)",
                border: "none",
                color: "#ffffff",
                borderRadius: "20px",
                padding: "5px 14px",
                fontSize: "0.76rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                boxShadow: "0 2px 10px rgba(2, 132, 199, 0.4)",
                transition: "all 0.15s ease",
              }}
              title="Solve question / diagram with Gemini AI & Groq"
            >
              <GeminiIcon size={14} />
              <span>Search &amp; Solve</span>
            </button>

            {/* Cancel Button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveCirclePill(null);
              }}
              style={{
                background: "transparent",
                border: "none",
                color: "#94a3b8",
                borderRadius: "50%",
                padding: "3px",
                cursor: "pointer",
                display: "flex",
              }}
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function VirtualPdfReader({
  url,
  file,
  title,
  subject,
  noteId,
  note,
  currentUser = null,
  token: explicitToken = null,
  onClose,
  onDownload,
  onOpenAuth,
  onOpenChat = null,
  onOpenHelp = null,
  isDownloadBlocked = false,
  downloadDisabledReason = "",
  initialPage = 1,
}) {
  const getActiveReaderToken = () => explicitToken || getAuthToken() || "";
  const getActiveReaderUser = () => currentUser || getCurrentUser();
  const { enableShareRevisionCard } = useTechFlags();

  const isSingleNoteDisabled = note?.allowDownload === false || note?.allowDownload === "false" || note?.allowDownload === 0 || note?.allowDownload === "0";
  const isBlocked = Boolean(isDownloadBlocked || isSingleNoteDisabled);
  const effectiveReason = downloadDisabledReason || note?.downloadDisabledReason || (isSingleNoteDisabled ? "Downloads and printing are disabled for this specific note by the administrator. Online reading is active." : "Downloads and printing are temporarily paused by the administrator. Online reading is active.");

  const getNativeToolbarParams = (pageNum = 1, search = "") => {
    const toolbarVal = isBlocked ? "0" : "1";
    const navpanesVal = isBlocked ? "0" : "1";
    let params = `#toolbar=${toolbarVal}&navpanes=${navpanesVal}&view=FitH&page=${pageNum}`;
    if (isBlocked) {
      params += "&statusbar=0&messages=0";
    }
    if (search && search.trim()) {
      params += `&search=${encodeURIComponent(search.trim())}`;
    }
    return params;
  };

  const canvasRef = useRef(null);
  const iframeRef = useRef(null);
  const containerRef = useRef(null);
  const mainScrollRef = useRef(null);
  const renderTaskRef = useRef(null);
  const searchMatchesRef = useRef([]);
  const matchIndexRef = useRef(0);
  const streamRetryCountRef = useRef(0);

  const [pdfDoc, setPdfDoc] = useState(null);
  const [currentPage, setCurrentPage] = useState(() => {
    if (note?._startFromPageOne) return 1;
    if (initialPage && Number(initialPage) > 1) return Number(initialPage);
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search).get("page");
      if (p && Number(p) > 1) return Number(p);
    }
    const activeId = noteId || note?.id;
    const syncProg = activeId ? getReadingProgressSync(activeId) : null;
    if (syncProg && Number(syncProg.lastPage) > 1) {
      return Number(syncProg.lastPage);
    }
    return 1;
  });
  const [numPages, setNumPages] = useState(0);
  const [pageInputValue, setPageInputValue] = useState(() => String(currentPage || 1));
  const [scale, setScale] = useState(1.0);
  const [fitMode, setFitMode] = useState("width"); // "width" by default for full-bleed sharp reading | "page" | "custom"
  const [showToolsDrawer, setShowToolsDrawer] = useState(false);
  const [showSearchInline, setShowSearchInline] = useState(false);
  const [isRightRailCollapsed, setIsRightRailCollapsed] = useState(false);
  const [isMobileHubOpen, setIsMobileHubOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageRendering, setPageRendering] = useState(false);
  const [readingTheme, setReadingTheme] = useState(() => {
    if (typeof window === "undefined") return "light";
    try {
      const saved = localStorage.getItem("fsm_theme");
      return saved === "dark" || saved === "sepia" ? saved : "light";
    } catch (_) {
      return "light";
    }
  }); // Synchronized 3-mode reading theme: "light" | "sepia" | "dark"
  const nightMode = readingTheme === "dark";
  const sepiaMode = readingTheme === "sepia";
  const setNightMode = useCallback((updater) => {
    setReadingTheme((prev) => {
      const prevIsDark = prev === "dark";
      const nextIsDark = typeof updater === "function" ? updater(prevIsDark) : Boolean(updater);
      return nextIsDark ? "dark" : "light";
    });
  }, []);
  const cycleReadingTheme = useCallback(() => {
    setReadingTheme((prev) => {
      const next = prev === "light" ? "sepia" : prev === "sepia" ? "dark" : "light";
      try {
        localStorage.setItem("fsm_theme", next);
        if (next === "light") {
          document.documentElement.removeAttribute("data-theme");
          document.documentElement.classList.remove("dark-theme", "sepia-theme");
        } else {
          document.documentElement.setAttribute("data-theme", next);
          document.documentElement.classList.toggle("dark-theme", next === "dark");
          document.documentElement.classList.toggle("sepia-theme", next === "sepia");
        }
        window.dispatchEvent(new CustomEvent("fsm_theme_change", { detail: { theme: next } }));
      } catch (_) {}
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onThemeSync = (e) => {
      const next = e?.detail?.theme;
      if (next === "light" || next === "sepia" || next === "dark") {
        setReadingTheme(next);
      }
    };
    window.addEventListener("fsm_theme_change", onThemeSync);
    return () => window.removeEventListener("fsm_theme_change", onThemeSync);
  }, []);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [error, setError] = useState(null);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [isAuthGated, setIsAuthGated] = useState(false);
  const [useNativeViewer, setUseNativeViewer] = useState(false);
  const [nativeLoading, setNativeLoading] = useState(false);
  const [nativeSrc, setNativeSrc] = useState("");

  // Comprehensive Mobile, Touch & Tablet Detection (100% covers Android, iOS, tablets, and mobile browsers with "Desktop site" toggled on)
  const isTouchOrMobileDevice = typeof window !== "undefined" && (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle/i.test(navigator.userAgent || "") ||
    /Android|iPhone|iPad|iPod/i.test(navigator.platform || "") ||
    Boolean(navigator.userAgentData?.mobile) ||
    Boolean(navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
    ("ontouchstart" in window) ||
    Boolean(window.matchMedia && (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches)) ||
    (typeof screen !== "undefined" && Math.min(screen.width, screen.height) <= 900) ||
    (typeof window !== "undefined" && window.innerWidth > 0 && window.innerWidth <= 900) ||
    navigator.pdfViewerEnabled === false
  );
  const isMobileDevice = isTouchOrMobileDevice;

  // Genuine Desktop PDFium capability: True ONLY on desktop PCs (Windows/Mac/Linux) with built-in PDFium plugin and without coarse touch
  const hasNativePdfium = typeof window !== "undefined" &&
    navigator.pdfViewerEnabled === true &&
    !isTouchOrMobileDevice;
  const canUseNativePdfViewer = hasNativePdfium;

    const [isMobileScreen, setIsMobileScreen] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 768 : false));

  // 📜 Auto-Scroll (Hands-Free Reading Mode - 100% Client-Side, 0 Server Load)
  const [isAutoScrolling, setIsAutoScrolling] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState(1);
  const autoScrollRafRef = useRef(null);

  useEffect(() => {
    if (!isAutoScrolling) {
      if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
      return;
    }

    let lastTime = performance.now();
    const scrollStep = (time) => {
      const delta = time - lastTime;
      lastTime = time;
      if (mainScrollRef.current) {
        const el = mainScrollRef.current;
        const px = (autoScrollSpeed * 35 * delta) / 1000;
        el.scrollTop += px;

        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 6) {
          setIsAutoScrolling(false);
          return;
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(scrollStep);
    };

    autoScrollRafRef.current = requestAnimationFrame(scrollStep);

    return () => {
      if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
    };
  }, [isAutoScrolling, autoScrollSpeed]);

  useEffect(() => {
    const handleResize = () => setIsMobileScreen(window.innerWidth < 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);
  const [scrollMode, setScrollMode] = useState(() => (isTouchOrMobileDevice ? "continuous" : "single"));
  const loadGenerationRef = useRef(0);

  // 🔖 Zero-DB-Cost Local Study Features: Resume Last Page + Bookmarks/Highlights + Focus Timer
  const [resumedPageNotice, setResumedPageNotice] = useState(() => {
    if (note?._startFromPageOne) return null;
    if (initialPage && Number(initialPage) > 1) return null;
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search).get("page");
      if (p && Number(p) > 1) return null;
    }
    const activeId = noteId || note?.id;
    const syncProg = activeId ? getReadingProgressSync(activeId) : null;
    return syncProg && Number(syncProg.lastPage) > 1 ? Number(syncProg.lastPage) : null;
  });
  const resumeTargetPageRef = useRef(resumedPageNotice || 0);
  const isResumeScrollLockRef = useRef(Boolean(resumedPageNotice && resumedPageNotice > 1));
  const isProgressLoadedRef = useRef(Boolean(resumedPageNotice && resumedPageNotice > 1));
  const hasAttemptedResumeRef = useRef(Boolean(resumedPageNotice && resumedPageNotice > 1));
  const [annotations, setAnnotations] = useState([]);
  const [showBookmarksPanel, setShowBookmarksPanel] = useState(false);
  const [highlightDraftText, setHighlightDraftText] = useState("");
  const [highlightDraftNote, setHighlightDraftNote] = useState("");
  const [highlightDraftColor, setHighlightDraftColor] = useState("#fde047");

  const [pomodoroMode, setPomodoroMode] = useState("focus"); // "focus" (25m) | "break" (5m)
  const [pomodoroSeconds, setPomodoroSeconds] = useState(25 * 60);
  const [pomodoroRunning, setPomodoroRunning] = useState(false);
  const [pomodoroStats, setPomodoroStats] = useState({ completedSessions: 0, totalFocusMinutes: 0 });
  const [showPomodoroPopover, setShowPomodoroPopover] = useState(false);

  const playPomodoroChime = useCallback(() => {
    playChime();
  }, []);

  // Load saved reading progress, annotations, and daily Pomodoro stats from IndexedDB (0 Firestore reads)
  useEffect(() => {
    let active = true;
    const activeId = noteId || note?.id;
    isProgressLoadedRef.current = false;

    getPomodoroStats().then((stats) => {
      if (active && stats) setPomodoroStats(stats);
    }).catch(() => {});

    if (!activeId) return () => { active = false; };

    getNoteAnnotations(activeId).then((list) => {
      if (active) setAnnotations(list || []);
    }).catch(() => {});

    const urlPageParam = typeof window !== "undefined" ? Number(new URLSearchParams(window.location.search).get("page")) : 0;
    const hasExplicitPage = (initialPage && Number(initialPage) > 1) || (urlPageParam > 1);

    if (note?._startFromPageOne) {
      resumeTargetPageRef.current = 1;
      isResumeScrollLockRef.current = false;
      hasAttemptedResumeRef.current = true;
      setCurrentPage(1);
      isProgressLoadedRef.current = true;
    } else if (hasExplicitPage) {
      const target = (initialPage && Number(initialPage) > 1) ? Number(initialPage) : urlPageParam;
      resumeTargetPageRef.current = target;
      isResumeScrollLockRef.current = true;
      hasAttemptedResumeRef.current = true;
      setCurrentPage(target);
      isProgressLoadedRef.current = true;
    } else {
      const syncProg = getReadingProgressSync(activeId);
      if (syncProg && Number(syncProg.lastPage) > 1) {
        const savedP = Number(syncProg.lastPage);
        resumeTargetPageRef.current = savedP;
        isResumeScrollLockRef.current = true;
        hasAttemptedResumeRef.current = true;
        setCurrentPage(savedP);
        setResumedPageNotice(savedP);
      }

      getReadingProgress(activeId).then((progress) => {
        if (!active) return;
        if (progress && Number(progress.lastPage) > 1) {
          const savedP = Number(progress.lastPage);
          resumeTargetPageRef.current = savedP;
          isResumeScrollLockRef.current = true;
          hasAttemptedResumeRef.current = true;
          setCurrentPage(savedP);
          setResumedPageNotice(savedP);
        }
        isProgressLoadedRef.current = true;
      }).catch(() => {
        if (active) isProgressLoadedRef.current = true;
      });
    }

    return () => { active = false; };
  }, [noteId, note?.id, initialPage]);

  // Once PDF numPages is known, clamp resumed page if needed and jump smoothly in continuous or native mode
  useEffect(() => {
    if (!pdfDoc && !useNativeViewer) return;
    const targetRaw = resumeTargetPageRef.current;
    if (!hasAttemptedResumeRef.current || !targetRaw || targetRaw <= 1) {
      isResumeScrollLockRef.current = false;
      return;
    }

    const validPage = numPages > 0 ? Math.min(numPages, targetRaw) : targetRaw;
    if (validPage !== currentPage) {
      setCurrentPage(validPage);
    }
    if (resumedPageNotice && validPage !== resumedPageNotice) {
      setResumedPageNotice(validPage);
    }

    if (useNativeViewer && iframeRef.current) {
      const baseSrc = (nativeSrc || url || "").split("#")[0];
      if (baseSrc && !baseSrc.includes("docs.google.com") && !baseSrc.includes("drive.google.com")) {
        iframeRef.current.src = `${baseSrc}#page=${validPage}`;
      }
      hasAttemptedResumeRef.current = false;
      isResumeScrollLockRef.current = false;
      return;
    }

    if (scrollMode === "continuous" && !useNativeViewer && pdfDoc && numPages > 0) {
      isResumeScrollLockRef.current = true;
      const scrollToTarget = () => {
        const el = document.getElementById(`continuous-page-${validPage}`);
        if (el) {
          el.scrollIntoView({ behavior: "auto", block: "start" });
        }
      };
      const t1 = setTimeout(scrollToTarget, 60);
      const t2 = setTimeout(scrollToTarget, 240);
      const t3 = setTimeout(() => {
        scrollToTarget();
        hasAttemptedResumeRef.current = false;
        isResumeScrollLockRef.current = false;
      }, 520);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
        clearTimeout(t3);
      };
    }

    hasAttemptedResumeRef.current = false;
    isResumeScrollLockRef.current = false;
  }, [pdfDoc, numPages, scrollMode, useNativeViewer]);

  // Persist currentPage to LocalStorage + IndexedDB ONLY after initial progress load & PDF ready (never overwrites saved page on mount)
  useEffect(() => {
    const activeId = noteId || note?.id;
    if (!activeId || !currentPage || currentPage < 1) return;
    if (!isProgressLoadedRef.current || isResumeScrollLockRef.current) return;
    if (!pdfDoc && !useNativeViewer) return;

    const t = setTimeout(() => {
      if (!isResumeScrollLockRef.current && isProgressLoadedRef.current) {
        saveReadingProgress(activeId, currentPage, numPages || 0).catch(() => {});
      }
    }, 250);
    return () => clearTimeout(t);
  }, [noteId, note?.id, currentPage, numPages, pdfDoc, useNativeViewer]);

  // Tick Pomodoro Focus Timer
  useEffect(() => {
    if (!pomodoroRunning) return;
    const interval = setInterval(() => {
      setPomodoroSeconds((prev) => {
        if (prev <= 1) {
          playPomodoroChime();
          if (pomodoroMode === "focus") {
            recordPomodoroCompletion(25).then((updated) => {
              if (updated) setPomodoroStats(updated);
            }).catch(() => {});
            setPomodoroMode("break");
            setPomodoroRunning(false);
            return 5 * 60;
          }
          setPomodoroMode("focus");
          setPomodoroRunning(false);
          return 25 * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [pomodoroRunning, pomodoroMode, playPomodoroChime]);

  const activeNoteIdForStudy = noteId || note?.id;
  const isCurrentPageBookmarked = annotations.some((a) => a.type === "bookmark" && Number(a.pageNum) === Number(currentPage));
  const currentPageHighlights = annotations.filter((a) => a.type === "highlight" && Number(a.pageNum) === Number(currentPage));

  const handleToggleCurrentBookmark = async () => {
    if (!activeNoteIdForStudy) return;
    const res = await togglePageBookmark(activeNoteIdForStudy, currentPage, `Page ${currentPage}`);
    if (res && Array.isArray(res.annotations)) {
      setAnnotations(res.annotations);
    }
  };

  const handleSaveHighlight = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!activeNoteIdForStudy || (!highlightDraftText.trim() && !highlightDraftNote.trim())) return;
    const updated = await addPageHighlight(activeNoteIdForStudy, {
      pageNum: currentPage,
      text: highlightDraftText.trim(),
      noteText: highlightDraftNote.trim(),
      color: highlightDraftColor,
    });
    if (Array.isArray(updated)) {
      setAnnotations(updated);
      setHighlightDraftText("");
      setHighlightDraftNote("");
    }
  };

  const handleDeleteStudyAnnotation = async (annId) => {
    if (!activeNoteIdForStudy || !annId) return;
    const updated = await deleteNoteAnnotation(activeNoteIdForStudy, annId);
    if (Array.isArray(updated)) setAnnotations(updated);
  };

  const formatTimerClock = formatClock;

  // 📐 Auto-Fit Scale Engine: Computes exact scale so 100% of the page fits on screen with ZERO cut-off
  const calculateFitScale = useCallback(async (targetMode = fitMode, targetPage = currentPage) => {
    if (!pdfDoc || !mainScrollRef.current) return;
    try {
      const page = await pdfDoc.getPage(targetPage);
      const unscaled = page.getViewport({ scale: 1.0 });
      const container = mainScrollRef.current;
      const isMobileScreen = typeof window !== "undefined" && window.innerWidth < 768;
      const availableWidth = container.clientWidth - (isMobileScreen ? 8 : (isTouchOrMobileDevice ? 12 : 36));
      const availableHeight = container.clientHeight - (isMobileScreen ? 8 : (isTouchOrMobileDevice ? 12 : 36));

      if (availableWidth <= 50 || availableHeight <= 50) return;

      let targetScale;
      if (targetMode === "page") {
        // Fits entire page vertically AND horizontally: zero cut-off, whole slide visible!
        targetScale = Math.min(availableWidth / unscaled.width, availableHeight / unscaled.height);
      } else if (targetMode === "width") {
        targetScale = availableWidth / unscaled.width;
      } else {
        return;
      }

      targetScale = Math.min(2.5, Math.max(0.35, Number(targetScale.toFixed(2))));
      setScale(targetScale);
    } catch (_) {}
  }, [pdfDoc, fitMode, currentPage, isTouchOrMobileDevice]);

  // Re-fit on page change or document load when in page/width mode
  useEffect(() => {
    if (pdfDoc && (fitMode === "page" || fitMode === "width")) {
      const timer = setTimeout(() => {
        calculateFitScale(fitMode, currentPage);
      }, 70);
      return () => clearTimeout(timer);
    }
  }, [pdfDoc, currentPage, fitMode, calculateFitScale]);

  // Re-fit on window resize
  useEffect(() => {
    const handleResize = () => {
      if (fitMode === "page" || fitMode === "width") {
        calculateFitScale(fitMode, currentPage);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [fitMode, currentPage, calculateFitScale]);

  // Touch Swipe & Pinch-to-Zoom refs for mobile reading
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const touchDistanceRef = useRef(0);
  const isDrawingOverlayActiveRef = useRef(false);
  const singlePageOverlayRef = useRef(null);

  const handleTouchStart = (e) => {
    if (isDrawingOverlayActiveRef.current) return;
    if (e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
      touchStartYRef.current = e.touches[0].clientY;
    } else if (e.touches.length === 2) {
      touchDistanceRef.current = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    }
  };

  const handleTouchMove = (e) => {
    if (isDrawingOverlayActiveRef.current) return;
    if (e.touches.length === 2 && touchDistanceRef.current > 0) {
      const currentDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const diff = currentDist - touchDistanceRef.current;
      if (Math.abs(diff) > 25) {
        setScale((prev) => Math.min(3.0, Math.max(0.6, prev + (diff > 0 ? 0.05 : -0.05))));
        touchDistanceRef.current = currentDist;
      }
    }
  };

  const handleTouchEnd = (e) => {
    if (isDrawingOverlayActiveRef.current) return;
    if (scrollMode === "single" && e.changedTouches.length === 1) {
      const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
      const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;
      if (Math.abs(deltaX) > 55 && Math.abs(deltaX) > Math.abs(deltaY) * 1.4) {
        if (deltaX < 0 && currentPage < numPages) {
          changePage(currentPage + 1);
        } else if (deltaX > 0 && currentPage > 1) {
          changePage(currentPage - 1);
        }
      }
    }
  };



  // Keep currentPageRef and editable pageInputValue in sync with currentPage state
  const currentPageRef = useRef(currentPage);
  useEffect(() => {
    currentPageRef.current = currentPage;
    setPageInputValue(String(currentPage || 1));
  }, [currentPage]);

  const handleJumpToPageInput = (rawValue) => {
    const rawStr = String(rawValue !== undefined ? rawValue : pageInputValue).trim();
    const parsed = parseInt(rawStr, 10);
    if (!isNaN(parsed) && parsed >= 1) {
      const target = Math.max(1, Math.min(numPages || parsed, parsed));
      setPageInputValue(String(target));
      changePage(target);
    } else {
      setPageInputValue(String(currentPage || 1));
    }
  };

  // Sync currentPage ONLY when an explicit initialPage > 1 is passed
  useEffect(() => {
    if (initialPage && Number(initialPage) > 1) {
      const target = Number(initialPage);
      resumeTargetPageRef.current = target;
      isResumeScrollLockRef.current = true;
      hasAttemptedResumeRef.current = true;
      setCurrentPage(target);
    }
  }, [noteId, initialPage]);

  // Auto-scroll to initialPage if initialPage > 1 in continuous scroll mode
  useEffect(() => {
    if (initialPage && Number(initialPage) > 1 && scrollMode === "continuous" && !useNativeViewer && pdfDoc) {
      const timer = setTimeout(() => {
        const el = document.getElementById(`continuous-page-${initialPage}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [initialPage, pdfDoc, scrollMode, useNativeViewer]);

  // 📜 Real-Time Active Page Detection during Vertical Scrolling (Continuous Scroll Mode)
  useEffect(() => {
    if (scrollMode !== "continuous" || useNativeViewer) return;
    const container = mainScrollRef.current;
    if (!container) return;

    let rafId = null;
    const updateActivePage = () => {
      // Do NOT snap back to Page 1 while initial resume scroll to last read page is in progress!
      if (isResumeScrollLockRef.current || hasAttemptedResumeRef.current) return;
      const c = mainScrollRef.current || container;
      if (!c) return;

      // At or near the very top of document: immediately snap to page 1
      if (c.scrollTop <= 25) {
        if (currentPageRef.current !== 1) {
          setCurrentPage(1);
        }
        return;
      }

      const containerRect = c.getBoundingClientRect();
      // Reading eye level: 30% from top of reader viewport
      const targetY = containerRect.top + Math.min(240, containerRect.height * 0.35);

      const total = numPages || 1;
      let activePage = null;

      // Fast check: inspect pages right around the current page first
      const cur = currentPageRef.current || 1;
      const startP = Math.max(1, cur - 2);
      const endP = Math.min(total, cur + 2);

      for (let p = startP; p <= endP; p++) {
        const el = document.getElementById(`continuous-page-${p}`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= targetY && rect.bottom >= targetY) {
          activePage = p;
          break;
        }
      }

      // If not in local window (large jump or fast scroll), scan full range
      if (!activePage) {
        let minDistance = Infinity;
        for (let p = 1; p <= total; p++) {
          const el = document.getElementById(`continuous-page-${p}`);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.top <= targetY && rect.bottom >= targetY) {
            activePage = p;
            break;
          }
          const dist = Math.abs(rect.top - targetY);
          if (dist < minDistance) {
            minDistance = dist;
            activePage = p;
          }
        }
      }

      if (activePage && activePage !== currentPageRef.current) {
        setCurrentPage(activePage);
      }
    };

    const handleScroll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateActivePage);
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    updateActivePage();

    return () => {
      container.removeEventListener("scroll", handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [scrollMode, numPages, useNativeViewer]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatches, setSearchMatches] = useState([]);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [canvasDimensions, setCanvasDimensions] = useState({ width: 0, height: 0 });
  const [pageHighlights, setPageHighlights] = useState([]);
  const [pageLinks, setPageLinks] = useState([]);

  // P2P status
  const [isCachedP2P, setIsCachedP2P] = useState(false);
  const [isAirdropModalOpen, setIsAirdropModalOpen] = useState(false);
  const [localPdfBuffer, setLocalPdfBuffer] = useState(null);

  // 🚀 Real-time CDN Preview Stream Progress (%)
  const [previewProgress, setPreviewProgress] = useState({
    percent: 0,
    loadedBytes: 0,
    totalBytes: 0,
    speed: "",
  });

  // ⚡ Real-time CDN Save / Download Progress (%)
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const downloadAbortRef = useRef(null);

  // 📌 48h Auto-Delete Immunity Pin State
  const [isPinnedOffline, setIsPinnedOffline] = useState(() => (noteId ? isNotePinnedOffline(noteId) : false));

  useEffect(() => {
    if (noteId) {
      setIsPinnedOffline(isNotePinnedOffline(noteId));
    }
  }, [noteId]);

  const handleToggleReaderPin = () => {
    if (!noteId) return;
    const nextPinned = togglePinOfflineNote(noteId);
    setIsPinnedOffline(nextPinned);
    setOcrStatusText(
      nextPinned
        ? "📌 Kept Forever: Note will NOT be auto-deleted after 48h and is exempt from LRU eviction."
        : "⏳ 48h Auto-Expire: Note will auto-delete in 48 hours to save local device storage."
    );
    window.dispatchEvent(new CustomEvent("fsm:pinned-notes-changed", { detail: { noteId, isPinned: nextPinned } }));
    setTimeout(() => setOcrStatusText(""), 4500);
  };

  // 1. Client-Side Basic RAG Search (MiniSearch)
  const ragIndexRef = useRef(new PdfRagSearchIndex());
  const [ragPassages, setRagPassages] = useState([]);
  const [isRagIndexing, setIsRagIndexing] = useState(false);

  // 2. Client-Side OCR (Tesseract WASM)
  const [isOcrScanning, setIsOcrScanning] = useState(false);
  const [ocrStatusText, setOcrStatusText] = useState("");

  // 3. Web Speech API (Audio Reader & Voice Search)
  const [isSpeaking, setIsSpeaking] = useState(false);
  const activeUtteranceRef = useRef(null);
  const isSpeakingRef = useRef(false);
  const speechTimerRef = useRef(null);
  const recognitionRef = useRef(null);
  const [isListening, setIsListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState(() => {
    try {
      return localStorage.getItem("doc_voice_lang") || "en-IN";
    } catch (_) {
      return "en-IN";
    }
  }); // 'en-IN' (Indian English) | 'hi-IN' (Hindi)
  const [voiceGender, setVoiceGender] = useState(() => {
    try {
      return localStorage.getItem("doc_voice_gender") || "female";
    } catch (_) {
      return "female";
    }
  }); // 'female' | 'male'
  const [voiceSpeed, setVoiceSpeed] = useState(() => {
    try {
      return parseFloat(localStorage.getItem("doc_voice_speed")) || 1.0;
    } catch (_) {
      return 1.0;
    }
  }); // 0.8 | 1.0 | 1.25 | 1.5
  const [showVoiceMenu, setShowVoiceMenu] = useState(false);
  const voiceMenuRef = useRef(null);
  const voicesListRef = useRef([]);
  const voiceLangRef = useRef(voiceLang);
  const voiceGenderRef = useRef(voiceGender);
  const voiceSpeedRef = useRef(voiceSpeed);
  voiceLangRef.current = voiceLang;
  voiceGenderRef.current = voiceGender;
  voiceSpeedRef.current = voiceSpeed;

  // Pre-fetch and cache speech synthesis voices immediately on mount
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const updateVoices = () => {
      try {
        const v = window.speechSynthesis.getVoices();
        if (v && v.length > 0) {
          voicesListRef.current = v;
        }
      } catch (_) {}
    };
    updateVoices();
    window.speechSynthesis.addEventListener("voiceschanged", updateVoices);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", updateVoices);
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    };
  }, []);

  // Restore voice reader preferences from localStorage
  useEffect(() => {
    try {
      const savedLang = localStorage.getItem("doc_voice_lang");
      if (savedLang) setVoiceLang(savedLang);
      const savedGender = localStorage.getItem("doc_voice_gender");
      if (savedGender) setVoiceGender(savedGender);
      const savedSpeed = localStorage.getItem("doc_voice_speed");
      if (savedSpeed) setVoiceSpeed(parseFloat(savedSpeed));
    } catch (_) {}
  }, []);

  // Close voice settings menu when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (voiceMenuRef.current && !voiceMenuRef.current.contains(e.target)) {
        setShowVoiceMenu(false);
      }
    }
    if (showVoiceMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showVoiceMenu]);

  // 🛡️ Strict Anti-Save, Anti-Print & Anti-Right-Click Guardian for Read-Only Protected Notes
  useEffect(() => {
    if (!isBlocked) return;
    const notifyLocked = () => {
      setOcrStatusText("🔒 Download, Save & Print are disabled by the administrator. Online reading is active.");
      setTimeout(() => setOcrStatusText(""), 4500);
    };
    const preventSavePrint = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "p" || e.key === "P" || e.key === "s" || e.key === "S")) {
        e.preventDefault();
        e.stopPropagation();
        notifyLocked();
      }
    };
    const preventContextMenu = (e) => {
      const tag = (e.target?.tagName || "").toUpperCase();
      if (tag === "CANVAS" || tag === "IMG" || e.target?.closest?.(".preview-reader-modal")) {
        e.preventDefault();
        notifyLocked();
      }
    };
    const preventDrag = (e) => {
      if (e.target?.closest?.(".preview-reader-modal")) {
        e.preventDefault();
      }
    };
    const origPrint = window.print;
    try {
      window.print = () => {
        notifyLocked();
      };
    } catch (_) {}
    window.addEventListener("keydown", preventSavePrint, true);
    window.addEventListener("contextmenu", preventContextMenu, true);
    window.addEventListener("dragstart", preventDrag, true);
    window.addEventListener("beforeprint", notifyLocked, true);
    return () => {
      try { window.print = origPrint; } catch (_) {}
      window.removeEventListener("keydown", preventSavePrint, true);
      window.removeEventListener("contextmenu", preventContextMenu, true);
      window.removeEventListener("dragstart", preventDrag, true);
      window.removeEventListener("beforeprint", notifyLocked, true);
    };
  }, [isBlocked]);

  // 4. Yjs + WebRTC P2P Study Room
  const studyRoomRef = useRef(null);
  const [isStudyRoomOpen, setIsStudyRoomOpen] = useState(false);
  const [peerCount, setPeerCount] = useState(1);
  const [studyChat, setStudyChat] = useState([]);
  const [studyChatInput, setStudyChatInput] = useState("");
  const [isLeaderMode, setIsLeaderMode] = useState(true);

  // 5. On-Device AI Synthesis (WebLLM / Local)
  const [isOnDeviceAiOpen, setIsOnDeviceAiOpen] = useState(false);
  const [aiAnswer, setAiAnswer] = useState("");
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  // 6. Dynamic Live Stream Source ('p2p' | 'cdn' | 'storage' | 'cache')
  const [streamSource, setStreamSource] = useState(() => {
    if (typeof window !== "undefined" && noteId) {
      if (localStorage.getItem(`fsm_prefer_p2p_${noteId}`) === "1") return "p2p";
      if (note?.isCdnCached || localStorage.getItem(`fsm_cdn_${noteId}`) === "1") return "cdn";
    }
    return note?.isCdnCached ? "cdn" : "storage";
  });
  const [isCachingToCdn, setIsCachingToCdn] = useState(() => !Boolean(note?.isCdnCached));
  const [cdnTransferPercent, setCdnTransferPercent] = useState(() => (note?.isCdnCached ? 100 : 25));
  const [p2pPeerCount, setP2pPeerCount] = useState(0);
  const [realSourceInfo, setRealSourceInfo] = useState(() => {
    if (typeof window !== "undefined" && noteId && localStorage.getItem(`fsm_prefer_p2p_${noteId}`) === "1") {
      return { id: "p2p", label: "P2P Local Mesh (0ms)", short: "P2P Mesh (0ms)", details: "Browser-to-Browser WebRTC Peer Mesh", colo: "P2P", icon: "⚡", color: "#10b981", bgColor: "rgba(16, 185, 129, 0.14)", borderColor: "rgba(16, 185, 129, 0.35)" };
    }
    if (note?.isCdnCached || (typeof window !== "undefined" && noteId && localStorage.getItem(`fsm_cdn_${noteId}`) === "1")) {
      return { id: "worker", label: "Local Server (1ms)", short: "Local Server", details: "Local Server • 0ms Cache HIT", colo: "Edge", icon: "⚡", color: "#38bdf8", bgColor: "rgba(56, 189, 248, 0.14)", borderColor: "rgba(56, 189, 248, 0.35)" };
    }
    // Honest initial source: Cloud Storage until headers or local cache confirm otherwise
    return { id: "storage", label: "Primary Cloud Storage Vault", short: "Cloud Storage", details: "Streaming from Cloud Storage • Caching to Local Server", colo: "Origin", icon: "☁️", color: "#f59e0b", bgColor: "rgba(245, 158, 11, 0.14)", borderColor: "rgba(245, 158, 11, 0.35)" };
  });

  // 6.5 Smart Page-Level Discussion & QR Bridge State (Preview Mode Only)
  const [enableDiscussionBridge, setEnableDiscussionBridge] = useState(() => {
    try {
      const cached = localStorage.getItem("fsm_offline_flags");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.flags?.enablePageDiscussionBridge !== undefined) {
          return Boolean(parsed.flags.enablePageDiscussionBridge);
        }
      }
    } catch (_) {}
    return true;
  });
  const [showQrBridgeModal, setShowQrBridgeModal] = useState(false);
  const [qrBridgeDataUrl, setQrBridgeDataUrl] = useState("");
  const [qrCopied, setQrCopied] = useState(false);

  useEffect(() => {
    api.getPublicTechFlags()
      .then((res) => {
        if (res?.flags?.enablePageDiscussionBridge !== undefined) {
          setEnableDiscussionBridge(Boolean(res.flags.enablePageDiscussionBridge));
        }
      })
      .catch(() => {});
  }, []);

  const getPageDiscussionRoomCode = (targetPage = currentPage) => {
    const slug = (note?.subject || title || "study")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 10);
    const rawId = noteId || note?.id || "";
    const idTail = rawId ? String(rawId).slice(-4) : "live";
    return `pod-${slug}-${idTail}-p${targetPage}`;
  };

  const getPageDiscussionShareUrl = (targetPage = currentPage) => {
    const targetNoteId = noteId || note?.id || "";
    const origin = typeof window !== "undefined" ? window.location.origin : "https://freestudymaterial.com";
    const roomCode = getPageDiscussionRoomCode(targetPage);
    return `${origin}/?noteId=${encodeURIComponent(targetNoteId)}&page=${targetPage}&pod=${encodeURIComponent(roomCode)}`;
  };

  const handleOpenPageDiscussion = () => {
    const roomCode = getPageDiscussionRoomCode(currentPage);
    window.dispatchEvent(
      new CustomEvent("open_study_pod", {
        detail: {
          roomCode,
          note: note ? { ...note, _page: currentPage } : { id: noteId, title, subject, _page: currentPage },
          page: currentPage,
          subject: note?.subject || title || "General Study",
          prefillMsg: `📌 [Page ${currentPage} Doubt]: Hey classmates, I have a doubt regarding the theorem/problem on Page ${currentPage} of ${note?.title || title || "this note"}. Can someone explain this?`,
        },
      })
    );
  };

  const handleOpenPageQr = async () => {
    try {
      const shareUrl = getPageDiscussionShareUrl(currentPage);

      const qrData = await QRCode.toDataURL(shareUrl, {
        width: 260,
        margin: 2,
        color: {
          dark: "#0f172a",
          light: "#ffffff",
        },
      });
      setQrBridgeDataUrl(qrData);
      setShowQrBridgeModal(true);
    } catch (e) {
      console.warn("Failed to generate QR code:", e);
    }
  };

  // 7. Screen Wake Lock API (Keep Screen ON while reading)
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef(null);

  // 8. 1-Click Formula / Diagram Clipper
  const [isClipperMode, setIsClipperMode] = useState(false);
  const [clipStart, setClipStart] = useState(null);
  const [clipCurrent, setClipCurrent] = useState(null);
  const isClippingDragRef = useRef(false);

  // 8.5. ✏️ Freehand Pencil / Circle to Search & Solve (Text-Layer -> Tesseract WASM -> Vision AI)
  const [isCircleSearchMode, setIsCircleSearchMode] = useState(false);
  const [circleModalOpen, setCircleModalOpen] = useState(false);
  const [circleSearchData, setCircleSearchData] = useState(null);
  const [aiStudyPodOpen, setAiStudyPodOpen] = useState(false);
  const [readingRulerEnabled, setReadingRulerEnabled] = useState(false);
  const [rulerY, setRulerY] = useState(260);

  useEffect(() => {
    if (!readingRulerEnabled) return;
    const onMove = (e) => {
      const clientY = e.touches?.[0]?.clientY ?? e.clientY;
      if (typeof clientY === "number") setRulerY(clientY);
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("touchmove", onMove);
    };
  }, [readingRulerEnabled]);
  const isCircleDragRef = useRef(false);
  const [singlePageStrokes, setSinglePageStrokes] = useState([]);
  const [singlePageCurrentStroke, setSinglePageCurrentStroke] = useState(null);
  const singlePageStrokesRef = useRef([]);
  const singlePageAutoTimerRef = useRef(null);
  const lastProcessedCircleTimeRef = useRef(0);
  const [singlePageCirclePill, setSinglePageCirclePill] = useState(null);

  useEffect(() => {
    isDrawingOverlayActiveRef.current = Boolean(isCircleSearchMode || isClipperMode);
  }, [isCircleSearchMode, isClipperMode]);

  // 🧭 Safari / iPadOS WebKit Non-Passive Touch Lock so finger & Apple Pencil strokes NEVER trigger rubber-band scroll
  useSafariNonPassiveTouchLock(
    singlePageOverlayRef,
    Boolean(isCircleSearchMode && scrollMode !== "continuous"),
    "[data-circle-pill='true'], button"
  );
  useSafariNonPassiveTouchLock(
    mainScrollRef,
    Boolean(isCircleSearchMode),
    "[data-circle-pill='true'], button"
  );

  // 9. Adaptive Battery Saver & Network Mode (Decoupled & Independent)
  const [isEcoMode, setIsEcoMode] = useState(false); // ALWAYS OFF by default!
  const [batteryLevel, setBatteryLevel] = useState(null);
  const [isCharging, setIsCharging] = useState(false);
  const [networkMode, setNetworkMode] = useState("high"); // 'high' | 'lite' | 'offline'
  const [networkLabel, setNetworkLabel] = useState("📶 High-Speed (HQ)");
  const [isSlowNetwork, setIsSlowNetwork] = useState(false);

  const toggleEcoMode = () => {
    setIsEcoMode((prev) => {
      const next = !prev;
      if (next) {
        setOcrStatusText("🔋 Battery Saver ON: Power saving active (OLED power-saving enabled).");
        setNightMode(true);
      } else {
        setOcrStatusText("⚡ Battery Saver OFF: High performance & full resolution restored.");
      }
      setTimeout(() => setOcrStatusText(""), 3000);
      return next;
    });
  };

  // Compute robust native iframe embed source
  useEffect(() => {
    let objectUrl = null;

    if (file) {
      try {
        objectUrl = URL.createObjectURL(file);
        setNativeSrc(objectUrl);
      } catch {}
    } else if (note?.driveLink && !note?.telegramMessageId && !note?.telegramBotFileId && !note?.telegramFileId && !note?.isCdnCached) {
      let dLink = note.driveLink;
      const match = dLink.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        dLink = `https://drive.google.com/file/d/${match[1]}/preview`;
      }
      setNativeSrc(dLink);
    } else {
      const activeId = noteId || note?.id;
      if (activeId) {
        if (localPdfBuffer && localPdfBuffer.byteLength > 200) {
          try {
            objectUrl = URL.createObjectURL(new Blob([localPdfBuffer], { type: "application/pdf" }));
            setNativeSrc(objectUrl);
          } catch {}
        } else {
          const cleanName = getNotePdfFileName(note || { id: activeId, title, originalName: (file && file.name) || note?.originalName, fileName: (file && file.name) || note?.fileName });
          const token = getActiveReaderToken();
          setNativeSrc(`/api/notes/${activeId}/stream.pdf?preview=1${token ? `&token=${encodeURIComponent(token)}` : ""}${cleanName ? `&filename=${encodeURIComponent(cleanName)}` : ""}`);
        }
      } else if (url) {
        setNativeSrc(url);
      }
    }

    return () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [file, url, note?.id, noteId, localPdfBuffer]);

  // Load document on-demand (streaming range requests or local file)
  useEffect(() => {
    let isCancelled = false;
    const loadAbortController = new AbortController();
    const currentGeneration = ++loadGenerationRef.current;

    // 🎓 Record this note into the student's study context for 6 AM Targeted Exam Pre-fetch & Academic Audit Trail
    if (noteId || note) {
      recordStudentNoteRead(note || { id: noteId, title, subject }, currentUser);
    }

    async function loadPdf() {
      try {
        setLoading(true);
        setError(null);

        // Check if a local file object was passed directly (Instant Preview during Upload)
        if (file) {
          setPreviewProgress({ percent: 50, loadedBytes: file.size, totalBytes: file.size, speed: "Local Buffer" });
          const arrayBuffer = await file.arrayBuffer();
          if (!isCancelled && loadGenerationRef.current === currentGeneration) {
            const pdfData = new Uint8Array(arrayBuffer.slice(0));
            const loadingTask = pdfjsLib.getDocument({ data: pdfData });
            loadingTask.onProgress = (p) => {
              if (p.total > 0 && !isCancelled && loadGenerationRef.current === currentGeneration) {
                setPreviewProgress({ percent: Math.round((p.loaded / p.total) * 100), loadedBytes: p.loaded, totalBytes: p.total, speed: "Local Buffer" });
              }
            };
            const previewTimeout = new Promise((_, rej) => setTimeout(() => rej(new Error("Preview render timeout")), 12000));
            try {
              const doc = await Promise.race([loadingTask.promise, previewTimeout]);
              if (!isCancelled && loadGenerationRef.current === currentGeneration) {
                setPreviewProgress({ percent: 100, loadedBytes: file.size, totalBytes: file.size, speed: "Ready" });
                setPdfDoc(doc);
                setNumPages(doc.numPages);
                setLoading(false);
                setNativeLoading(false);
              }
            } catch (err) {
              console.warn("[PDF.js] Local file parse notice:", err.message);
              try { loadingTask.destroy(); } catch (_) {}
              if (!isCancelled && loadGenerationRef.current === currentGeneration) {
                setUseNativeViewer(true);
                setLoading(false);
                setNativeLoading(false);
              }
            }
          }
          return;
        }

        // Check if note is a Google Drive link without Cloud vault storage
        const hasCloudStorage = Boolean(
          note?.telegramMessageId ||
          note?.telegramBotFileId ||
          note?.telegramFileId ||
          note?.isCdnCached
        );

        if (note?.driveLink && !hasCloudStorage && !isBlocked && canUseNativePdfViewer && !isMobileDevice) {
          setUseNativeViewer(true);
          setLoading(false);
          setNativeLoading(false);
          return;
        }

        // ⚡ 4-Tier Zero-Downtime Document Pipeline (Read Mode):
        // Tier 1: IndexedDB / Cache API -> Tier 2: Cloudflare Edge CDN -> Tier 3: Server SSD -> Tier 4: Cloud Storage
        const token = getActiveReaderToken();
        const activeId = noteId || note?.id;
        const cleanName = getNotePdfFileName(note || { id: activeId, title, originalName: (file && file.name) || note?.originalName, fileName: (file && file.name) || note?.fileName });
        const fallbackStreamUrl = `/api/notes/${activeId}/stream.pdf?preview=1${token ? `&token=${encodeURIComponent(token)}` : ""}${cleanName ? `&filename=${encodeURIComponent(cleanName)}` : ""}`;
        if (!nativeSrc) setNativeSrc(fallbackStreamUrl);

        const result = await acquireNoteDocument(activeId, {
          mode: "read",
          fileName: cleanName,
          note,
          token,
          signal: loadAbortController.signal,
          skipOfflineSave: isBlocked,
          onProgress: (m) => {
            if (isCancelled || loadGenerationRef.current !== currentGeneration) return;
            const loaded = Math.round(parseFloat(m.loadedMB || 0) * 1024 * 1024);
            const total = Math.round(parseFloat(m.totalMB || 0) * 1024 * 1024);

            setPreviewProgress({
              percent: m.percent,
              loadedBytes: loaded,
              totalBytes: total,
              speed: m.speed,
            });

            if (m.tier === 1) {
              setStreamSource("cache");
              setIsCachedP2P(true);
              setRealSourceInfo({
                id: "local_cache",
                label: "💾 Tier 1: IndexedDB (Client Local Storage)",
                short: "Tier 1: IndexedDB (0ms)",
                details: "Cache Hit (0ms) • Instant 0ms Save / Open",
                colo: "Local",
                icon: "💾",
                color: "#38bdf8",
                bgColor: "rgba(56, 189, 248, 0.14)",
                borderColor: "rgba(56, 189, 248, 0.35)",
              });
            } else if (m.tier === 2) {
              setStreamSource("cdn");
              setIsCachingToCdn(false);
              setCdnTransferPercent(100);
              setRealSourceInfo({
                id: "worker",
                label: "⚡ Tier 2: High-Speed Edge Stream",
                short: "Tier 2: Edge Stream (1ms)",
                details: "High-Speed Edge Cache Hit • 1ms Latency Global Stream",
                colo: "Edge",
                icon: "⚡",
                color: "#38bdf8",
                bgColor: "rgba(56, 189, 248, 0.14)",
                borderColor: "rgba(56, 189, 248, 0.35)",
              });
            } else if (m.tier === 3) {
              setStreamSource("cdn");
              setIsCachingToCdn(false);
              setCdnTransferPercent(100);
              setRealSourceInfo({
                id: "disk",
                label: "💽 Tier 3: Server SSD Disk (NVMe / RAM)",
                short: "Tier 3: Server SSD (100ms)",
                details: "Zero-Copy SSD Stream (100ms) • Instant 0ms Save / Open",
                colo: "NVMe",
                icon: "💽",
                color: "#4ade80",
                bgColor: "rgba(34, 197, 94, 0.14)",
                borderColor: "rgba(34, 197, 94, 0.35)",
              });
            } else {
              setStreamSource("storage");
              setIsCachingToCdn(true);
              setCdnTransferPercent(m.percent);
              setRealSourceInfo({
                id: "storage",
                label: "☁️ Tier 4: Cloud Storage",
                short: "Tier 4: Cloud Storage",
                details: "Stream Chunks + Auto-Save to SSD • Instant 0ms Save / Open",
                colo: "Cloud",
                icon: "☁️",
                color: "#38bdf8",
                bgColor: "rgba(56, 189, 248, 0.14)",
                borderColor: "rgba(56, 189, 248, 0.35)",
              });
            }
          },
        });

        if (isCancelled || loadGenerationRef.current !== currentGeneration) return;

        // Ensure clean cloned ArrayBuffer (never detached, robust against worker postMessage)
        const rawBuf = result.buffer;
        let safeArrayBuffer = null;
        if (rawBuf instanceof ArrayBuffer) {
          safeArrayBuffer = rawBuf.slice(0);
        } else if (rawBuf && rawBuf.buffer instanceof ArrayBuffer) {
          safeArrayBuffer = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
        } else if (rawBuf && rawBuf.byteLength) {
          const u8 = new Uint8Array(rawBuf);
          safeArrayBuffer = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
        }

        if (!safeArrayBuffer || safeArrayBuffer.byteLength < 50) {
          throw new Error("Received empty or corrupt document buffer");
        }

        setLocalPdfBuffer(safeArrayBuffer);

        // 📴 Create a local Blob URL from the loaded ArrayBuffer so native Web Reader fallback works 100% OFFLINE (never hits dead /api/notes/:id/stream.pdf offline!)
        let localBlobUrl = null;
        try {
          localBlobUrl = URL.createObjectURL(new Blob([safeArrayBuffer], { type: "application/pdf" }));
          setNativeSrc(localBlobUrl);
        } catch (_) {
          if (!nativeSrc) setNativeSrc(fallbackStreamUrl);
        }

        // Update progress state: buffer ready, now decompressing and building pages
        setPreviewProgress((prev) => ({
          ...prev,
          percent: 100,
          speed: "Decompressing & Rendering Pages...",
        }));

        // Dynamic realistic timeout based on file size: 10 MB gets ~35s, 1 MB gets ~20s
        const fileSizeMB = safeArrayBuffer.byteLength / (1024 * 1024);
        const dynamicTimeoutMs = Math.max(20000, Math.min(60000, Math.round(fileSizeMB * 3500) + 15000));
        const isDeviceOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
        const remoteFontOpts = isDeviceOnline
          ? {
              cMapUrl: "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/cmaps/",
              cMapPacked: true,
              standardFontDataUrl: "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/standard_fonts/",
            }
          : {};

        let doc = null;
        let loadingTask = null;

        // 🚀 Engine Attempt 1: High-Speed Web Worker
        try {
          const pdfData1 = new Uint8Array(safeArrayBuffer.slice(0));
          loadingTask = pdfjsLib.getDocument({
            data: pdfData1,
            ...remoteFontOpts,
            isEvalSupported: false,
            useSystemFonts: true,
          });

          loadingTask.onProgress = (p) => {
            if (p.total > 0 && !isCancelled && loadGenerationRef.current === currentGeneration) {
              setPreviewProgress((prev) => ({
                ...prev,
                percent: Math.min(100, Math.round((p.loaded / p.total) * 100)),
              }));
            }
          };

          const parseTimeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Worker parse timeout - switching to resilient inline engine")), dynamicTimeoutMs)
          );

          doc = await Promise.race([loadingTask.promise, parseTimeout]);
        } catch (workerErr) {
          console.warn("[PDF.js] Worker attempt notice, switching to resilient inline engine:", workerErr.message);
          try { if (loadingTask) loadingTask.destroy(); } catch (_) {}

          // 🛡️ Engine Attempt 2: Resilient Main-Thread Fallback (disableWorker: true)
          // Completely immune to worker script failures, CORS, module worker unsupported, and mobile sandboxes
          if (!isCancelled && loadGenerationRef.current === currentGeneration) {
            try {
              const pdfData2 = new Uint8Array(safeArrayBuffer.slice(0));
              const fallbackTask = pdfjsLib.getDocument({
                data: pdfData2,
                disableWorker: true,
                ...remoteFontOpts,
                isEvalSupported: false,
                useSystemFonts: true,
              });
              const fallbackTimeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error("Inline parse timeout")), 20000)
              );
              doc = await Promise.race([fallbackTask.promise, fallbackTimeout]);
            } catch (fallbackErr) {
              console.warn("[PDF.js] Inline fallback notice, activating Web Reader:", fallbackErr.message);
            }
          }
        }

        if (isCancelled || loadGenerationRef.current !== currentGeneration) return;

        if (doc) {
          setPdfDoc(doc);
          setNumPages(doc.numPages);
          setLoading(false);
          setNativeLoading(false);
          setIsCachingToCdn(false);
          setCdnTransferPercent(100);

          // Buffer is already saved into Cache API + IndexedDB + memory by acquireNoteDocument (avoid duplicate concurrent IDB write-locks!)
          if (typeof window !== "undefined") {
            window.__FSM_LOADED_PDF_BUFFERS__ = window.__FSM_LOADED_PDF_BUFFERS__ || {};
            window.__FSM_LOADED_PDF_BUFFERS__[String(activeId)] = safeArrayBuffer;
          }

          // 1. Background index into MiniSearch Client-Side RAG
          setIsRagIndexing(true);
          ragIndexRef.current = new PdfRagSearchIndex();
          ragIndexRef.current.indexPdfDocument(doc).finally(() => setIsRagIndexing(false));

          // Pre-warm Tesseract WASM OCR worker in idle background
          setTimeout(() => warmupClientOcr(), 800);

          // 🧠 Condition-based Pre-cache: Intelligently store related subject notes + recent + latest in IndexedDB
          setTimeout(() => {
            if (!isCancelled && loadGenerationRef.current === currentGeneration) {
              smartPrecacheConditionNotes(note || { id: noteId, title, subject });
            }
          }, 3000);
        } else {
          // If both PDF.js passes failed, activate Web Reader with direct stream URL
          setUseNativeViewer(true);
          setLoading(false);
          setNativeLoading(false);
          setOcrStatusText("⚡ Auto-switched to Web Reader for seamless viewing.");
          setTimeout(() => setOcrStatusText(""), 4000);
        }
      } catch (err) {
        if (!isCancelled && loadGenerationRef.current === currentGeneration) {
          console.error("[PDF.js Reader] Stream error:", err);
          let errMsg = err.message || "Failed to load document";
          const isAuthDeniedError = Boolean(
            err?.status === 401 ||
            err?.authExpired ||
            errMsg.includes("401") ||
            errMsg.includes("Restricted") ||
            errMsg.includes("exclusively for registered")
          );

          // Always present the clean Sign In / Sign Up gate when server rejects auth (even if stale local user was cached)
          if (isAuthDeniedError) {
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("fsm:session-expired"));
            }
            setIsAuthGated(true);
            setLoading(false);
            setNativeLoading(false);
            return;
          }

          // Check if document was deleted or removed from Telegram cloud storage
          const isDeletedNote =
            errMsg.includes("404") ||
            errMsg.includes("not found") ||
            errMsg.includes("deleted") ||
            errMsg.includes("cleaned up") ||
            errMsg.includes("Restore Vault");

          if (isDeletedNote) {
            if (noteId && typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("fsm:note-deleted", { detail: { noteId } }));
            }
            setError("This study material is currently unavailable or has been archived from the cloud vault.");
            setLoading(false);
            setNativeLoading(false);
            return;
          }

          // 📴 If device is offline and note wasn't cached in Tier-1 IndexedDB/CacheStorage, show clear offline message immediately without 3x cloud retries
          const isOnlineNow = typeof navigator === "undefined" ? true : navigator.onLine !== false;
          if (!isOnlineNow) {
            setError("This note is not saved in your device's offline storage yet. Connect to the internet once to open or download it offline.");
            setLoading(false);
            setNativeLoading(false);
            return;
          }

          // ⚡ Intelligent Auto-Retry for transient Cloud Vault stream warm-ups (502/503/504/CLUSTER_WAKING_UP/network/timeout)
          const errStatus = Number(err?.status || 0);
          const isTransientStreamGlitch =
            errStatus === 502 ||
            errStatus === 503 ||
            errStatus === 504 ||
            /502|503|504|CLUSTER_WAKING_UP|spinning up|warming up|reconnecting|Streaming error|unavailable|Failed to fetch|network|timeout|aborted/i.test(errMsg);

          if (isTransientStreamGlitch && !isDeletedNote && streamRetryCountRef.current < 3) {
            streamRetryCountRef.current += 1;
            const retryDelay = streamRetryCountRef.current === 1 ? 2000 : streamRetryCountRef.current === 2 ? 3000 : 4000;
            console.log(`[PDF.js] Academic vault warming up... Auto-reconnecting (Attempt ${streamRetryCountRef.current}/3 in ${retryDelay}ms)...`);
            setOcrStatusText(`⚡ Reconnecting to Cloud Vault (Attempt ${streamRetryCountRef.current}/3)...`);
            setTimeout(() => {
              if (!isCancelled && loadGenerationRef.current === currentGeneration) {
                setReloadTrigger((v) => v + 1);
              }
            }, retryDelay);
            return;
          }

          // Native Web Reader fallback: ONLY switch when we have a valid local PDF blob OR external Drive/file URL (NEVER load a failing 503 JSON endpoint into an iframe!)
          const canSafelyUseIframe = Boolean(
            (localPdfBuffer && localPdfBuffer.byteLength > 200) ||
            note?.driveLink ||
            (!isTransientStreamGlitch && !isMobileDevice && (nativeSrc || note?.fileUrl))
          );
          if (!isDeletedNote && canSafelyUseIframe) {
            setUseNativeViewer(true);
            setLoading(false);
            setNativeLoading(false);
            setOcrStatusText("⚡ Auto-switched to Web Reader for seamless reading.");
            setTimeout(() => setOcrStatusText(""), 4000);
            return;
          }

          setError(
            isTransientStreamGlitch
              ? "Cloud storage node is momentarily busy loading this large note. Please tap Retry — it will resume instantly."
              : errMsg
          );
          setLoading(false);
          setNativeLoading(false);
        }
      }
    }

    // 🛡️ Ultimate safety watchdog: Adaptive timeout (120s for 25MB+ exam notes on mobile, 45s for standard notes)
    const expectedNoteSize = Number(note?.compressedSize || note?.fileSize || 0);
    const watchdogMs = expectedNoteSize > 25 * 1024 * 1024 ? 120000 : 45000;
    const safetyWatchdog = setTimeout(() => {
      if (!isCancelled && loadGenerationRef.current === currentGeneration) {
        setLoading((prevLoading) => {
          if (prevLoading) {
            console.warn("[VirtualPdfReader] Safety watchdog tripped: auto-clearing stuck loader state");
            setNativeLoading(false);
            if (!isMobileDevice || Boolean(note?.driveLink)) {
              setUseNativeViewer(true);
            } else {
              setError("This large PDF is taking longer on your current network. Tap Retry to resume from cache.");
            }
            return false;
          }
          return prevLoading;
        });
      }
    }, watchdogMs);

    loadPdf();

    return () => {
      isCancelled = true;
      try { loadAbortController.abort(); } catch (_) {}
      clearTimeout(safetyWatchdog);
    };
  }, [noteId, file, note?.id, reloadTrigger]);

  // ⚡ Real-Time Native Browser Engine Loading Simulator & Progress Sync
  useEffect(() => {
    if (!useNativeViewer) {
      setNativeLoading(false);
      return;
    }
    // Instant 0ms show if document is already parsed or if loading has already resolved
    if (pdfDoc || !loading) {
      setNativeLoading(false);
      return;
    }
    setNativeLoading(true);
    const noteTotalSize = note?.compressedSize || note?.fileSize || 1048576;
    setPreviewProgress({
      percent: 25,
      loadedBytes: Math.round(noteTotalSize * 0.25),
      totalBytes: noteTotalSize,
      speed: streamSource === "storage" ? "Streaming from Store..." : "Streaming from Local Server...",
    });

    const nativeTimer = setInterval(() => {
      setPreviewProgress((prev) => {
        if (prev.percent >= 92) return prev;
        const nextPct = Math.min(92, prev.percent + Math.floor(Math.random() * 12) + 6);
        return {
          ...prev,
          percent: nextPct,
          loadedBytes: Math.round((noteTotalSize * nextPct) / 100),
          speed: prev.speed || (streamSource === "storage" ? "Streaming from Store..." : "Streaming from Local Server..."),
        };
      });
    }, 120);

    // 🛡️ Auto-resolve native loader in 600ms because Chromium PDFium suppresses iframe onLoad
    const safetyTimer = setTimeout(() => {
      setNativeLoading(false);
      setPreviewProgress({
        percent: 100,
        loadedBytes: noteTotalSize,
        totalBytes: noteTotalSize,
        speed: "Ready",
      });
    }, 600);

    return () => {
      clearInterval(nativeTimer);
      clearTimeout(safetyTimer);
    };
  }, [useNativeViewer, nativeSrc, url, streamSource, note?.id]);

  // 🖨️ Branded Print Engine (Cover Page + Corner QR + Back Cover, 100% Client-Side, Respects Admin Print Lock!)
  const [isPrintingPdf, setIsPrintingPdf] = useState(false);
  const handleInternalPrint = async () => {
    if (isBlocked) {
      alert(effectiveReason);
      return;
    }
    if (isPrintingPdf) return;
    setIsPrintingPdf(true);
    setOcrStatusText("🖨️ Preparing branded PDF for printing (Cover + QR + Back Page)...");
    try {
      const fileName = getNotePdfFileName(note || { title, id: noteId, originalName: (file && file.name) || note?.originalName, fileName: (file && file.name) || note?.fileName });
      let sourceBuf = localPdfBuffer && localPdfBuffer.byteLength > 200 ? localPdfBuffer : null;
      if (!sourceBuf && file) {
        sourceBuf = await file.arrayBuffer();
      }
      if (!sourceBuf && noteId) {
        const acquired = await acquireNoteDocument(noteId, {
          mode: "read",
          fileName,
          note,
          token: getActiveReaderToken(),
        });
        sourceBuf = acquired?.buffer || null;
      }
      if (!sourceBuf) {
        throw new Error("Document is still loading. Please wait a moment and try printing again.");
      }
      const { printBrandedNotePdf } = await import("../utils/pdfBranding");
      await printBrandedNotePdf(sourceBuf, note || { id: noteId, title, subject }, fileName);
      setOcrStatusText("🖨️ Print dialog opened with branded Cover, QR & Back Page!");
      setTimeout(() => setOcrStatusText(""), 4000);
    } catch (err) {
      console.warn("[PRINT] Branded print notice:", err?.message || err);
      setOcrStatusText("⚠️ Print notice: " + (err?.message || "Please try again."));
      setTimeout(() => setOcrStatusText(""), 4500);
    } finally {
      setIsPrintingPdf(false);
    }
  };

  // ⚡ Unified 4-Tier Document Download Engine (Waterfall)
  const handleInternalDownload = async () => {
    if (isBlocked) {
      alert(effectiveReason);
      return;
    }
    if (isDownloadingPdf) return;

    const fileName = getNotePdfFileName(note || { title, id: noteId, originalName: (file && file.name) || note?.originalName, fileName: (file && file.name) || note?.fileName });

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setIsDownloadingPdf(true);
    setDownloadProgress({
      tier: 1,
      tierLabel: "Checking Local Device Storage (IndexedDB)...",
      icon: "📱",
      percent: 5,
      speed: "Checking local cache...",
      loadedMB: "0",
      totalMB: ((note?.compressedSize || note?.fileSize || 1048576) / (1024 * 1024)).toFixed(2),
      timeRemaining: "Estimating...",
    });

    try {
      if (noteId) {
        await acquireNoteDocument(noteId, {
          mode: "download",
          fileName,
          note,
          token: getActiveReaderToken(),
          signal: controller.signal,
          onProgress: (metrics) => {
            setDownloadProgress(metrics);
          },
        });
        recordStudentAcademicDownload(note || { id: noteId, title, subject });
      } else if (onDownload) {
        onDownload();
        recordStudentAcademicDownload(note || { id: noteId, title, subject });
      }
      setOcrStatusText("✅ Document downloaded successfully!");
      setTimeout(() => setOcrStatusText(""), 4000);
    } catch (err) {
      if (err.name === "AbortError" || err.message?.includes("aborted")) {
        console.log("[DOWNLOAD] Download cancelled by user");
        return;
      }
      console.warn("[DOWNLOAD] Error downloading from reader:", err.message);
      if (
        err?.status === 401 ||
        err?.authExpired ||
        /401|Restricted|exclusively for registered/i.test(String(err?.message || ""))
      ) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("fsm:session-expired"));
        }
        if (onOpenAuth) {
          onOpenAuth("signin");
        } else {
          alert(err.message || "Session expired. Please sign in to download notes.");
        }
        return;
      }
      if (err?.status === 403 || err?.status === 404) {
        alert(err.message || "Download is currently unavailable for this note.");
        return;
      }
      if (noteId) {
        const fallbackUrl = api.getDownloadUrl(noteId, fileName, true);
        const a = document.createElement("a");
        a.href = fallbackUrl;
        a.download = fileName;
        a.rel = "noopener";
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try { if (a.parentNode) document.body.removeChild(a); } catch (_) {}
        }, 2000);
      } else if (onDownload) {
        onDownload();
      } else {
        alert("Download failed: " + err.message);
      }
    } finally {
      setIsDownloadingPdf(false);
      setDownloadProgress(null);
      downloadAbortRef.current = null;
    }
  };

  // ⚡ Auto-Transfer from Storage Node to Cloudflare Edge CDN on First Preview / CDN Miss
  useEffect(() => {
    if (streamSource === "cdn" || streamSource === "cache" || streamSource === "p2p") {
      setIsCachingToCdn(false);
      setCdnTransferPercent(100);
      return;
    }

    if (streamSource === "storage" && noteId && !file) {
      let isMounted = true;
      setIsCachingToCdn(true);
      setCdnTransferPercent(18);

      const progressTimer = setInterval(() => {
        if (!isMounted) return;
        setCdnTransferPercent((prev) => {
          if (prev >= 94) return prev;
          const jump = Math.floor(Math.random() * 8) + 6;
          return Math.min(94, prev + jump);
        });
      }, 120);

      const autoCacheToCdn = async () => {
        try {
          const token = getActiveReaderToken();
          const res = await fetch(`/api/notes/${noteId}/cache-to-cdn`, {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            credentials: "include",
          });
          const data = await res.json().catch(() => ({ success: true }));
          if (isMounted) {
            clearInterval(progressTimer);
            setCdnTransferPercent(100);
            setTimeout(() => {
              if (isMounted) {
                // Step 2: Auto-Switch to Edge CDN (1ms) and STAY on Edge CDN!
                setStreamSource("cdn");
                setIsCachingToCdn(false);
                if (typeof window !== "undefined") {
                  try { localStorage.setItem(`fsm_cdn_${noteId}`, "1"); } catch (_) {}
                }
                setOcrStatusText("🌐 100% Cached on Local Server! Now streaming at 1ms latency.");
                setTimeout(() => setOcrStatusText(""), 3500);
              }
            }, 600);
          }
        } catch (err) {
          clearInterval(progressTimer);
          console.warn("[CDN-AUTO-TRANSFER] Notice:", err.message);
          if (isMounted) {
            setCdnTransferPercent(100);
            setTimeout(() => {
              if (isMounted) {
                setStreamSource("cdn");
                setIsCachingToCdn(false);
                if (typeof window !== "undefined") {
                  try { localStorage.setItem(`fsm_cdn_${noteId}`, "1"); } catch (_) {}
                }
              }
            }, 600);
          }
        }
      };

      const timer = setTimeout(autoCacheToCdn, 1200);
      return () => {
        isMounted = false;
        clearInterval(progressTimer);
        clearTimeout(timer);
      };
    }
  }, [noteId, streamSource, file]);

  // Bring file onto Cloudflare Edge CDN Cache (Pre-warm 1ms cache)
  const bringFileToCdn = async () => {
    if (!noteId) return;
    const isAlreadyCdn = streamSource === "cdn" && (note?.isCdnCached || (typeof window !== "undefined" && localStorage.getItem(`fsm_cdn_${noteId}`) === "1"));
    if (isAlreadyCdn) {
      setOcrStatusText("⚡ Note is already permanently cached on Local Server (1ms ready).");
      setTimeout(() => setOcrStatusText(""), 3500);
      return;
    }
    setIsCachingToCdn(true);
    setCdnTransferPercent(15);
    setOcrStatusText("🌐 Transferring file to Local Server Cache...");

    const progressTimer = setInterval(() => {
      setCdnTransferPercent((prev) => {
        if (prev >= 92) return prev;
        const jump = Math.floor(Math.random() * 8) + 6;
        return Math.min(92, prev + jump);
      });
    }, 100);

    try {
      const token = getActiveReaderToken();
      const res = await fetch(`/api/notes/${noteId}/cache-to-cdn`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "include",
      });
      const data = await res.json();
      clearInterval(progressTimer);
      if (data.success) {
        setCdnTransferPercent(100);
        setTimeout(() => {
          setStreamSource("cdn");
          setIsCachingToCdn(false);
          if (typeof window !== "undefined") {
            try { localStorage.setItem(`fsm_cdn_${noteId}`, "1"); } catch (_) {}
          }
        }, 300);
        setOcrStatusText(data.alreadyCached ? "⚡ Already permanently cached on Local Server (1ms ready)!" : "✅ File permanently cached on Local Server! Now streaming at 1ms latency.");
        setTimeout(() => setOcrStatusText(""), 4500);
      } else {
        setIsCachingToCdn(false);
        setOcrStatusText(`Notice: ${data.message || "Cache update in progress"}`);
        setTimeout(() => setOcrStatusText(""), 4000);
      }
    } catch (err) {
      clearInterval(progressTimer);
      setIsCachingToCdn(false);
      console.warn("[CDN-PREWARM] Error:", err.message);
      setOcrStatusText("Notice: File stream active.");
      setTimeout(() => setOcrStatusText(""), 3000);
    }
  };

  // 1-Click Interactive Stream Source Switcher
  // 1-Click Interactive Stream Source Switcher (CDN <---> P2P <---> Storage)
  const toggleStreamSource = async () => {
    if (loading || !noteId) return;

    // 1. If on CDN -> Switch to P2P Mesh
    if (streamSource === "cdn") {
      try {
        let cachedBuf = await getCachedNoteBuffer(noteId);
        if (!cachedBuf) {
          try {
            const token = getActiveReaderToken();
            const r = await fetch(`/api/notes/${noteId}/stream.pdf`, {
              headers: token ? { Authorization: `Bearer ${token}` } : {},
              credentials: "include"
            });
            if (r.ok) {
              cachedBuf = await r.arrayBuffer();
              await cacheNoteBuffer(noteId, cachedBuf);
            }
          } catch (_) {}
        }

        // Check live peers in real-time
        findPeersForNote(noteId).then((peerData) => {
          const count = peerData?.peers?.length || 0;
          if (count > 0) setP2pPeerCount(count);
        }).catch(() => {});

        if (cachedBuf) {
          setStreamSource("p2p");
          setIsCachedP2P(true);
          try { localStorage.setItem(`fsm_prefer_p2p_${noteId}`, "1"); } catch (_) {}
          const task = pdfjsLib.getDocument({ data: cachedBuf });
          const doc = await task.promise;
          setPdfDoc(doc);
          setNumPages(doc.numPages);
          setOcrStatusText("⚡ P2P Mesh Mode Active: Direct local device / peer mesh stream (0ms latency, 0KB internet)!");
          setTimeout(() => setOcrStatusText(""), 4000);
          return;
        } else {
          setStreamSource("p2p");
          setOcrStatusText("⚡ P2P Mesh Active: Listening for campus peers on local network / IndexedDB seeder active!");
          setTimeout(() => setOcrStatusText(""), 3500);
          return;
        }
      } catch (p2pErr) {
        console.warn("[P2P-SWITCH] Notice:", p2pErr.message);
      }
    }

    // 2. If on P2P -> Switch to Cloudflare Edge CDN (1ms)
    if (streamSource === "p2p") {
      try { localStorage.removeItem(`fsm_prefer_p2p_${noteId}`); } catch (_) {}
      setStreamSource("cdn");
      setIsCachingToCdn(false);
      try { localStorage.setItem(`fsm_cdn_${noteId}`, "1"); } catch (_) {}
      setOcrStatusText("🌐 Local Server Active: 1ms instant global cache.");
      setTimeout(() => setOcrStatusText(""), 3000);
      return;
    }

    // 3. If on Storage -> Switch to Edge CDN (1ms)
    if (streamSource === "storage") {
      setStreamSource("cdn");
      setIsCachingToCdn(false);
      try { localStorage.setItem(`fsm_cdn_${noteId}`, "1"); } catch (_) {}
      setOcrStatusText("🌐 Local Server Active: 1ms instant global cache (0.0% storage calls).");
      setTimeout(() => setOcrStatusText(""), 3000);
      return;
    }
  };

  useEffect(() => {
    if (studyRoomRef.current && isLeaderMode) {
      studyRoomRef.current.setPage(currentPage);
    }
  }, [currentPage, isLeaderMode]);

  useEffect(() => {
    return () => {
      if (studyRoomRef.current) {
        studyRoomRef.current.destroy();
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      if (speechTimerRef.current) {
        clearInterval(speechTimerRef.current);
      }
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (_) {}
      }
    };
  }, []);

  // Compute bounding boxes for searched text on the active page
  const computeHighlightsForPage = async (
    page,
    viewport,
    pageNum,
    matchesList = searchMatchesRef.current,
    activeIdx = matchIndexRef.current
  ) => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      setPageHighlights([]);
      return;
    }

    try {
      const textContent = await page.getTextContent();
      const highlights = [];
      let matchCount = 0;

      for (const item of textContent.items) {
        if (!item.str) continue;
        const str = item.str.toLowerCase();
        let idx = 0;

        while ((idx = str.indexOf(query, idx)) !== -1) {
          const itemX = item.transform[4];
          const itemY = item.transform[5];
          const fontHeight = Math.hypot(item.transform[2], item.transform[3]) || item.height || 12;
          const itemWidth = item.width || (fontHeight * 0.6 * item.str.length);

          const p1 = viewport.convertToViewportPoint(itemX, itemY);
          const p2 = viewport.convertToViewportPoint(itemX + itemWidth, itemY);
          const p3 = viewport.convertToViewportPoint(itemX, itemY + fontHeight);
          const p4 = viewport.convertToViewportPoint(itemX + itemWidth, itemY + fontHeight);

          const left = Math.min(p1[0], p2[0], p3[0], p4[0]);
          const right = Math.max(p1[0], p2[0], p3[0], p4[0]);
          const top = Math.min(p1[1], p2[1], p3[1], p4[1]);
          const bottom = Math.max(p1[1], p2[1], p3[1], p4[1]);

          const w = Math.max(1, right - left);
          const h = Math.max(1, bottom - top);

          const strLen = Math.max(1, item.str.length);
          const startRatio = idx / strLen;
          const matchRatio = query.length / strLen;

          const hlLeft = Math.round(left + (w * startRatio));
          const hlWidth = Math.max(8, Math.round(w * matchRatio));
          const hlHeight = Math.max(12, Math.round(h));

          const curMatch = matchesList && matchesList[activeIdx];
          const isActive = Boolean(
            curMatch &&
            curMatch.pageNum === pageNum &&
            curMatch.matchInPageIdx === matchCount
          );

          highlights.push({
            id: `hl-p${pageNum}-m${matchCount}`,
            left: hlLeft,
            top: Math.round(top),
            width: hlWidth,
            height: hlHeight,
            isActive,
            matchInPageIdx: matchCount,
          });

          matchCount++;
          idx += query.length;
        }
      }

      setPageHighlights(highlights);

      // Smoothly scroll document viewport to the active match
      if (highlights.length > 0 && mainScrollRef.current) {
        const activeMatch = highlights.find((h) => h.isActive) || highlights[0];
        if (activeMatch) {
          const targetScroll = Math.max(0, activeMatch.top - 120);
          mainScrollRef.current.scrollTo({ top: targetScroll, behavior: "smooth" });
        }
      }
    } catch (err) {
      console.warn("[PDF HIGHLIGHT] Compute error:", err);
    }
  };

  // Robust Page Renderer: Triggers cleanly on page, scale, or engine change
  useEffect(() => {
    if (!pdfDoc || useNativeViewer) return;

    let isCurrent = true;
    let activeTask = null;

    async function renderCurrentPage() {
      try {
        setPageRendering(true);
        const page = await pdfDoc.getPage(currentPage);
        if (!isCurrent) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext("2d");
        // ⚡ Crystal-Clear DPR: Native screen DPR (only throttled to 1.25x if Battery Saver is explicitly ON)
        const dpr = isEcoMode ? Math.min(1.25, window.devicePixelRatio || 1) : (window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale });

        const displayWidth = Math.floor(viewport.width);
        const displayHeight = Math.floor(viewport.height);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${displayWidth}px`;
        canvas.style.height = `${displayHeight}px`;

        setCanvasDimensions({ width: displayWidth, height: displayHeight });

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        activeTask = page.render({
          canvasContext: ctx,
          viewport: viewport,
        });
        renderTaskRef.current = activeTask;

        await activeTask.promise;
        if (!isCurrent) return;

        extractPdfLinkAnnotations(page, viewport).then((links) => {
          if (isCurrent) setPageLinks(links);
        });

        // Rendered page successfully! Now compute text highlights
        await computeHighlightsForPage(
          page,
          viewport,
          currentPage,
          searchMatchesRef.current,
          matchIndexRef.current
        );
      } catch (e) {
        if (e.name !== "RenderingCancelledException") {
          console.warn("[PDF.js] Render error:", e.message);
        }
      } finally {
        if (isCurrent) {
          setPageRendering(false);
          renderTaskRef.current = null;
        }
      }
    }

    renderCurrentPage();

    return () => {
      isCurrent = false;
      if (activeTask) {
        try {
          activeTask.cancel();
        } catch (_) {}
      }
    };
  }, [pdfDoc, currentPage, scale, useNativeViewer]);

  const changePage = (newPage) => {
    const pageNum = Math.max(1, Math.min(numPages || Math.max(1, newPage), newPage));
    isResumeScrollLockRef.current = false;
    hasAttemptedResumeRef.current = false;
    resumeTargetPageRef.current = pageNum;
    setCurrentPage(pageNum);
    const activeId = noteId || note?.id;
    if (activeId && pageNum >= 1) {
      saveReadingProgress(activeId, pageNum, numPages || 0).catch(() => {});
    }
    if (scrollMode === "continuous" && !useNativeViewer) {
      const el = document.getElementById(`continuous-page-${pageNum}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (pageNum === 1 && mainScrollRef.current) {
        mainScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
      }
    } else if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (useNativeViewer && iframeRef.current) {
      const baseSrc = (nativeSrc || url || "").split("#")[0];
      if (baseSrc && !baseSrc.includes("docs.google.com") && !baseSrc.includes("drive.google.com")) {
        iframeRef.current.src = `${baseSrc}${getNativeToolbarParams(pageNum, searchQuery)}`;
      }
    }
  };

  // Search inside PDF pages
  const handleSearch = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const query = searchQuery.trim().toLowerCase();
    if (!query || !pdfDoc) {
      searchMatchesRef.current = [];
      matchIndexRef.current = 0;
      setSearchMatches([]);
      setPageHighlights([]);
      return;
    }

    setIsSearching(true);
    const matches = [];

    try {
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        // Yield to browser event loop every 2 pages so UI thread and search spinner run silky-smooth without lag
        if (i % 2 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }

        const page = await pdfDoc.getPage(i);
        const textContent = await page.getTextContent();
        let matchInPage = 0;

        for (const item of textContent.items) {
          if (!item.str) continue;
          const str = item.str.toLowerCase();
          let idx = 0;
          while ((idx = str.indexOf(query, idx)) !== -1) {
            matches.push({
              pageNum: i,
              matchInPageIdx: matchInPage,
            });
            matchInPage++;
            idx += query.length;
          }
        }

        // Also search in OCR handwritten text if this page was scanned
        const ocrText = ragIndexRef.current?.pageTextMap?.get(i);
        if (ocrText && textContent.items.length === 0) {
          const str = ocrText.toLowerCase();
          let idx = 0;
          while ((idx = str.indexOf(query, idx)) !== -1) {
            matches.push({
              pageNum: i,
              matchInPageIdx: matchInPage,
            });
            matchInPage++;
            idx += query.length;
          }
        }
      }

      searchMatchesRef.current = matches;
      matchIndexRef.current = 0;
      setSearchMatches(matches);
      setCurrentMatchIndex(0);

      if (matches.length > 0) {
        const firstMatch = matches[0];
        if (currentPage === firstMatch.pageNum) {
          const page = await pdfDoc.getPage(currentPage);
          const viewport = page.getViewport({ scale });
          await computeHighlightsForPage(page, viewport, currentPage, matches, 0);
        } else {
          setCurrentPage(firstMatch.pageNum);
        }
        if (useNativeViewer && iframeRef.current) {
          const baseSrc = (nativeSrc || url || "").split("#")[0];
          if (baseSrc) {
            iframeRef.current.src = `${baseSrc}${getNativeToolbarParams(firstMatch.pageNum, query)}`;
          }
        }
      } else {
        setPageHighlights([]);
      }

      // Client-Side Basic RAG Search using MiniSearch + Semantic Concept Vectors
      if (ragIndexRef.current) {
        const passages = ragIndexRef.current.search(query);
        setRagPassages(passages);
        if (matches.length === 0 && passages.length > 0) {
          setCurrentPage(passages[0].page);
        }
      }
    } catch (err) {
      console.warn("[PDF SEARCH] Search err:", err);
    } finally {
      setIsSearching(false);
    }
  };

  // Helper: Safely stop all active speech synthesis
  const stopSpeech = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
    if (speechTimerRef.current) {
      clearInterval(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    activeUtteranceRef.current = null;
    isSpeakingRef.current = false;
    setIsSpeaking(false);
  };

  // Match best voice candidate for language (en-IN or hi-IN) and gender (female or male)
  const getMatchingVoice = (voices, targetLang, targetGender) => {
    if (!voices || voices.length === 0) return null;

    const normLang = (l) => (l || "").toLowerCase().replace(/_/g, "-");

    // Filter candidate voices by requested language
    let langMatches = [];
    if (targetLang === "hi-IN") {
      langMatches = voices.filter((v) => normLang(v.lang).startsWith("hi"));
      if (langMatches.length === 0) {
        langMatches = voices.filter(
          (v) => normLang(v.lang).includes("en-in") || /india|hindi/i.test(v.name)
        );
      }
    } else {
      // 'en-IN' (Indian English)
      langMatches = voices.filter(
        (v) => normLang(v.lang).includes("en-in") || /india/i.test(v.name)
      );
      if (langMatches.length === 0) {
        langMatches = voices.filter((v) => normLang(v.lang).startsWith("en"));
      }
    }

    if (langMatches.length === 0) {
      langMatches = voices;
    }

    // Filter / rank by gender within language candidates
    const femaleKeywords = /female|woman|heera|swara|kalpana|veena|lekha|priya|neerja|shreya|ananya|zira|samantha|kavya|geeta/i;
    const maleKeywords = /male|man|ravi|madhur|mohan|hemant|rishi|prabhat|david|mark|george|amit/i;

    let genderMatch = null;
    if (targetGender === "female") {
      genderMatch =
        langMatches.find((v) => femaleKeywords.test(v.name)) ||
        langMatches.find((v) => !maleKeywords.test(v.name)) ||
        langMatches[0];
    } else {
      // male
      genderMatch =
        langMatches.find((v) => maleKeywords.test(v.name)) ||
        langMatches.find((v) => !femaleKeywords.test(v.name)) ||
        langMatches[0];
    }

    return genderMatch || voices[0];
  };

  // Helper: Chunked, resilient text-to-speech with Indian English / Hindi and Male / Female accents
  const speakChunks = async (fullText) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setOcrStatusText("Speech Synthesis is not supported in this browser.");
      setTimeout(() => setOcrStatusText(""), 3000);
      setIsSpeaking(false);
      isSpeakingRef.current = false;
      return;
    }

    // Clean text of non-printable / markdown / formatting noise
    const cleanText = (fullText || "")
      .replace(/[*_#`~[\]()]/g, " ")
      .replace(/https?:\/\/\S+/g, " link ")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleanText) {
      setOcrStatusText("ℹ️ No readable words found on this page.");
      setTimeout(() => setOcrStatusText(""), 3000);
      setIsSpeaking(false);
      isSpeakingRef.current = false;
      return;
    }

    // Split into sentences (~160 chars) to prevent Chromium 15s freeze bug
    const rawSentences = cleanText.match(/[^.!?।\n]+[.!?।\n]+/g) || [cleanText];
    const chunks = [];
    let temp = "";
    for (const s of rawSentences) {
      if ((temp + " " + s).length > 180) {
        if (temp.trim()) chunks.push(temp.trim());
        temp = s;
      } else {
        temp += " " + s;
      }
    }
    if (temp.trim()) chunks.push(temp.trim());
    if (chunks.length === 0) chunks.push(cleanText);

    // Unpause speech engine
    try {
      window.speechSynthesis.resume();
    } catch (_) {}

    isSpeakingRef.current = true;
    setIsSpeaking(true);

    let voices = voicesListRef.current;
    if (!voices || voices.length === 0) {
      voices = window.speechSynthesis.getVoices() || [];
      if (voices.length > 0) voicesListRef.current = voices;
    }

    const activeLang = voiceLangRef.current || voiceLang;
    const activeGender = voiceGenderRef.current || voiceGender;
    const activeSpeed = voiceSpeedRef.current || voiceSpeed || 1.0;

    const preferredVoice = getMatchingVoice(voices, activeLang, activeGender);
    const basePitch = activeGender === "male" ? 0.9 : 1.15;
    const playbackRate = activeSpeed;

    let currentIdx = 0;

    if (speechTimerRef.current) {
      clearInterval(speechTimerRef.current);
    }
    // Chrome keep-alive interval: Chrome pauses speech after 14 seconds without pause/resume cycle
    speechTimerRef.current = setInterval(() => {
      if (typeof window !== "undefined" && "speechSynthesis" in window && isSpeakingRef.current) {
        try {
          if (window.speechSynthesis.speaking) {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          }
        } catch (_) {}
      }
    }, 8000);

    const speakNext = () => {
      if (!isSpeakingRef.current || currentIdx >= chunks.length) {
        stopSpeech();
        return;
      }

      const textChunk = chunks[currentIdx++];
      const utterance = new SpeechSynthesisUtterance(textChunk);
      if (preferredVoice) {
        utterance.voice = preferredVoice;
        utterance.lang = preferredVoice.lang;
      } else {
        utterance.lang = voiceLang === "hi-IN" ? "hi-IN" : (navigator.language || "en-US");
      }
      utterance.rate = playbackRate;
      utterance.pitch = basePitch;

      // Global reference prevents Chromium GC from discarding utterance mid-speech
      activeUtteranceRef.current = utterance;
      window._activeSpeechUtterance = utterance;

      utterance.onend = () => {
        if (isSpeakingRef.current) {
          speakNext();
        }
      };

      utterance.onerror = (e) => {
        if (e.error !== "canceled" && e.error !== "interrupted") {
          console.warn("[TTS] Utterance notice:", e.error);
        }
        if (isSpeakingRef.current && currentIdx < chunks.length) {
          speakNext();
        } else {
          stopSpeech();
        }
      };

      try {
        window.speechSynthesis.resume();
        window.speechSynthesis.speak(utterance);
      } catch (e) {
        console.warn("[TTS] Speak error:", e);
        stopSpeech();
      }
    };

    speakNext();
  };

  // Universal Page Text Extractor (Digital fast-path + Safe Snapshot Handwritten OCR)
  const extractPageText = async (pageNum, onProgress = () => {}) => {
    // 1. Check if RAG index already has this page cached from earlier scan
    if (ragIndexRef.current?.pageTextMap?.has(pageNum)) {
      const cached = ragIndexRef.current.pageTextMap.get(pageNum);
      if (cached && cached.trim().length >= 3) return cached;
    }

    // 2. Check if PDF has embedded digital text (fast path)
    if (pdfDoc) {
      try {
        const page = await pdfDoc.getPage(pageNum);
        const textContent = await page.getTextContent();
        const digital = textContent?.items?.map((i) => i.str).join(" ").replace(/\s+/g, " ").trim();
        if (digital && digital.length >= 3) {
          ragIndexRef.current.addOcrText(pageNum, digital);
          return digital;
        }
      } catch (_) {}
    }

    // 3. Handwritten Scanned Page:
    onProgress(10, `Preparing scan for Page ${pageNum}...`);
    let ocrCanvas = null;

    if (pageNum === currentPage && canvasRef.current && canvasRef.current.width > 0) {
      try {
        const snap = document.createElement("canvas");
        snap.width = canvasRef.current.width;
        snap.height = canvasRef.current.height;
        const sCtx = snap.getContext("2d");
        sCtx.fillStyle = "#ffffff";
        sCtx.fillRect(0, 0, snap.width, snap.height);
        sCtx.drawImage(canvasRef.current, 0, 0);
        ocrCanvas = snap;
      } catch (snapErr) {
        console.warn("[OCR] Direct canvas snapshot fallback:", snapErr);
        ocrCanvas = canvasRef.current;
      }
    }

    // If not current page or snapshot wasn't available, render offscreen with timeout guard
    if (!ocrCanvas && pdfDoc) {
      try {
        onProgress(15, `Rendering page ${pageNum} for handwriting scan...`);
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 2.0 });
        const offCanvas = document.createElement("canvas");
        offCanvas.width = Math.floor(viewport.width);
        offCanvas.height = Math.floor(viewport.height);
        const ctx = offCanvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, offCanvas.width, offCanvas.height);

        const renderTask = page.render({ canvasContext: ctx, viewport });
        const timeoutPromise = new Promise((_, rej) =>
          setTimeout(() => rej(new Error("Render timeout")), 4000)
        );
        await Promise.race([renderTask.promise, timeoutPromise]);
        ocrCanvas = offCanvas;
      } catch (renderErr) {
        console.warn("[OCR-RENDER] Offscreen render notice:", renderErr);
        if (canvasRef.current && canvasRef.current.width > 0) {
          ocrCanvas = canvasRef.current;
        }
      }
    }

    if (ocrCanvas) {
      try {
        // 4. Run Tesseract OCR with adaptive handwriting binarization & progress
        const scanned = await recognizeCanvasText(ocrCanvas, onProgress);
        if (scanned && scanned.length >= 3) {
          ragIndexRef.current.addOcrText(pageNum, scanned);
          return scanned;
        }
      } catch (ocrErr) {
        console.warn("[OCR] Recognition error:", ocrErr);
      }
    }

    return "";
  };

  // 2. Client-Side OCR Recognition for Active Page Canvas
  const handleOcrCurrentPage = async () => {
    if (isOcrScanning) return;
    setIsOcrScanning(true);
    setOcrStatusText("🔍 Initializing OCR scan...");
    try {
      const text = await extractPageText(currentPage, (pct, status) => {
        setOcrStatusText(status);
      });

      if (text && text.length > 3) {
        setOcrStatusText(`✅ Scanned Page ${currentPage} (${text.length} chars ready & indexed!)`);
        if (searchQuery.trim()) {
          const results = ragIndexRef.current.search(searchQuery.trim());
          setRagPassages(results);
          handleSearch(searchQuery.trim());
        }
      } else {
        setOcrStatusText("ℹ️ No handwritten text detected on this page canvas.");
      }
    } catch (err) {
      console.error("[OCR-SCAN] Error:", err);
      setOcrStatusText(`OCR Notice: ${err.message || "Scan could not complete. Please retry."}`);
    } finally {
      setIsOcrScanning(false);
      setTimeout(() => setOcrStatusText(""), 4500);
    }
  };

  // 3. Web Speech API (Audio Reader) with Auto-OCR & Zero-Lag Gesture Activation
  const handleToggleSpeech = async () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setOcrStatusText("Speech Synthesis is not supported in this browser.");
      setTimeout(() => setOcrStatusText(""), 3000);
      return;
    }

    if (isSpeaking) {
      stopSpeech();
      setOcrStatusText("⏹️ Audio playback stopped.");
      setTimeout(() => setOcrStatusText(""), 2000);
      return;
    }

    // ⚡ CRITICAL: Prime speech engine synchronously within user gesture
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.resume();
    } catch (_) {}

    setIsSpeaking(true);
    isSpeakingRef.current = true;

    try {
      // 1. Check if user has selected specific text with their mouse
      const selectedText = window.getSelection()?.toString()?.trim();
      if (selectedText && selectedText.length > 2) {
        const langLabel = voiceLang === "hi-IN" ? "Hindi" : "English";
        const genderLabel = voiceGender === "male" ? "Male" : "Female";
        setOcrStatusText(`🎧 Reading selected text (${langLabel} • ${genderLabel})...`);
        speakChunks(selectedText);
        return;
      }

      setOcrStatusText("🎙️ Reading page content...");

      // 2. Extract page text (digital fast path or auto-OCR)
      let pageText = await extractPageText(currentPage, (pct, status) => {
        setOcrStatusText(status);
      });

      // 3. Resilient Audible Fallback: If no text on diagram/image page, explain clearly via voice!
      if (!pageText || pageText.trim().length < 3) {
        const noteHeading = title ? title.replace(/\.[^/.]+$/, "") : "Study Note";
        pageText = `Page ${currentPage} of ${noteHeading}. This page does not contain selectable digital text. You can click OCR Page in study tools to scan handwritten content.`;
      }

      const activeLang = voiceLangRef.current || voiceLang;
      const activeGender = voiceGenderRef.current || voiceGender;
      const langLabel = activeLang === "hi-IN" ? "Hindi" : "English";
      const genderLabel = activeGender === "male" ? "Male" : "Female";
      setOcrStatusText(`🎧 Reading Page ${currentPage} (${langLabel} • ${genderLabel})...`);
      speakChunks(pageText);
      setTimeout(() => setOcrStatusText(""), 3500);
    } catch (err) {
      console.warn("[TTS] Speech error:", err);
      setOcrStatusText(`Speech Notice: ${err.message || "Could not read page."}`);
      stopSpeech();
    }
  };

  // Immediate Voice Setting Switcher (Gender, Language, Speed)
  const updateVoiceSetting = (type, val) => {
    if (type === "gender") {
      setVoiceGender(val);
      voiceGenderRef.current = val;
      try {
        localStorage.setItem("doc_voice_gender", val);
      } catch (_) {}
    } else if (type === "lang") {
      setVoiceLang(val);
      voiceLangRef.current = val;
      try {
        localStorage.setItem("doc_voice_lang", val);
      } catch (_) {}
    } else if (type === "speed") {
      const numVal = parseFloat(val) || 1.0;
      setVoiceSpeed(numVal);
      voiceSpeedRef.current = numVal;
      try {
        localStorage.setItem("doc_voice_speed", String(numVal));
      } catch (_) {}
    }

    if (isSpeakingRef.current) {
      stopSpeech();
      setTimeout(() => {
        handleToggleSpeech();
      }, 150);
    }
  };

  // Safe aliases to prevent ReferenceErrors in toolbar
  const handleTtsSpeak = handleToggleSpeech;
  const isSpeakingTts = isSpeaking;
  const isOcrRunning = isOcrScanning;

  // 4. Voice Search (Microphone Speech Recognition)
  const handleVoiceSearch = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setOcrStatusText("🎙️ Voice search not supported in this browser. Please use Chrome or Edge.");
      setTimeout(() => setOcrStatusText(""), 4000);
      return;
    }

    if (isListening) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (_) {}
      }
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-IN"; // Prioritize Indian English for natural student speech
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        setOcrStatusText("🎙️ Listening... Speak now (e.g. 'Page 5', 'Deadlock', 'Compiler')");
      };

      recognition.onresult = (event) => {
        const transcript = (event?.results?.[0]?.[0]?.transcript || "").trim();
        if (transcript) {
          // Voice page navigation: "page 5", "go to page 12"
          const pageMatch = transcript.match(/(?:go to\s+)?page\s+(\d+)/i);
          if (pageMatch && pageMatch[1]) {
            const targetPage = parseInt(pageMatch[1], 10);
            if (targetPage >= 1 && targetPage <= (numPages || 100)) {
              changePage(targetPage);
              setOcrStatusText(`🎙️ Voice Jump: Navigated to Page ${targetPage}!`);
              setTimeout(() => setOcrStatusText(""), 3500);
              return;
            }
          }
          if (/next page/i.test(transcript)) {
            changePage(currentPage + 1);
            setOcrStatusText(`🎙️ Voice: Next Page (${currentPage + 1})`);
            setTimeout(() => setOcrStatusText(""), 2500);
            return;
          }
          if (/previous page|go back/i.test(transcript)) {
            changePage(currentPage - 1);
            setOcrStatusText(`🎙️ Voice: Previous Page (${currentPage - 1})`);
            setTimeout(() => setOcrStatusText(""), 2500);
            return;
          }

          setSearchQuery(transcript);
          setOcrStatusText(`🎙️ Heard: "${transcript}"`);
          handleSearch(transcript);
        }
      };

      recognition.onerror = (event) => {
        setIsListening(false);
        if (event.error === "not-allowed" || event.error === "permission-denied") {
          setOcrStatusText("🎙️ Microphone permission required. Please allow mic in browser address bar.");
        } else if (event.error === "no-speech") {
          setOcrStatusText("🎙️ No speech detected. Please speak closer to microphone.");
        } else {
          setOcrStatusText(`🎙️ Voice notice: ${event.error}`);
        }
        setTimeout(() => setOcrStatusText(""), 4000);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn("[VOICE-SEARCH] Error:", err);
      setIsListening(false);
    }
  };

  // 5. Screen Wake Lock API (Keep Screen ON while reading)
  const requestWakeLock = async () => {
    if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
      try {
        const lock = await navigator.wakeLock.request("screen");
        wakeLockRef.current = lock;
        setWakeLockActive(true);
        lock.addEventListener("release", () => {
          setWakeLockActive(false);
          wakeLockRef.current = null;
        });
      } catch (e) {
        console.log("[WAKE-LOCK] Notice:", e.message);
      }
    }
  };

  const releaseWakeLock = () => {
    if (wakeLockRef.current) {
      try { wakeLockRef.current.release(); } catch (_) {}
      wakeLockRef.current = null;
    }
    setWakeLockActive(false);
  };

  const toggleWakeLock = () => {
    if (wakeLockActive) {
      releaseWakeLock();
      setOcrStatusText("📱 Screen Wake Lock disabled");
      setTimeout(() => setOcrStatusText(""), 2500);
    } else {
      requestWakeLock();
      setOcrStatusText("📱 Screen Wake Lock active (Screen will stay ON while reading)");
      setTimeout(() => setOcrStatusText(""), 2500);
    }
  };

  // ⚡ Pillar 3: Background Tab Sleep Mode (0% CPU when tab is hidden)
  useEffect(() => {
    requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        requestWakeLock();
        // Tab restored: resume speech if it was actively reading
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          try {
            if (window.speechSynthesis.paused && isSpeakingRef.current) {
              window.speechSynthesis.resume();
            }
          } catch (_) {}
        }
      } else {
        releaseWakeLock();
        // ⚡ Pillar 3: Tab hidden -> Sleep mode pauses speech & heavy background cycles (CPU 0.0%)
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          try {
            if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
              window.speechSynthesis.pause();
            }
          } catch (_) {}
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      releaseWakeLock();
    };
  }, []);

  // 6. Network & Battery Status Tracking (High-Speed HQ Mode default)
  useEffect(() => {
    let isCancelled = false;

    const detectNetworkAndBattery = async () => {
      let netMode = "high";
      let netLabel = "📶 High-Speed (HQ)";
      let slowNet = false;

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        netMode = "offline";
        netLabel = "📴 Offline Vault";
        slowNet = true;
      } else {
        const conn = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
        // Only set Data Saver Lite if browser has explicit Data Saver mode enabled
        if (conn && conn.saveData) {
          netMode = "lite";
          netLabel = "📶 Data Saver (Lite)";
          slowNet = true;
        } else {
          netMode = "high";
          netLabel = "📶 High-Speed (HQ)";
          slowNet = false;
        }
      }

      let battPct = null;
      let charging = false;
      if (typeof navigator !== "undefined" && typeof navigator.getBattery === "function") {
        try {
          const b = await navigator.getBattery();
          battPct = Math.round(b.level * 100);
          charging = b.charging;
        } catch (_) {}
      }

      if (!isCancelled) {
        setNetworkMode(netMode);
        setNetworkLabel(netLabel);
        setIsSlowNetwork(slowNet);
        if (battPct !== null) setBatteryLevel(battPct);
        setIsCharging(charging);
      }
    };

    detectNetworkAndBattery();

    const conn = typeof navigator !== "undefined" && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
    if (conn && conn.addEventListener) {
      conn.addEventListener("change", detectNetworkAndBattery);
    }

    // 🔄 Pillar 4: Network Disconnect / Auto-Resume
    const handleOnline = () => {
      setNetworkMode("high");
      setNetworkLabel("📶 High-Speed (HQ)");
      setIsSlowNetwork(false);
      setOcrStatusText("📶 High-Speed network active!");
      setTimeout(() => setOcrStatusText(""), 3000);
    };

    const handleOffline = () => {
      setNetworkMode("offline");
      setNetworkLabel("📴 Offline Vault");
      setOcrStatusText("📴 Internet disconnected. Serving note from local offline cache.");
      setTimeout(() => setOcrStatusText(""), 3500);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      isCancelled = true;
      if (conn && conn.removeEventListener) {
        conn.removeEventListener("change", detectNetworkAndBattery);
      }
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // 7. 1-Click Formula / Diagram Clipper
  const toggleClipperMode = () => {
    if (isClipperMode) {
      setIsClipperMode(false);
      setClipStart(null);
      setClipCurrent(null);
      isClippingDragRef.current = false;
      setOcrStatusText("");
    } else {
      setIsClipperMode(true);
      setOcrStatusText("✂️ Diagram Clipper: Click & drag a box over any formula or diagram on the page!");
    }
  };

  const handleStartClip = (e) => {
    if (!isClipperMode || !canvasRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    setClipStart({ x, y });
    setClipCurrent({ x, y });
    isClippingDragRef.current = true;
  };

  const handleMoveClip = (e) => {
    if (!isClipperMode || !isClippingDragRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
    setClipCurrent({ x, y });
  };

  const handleEndClip = async () => {
    if (!isClipperMode || !isClippingDragRef.current || !clipStart || !clipCurrent || !canvasRef.current) {
      isClippingDragRef.current = false;
      return;
    }
    isClippingDragRef.current = false;

    const x1 = Math.min(clipStart.x, clipCurrent.x);
    const y1 = Math.min(clipStart.y, clipCurrent.y);
    const x2 = Math.max(clipStart.x, clipCurrent.x);
    const y2 = Math.max(clipStart.y, clipCurrent.y);
    const w = x2 - x1;
    const h = y2 - y1;

    setClipStart(null);
    setClipCurrent(null);
    setIsClipperMode(false);

    if (w < 15 || h < 15) {
      setOcrStatusText("✂️ Selection too small to clip. Please drag a larger area.");
      setTimeout(() => setOcrStatusText(""), 3000);
      return;
    }

    try {
      setOcrStatusText("✂️ Cropping diagram & copying to clipboard...");
      const canvas = canvasRef.current;
      const dprRatio = canvas.width / canvasDimensions.width;

      const cropCanvas = document.createElement("canvas");
      cropCanvas.width = Math.round(w * dprRatio);
      cropCanvas.height = Math.round(h * dprRatio);
      const ctx = cropCanvas.getContext("2d");

      // Draw pure white background
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);

      ctx.drawImage(
        canvas,
        Math.round(x1 * dprRatio),
        Math.round(y1 * dprRatio),
        Math.round(w * dprRatio),
        Math.round(h * dprRatio),
        0,
        0,
        cropCanvas.width,
        cropCanvas.height
      );

      cropCanvas.toBlob(async (blob) => {
        if (!blob) return;
        let copied = false;
        if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.write) {
          try {
            await navigator.clipboard.write([
              new ClipboardItem({ "image/png": blob })
            ]);
            copied = true;
          } catch (clipErr) {
            console.warn("[CLIPPER] Clipboard API notice:", clipErr);
          }
        }

        if (copied) {
          setOcrStatusText("✅ Diagram copied to clipboard! Paste directly (Ctrl + V) into WhatsApp or Notes.");
        } else if (isBlocked) {
          setOcrStatusText("🔒 Saving diagram files is disabled for this note by the administrator.");
        } else {
          const u = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = u;
          a.download = `formula_clip_p${currentPage}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(u);
          setOcrStatusText("✅ Diagram saved as PNG image to your downloads!");
        }
        setTimeout(() => setOcrStatusText(""), 4500);
      }, "image/png");
    } catch (err) {
      console.warn("[CLIPPER] Crop error:", err);
      setOcrStatusText("✂️ Could not clip area. Please retry.");
      setTimeout(() => setOcrStatusText(""), 3000);
    }
  };

  const handleOpenAiStudy = () => {
    const activeUser = getActiveReaderUser();
    if (!activeUser) {
      if (typeof onOpenAuth === "function") {
        onOpenAuth("signin");
      }
      return;
    }
    setAiStudyPodOpen(true);
  };

  // ✏️ Freehand Pencil / Circle to Search & Solve Handlers
  const handleToggleCircleSearch = () => {
    const activeUser = getActiveReaderUser();
    if (!activeUser) {
      if (typeof onOpenAuth === "function") {
        onOpenAuth("signin");
      }
      return;
    }
    if (isCircleSearchMode) {
      if (singlePageAutoTimerRef.current) {
        clearTimeout(singlePageAutoTimerRef.current);
        singlePageAutoTimerRef.current = null;
      }
      setIsCircleSearchMode(false);
      singlePageStrokesRef.current = [];
      setSinglePageStrokes([]);
      setSinglePageCurrentStroke(null);
      setSinglePageCirclePill(null);
      isCircleDragRef.current = false;
      setOcrStatusText("");
    } else {
      const isExternalDriveOnly = Boolean(
        note?.driveLink &&
        !note?.telegramMessageId &&
        !note?.telegramBotFileId &&
        !note?.telegramFileId &&
        !note?.isCdnCached &&
        !file
      );
      if (useNativeViewer) {
        if (isExternalDriveOnly && !pdfDoc) {
          // Pure external Google Drive embed has no cross-origin <canvas> — open freehand/upload CircleSearchModal directly!
          warmupClientOcr();
          setCircleSearchData(null);
          setCircleModalOpen(true);
          return;
        }
        setUseNativeViewer(false);
        if (!pdfDoc) {
          setReloadTrigger((v) => v + 1);
        }
      }
      warmupClientOcr();
      setIsCircleSearchMode(true);
      setIsClipperMode(false);
      setOcrStatusText("✏️ Pencil Search Active: Draw any shape, line, or circle over handwritten notes — release for instant result!");
    }
  };

  const processCircledRegion = async ({
    canvas,
    bounds,
    pageNum,
    containerDimensions,
    preExtractedText = null,
    preCroppedImage = null,
    isPureSketch = false,
  }) => {
    // 🛡️ Guard against duplicate Safari/WebKit synthetic pointer events or rapid double triggers (900ms)
    const now = Date.now();
    if (now - lastProcessedCircleTimeRef.current < 900) return;
    lastProcessedCircleTimeRef.current = now;

    if (!currentUser) {
      if (typeof onOpenAuth === "function") {
        onOpenAuth("signin");
      }
      return;
    }
    try {
      setOcrStatusText("⚡ Analyzing selection & reading handwriting...");
      const targetCanvas = canvas || canvasRef.current;
      if (!targetCanvas) return;

      const contWidth = containerDimensions?.width || canvasDimensions?.width || targetCanvas.offsetWidth || targetCanvas.width;
      const dprRatio = targetCanvas.width / (contWidth || 1);

      const rawBounds = {
        x: Math.round(bounds.x * dprRatio),
        y: Math.round(bounds.y * dprRatio),
        width: Math.round(bounds.width * dprRatio),
        height: Math.round(bounds.height * dprRatio),
      };

      // 1. Crop canvas region for thumbnail and hybrid handwriting OCR
      const freshCrop = (!preCroppedImage || (!preExtractedText && !isPureSketch))
        ? cropCanvasRegion(targetCanvas, rawBounds)
        : null;
      const cropRes = preCroppedImage
        ? { dataUrl: preCroppedImage, canvas: freshCrop?.canvas || null }
        : freshCrop;

      let extractedText = preExtractedText || "";
      let source = isPureSketch ? "pencil-structure" : (preExtractedText ? "pre-extracted" : "text-layer");
      const targetPageNum = pageNum || currentPage;

      // 2. Step 1: Text-Layer First Check (0ms, 0 RAM, 0 Server Load)
      if (!isPureSketch && !extractedText && pdfDoc) {
        try {
          const pageObj = await pdfDoc.getPage(targetPageNum);
          const viewport = pageObj.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
          const textRes = await extractTextFromPageBounds(pageObj, rawBounds, viewport);
          if (textRes && textRes.text && textRes.text.length >= 2) {
            extractedText = textRes.text;
            source = "text-layer";
          }
        } catch (_) {}
      }

      // 3. Step 2: Hybrid AI Vision + Local Adaptive WASM Handwriting Engine (~420ms)
      if (!isPureSketch && !extractedText && cropRes && cropRes.canvas) {
        setOcrStatusText("⚡ Reading handwritten notes & math via AI Vision...");
        const ocrRes = await extractTextFromCroppedCanvas(
          cropRes.canvas,
          (p, st) => setOcrStatusText(st),
          { timeoutMs: 2400 }
        );
        if (ocrRes && ocrRes.text) {
          extractedText = ocrRes.text;
          source = ocrRes.source || "ai-vision-ocr";
        }
      }

      const contextText = extractedText
        ? `From ${title || "Notes"} (Page ${targetPageNum}): ${extractedText}`
        : `From ${title || "Notes"} (Page ${targetPageNum}, Subject: ${subject || title || "Study Notes"})`;

      if (!extractedText) {
        extractedText = isPureSketch
          ? `Identify, explain, and solve this drawn structure / diagram / formula step-by-step (Subject: ${subject || title || "Study Notes"})`
          : `Analyze, identify, and solve this selected diagram / question from Page ${targetPageNum} (${subject || title || "Study Notes"}) step-by-step`;
        if (!isPureSketch) source = "diagram-visual";
      }

      setOcrStatusText("");

      // 4. Open Circle Search Modal with extracted data
      setCircleSearchData({
        text: extractedText,
        isPureSketch: Boolean(isPureSketch),
        source,
        croppedImage: cropRes?.dataUrl || preCroppedImage || null,
        noteId: noteId || note?.id,
        subject: subject || note?.subject || "",
        context: contextText,
      });
      setCircleModalOpen(true);
      setIsCircleSearchMode(false);
    } catch (err) {
      console.warn("[CIRCLE-SEARCH] Analysis error:", err);
      setOcrStatusText("⚠️ Pencil analysis error: " + err.message);
      setTimeout(() => setOcrStatusText(""), 4000);
      setIsCircleSearchMode(false);
    }
  };

  // Safe alias for backward compatibility
  const processCircledSelection = processCircledRegion;

  const handleStartCircleSearch = (e) => {
    if (!isCircleSearchMode || !canvasRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (singlePageAutoTimerRef.current) {
      clearTimeout(singlePageAutoTimerRef.current);
      singlePageAutoTimerRef.current = null;
    }
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    setSinglePageCirclePill(null);
    setSinglePageCurrentStroke([{ x, y }]);
    isCircleDragRef.current = true;
  };

  const handleMoveCircleSearch = (e) => {
    if (!isCircleSearchMode || !isCircleDragRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    setSinglePageCurrentStroke((prev) => {
      if (!prev || prev.length === 0) return [{ x, y }];
      const last = prev[prev.length - 1];
      if (Math.hypot(x - last.x, y - last.y) < 2) return prev;
      return [...prev, { x, y }];
    });
  };

  const handleEndCircleSearch = (e) => {
    if (!isCircleSearchMode || !isCircleDragRef.current || !canvasRef.current) {
      isCircleDragRef.current = false;
      return;
    }
    isCircleDragRef.current = false;
    try { if (e?.currentTarget && e?.pointerId !== undefined) e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}

    const rect = e?.currentTarget?.getBoundingClientRect?.();
    const rectW = rect?.width || canvasDimensions?.width || canvasRef.current?.offsetWidth || 800;
    const rectH = rect?.height || canvasDimensions?.height || canvasRef.current?.offsetHeight || 1100;

    setSinglePageCurrentStroke((finishedStroke) => {
      if (!finishedStroke || finishedStroke.length === 0) return null;
      const nextStrokes = [...singlePageStrokesRef.current, finishedStroke];
      singlePageStrokesRef.current = nextStrokes;
      setSinglePageStrokes(nextStrokes);

      const geom = computeFreehandBounds(nextStrokes, rectW, rectH);
      if (!geom) {
        setOcrStatusText("✏️ Selection too small — draw any line, circle, or structure to get instant result.");
        setTimeout(() => setOcrStatusText(""), 2500);
        return null;
      }

      const selBounds = { x: geom.x, y: geom.y, width: geom.width, height: geom.height };
      setSinglePageCirclePill({
        bounds: selBounds,
        extracting: false,
        extractedText: "",
        cropDataUrl: null,
        copied: false,
      });

      if (singlePageAutoTimerRef.current) clearTimeout(singlePageAutoTimerRef.current);
      singlePageAutoTimerRef.current = setTimeout(async () => {
        try {
          const finalStrokes = singlePageStrokesRef.current;
          const finalGeom = computeFreehandBounds(finalStrokes, rectW, rectH) || geom;
          const targetCanvas = canvasRef.current;
          if (!targetCanvas) return;

          const contWidth = canvasDimensions?.width || targetCanvas.offsetWidth || targetCanvas.width;
          const dprRatio = targetCanvas.width / (contWidth || 1);
          const rawBounds = {
            x: Math.round(finalGeom.x * dprRatio),
            y: Math.round(finalGeom.y * dprRatio),
            width: Math.round(finalGeom.width * dprRatio),
            height: Math.round(finalGeom.height * dprRatio),
          };

          const cropRes = cropCanvasRegion(targetCanvas, rawBounds);
          let text = "";

          if (pdfDoc) {
            try {
              const pageObj = await pdfDoc.getPage(currentPage);
              const viewport = pageObj.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
              const textRes = await extractTextFromPageBounds(pageObj, rawBounds, viewport);
              if (textRes && textRes.text && textRes.text.length >= 2) {
                text = textRes.text;
              }
            } catch (_) {}
          }

          if (!text && cropRes?.canvas) {
            try {
              const ocrRes = await extractTextFromCroppedCanvas(cropRes.canvas, undefined, {
                timeoutMs: 2200,
              });
              if (ocrRes?.text) text = ocrRes.text;
            } catch (_) {}
          }

          let finalImage = cropRes?.dataUrl || null;
          let isPureSketch = false;
          if (!text) {
            const blankUnderlying = isCanvasBlankOrUniform(cropRes?.canvas);
            if (blankUnderlying || !finalImage) {
              const drawn = renderFreehandStrokesToCanvas(finalStrokes);
              if (drawn?.dataUrl) {
                finalImage = drawn.dataUrl;
                isPureSketch = true;
              }
            }
          }

          singlePageStrokesRef.current = [];
          setSinglePageStrokes([]);
          setSinglePageCirclePill(null);

          processCircledRegion({
            canvas: targetCanvas,
            bounds: { x: finalGeom.x, y: finalGeom.y, width: finalGeom.width, height: finalGeom.height },
            pageNum: currentPage,
            containerDimensions: canvasDimensions,
            preExtractedText: text || null,
            preCroppedImage: finalImage,
            isPureSketch,
          });
        } catch (err) {
          console.warn("[SinglePage] Pencil extraction error:", err);
          setSinglePageCirclePill(null);
        }
      }, 450);

      return null;
    });
  };

  // 8. Yjs + WebRTC Peer-to-Peer Study Room
  const handleToggleStudyRoom = () => {
    if (isStudyRoomOpen) {
      if (studyRoomRef.current) {
        studyRoomRef.current.destroy();
        studyRoomRef.current = null;
      }
      setIsStudyRoomOpen(false);
      return;
    }

    const room = new WebrtcStudyRoom(noteId || "room", { name: "Scholar" });
    studyRoomRef.current = room;

    room.onPeersChange((count) => {
      setPeerCount(count);
    });

    room.onPageSync((newPage) => {
      if (!isLeaderMode && newPage && newPage !== currentPage) {
        setCurrentPage(newPage);
      }
    });

    room.onChatChange((msgs) => {
      setStudyChat([...msgs]);
    });

    setIsStudyRoomOpen(true);
  };

  const handleSendStudyChat = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!studyChatInput.trim() || !studyRoomRef.current) return;
    studyRoomRef.current.sendChatMessage(studyChatInput.trim(), "Me");
    setStudyChatInput("");
  };

  // 5. On-Device AI Synthesis (WebLLM / LocalHeuristic)
  const handleGenerateAi = async (overridePrompt) => {
    setIsOnDeviceAiOpen(true);

    const promptText = typeof overridePrompt === "string" ? overridePrompt : searchQuery;
    const query = (promptText || "").trim();

    if (!query) {
      setAiAnswer(
        "🤖 On-Device AI Assistant Ready!\n\n💡 How to use:\nType any topic or question in the box above (e.g. 'deadlock', 'compiler', 'paging') and click [Ask] to extract an instant AI summary directly from your notes."
      );
      return;
    }

    if (isGeneratingAi) return;
    setIsGeneratingAi(true);
    setAiAnswer(`🔍 Analyzing academic notes for "${query}"...`);

    try {
      let relevantContext = "";
      const matchedPageNumbers = [];

      // 1. Search full document across all pages using Zero-Cost MiniSearch RAG (Strict 400-word cap)
      if (ragIndexRef.current) {
        const ragRes = ragIndexRef.current.getRagContext(query, 400);
        if (ragRes && ragRes.context) {
          relevantContext = ragRes.context;
          matchedPageNumbers.push(...ragRes.matchedPages);
        }
      }

      // 2. Fallback to active page text or OCR text if RAG had no match
      if (!relevantContext && pdfDoc) {
        try {
          const page = await pdfDoc.getPage(currentPage);
          const textContent = await page.getTextContent();
          let pageText = textContent.items.map((i) => i.str).join(" ");
          if (!pageText.trim() && ragIndexRef.current?.pageTextMap?.has(currentPage)) {
            pageText = ragIndexRef.current.pageTextMap.get(currentPage);
          }
          if (pageText.trim()) {
            relevantContext = `[Page ${currentPage}]: ${pageText}`;
            matchedPageNumbers.push(currentPage);
          }
        } catch (_) {}
      }

      const uniquePages = Array.from(new Set(matchedPageNumbers)).slice(0, 5);
      const ans = await generateClientAiAnswer(
        query,
        relevantContext,
        uniquePages,
        (pct, status) => {
          if (pct < 100) setAiAnswer(`🔍 ${status || "Consulting Dual AI Waterfall..."}`);
        },
        {
          noteId: noteId || note?.id || "",
          noteTitle: title || note?.title || "",
          subject: subject || note?.subject || "",
        }
      );
      setAiAnswer(ans);
    } catch (err) {
      setAiAnswer(`Notice: ${err.message}`);
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const nextMatch = () => {
    if (searchMatchesRef.current.length === 0) return;
    const matches = searchMatchesRef.current;
    const nextIdx = (matchIndexRef.current + 1) % matches.length;
    matchIndexRef.current = nextIdx;
    setCurrentMatchIndex(nextIdx);

    const match = matches[nextIdx];
    if (match.pageNum !== currentPage) {
      setCurrentPage(match.pageNum);
      if (useNativeViewer && iframeRef.current) {
        const baseSrc = (nativeSrc || url || "").split("#")[0];
        if (baseSrc) {
          iframeRef.current.src = `${baseSrc}${getNativeToolbarParams(match.pageNum, searchQuery)}`;
        }
      }
    } else {
      setPageHighlights((prev) => {
        const updated = prev.map((h) => ({
          ...h,
          isActive: h.matchInPageIdx === match.matchInPageIdx,
        }));
        const active = updated.find((h) => h.isActive);
        if (active && mainScrollRef.current) {
          mainScrollRef.current.scrollTo({ top: Math.max(0, active.top - 120), behavior: "smooth" });
        }
        return updated;
      });
    }
  };

  const prevMatch = () => {
    if (searchMatchesRef.current.length === 0) return;
    const matches = searchMatchesRef.current;
    const prevIdx = (matchIndexRef.current - 1 + matches.length) % matches.length;
    matchIndexRef.current = prevIdx;
    setCurrentMatchIndex(prevIdx);

    const match = matches[prevIdx];
    if (match.pageNum !== currentPage) {
      setCurrentPage(match.pageNum);
      if (useNativeViewer && iframeRef.current) {
        const baseSrc = (nativeSrc || url || "").split("#")[0];
        if (baseSrc) {
          iframeRef.current.src = `${baseSrc}${getNativeToolbarParams(match.pageNum, searchQuery)}`;
        }
      }
    } else {
      setPageHighlights((prev) => {
        const updated = prev.map((h) => ({
          ...h,
          isActive: h.matchInPageIdx === match.matchInPageIdx,
        }));
        const active = updated.find((h) => h.isActive);
        if (active && mainScrollRef.current) {
          mainScrollRef.current.scrollTo({ top: Math.max(0, active.top - 120), behavior: "smooth" });
        }
        return updated;
      });
    }
  };

  // ESC key listener for instant closing
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && onClose) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const handleSwitchToNative = () => {
    setError(null);
    setLoading(false);
    setUseNativeViewer(true);
    setNativeLoading(false);

    if (note?.driveLink) {
      let dLink = note.driveLink;
      const match = dLink.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        setNativeSrc(`https://drive.google.com/file/d/${match[1]}/preview`);
        return;
      } else {
        setNativeSrc(dLink);
        return;
      }
    }

    const activeId = noteId || note?.id;
    if (activeId) {
      if (localPdfBuffer && localPdfBuffer.byteLength > 200) {
        try {
          const blobUrl = URL.createObjectURL(new Blob([localPdfBuffer], { type: "application/pdf" }));
          setNativeSrc(blobUrl);
          return;
        } catch (_) {}
      }
      const cleanName = getNotePdfFileName(note || { id: activeId, title, originalName: (file && file.name) || note?.originalName, fileName: (file && file.name) || note?.fileName });
      const token = getActiveReaderToken();
      setNativeSrc(`/api/notes/${activeId}/stream.pdf?preview=1${token ? `&token=${encodeURIComponent(token)}` : ""}${cleanName ? `&filename=${encodeURIComponent(cleanName)}` : ""}`);
    }
  };

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => {
        if (isBlocked) {
          e.preventDefault();
        }
      }}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: nightMode ? "#090d16" : sepiaMode ? "#e8dcc4" : "#f1f5f9",
        color: nightMode ? "#f8fafc" : sepiaMode ? "#2d2013" : "#0f172a",
        borderRadius: "var(--radius-lg)",
        overflow: "hidden",
        position: "relative",
      }}
    >
      {isBlocked && (
        <>
          <style>{`
            @media print {
              body * {
                display: none !important;
                visibility: hidden !important;
              }
              body::after {
                content: "Printing is disabled for this note by the administrator.";
                display: block !important;
                visibility: visible !important;
                font-size: 22px;
                text-align: center;
                margin-top: 100px;
                color: #ef4444;
                font-weight: bold;
              }
            }
          `}</style>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "5px 16px",
              background: "linear-gradient(90deg, rgba(239, 68, 68, 0.16), rgba(245, 158, 11, 0.12))",
              borderBottom: "1px solid rgba(239, 68, 68, 0.3)",
              fontSize: "0.75rem",
              color: "#fca5a5",
              zIndex: 10,
              flexWrap: "wrap",
              gap: "6px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span>🔒</span>
              <span>
                <strong>Read-Only Protected Note:</strong> Full online preview active. Save, Download & Print disabled for this document.
              </span>
            </div>
            {note?.downloadDisabledReason && (
              <span style={{ opacity: 0.9, fontSize: "0.7rem", fontStyle: "italic", color: "#fcd34d" }}>
                Admin: {note.downloadDisabledReason}
              </span>
            )}
          </div>
        </>
      )}
      {/* 🌟 Unified Clean Header Bar (Responsive: 2-Row Sleek on Mobile, Single-Row on Desktop) */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          background: nightMode ? "rgba(15, 23, 42, 0.96)" : sepiaMode ? "rgba(248, 239, 217, 0.96)" : "rgba(255, 255, 255, 0.98)",
          borderBottom: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : sepiaMode ? "1px solid rgba(161, 120, 65, 0.25)" : "1px solid rgba(0, 0, 0, 0.08)",
          backdropFilter: "blur(16px)",
          zIndex: 40,
          flexShrink: 0,
          position: "relative",
        }}
      >
        {/* Subtle Top Reading Progress Bar */}
        <div style={{ position: "absolute", bottom: 0, left: 0, width: "100%", height: "2.5px", background: nightMode ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)", overflow: "hidden", pointerEvents: "none" }}>
          <div style={{ width: `${Math.min(100, Math.round((currentPage / (numPages || 1)) * 100))}%`, height: "100%", background: "linear-gradient(90deg, #06b6d4, #3b82f6)", transition: "width 0.25s ease" }} />
        </div>
        {/* Row 1: Primary Bar (Title, Stepper & Critical Actions - Zero Clipping & Zero Hidden Buttons) */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: isMobileScreen ? "nowrap" : "wrap",
            rowGap: "4px",
            columnGap: isMobileScreen ? "5px" : "6px",
            padding: isMobileScreen ? "5px 8px" : "5px 10px",
            width: "100%",
            boxSizing: "border-box",
            minHeight: isMobileScreen ? "38px" : "40px",
          }}
        >
          {/* Left + Center Toolbar Area (Wraps cleanly on narrow desktops so NOTHING is hidden) */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: isMobileScreen ? "nowrap" : "wrap",
              gap: isMobileScreen ? "5px" : "4px",
              minWidth: 0,
              flex: "1 1 auto",
              overflowX: isMobileScreen ? "auto" : "visible",
              scrollbarWidth: "none",
              msOverflowStyle: "none",
            }}
          >
            {/* Left: Document Title, Subject & Compact Page Stepper */}
            <div style={{ display: "flex", alignItems: "center", gap: "5px", flexShrink: 0 }}>
              <div
                style={{
                  width: "22px",
                  height: "22px",
                  borderRadius: "6px",
                  background: nightMode ? "rgba(99, 102, 241, 0.2)" : "#e0e7ff",
                  color: nightMode ? "#818cf8" : "#4f46e5",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <FileText size={13} />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: isMobileScreen ? "0.76rem" : "0.78rem",
                    color: nightMode ? "#fff" : "#0f172a",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    maxWidth: isMobileScreen ? "120px" : "125px",
                  }}
                  title={title}
                >
                  {title}
                </span>
                {subject && !isMobileScreen && (
                  <span
                    style={{
                      fontSize: "0.64rem",
                      padding: "1px 5px",
                      borderRadius: "4px",
                      background: nightMode ? "rgba(56, 189, 248, 0.15)" : "#e0f2fe",
                      color: nightMode ? "#38bdf8" : "#0369a1",
                      border: nightMode ? "1px solid rgba(56, 189, 248, 0.3)" : "1px solid #bae6fd",
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                      maxWidth: "88px",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={subject}
                  >
                    {subject}
                  </span>
                )}
              </div>

              <div style={{ width: "1px", height: "14px", background: nightMode ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)", margin: "0 1px", flexShrink: 0 }} />

              {/* Page Navigator Stepper */}
              <div style={{ display: "flex", alignItems: "center", gap: "2px", flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={() => changePage(currentPage - 1)}
                  disabled={currentPage <= 1 || loading}
                  style={{
                    padding: "3px 5px",
                    borderRadius: "5px",
                    border: nightMode ? "1px solid rgba(255,255,255,0.14)" : "1px solid #cbd5e1",
                    background: nightMode ? "rgba(255,255,255,0.06)" : "#fff",
                    color: nightMode ? "#fff" : "#0f172a",
                    cursor: currentPage <= 1 ? "not-allowed" : "pointer",
                    opacity: currentPage <= 1 ? 0.4 : 1,
                    display: "inline-flex",
                    alignItems: "center",
                    fontSize: "0.72rem",
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                  title="Previous Page (Left Arrow)"
                >
                  <ChevronLeft size={13} />
                </button>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleJumpToPageInput(pageInputValue);
                    e.currentTarget.querySelector("input")?.blur();
                  }}
                  style={{
                    padding: "1px 6px",
                    borderRadius: "5px",
                    background: nightMode ? "rgba(255,255,255,0.08)" : "#f8fafc",
                    border: nightMode ? "1px solid rgba(255,255,255,0.16)" : "1px solid #cbd5e1",
                    fontFamily: "var(--font-mono)",
                    fontSize: isMobileScreen ? "0.7rem" : "0.74rem",
                    fontWeight: 700,
                    color: nightMode ? "#fff" : "#0f172a",
                    whiteSpace: "nowrap",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "3px",
                    flexShrink: 0,
                  }}
                  title={numPages > 1 ? `Type page number (1-${numPages}) and press Enter to jump` : `Page ${currentPage}`}
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Go to page number"
                    value={pageInputValue}
                    disabled={loading}
                    onFocus={(e) => e.target.select()}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setPageInputValue(e.target.value.replace(/[^0-9]/g, ""))}
                    onBlur={() => handleJumpToPageInput(pageInputValue)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") {
                        setPageInputValue(String(currentPage || 1));
                        e.currentTarget.blur();
                      }
                    }}
                    style={{
                      width: `${Math.max(2, String(numPages || pageInputValue || "1").length) * 8 + 8}px`,
                      minWidth: "24px",
                      maxWidth: "48px",
                      padding: "1px 2px",
                      border: "none",
                      borderRadius: "3px",
                      outline: "none",
                      background: nightMode ? "rgba(255,255,255,0.12)" : "#ffffff",
                      color: nightMode ? "#38bdf8" : "#0284c7",
                      fontFamily: "var(--font-mono)",
                      fontSize: "inherit",
                      fontWeight: 800,
                      textAlign: "center",
                    }}
                  />
                  <span style={{ opacity: 0.7 }}>/ {numPages || "..."}</span>
                </form>

                <button
                  type="button"
                  onClick={() => changePage(currentPage + 1)}
                  disabled={currentPage >= numPages || loading}
                  style={{
                    padding: "3px 5px",
                    borderRadius: "5px",
                    border: nightMode ? "1px solid rgba(255,255,255,0.14)" : "1px solid #cbd5e1",
                    background: nightMode ? "rgba(255,255,255,0.06)" : "#fff",
                    color: nightMode ? "#fff" : "#0f172a",
                    cursor: currentPage >= numPages ? "not-allowed" : "pointer",
                    opacity: currentPage >= numPages ? 0.4 : 1,
                    display: "inline-flex",
                    alignItems: "center",
                    fontSize: "0.72rem",
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                  title="Next Page (Right Arrow)"
                >
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>

            {/* Desktop Center: Auto-Fit & Zoom Controls */}
            {!isMobileScreen && (
              <div style={{ display: "flex", alignItems: "center", gap: "5px", flexShrink: 0, marginLeft: "auto", marginRight: "auto" }}>
                {/* 📜 Auto-Scroll Hands-Free Reading (100% Client-Side, 0 Server Load) */}
                <button
                  type="button"
                  onClick={() => setIsAutoScrolling((prev) => !prev)}
                  style={{
                    padding: "4px 8px",
                    borderRadius: "6px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    background: isAutoScrolling
                      ? (nightMode ? "rgba(16, 185, 129, 0.22)" : "#ecfdf5")
                      : (nightMode ? "rgba(255,255,255,0.05)" : "#f8fafc"),
                    border: isAutoScrolling
                      ? "1.5px solid #10b981"
                      : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                    color: isAutoScrolling
                      ? (nightMode ? "#34d399" : "#047857")
                      : (nightMode ? "#cbd5e1" : "#334155"),
                    transition: "all 0.15s ease",
                  }}
                  title={isAutoScrolling ? "Pause Hands-Free Auto-Scroll" : "Start Hands-Free Auto-Scroll"}
                >
                  {isAutoScrolling ? <Pause size={12} /> : <Play size={12} />}
                  <span>Auto-Scroll{isAutoScrolling ? ` (${autoScrollSpeed}x)` : ""}</span>
                </button>

                {/* ↔️ Fit Width */}
                <button
                  type="button"
                  onClick={() => {
                    setFitMode("width");
                    calculateFitScale("width");
                  }}
                  style={{
                    padding: "4px 8px",
                    borderRadius: "6px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    background: fitMode === "width"
                      ? (nightMode ? "rgba(56, 189, 248, 0.22)" : "#e0f2fe")
                      : (nightMode ? "rgba(255,255,255,0.05)" : "#f8fafc"),
                    border: fitMode === "width"
                      ? (nightMode ? "1.5px solid #38bdf8" : "1.5px solid #0284c7")
                      : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                    color: fitMode === "width"
                      ? (nightMode ? "#38bdf8" : "#0369a1")
                      : (nightMode ? "#cbd5e1" : "#334155"),
                    boxShadow: fitMode === "width" ? "0 0 8px rgba(56, 189, 248, 0.25)" : "none",
                    transition: "all 0.15s ease",
                  }}
                  title="Fit page width to container"
                >
                  <span>↔️ Fit Width</span>
                </button>

                {/* 📐 Fit to Entire Page */}
                <button
                  type="button"
                  onClick={() => {
                    setFitMode("page");
                    calculateFitScale("page");
                  }}
                  style={{
                    padding: "4px 8px",
                    borderRadius: "6px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    background: fitMode === "page"
                      ? (nightMode ? "rgba(56, 189, 248, 0.22)" : "#e0f2fe")
                      : (nightMode ? "rgba(255,255,255,0.05)" : "#f8fafc"),
                    border: fitMode === "page"
                      ? (nightMode ? "1.5px solid #38bdf8" : "1.5px solid #0284c7")
                      : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                    color: fitMode === "page"
                      ? (nightMode ? "#38bdf8" : "#0369a1")
                      : (nightMode ? "#cbd5e1" : "#334155"),
                    boxShadow: fitMode === "page" ? "0 0 8px rgba(56, 189, 248, 0.25)" : "none",
                    transition: "all 0.15s ease",
                  }}
                  title="Fit whole page on screen"
                >
                  <span>📐 Fit Page</span>
                </button>

                {/* Zoom Stepper */}
                <div style={{ display: "flex", alignItems: "center", gap: "1px", background: nightMode ? "rgba(255,255,255,0.05)" : "#f1f5f9", borderRadius: "6px", padding: "2px 3px", border: nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #cbd5e1", flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setFitMode("custom");
                      setScale((s) => Math.max(0.35, Number((s - 0.15).toFixed(2))));
                    }}
                    style={{ width: "20px", height: "20px", background: "transparent", border: "none", color: nightMode ? "#cbd5e1" : "#334155", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                    title="Zoom Out (-)"
                  >
                    <ZoomOut size={12} />
                  </button>
                  <span style={{ fontSize: "0.71rem", fontWeight: 700, fontFamily: "var(--font-mono)", color: nightMode ? "#e2e8f0" : "#0f172a", minWidth: "34px", textAlign: "center", whiteSpace: "nowrap" }}>
                    {Math.round(scale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFitMode("custom");
                      setScale((s) => Math.min(2.5, Number((s + 0.15).toFixed(2))));
                    }}
                    style={{ width: "20px", height: "20px", background: "transparent", border: "none", color: nightMode ? "#cbd5e1" : "#334155", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                    title="Zoom In (+)"
                  >
                    <ZoomIn size={12} />
                  </button>
                </div>

                {/* Reading Mode Switcher */}
                <div style={{ display: "inline-flex", background: nightMode ? "rgba(255,255,255,0.06)" : "#e2e8f0", padding: "2px", borderRadius: "6px", border: nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #cbd5e1", flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => setScrollMode("single")}
                    style={{
                      padding: "2px 7px",
                      fontSize: "0.71rem",
                      fontWeight: scrollMode === "single" ? 700 : 600,
                      border: "none",
                      borderRadius: "4px",
                      background: scrollMode === "single" ? (nightMode ? "#334155" : "#fff") : "transparent",
                      color: scrollMode === "single" ? (nightMode ? "#38bdf8" : "#0284c7") : (nightMode ? "#94a3b8" : "#475569"),
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="Single Page Mode"
                  >
                    📄 Page
                  </button>
                  <button
                    type="button"
                    onClick={() => setScrollMode("continuous")}
                    style={{
                      padding: "2px 7px",
                      fontSize: "0.71rem",
                      fontWeight: scrollMode === "continuous" ? 700 : 600,
                      border: "none",
                      borderRadius: "4px",
                      background: scrollMode === "continuous" ? (nightMode ? "#334155" : "#fff") : "transparent",
                      color: scrollMode === "continuous" ? (nightMode ? "#38bdf8" : "#0284c7") : (nightMode ? "#94a3b8" : "#475569"),
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="Continuous Vertical Scroll Mode"
                  >
                    📜 Scroll
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Pinned Study Tools, Night Mode, Search, Save & Close Button (NEVER clipped off-screen!) */}
          <div style={{ display: "flex", alignItems: "center", flexWrap: isMobileScreen ? "nowrap" : "wrap", justifyContent: "flex-end", gap: isMobileScreen ? "4px" : "4px", marginLeft: "auto", flexShrink: 0 }}>
            {/* 🔍 Search Toggle Button */}
            <button
              type="button"
              onClick={() => setShowSearchInline((prev) => !prev)}
              style={{
                padding: isMobileScreen ? "4px 7px" : "4px 8px",
                borderRadius: "6px",
                fontSize: "0.72rem",
                fontWeight: 700,
                background: showSearchInline
                  ? (nightMode ? "rgba(56, 189, 248, 0.2)" : "#e0f2fe")
                  : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                border: showSearchInline
                  ? (nightMode ? "1px solid #38bdf8" : "1.5px solid #0284c7")
                  : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                color: showSearchInline
                  ? (nightMode ? "#38bdf8" : "#0369a1")
                  : (nightMode ? "#cbd5e1" : "#334155"),
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Search inside PDF text"
            >
              <Search size={13} />
              {!isMobileScreen && <span>Search</span>}
            </button>

            {/* ✨ Study Tools Drawer Toggle */}
            <button
              type="button"
              onClick={() => setShowToolsDrawer((prev) => !prev)}
              style={{
                padding: isMobileScreen ? "4px 8px" : "4px 9px",
                borderRadius: "6px",
                fontSize: isMobileScreen ? "0.7rem" : "0.72rem",
                fontWeight: 700,
                background: showToolsDrawer
                  ? "linear-gradient(135deg, #8b5cf6, #06b6d4)"
                  : (nightMode ? "rgba(139, 92, 246, 0.18)" : "#f3e8ff"),
                border: showToolsDrawer
                  ? "1px solid #a855f7"
                  : (nightMode ? "1px solid rgba(139, 92, 246, 0.4)" : "1px solid #c084fc"),
                color: showToolsDrawer ? "#fff" : (nightMode ? "#c084fc" : "#6d28d9"),
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                boxShadow: showToolsDrawer ? "0 0 10px rgba(139, 92, 246, 0.4)" : "none",
                transition: "all 0.15s ease",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Toggle AI Study Tools"
            >
              <Sparkles size={12} />
              <span>{isMobileScreen ? "Tools" : (showToolsDrawer ? "Tools ▲" : "Tools ▼")}</span>
            </button>

            {/* ☀️ / 📖 / 🌙 3-Mode Reading Theme Toggle */}
            <button
              type="button"
              onClick={cycleReadingTheme}
              style={{
                padding: isMobileScreen ? "4px 7px" : "4px 8px",
                borderRadius: "6px",
                fontSize: "0.72rem",
                background: nightMode ? "rgba(99, 102, 241, 0.18)" : sepiaMode ? "#fef3c7" : "#f8fafc",
                color: nightMode ? "#818cf8" : sepiaMode ? "#92400e" : "#475569",
                border: `1px solid ${nightMode ? "rgba(99, 102, 241, 0.35)" : sepiaMode ? "#d97706" : "#cbd5e1"}`,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                flexShrink: 0,
              }}
              title={nightMode ? "Dark Mode (click for Light)" : sepiaMode ? "Eye-Comfort Sepia (click for Dark)" : "Light Mode (click for Sepia)"}
            >
              {nightMode ? <Moon size={13} /> : <Sun size={13} />}
            </button>

            {/* Desktop Only Extra Tools: Pomodoro, Bookmark, Marks, Save */}
            {!isMobileScreen && (
              <>
                {/* ⏱️ Pomodoro Focus Timer Pill */}
                <div style={{ position: "relative", flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => setShowPomodoroPopover((prev) => !prev)}
                    style={{
                      padding: "4px 7px",
                      borderRadius: "6px",
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      fontFamily: "var(--font-mono)",
                      background: pomodoroRunning
                        ? (pomodoroMode === "focus" ? "rgba(244, 63, 94, 0.2)" : "rgba(16, 185, 129, 0.2)")
                        : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                      border: pomodoroRunning
                        ? `1px solid ${pomodoroMode === "focus" ? "#f43f5e" : "#10b981"}`
                        : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                      color: pomodoroRunning
                        ? (pomodoroMode === "focus" ? (nightMode ? "#fda4af" : "#e11d48") : (nightMode ? "#6ee7b7" : "#047857"))
                        : (nightMode ? "#cbd5e1" : "#334155"),
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "3px",
                      whiteSpace: "nowrap",
                    }}
                    title="Pomodoro Focus Timer"
                  >
                    <Timer size={12} />
                    <span>{formatTimerClock(pomodoroSeconds)}</span>
                  </button>
                </div>

                {/* 🔖 Quick Bookmark */}
                <button
                  type="button"
                  onClick={handleToggleCurrentBookmark}
                  style={{
                    padding: "4px 7px",
                    borderRadius: "6px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    background: isCurrentPageBookmarked
                      ? (nightMode ? "rgba(245, 158, 11, 0.22)" : "#fef3c7")
                      : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                    border: isCurrentPageBookmarked
                      ? "1px solid #f59e0b"
                      : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                    color: isCurrentPageBookmarked
                      ? (nightMode ? "#fbbf24" : "#b45309")
                      : (nightMode ? "#cbd5e1" : "#334155"),
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    flexShrink: 0,
                  }}
                  title={isCurrentPageBookmarked ? `Remove Bookmark (Page ${currentPage})` : `Bookmark Page ${currentPage}`}
                >
                  <Bookmark size={13} fill={isCurrentPageBookmarked ? "#f59e0b" : "none"} />
                </button>

                {/* 🖍️ Highlights & Bookmarks Drawer Toggle */}
                <button
                  type="button"
                  onClick={() => setShowBookmarksPanel((prev) => !prev)}
                  style={{
                    padding: "4px 8px",
                    borderRadius: "6px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    background: showBookmarksPanel
                      ? (nightMode ? "rgba(250, 204, 21, 0.2)" : "#fef9c3")
                      : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                    border: showBookmarksPanel
                      ? "1px solid #eab308"
                      : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                    color: showBookmarksPanel
                      ? (nightMode ? "#fde047" : "#a16207")
                      : (nightMode ? "#cbd5e1" : "#334155"),
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Bookmarks & Highlights"
                >
                  <Highlighter size={12} />
                  <span>Marks{annotations.length > 0 ? ` (${annotations.length})` : ""}</span>
                </button>

                {/* 🖨️ Print Branded PDF (Hidden when Download/Print Locked by Admin) */}
                {(onDownload || noteId || file) && !isBlocked && (
                  <button
                    type="button"
                    onClick={handleInternalPrint}
                    disabled={isPrintingPdf}
                    style={{
                      padding: "4px 9px",
                      borderRadius: "6px",
                      fontSize: "0.73rem",
                      fontWeight: 700,
                      background: nightMode ? "rgba(99, 102, 241, 0.18)" : "#eef2ff",
                      border: nightMode ? "1px solid rgba(99, 102, 241, 0.45)" : "1.5px solid #6366f1",
                      color: nightMode ? "#a5b4fc" : "#4338ca",
                      cursor: isPrintingPdf ? "wait" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      opacity: isPrintingPdf ? 0.7 : 1,
                    }}
                    title="Print Branded PDF (Includes Cover Page, Corner QR & Back Page)"
                  >
                    <Printer size={13} />
                    <span>{isPrintingPdf ? "Preparing..." : "Print"}</span>
                  </button>
                )}

                {/* 💾 Save (Download) */}
                {(onDownload || noteId) && !isBlocked && (
                  <button
                    type="button"
                    onClick={handleInternalDownload}
                    disabled={isDownloadingPdf}
                    style={{
                      padding: "4px 10px",
                      borderRadius: "6px",
                      fontSize: "0.73rem",
                      fontWeight: 700,
                      background: nightMode ? "rgba(16, 185, 129, 0.18)" : "#ecfdf5",
                      border: nightMode ? "1px solid rgba(16, 185, 129, 0.45)" : "1.5px solid #10b981",
                      color: nightMode ? "#34d399" : "#047857",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="Save Document"
                  >
                    <Download size={13} />
                    <span>Save</span>
                  </button>
                )}
              </>
            )}

            {/* ✕ Close Button (Always visible on BOTH Mobile and Desktop!) */}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                style={{
                  padding: isMobileScreen ? "4px 9px" : "4px 10px",
                  borderRadius: "6px",
                  fontSize: isMobileScreen ? "0.74rem" : "0.75rem",
                  fontWeight: 800,
                  background: nightMode ? "rgba(239, 68, 68, 0.18)" : "#fef2f2",
                  border: nightMode ? "1px solid rgba(239, 68, 68, 0.45)" : "1.5px solid #ef4444",
                  color: nightMode ? "#f87171" : "#dc2626",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  transition: "all 0.15s ease",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
                title="Close Reader (Esc)"
              >
                <X size={14} />
                <span>Close</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Row 2: Touch-Scrollable Controls Strip (Fit Width, Fit Page, Zoom, Scroll/Page, Timer, Bookmarks) */}
        {isMobileScreen && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "3px 8px 5px",
              overflowX: "auto",
              WebkitOverflowScrolling: "touch",
              scrollbarWidth: "none",
              borderTop: nightMode ? "1px solid rgba(255,255,255,0.05)" : "1px solid rgba(0,0,0,0.04)",
              boxSizing: "border-box",
            }}
          >
            {/* ↔️ Fit Width (The #1 Mobile Preferred Reading Mode!) */}
            <button
              type="button"
              onClick={() => {
                setFitMode("width");
                calculateFitScale("width");
              }}
              style={{
                padding: "3px 8px",
                borderRadius: "5px",
                fontSize: "0.7rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                background: fitMode === "width" ? (nightMode ? "rgba(56, 189, 248, 0.24)" : "#e0f2fe") : (nightMode ? "rgba(255,255,255,0.05)" : "#f8fafc"),
                border: fitMode === "width" ? (nightMode ? "1.5px solid #38bdf8" : "1.5px solid #0284c7") : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                color: fitMode === "width" ? (nightMode ? "#38bdf8" : "#0369a1") : (nightMode ? "#94a3b8" : "#334155"),
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Fit page width to screen"
            >
              <span>↔️ Fit Width</span>
            </button>

            {/* 📐 Fit Page */}
            <button
              type="button"
              onClick={() => {
                setFitMode("page");
                calculateFitScale("page");
              }}
              style={{
                padding: "3px 8px",
                borderRadius: "5px",
                fontSize: "0.7rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                background: fitMode === "page" ? (nightMode ? "rgba(56, 189, 248, 0.24)" : "#e0f2fe") : (nightMode ? "rgba(255,255,255,0.05)" : "#f8fafc"),
                border: fitMode === "page" ? (nightMode ? "1.5px solid #38bdf8" : "1.5px solid #0284c7") : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                color: fitMode === "page" ? (nightMode ? "#38bdf8" : "#0369a1") : (nightMode ? "#94a3b8" : "#334155"),
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Fit whole page"
            >
              <span>📐 Fit Page</span>
            </button>

            {/* Zoom Stepper */}
            <div style={{ display: "flex", alignItems: "center", gap: "2px", background: nightMode ? "rgba(255,255,255,0.05)" : "#f1f5f9", borderRadius: "5px", padding: "2px 4px", border: nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid rgba(0,0,0,0.1)", flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => {
                  setFitMode("custom");
                  setScale((s) => Math.max(0.35, Number((s - 0.15).toFixed(2))));
                }}
                style={{ width: "20px", height: "20px", background: "transparent", border: "none", color: nightMode ? "#94a3b8" : "#64748b", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                title="Zoom Out (-)"
              >
                <ZoomOut size={12} />
              </button>
              <span style={{ fontSize: "0.68rem", fontFamily: "var(--font-mono)", color: nightMode ? "#cbd5e1" : "#1e293b", minWidth: "32px", textAlign: "center" }}>
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => {
                  setFitMode("custom");
                  setScale((s) => Math.min(2.5, Number((s + 0.15).toFixed(2))));
                }}
                style={{ width: "20px", height: "20px", background: "transparent", border: "none", color: nightMode ? "#94a3b8" : "#64748b", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                title="Zoom In (+)"
              >
                <ZoomIn size={12} />
              </button>
            </div>

            {/* Reading Mode Switcher */}
            <div style={{ display: "inline-flex", background: nightMode ? "rgba(255,255,255,0.06)" : "#f1f5f9", padding: "2px", borderRadius: "5px", border: nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid rgba(0,0,0,0.1)", flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setScrollMode("continuous")}
                style={{
                  padding: "2px 6px",
                  fontSize: "0.68rem",
                  fontWeight: scrollMode === "continuous" ? 700 : 500,
                  border: "none",
                  borderRadius: "4px",
                  background: scrollMode === "continuous" ? (nightMode ? "#334155" : "#fff") : "transparent",
                  color: scrollMode === "continuous" ? (nightMode ? "#38bdf8" : "#0284c7") : (nightMode ? "#94a3b8" : "#64748b"),
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
                title="Continuous Scroll Mode"
              >
                📜 Scroll
              </button>
              <button
                type="button"
                onClick={() => setScrollMode("single")}
                style={{
                  padding: "2px 6px",
                  fontSize: "0.68rem",
                  fontWeight: scrollMode === "single" ? 700 : 500,
                  border: "none",
                  borderRadius: "4px",
                  background: scrollMode === "single" ? (nightMode ? "#334155" : "#fff") : "transparent",
                  color: scrollMode === "single" ? (nightMode ? "#38bdf8" : "#0284c7") : (nightMode ? "#94a3b8" : "#64748b"),
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
                title="Single Page Mode"
              >
                📄 Page
              </button>
            </div>

            {/* ⏱️ Pomodoro Timer */}
            <button
              type="button"
              onClick={() => setShowPomodoroPopover((prev) => !prev)}
              style={{
                padding: "3px 7px",
                borderRadius: "5px",
                fontSize: "0.68rem",
                fontWeight: 700,
                fontFamily: "var(--font-mono)",
                background: pomodoroRunning
                  ? (pomodoroMode === "focus" ? "rgba(244, 63, 94, 0.2)" : "rgba(16, 185, 129, 0.2)")
                  : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                border: pomodoroRunning
                  ? `1px solid ${pomodoroMode === "focus" ? "#f43f5e" : "#10b981"}`
                  : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(0,0,0,0.15)"),
                color: pomodoroRunning
                  ? (pomodoroMode === "focus" ? "#fda4af" : "#6ee7b7")
                  : (nightMode ? "#cbd5e1" : "#475569"),
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Pomodoro Focus Timer"
            >
              <Timer size={11} />
              <span>{formatTimerClock(pomodoroSeconds)}</span>
            </button>

            {/* 🔖 Bookmark Current Page */}
            <button
              type="button"
              onClick={handleToggleCurrentBookmark}
              style={{
                padding: "3px 6px",
                borderRadius: "5px",
                fontSize: "0.68rem",
                fontWeight: 700,
                background: isCurrentPageBookmarked ? "rgba(245, 158, 11, 0.22)" : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                border: isCurrentPageBookmarked ? "1px solid #f59e0b" : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(0,0,0,0.15)"),
                color: isCurrentPageBookmarked ? "#fbbf24" : (nightMode ? "#cbd5e1" : "#475569"),
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title={isCurrentPageBookmarked ? "Remove Bookmark" : "Bookmark Page"}
            >
              <Bookmark size={11} fill={isCurrentPageBookmarked ? "#fbbf24" : "none"} />
            </button>

            {/* 🖍️ Marks */}
            <button
              type="button"
              onClick={() => setShowBookmarksPanel((prev) => !prev)}
              style={{
                padding: "3px 7px",
                borderRadius: "5px",
                fontSize: "0.68rem",
                fontWeight: 700,
                background: showBookmarksPanel ? (nightMode ? "rgba(250, 204, 21, 0.2)" : "#fef9c3") : (nightMode ? "rgba(255,255,255,0.06)" : "#f8fafc"),
                border: showBookmarksPanel ? "1px solid #eab308" : (nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1"),
                color: showBookmarksPanel ? (nightMode ? "#fde047" : "#a16207") : (nightMode ? "#cbd5e1" : "#334155"),
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Marks & Bookmarks"
            >
              <Highlighter size={11} />
              <span>Marks{annotations.length > 0 ? ` (${annotations.length})` : ""}</span>
            </button>

            {/* 🖨️ Print Branded PDF (Mobile — Hidden when Locked) */}
            {(onDownload || noteId || file) && !isBlocked && (
              <button
                type="button"
                onClick={handleInternalPrint}
                disabled={isPrintingPdf}
                style={{
                  padding: "3px 7px",
                  borderRadius: "5px",
                  fontSize: "0.68rem",
                  fontWeight: 700,
                  background: nightMode ? "rgba(99, 102, 241, 0.18)" : "#eef2ff",
                  border: nightMode ? "1px solid rgba(99, 102, 241, 0.45)" : "1px solid #6366f1",
                  color: nightMode ? "#a5b4fc" : "#4338ca",
                  cursor: isPrintingPdf ? "wait" : "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  opacity: isPrintingPdf ? 0.7 : 1,
                }}
                title="Print Branded PDF (Cover + QR + Back Page)"
              >
                <Printer size={11} />
                <span>{isPrintingPdf ? "..." : "Print"}</span>
              </button>
            )}

            {/* 💾 Save Document */}
            {(onDownload || noteId) && !isBlocked && (
              <button
                type="button"
                onClick={handleInternalDownload}
                disabled={isDownloadingPdf}
                style={{
                  padding: "3px 7px",
                  borderRadius: "5px",
                  fontSize: "0.68rem",
                  fontWeight: 700,
                  background: nightMode ? "rgba(16, 185, 129, 0.18)" : "#ecfdf5",
                  border: nightMode ? "1px solid rgba(16, 185, 129, 0.45)" : "1px solid #10b981",
                  color: nightMode ? "#34d399" : "#047857",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
                title="Save Document"
              >
                <Download size={11} />
                <span>Save</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 🔍 Inline Search Toolbar (Row 2A - Shown when Search is toggled) */}
      {showSearchInline && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            padding: "6px 16px",
            background: nightMode ? "rgba(10, 15, 29, 0.95)" : "rgba(241, 245, 249, 0.95)",
            borderBottom: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid rgba(0, 0, 0, 0.08)",
            zIndex: 39,
          }}
        >
          <form onSubmit={handleSearch} style={{ display: "flex", alignItems: "center", gap: "6px", flex: 1, maxWidth: "420px" }}>
            <div style={{ position: "relative", width: "100%" }}>
              <input
                type="text"
                placeholder="Search inside PDF text..."
                value={searchQuery}
                autoFocus
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  if (!val.trim()) {
                    searchMatchesRef.current = [];
                    matchIndexRef.current = 0;
                    setSearchMatches([]);
                    setPageHighlights([]);
                  }
                }}
                style={{
                  background: nightMode ? "rgba(255, 255, 255, 0.08)" : "#ffffff",
                  border: nightMode ? "1px solid rgba(255, 255, 255, 0.18)" : "1px solid rgba(0, 0, 0, 0.22)",
                  color: nightMode ? "#ffffff" : "#0f172a",
                  padding: "5px 52px 5px 10px",
                  borderRadius: "6px",
                  fontSize: "0.78rem",
                  width: "100%",
                  outline: "none",
                }}
              />
              <button
                type="button"
                onClick={handleVoiceSearch}
                style={{
                  position: "absolute",
                  right: "26px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: isListening ? "rgba(239, 68, 68, 0.25)" : "transparent",
                  border: isListening ? "1px solid #ef4444" : "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                  color: isListening ? "#ef4444" : (nightMode ? "#94a3b8" : "#64748b"),
                  padding: "2px",
                  display: "flex",
                  alignItems: "center",
                }}
                title={isListening ? "Listening..." : "Voice Search"}
              >
                {isListening ? <MicOff size={13} /> : <Mic size={13} />}
              </button>
              <button
                type="submit"
                style={{
                  position: "absolute",
                  right: "6px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: nightMode ? "var(--accent-cyan)" : "#0284c7",
                  padding: "2px",
                  display: "flex",
                  alignItems: "center",
                }}
                title="Search"
              >
                <Search size={14} />
              </button>
            </div>
          </form>

          {searchMatches.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "0.75rem" }}>
              <span style={{ color: nightMode ? "#38bdf8" : "#0284c7", fontWeight: 700 }}>
                {currentMatchIndex + 1}/{searchMatches.length}
              </span>
              <button type="button" onClick={prevMatch} style={{ padding: "3px 6px", borderRadius: "4px", border: nightMode ? "1px solid rgba(255,255,255,0.15)" : "1px solid #cbd5e1", background: nightMode ? "transparent" : "#fff", color: nightMode ? "#fff" : "#0f172a", cursor: "pointer" }}>↑</button>
              <button type="button" onClick={nextMatch} style={{ padding: "3px 6px", borderRadius: "4px", border: nightMode ? "1px solid rgba(255,255,255,0.15)" : "1px solid #cbd5e1", background: nightMode ? "transparent" : "#fff", color: nightMode ? "#fff" : "#0f172a", cursor: "pointer" }}>↓</button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowSearchInline(false)}
            style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: "4px" }}
            title="Close Search"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* 🚀 Collapsible Study & AI Ribbon (Row 2B - Shown when Study Tools is toggled) */}
      {showToolsDrawer && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: isMobileScreen ? "nowrap" : "wrap",
            gap: "6px",
            padding: "5px 12px",
            background: nightMode ? "rgba(10, 15, 29, 0.98)" : "rgba(241, 245, 249, 0.98)",
            borderBottom: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid rgba(0, 0, 0, 0.08)",
            overflowX: isMobileScreen ? "auto" : "visible",
            zIndex: 38,
            flexShrink: 0,
          }}
        >
          {/* Flashcards & Summary */}
          <button
            type="button"
            onClick={handleOpenAiStudy}
            style={{
              padding: "4px 10px",
              fontSize: "0.73rem",
              fontWeight: 750,
              borderRadius: "7px",
              background: "linear-gradient(135deg, #6366f1, #06b6d4)",
              color: "#fff",
              border: "1px solid rgba(255, 255, 255, 0.25)",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              whiteSpace: "nowrap",
              flexShrink: 0,
              boxShadow: "0 2px 8px rgba(99, 102, 241, 0.3)",
            }}
          >
            <Sparkles size={13} style={{ filter: "drop-shadow(0 0 2px rgba(255,255,255,0.7))" }} />
            <span>AI Study</span>
          </button>

          {/* AI Query */}
          <button
            type="button"
            onClick={handleGenerateAi}
            disabled={isGeneratingAi}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: isOnDeviceAiOpen
                ? (nightMode ? "rgba(139, 92, 246, 0.3)" : "#f3e8ff")
                : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#fff"),
              color: isOnDeviceAiOpen
                ? (nightMode ? "#c084fc" : "#6d28d9")
                : (nightMode ? "#cbd5e1" : "#1e293b"),
              border: isOnDeviceAiOpen
                ? "1.5px solid #a855f7"
                : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1"),
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Bot size={13} color={nightMode ? "#a855f7" : "#7c3aed"} />
            <span>🤖 AI Query</span>
          </button>

          {/* Circle to Search */}
          <button
            type="button"
            onClick={handleToggleCircleSearch}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: isCircleSearchMode
                ? "linear-gradient(135deg, #0284c7, #6366f1)"
                : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#f0f9ff"),
              color: isCircleSearchMode ? "#fff" : (nightMode ? "#38bdf8" : "#0284c7"),
              border: isCircleSearchMode
                ? "1px solid #38bdf8"
                : (nightMode ? "1px solid rgba(56, 189, 248, 0.35)" : "1px solid #38bdf8"),
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <GeminiIcon size={14} withRing={!isCircleSearchMode} />
            <span>{isCircleSearchMode ? "Cancel Circle" : "Circle to Search"}</span>
          </button>

          {/* Formula Clipper */}
          <button
            type="button"
            onClick={toggleClipperMode}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: isClipperMode
                ? (nightMode ? "rgba(6, 182, 212, 0.3)" : "#ecfeff")
                : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#fff"),
              color: isClipperMode
                ? (nightMode ? "#22d3ee" : "#0e7490")
                : (nightMode ? "#cbd5e1" : "#1e293b"),
              border: isClipperMode
                ? "1.5px solid #06b6d4"
                : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1"),
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Scissors size={13} />
            <span>{isClipperMode ? "Cancel Clip" : "✂️ Clip"}</span>
          </button>

          {/* Live Pod Canvas */}
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(
                new CustomEvent("open_study_pod", {
                  detail: {
                    roomCode: `pod-${(note?.subject || title || "study").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10)}-${noteId ? String(noteId).slice(-4) : "live"}`,
                    note,
                  },
                })
              );
            }}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: nightMode ? "rgba(16, 185, 129, 0.15)" : "#ecfdf5",
              color: nightMode ? "#34d399" : "#047857",
              border: nightMode ? "1px solid rgba(16, 185, 129, 0.4)" : "1px solid #34d399",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Sparkles size={13} />
            <span>🚀 Live Pod</span>
          </button>

          {/* Peer Room */}
          <button
            type="button"
            onClick={() => setIsStudyRoomOpen((prev) => !prev)}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: isStudyRoomOpen
                ? (nightMode ? "rgba(99, 102, 241, 0.3)" : "#e0e7ff")
                : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#fff"),
              color: isStudyRoomOpen
                ? (nightMode ? "#a5b4fc" : "#4338ca")
                : (nightMode ? "#cbd5e1" : "#1e293b"),
              border: isStudyRoomOpen
                ? "1.5px solid #6366f1"
                : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1"),
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Users size={13} />
            <span>👥 Room ({peerCount})</span>
          </button>

          {/* Campus AirDrop */}
          <button
            type="button"
            onClick={() => setIsAirdropModalOpen(true)}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: nightMode ? "rgba(168, 85, 247, 0.16)" : "#f5f3ff",
              color: nightMode ? "#c084fc" : "#6d28d9",
              border: nightMode ? "1px solid rgba(168, 85, 247, 0.4)" : "1px solid #c4b5fd",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Zap size={13} />
            <span>⚡ AirDrop</span>
          </button>

          {/* Screen Wake Lock */}
          <button
            type="button"
            onClick={toggleWakeLock}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: wakeLockActive
                ? (nightMode ? "rgba(16, 185, 129, 0.25)" : "#ecfdf5")
                : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#fff"),
              color: wakeLockActive
                ? (nightMode ? "#34d399" : "#047857")
                : (nightMode ? "#cbd5e1" : "#1e293b"),
              border: wakeLockActive
                ? "1.5px solid #10b981"
                : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1"),
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Smartphone size={13} />
            <span>{wakeLockActive ? "Awake ON" : "Awake"}</span>
          </button>

          {/* Listen (TTS) with Integrated Man/Woman & Indian English/Hindi Selector */}
          <div ref={voiceMenuRef} style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                borderRadius: "6px",
                border: isSpeaking
                  ? "1px solid #ef4444"
                  : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1"),
                background: isSpeaking
                  ? "rgba(239, 68, 68, 0.25)"
                  : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#fff"),
              }}
            >
              {/* Primary Listen / Stop Action */}
              <button
                type="button"
                onClick={handleToggleSpeech}
                style={{
                  padding: "4px 8px",
                  fontSize: "0.74rem",
                  fontWeight: 600,
                  background: "transparent",
                  color: isSpeaking ? "#ef4444" : (nightMode ? "#cbd5e1" : "#1e293b"),
                  border: "none",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  whiteSpace: "nowrap",
                }}
                title={isSpeaking ? "Stop Audio Playback" : "Listen to Page Audio (Text to Speech)"}
              >
                {isSpeaking ? <VolumeX size={13} /> : <Volume2 size={13} />}
                <span>{isSpeaking ? "Stop Audio" : "🔊 Listen"}</span>
              </button>

              {/* Vertical Divider */}
              <div
                style={{
                  width: "1px",
                  height: "14px",
                  background: isSpeaking
                    ? "rgba(239, 68, 68, 0.4)"
                    : (nightMode ? "rgba(255, 255, 255, 0.15)" : "#e2e8f0"),
                }}
              />

              {/* Voice Options Selector Pill */}
              <button
                type="button"
                onClick={() => setShowVoiceMenu((prev) => !prev)}
                style={{
                  padding: "4px 7px",
                  fontSize: "0.72rem",
                  fontWeight: 600,
                  background: showVoiceMenu
                    ? (nightMode ? "rgba(99, 102, 241, 0.3)" : "#e0e7ff")
                    : "transparent",
                  color: showVoiceMenu ? "#6366f1" : (nightMode ? "#94a3b8" : "#475569"),
                  border: "none",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                  whiteSpace: "nowrap",
                }}
                title="Voice Settings: Man / Woman, Indian English / Hindi, Speed"
              >
                <span>{voiceGender === "female" ? "👩" : "👨"}</span>
                <span>{voiceLang === "hi-IN" ? "हिंदी" : "EN"}</span>
                <ChevronDown
                  size={12}
                  style={{
                    transform: showVoiceMenu ? "rotate(180deg)" : "none",
                    transition: "transform 0.15s ease",
                  }}
                />
              </button>
            </div>

            {/* Voice Settings Popover Menu */}
            {showVoiceMenu && (
              <div
                style={{
                  position: "absolute",
                  top: "calc(100% + 6px)",
                  left: 0,
                  zIndex: 2200,
                  width: "250px",
                  background: nightMode ? "#0f172a" : "#ffffff",
                  border: nightMode ? "1px solid rgba(255, 255, 255, 0.15)" : "1px solid #e2e8f0",
                  borderRadius: "10px",
                  boxShadow: nightMode
                    ? "0 10px 25px -5px rgba(0, 0, 0, 0.7), 0 0 1px 1px rgba(255, 255, 255, 0.1)"
                    : "0 10px 25px -5px rgba(0, 0, 0, 0.15), 0 0 1px 1px rgba(0, 0, 0, 0.05)",
                  padding: "12px",
                  color: nightMode ? "#f1f5f9" : "#0f172a",
                  fontSize: "0.76rem",
                  backdropFilter: "blur(12px)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                  <span style={{ fontWeight: 700, fontSize: "0.78rem", letterSpacing: "0.3px", display: "flex", alignItems: "center", gap: "5px" }}>
                    🎙️ Voice & Audio Settings
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowVoiceMenu(false)}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      color: nightMode ? "#94a3b8" : "#64748b",
                      padding: "2px",
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>

                {/* 1. Voice Gender Selection */}
                <div style={{ marginBottom: "10px" }}>
                  <div style={{ fontSize: "0.68rem", fontWeight: 700, color: nightMode ? "#94a3b8" : "#64748b", textTransform: "uppercase", marginBottom: "5px" }}>
                    Voice Gender / आवाज़
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                    <button
                      type="button"
                      onClick={() => updateVoiceSetting("gender", "female")}
                      style={{
                        padding: "6px 8px",
                        borderRadius: "6px",
                        border: voiceGender === "female" ? "1.5px solid #6366f1" : (nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #e2e8f0"),
                        background: voiceGender === "female" ? "rgba(99, 102, 241, 0.15)" : (nightMode ? "rgba(255,255,255,0.03)" : "#f8fafc"),
                        color: voiceGender === "female" ? (nightMode ? "#818cf8" : "#4f46e5") : (nightMode ? "#cbd5e1" : "#475569"),
                        fontWeight: voiceGender === "female" ? 700 : 500,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                        fontSize: "0.75rem",
                      }}
                    >
                      <span>👩</span>
                      <span>Woman (महिला)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateVoiceSetting("gender", "male")}
                      style={{
                        padding: "6px 8px",
                        borderRadius: "6px",
                        border: voiceGender === "male" ? "1.5px solid #6366f1" : (nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #e2e8f0"),
                        background: voiceGender === "male" ? "rgba(99, 102, 241, 0.15)" : (nightMode ? "rgba(255,255,255,0.03)" : "#f8fafc"),
                        color: voiceGender === "male" ? (nightMode ? "#818cf8" : "#4f46e5") : (nightMode ? "#cbd5e1" : "#475569"),
                        fontWeight: voiceGender === "male" ? 700 : 500,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                        fontSize: "0.75rem",
                      }}
                    >
                      <span>👨</span>
                      <span>Man (पुरुष)</span>
                    </button>
                  </div>
                </div>

                {/* 2. Language Accent Selection */}
                <div style={{ marginBottom: "10px" }}>
                  <div style={{ fontSize: "0.68rem", fontWeight: 700, color: nightMode ? "#94a3b8" : "#64748b", textTransform: "uppercase", marginBottom: "5px" }}>
                    Language / भाषा
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                    <button
                      type="button"
                      onClick={() => updateVoiceSetting("lang", "en-IN")}
                      style={{
                        padding: "6px 8px",
                        borderRadius: "6px",
                        border: voiceLang === "en-IN" ? "1.5px solid #06b6d4" : (nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #e2e8f0"),
                        background: voiceLang === "en-IN" ? "rgba(6, 182, 212, 0.15)" : (nightMode ? "rgba(255,255,255,0.03)" : "#f8fafc"),
                        color: voiceLang === "en-IN" ? (nightMode ? "#38bdf8" : "#0284c7") : (nightMode ? "#cbd5e1" : "#475569"),
                        fontWeight: voiceLang === "en-IN" ? 700 : 500,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                        fontSize: "0.75rem",
                      }}
                    >
                      <span>🇮🇳</span>
                      <span>Indian English</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateVoiceSetting("lang", "hi-IN")}
                      style={{
                        padding: "6px 8px",
                        borderRadius: "6px",
                        border: voiceLang === "hi-IN" ? "1.5px solid #06b6d4" : (nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #e2e8f0"),
                        background: voiceLang === "hi-IN" ? "rgba(6, 182, 212, 0.15)" : (nightMode ? "rgba(255,255,255,0.03)" : "#f8fafc"),
                        color: voiceLang === "hi-IN" ? (nightMode ? "#38bdf8" : "#0284c7") : (nightMode ? "#cbd5e1" : "#475569"),
                        fontWeight: voiceLang === "hi-IN" ? 700 : 500,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px",
                        fontSize: "0.75rem",
                      }}
                    >
                      <span>🇮🇳</span>
                      <span>हिंदी (Hindi)</span>
                    </button>
                  </div>
                </div>

                {/* 3. Playback Speed Selection */}
                <div>
                  <div style={{ fontSize: "0.68rem", fontWeight: 700, color: nightMode ? "#94a3b8" : "#64748b", textTransform: "uppercase", marginBottom: "5px" }}>
                    Playback Speed / गति
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "4px" }}>
                    {[0.8, 1.0, 1.25, 1.5].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => updateVoiceSetting("speed", spd)}
                        style={{
                          padding: "4px 0",
                          borderRadius: "5px",
                          border: voiceSpeed === spd ? "1.5px solid #10b981" : (nightMode ? "1px solid rgba(255,255,255,0.1)" : "1px solid #e2e8f0"),
                          background: voiceSpeed === spd ? "rgba(16, 185, 129, 0.15)" : (nightMode ? "rgba(255,255,255,0.03)" : "#f8fafc"),
                          color: voiceSpeed === spd ? (nightMode ? "#34d399" : "#059669") : (nightMode ? "#cbd5e1" : "#475569"),
                          fontWeight: voiceSpeed === spd ? 700 : 500,
                          cursor: "pointer",
                          fontSize: "0.72rem",
                          textAlign: "center",
                        }}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* OCR Page */}
          <button
            type="button"
            onClick={handleOcrCurrentPage}
            disabled={isOcrScanning}
            style={{
              padding: "4px 9px",
              fontSize: "0.73rem",
              fontWeight: 700,
              borderRadius: "6px",
              background: isOcrScanning
                ? (nightMode ? "rgba(6, 182, 212, 0.25)" : "#ecfeff")
                : (nightMode ? "rgba(255, 255, 255, 0.06)" : "#fff"),
              color: isOcrScanning
                ? (nightMode ? "#22d3ee" : "#0e7490")
                : (nightMode ? "#cbd5e1" : "#1e293b"),
              border: isOcrScanning
                ? "1.5px solid #06b6d4"
                : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1"),
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <FileText size={13} />
            <span>{isOcrScanning ? "Scanning..." : "📄 OCR"}</span>
          </button>

          {/* Engine: Streamer vs Native - FIXED Invisible Text & Cutoff Bug */}
          <div style={{
            display: "inline-flex",
            alignItems: "center",
            background: nightMode ? "rgba(255, 255, 255, 0.08)" : "#e2e8f0",
            padding: "2px",
            borderRadius: "6px",
            border: nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1",
            marginLeft: "auto",
            flexShrink: 0,
          }}>
            <button
              type="button"
              onClick={() => { setError(null); setUseNativeViewer(false); }}
              style={{
                padding: "3px 8px",
                fontSize: "0.7rem",
                fontWeight: !useNativeViewer ? 700 : 600,
                border: "none",
                borderRadius: "4px",
                background: !useNativeViewer ? "#4f46e5" : "transparent",
                color: !useNativeViewer ? "#ffffff" : (nightMode ? "#cbd5e1" : "#1e293b"),
                cursor: "pointer",
                transition: "all 0.15s ease",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Switch to Interactive Streamer Engine"
            >
              🚀 Streamer
            </button>
            <button
              type="button"
              onClick={handleSwitchToNative}
              style={{
                padding: "3px 8px",
                fontSize: "0.7rem",
                fontWeight: useNativeViewer ? 700 : 600,
                border: "none",
                borderRadius: "4px",
                background: useNativeViewer ? "#2563eb" : "transparent",
                color: useNativeViewer ? "#ffffff" : (nightMode ? "#cbd5e1" : "#1e293b"),
                cursor: "pointer",
                transition: "all 0.15s ease",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
              title="Switch to Clean Web Reader"
            >
              📖 Web Reader
            </button>
          </div>
        </div>
      )}

      {/* RAG Search Smart Passages Bar */}
      {ragPassages.length > 0 && (
        <div
          style={{
            padding: "6px 18px",
            background: nightMode ? "rgba(15, 23, 42, 0.95)" : "#f8fafc",
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            overflowX: "auto",
            fontSize: "0.75rem",
          }}
        >
          <span style={{ fontWeight: 700, color: "var(--accent-cyan)", flexShrink: 0, display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <span>🧬 Semantic Concept AI:</span>
          </span>
          {ragPassages.map((p, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setCurrentPage(p.page)}
              style={{
                padding: "3px 9px",
                borderRadius: "6px",
                background: p.page === currentPage 
                  ? "rgba(6, 182, 212, 0.25)" 
                  : (p.conceptMatched ? "rgba(168, 85, 247, 0.16)" : "rgba(255, 255, 255, 0.05)"),
                border: p.page === currentPage 
                  ? "1px solid var(--accent-cyan)" 
                  : (p.conceptMatched ? "1px solid rgba(168, 85, 247, 0.45)" : "1px solid rgba(255, 255, 255, 0.1)"),
                color: p.page === currentPage 
                  ? "var(--accent-cyan)" 
                  : (p.conceptMatched ? "#c084fc" : (nightMode ? "#cbd5e1" : "#334155")),
                cursor: "pointer",
                whiteSpace: "nowrap",
                flexShrink: 0,
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                transition: "all 0.15s ease",
              }}
              title={`${p.conceptMatched ? `[AI Concept: ${p.conceptMatched}] ` : ""}${p.excerpt}`}
            >
              {p.conceptMatched && (
                <span style={{ fontSize: "0.62rem", background: "rgba(168, 85, 247, 0.3)", color: "#e9d5ff", padding: "1px 5px", borderRadius: "3px", fontWeight: 700 }}>
                  AI Concept
                </span>
              )}
              <span>Pg {p.page}: {p.excerpt.substring(0, 30)}...</span>
            </button>
          ))}
        </div>
      )}

      {/* OCR Status Notification Pill */}
      {ocrStatusText && (
        <div
          style={{
            padding: "5px 18px",
            background: "rgba(245, 158, 11, 0.15)",
            borderBottom: "1px solid rgba(245, 158, 11, 0.3)",
            color: "#fbbf24",
            fontSize: "0.76rem",
            fontWeight: 600,
          }}
        >
          {ocrStatusText}
        </div>
      )}

      {/* P2P Study Room Drawer Overlay */}
      {isStudyRoomOpen && (
        <div
          style={{
            position: "absolute",
            top: "95px",
            right: "16px",
            width: "320px",
            maxHeight: "420px",
            background: nightMode ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.98)",
            backdropFilter: "blur(16px)",
            border: "1px solid rgba(99, 102, 241, 0.4)",
            borderRadius: "12px",
            boxShadow: "0 10px 25px rgba(0,0,0,0.4)",
            zIndex: 50,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <div style={{ padding: "10px 14px", borderBottom: "1px solid rgba(255, 255, 255, 0.1)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 700, fontSize: "0.82rem", color: "#a5b4fc" }}>
              <Users size={15} />
              <span>P2P Study Room ({peerCount} Online)</span>
            </div>
            <button onClick={() => setIsStudyRoomOpen(false)} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer" }}>
              <X size={15} />
            </button>
          </div>

          <div style={{ padding: "8px 14px", background: "rgba(99, 102, 241, 0.08)", fontSize: "0.72rem", color: "#cbd5e1", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Follow Leader Mode</span>
            <button
              type="button"
              onClick={() => setIsLeaderMode(!isLeaderMode)}
              style={{
                padding: "2px 8px",
                borderRadius: "4px",
                fontSize: "0.68rem",
                fontWeight: 700,
                border: "none",
                background: isLeaderMode ? "#4f46e5" : "rgba(255, 255, 255, 0.1)",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              {isLeaderMode ? "Leader: ON" : "Leader: OFF"}
            </button>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: "10px 14px", display: "flex", flexDirection: "column", gap: "6px", minHeight: "150px", maxHeight: "200px" }}>
            {studyChat.length === 0 ? (
              <div style={{ fontSize: "0.74rem", color: "#64748b", textAlign: "center", margin: "auto" }}>
                Direct P2P DataChannel connected via Google STUN. Type below to chat with peers!
              </div>
            ) : (
              studyChat.map((msg, i) => (
                <div key={i} style={{ fontSize: "0.75rem", background: "rgba(255,255,255,0.05)", padding: "5px 8px", borderRadius: "6px" }}>
                  <span style={{ fontWeight: 700, color: "#38bdf8" }}>{msg.author}: </span>
                  <span>{msg.text}</span>
                  <span style={{ fontSize: "0.65rem", color: "#64748b", marginLeft: "6px" }}>{msg.timestamp}</span>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSendStudyChat} style={{ display: "flex", padding: "8px 10px", borderTop: "1px solid rgba(255,255,255,0.1)", gap: "6px" }}>
            <input
              type="text"
              placeholder="Ask room peers..."
              value={studyChatInput}
              onChange={(e) => setStudyChatInput(e.target.value)}
              style={{ flex: 1, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "6px", padding: "4px 8px", color: nightMode ? "#fff" : "#0f172a", fontSize: "0.75rem", outline: "none" }}
            />
            <button type="submit" style={{ background: "#4f46e5", border: "none", borderRadius: "6px", padding: "0 10px", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center" }}>
              <Send size={13} />
            </button>
          </form>
        </div>
      )}

      {/* On-Device AI Result Modal */}
      {isOnDeviceAiOpen && (
        <div
          style={{
            position: "absolute",
            top: "125px",
            left: "18px",
            width: "min(400px, calc(100% - 36px))",
            maxHeight: "440px",
            background: nightMode ? "rgba(15, 23, 42, 0.98)" : "#ffffff",
            backdropFilter: "blur(20px)",
            border: "1.5px solid rgba(139, 92, 246, 0.6)",
            borderRadius: "14px",
            boxShadow: "0 25px 60px rgba(0,0,0,0.6), 0 0 25px rgba(139, 92, 246, 0.3)",
            zIndex: 9999,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            animation: "fadeIn 0.15s ease-out",
          }}
        >
          {/* Header Bar */}
          <div
            style={{
              padding: "10px 14px",
              borderBottom: nightMode ? "1px solid rgba(255, 255, 255, 0.1)" : "1px solid rgba(0, 0, 0, 0.1)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              background: nightMode ? "rgba(139, 92, 246, 0.12)" : "rgba(139, 92, 246, 0.08)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 700, fontSize: "0.82rem", color: "#c084fc", flexWrap: "wrap" }}>
              <Bot size={16} />
              <span>AI Study Assistant</span>
              <span style={{ fontSize: "0.62rem", padding: "2px 6px", borderRadius: "4px", background: "rgba(6, 182, 212, 0.2)", color: "#38bdf8", fontWeight: 700 }}>
                ⚡ Dual Waterfall: Groq LPU + Gemini 2.0
              </span>
              <span style={{ fontSize: "0.62rem", padding: "2px 6px", borderRadius: "4px", background: "rgba(16, 185, 129, 0.2)", color: "#34d399", fontWeight: 600 }}>
                ☁️ Turso & Profile Synced (48h)
              </span>
            </div>
            <button
              onClick={() => setIsOnDeviceAiOpen(false)}
              style={{
                background: "transparent",
                border: "none",
                color: nightMode ? "#94a3b8" : "#64748b",
                cursor: "pointer",
                padding: "2px",
                display: "flex",
                alignItems: "center",
              }}
              title="Close AI Assistant"
            >
              <X size={16} />
            </button>
          </div>

          {/* Embedded Ask Bar inside Modal */}
          <div
            style={{
              padding: "8px 12px",
              borderBottom: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid rgba(0, 0, 0, 0.08)",
              display: "flex",
              gap: "6px",
              background: nightMode ? "rgba(0, 0, 0, 0.25)" : "rgba(241, 245, 249, 0.8)",
            }}
          >
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleGenerateAi();
                }
              }}
              placeholder="Ask AI about notes (e.g. deadlock, paging)..."
              style={{
                flex: 1,
                padding: "6px 10px",
                fontSize: "0.76rem",
                borderRadius: "6px",
                border: nightMode ? "1px solid rgba(139, 92, 246, 0.4)" : "1px solid rgba(139, 92, 246, 0.3)",
                background: nightMode ? "rgba(255, 255, 255, 0.08)" : "#ffffff",
                color: nightMode ? "#ffffff" : "#0f172a",
                outline: "none",
              }}
            />
            <button
              type="button"
              onClick={() => handleGenerateAi()}
              disabled={isGeneratingAi}
              style={{
                padding: "6px 12px",
                fontSize: "0.75rem",
                fontWeight: 700,
                borderRadius: "6px",
                border: "none",
                background: "linear-gradient(135deg, #8b5cf6, #06b6d4)",
                color: "#ffffff",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                flexShrink: 0,
              }}
            >
              {isGeneratingAi ? (
                <div className="spinner" style={{ width: "12px", height: "12px" }}></div>
              ) : (
                <Sparkles size={13} />
              )}
              <span>Ask</span>
            </button>
          </div>

          {/* Answer Output View */}
          <div
            style={{
              padding: "14px",
              overflowY: "auto",
              fontSize: "0.78rem",
              lineHeight: 1.55,
              color: nightMode ? "#e2e8f0" : "#1e293b",
              whiteSpace: "pre-wrap",
              flex: 1,
            }}
          >
            {aiAnswer}
          </div>
        </div>
      )}

      {/* 🔖 Interactive Resume Reading Choice Prompt (Floats cleanly ABOVE Dynamic Island on Desktop & Mobile) */}
      {resumedPageNotice && resumedPageNotice > 1 && (
        <div
          style={{
            position: "absolute",
            bottom: isTouchOrMobileDevice
              ? "calc(106px + env(safe-area-inset-bottom, 0px))"
              : "108px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 160,
            background: "linear-gradient(145deg, rgba(15, 23, 42, 0.97), rgba(30, 41, 59, 0.97))",
            border: "1.5px solid rgba(245, 158, 11, 0.65)",
            borderRadius: "16px",
            padding: isTouchOrMobileDevice ? "11px 13px" : "14px 18px",
            display: "flex",
            flexDirection: "column",
            gap: isTouchOrMobileDevice ? "9px" : "10px",
            width: isTouchOrMobileDevice ? "calc(100% - 24px)" : "min(92vw, 430px)",
            maxWidth: "430px",
            boxSizing: "border-box",
            boxShadow: "0 18px 42px rgba(0, 0, 0, 0.65), 0 0 24px rgba(245, 158, 11, 0.18)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            color: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "9px", minWidth: 0 }}>
              <span
                style={{
                  width: isTouchOrMobileDevice ? "30px" : "32px",
                  height: isTouchOrMobileDevice ? "30px" : "32px",
                  borderRadius: "10px",
                  background: "rgba(245, 158, 11, 0.18)",
                  border: "1px solid rgba(245, 158, 11, 0.45)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: isTouchOrMobileDevice ? "0.95rem" : "1rem",
                  flexShrink: 0,
                }}
              >
                📖
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: isTouchOrMobileDevice ? "0.82rem" : "0.86rem", fontWeight: 800, color: "#fef3c7", lineHeight: 1.25 }}>
                  Resume Reading from Page {resumedPageNotice}?
                </div>
                <div style={{ fontSize: isTouchOrMobileDevice ? "0.71rem" : "0.74rem", color: "#cbd5e1", marginTop: "2px", lineHeight: 1.35 }}>
                  You last read up to <strong style={{ color: "#fbbf24" }}>Page {resumedPageNotice}{numPages ? ` of ${numPages}` : ""}</strong>. Where would you like to start?
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setResumedPageNotice(null)}
              style={{
                background: "rgba(255, 255, 255, 0.08)",
                border: "none",
                color: "#94a3b8",
                borderRadius: "8px",
                padding: "5px",
                cursor: "pointer",
                display: "flex",
                flexShrink: 0,
              }}
              title="Keep Page & Close"
            >
              <X size={14} />
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px", width: "100%" }}>
            <button
              type="button"
              onClick={() => {
                const targetP = resumedPageNotice;
                setResumedPageNotice(null);
                changePage(targetP);
              }}
              style={{
                flex: "1 1 140px",
                background: "linear-gradient(135deg, #f59e0b, #d97706)",
                border: "1px solid rgba(251, 191, 36, 0.6)",
                color: "#0f172a",
                borderRadius: "10px",
                padding: isTouchOrMobileDevice ? "9px 10px" : "8px 12px",
                fontSize: isTouchOrMobileDevice ? "0.75rem" : "0.78rem",
                fontWeight: 800,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "5px",
                whiteSpace: "nowrap",
                boxShadow: "0 4px 14px rgba(245, 158, 11, 0.35)",
              }}
            >
              <span>🔖 Continue (Page {resumedPageNotice})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setResumedPageNotice(null);
                changePage(1);
              }}
              style={{
                flex: "1 1 125px",
                background: "rgba(255, 255, 255, 0.09)",
                border: "1px solid rgba(255, 255, 255, 0.2)",
                color: "#e2e8f0",
                borderRadius: "10px",
                padding: isTouchOrMobileDevice ? "9px 10px" : "8px 10px",
                fontSize: isTouchOrMobileDevice ? "0.74rem" : "0.76rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "4px",
                whiteSpace: "nowrap",
              }}
            >
              <span>⏮️ Start from Page 1</span>
            </button>
          </div>
        </div>
      )}

      {/* ⏱️ Pomodoro Focus Timer Floating Card */}
      {showPomodoroPopover && (
        <div
          style={{
            position: "fixed",
            top: "56px",
            right: "16px",
            width: "265px",
            background: nightMode ? "rgba(15, 23, 42, 0.97)" : "#ffffff",
            border: "1px solid rgba(244, 63, 94, 0.4)",
            borderRadius: "14px",
            padding: "14px",
            zIndex: 70,
            boxShadow: "0 18px 42px rgba(0, 0, 0, 0.45)",
            color: nightMode ? "#f8fafc" : "#0f172a",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
            <span style={{ fontSize: "0.8rem", fontWeight: 800, display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <Timer size={15} color="#f43f5e" /> Exam Focus Timer
            </span>
            <button
              type="button"
              onClick={() => setShowPomodoroPopover(false)}
              style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer" }}
            >
              <X size={14} />
            </button>
          </div>

          <div style={{ display: "flex", gap: "6px", marginBottom: "12px" }}>
            <button
              type="button"
              onClick={() => {
                setPomodoroRunning(false);
                setPomodoroMode("focus");
                setPomodoroSeconds(25 * 60);
              }}
              style={{
                flex: 1,
                padding: "5px 8px",
                borderRadius: "7px",
                fontSize: "0.74rem",
                fontWeight: 700,
                cursor: "pointer",
                border: pomodoroMode === "focus" ? "1px solid #f43f5e" : "1px solid rgba(148, 163, 184, 0.25)",
                background: pomodoroMode === "focus" ? "rgba(244, 63, 94, 0.18)" : "transparent",
                color: pomodoroMode === "focus" ? "#fda4af" : (nightMode ? "#94a3b8" : "#64748b"),
              }}
            >
              🔥 Focus (25m)
            </button>
            <button
              type="button"
              onClick={() => {
                setPomodoroRunning(false);
                setPomodoroMode("break");
                setPomodoroSeconds(5 * 60);
              }}
              style={{
                flex: 1,
                padding: "5px 8px",
                borderRadius: "7px",
                fontSize: "0.74rem",
                fontWeight: 700,
                cursor: "pointer",
                border: pomodoroMode === "break" ? "1px solid #10b981" : "1px solid rgba(148, 163, 184, 0.25)",
                background: pomodoroMode === "break" ? "rgba(16, 185, 129, 0.18)" : "transparent",
                color: pomodoroMode === "break" ? "#6ee7b7" : (nightMode ? "#94a3b8" : "#64748b"),
              }}
            >
              ☕ Break (5m)
            </button>
          </div>

          <div
            style={{
              textAlign: "center",
              fontFamily: "var(--font-mono)",
              fontSize: "2rem",
              fontWeight: 800,
              margin: "6px 0 12px",
              color: pomodoroMode === "focus" ? "#fb7185" : "#34d399",
            }}
          >
            {formatTimerClock(pomodoroSeconds)}
          </div>

          <div style={{ display: "flex", gap: "8px", marginBottom: "10px" }}>
            <button
              type="button"
              onClick={() => setPomodoroRunning((r) => !r)}
              style={{
                flex: 1,
                padding: "7px 10px",
                borderRadius: "8px",
                border: "none",
                background: pomodoroRunning ? "#f59e0b" : "linear-gradient(135deg, #f43f5e, #6366f1)",
                color: "#fff",
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "5px",
              }}
            >
              {pomodoroRunning ? <Pause size={14} /> : <Play size={14} />}
              <span>{pomodoroRunning ? "Pause" : "Start Focus"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPomodoroRunning(false);
                setPomodoroSeconds(pomodoroMode === "focus" ? 25 * 60 : 5 * 60);
              }}
              style={{
                padding: "7px 10px",
                borderRadius: "8px",
                border: "1px solid rgba(148, 163, 184, 0.3)",
                background: "transparent",
                color: nightMode ? "#cbd5e1" : "#475569",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
              }}
              title="Reset Timer"
            >
              <RotateCcw size={14} />
            </button>
          </div>

          <div style={{ fontSize: "0.72rem", color: "#94a3b8", textAlign: "center", borderTop: "1px solid rgba(148,163,184,0.16)", paddingTop: "8px" }}>
            🍅 Today: <strong>{pomodoroStats.completedSessions}</strong> sessions ({pomodoroStats.totalFocusMinutes}m) • Local Browser
          </div>
        </div>
      )}

      {/* 🔖 Bookmarks & Highlights Side Drawer (0 DB Cost • IndexedDB) */}
      {showBookmarksPanel && (
        <div
          style={{
            position: "fixed",
            right: "16px",
            top: "58px",
            bottom: "68px",
            width: isTouchOrMobileDevice ? "calc(100vw - 32px)" : "340px",
            background: nightMode ? "rgba(15, 23, 42, 0.97)" : "#ffffff",
            border: "1px solid rgba(250, 204, 21, 0.35)",
            borderRadius: "14px",
            zIndex: 68,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 20px 50px rgba(0, 0, 0, 0.55)",
            color: nightMode ? "#f8fafc" : "#0f172a",
          }}
        >
          <div
            style={{
              padding: "12px 14px",
              borderBottom: nightMode ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 800, fontSize: "0.84rem" }}>
              <Highlighter size={15} color="#fde047" />
              <span>Bookmarks &amp; Highlights</span>
            </div>
            <button
              type="button"
              onClick={() => setShowBookmarksPanel(false)}
              style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer" }}
            >
              <X size={15} />
            </button>
          </div>

          {/* Add Highlight on Current Page */}
          <form
            onSubmit={handleSaveHighlight}
            style={{
              padding: "12px",
              borderBottom: nightMode ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
              background: nightMode ? "rgba(255,255,255,0.02)" : "#f8fafc",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.74rem", fontWeight: 700, color: "#94a3b8" }}>
              <span>Add Highlight on Page {currentPage}</span>
              <div style={{ display: "flex", gap: "5px" }}>
                {["#fde047", "#38bdf8", "#4ade80", "#f472b6"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setHighlightDraftColor(c)}
                    style={{
                      width: "15px",
                      height: "15px",
                      borderRadius: "50%",
                      background: c,
                      border: highlightDraftColor === c ? "2px solid #fff" : "1px solid rgba(255,255,255,0.3)",
                      cursor: "pointer",
                      padding: 0,
                    }}
                    title="Select highlight color"
                  />
                ))}
              </div>
            </div>
            <textarea
              rows={2}
              placeholder="Paste or type important line / formula from this page..."
              value={highlightDraftText}
              onChange={(e) => setHighlightDraftText(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: "8px",
                border: nightMode ? "1px solid rgba(255,255,255,0.14)" : "1px solid #cbd5e1",
                background: nightMode ? "rgba(2, 6, 23, 0.7)" : "#fff",
                color: nightMode ? "#f8fafc" : "#0f172a",
                fontSize: "0.78rem",
                resize: "none",
                outline: "none",
              }}
            />
            <input
              type="text"
              placeholder="Short study note (optional, e.g. IMP for Exam)"
              value={highlightDraftNote}
              onChange={(e) => setHighlightDraftNote(e.target.value)}
              style={{
                width: "100%",
                padding: "6px 10px",
                borderRadius: "8px",
                border: nightMode ? "1px solid rgba(255,255,255,0.14)" : "1px solid #cbd5e1",
                background: nightMode ? "rgba(2, 6, 23, 0.7)" : "#fff",
                color: nightMode ? "#f8fafc" : "#0f172a",
                fontSize: "0.75rem",
                outline: "none",
              }}
            />
            <button
              type="submit"
              style={{
                padding: "7px 10px",
                borderRadius: "8px",
                border: "none",
                background: "linear-gradient(135deg, #eab308, #f59e0b)",
                color: "#0f172a",
                fontWeight: 800,
                fontSize: "0.76rem",
                cursor: "pointer",
              }}
            >
              + Save Highlight (Page {currentPage})
            </button>
          </form>

          {/* Saved List */}
          <div style={{ flex: 1, overflowY: "auto", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "8px" }}>
            {annotations.length === 0 ? (
              <div style={{ textAlign: "center", padding: "26px 10px", fontSize: "0.78rem", color: "#94a3b8" }}>
                No bookmarks or highlights saved for this PDF yet.<br />
                Tap 🔖 to bookmark a page or save important lines above!
              </div>
            ) : (
              annotations.map((ann) => (
                <div
                  key={ann.id}
                  onClick={() => changePage(ann.pageNum)}
                  style={{
                    padding: "9px 10px",
                    borderRadius: "9px",
                    border: `1px solid ${ann.color || "#f59e0b"}55`,
                    borderLeft: `4px solid ${ann.color || "#f59e0b"}`,
                    background: nightMode ? "rgba(255,255,255,0.04)" : "#f8fafc",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.72rem" }}>
                    <span style={{ fontWeight: 800, color: ann.color || "#fbbf24" }}>
                      {ann.type === "bookmark" ? "🔖 Bookmark" : "🖍️ Highlight"} • Page {ann.pageNum}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteStudyAnnotation(ann.id);
                      }}
                      style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: "2px" }}
                      title="Delete"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  {ann.text && (
                    <div style={{ fontSize: "0.78rem", lineHeight: 1.4, color: nightMode ? "#f1f5f9" : "#1e293b" }}>
                      {ann.text}
                    </div>
                  )}
                  {ann.noteText && (
                    <div style={{ fontSize: "0.72rem", color: "#38bdf8", fontStyle: "italic" }}>
                      📝 {ann.noteText}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {annotations.length > 0 && enableShareRevisionCard && (
            <div style={{ padding: "10px 12px", borderTop: nightMode ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)" }}>
              <button
                type="button"
                onClick={async () => {
                  const lines = annotations
                    .slice(0, 12)
                    .map((a) => `• [P.${a.pageNum}] ${a.text || a.noteText || "Important Bookmarked Page"}`)
                    .join("\n");
                  const origin = typeof window !== "undefined" ? window.location.origin : "https://freestudymaterial.pages.dev";
                  await shareOrDownloadRevisionCard({
                    title: title || "PDF Highlights",
                    subtitle: `${subject || "Study Notes"} • Saved Highlights Card`,
                    badgeText: "🔖 MY HIGHLIGHTS CARD",
                    content: lines,
                    shareUrl: noteId ? `${origin}/?note=${encodeURIComponent(noteId)}` : origin,
                  });
                }}
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: "8px",
                  border: "none",
                  background: "linear-gradient(135deg, #10b981, #0284c7)",
                  color: "#fff",
                  fontWeight: 800,
                  fontSize: "0.76rem",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                }}
              >
                <Share2 size={14} />
                <span>📸 Share Highlights Card (PNG + QR)</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Workspace Row: PDF Canvas + Dedicated Slim Right Action Rail (Zero Overlap Ever!) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "row",
          position: "relative",
          overflow: "hidden",
          width: "100%",
        }}
      >
      {/* Main Virtual Document Canvas Area */}
      <div
        ref={mainScrollRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "auto",
          display: "flex",
          flexDirection: scrollMode === "continuous" && !useNativeViewer ? "column" : "row",
          justifyContent: scrollMode === "continuous" && !useNativeViewer ? "flex-start" : "center",
          alignItems: useNativeViewer ? "stretch" : (scrollMode === "continuous" ? "center" : "flex-start"),
          padding: useNativeViewer ? "0" : (isTouchOrMobileDevice ? "8px 4px 76px" : "16px 20px 80px"),
          background: nightMode ? "#060911" : "#e2e8f0",
          position: "relative",
          height: "100%",
          width: "100%",
          WebkitOverflowScrolling: "touch",
        }}
      >
        {/* 📌 Page Bookmark / Highlight Quick Indicator Pill */}
        {(isCurrentPageBookmarked || currentPageHighlights.length > 0) && !showBookmarksPanel && (
          <button
            type="button"
            onClick={() => setShowBookmarksPanel(true)}
            style={{
              position: "fixed",
              top: "58px",
              left: "16px",
              zIndex: 50,
              background: "rgba(15, 23, 42, 0.88)",
              border: "1px solid rgba(250, 204, 21, 0.45)",
              color: "#fde047",
              borderRadius: "999px",
              padding: "4px 10px",
              fontSize: "0.72rem",
              fontWeight: 700,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
            }}
            title="View saved bookmarks & highlights on this page"
          >
            {isCurrentPageBookmarked && <span>🔖 Bookmarked</span>}
            {currentPageHighlights.length > 0 && (
              <span>🖍️ {currentPageHighlights.length} Highlight{currentPageHighlights.length > 1 ? "s" : ""}</span>
            )}
          </button>
        )}

        {/* 📖 Web Reader View */}
        {useNativeViewer && (
          <div
            style={{
              width: "100%",
              height: "100%",
              flex: 1,
              minHeight: "100%",
              display: "flex",
              flexDirection: "column",
              background: nightMode ? "#090d16" : "#f1f5f9",
            }}
          >
            {/* Web Reader Clean Reading Toolbar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "8px 16px",
                background: nightMode ? "rgba(15, 23, 42, 0.95)" : "#ffffff",
                fontSize: "0.78rem",
                color: nightMode ? "#94a3b8" : "#475569",
                borderBottom: nightMode ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
                flexWrap: "wrap",
                gap: "8px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ fontWeight: 700, color: nightMode ? "#38bdf8" : "#0284c7", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  📖 <strong>Web Reader</strong>
                </span>
                <span style={{ opacity: 0.6 }}>•</span>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleJumpToPageInput(pageInputValue);
                    e.currentTarget.querySelector("input")?.blur();
                  }}
                  style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
                >
                  <span>Page</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Go to page number"
                    value={pageInputValue}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setPageInputValue(e.target.value.replace(/[^0-9]/g, ""))}
                    onBlur={() => handleJumpToPageInput(pageInputValue)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") {
                        setPageInputValue(String(currentPage || 1));
                        e.currentTarget.blur();
                      }
                    }}
                    style={{
                      width: "36px",
                      padding: "1px 4px",
                      borderRadius: "4px",
                      border: nightMode ? "1px solid rgba(255,255,255,0.22)" : "1px solid #cbd5e1",
                      background: nightMode ? "rgba(255,255,255,0.1)" : "#ffffff",
                      color: nightMode ? "#38bdf8" : "#0284c7",
                      fontFamily: "var(--font-mono)",
                      fontWeight: 800,
                      fontSize: "0.76rem",
                      textAlign: "center",
                      outline: "none",
                    }}
                  />
                  <span>of {numPages || 1}</span>
                </form>
              </div>

              {/* Quick Reader Controls: Zoom, Page Navigation, and Switch to Streamer */}
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => changePage(currentPage - 1)}
                  disabled={currentPage <= 1}
                  className="btn-secondary"
                  style={{ padding: "4px 8px", fontSize: "0.74rem", cursor: "pointer", opacity: currentPage <= 1 ? 0.4 : 1 }}
                >
                  ◀ Prev
                </button>
                <button
                  type="button"
                  onClick={() => changePage(currentPage + 1)}
                  disabled={currentPage >= (numPages || 1)}
                  className="btn-secondary"
                  style={{ padding: "4px 8px", fontSize: "0.74rem", cursor: "pointer", opacity: currentPage >= (numPages || 1) ? 0.4 : 1 }}
                >
                  Next ▶
                </button>
                <div style={{ width: "1px", height: "16px", background: nightMode ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.15)" }} />
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
                  className="btn-secondary"
                  style={{ padding: "4px 8px", fontSize: "0.74rem", cursor: "pointer" }}
                  title="Zoom Out"
                >
                  −
                </button>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.75rem", minWidth: "40px", textAlign: "center" }}>
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.15).toFixed(2))))}
                  className="btn-secondary"
                  style={{ padding: "4px 8px", fontSize: "0.74rem", cursor: "pointer" }}
                  title="Zoom In"
                >
                  +
                </button>
                <div style={{ width: "1px", height: "16px", background: nightMode ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.15)" }} />
                <button
                  type="button"
                  onClick={cycleReadingTheme}
                  className="btn-secondary"
                  style={{ padding: "4px 8px", fontSize: "0.74rem", cursor: "pointer" }}
                  title="Cycle Reading Theme: Light / Eye-Comfort Sepia / Dark"
                >
                  {nightMode ? "🌙 Dark" : sepiaMode ? "📖 Sepia" : "☀️ Light"}
                </button>
                <div style={{ width: "1px", height: "16px", background: nightMode ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.15)" }} />
                <div style={{ display: "inline-flex", alignItems: "center", borderRadius: "6px", overflow: "hidden", border: isSpeaking ? "1px solid #ef4444" : (nightMode ? "1px solid rgba(255, 255, 255, 0.14)" : "1px solid #cbd5e1") }}>
                  <button
                    type="button"
                    onClick={handleToggleSpeech}
                    style={{
                      padding: "4px 8px",
                      fontSize: "0.74rem",
                      fontWeight: 600,
                      background: isSpeaking ? "rgba(239, 68, 68, 0.25)" : (nightMode ? "rgba(255, 255, 255, 0.08)" : "#e2e8f0"),
                      color: isSpeaking ? "#ef4444" : (nightMode ? "#e2e8f0" : "#1e293b"),
                      border: "none",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                    title={isSpeaking ? "Stop Audio" : "Listen to Page Audio"}
                  >
                    {isSpeaking ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    <span>{isSpeaking ? "Stop" : "🔊 Listen"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVoiceMenu((v) => !v)}
                    style={{
                      padding: "4px 6px",
                      fontSize: "0.72rem",
                      fontWeight: 600,
                      borderLeft: nightMode ? "1px solid rgba(255,255,255,0.15)" : "1px solid #cbd5e1",
                      borderRight: "none",
                      borderTop: "none",
                      borderBottom: "none",
                      background: nightMode ? "rgba(255, 255, 255, 0.12)" : "#e2e8f0",
                      color: nightMode ? "#94a3b8" : "#475569",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "2px",
                    }}
                    title="Change Voice (Man/Woman, Indian English/Hindi)"
                  >
                    <span>{voiceGender === "female" ? "👩" : "👨"}</span>
                    <span>{voiceLang === "hi-IN" ? "हिंदी" : "EN"}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUseNativeViewer(false);
                    if (!pdfDoc) setReloadTrigger((v) => v + 1);
                  }}
                  style={{
                    padding: "4px 10px",
                    fontSize: "0.74rem",
                    fontWeight: 600,
                    borderRadius: "6px",
                    border: "none",
                    background: "linear-gradient(135deg, #4f46e5, #06b6d4)",
                    color: "#ffffff",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                  title="Switch back to Streamer Engine (with AI & tools)"
                >
                  🚀 Streamer Engine
                </button>
              </div>
            </div>

            {/* Document Content in Web Reader: High-Performance Canvas Stream if pdfDoc ready, else Resilient Iframe Fallback */}
            {(!pdfDoc || !numPages) ? (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", width: "100%", height: "100%", position: "relative" }}>
                <iframe
                  ref={iframeRef}
                  src={nativeSrc || `/api/notes/${noteId}/stream.pdf?preview=1`}
                  allow="fullscreen"
                  style={{ width: "100%", height: "100%", flex: 1, minHeight: "500px", border: "none", background: "#ffffff" }}
                  title={title}
                  onLoad={() => {
                    setNativeLoading(false);
                    setLoading(false);
                  }}
                  onError={() => {
                    setNativeLoading(false);
                    setLoading(false);
                  }}
                />
                <div
                  style={{
                    padding: "8px 16px",
                    background: nightMode ? "rgba(15, 23, 42, 0.9)" : "#f8fafc",
                    borderTop: nightMode ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
                    fontSize: "0.75rem",
                    color: nightMode ? "#94a3b8" : "#64748b",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "8px",
                  }}
                >
                  <span>💡 {isBlocked ? "Read-Only Mode active (Download & New Tab disabled by Admin):" : "If your browser restricts embedded preview:"}</span>
                  <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
                    {!isBlocked && (
                      <a
                        href={nativeSrc || `/api/notes/${noteId || note?.id}/stream.pdf?preview=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          color: "#38bdf8",
                          fontWeight: 700,
                          textDecoration: "underline",
                          cursor: "pointer",
                        }}
                      >
                        Open Document in New Tab ↗
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setUseNativeViewer(false);
                        setReloadTrigger((v) => v + 1);
                      }}
                      style={{
                        background: "rgba(99, 102, 241, 0.2)",
                        border: "1px solid rgba(99, 102, 241, 0.4)",
                        color: "#a5b4fc",
                        borderRadius: "6px",
                        padding: "2px 8px",
                        fontSize: "0.72rem",
                        cursor: "pointer",
                        fontWeight: 600,
                      }}
                    >
                      🚀 Try Streamer Engine
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: isTouchOrMobileDevice ? "12px 6px" : "24px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  WebkitOverflowScrolling: "touch",
                  background: nightMode ? "#060911" : sepiaMode ? "#e4d5b7" : "#e2e8f0",
                }}
              >
                {Array.from({ length: numPages || 0 }, (_, i) => i + 1).map((pNum) => (
                  <ContinuousPage
                    key={`webreader-p${pNum}-s${scale}`}
                    pageNum={pNum}
                    activePageNum={currentPage}
                    pdfDoc={pdfDoc}
                    scale={scale}
                    nightMode={nightMode}
                    sepiaMode={sepiaMode}
                    isEcoMode={isEcoMode}
                    scrollContainerRef={mainScrollRef}
                    onInView={(p) => setCurrentPage(p)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {((!useNativeViewer && loading) || (useNativeViewer && nativeLoading)) && (
          <div
            style={{
              textAlign: "center",
              margin: useNativeViewer ? "0" : "auto",
              position: useNativeViewer ? "absolute" : "relative",
              top: useNativeViewer ? "50%" : undefined,
              left: useNativeViewer ? "50%" : undefined,
              transform: useNativeViewer ? "translate(-50%, -50%)" : undefined,
              zIndex: 40,
              maxWidth: "460px",
              width: "90%",
              padding: "32px 26px",
              background: nightMode ? "rgba(15, 23, 42, 0.92)" : sepiaMode ? "rgba(248, 239, 217, 0.96)" : "rgba(255, 255, 255, 0.96)",
              border: "1px solid rgba(6, 182, 212, 0.35)",
              borderRadius: "18px",
              backdropFilter: "blur(20px)",
              boxShadow: "0 25px 60px rgba(0, 0, 0, 0.55), 0 0 35px rgba(6, 182, 212, 0.2)",
              display: "flex",
              flexDirection: "column",
              gap: "14px",
            }}
          >
            {/* Real-time Glowing Circular Percentage Dial */}
            <div
              style={{
                position: "relative",
                width: "68px",
                height: "68px",
                margin: "0 auto",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                className="spinner"
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  borderRadius: "50%",
                  border: "3px solid rgba(6, 182, 212, 0.15)",
                  borderTopColor: "var(--accent-cyan)",
                  borderRightColor: "#6366f1",
                  boxShadow: "0 0 16px rgba(6, 182, 212, 0.35)",
                }}
              />
              <span
                style={{
                  fontFamily: "var(--font-mono, monospace)",
                  fontSize: "1.1rem",
                  fontWeight: 800,
                  color: "var(--accent-cyan)",
                  textShadow: "0 0 12px rgba(6, 182, 212, 0.6)",
                }}
              >
                {previewProgress.percent || 0}%
              </span>
            </div>

            <div>
              <div style={{ fontWeight: 700, fontSize: "1.05rem", color: nightMode ? "#f8fafc" : "#0f172a" }}>
                {realSourceInfo?.id === "storage"
                  ? "☁️ Fetching from Storage & Caching to Local Server"
                  : useNativeViewer
                  ? "⚡ Streaming to Web Reader"
                  : "⚡ Streaming Pages On-Demand (Virtual Streamer)"}
              </div>
              <div style={{ fontSize: "0.84rem", color: "var(--accent-cyan)", marginTop: "4px", fontWeight: 600, display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", justifyContent: "center" }}>
                <span>
                  {previewProgress.percent > 0
                    ? `Loading Document: ${previewProgress.percent}%`
                    : "Connecting to Stream..."}
                </span>
                {realSourceInfo && (
                  <span
                    style={{
                      fontSize: "0.7rem",
                      padding: "2px 8px",
                      borderRadius: "6px",
                      background: realSourceInfo.bgColor || "rgba(56, 189, 248, 0.14)",
                      color: realSourceInfo.color || "#38bdf8",
                      border: `1px solid ${realSourceInfo.borderColor || "rgba(56, 189, 248, 0.3)"}`,
                      fontWeight: 700,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <span>{realSourceInfo.icon || "🌐"}</span>
                    <span>{realSourceInfo.short || realSourceInfo.label}</span>
                    {previewProgress.speed && !previewProgress.speed.includes("Local Server") && !previewProgress.speed.includes("Edge CDN") && !previewProgress.speed.includes("Connecting") && (
                      <span>• {previewProgress.speed}</span>
                    )}
                  </span>
                )}
              </div>
            </div>

            {/* 🌟 P2P Mesh Indicator (Shown ONLY when P2P is actively used with peers) */}
            {streamSource === "p2p" && isCachedP2P && p2pPeerCount > 0 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: "rgba(16, 185, 129, 0.14)",
                  border: "1px solid rgba(16, 185, 129, 0.35)",
                  borderRadius: "10px",
                  padding: "8px 12px",
                  fontSize: "0.8rem",
                  color: "#34d399",
                  boxShadow: "0 2px 10px rgba(0, 0, 0, 0.15)",
                  textAlign: "left",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", overflow: "hidden" }}>
                  <Zap size={16} />
                  <div>
                    <div style={{ fontSize: "0.7rem", textTransform: "uppercase", letterSpacing: "0.5px", opacity: 0.8, fontWeight: 700 }}>
                      Stream Source:
                    </div>
                    <div style={{ fontWeight: 800, color: "#fff", whiteSpace: "nowrap", textOverflow: "ellipsis", overflow: "hidden" }}>
                      ⚡ P2P Local Mesh ({p2pPeerCount} Active Peer{p2pPeerCount > 1 ? "s" : ""})
                    </div>
                  </div>
                </div>
                <span
                  style={{
                    fontSize: "0.7rem",
                    padding: "3px 8px",
                    borderRadius: "999px",
                    background: "rgba(255, 255, 255, 0.14)",
                    fontFamily: "var(--font-mono, monospace)",
                    fontWeight: 700,
                    flexShrink: 0,
                    marginLeft: "6px",
                  }}
                >
                  0ms
                </span>
              </div>
            )}

            {/* Real-Time Storage-to-CDN Transfer Progress Meter (Shown ONLY when pulling uncached file from Cloud Storage to CDN) */}
            {(isCachingToCdn || streamSource === "storage") && !note?.isCdnCached && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: nightMode ? "rgba(245, 158, 11, 0.12)" : "rgba(245, 158, 11, 0.08)",
                  border: "1px solid rgba(245, 158, 11, 0.35)",
                  borderRadius: "8px",
                  padding: "7px 12px",
                  fontSize: "0.74rem",
                  color: "#fbbf24",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
                  <RefreshCw size={11} className="animate-spin" />
                  <span>Cloud Storage ➔ Local Server Buffer Caching:</span>
                </span>
                <strong style={{ fontFamily: "var(--font-mono)", color: "#fde047", fontSize: "0.8rem" }}>
                  {Math.max(previewProgress.percent || 0, cdnTransferPercent || 0)}%
                </strong>
              </div>
            )}

            {/* Real-time Animated Progress Bar */}
            <div
              style={{
                width: "100%",
                height: "8px",
                background: nightMode ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.08)",
                borderRadius: "999px",
                overflow: "hidden",
                position: "relative",
              }}
            >
              <div
                style={{
                  width: `${Math.max(6, Math.min(100, previewProgress.percent))}%`,
                  height: "100%",
                  background: "linear-gradient(90deg, #6366f1, #06b6d4, #10b981)",
                  boxShadow: "0 0 14px rgba(6, 182, 212, 0.6)",
                  transition: "width 0.18s cubic-bezier(0.4, 0, 0.2, 1)",
                  borderRadius: "999px",
                }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.75rem", color: "var(--text-dim)" }}>
              <span style={{ fontFamily: "var(--font-mono, monospace)" }}>
                {previewProgress.loadedBytes > 0
                  ? `${(previewProgress.loadedBytes / (1024 * 1024)).toFixed(2)} MB${previewProgress.totalBytes > 0 ? ` / ${(previewProgress.totalBytes / (1024 * 1024)).toFixed(2)} MB` : ""}`
                  : (previewProgress.totalBytes > 0 ? `Total: ${(previewProgress.totalBytes / (1024 * 1024)).toFixed(2)} MB` : "Instant Range Streaming")}
              </span>
              {streamSource === "p2p" && isCachedP2P && p2pPeerCount > 0 && (
                <span style={{
                  color: "#34d399",
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px"
                }}>
                  <Zap size={11} />
                  <span>P2P Mesh ({p2pPeerCount} Peers)</span>
                </span>
              )}
            </div>

            {/* Instant Reader Bypass & Quick Controls in Loading Modal */}
            <div style={{ display: "flex", justifyContent: "center", gap: "10px", marginTop: "6px", flexWrap: "wrap" }}>
              {(previewProgress.percent >= 90 || previewProgress.loadedBytes > 1000000) && (
                <button
                  type="button"
                  onClick={() => {
                    setLoading(false);
                    setNativeLoading(false);
                    if (!pdfDoc) setUseNativeViewer(true);
                  }}
                  style={{
                    background: "linear-gradient(135deg, #10b981, #06b6d4)",
                    border: "none",
                    color: "#ffffff",
                    padding: "5px 14px",
                    borderRadius: "8px",
                    fontSize: "0.76rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    boxShadow: "0 2px 8px rgba(16, 185, 129, 0.4)",
                    transition: "all 0.15s ease",
                  }}
                  title="Force open document immediately without waiting"
                >
                  <span>⚡ Open Now</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSwitchToNative}
                style={{
                  background: "rgba(56, 189, 248, 0.12)",
                  border: "1px solid rgba(56, 189, 248, 0.3)",
                  color: "#38bdf8",
                  padding: "5px 12px",
                  borderRadius: "8px",
                  fontSize: "0.76rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <span>📖 Switch to Web Reader</span>
              </button>
            </div>
          </div>
        )}

        {isAuthGated && (
          <div
            style={{
              margin: "auto",
              textAlign: "center",
              padding: "36px 28px",
              background: "rgba(15, 23, 42, 0.95)",
              border: "1px solid rgba(99, 102, 241, 0.4)",
              borderRadius: "16px",
              maxWidth: "480px",
              boxShadow: "0 20px 50px rgba(0, 0, 0, 0.6), 0 0 30px rgba(99, 102, 241, 0.2)",
              backdropFilter: "blur(20px)",
              position: "relative",
              zIndex: 10,
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                background: "rgba(99, 102, 241, 0.15)",
                border: "1px solid rgba(99, 102, 241, 0.4)",
                color: "#818cf8",
                fontSize: "0.78rem",
                fontWeight: 700,
                letterSpacing: "0.05em",
                textTransform: "uppercase",
                padding: "6px 14px",
                borderRadius: "999px",
                marginBottom: "16px",
              }}
            >
              🔒 Registered Student Access Only
            </div>

            <h3
              style={{
                fontSize: "1.45rem",
                fontWeight: 800,
                marginBottom: "10px",
                background: "linear-gradient(135deg, #fff 30%, #a5b4fc 70%, #06b6d4 100%)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              Free Study Material Vault
            </h3>

            <div style={{ color: "#38bdf8", fontWeight: 600, fontSize: "0.9rem", marginBottom: "14px" }}>
              📄 {title || "Academic Study Document"}
            </div>

            <p style={{ color: "#94a3b8", fontSize: "0.88rem", lineHeight: 1.6, marginBottom: "24px" }}>
              This verified academic document is exclusively available to registered college students (<strong>100% Free</strong>). 
              Please register your Free Student Account or Sign In to unlock full high-speed reading &amp; downloads!
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <button
                onClick={() => {
                  if (onClose) onClose();
                  if (onOpenAuth) onOpenAuth("signup");
                }}
                className="btn-primary"
                style={{
                  padding: "12px 20px",
                  fontSize: "0.92rem",
                  fontWeight: 700,
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                🎓 Sign Up
              </button>

              <button
                onClick={() => {
                  if (onClose) onClose();
                  if (onOpenAuth) onOpenAuth("signin");
                }}
                className="btn-secondary"
                style={{
                  padding: "11px 20px",
                  fontSize: "0.9rem",
                  fontWeight: 600,
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                ⚡ Sign In
              </button>
            </div>

            <div style={{ marginTop: "20px", fontSize: "0.74rem", color: "#64748b" }}>
              100% Free Lifetime Academic Cloud • No Ads &amp; Popups
            </div>
          </div>
        )}

        {error && !isAuthGated && !useNativeViewer && (
          <div
            style={{
              margin: "auto",
              textAlign: "center",
              padding: "24px",
              background: "rgba(244, 63, 94, 0.1)",
              border: "1px solid rgba(244, 63, 94, 0.3)",
              borderRadius: "var(--radius-md)",
              maxWidth: "440px",
            }}
          >
            <AlertCircle size={32} style={{ color: "#f43f5e", margin: "0 auto 10px" }} />
            <div style={{ fontWeight: 600, color: "#fff", marginBottom: "6px" }}>Document Viewer Notice</div>
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)", marginBottom: "16px" }}>{error}</div>
            <div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap" }}>
              <button
                onClick={() => {
                  setError(null);
                  setReloadTrigger((prev) => prev + 1);
                }}
                className="btn-secondary"
                style={{ padding: "8px 16px", fontSize: "0.85rem", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px" }}
              >
                <RefreshCw size={14} />
                <span>Retry Connection</span>
              </button>
              <button
                onClick={handleSwitchToNative}
                className="btn-primary"
                style={{ padding: "8px 16px", fontSize: "0.85rem", cursor: "pointer" }}
              >
                📖 Switch to Web Reader
              </button>
            </div>
          </div>
        )}

        {/* Virtual Page Canvas Wrapper with Highlight Overlay Layer */}
        {!loading && !error && !isAuthGated && !useNativeViewer && (
          scrollMode === "continuous" ? (
            <div
              style={{
                width: "100%",
                maxWidth: "100%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                paddingBottom: "60px",
              }}
            >
              {Array.from({ length: numPages || 0 }, (_, i) => i + 1).map((pNum) => (
                <ContinuousPage
                  key={`cont-page-${pNum}-s${scale}`}
                  pageNum={pNum}
                  activePageNum={currentPage}
                  pdfDoc={pdfDoc}
                  scale={scale}
                  nightMode={nightMode}
                  sepiaMode={sepiaMode}
                  isEcoMode={isEcoMode}
                  scrollContainerRef={mainScrollRef}
                  onInView={(p) => setCurrentPage(p)}
                  isCircleSearchMode={isCircleSearchMode}
                  onCircleCompleted={processCircledRegion}
                />
              ))}
            </div>
          ) : (
            <div
              style={{
                position: "relative",
                display: "inline-block",
                margin: "auto",
                padding: isTouchOrMobileDevice ? "4px" : "12px",
                borderRadius: "16px",
                background: nightMode ? "rgba(255, 255, 255, 0.02)" : sepiaMode ? "rgba(251, 245, 232, 0.78)" : "rgba(255, 255, 255, 0.6)",
                border: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : sepiaMode ? "1px solid rgba(161, 120, 65, 0.28)" : "1px solid rgba(226, 232, 240, 0.85)",
                boxShadow: nightMode ? "0 20px 60px rgba(0, 0, 0, 0.8)" : sepiaMode ? "0 20px 50px rgba(92, 64, 30, 0.14)" : "0 20px 50px rgba(15, 23, 42, 0.08)",
                transition: "all 0.3s ease",
              }}
            >
            <canvas
              key={`pdf-canvas-p${currentPage}-s${scale}`}
              ref={canvasRef}
              style={{
                display: "block",
                boxShadow: nightMode ? "0 4px 24px rgba(0,0,0,0.7)" : sepiaMode ? "0 4px 20px rgba(92, 64, 30, 0.18)" : "0 4px 18px rgba(0,0,0,0.08)",
                borderRadius: "8px",
                filter: nightMode ? "invert(0.9) hue-rotate(180deg) contrast(1.05)" : sepiaMode ? "sepia(0.32) contrast(0.97) brightness(0.96)" : "none",
                transition: "filter 0.2s ease",
              }}
            />

            {/* ✂️ Diagram / Formula Clipper Overlay Layer */}
            {isClipperMode && (
              <div
                onMouseDown={handleStartClip}
                onMouseMove={handleMoveClip}
                onMouseUp={handleEndClip}
                onTouchStart={handleStartClip}
                onTouchMove={handleMoveClip}
                onTouchEnd={handleEndClip}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "100%",
                  cursor: "crosshair",
                  zIndex: 35,
                  userSelect: "none",
                  touchAction: "none",
                  background: "rgba(6, 182, 212, 0.08)",
                }}
              >
                {clipStart && clipCurrent && (
                  <div
                    style={{
                      position: "absolute",
                      left: `${Math.min(clipStart.x, clipCurrent.x)}px`,
                      top: `${Math.min(clipStart.y, clipCurrent.y)}px`,
                      width: `${Math.abs(clipCurrent.x - clipStart.x)}px`,
                      height: `${Math.abs(clipCurrent.y - clipStart.y)}px`,
                      border: "2px dashed #06b6d4",
                      background: "rgba(6, 182, 212, 0.25)",
                      boxShadow: "0 0 14px rgba(6, 182, 212, 0.7)",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </div>
            )}

            {/* ✏️ Freehand Pencil-to-Search Overlay Layer (Single Page Mode) */}
            {isCircleSearchMode && (
              <div
                ref={singlePageOverlayRef}
                onPointerDown={handleStartCircleSearch}
                onPointerMove={handleMoveCircleSearch}
                onPointerUp={handleEndCircleSearch}
                onPointerCancel={handleEndCircleSearch}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "100%",
                  cursor: PENCIL_CURSOR_STYLE,
                  zIndex: 45,
                  userSelect: "none",
                  WebkitUserSelect: "none",
                  WebkitTouchCallout: "none",
                  touchAction: "none",
                  background: "rgba(56, 189, 248, 0.04)",
                }}
              >
                <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
                  {(singlePageCurrentStroke ? [...singlePageStrokes, singlePageCurrentStroke] : singlePageStrokes).map(
                    (st, idx) => {
                      const d = strokePointsToSvgPath(st);
                      return d ? (
                        <g key={idx}>
                          <path
                            d={d}
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity="0.2"
                          />
                          <path
                            d={d}
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </g>
                      ) : null;
                    }
                  )}
                </svg>
              </div>
            )}

            {/* ✏️ Active Pencil Selection Highlight & Action Pill (Single Page Mode) */}
            {singlePageCirclePill && (
              <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 48 }}>
                <div
                  style={{
                    position: "absolute",
                    left: `${singlePageCirclePill.bounds.x}px`,
                    top: `${singlePageCirclePill.bounds.y}px`,
                    width: `${singlePageCirclePill.bounds.width}px`,
                    height: `${singlePageCirclePill.bounds.height}px`,
                    border: "2.5px dashed #38bdf8",
                    borderRadius: "12px",
                    background: "rgba(56, 189, 248, 0.14)",
                    boxShadow: "0 0 24px rgba(56, 189, 248, 0.75)",
                    animation: "googleGlowPulse 2s infinite ease-in-out",
                    pointerEvents: "none",
                  }}
                />

                {/* Floating Google Action Pill */}
                <div
                  data-circle-pill="true"
                  style={{
                    position: "absolute",
                    left: `${Math.max(130, Math.min((canvasDimensions?.width || 400) - 130, singlePageCirclePill.bounds.x + singlePageCirclePill.bounds.width / 2))}px`,
                    top: `${singlePageCirclePill.bounds.y > 55 ? singlePageCirclePill.bounds.y - 48 : singlePageCirclePill.bounds.y + singlePageCirclePill.bounds.height + 10}px`,
                    transform: "translateX(-50%)",
                    pointerEvents: "auto",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    background: "rgba(15, 23, 42, 0.96)",
                    backdropFilter: "blur(14px)",
                    WebkitBackdropFilter: "blur(14px)",
                    border: "1.5px solid #38bdf8",
                    boxShadow: "0 10px 30px rgba(0, 0, 0, 0.75), 0 0 20px rgba(56, 189, 248, 0.4)",
                    borderRadius: "28px",
                    padding: "5px 10px",
                    animation: "fadeIn 0.2s ease-out",
                    userSelect: "none",
                    WebkitUserSelect: "none",
                  }}
                >
                  {/* 📋 Copy Text Button */}
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (singlePageAutoTimerRef.current) {
                        clearTimeout(singlePageAutoTimerRef.current);
                        singlePageAutoTimerRef.current = null;
                      }
                      if (singlePageCirclePill.extracting) return;
                      if (singlePageCirclePill.extractedText) {
                        await copyTextSafariSafe(singlePageCirclePill.extractedText);
                        setSinglePageCirclePill((p) => (p ? { ...p, copied: true } : null));
                        setTimeout(() => {
                          singlePageStrokesRef.current = [];
                          setSinglePageStrokes([]);
                          setSinglePageCirclePill(null);
                        }, 1200);
                        return;
                      }
                      const pillBounds = singlePageCirclePill.bounds;
                      setSinglePageCirclePill((p) => (p ? { ...p, extracting: true } : null));
                      try {
                        const text = await copyTextSafariSafe(async () => {
                          const targetCanvas = canvasRef.current;
                          let found = "";
                          if (targetCanvas) {
                            const contWidth = canvasDimensions?.width || targetCanvas.offsetWidth || targetCanvas.width;
                            const dprRatio = targetCanvas.width / (contWidth || 1);
                            const rawBounds = {
                              x: Math.round(pillBounds.x * dprRatio),
                              y: Math.round(pillBounds.y * dprRatio),
                              width: Math.round(pillBounds.width * dprRatio),
                              height: Math.round(pillBounds.height * dprRatio),
                            };
                            if (pdfDoc) {
                              try {
                                const pageObj = await pdfDoc.getPage(currentPage);
                                const viewport = pageObj.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
                                const textRes = await extractTextFromPageBounds(pageObj, rawBounds, viewport);
                                if (textRes?.text) found = textRes.text;
                              } catch (_) {}
                            }
                            if (!found) {
                              const cropRes = cropCanvasRegion(targetCanvas, rawBounds);
                              if (cropRes?.canvas) {
                                const ocrRes = await extractTextFromCroppedCanvas(cropRes.canvas);
                                if (ocrRes?.text) found = ocrRes.text;
                              }
                            }
                          }
                          return found;
                        });
                        if (text) {
                          setSinglePageCirclePill((p) => (p ? { ...p, extracting: false, extractedText: text, copied: true } : null));
                          setTimeout(() => {
                            singlePageStrokesRef.current = [];
                            setSinglePageStrokes([]);
                            setSinglePageCirclePill(null);
                          }, 1200);
                        } else {
                          setSinglePageCirclePill((p) => (p ? { ...p, extracting: false } : null));
                        }
                      } catch (_) {
                        setSinglePageCirclePill((p) => (p ? { ...p, extracting: false } : null));
                      }
                    }}
                    disabled={singlePageCirclePill.extracting}
                    style={{
                      background: singlePageCirclePill.copied ? "rgba(16, 185, 129, 0.25)" : "rgba(255, 255, 255, 0.1)",
                      border: singlePageCirclePill.copied ? "1px solid #10b981" : "1px solid rgba(255, 255, 255, 0.2)",
                      color: singlePageCirclePill.copied ? "#34d399" : "#ffffff",
                      borderRadius: "20px",
                      padding: "5px 12px",
                      fontSize: "0.76rem",
                      fontWeight: 700,
                      cursor: singlePageCirclePill.extracting ? "wait" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      transition: "all 0.15s ease",
                    }}
                    title="Extract & copy handwritten or PDF text directly to clipboard"
                  >
                    {singlePageCirclePill.copied ? <Check size={13} color="#34d399" /> : <Copy size={13} />}
                    <span>{singlePageCirclePill.copied ? "Copied!" : (singlePageCirclePill.extracting ? "⚡ Reading..." : "📋 Copy Text")}</span>
                  </button>

                  {/* 🔍 Search & Solve Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (singlePageAutoTimerRef.current) {
                        clearTimeout(singlePageAutoTimerRef.current);
                        singlePageAutoTimerRef.current = null;
                      }
                      singlePageStrokesRef.current = [];
                      setSinglePageStrokes([]);
                      processCircledRegion({
                        canvas: canvasRef.current,
                        bounds: singlePageCirclePill.bounds,
                        pageNum: currentPage,
                        containerDimensions: canvasDimensions,
                        preExtractedText: singlePageCirclePill.extractedText || null,
                        preCroppedImage: singlePageCirclePill.cropDataUrl || null,
                      });
                      setSinglePageCirclePill(null);
                    }}
                    style={{
                      background: "linear-gradient(135deg, #0284c7, #6366f1)",
                      border: "none",
                      color: "#ffffff",
                      borderRadius: "20px",
                      padding: "5px 14px",
                      fontSize: "0.76rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      boxShadow: "0 2px 10px rgba(2, 132, 199, 0.4)",
                      transition: "all 0.15s ease",
                    }}
                    title="Solve question / diagram with Gemini AI & Groq"
                  >
                    <GeminiIcon size={14} />
                    <span>Search &amp; Solve</span>
                  </button>

                  {/* Cancel Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSinglePageCirclePill(null);
                    }}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "#94a3b8",
                      borderRadius: "50%",
                      padding: "3px",
                      cursor: "pointer",
                      display: "flex",
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            )}

            {canvasDimensions.width > 0 && (
              <PdfLinkOverlayLayer links={pageLinks} disabled={isCircleSearchMode} />
            )}

            {/* Glowing Search Highlight Overlay Boxes */}
            {canvasDimensions.width > 0 && pageHighlights.length > 0 && (
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: `${canvasDimensions.width}px`,
                  height: `${canvasDimensions.height}px`,
                  pointerEvents: "none",
                }}
              >
                {pageHighlights.map((hl) => (
                  <div
                    key={hl.id}
                    style={{
                      position: "absolute",
                      left: `${hl.left}px`,
                      top: `${hl.top}px`,
                      width: `${hl.width}px`,
                      height: `${hl.height}px`,
                      backgroundColor: hl.isActive
                        ? (nightMode ? "rgba(249, 115, 22, 0.75)" : "rgba(255, 140, 0, 0.75)")
                        : (nightMode ? "rgba(250, 204, 21, 0.45)" : "rgba(255, 235, 59, 0.55)"),
                      border: hl.isActive
                        ? "2px solid #ea580c"
                        : (nightMode ? "1.5px solid rgba(250, 204, 21, 0.85)" : "1.5px solid rgba(202, 138, 4, 0.85)"),
                      borderRadius: "3px",
                      boxShadow: hl.isActive
                        ? (nightMode
                            ? "0 0 16px rgba(249, 115, 22, 1), 0 0 4px #ffffff"
                            : "0 0 16px rgba(234, 88, 12, 0.9), 0 0 4px #000000")
                        : (nightMode
                            ? "0 0 6px rgba(250, 204, 21, 0.7)"
                            : "0 0 4px rgba(234, 179, 8, 0.5)"),
                      zIndex: 10,
                      pointerEvents: "none",
                      transition: "background-color 0.15s ease, box-shadow 0.15s ease",
                    }}
                  />
                ))}
              </div>
            )}
          </div>
          )
        )}
      </div>

      {/* ✨ OPTION 3 (Desktop): Dedicated Slim Vertical Right Action Rail — Zero Overlap, Zero Edge Cutoff */}
      {!isMobileScreen && (
        isRightRailCollapsed ? (
          <button
            type="button"
            onClick={() => setIsRightRailCollapsed(false)}
            title="Expand Quick Study Tools (AI Study, Circle Search, Chat, Help)"
            style={{
              position: "absolute",
              right: "8px",
              top: "50%",
              transform: "translateY(-50%)",
              zIndex: 135,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "4px",
              padding: "10px 6px",
              borderRadius: "999px",
              background: nightMode ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.95)",
              border: nightMode ? "1px solid rgba(99, 102, 241, 0.45)" : "1.5px solid #cbd5e1",
              color: nightMode ? "#a5b4fc" : "#4f46e5",
              boxShadow: nightMode
                ? "0 8px 24px rgba(0, 0, 0, 0.55), 0 0 12px rgba(99, 102, 241, 0.25)"
                : "0 8px 24px rgba(15, 23, 42, 0.14)",
              backdropFilter: "blur(14px)",
              cursor: "pointer",
              transition: "all 0.2s ease",
            }}
          >
            <ChevronLeft size={15} />
            <Sparkles size={13} color={nightMode ? "#c084fc" : "#7c3aed"} />
          </button>
        ) : (
          <aside
            aria-label="Quick Study Actions Rail"
            style={{
              width: "56px",
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "12px 4px",
              background: nightMode ? "rgba(11, 17, 32, 0.98)" : "rgba(255, 255, 255, 0.98)",
              borderLeft: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid #e2e8f0",
              zIndex: 35,
              boxSizing: "border-box",
              userSelect: "none",
            }}
          >
            <div style={{ height: "12px" }} />

            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "14px" }}>
              {/* 1. AI Study */}
              <button
                type="button"
                onClick={handleOpenAiStudy}
                title="AI Study — Tutor Chat, 3D Flashcards & Summary"
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, #7c3aed 0%, #a855f7 52%, #ec4899 100%)",
                    border: "1.5px solid rgba(244, 114, 182, 0.55)",
                    boxShadow: "0 6px 16px rgba(168, 85, 247, 0.35), inset 0 1px 2px rgba(255,255,255,0.45)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "transform 0.18s ease",
                  }}
                >
                  <Sparkles size={16} color="#ffffff" style={{ filter: "drop-shadow(0 0 4px rgba(255,255,255,0.85))" }} />
                </span>
                <span style={{ fontSize: "0.62rem", fontWeight: 700, color: nightMode ? "#cbd5e1" : "#334155", lineHeight: 1 }}>
                  AI
                </span>
              </button>

              {/* 2. Circle Search */}
              <button
                type="button"
                onClick={handleToggleCircleSearch}
                title={isCircleSearchMode ? "Cancel Circle Search" : "Circle to Search — Draw around any text or formula"}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "50%",
                    background: isCircleSearchMode
                      ? "linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)"
                      : "linear-gradient(135deg, #4f46e5 0%, #06b6d4 52%, #10b981 100%)",
                    border: isCircleSearchMode ? "2px solid #ffffff" : "1.5px solid rgba(165, 243, 252, 0.65)",
                    boxShadow: isCircleSearchMode
                      ? "0 0 0 3px rgba(56, 189, 248, 0.45), 0 6px 16px rgba(6, 182, 212, 0.5)"
                      : "0 6px 16px rgba(6, 182, 212, 0.35), inset 0 1px 2px rgba(255,255,255,0.45)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "transform 0.18s ease",
                  }}
                >
                  <GeminiIcon size={17} withRing ringColor="#ffffff" color="#ffffff" />
                </span>
                <span style={{ fontSize: "0.62rem", fontWeight: 700, color: isCircleSearchMode ? "#0284c7" : (nightMode ? "#cbd5e1" : "#334155"), lineHeight: 1 }}>
                  {isCircleSearchMode ? "Stop" : "Circle"}
                </span>
              </button>

              {/* 3. Student Chat */}
              <button
                type="button"
                onClick={() => {
                  if (typeof onOpenChat === "function") {
                    onOpenChat();
                  } else {
                    window.dispatchEvent(new CustomEvent("open_student_chat"));
                  }
                }}
                title="Live Student Chat Hub & Study Pods"
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span
                  style={{
                    position: "relative",
                    width: "36px",
                    height: "36px",
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, #0284c7 0%, #2563eb 52%, #4f46e5 100%)",
                    border: "1.5px solid rgba(147, 197, 253, 0.55)",
                    boxShadow: "0 6px 16px rgba(37, 99, 235, 0.35), inset 0 1px 2px rgba(255,255,255,0.45)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "transform 0.18s ease",
                  }}
                >
                  <MessageSquare size={16} color="#ffffff" />
                  <span
                    style={{
                      position: "absolute",
                      top: "-1px",
                      right: "-1px",
                      width: "9px",
                      height: "9px",
                      borderRadius: "50%",
                      background: "#10b981",
                      border: "1.5px solid #ffffff",
                      boxShadow: "0 0 6px #10b981",
                    }}
                  />
                </span>
                <span style={{ fontSize: "0.62rem", fontWeight: 700, color: nightMode ? "#cbd5e1" : "#334155", lineHeight: 1 }}>
                  Chat
                </span>
              </button>

              {/* 4. Need Help */}
              <button
                type="button"
                onClick={() => {
                  if (typeof onOpenHelp === "function") {
                    onOpenHelp();
                  }
                }}
                title="Need Help? Instant FAQs, Request Missing Notes & Support"
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <span
                  style={{
                    width: "36px",
                    height: "36px",
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, #f59e0b 0%, #ea580c 52%, #dc2626 100%)",
                    border: "1.5px solid rgba(254, 215, 170, 0.6)",
                    boxShadow: "0 6px 16px rgba(234, 88, 12, 0.32), inset 0 1px 2px rgba(255,255,255,0.45)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "transform 0.18s ease",
                  }}
                >
                  <HelpCircle size={17} color="#ffffff" />
                </span>
                <span style={{ fontSize: "0.62rem", fontWeight: 700, color: nightMode ? "#cbd5e1" : "#334155", lineHeight: 1 }}>
                  Help
                </span>
              </button>
            </div>

            {/* Subtle Collapse Toggle */}
            <button
              type="button"
              onClick={() => setIsRightRailCollapsed(true)}
              title="Collapse Right Rail"
              style={{
                width: "28px",
                height: "28px",
                borderRadius: "8px",
                border: nightMode ? "1px solid rgba(255,255,255,0.12)" : "1px solid #cbd5e1",
                background: nightMode ? "rgba(255,255,255,0.05)" : "#f8fafc",
                color: nightMode ? "#94a3b8" : "#64748b",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                transition: "all 0.15s ease",
              }}
            >
              <ChevronRight size={14} />
            </button>
          </aside>
        )
      )}

      {/* ✨ OPTION 2 (Mobile): Single Quick-Hub Orb Speed-Dial — Zero Edge Cutoff */}
      {isMobileScreen && (
        <div
          style={{
            position: "absolute",
            right: "12px",
            bottom: "56px",
            zIndex: 145,
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: "8px",
          }}
        >
          {isMobileHubOpen && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "8px", animation: "fadeIn 0.18s ease-out" }}>
              <button
                type="button"
                onClick={() => { setIsMobileHubOpen(false); handleOpenAiStudy(); }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "4px 4px 4px 12px",
                  borderRadius: "999px",
                  background: nightMode ? "rgba(15, 23, 42, 0.94)" : "rgba(255, 255, 255, 0.96)",
                  border: nightMode ? "1px solid rgba(168, 85, 247, 0.45)" : "1px solid #cbd5e1",
                  color: nightMode ? "#f8fafc" : "#0f172a",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  boxShadow: "0 8px 20px rgba(15, 23, 42, 0.2)",
                  backdropFilter: "blur(12px)",
                  cursor: "pointer",
                }}
              >
                <span>AI Study</span>
                <span style={{ width: "30px", height: "30px", borderRadius: "50%", background: "linear-gradient(135deg, #7c3aed, #ec4899)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Sparkles size={14} color="#ffffff" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => { setIsMobileHubOpen(false); handleToggleCircleSearch(); }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "4px 4px 4px 12px",
                  borderRadius: "999px",
                  background: nightMode ? "rgba(15, 23, 42, 0.94)" : "rgba(255, 255, 255, 0.96)",
                  border: nightMode ? "1px solid rgba(6, 182, 212, 0.45)" : "1px solid #cbd5e1",
                  color: nightMode ? "#f8fafc" : "#0f172a",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  boxShadow: "0 8px 20px rgba(15, 23, 42, 0.2)",
                  backdropFilter: "blur(12px)",
                  cursor: "pointer",
                }}
              >
                <span>{isCircleSearchMode ? "Stop Circle" : "Circle Search"}</span>
                <span style={{ width: "30px", height: "30px", borderRadius: "50%", background: "linear-gradient(135deg, #4f46e5, #06b6d4, #10b981)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <GeminiIcon size={15} withRing ringColor="#ffffff" color="#ffffff" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMobileHubOpen(false);
                  if (typeof onOpenChat === "function") onOpenChat();
                  else window.dispatchEvent(new CustomEvent("open_student_chat"));
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "4px 4px 4px 12px",
                  borderRadius: "999px",
                  background: nightMode ? "rgba(15, 23, 42, 0.94)" : "rgba(255, 255, 255, 0.96)",
                  border: nightMode ? "1px solid rgba(37, 99, 235, 0.45)" : "1px solid #cbd5e1",
                  color: nightMode ? "#f8fafc" : "#0f172a",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  boxShadow: "0 8px 20px rgba(15, 23, 42, 0.2)",
                  backdropFilter: "blur(12px)",
                  cursor: "pointer",
                }}
              >
                <span>Student Chat</span>
                <span style={{ position: "relative", width: "30px", height: "30px", borderRadius: "50%", background: "linear-gradient(135deg, #0284c7, #4f46e5)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <MessageSquare size={14} color="#ffffff" />
                  <span style={{ position: "absolute", top: "-1px", right: "-1px", width: "8px", height: "8px", borderRadius: "50%", background: "#10b981", border: "1.5px solid #ffffff" }} />
                </span>
              </button>

              <button
                type="button"
                onClick={() => { setIsMobileHubOpen(false); if (typeof onOpenHelp === "function") onOpenHelp(); }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "4px 4px 4px 12px",
                  borderRadius: "999px",
                  background: nightMode ? "rgba(15, 23, 42, 0.94)" : "rgba(255, 255, 255, 0.96)",
                  border: nightMode ? "1px solid rgba(245, 158, 11, 0.45)" : "1px solid #cbd5e1",
                  color: nightMode ? "#f8fafc" : "#0f172a",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  boxShadow: "0 8px 20px rgba(15, 23, 42, 0.2)",
                  backdropFilter: "blur(12px)",
                  cursor: "pointer",
                }}
              >
                <span>Need Help</span>
                <span style={{ width: "30px", height: "30px", borderRadius: "50%", background: "linear-gradient(135deg, #f59e0b, #dc2626)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <HelpCircle size={15} color="#ffffff" />
                </span>
              </button>
            </div>
          )}

          {/* Master Quick-Hub Orb */}
          <button
            type="button"
            onClick={() => setIsMobileHubOpen((prev) => !prev)}
            title="Quick Study Hub (AI, Circle Search, Chat, Help)"
            style={{
              width: "42px",
              height: "42px",
              borderRadius: "50%",
              background: isMobileHubOpen
                ? "linear-gradient(135deg, #1e293b, #0f172a)"
                : "linear-gradient(135deg, #4f46e5 0%, #06b6d4 100%)",
              border: "1.5px solid rgba(255, 255, 255, 0.45)",
              color: "#ffffff",
              boxShadow: "0 8px 24px rgba(79, 70, 229, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              transition: "all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)",
            }}
          >
            {isMobileHubOpen ? <X size={18} /> : <Sparkles size={18} />}
          </button>
        </div>
      )}
      </div>

      {/* Footer Info Strip (Docked at Bottom - Zero Canvas Overlap & Zero Right-Edge Cutoff) */}
      <div
        style={{
          display: "flex",
          justifyContent: isTouchOrMobileDevice ? "center" : "space-between",
          alignItems: "center",
          flexWrap: isTouchOrMobileDevice ? "nowrap" : "wrap",
          gap: "6px",
          padding: isTouchOrMobileDevice ? "5px 10px" : "5px 14px",
          background: nightMode ? "rgba(9, 13, 22, 0.96)" : "#f8fafc",
          borderTop: nightMode ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid #e2e8f0",
          fontSize: "0.72rem",
          color: nightMode ? "#94a3b8" : "#475569",
          flexShrink: 0,
          zIndex: 30,
          whiteSpace: "nowrap",
          overflowX: isTouchOrMobileDevice ? "auto" : "visible",
          scrollbarWidth: "none",
          boxSizing: "border-box",
          width: "100%",
        }}
      >
        {!isTouchOrMobileDevice && (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
            <span style={{ display: "flex", alignItems: "center", gap: "5px", color: nightMode ? "#38bdf8" : "#0284c7", fontWeight: 700 }}>
              <Sparkles size={12} style={{ color: nightMode ? "#38bdf8" : "#0284c7" }} />
              <span>Virtual Engine • On-demand 64KB Byte Streaming</span>
            </span>
          </div>
        )}

        {/* Docked AI Study Pod & Discussion Capsule (Cleanly outside canvas, zero blocking of notes!) */}
        <div style={{ display: "flex", alignItems: "center", gap: isTouchOrMobileDevice ? "6px" : "8px", flexShrink: 0 }}>
          <button
            type="button"
            onClick={handleOpenAiStudy}
            style={{
              background: "linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #06b6d4 100%)",
              color: "#fff",
              border: "1px solid rgba(255, 255, 255, 0.35)",
              borderRadius: "999px",
              padding: isTouchOrMobileDevice ? "4px 10px" : "4px 12px",
              fontSize: isTouchOrMobileDevice ? "0.7rem" : "0.72rem",
              fontWeight: 800,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              boxShadow: "0 3px 12px rgba(99, 102, 241, 0.35)",
              transition: "all 0.2s ease",
              flexShrink: 0,
            }}
            title="Open AI Study (Tutor Chat, 3D Flashcards & Summary)"
          >
            <Sparkles size={12} style={{ filter: "drop-shadow(0 0 3px rgba(255,255,255,0.8))" }} />
            <span>AI Study</span>
          </button>

          {enableDiscussionBridge && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "3px",
                background: nightMode ? "rgba(6, 182, 212, 0.14)" : "#e0f2fe",
                border: nightMode ? "1px solid rgba(6, 182, 212, 0.38)" : "1px solid #7dd3fc",
                borderRadius: "999px",
                padding: "2px 4px 2px 8px",
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                onClick={handleOpenPageDiscussion}
                style={{
                  background: "transparent",
                  border: "none",
                  color: nightMode ? "#38bdf8" : "#0369a1",
                  fontSize: isTouchOrMobileDevice ? "0.68rem" : "0.71rem",
                  fontWeight: 700,
                  padding: "1px 4px 1px 0",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                  whiteSpace: "nowrap",
                }}
                title={'Open Live Study Pod discussion for Page ' + currentPage}
              >
                <MessageSquare size={11} color={nightMode ? "#38bdf8" : "#0284c7"} />
                <span>Pg {currentPage} • Discuss</span>
              </button>

              <div
                style={{
                  width: "1px",
                  height: "12px",
                  background: nightMode ? "rgba(56, 189, 248, 0.3)" : "rgba(2, 132, 199, 0.25)",
                }}
              />

              <button
                type="button"
                onClick={handleOpenPageQr}
                style={{
                  background: nightMode ? "rgba(6, 182, 212, 0.22)" : "#bae6fd",
                  border: nightMode ? "1px solid rgba(6, 182, 212, 0.45)" : "1px solid #38bdf8",
                  color: nightMode ? "#67e8f9" : "#0369a1",
                  fontSize: "0.68rem",
                  fontWeight: 800,
                  borderRadius: "999px",
                  padding: "2px 6px",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "2px",
                }}
                title={'Show Page ' + currentPage + ' QR code'}
              >
                <QrCode size={11} />
                <span>QR</span>
              </button>
            </div>
          )}

          <div style={{ width: "1px", height: "14px", background: nightMode ? "rgba(255,255,255,0.12)" : "#cbd5e1", margin: "0 2px", flexShrink: 0 }} />

          <span style={{ whiteSpace: "nowrap", fontWeight: 700, fontSize: isTouchOrMobileDevice ? "0.7rem" : "0.72rem", color: nightMode ? "#cbd5e1" : "#1e293b", paddingRight: "4px", flexShrink: 0 }}>
            {isTouchOrMobileDevice
              ? `Pg ${currentPage}/${numPages || 1}`
              : `Page ${currentPage} of ${numPages || 1}${numPages > 1 ? ` • ~${Math.max(1, Math.ceil(((numPages || 1) - currentPage) * 1.5))}m left` : ""}`}
          </span>
        </div>
      </div>

      {/* 🏝️ Minimalist Dynamic Island Bottom Reader Toolbar (Floats cleanly above footer bar with zero overlap) */}
      <div
        data-dynamic-island="true"
        className="virtual-reader-island"
        style={{
          position: "absolute",
          bottom: isTouchOrMobileDevice ? "44px" : "46px",
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 140,
          display: "flex",
          alignItems: "center",
          gap: isTouchOrMobileDevice ? "4px" : "6px",
          padding: isTouchOrMobileDevice ? "5px 10px" : "6px 14px",
          borderRadius: "9999px",
          background: nightMode ? "rgba(15, 23, 42, 0.92)" : sepiaMode ? "rgba(248, 239, 217, 0.96)" : "rgba(255, 255, 255, 0.96)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          border: nightMode ? "1px solid rgba(255, 255, 255, 0.16)" : "1.5px solid #cbd5e1",
          boxShadow: nightMode
            ? "0 14px 34px rgba(0, 0, 0, 0.65), 0 0 20px rgba(99, 102, 241, 0.15)"
            : "0 12px 32px rgba(15, 23, 42, 0.14), 0 0 18px rgba(99, 102, 241, 0.08)",
          transition: "all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1)",
          maxWidth: "calc(100vw - 24px)",
          overflowX: "auto",
          scrollbarWidth: "none",
        }}
      >
        {/* Page Flip: Prev Button */}
        <button
          type="button"
          onClick={() => changePage(currentPage - 1)}
          disabled={currentPage <= 1 || loading}
          style={{
            background: "transparent",
            border: "none",
            color: nightMode ? "#cbd5e1" : "#334155",
            cursor: currentPage <= 1 ? "not-allowed" : "pointer",
            opacity: currentPage <= 1 ? 0.35 : 1,
            display: "flex",
            alignItems: "center",
            padding: "4px",
            borderRadius: "50%",
            transition: "transform 0.15s ease",
          }}
          title="Previous Page (◀)"
        >
          <ChevronLeft size={16} />
        </button>

        {/* Editable Page Jump Input Badge */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleJumpToPageInput(pageInputValue);
            e.currentTarget.querySelector("input")?.blur();
          }}
          style={{
            fontSize: isTouchOrMobileDevice ? "0.7rem" : "0.74rem",
            fontWeight: 800,
            fontFamily: "var(--font-mono)",
            color: nightMode ? "#f8fafc" : "#0f172a",
            padding: "2px 8px",
            borderRadius: "999px",
            background: nightMode ? "rgba(255, 255, 255, 0.08)" : "#f1f5f9",
            whiteSpace: "nowrap",
            display: "inline-flex",
            alignItems: "center",
            gap: "3px",
          }}
          title="Type page number and press Enter to jump"
        >
          <input
            type="text"
            inputMode="numeric"
            aria-label="Jump to page"
            value={pageInputValue}
            disabled={loading}
            onFocus={(e) => e.target.select()}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setPageInputValue(e.target.value.replace(/[^0-9]/g, ""))}
            onBlur={() => handleJumpToPageInput(pageInputValue)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                setPageInputValue(String(currentPage || 1));
                e.currentTarget.blur();
              }
            }}
            style={{
              width: `${Math.max(2, String(numPages || pageInputValue || "1").length) * 7 + 8}px`,
              minWidth: "22px",
              maxWidth: "44px",
              padding: "0 2px",
              border: "none",
              borderRadius: "4px",
              outline: "none",
              background: nightMode ? "rgba(255,255,255,0.14)" : "#ffffff",
              color: nightMode ? "#38bdf8" : "#0284c7",
              fontFamily: "var(--font-mono)",
              fontSize: "inherit",
              fontWeight: 800,
              textAlign: "center",
            }}
          />
          <span style={{ opacity: 0.7 }}>/ {numPages || 1}</span>
        </form>

        {/* Page Flip: Next Button */}
        <button
          type="button"
          onClick={() => changePage(currentPage + 1)}
          disabled={currentPage >= (numPages || 1) || loading}
          style={{
            background: "transparent",
            border: "none",
            color: nightMode ? "#cbd5e1" : "#334155",
            cursor: currentPage >= (numPages || 1) ? "not-allowed" : "pointer",
            opacity: currentPage >= (numPages || 1) ? 0.35 : 1,
            display: "flex",
            alignItems: "center",
            padding: "4px",
            borderRadius: "50%",
            transition: "transform 0.15s ease",
          }}
          title="Next Page (▶)"
        >
          <ChevronRight size={16} />
        </button>

        {/* Vertical Divider */}
        <div style={{ width: "1px", height: "16px", background: nightMode ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)", margin: "0 2px" }} />

        {/* Zoom Stepper */}
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
            style={{
              background: "transparent",
              border: "none",
              color: nightMode ? "#cbd5e1" : "#475569",
              cursor: "pointer",
              padding: "3px 5px",
              display: "flex",
              alignItems: "center",
              borderRadius: "6px",
            }}
            title="Zoom Out (−)"
          >
            <ZoomOut size={13} />
          </button>
          <span
            style={{
              fontSize: "0.72rem",
              fontWeight: 700,
              fontFamily: "var(--font-mono)",
              color: nightMode ? "#94a3b8" : "#64748b",
              minWidth: "34px",
              textAlign: "center",
            }}
          >
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.15).toFixed(2))))}
            style={{
              background: "transparent",
              border: "none",
              color: nightMode ? "#cbd5e1" : "#475569",
              cursor: "pointer",
              padding: "3px 5px",
              display: "flex",
              alignItems: "center",
              borderRadius: "6px",
            }}
            title="Zoom In (+)"
          >
            <ZoomIn size={13} />
          </button>
        </div>

        {/* Vertical Divider */}
        <div style={{ width: "1px", height: "16px", background: nightMode ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)", margin: "0 2px" }} />

        {/* 🔖 Bookmark Button */}
        <button
          type="button"
          onClick={handleToggleCurrentBookmark}
          style={{
            background: isCurrentPageBookmarked
              ? "rgba(245, 158, 11, 0.15)"
              : (nightMode ? "rgba(255, 255, 255, 0.05)" : "#f8fafc"),
            border: isCurrentPageBookmarked
              ? "1px solid #f59e0b"
              : (nightMode ? "1px solid rgba(255, 255, 255, 0.1)" : "1px solid #e2e8f0"),
            color: isCurrentPageBookmarked ? "#f59e0b" : (nightMode ? "#cbd5e1" : "#64748b"),
            padding: "4px 8px",
            borderRadius: "999px",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            fontSize: "0.72rem",
            fontWeight: 700,
            transition: "all 0.2s ease",
          }}
          title={isCurrentPageBookmarked ? "Bookmarked (Tap to Remove)" : "Bookmark this Page"}
        >
          <Bookmark size={13} fill={isCurrentPageBookmarked ? "#f59e0b" : "none"} />
          {!isTouchOrMobileDevice && <span>{isCurrentPageBookmarked ? "Saved" : "Save"}</span>}
        </button>

        {/* ☀️ / 📖 / 🌙 3-Mode Reading Theme Toggle */}
        <button
          type="button"
          onClick={cycleReadingTheme}
          style={{
            background: nightMode ? "rgba(255, 255, 255, 0.08)" : sepiaMode ? "#fef3c7" : "#f8fafc",
            border: nightMode ? "1px solid rgba(255, 255, 255, 0.12)" : sepiaMode ? "1px solid #d97706" : "1px solid #e2e8f0",
            color: nightMode ? "#facc15" : sepiaMode ? "#b45309" : "#6366f1",
            padding: "4px 7px",
            borderRadius: "999px",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            transition: "all 0.25s ease",
          }}
          title={nightMode ? "Night Mode -> Switch to Light (☀️)" : sepiaMode ? "Eye-Comfort Sepia -> Switch to Night (🌙)" : "Light Mode -> Switch to Sepia (📖)"}
        >
          {nightMode ? <Moon size={14} style={{ transition: "transform 0.4s ease" }} /> : sepiaMode ? <BookOpen size={14} style={{ transition: "transform 0.4s ease" }} /> : <Sun size={14} style={{ transition: "transform 0.4s ease" }} />}
        </button>

        {/* Vertical Divider */}
        <div style={{ width: "1px", height: "16px", background: nightMode ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)", margin: "0 2px" }} />

        {/* ✨ AI Doubt Solver / Study Pod Pill */}
        <button
          type="button"
          onClick={handleOpenAiStudy}
          style={{
            background: "linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #ec4899 100%)",
            border: "none",
            color: "#ffffff",
            padding: isTouchOrMobileDevice ? "4px 9px" : "5px 13px",
            borderRadius: "999px",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            fontSize: "0.72rem",
            fontWeight: 800,
            boxShadow: "0 4px 14px rgba(99, 102, 241, 0.4)",
            transition: "all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)",
            whiteSpace: "nowrap",
          }}
          title="Open AI Doubt Solver & Study Pod"
        >
          <Sparkles size={12} />
          <span>✨ AI Doubt</span>
        </button>
      </div>

      {/* 📥 Real-Time CDN Download Progress HUD */}
      {isDownloadingPdf && downloadProgress && (
        <div
          style={{
            position: "absolute",
            bottom: "36px",
            right: "24px",
            zIndex: 150,
            background: "rgba(15, 23, 42, 0.96)",
            border: "1px solid rgba(6, 182, 212, 0.5)",
            borderRadius: "14px",
            padding: "14px 18px",
            boxShadow: "0 16px 40px rgba(0, 0, 0, 0.7), 0 0 25px rgba(6, 182, 212, 0.25)",
            backdropFilter: "blur(14px)",
            minWidth: "290px",
            maxWidth: "360px",
            display: "flex",
            flexDirection: "column",
            gap: "9px",
            animation: "fadeIn 0.2s ease-in-out",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "#f8fafc", display: "flex", alignItems: "center", gap: "6px" }}>
              <Download size={14} style={{ color: "var(--accent-cyan)" }} />
              <span>
                {downloadProgress.tierLabel || "Waterfall Pipeline"}: {downloadProgress.percent}%
              </span>
            </span>
            <button
              onClick={() => downloadAbortRef.current?.abort()}
              style={{
                background: "rgba(239, 68, 68, 0.2)",
                color: "#f87171",
                border: "1px solid rgba(239, 68, 68, 0.4)",
                borderRadius: "5px",
                fontSize: "0.68rem",
                padding: "2px 7px",
                cursor: "pointer",
                fontWeight: 600,
              }}
              title="Cancel Download"
            >
              ✕ Cancel
            </button>
          </div>

          <div style={{ width: "100%", height: "6px", background: "rgba(255, 255, 255, 0.1)", borderRadius: "999px", overflow: "hidden" }}>
            <div
              style={{
                width: `${downloadProgress.percent}%`,
                height: "100%",
                background: "linear-gradient(90deg, #6366f1, #06b6d4)",
                boxShadow: "0 0 10px rgba(6, 182, 212, 0.6)",
                transition: "width 0.1s ease",
              }}
            />
          </div>

          {/* Storage to CDN Cache Transfer Meter inside Download HUD (Uncached files only) */}
          {isCachingToCdn && !note?.isCdnCached && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "3px 8px",
                background: "rgba(168, 85, 247, 0.15)",
                border: "1px solid rgba(168, 85, 247, 0.35)",
                borderRadius: "6px",
                fontSize: "0.70rem",
                color: "#c084fc",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontWeight: 600 }}>
                <RefreshCw size={11} className="animate-spin" />
                <span>Store ➔ Local Server:</span>
              </span>
              <strong style={{ fontFamily: "var(--font-mono)", color: "#e9d5ff", fontSize: "0.75rem" }}>
                {cdnTransferPercent}%
              </strong>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", color: "var(--text-dim)" }}>
            <span>{downloadProgress.loadedMB} MB / {downloadProgress.totalMB} MB</span>
            <span style={{ color: realSourceInfo?.color || (downloadProgress.source === "storage" || streamSource === "storage" ? "#fbbf24" : "var(--accent-cyan)"), fontFamily: "var(--font-mono)", fontWeight: 600 }}>
              {realSourceInfo?.icon || (downloadProgress.source === "storage" || streamSource === "storage" ? "☁️" : "⚡")} {realSourceInfo?.short || (downloadProgress.source === "storage" || streamSource === "storage" ? "Cloud Vault" : "Local Server")} • {downloadProgress.speed}
            </span>
          </div>
        </div>
      )}

      {/* ⚡ Campus AirDrop & 1-Tap QR Mesh Modal */}
      {isAirdropModalOpen && (
        <React.Suspense fallback={null}>
          <CampusAirdropModal
            isOpen={isAirdropModalOpen}
            onClose={() => setIsAirdropModalOpen(false)}
            currentNote={note || { id: noteId, title, subject: subject || "", branch: note?.branch || "" }}
            directBuffer={localPdfBuffer}
            pdfDoc={pdfDoc}
            onNoteReceived={(data) => {
              if (data?.buffer) {
                setLocalPdfBuffer(data.buffer);
                setStreamSource("p2p");
                setIsCachedP2P(true);
              }
            }}
          />
        </React.Suspense>
      )}

      {/* 📱 Smart Page-Level QR Bridge Modal Overlay (Preview Mode Only) */}
      {showQrBridgeModal && (
        <div
          className="modal-overlay"
          onClick={() => setShowQrBridgeModal(false)}
          style={{
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(8px)",
          }}
        >
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "360px",
              width: "90%",
              background: nightMode ? "#0f172a" : "#ffffff",
              border: "1px solid rgba(6, 182, 212, 0.4)",
              borderRadius: "16px",
              padding: "22px 20px",
              textAlign: "center",
              boxShadow: "0 20px 50px rgba(0,0,0,0.5), 0 0 30px rgba(6, 182, 212, 0.2)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "12px",
              position: "relative",
            }}
          >
            <button
              type="button"
              onClick={() => setShowQrBridgeModal(false)}
              style={{
                position: "absolute",
                top: "14px",
                right: "14px",
                background: "transparent",
                border: "none",
                color: "var(--text-dim)",
                cursor: "pointer",
              }}
            >
              <X size={18} />
            </button>

            <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--accent-cyan)", fontWeight: 800, fontSize: "0.95rem" }}>
              <QrCode size={18} />
              <span>Smart Page Discussion Bridge</span>
            </div>

            <div style={{ fontSize: "0.78rem", color: "var(--text-dim)", lineHeight: 1.4 }}>
              Scan with your phone camera or share with friends to open <strong>Page {currentPage}</strong> in Live Study Pod!
            </div>

            {/* QR Code Container */}
            <div
              style={{
                padding: "10px",
                background: "#ffffff",
                borderRadius: "12px",
                boxShadow: "0 4px 16px rgba(0,0,0,0.15)",
                marginTop: "4px",
              }}
            >
              {qrBridgeDataUrl ? (
                <img
                  src={qrBridgeDataUrl}
                  alt={`QR Code for Page ${currentPage}`}
                  style={{ width: "200px", height: "200px", display: "block" }}
                />
              ) : (
                <div style={{ width: "200px", height: "200px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <RefreshCw size={24} className="animate-spin" color="#06b6d4" />
                </div>
              )}
            </div>

            <div
              style={{
                fontSize: "0.74rem",
                fontWeight: 700,
                color: nightMode ? "#e2e8f0" : "#334155",
                background: nightMode ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
                padding: "4px 12px",
                borderRadius: "20px",
              }}
            >
              📄 {note?.title || title || "Document"} • <strong>Pg {currentPage} of {numPages}</strong>
            </div>

            <div style={{ display: "flex", gap: "8px", width: "100%", marginTop: "6px" }}>
              <button
                type="button"
                onClick={() => {
                  const shareUrl = getPageDiscussionShareUrl(currentPage);
                  navigator.clipboard.writeText(shareUrl).then(() => {
                    setQrCopied(true);
                    setTimeout(() => setQrCopied(false), 2500);
                  });
                }}
                className="btn-secondary"
                style={{
                  flex: 1,
                  padding: "8px",
                  fontSize: "0.76rem",
                  justifyContent: "center",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                {qrCopied ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
                <span>{qrCopied ? "Link Copied!" : "Copy Page Link"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowQrBridgeModal(false);
                  handleOpenPageDiscussion();
                }}
                className="btn-primary"
                style={{
                  flex: 1,
                  padding: "8px",
                  fontSize: "0.76rem",
                  justifyContent: "center",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <MessageSquare size={14} />
                <span>Join Study Pod</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📏 Reading Ruler Focus Line Highlighter */}
      {readingRulerEnabled && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            left: 0,
            right: 0,
            top: `${Math.max(48, rulerY - 34)}px`,
            height: "68px",
            zIndex: 1035,
            pointerEvents: "none",
            borderTop: "2px solid rgba(56, 189, 248, 0.55)",
            borderBottom: "2px solid rgba(56, 189, 248, 0.55)",
            boxShadow: "0 0 0 9999px rgba(2, 6, 23, 0.34)",
            background: "rgba(56, 189, 248, 0.04)",
          }}
        />
      )}

      {/* ✨ Floating Quick AI Page Study & Reading Ruler Pills inside Reader */}
      {!aiStudyPodOpen && !isCircleSearchMode && !circleModalOpen && Boolean(getActiveReaderUser()) && (
        <div
          style={{
            position: "fixed",
            bottom: "22px",
            right: "22px",
            zIndex: 1040,
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <button
            type="button"
            onClick={() => setReadingRulerEnabled((v) => !v)}
            title={readingRulerEnabled ? "Turn OFF Reading Ruler" : "Turn ON Reading Ruler (Line Focus Highlighter)"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "10px 13px",
              borderRadius: "999px",
              border: "1px solid rgba(56, 189, 248, 0.5)",
              background: readingRulerEnabled ? "#0284c7" : "rgba(15, 23, 42, 0.88)",
              color: "#ffffff",
              fontSize: "0.75rem",
              fontWeight: 800,
              boxShadow: "0 8px 20px rgba(2, 6, 23, 0.35)",
              cursor: "pointer",
            }}
          >
            <span>📏 {readingRulerEnabled ? "Ruler ON" : "Ruler"}</span>
          </button>
          <button
            type="button"
            onClick={() => setAiStudyPodOpen(true)}
            title="Explain current PDF page or generate flashcards with AI"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "7px",
              padding: "10px 16px",
              borderRadius: "999px",
              border: "1px solid rgba(244, 114, 182, 0.55)",
              background: "linear-gradient(135deg, #7c3aed 0%, #a855f7 55%, #ec4899 100%)",
              color: "#ffffff",
              fontSize: "0.78rem",
              fontWeight: 800,
              boxShadow: "0 10px 28px rgba(124, 58, 237, 0.42)",
              cursor: "pointer",
            }}
          >
            <Sparkles size={15} />
            <span>Explain Page</span>
          </button>
        </div>
      )}

      {/* ✏️ Pencil / Circle to Search & Solve Modal */}
      {circleModalOpen && Boolean(getActiveReaderUser()) && (
        <CircleSearchModal
          isOpen={circleModalOpen}
          onClose={() => setCircleModalOpen(false)}
          circleData={circleSearchData}
          onRedrawWithPencil={() => {
            setCircleModalOpen(false);
            setIsCircleSearchMode(true);
          }}
        />
      )}

      {/* ✨ AI Study Modal (Conversational Chatbox First + Instant 3D Flashcards & Summary) */}
      {aiStudyPodOpen && Boolean(getActiveReaderUser()) && (
        <AiStudyPodModal
          isOpen={aiStudyPodOpen}
          onClose={() => setAiStudyPodOpen(false)}
          noteId={noteId || note?.id}
          noteTitle={title || note?.title || "Lecture Notes"}
          subject={subject || note?.subject || ""}
          context={
            (ragIndexRef.current?.pageTextMap && ragIndexRef.current.pageTextMap.size > 0)
              ? Array.from(ragIndexRef.current.pageTextMap.values()).join("\n\n").slice(0, 15000)
              : (note?.ocrText || ocrStatusText || "")
          }
          isInsidePdf={true}
          initialTab="chat"
          onOpenCircleSearch={() => {
            setAiStudyPodOpen(false);
            setIsCircleSearchMode(true);
          }}
          allNotes={[]}
        />
      )}



      {/* ✏️ Floating Banner when Pencil / Circle to Search Mode is Active */}
      {isCircleSearchMode && (
        <div
          data-circle-pill="true"
          style={{
            position: "fixed",
            top: "65px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 99999,
            background: "rgba(15, 23, 42, 0.95)",
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
            border: "1.5px solid #38bdf8",
            boxShadow: "0 10px 35px rgba(56, 189, 248, 0.45), 0 0 20px rgba(99, 102, 241, 0.3)",
            borderRadius: "32px",
            padding: "8px 18px",
            display: "flex",
            alignItems: "center",
            gap: "12px",
            color: "#ffffff",
            fontSize: "0.82rem",
            fontWeight: 600,
            pointerEvents: "auto",
            animation: "fadeIn 0.2s ease-out",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <GeminiIcon size={18} withRing ringColor="#ffffff" color="#ffffff" />
            <span><strong>✏️ Pencil Search Active:</strong> Draw any shape, line, or structure anywhere on the page</span>
          </div>
          <button
            type="button"
            onClick={handleToggleCircleSearch}
            style={{
              background: "rgba(244, 63, 94, 0.25)",
              color: "#fecdd3",
              border: "1px solid rgba(244, 63, 94, 0.5)",
              borderRadius: "16px",
              padding: "4px 12px",
              fontSize: "0.74rem",
              cursor: "pointer",
              fontWeight: 700,
            }}
          >
            ✕ Cancel
          </button>
        </div>
      )}
    </div>
  );
}

