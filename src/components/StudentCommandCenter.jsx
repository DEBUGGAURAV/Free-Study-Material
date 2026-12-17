import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  Flame,
  Zap,
  BookOpen,
  ArrowRight,
  ArrowUpRight,
  Sparkles,
  Bot,
  CheckCircle2,
  TrendingUp,
  Layers,
  Compass,
  Calendar,
  Target,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  AlertCircle,
  Check,
  Brain,
  Timer,
  StickyNote,
  Repeat,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { playPop, playSuccess } from "../utils/soundEffects";
import { formatClock } from "../utils/formatUtils";
import { getReadingProgressSync } from "../utils/readerStudyStore";
import { TelegramPaperPlane3D, useTelegramCommunity } from "./TelegramCommunityWidgets";

const ARCADE_FLASHCARDS = [
  {
    id: "fc-deadlock",
    subject: "OS • 98% Exam Chance",
    front: "Which 4 Coffman conditions are required for Deadlock?",
    back: "Desi Trick M-H-N-C: Mutual Exclusion, Hold & Wait, No Preemption, Circular Wait!",
  },
  {
    id: "fc-acid",
    subject: "DBMS • 10 Marks",
    front: "ACID Properties ka 10-second Exam Summary kya hai?",
    back: "Atomicity (All/Nothing), Consistency (Valid state), Isolation (Zero interference), Durability (Crash-safe commit).",
  },
  {
    id: "fc-bcnf",
    subject: "DBMS • BCNF Rule",
    front: "Kaunsi ek condition relation ko 3NF se BCNF banati hai?",
    back: "Har non-trivial FD (X -> Y) me LHS X hamesha ek Superkey hona chahiye.",
  },
  {
    id: "fc-master",
    subject: "DAA • Master Theorem",
    front: "T(n) = 2T(n/2) + n ka time complexity kitna hota hai?",
    back: "Case 2: a=2, b=2 -> n^(log_2 2) = n matches f(n)=n, isliye T(n) = O(n log n).",
  },
];

const POTD_CHALLENGES = [
  {
    id: "deadlock",
    tag: "CAMPUS POTD • UNIVERSITY PYQ (2024, 2022)",
    prefix: "Q: Which of the following is ",
    highlight: "NOT",
    suffix: " one of Coffman's 4 conditions required for Deadlock?",
    options: [
      { id: "A", text: "Mutual Exclusion", correct: false },
      { id: "B", text: "Preemption Allowed", correct: true },
      { id: "C", text: "Hold and Wait", correct: false },
      { id: "D", text: "Circular Wait", correct: false },
    ],
    explanation:
      'Deadlock requires "No Preemption" (resources cannot be forcibly taken). If the OS allows preemption, it can break the deadlock cycle!',
    hint: 'Hint: Coffman\'s 4 conditions yaad karo: M-H-N-C ("No Preemption" zaroori hota hai, "Preemption Allowed" nahi)!',
  },
  {
    id: "bcnf",
    tag: "DBMS PYQ • NORMALIZATION",
    prefix: "Q: Every binary relation (only 2 attributes) is ",
    highlight: "ALWAYS",
    suffix: " in which highest normal form?",
    options: [
      { id: "A", text: "1NF only", correct: false },
      { id: "B", text: "BCNF", correct: true },
      { id: "C", text: "2NF only", correct: false },
      { id: "D", text: "3NF but never BCNF", correct: false },
    ],
    explanation:
      "Any 2-attribute relation R(A,B) can only have FDs A->B, B->A, or trivial FDs — in every case, the determinant is a superkey, guaranteeing BCNF!",
    hint: "Hint: Sirf 2 attributes (A, B) hain — non-trivial FD ke LHS me ya to A hoga ya B!",
  },
  {
    id: "dijkstra",
    tag: "DAA PYQ • GRAPH ALGORITHMS",
    prefix: "Q: Dijkstra's greedy shortest path algorithm ",
    highlight: "FAILS",
    suffix: " when the graph has:",
    options: [
      { id: "A", text: "Cycles with positive weights", correct: false },
      { id: "B", text: "Parallel undirected edges", correct: false },
      { id: "C", text: "Negative-weight edges", correct: true },
      { id: "D", text: "More than 10 vertices", correct: false },
    ],
    explanation:
      "Greedy Dijkstra permanently locks the minimum vertex assuming path weights never decrease later. Negative edges violate this invariant — use Bellman-Ford!",
    hint: "Hint: Greedy choice assumes adding an edge never reduces total distance.",
  },
];

const INITIAL_CHECKLIST = [
  { id: "c1", label: "OS Unit 3: Deadlock & Memory", done: false },
  { id: "c2", label: "DBMS Unit 4: BCNF & 2PL", done: false },
  { id: "c3", label: "CN Unit 2: Subnetting PYQs", done: false },
];

// Offline Web Audio Synthesizer for Deep Study Focus (Pink Noise Gentle Rain)
function createAmbientAudio() {
  let ctx = null;
  let noiseSource = null;
  let gainNode = null;
  let isPlaying = false;

  return {
    start: () => {
      if (isPlaying) return;
      try {
        const AudioClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioClass) return;
        ctx = new AudioClass();
        const bufferSize = ctx.sampleRate * 2;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);

        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.76160 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
          b6 = white * 0.115926;
        }

        noiseSource = ctx.createBufferSource();
        noiseSource.buffer = buffer;
        noiseSource.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 820;

        gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(0.01, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.8);

        noiseSource.connect(filter);
        filter.connect(gainNode);
        gainNode.connect(ctx.destination);

        noiseSource.start(0);
        isPlaying = true;
      } catch (_) {}
    },
    stop: () => {
      if (!isPlaying) return;
      try {
        if (gainNode && ctx) {
          gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
          setTimeout(() => {
            try { noiseSource?.stop(); } catch (_) {}
            try { noiseSource?.disconnect(); } catch (_) {}
            try { ctx?.close(); } catch (_) {}
            isPlaying = false;
          }, 400);
        } else {
          isPlaying = false;
        }
      } catch (_) {
        isPlaying = false;
      }
    },
    getIsPlaying: () => isPlaying,
  };
}

export default function StudentCommandCenter({
  currentUser,
  notes = [],
  onOpenSwipeToRevise,
  onOpenAirDrop,
  onOpenPreview,
  onOpenAiStudyPod,
  onOpenUpload,
  onBrowseMaterials,
  onOpenScratchpad,
}) {
  const { enabled: telegramEnabled, url: telegramUrl, handle: telegramHandle } = useTelegramCommunity();
  const [streakCount, setStreakCount] = useState(19);
  const [xpPoints, setXpPoints] = useState(1450);
  const [xpBurst, setXpBurst] = useState(null);
  const [aiPromptText, setAiPromptText] = useState("");
  const [quickTrickReply, setQuickTrickReply] = useState("");
  const [activeHostelPeers] = useState(6);

  // Flip Flashcard Mini Arcade State
  const [cardIdx, setCardIdx] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);

  // Interactive Sprint Checklist State (persisted in localStorage)
  const [sprintChecklist, setSprintChecklist] = useState(() => {
    try {
      const saved = localStorage.getItem("fsm_sprint_checklist_v1");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return INITIAL_CHECKLIST;
  });
  const [newSprintTopic, setNewSprintTopic] = useState("");

  // 🎓 Exam Countdown + Circular Daily Goal Ring + Smart Timetable Detector
  const [examTargetDate, setExamTargetDate] = useState(() => {
    try {
      const saved = localStorage.getItem("fsm_exam_target_date_v1");
      if (saved) return saved;
    } catch (_) {}
    const d = new Date(Date.now() + 12 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [editingExamDate, setEditingExamDate] = useState(false);
  const [dailyGoalTarget, setDailyGoalTarget] = useState(() => {
    try {
      const v = parseInt(localStorage.getItem("fsm_daily_goal_target_v1") || "3", 10);
      return Number.isFinite(v) && v > 0 ? v : 3;
    } catch (_) {
      return 3;
    }
  });
  const [dailyNotesDone, setDailyNotesDone] = useState(() => {
    try {
      const v = parseInt(localStorage.getItem("fsm_daily_notes_done_v1") || "2", 10);
      return Number.isFinite(v) && v >= 0 ? v : 2;
    } catch (_) {
      return 2;
    }
  });
  const [timetableText, setTimetableText] = useState(() => {
    try {
      return localStorage.getItem("fsm_exam_timetable_v1") || "";
    } catch (_) {
      return "";
    }
  });
  const [timetableOcrStatus, setTimetableOcrStatus] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem("fsm_exam_target_date_v1", examTargetDate);
      localStorage.setItem("fsm_daily_goal_target_v1", String(dailyGoalTarget));
      localStorage.setItem("fsm_daily_notes_done_v1", String(dailyNotesDone));
      localStorage.setItem("fsm_exam_timetable_v1", timetableText);
    } catch (_) {}
  }, [examTargetDate, dailyGoalTarget, dailyNotesDone, timetableText]);

  const examDaysRemaining = useMemo(() => {
    if (!examTargetDate) return 12;
    const targetMs = new Date(`${examTargetDate}T00:00:00`).getTime();
    if (!Number.isFinite(targetMs)) return 12;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.max(0, Math.ceil((targetMs - today.getTime()) / 86400000));
  }, [examTargetDate]);

  const detectedTimetableSubjects = useMemo(() => {
    const raw = String(timetableText || "").trim();
    if (!raw) return [];
    const KNOWN_SUBJECTS = [
      { key: "DBMS", rx: /\b(dbms|database management|sql)\b/i },
      { key: "Operating Systems", rx: /\b(operating systems?|os)\b/i },
      { key: "Computer Networks", rx: /\b(computer networks?|cn|networking)\b/i },
      { key: "Data Structures", rx: /\b(data structures?|dsa|algorithms?)\b/i },
      { key: "Java", rx: /\b(java|oops?)\b/i },
      { key: "Python", rx: /\bpython\b/i },
      { key: "AI & ML", rx: /\b(artificial intelligence|machine learning|ai|ml)\b/i },
      { key: "TOC", rx: /\b(theory of computation|toc|automata)\b/i },
      { key: "Compiler Design", rx: /\b(compiler design|compiler)\b/i },
      { key: "Software Engineering", rx: /\b(software engineering|se)\b/i },
      { key: "Mathematics", rx: /\b(maths?|mathematics|discrete math)\b/i },
      { key: "Cloud Computing", rx: /\b(cloud computing|cloud)\b/i },
      { key: "Cyber Security", rx: /\b(cyber security|security)\b/i },
      { key: "Web Technologies", rx: /\b(web tech|web technologies|html|react)\b/i },
    ];
    const found = [];
    const seen = new Set();
    for (const item of KNOWN_SUBJECTS) {
      if (item.rx.test(raw) && !seen.has(item.key)) {
        seen.add(item.key);
        found.push(item.key);
      }
    }
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const cleaned = line
        .replace(/\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g, "")
        .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{0,2}\b/gi, "")
        .replace(/[:\-–|•]+/g, " ")
        .trim();
      if (cleaned.length >= 2 && cleaned.length <= 36 && !seen.has(cleaned)) {
        seen.add(cleaned);
        found.push(cleaned);
      }
    }
    return found.slice(0, 12);
  }, [timetableText]);

  useEffect(() => {
    try {
      localStorage.setItem("fsm_sprint_checklist_v1", JSON.stringify(sprintChecklist));
    } catch (_) {}
  }, [sprintChecklist]);

  // Pomodoro Focus Timer State
  const [pomoSeconds, setPomoSeconds] = useState(25 * 60);
  const [isPomoRunning, setIsPomoRunning] = useState(false);
  const [pomoMode, setPomoMode] = useState("focus"); // "focus" | "break"
  const [isAmbientSoundOn, setIsAmbientSoundOn] = useState(false);
  const ambientAudioRef = useRef(null);

  // Multi-Question Campus POTD State
  const [potdIndex, setPotdIndex] = useState(0);
  const [potdSelected, setPotdSelected] = useState(null);
  const [potdAnswered, setPotdAnswered] = useState(false);
  const [potdIsCorrect, setPotdIsCorrect] = useState(false);
  const [potdShowHint, setPotdShowHint] = useState(false);

  const awardXp = useCallback((amount) => {
    const val = Number(amount) || 0;
    if (!val) return;
    setXpPoints((prev) => {
      const next = prev + val;
      try { localStorage.setItem("fsm_swipe_xp", String(next)); } catch (_) {}
      return next;
    });
    setXpBurst(val);
  }, []);

  useEffect(() => {
    if (xpBurst === null) return;
    const t = setTimeout(() => setXpBurst(null), 1600);
    return () => clearTimeout(t);
  }, [xpBurst]);

  // Sync with localStorage
  useEffect(() => {
    try {
      const savedStreak = localStorage.getItem("fsm_swipe_streak");
      const savedXp = localStorage.getItem("fsm_swipe_xp");
      if (savedStreak) setStreakCount(parseInt(savedStreak, 10));
      if (savedXp) setXpPoints(parseInt(savedXp, 10));

      const savedPotd = localStorage.getItem("fsm_potd_deadlock_solved");
      if (savedPotd === "true") {
        setPotdAnswered(true);
        setPotdIsCorrect(true);
        setPotdSelected("B");
      }
    } catch (_) {}
  }, []);

  // Ambient Audio cleanup on unmount
  useEffect(() => {
    return () => {
      if (ambientAudioRef.current) {
        ambientAudioRef.current.stop();
      }
    };
  }, []);

  // Pomodoro Interval Timer (+30 XP when focus completes)
  useEffect(() => {
    let interval = null;
    if (isPomoRunning && pomoSeconds > 0) {
      interval = setInterval(() => {
        setPomoSeconds((prev) => prev - 1);
      }, 1000);
    } else if (pomoSeconds === 0 && isPomoRunning) {
      playSuccess();
      if (pomoMode === "focus") {
        awardXp(30);
        setPomoMode("break");
        setPomoSeconds(5 * 60);
      } else {
        setPomoMode("focus");
        setPomoSeconds(25 * 60);
      }
      setIsPomoRunning(false);
    }
    return () => clearInterval(interval);
  }, [isPomoRunning, pomoSeconds, pomoMode, awardXp]);

  const togglePomodoro = () => {
    playPop();
    setIsPomoRunning((prev) => !prev);
  };

  const resetPomodoro = () => {
    playPop();
    setIsPomoRunning(false);
    setPomoSeconds(pomoMode === "focus" ? 25 * 60 : 5 * 60);
  };

  const toggleAmbientSound = () => {
    playPop();
    if (!ambientAudioRef.current) {
      ambientAudioRef.current = createAmbientAudio();
    }
    if (isAmbientSoundOn) {
      ambientAudioRef.current.stop();
      setIsAmbientSoundOn(false);
    } else {
      ambientAudioRef.current.start();
      setIsAmbientSoundOn(true);
    }
  };

  const formatTime = formatClock;

  const studentLevel = useMemo(() => {
    return Math.max(1, Math.floor(xpPoints / 180) + 1);
  }, [xpPoints]);

  const continueReadingNote = useMemo(() => {
    try {
      const lastId = localStorage.getItem("fsm_last_read_note_id");
      if (lastId) {
        const found = notes.find((n) => n.id === lastId);
        if (found) return found;
      }
    } catch (_) {}

    if (notes && notes.length > 0) {
      const match = notes.find(
        (n) =>
          n.subject?.toLowerCase().includes("operating") ||
          n.subject?.toLowerCase().includes("database") ||
          n.subject?.toLowerCase().includes("data") ||
          n.title?.toLowerCase().includes("os")
      );
      return match || notes[0];
    }

    return {
      id: "demo-os-note",
      title: "Operating Systems: Deadlock Prevention & Virtual Memory",
      subject: "Operating Systems",
      year: "3rd Year",
      semester: "5th Sem",
      downloadsCount: 1240,
    };
  }, [notes]);

  const [readerProgressTick, setReaderProgressTick] = useState(0);
  useEffect(() => {
    const onProgressChanged = (e) => {
      if (!e?.detail?.noteId || !continueReadingNote?.id || String(e.detail.noteId) === String(continueReadingNote.id)) {
        setReaderProgressTick((t) => t + 1);
      }
    };
    window.addEventListener("fsm:reading-progress-changed", onProgressChanged);
    return () => window.removeEventListener("fsm:reading-progress-changed", onProgressChanged);
  }, [continueReadingNote?.id]);

  const savedReaderProgress = useMemo(
    () => getReadingProgressSync(continueReadingNote?.id),
    [continueReadingNote?.id, readerProgressTick]
  );

  const resumeTargetPage = savedReaderProgress?.lastPage > 1 ? savedReaderProgress.lastPage : 34;

  const readingProgress = useMemo(() => {
    if (savedReaderProgress?.numPages > 0 && savedReaderProgress?.lastPage >= 1) {
      return Math.min(100, Math.round((savedReaderProgress.lastPage / savedReaderProgress.numPages) * 100));
    }
    return 74 + ((streakCount * 3) % 18);
  }, [savedReaderProgress, streakCount]);

  const handleResumeReading = () => {
    playSuccess();
    if (onOpenPreview && continueReadingNote) {
      onOpenPreview(continueReadingNote, resumeTargetPage);
    }
  };

  const handleAiPromptSubmit = (e) => {
    e.preventDefault();
    if (!aiPromptText.trim()) return;
    playPop();
    if (onOpenAiStudyPod) {
      onOpenAiStudyPod("chat", continueReadingNote, aiPromptText);
    }
    setAiPromptText("");
  };

  const triggerInstantTrick = (label, trickText) => {
    playPop();
    setAiPromptText(label);
    setQuickTrickReply(trickText);
  };

  const currentPotd = POTD_CHALLENGES[potdIndex % POTD_CHALLENGES.length];

  const handleSelectPotdOption = (option) => {
    if (potdAnswered) return;
    setPotdSelected(option.id);
    if (option.correct) {
      playSuccess();
      setPotdIsCorrect(true);
      setPotdAnswered(true);
      setPotdShowHint(false);
      awardXp(50);
      if (currentPotd.id === "deadlock") {
        try { localStorage.setItem("fsm_potd_deadlock_solved", "true"); } catch (_) {}
      }
    } else {
      playPop();
      setPotdIsCorrect(false);
      setPotdShowHint(true);
    }
  };

  const switchPotd = (delta) => {
    playPop();
    setPotdSelected(null);
    setPotdAnswered(false);
    setPotdIsCorrect(false);
    setPotdShowHint(false);
    setPotdIndex((prev) => (prev + delta + POTD_CHALLENGES.length) % POTD_CHALLENGES.length);
  };

  const toggleSprintUnit = (id) => {
    playPop();
    setSprintChecklist((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (!item.done) awardXp(15);
        return { ...item, done: !item.done };
      })
    );
  };

  const activeFlashcard = ARCADE_FLASHCARDS[cardIdx % ARCADE_FLASHCARDS.length];
  const studentName = currentUser?.name?.split(" ")[0] || "Scholar";
  const studentCollege = currentUser?.college || "Academic Institute";
  const studentCourse = currentUser?.year || "B.Tech CSE • 5th Sem";

  return (
    <section className="student-command-center-section arcade-command-wrap" style={{ position: "relative", overflow: "hidden", padding: "18px 0 28px" }}>
      <div className="ambient-aurora-mesh" aria-hidden="true" style={{ pointerEvents: "none" }}>
        <div className="aurora-orb aurora-orb-indigo" style={{ top: "-10%", left: "15%", opacity: 0.12 }} />
        <div className="aurora-orb aurora-orb-cyan" style={{ top: "10%", right: "10%", opacity: 0.1 }} />
        <div className="aurora-orb aurora-orb-emerald" style={{ bottom: "-10%", left: "40%", opacity: 0.08 }} />
      </div>

      <div className="command-center-layout" style={{ maxWidth: "1280px", margin: "0 auto", padding: "0 16px", position: "relative", zIndex: 1 }}>
        {/* ROW 1: HEADER & TACTILE TELEMETRY DOCK */}
        <div
          className="command-header-row"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "16px",
            marginBottom: "20px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px", minWidth: "280px" }}>
            <div
              className="student-avatar-orbit-3d"
              style={{
                position: "relative",
                width: "66px",
                height: "66px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: "50%",
                  border: "2.5px dashed #f59e0b",
                  animation: "orbitSpin 12s linear infinite",
                }}
              />
              <div
                style={{
                  width: "52px",
                  height: "52px",
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, #3b4cca 0%, #06b6d4 100%)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "1.4rem",
                  color: "#ffffff",
                  fontWeight: 900,
                }}
              >
                {studentName ? studentName[0].toUpperCase() : "G"}
              </div>
              <span
                style={{
                  position: "absolute",
                  bottom: "-4px",
                  right: "-4px",
                  background: "#fde047",
                  color: "#1c1917",
                  fontSize: "0.66rem",
                  fontWeight: 900,
                  padding: "2px 6px",
                  borderRadius: "999px",
                  border: "1.5px solid #ffffff",
                }}
              >
                LVL {studentLevel}
              </span>
            </div>

            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", position: "relative" }}>
                <h1 className="font-arcade-display" style={{ fontSize: "1.6rem", fontWeight: 800, color: "#1c1917", margin: 0 }}>
                  Welcome back, <span className="mark-highlight">{studentName}</span>!
                </h1>
                <span
                  style={{
                    position: "relative",
                    background: "#fef3c7",
                    border: "1px solid #f59e0b",
                    color: "#92400e",
                    fontSize: "0.74rem",
                    fontWeight: 800,
                    padding: "3px 10px",
                    borderRadius: "999px",
                  }}
                >
                  Level {studentLevel} • {xpPoints.toLocaleString()} XP
                  {xpBurst !== null && (
                    <span
                      style={{
                        position: "absolute",
                        top: "-18px",
                        right: "-8px",
                        background: "#16a34a",
                        color: "#ffffff",
                        fontSize: "0.7rem",
                        fontWeight: 900,
                        padding: "2px 7px",
                        borderRadius: "999px",
                      }}
                    >
                      +{xpBurst} XP
                    </span>
                  )}
                </span>
              </div>
              <p style={{ margin: "4px 0 0", fontSize: "0.86rem", color: "#57534e", fontWeight: 600 }}>
                {studentCourse} • {studentCollege}
              </p>
            </div>
          </div>

          <div className="command-telemetry-dock" style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <div
              className="telemetry-tile tile-amber-3d"
              onClick={onOpenSwipeToRevise}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "10px",
                padding: "8px 14px",
                borderRadius: "16px",
                background: "#fef3c7",
                border: "1.5px solid #fde68a",
                cursor: "pointer",
              }}
              title="Click to Revise & Boost Daily Streak"
            >
              <Flame size={18} color="#d97706" fill="#f59e0b" />
              <div>
                <div style={{ fontSize: "0.84rem", fontWeight: 900, color: "#92400e", lineHeight: 1.2 }}>
                  {streakCount} Day Streak
                </div>
                <div style={{ fontSize: "0.68rem", fontWeight: 700, color: "#b45309" }}>
                  Campus Rank #3
                </div>
              </div>
            </div>

            <div
              className="telemetry-tile tile-emerald-3d"
              onClick={onOpenAirDrop}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "10px",
                padding: "8px 14px",
                borderRadius: "16px",
                background: "#dcfce7",
                border: "1.5px solid #a7f3d0",
                cursor: "pointer",
              }}
              title="Campus AirDrop: Peer-to-Peer Zero-Internet Offline Transfer"
            >
              <Zap size={18} color="#059669" />
              <div>
                <div style={{ fontSize: "0.84rem", fontWeight: 900, color: "#065f46", lineHeight: 1.2 }}>
                  {activeHostelPeers} Peers Active
                </div>
                <div style={{ fontSize: "0.68rem", fontWeight: 700, color: "#047857" }}>
                  AirDrop P2P Mesh
                </div>
              </div>
            </div>

            {onOpenScratchpad && (
              <button
                type="button"
                className="telemetry-tile tile-cyan-3d"
                onClick={onOpenScratchpad}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "8px 14px",
                  borderRadius: "16px",
                  background: "#e0f2fe",
                  border: "1.5px solid #bae6fd",
                  cursor: "pointer",
                }}
                title="Open Quick Exam Formula Cheat Pad"
              >
                <StickyNote size={17} color="#0284c7" />
                <div style={{ textAlign: "left" }}>
                  <div style={{ fontSize: "0.84rem", fontWeight: 900, color: "#0369a1", lineHeight: 1.2 }}>
                    Cheat Pad
                  </div>
                  <div style={{ fontSize: "0.68rem", fontWeight: 700, color: "#0284c7" }}>
                    Quick Formulas
                  </div>
                </div>
              </button>
            )}

            <div
              className="telemetry-tile tile-cyan-3d"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "8px 14px",
                borderRadius: "16px",
                background: "#fffdf8",
                border: "1.5px solid #e5dccb",
              }}
              title="Global Edge + 3-Node Triple Failover Active"
            >
              <TrendingUp size={16} color="#0891b2" />
              <div>
                <div style={{ fontSize: "0.82rem", fontWeight: 900, color: "#1c1917", lineHeight: 1.2 }}>
                  3-Node Edge
                </div>
                <div style={{ fontSize: "0.68rem", fontWeight: 700, color: "#0f766e" }}>
                  0.4ms • Online
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ROW 2: FLAGSHIP BENTO MATRIX (Continue Learning + Interactive Flip Card / Swipe Deck) */}
        <div
          className="command-matrix-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            gap: "18px",
            marginBottom: "18px",
          }}
        >
          {/* COLUMN 1: CONTINUE LEARNING (Sticky Sky Card) */}
          <div
            className="command-center-card continue-reading-card arcade-sticky-sky"
            style={{
              background: "#e0f2fe",
              borderRadius: "26px",
              border: "1.5px solid #bae6fd",
              padding: "22px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                <span
                  style={{
                    background: "rgba(255, 255, 255, 0.85)",
                    border: "1px solid rgba(2, 132, 199, 0.25)",
                    color: "#0369a1",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    padding: "4px 10px",
                    borderRadius: "999px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <BookOpen size={12} />
                  <span>CONTINUE LEARNING</span>
                </span>

                <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#0369a1" }}>
                  {readingProgress}% • Pg {resumeTargetPage}
                </span>
              </div>

              <h2 className="font-arcade-display" style={{ fontSize: "1.28rem", fontWeight: 800, color: "#0f172a", margin: "0 0 6px", lineHeight: 1.28 }}>
                {continueReadingNote.title}
              </h2>
              <p style={{ margin: "0 0 14px", fontSize: "0.82rem", color: "#334155", fontWeight: 600 }}>
                {continueReadingNote.subject} • Solved Lecture Notes &amp; Visual Diagrams
              </p>

              <div className="continue-progress-track" style={{ width: "100%", height: "8px", background: "rgba(255,255,255,0.7)", borderRadius: "999px", overflow: "hidden", marginBottom: "16px" }}>
                <div
                  style={{
                    width: `${readingProgress}%`,
                    height: "100%",
                    background: "linear-gradient(90deg, #0284c7, #3b4cca)",
                    borderRadius: "999px",
                    transition: "width 0.4s ease",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <button
                type="button"
                className="btn-download-3d"
                onClick={handleResumeReading}
                style={{
                  flex: 1,
                  padding: "10px 18px",
                  fontSize: "0.86rem",
                  justifyContent: "center",
                  background: "linear-gradient(135deg, #3b4cca 0%, #0284c7 100%)",
                }}
              >
                <span>⚡ Resume Reader (Page {resumeTargetPage})</span>
                <ArrowRight size={16} />
              </button>

              <button
                type="button"
                className="btn-3d-round continue-compass-btn"
                onClick={onBrowseMaterials}
                title="Explore Full Syllabus"
                style={{
                  width: "42px",
                  height: "42px",
                  borderRadius: "14px",
                  background: "#ffffff",
                  border: "1.5px solid #bae6fd",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Compass size={18} color="#0369a1" />
              </button>
            </div>
          </div>

          {/* COLUMN 2: INTERACTIVE FLIP CARD + STUDY TINDER DECK */}
          <div
            className="command-center-card swipe-deck-widget arcade-paper-card"
            style={{
              background: "#fffdf8",
              borderRadius: "26px",
              border: "1.5px solid #e5dccb",
              padding: "22px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                <span
                  style={{
                    background: "#fef3c7",
                    border: "1px solid #f59e0b",
                    color: "#92400e",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    padding: "4px 10px",
                    borderRadius: "999px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <Flame size={13} color="#d97706" fill="#f59e0b" />
                  <span>QUICK FLIP ARCADE • {activeFlashcard.subject}</span>
                </span>

                <span className="swipe-cards-left-badge" style={{ fontSize: "0.72rem", fontWeight: 800, color: "#78350f", background: "#fef3c7", padding: "2px 8px", borderRadius: "999px" }}>
                  {(cardIdx % ARCADE_FLASHCARDS.length) + 1}/{ARCADE_FLASHCARDS.length}
                </span>
              </div>

              {/* Click-to-flip Flashcard */}
              <div
                className="command-center-mini-preview"
                role="button"
                tabIndex={0}
                aria-pressed={cardFlipped}
                aria-label="Flip flashcard to toggle question and answer"
                onClick={() => {
                  playPop();
                  setCardFlipped((f) => !f);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    playPop();
                    setCardFlipped((f) => !f);
                  }
                }}
                style={{
                  background: cardFlipped ? "#dcfce7" : "#faf7f0",
                  borderRadius: "16px",
                  border: cardFlipped ? "1.5px dashed #16a34a" : "1.5px dashed #d6cbb8",
                  padding: "14px 16px",
                  marginBottom: "12px",
                  cursor: "pointer",
                  minHeight: "94px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "center",
                  transition: "background 0.2s ease",
                }}
                title="Tap to flip answer!"
              >
                <div className={`arcade-flip-hint ${cardFlipped ? "is-flipped" : ""}`} style={{ fontSize: "0.66rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", color: cardFlipped ? "#166534" : "#3b4cca", marginBottom: "4px" }}>
                  {cardFlipped ? "💡 Exam Answer (Tap to flip back)" : "Tap Card to Reveal Answer"}
                </div>
                <h4 className="swipe-card-question" style={{ fontSize: "0.94rem", fontWeight: 800, color: "#1c1917", margin: 0, lineHeight: 1.4 }}>
                  {cardFlipped ? activeFlashcard.back : activeFlashcard.front}
                </h4>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => {
                  playPop();
                  setCardFlipped((f) => !f);
                }}
                className="btn-secondary"
                style={{ padding: "8px 12px", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "5px" }}
              >
                <Repeat size={13} /> Flip
              </button>
              <button
                type="button"
                onClick={() => {
                  playSuccess();
                  awardXp(15);
                  setCardFlipped(false);
                  setCardIdx((i) => (i + 1) % ARCADE_FLASHCARDS.length);
                }}
                className="btn-secondary"
                style={{ padding: "8px 12px", fontSize: "0.78rem", fontWeight: 800, color: "#166534" }}
              >
                Got It (+15 XP)
              </button>
              <button
                type="button"
                className="btn-download-3d"
                onClick={onOpenSwipeToRevise}
                style={{
                  flex: 1,
                  padding: "9px 14px",
                  fontSize: "0.82rem",
                  justifyContent: "center",
                  background: "linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)",
                }}
              >
                <span>🔥 Full Swipe Deck</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* ROW 3: EXAM RADAR + CHECKLIST & FOCUS POMODORO */}
        <div
          className="command-radar-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            gap: "18px",
            marginBottom: "18px",
          }}
        >
          {/* WIDGET 1: EXAM RADAR + INTERACTIVE CHECKLIST */}
          <div
            className="command-center-card exam-radar-widget arcade-paper-card"
            style={{
              background: "#fffdf8",
              borderRadius: "26px",
              border: "1.5px solid #e5dccb",
              padding: "22px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
              <span
                style={{
                  background: "#ffe4e6",
                  border: "1px solid #fecdd3",
                  color: "#be123c",
                  fontSize: "0.72rem",
                  fontWeight: 800,
                  padding: "3px 10px",
                  borderRadius: "999px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <Target size={13} color="#e11d48" />
                <span>EXAM RADAR • SEMESTER FINALS</span>
              </span>

              <span
                className="exam-countdown-badge"
                style={{
                  fontSize: "0.72rem",
                  fontWeight: 800,
                  color: "#be123c",
                  background: "#ffe4e6",
                  padding: "3px 9px",
                  borderRadius: "999px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <Calendar size={12} />
                <span>14 Days Left</span>
              </span>
            </div>

            <h3 className="font-arcade-display" style={{ fontSize: "1.18rem", fontWeight: 800, color: "#1c1917", margin: "0 0 12px" }}>
              Target: 8.5+ CGPA Syllabus &amp; Sprint Checklist
            </h3>

            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "12px" }}>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontWeight: 700, marginBottom: "3px" }}>
                  <span className="exam-radar-sub-name" style={{ color: "#334155" }}>Operating Systems</span>
                  <span style={{ color: "#059669", fontWeight: 800 }}>84% • On Track</span>
                </div>
                <div className="exam-radar-track" style={{ height: "6px", background: "#f3ece0", borderRadius: "999px", overflow: "hidden" }}>
                  <div style={{ width: "84%", height: "100%", background: "#10b981", borderRadius: "999px" }} />
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontWeight: 700, marginBottom: "3px" }}>
                  <span className="exam-radar-sub-name" style={{ color: "#334155" }}>Computer Networks</span>
                  <span style={{ color: "#dc2626", fontWeight: 800 }}>48% • Revision Due!</span>
                </div>
                <div className="exam-radar-track" style={{ height: "6px", background: "#f3ece0", borderRadius: "999px", overflow: "hidden" }}>
                  <div style={{ width: "48%", height: "100%", background: "#ef4444", borderRadius: "999px" }} />
                </div>
              </div>
            </div>

            {/* Interactive Unit Sprint Checkboxes + Live Readiness */}
            <div style={{ marginBottom: "10px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", fontWeight: 700, marginBottom: "4px", color: "#475569" }}>
                <span>Live Syllabus Checklist Readiness</span>
                <span style={{ color: "#7c3aed", fontWeight: 800 }}>
                  {sprintChecklist.filter((i) => i.done).length}/{sprintChecklist.length} Units ({sprintChecklist.length ? Math.round((sprintChecklist.filter((i) => i.done).length / sprintChecklist.length) * 100) : 0}%)
                </span>
              </div>
              <div style={{ height: "5px", background: "#f3ece0", borderRadius: "999px", overflow: "hidden", marginBottom: "8px" }}>
                <div
                  style={{
                    width: `${sprintChecklist.length ? Math.round((sprintChecklist.filter((i) => i.done).length / sprintChecklist.length) * 100) : 0}%`,
                    height: "100%",
                    background: "linear-gradient(90deg, #8b5cf6, #ec4899)",
                    borderRadius: "999px",
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "10px" }}>
              {sprintChecklist.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleSprintUnit(item.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    padding: "5px 10px",
                    borderRadius: "999px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    border: item.done ? "1px solid #16a34a" : "1px solid #d6cbb8",
                    background: item.done ? "#dcfce7" : "#faf7f0",
                    color: item.done ? "#166534" : "#44403c",
                    cursor: "pointer",
                  }}
                >
                  <CheckCircle2 size={12} color={item.done ? "#16a34a" : "#78716c"} />
                  <span style={{ textDecoration: item.done ? "line-through" : "none" }}>{item.label}</span>
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const label = newSprintTopic.trim();
                if (!label) return;
                setSprintChecklist((prev) => [...prev, { id: `unit-${Date.now().toString(36)}`, label, done: false }]);
                setNewSprintTopic("");
              }}
              style={{ display: "flex", gap: "6px", marginBottom: "12px" }}
            >
              <input
                type="text"
                placeholder="+ Add syllabus topic (e.g. DBMS B-Trees)"
                value={newSprintTopic}
                onChange={(e) => setNewSprintTopic(e.target.value)}
                style={{
                  flex: 1,
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #d6cbb8",
                  background: "#ffffff",
                  fontSize: "0.74rem",
                  color: "#1c1917",
                }}
              />
              <button
                type="submit"
                style={{
                  padding: "6px 12px",
                  borderRadius: "8px",
                  border: "none",
                  background: "#4f46e5",
                  color: "#ffffff",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Add
              </button>
            </form>

            <button
              type="button"
              className="btn-download-3d"
              onClick={onBrowseMaterials}
              style={{
                width: "100%",
                padding: "10px 16px",
                fontSize: "0.82rem",
                justifyContent: "center",
                background: "linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)",
              }}
            >
              <span>🚀 1-Click Revise Computer Networks</span>
            </button>
          </div>

          {/* WIDGET 2: POMODORO SPRINT + SOFT RAIN AUDIO (Sticky Sun Card) */}
          <div
            className="command-center-card pomodoro-widget arcade-sticky-sun"
            style={{
              background: "#fef3c7",
              borderRadius: "26px",
              border: "1.5px solid #fde68a",
              padding: "22px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                <span
                  style={{
                    background: "rgba(255,255,255,0.82)",
                    border: "1px solid rgba(180, 83, 9, 0.25)",
                    color: "#92400e",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    padding: "3px 10px",
                    borderRadius: "999px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <Timer size={13} color="#b45309" />
                  <span>CAMPUS FOCUS POD (+30 XP)</span>
                </span>

                <span className="pomo-peers-badge" style={{ fontSize: "0.72rem", fontWeight: 700, color: "#065f46", background: "#dcfce7", padding: "2px 8px", borderRadius: "999px" }}>
                  🟢 38 Studying Now
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "14px", margin: "12px 0", flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                  <div style={{ position: "relative", width: "80px", height: "80px", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <svg width="80" height="80" viewBox="0 0 84 84" style={{ transform: "rotate(-90deg)" }}>
                      <circle className="pomo-ring-track" cx="42" cy="42" r="36" stroke="rgba(146,64,14,0.18)" strokeWidth="5" fill="none" />
                      <circle
                        cx="42"
                        cy="42"
                        r="36"
                        stroke={isPomoRunning ? "#059669" : "#b45309"}
                        strokeWidth="5"
                        fill="none"
                        strokeDasharray={226.19}
                        strokeDashoffset={226.19 - (Math.max(0, Math.min(100, (((pomoMode === "focus" ? 25 * 60 : 5 * 60) - pomoSeconds) / (pomoMode === "focus" ? 25 * 60 : 5 * 60)) * 100)) / 100) * 226.19}
                        strokeLinecap="round"
                        style={{ transition: "stroke-dashoffset 0.5s ease" }}
                      />
                    </svg>
                    <div style={{ position: "absolute", textAlign: "center" }}>
                      <div className="pomo-time-text" style={{ fontSize: "1.02rem", fontWeight: 900, color: "#451a03", fontFamily: "monospace", lineHeight: 1 }}>
                        {formatTime(pomoSeconds)}
                      </div>
                      <div className="pomo-status-text" style={{ fontSize: "0.58rem", color: isPomoRunning ? "#059669" : "#78350f", fontWeight: 800, marginTop: "2px" }}>
                        {isPomoRunning ? "LIVE ⚡" : "READY"}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="pomo-title-text" style={{ fontSize: "0.94rem", fontWeight: 800, color: "#451a03" }}>
                      {pomoMode === "focus" ? "🎯 Deep Focus Sprint" : "☕ Break Time"}
                    </div>
                    <div className="pomo-sub-text" style={{ fontSize: "0.72rem", color: "#78350f", fontWeight: 600, marginTop: "2px" }}>
                      {isPomoRunning ? "0 tab distraction active" : "Complete sprint for +30 XP"}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    type="button"
                    onClick={togglePomodoro}
                    className="btn-download-3d"
                    style={{
                      padding: "9px 15px",
                      fontSize: "0.84rem",
                      background: isPomoRunning ? "#dc2626" : "#3b4cca",
                    }}
                  >
                    {isPomoRunning ? <Pause size={15} /> : <Play size={15} />}
                    <span>{isPomoRunning ? "Pause" : "Start"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={resetPomodoro}
                    title="Reset Timer"
                    className="pomo-reset-btn"
                    style={{
                      width: "36px",
                      height: "36px",
                      borderRadius: "12px",
                      background: "rgba(255,255,255,0.75)",
                      border: "1.5px solid #f59e0b",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <RotateCcw size={15} color="#78350f" />
                  </button>
                </div>
              </div>
            </div>

            <div
              className="pomo-ambient-box"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "9px 12px",
                background: "rgba(255,255,255,0.72)",
                borderRadius: "14px",
                border: "1px solid rgba(180, 83, 9, 0.22)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                {isAmbientSoundOn ? <Volume2 size={16} color="#0284c7" /> : <VolumeX size={16} color="#78716c" />}
                <div>
                  <div className="pomo-ambient-title" style={{ fontSize: "0.76rem", fontWeight: 800, color: "#1c1917" }}>
                    🎧 Soft Rain Focus Audio
                  </div>
                  <div className="pomo-ambient-sub" style={{ fontSize: "0.66rem", color: "#57534e" }}>
                    100% Offline • 0 KB Data
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={toggleAmbientSound}
                className={`pomo-ambient-toggle-btn ${isAmbientSoundOn ? "active" : ""}`}
                style={{
                  padding: "5px 12px",
                  borderRadius: "999px",
                  fontSize: "0.74rem",
                  fontWeight: 800,
                  background: isAmbientSoundOn ? "#0284c7" : "#ffffff",
                  color: isAmbientSoundOn ? "#ffffff" : "#44403c",
                  border: "1px solid rgba(28, 25, 23, 0.16)",
                  cursor: "pointer",
                }}
              >
                {isAmbientSoundOn ? "Sound On" : "Turn On"}
              </button>
            </div>
          </div>
        </div>

        {/* ROW 4: DAILY PYQ CHALLENGE + DOUBT DESTROYER SPLIT PANEL */}
        <div
          className="command-center-card potd-widget arcade-paper-card"
          style={{
            background: "#fffdf8",
            borderRadius: "28px",
            border: "1.5px solid #e5dccb",
            padding: "24px",
            marginBottom: "18px",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "22px" }}>
            {/* Left: Multi-Question PYQ */}
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
                <span
                  style={{
                    background: "#fef3c7",
                    border: "1px solid #f59e0b",
                    color: "#92400e",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    padding: "4px 10px",
                    borderRadius: "999px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <Brain size={13} color="#d97706" />
                  <span>{currentPotd.tag}</span>
                </span>

                <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span
                    style={{
                      fontSize: "0.72rem",
                      fontWeight: 900,
                      color: potdAnswered ? "#166534" : "#b45309",
                      background: potdAnswered ? "#dcfce7" : "#fef3c7",
                      padding: "3px 10px",
                      borderRadius: "999px",
                    }}
                  >
                    {potdAnswered ? "✅ +50 XP Claimed" : "🎁 +50 XP"}
                  </span>
                  <button
                    type="button"
                    className="arcade-potd-nav-btn"
                    onClick={() => switchPotd(-1)}
                    style={{ width: "26px", height: "26px", borderRadius: "50%", border: "1px solid #d6cbb8", background: "#faf7f0", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                    title="Previous PYQ"
                    aria-label="Previous PYQ"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="arcade-potd-nav-btn"
                    onClick={() => switchPotd(1)}
                    style={{ width: "26px", height: "26px", borderRadius: "50%", border: "1px solid #d6cbb8", background: "#faf7f0", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                    title="Next PYQ"
                    aria-label="Next PYQ"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              <h3 className="font-arcade-display" style={{ fontSize: "1.22rem", fontWeight: 800, color: "#1c1917", margin: "0 0 14px", lineHeight: 1.3 }}>
                {currentPotd.prefix}
                <span className="mark-highlight">{currentPotd.highlight}</span>
                {currentPotd.suffix}
              </h3>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px", marginBottom: "12px" }}>
                {currentPotd.options.map((opt) => {
                  const isSelected = potdSelected === opt.id;
                  const showCorrect = potdAnswered && opt.correct;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectPotdOption(opt)}
                      disabled={potdAnswered}
                      className={`potd-option-btn ${showCorrect ? "is-correct" : isSelected && !opt.correct ? "is-wrong" : ""}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 13px",
                        borderRadius: "14px",
                        background: showCorrect ? "#dcfce7" : isSelected && !opt.correct ? "#ffe4e6" : "#faf7f0",
                        border: showCorrect ? "2px solid #16a34a" : isSelected && !opt.correct ? "2px solid #dc2626" : "1.5px solid #e5dccb",
                        color: "#1c1917",
                        fontSize: "0.84rem",
                        fontWeight: 700,
                        cursor: potdAnswered ? "default" : "pointer",
                        textAlign: "left",
                      }}
                    >
                      <span
                        style={{
                          width: "26px",
                          height: "26px",
                          borderRadius: "50%",
                          background: showCorrect ? "#16a34a" : "#f3ece0",
                          color: showCorrect ? "#ffffff" : "#3b4cca",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "0.75rem",
                          fontWeight: 900,
                          flexShrink: 0,
                        }}
                      >
                        {showCorrect ? <Check size={14} /> : opt.id}
                      </span>
                      <span style={{ flex: 1 }}>{opt.text}</span>
                    </button>
                  );
                })}
              </div>

              {potdAnswered && (
                <div className="arcade-potd-explanation" style={{ background: "#dcfce7", border: "1px solid #86efac", borderRadius: "12px", padding: "10px 12px", fontSize: "0.8rem", color: "#14532d", fontWeight: 600, display: "flex", gap: "8px", alignItems: "flex-start" }}>
                  <CheckCircle2 size={16} color="#16a34a" style={{ flexShrink: 0, marginTop: "2px" }} />
                  <span>{currentPotd.explanation}</span>
                </div>
              )}

              {potdShowHint && !potdAnswered && (
                <div className="arcade-potd-hint" style={{ background: "#fef3c7", border: "1px solid #fde68a", borderRadius: "12px", padding: "10px 12px", fontSize: "0.8rem", color: "#92400e", fontWeight: 600, display: "flex", gap: "8px", alignItems: "center" }}>
                  <AlertCircle size={15} color="#d97706" />
                  <span>{currentPotd.hint}</span>
                </div>
              )}
            </div>

            {/* Right: Doubt Destroyer AI Helper Box (Sticky Sky Card) */}
            <div className="arcade-sticky-sky" style={{ borderRadius: "22px", background: "#e0f2fe", border: "1.5px solid #bae6fd", padding: "18px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
                <span style={{ width: "36px", height: "36px", borderRadius: "10px", background: "#3b4cca", color: "#ffffff", display: "inline-flex", alignItems: "center", justifyContent: "center", transform: "rotate(-3deg)" }}>
                  <Bot size={19} />
                </span>
                <div>
                  <h4 className="font-arcade-display" style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800, color: "#0f172a" }}>
                    Doubt Destroyer AI
                  </h4>
                  <span style={{ fontSize: "0.66rem", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", color: "#0369a1" }}>
                    0ms Edge AI Tutor &amp; Hinglish Tricks
                  </span>
                </div>
              </div>

              <form onSubmit={handleAiPromptSubmit} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <input
                  type="text"
                  value={aiPromptText}
                  onChange={(e) => setAiPromptText(e.target.value)}
                  placeholder="Ask anything: Banker's Algo, OSI Layers, BCNF..."
                  style={{
                    width: "100%",
                    borderRadius: "14px",
                    border: "1.5px solid #7dd3fc",
                    background: "#ffffff",
                    padding: "10px 12px",
                    fontSize: "0.86rem",
                    color: "#0f172a",
                    outline: "none",
                  }}
                />
                <button
                  type="submit"
                  className="btn-download-3d"
                  style={{
                    padding: "9px 14px",
                    fontSize: "0.82rem",
                    justifyContent: "center",
                    background: "linear-gradient(135deg, #3b4cca 0%, #0284c7 100%)",
                  }}
                >
                  <Sparkles size={14} />
                  <span>Ask Full AI Study Pod</span>
                </button>
              </form>

              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "8px" }}>
                <button
                  type="button"
                  className="arcade-hand"
                  onClick={() =>
                    triggerInstantTrick(
                      "ACID properties Hinglish trick",
                      'Trick: "A-C-I-D" — Atomicity (Pura ya zero), Consistency (Valid rules), Isolation (Zero takraav), Durability (Crash-proof commit).'
                    )
                  }
                  style={{ background: "none", border: "none", padding: 0, fontSize: "1.05rem", color: "#3b4cca", cursor: "pointer" }}
                >
                  Try: ACID trick →
                </button>
                <button
                  type="button"
                  className="arcade-hand"
                  onClick={() =>
                    triggerInstantTrick(
                      "Banker's Algorithm trick",
                      'Trick: Need = Max - Allocation. Har step me check karo Available >= Need, process run karo aur Allocation resources pool me wapas add karo!'
                    )
                  }
                  style={{ background: "none", border: "none", padding: 0, fontSize: "1.05rem", color: "#0369a1", cursor: "pointer" }}
                >
                  Banker&apos;s trick →
                </button>
              </div>

              {quickTrickReply && (
                <div className="arcade-trick-reply" style={{ marginTop: "8px", padding: "8px 10px", borderRadius: "10px", background: "rgba(255,255,255,0.85)", fontSize: "0.76rem", color: "#0f172a", lineHeight: 1.45 }}>
                  {quickTrickReply}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Academic Quick Bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", padding: "4px 6px" }}>
          <div className="arcade-bottom-caption" style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.86rem", fontWeight: 700, color: "#44403c" }}>
            <Layers size={16} color="#3b4cca" />
            <span>Academic Vault Library: All Semester Notes, PYQs &amp; Interactive PDFs</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {telegramEnabled && (
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="telegram-command-pill-3d"
                onClick={() => playSuccess()}
                title={`Join Us (${telegramHandle})`}
              >
                <TelegramPaperPlane3D size={15} />
                <span>Join Us • {telegramHandle}</span>
                <ArrowUpRight size={13} strokeWidth={2.4} />
              </a>
            )}
            <button
              type="button"
              className="arcade-upload-chip-btn"
              onClick={onOpenUpload}
              style={{
                background: "#fffdf8",
                border: "1.5px solid #e5dccb",
                color: "#1c1917",
                padding: "6px 14px",
                borderRadius: "999px",
                fontSize: "0.78rem",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              + Upload Class Notes
            </button>
          </div>
        </div>

        {/* 🎓 Compact Apple-Fitness Exam Countdown + Circular Daily Goal Ring + Smart Timetable Detector */}
        <div
          className="command-center-card"
          style={{
            marginTop: "14px",
            padding: "16px 18px",
            borderRadius: "20px",
            background: "#ffffff",
            border: "1px solid #e2e8f0",
            color: "#0f172a",
            boxShadow: "0 10px 28px rgba(15, 23, 42, 0.08)",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: "16px",
            alignItems: "center",
          }}
        >
          {/* Left: Circular Daily Goal Ring + Exam Countdown */}
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            {(() => {
              const pct = Math.min(100, Math.round((dailyNotesDone / Math.max(1, dailyGoalTarget)) * 100));
              const r = 28;
              const circ = 2 * Math.PI * r;
              const offset = circ - (pct / 100) * circ;
              return (
                <div style={{ position: "relative", width: "70px", height: "70px", flexShrink: 0 }}>
                  <svg width="70" height="70" viewBox="0 0 70 70" style={{ transform: "rotate(-90deg)" }}>
                    <circle cx="35" cy="35" r={r} fill="none" stroke="#e2e8f0" strokeWidth="7" />
                    <circle
                      cx="35"
                      cy="35"
                      r={r}
                      fill="none"
                      stroke="#0284c7"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={circ}
                      strokeDashoffset={offset}
                      style={{ transition: "stroke-dashoffset 0.4s ease" }}
                    />
                  </svg>
                  <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.78rem", fontWeight: 900, color: "#0284c7" }}>
                    {pct}%
                  </div>
                </div>
              );
            })()}
            <div style={{ flex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.9rem", fontWeight: 800, color: "#0f172a" }}>
                  🎓 Exam in {examDaysRemaining} {examDaysRemaining === 1 ? "Day" : "Days"}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingExamDate((v) => !v)}
                  style={{
                    padding: "2px 8px",
                    borderRadius: "6px",
                    border: "1px solid #c7d2fe",
                    background: "#eef2ff",
                    color: "#4338ca",
                    fontSize: "0.68rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {editingExamDate ? "Done" : "Edit Date"}
                </button>
              </div>
              {editingExamDate && (
                <div style={{ display: "flex", gap: "6px", marginTop: "6px", alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    type="date"
                    value={examTargetDate}
                    onChange={(e) => setExamTargetDate(e.target.value)}
                    style={{ padding: "3px 6px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#f8fafc", color: "#0f172a", fontSize: "0.72rem" }}
                  />
                  <label style={{ fontSize: "0.68rem", color: "#475569", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                    Target:
                    <input
                      type="number"
                      min="1"
                      max="20"
                      value={dailyGoalTarget}
                      onChange={(e) => setDailyGoalTarget(Math.max(1, parseInt(e.target.value || "1", 10)))}
                      style={{ width: "42px", padding: "2px 5px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#f8fafc", color: "#0f172a", fontSize: "0.72rem" }}
                    />
                  </label>
                </div>
              )}
              <div style={{ fontSize: "0.74rem", color: "#475569", fontWeight: 600, marginTop: "4px" }}>
                {dailyNotesDone}/{dailyGoalTarget} Notes Goal Today • Streak: {streakCount}d 🔥
              </div>
              <div style={{ display: "flex", gap: "6px", marginTop: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => setDailyNotesDone((n) => n + 1)}
                  style={{ padding: "4px 10px", borderRadius: "8px", border: "none", background: "#10b981", color: "#ffffff", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer" }}
                >
                  +1 Note Done
                </button>
                <button
                  type="button"
                  onClick={onOpenSwipeToRevise}
                  style={{ padding: "4px 10px", borderRadius: "8px", border: "1px solid #fcd34d", background: "#fffbeb", color: "#b45309", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer" }}
                >
                  ▶ Practice Flashcards
                </button>
              </div>
            </div>
          </div>

          {/* Right: Paste / Type / Upload Exam Timetable -> Auto-Detect Subjects & Open Notes */}
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "0.76rem", fontWeight: 800, color: "#1e293b" }}>
                📅 Paste / Upload Timetable → Auto-Match Notes
              </span>
              <label
                style={{
                  padding: "3px 8px",
                  borderRadius: "6px",
                  border: "1px solid #ddd6fe",
                  background: "#f5f3ff",
                  color: "#6d28d9",
                  fontSize: "0.68rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Upload File
                <input
                  type="file"
                  accept="*/*"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file || file.size > 10 * 1024 * 1024) return;
                    const isImage =
                      /^image\//i.test(file.type) ||
                      /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);
                    if (isImage) {
                      try {
                        setTimetableOcrStatus("🔍 Reading date-sheet photo...");
                        const imgUrl = URL.createObjectURL(file);
                        const img = await new Promise((resolve, reject) => {
                          const im = new Image();
                          im.onload = () => resolve(im);
                          im.onerror = reject;
                          im.src = imgUrl;
                        });
                        const maxDim = 1600;
                        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
                        const canvas = document.createElement("canvas");
                        canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
                        canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
                        const ctx = canvas.getContext("2d");
                        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                        URL.revokeObjectURL(imgUrl);

                        const { recognizeCanvasText } = await import("../utils/clientOcr");
                        const recognized = await recognizeCanvasText(canvas, (pct) => {
                          setTimetableOcrStatus(`🔍 Reading date-sheet photo (${Math.round((pct || 0) * 100)}%)...`);
                        });
                        const cleanText = String(recognized || "").trim();
                        setTimetableText(cleanText || file.name);
                        setTimetableOcrStatus(cleanText ? "✅ Date-sheet photo scanned!" : "⚠️ No readable text found in photo.");
                        setTimeout(() => setTimetableOcrStatus(""), 3500);
                      } catch (_) {
                        setTimetableOcrStatus("⚠️ Photo OCR failed — try pasting text.");
                        setTimeout(() => setTimetableOcrStatus(""), 3500);
                      }
                      return;
                    }

                    const isTextLike =
                      /^text\//i.test(file.type) ||
                      /\.(txt|csv|md|json|log|tsv|xml|html?)$/i.test(file.name);
                    const reader = new FileReader();
                    reader.onload = () => {
                      const raw = String(reader.result || "");
                      if (isTextLike) {
                        setTimetableText(raw);
                      } else {
                        const readable = raw
                          .replace(/[^\x20-\x7E\r\n]+/g, " ")
                          .replace(/\s+/g, " ")
                          .trim()
                          .slice(0, 2000);
                        setTimetableText(`${file.name}${readable ? `\n${readable}` : ""}`);
                      }
                    };
                    reader.readAsText(file);
                  }}
                />
              </label>
            </div>
            {timetableOcrStatus && (
              <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#4f46e5" }}>
                {timetableOcrStatus}
              </div>
            )}
            <textarea
              rows={2}
              placeholder="Paste/Type timetable (e.g. 15 Dec: DBMS, 17 Dec: Operating Systems, 20 Dec: CN)..."
              value={timetableText}
              onChange={(e) => setTimetableText(e.target.value)}
              style={{
                width: "100%",
                padding: "7px 10px",
                borderRadius: "10px",
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                color: "#0f172a",
                fontSize: "0.74rem",
                boxSizing: "border-box",
              }}
            />
            {detectedTimetableSubjects.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
                {detectedTimetableSubjects.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => {
                      window.dispatchEvent(new CustomEvent("fsm:filter-subject", { detail: { subject: sub } }));
                    }}
                    title={`Click to filter & view ${sub} notes`}
                    style={{
                      padding: "3px 9px",
                      borderRadius: "999px",
                      border: "1px solid #bae6fd",
                      background: "#f0f9ff",
                      color: "#0369a1",
                      fontSize: "0.7rem",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    📚 {sub} → Notes
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
