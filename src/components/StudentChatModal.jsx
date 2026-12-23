import React, { useState, useEffect, useRef, useMemo } from "react";
import { X, Send, Paperclip, Smile, Shield, Crown, Lock, Globe, Plus, Key, Users, Trash2, Edit2, Copy, Check, FileText, ExternalLink, Megaphone, RefreshCw, LogOut, Download, Eye, MoreVertical, CheckCircle, ArrowLeft, Share2, Mic, Volume2, VolumeX, CornerUpLeft, Play, Pause, BookOpen, ShieldOff, UserX, UserCheck, Camera, Search, Clock } from "lucide-react";
import { api, getAuthToken, setAuthToken } from "../api";
import { BACKEND_CLUSTER_URLS } from "../config/clientConfig";
import { formatFileSize } from "../utils/formatUtils";
import { wipeAllDeviceOfflineStorage } from "../utils/offlineQueue";
import { playChatSound } from "../utils/soundEffects";

// Deterministic vibrant color for student names (Modern Messenger style)
const getUsernameColor = (userId, name) => {
  const colors = [
    "#38bdf8", // Sky
    "#34d399", // Emerald
    "#f472b6", // Pink
    "#fbbf24", // Amber
    "#a78bfa", // Purple
    "#fb923c", // Orange
    "#4ade80", // Green
    "#22d3ee", // Cyan
    "#e879f9", // Fuchsia
  ];
  const str = String(userId || name || "student");
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
};

// Format message timestamp (e.g. "10:45 AM")
const formatMessageTime = (dateStr) => {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch (_) {
    return "";
  }
};

// Format date separator label (e.g. "Today", "Yesterday", or "Oct 17, 2026")
const formatDateSeparator = (dateStr) => {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    if (d.toDateString() === today.toDateString()) {
      return "Today";
    }
    if (d.toDateString() === yesterday.toDateString()) {
      return "Yesterday";
    }
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  } catch (_) {
    return "";
  }
};

// Popular Emojis for quick reactions and picker
const POPULAR_EMOJIS = [
  "❤️", "😂", "🔥", "👍", "😍", "😊", "🙌", "👏",
  "📚", "💡", "🚀", "🎓", "✨", "💯", "🎯", "⚡",
  "🙏", "🧠", "📖", "📝", "💻", "🎉", "😎", "🤝",
  "🤔", "😅", "😭", "🥳", "👌", "💪", "✅", "📌"
];

// 🎵 Synthesize Web Audio API sound effects (Shared singleton, 0ms latency)
const playChime = playChatSound;

// 🎙️ Sleek Audio Waveform Message Player (Instagram / WhatsApp Voice Note)
function AudioMessagePlayer({ fileUrl, duration, isMine }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const audioRef = useRef(null);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime);
    }
  };

  const handleEnded = () => {
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const formatSecs = (sec) => {
    const sInt = Math.floor(sec || 0);
    const m = Math.floor(sInt / 60);
    const s = sInt % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const totalDuration = duration || (audioRef.current?.duration ? Math.round(audioRef.current.duration) : 0);
  const progressPercent = totalDuration > 0 ? (currentTime / totalDuration) * 100 : 0;

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: "220px", maxWidth: "100%", padding: "4px 0" }}>
      <audio
        ref={audioRef}
        src={fileUrl}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
        preload="metadata"
      />
      <button
        type="button"
        onClick={togglePlay}
        style={{
          width: "38px",
          height: "38px",
          borderRadius: "50%",
          background: isMine ? "#ffffff" : "linear-gradient(135deg, #0284c7, #4f46e5)",
          color: isMine ? "#0284c7" : "#ffffff",
          border: "none",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          flexShrink: 0,
          boxShadow: isMine ? "0 2px 8px rgba(0,0,0,0.18)" : "0 4px 12px rgba(2, 132, 199, 0.35)",
        }}
        title={isPlaying ? "Pause Voice Note" : "Play Voice Note"}
      >
        {isPlaying ? <Pause size={17} /> : <Play size={17} style={{ marginLeft: "2px" }} />}
      </button>

      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "5px" }}>
        {/* Waveform representation */}
        <div style={{ display: "flex", alignItems: "center", gap: "2px", height: "20px" }}>
          {[40, 70, 30, 90, 50, 80, 45, 100, 60, 35, 75, 55, 95, 40, 65, 85, 30, 70].map((h, i) => {
            const barProgress = (i / 18) * 100;
            const isFilled = progressPercent >= barProgress;
            return (
              <span
                key={i}
                style={{
                  flex: 1,
                  height: `${h}%`,
                  borderRadius: "2px",
                  background: isFilled
                    ? (isMine ? "#ffffff" : "#2563eb")
                    : (isMine ? "rgba(255,255,255,0.35)" : "rgba(15, 23, 42, 0.14)"),
                  transition: "background 0.1s ease",
                }}
              />
            );
          })}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.68rem", color: isMine ? "rgba(255,255,255,0.85)" : "#64748b", fontWeight: 600 }}>
          <span>{formatSecs(currentTime)}</span>
          <span>{totalDuration ? formatSecs(totalDuration) : "0:00"}</span>
        </div>
      </div>
    </div>
  );
}

// 📚 Interactive Note Card Bubble (Direct Vault Preview inside Chat)
function NoteChatCard({ noteData, onPreviewNote, isMine }) {
  if (!noteData) return null;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        background: isMine ? "rgba(0,0,0,0.25)" : "rgba(15,23,42,0.7)",
        border: isMine ? "1px solid rgba(255,255,255,0.2)" : "1px solid rgba(255,255,255,0.1)",
        borderRadius: "14px",
        padding: "12px",
        minWidth: "240px",
        maxWidth: "320px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <div
          style={{
            width: "36px",
            height: "36px",
            borderRadius: "10px",
            background: "linear-gradient(135deg, #6366f1 0%, #06b6d4 100%)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            boxShadow: "0 3px 10px rgba(99,102,241,0.3)",
          }}
        >
          <BookOpen size={18} color="#fff" />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: "0.72rem", color: isMine ? "rgba(255,255,255,0.85)" : "var(--accent-cyan)", fontWeight: 700, textTransform: "uppercase" }}>
            {noteData.subject || "Academic Note"} • {noteData.year || "All Sem"}
          </div>
          <div style={{ fontSize: "0.88rem", fontWeight: 800, color: "#fff", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={noteData.title}>
            {noteData.title}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.7rem", color: isMine ? "rgba(255,255,255,0.75)" : "var(--text-dim)" }}>
        <span>{formatFileSize(noteData.fileSize || 1048576)} • Verified Vault</span>
        {noteData.branch && <span>{noteData.branch}</span>}
      </div>

      <button
        type="button"
        onClick={() => onPreviewNote?.(noteData)}
        style={{
          marginTop: "4px",
          padding: "7px 12px",
          borderRadius: "8px",
          background: isMine ? "#ffffff" : "linear-gradient(135deg, #06b6d4 0%, #3b82f6 100%)",
          color: isMine ? "#0369a1" : "#ffffff",
          border: "none",
          fontWeight: 700,
          fontSize: "0.78rem",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "6px",
          cursor: "pointer",
          boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
        }}
      >
        <Eye size={13} />
        <span>Open in PDF Reader</span>
      </button>
    </div>
  );
}

export default function StudentChatModal({
  isOpen,
  onClose,
  currentUser,
  onPreviewNote,
  onOpenAuth,
}) {
  const [activeTab, setActiveTab] = useState("public"); // "public" | "private" | "create_join"
  const [currentRoom, setCurrentRoom] = useState({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
  const [rooms, setRooms] = useState([]);
  const [messages, setMessages] = useState([]);
  const [messageText, setMessageText] = useState("");
  const [onlineCount, setOnlineCount] = useState(1);
  const [typingUsers, setTypingUsers] = useState(new Set());
  const [uploadingFile, setUploadingFile] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [blockedUserIds, setBlockedUserIds] = useState(new Set());
  const [showBlockedModal, setShowBlockedModal] = useState(false);
  const [blockedStudentsList, setBlockedStudentsList] = useState([]);
  const [loadingBlockedList, setLoadingBlockedList] = useState(false);
  const [roomParticipants, setRoomParticipants] = useState([]);
  const [mentionQuery, setMentionQuery] = useState("");
  const [showMentionDropdown, setShowMentionDropdown] = useState(false);
  const [isIdleTimeout, setIsIdleTimeout] = useState(false);

  // Sound Chimes (persisted in localStorage)
  const [soundEnabled, setSoundEnabled] = useState(() => {
    return localStorage.getItem("study_chat_mute") !== "true";
  });

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem("study_chat_mute", (!next).toString());
      return next;
    });
  };

  // Reply Quoted Message State
  const [replyingTo, setReplyingTo] = useState(null);

  // Student Chat Identity & DP State (Stored in Turso Edge Cloud)
  const [chatProfile, setChatProfile] = useState({
    chatUsername: currentUser?.username || "",
    avatarUrl: currentUser?.photoUrl || currentUser?.avatar || "",
    avatarHistory: [],
  });
  const [showChatProfileModal, setShowChatProfileModal] = useState(false);
  const [editingUsername, setEditingUsername] = useState("");
  const [avatarPreview, setAvatarPreview] = useState("");
  const [avatarFile, setAvatarFile] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState(null);
  const profileFileInputRef = useRef(null);

  // Student Profile Mini Popup State
  const [viewingProfile, setViewingProfile] = useState(null);

  // Floating Heart Animation State (msg.id)
  const [floatingHeartMsgId, setFloatingHeartMsgId] = useState(null);

  // Audio Voice Recording State
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);

  // Mobile Keyboard Viewport Offset
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  // Quick Emoji Tray Toggle
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  // Active hover/tap message id for reaction bar & context menu
  const [activeMessageActionId, setActiveMessageActionId] = useState(null);
  const [messageContextMenuId, setMessageContextMenuId] = useState(null);

  // Live Student Search in Blocked Directory Modal
  const [studentSearchQuery, setStudentSearchQuery] = useState("");
  const [studentSearchResults, setStudentSearchResults] = useState([]);
  const [searchingStudents, setSearchingStudents] = useState(false);

  // Pinned Notice
  const [chatNotice, setChatNotice] = useState({ text: "", updatedBy: "Admin" });
  const [isEditingNotice, setIsEditingNotice] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState("");

  // Edit Message State
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editText, setEditText] = useState("");

  // Create / Join Private Room State
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomSecret, setNewRoomSecret] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [createSuccess, setCreateSuccess] = useState("");
  const [authError, setAuthError] = useState(null);

  // Share Private Chat Modal State
  const [shareRoomModal, setShareRoomModal] = useState(null);
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [copiedShareCode, setCopiedShareCode] = useState(false);

  // Rename Private Chat Modal State
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameTargetRoom, setRenameTargetRoom] = useState(null);
  const [newRoomNameInput, setNewRoomNameInput] = useState("");
  const [renameLoading, setRenameLoading] = useState(false);

  // Group Members & Admin Controls Modal State (WhatsApp-style Add/Remove/Reset)
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [membersTargetRoom, setMembersTargetRoom] = useState(null);
  const [roomMembersList, setRoomMembersList] = useState([]);
  const [roomBannedList, setRoomBannedList] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [addMemberInput, setAddMemberInput] = useState("");
  const [addMemberLoading, setAddMemberLoading] = useState(false);
  const [resetLinkLoading, setResetLinkLoading] = useState(false);

  // Auto-fill invite code if URL parameter present
  useEffect(() => {
    if (!isOpen) return;
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get("code") || params.get("chat_join");
    if (codeParam && codeParam.trim()) {
      setJoinCode(codeParam.trim().toUpperCase());
      setActiveTab("create_join");
    }
  }, [isOpen]);

  // Image Lightbox Viewer
  const [lightboxUrl, setLightboxUrl] = useState(null);

  // 📚 Share Note Destination Modal State
  const [shareNoteModal, setShareNoteModal] = useState(null);
  const [shareTargetRoomId, setShareTargetRoomId] = useState("public");
  const [shareCustomText, setShareCustomText] = useState("");

  // WebSocket Ref
  const wsRef = useRef(null);
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const textInputRef = useRef(null);

  const isAdmin = Boolean(
    currentUser?.isMainAdmin ||
    currentUser?.isAdmin ||
    currentUser?.role === "admin" ||
    currentUser?.role === "half_admin" ||
    currentUser?.role === "sub_admin" ||
    currentUser?.role === "moderator" ||
    (Array.isArray(currentUser?.permissions) && (
      currentUser.permissions.includes("all") ||
      currentUser.permissions.includes("manage_chat") ||
      currentUser.permissions.includes("delete_records") ||
      currentUser.permissions.includes("manage_users")
    ))
  );

  const isUserBlocked = (uid) => Boolean(uid && (blockedUserIds instanceof Set ? blockedUserIds.has(uid) : false));

  // Scroll to bottom
  const scrollToBottom = (behavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  // Fetch Rooms & Initial State
  const loadRoomsAndNotice = async () => {
    if (!currentUser) return;
    try {
      const res = await api.getChatRooms();
      if (res && res.success) {
        setRooms(res.rooms || []);
        if (res.notice) {
          setChatNotice(res.notice);
          setNoticeDraft(res.notice.text || "");
        }
        if (res.isBlocked !== undefined) setIsBlocked(Boolean(res.isBlocked));
        if (res.blockedUserIds && Array.isArray(res.blockedUserIds)) {
          setBlockedUserIds(new Set(res.blockedUserIds));
        }
      }
      api.getChatProfile().then((pRes) => {
        if (pRes && pRes.success && pRes.profile) {
          setChatProfile(pRes.profile);
          setEditingUsername(pRes.profile.chatUsername || "");
          setAvatarPreview(pRes.profile.avatarUrl || "");
        }
      }).catch(() => {});
    } catch (err) {
      console.warn("[CHAT] Rooms load error:", err.message);
    }
  };

  const [wsReconnectNonce, setWsReconnectNonce] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);

  // Connect WebSocket (Same-Origin Pages WS Proxy -> Direct Render Cluster Failover + Auto-Reconnect + REST History Sync)
  useEffect(() => {
    if (!isOpen || !currentUser) return;

    loadRoomsAndNotice();

    // Immediately hydrate messages via REST so chat is NEVER blank while WebSocket connects!
    const initRoomId = currentRoomRef.current?.id || currentRoom?.id || "public";
    api.getChatMessages(initRoomId)
      .then((res) => {
        if (res && res.success && Array.isArray(res.messages)) {
          setMessages((prev) => (prev.length >= res.messages.length ? prev : res.messages));
          setTimeout(() => scrollToBottom("auto"), 80);
        }
      })
      .catch(() => {});

    let isCancelled = false;
    let ws = null;
    let reconnectTimer = null;
    let pingTimer = null;
    let reconnectAttempts = 0;

    const buildWsCandidates = (token) => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = window.location.host;
      const q = `?token=${encodeURIComponent(token || "")}`;
      const list = [`${protocol}//${host}/ws/chat${q}`];
      const cluster = Array.isArray(BACKEND_CLUSTER_URLS) ? BACKEND_CLUSTER_URLS : [];
      for (const origin of cluster) {
        try {
          const u = new URL(origin);
          const wsProto = u.protocol === "https:" ? "wss:" : "ws:";
          const candidate = `${wsProto}//${u.host}/ws/chat${q}`;
          if (!list.includes(candidate)) list.push(candidate);
        } catch (_) {}
      }
      return list;
    };

    const clearTimers = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const establishWebSocket = async (candidateIndex = 0, existingToken = "") => {
      clearTimers();
      let token = existingToken;

      if (!token) {
        // 1. Always attempt to acquire a fresh, ephemeral WebSocket ticket from server for zero-failure connectivity
        try {
          const res = await api.getChatWsToken({
            userId: currentUser?.id,
            email: currentUser?.email,
          });
          if (res?.token) {
            token = res.token;
            setAuthToken(token);
          }
        } catch (wsTokErr) {
          console.warn("[CHAT-WS] Fresh token generation notice:", wsTokErr.message);
        }

        // 2. Fallback to existing stored token if available
        if (!token) {
          token = getAuthToken() || "";
        }
      }

      if (isCancelled) return;

      if (!token && !currentUser) {
        console.warn("[CHAT-WS] No auth token available. Skipping WebSocket connection.");
        setAuthError("Please sign in with your student account to join the live student chat.");
        return;
      }

      setAuthError(null);
      const candidates = buildWsCandidates(token);
      const wsUrl = candidates[candidateIndex % candidates.length];
      let didOpen = false;
      let isAuthRejected = false;

      try {
        ws = new WebSocket(wsUrl);
      } catch (ctorErr) {
        if (candidateIndex + 1 < candidates.length) {
          return establishWebSocket(candidateIndex + 1, token);
        }
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (isCancelled) {
          try { ws.close(); } catch (_) {}
          return;
        }
        didOpen = true;
        reconnectAttempts = 0;
        setWsConnected(true);
        const activeRoom = currentRoomRef.current || currentRoom;
        // Automatically join current room on connect
        ws.send(
          JSON.stringify({
            type: "join_room",
            roomId: activeRoom.id,
            secretCode: activeRoom.secretCode || "",
          })
        );
        // Keepalive JSON ping every 25s (prevents Cloudflare / mobile NAT silent disconnects)
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try { ws.send(JSON.stringify({ type: "ping" })); } catch (_) {}
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "pong" || data.type === "PONG" || data.type === "EDGE_ACK") return;

          if (data.type === "room_joined") {
          setMessages(data.messages || []);
          if (data.room) {
            setOnlineCount(data.room.membersCount || 1);
            if (data.room.participants) {
              setRoomParticipants(data.room.participants);
            }
            if (data.room.createdBy) {
              setCurrentRoom((prev) => ({
                ...prev,
                createdBy: data.room.createdBy,
                creatorName: data.room.creatorName || prev.creatorName,
              }));
            }
          }
          if (data.notice) {
            setChatNotice(data.notice);
            setNoticeDraft(data.notice.text || "");
          }
          // Acknowledge read for unread messages
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "mark_read" }));
          }
          setTimeout(() => scrollToBottom("auto"), 80);
        } else if (data.type === "new_message") {
          setMessages((prev) => {
            if (!data.message) return prev;
            if (prev.some((m) => m && m.id === data.message.id)) return prev;
            return [...prev, data.message];
          });
          if (data.message?.sender?.id !== currentUser?.id) {
            playChime("receive");
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "mark_read" }));
            }
          }
          setTimeout(() => scrollToBottom("smooth"), 50);
        } else if (data.type === "message_reaction") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === data.messageId ? { ...m, reactions: data.reactions } : m
            )
          );
        } else if (data.type === "messages_read") {
          setMessages((prev) =>
            prev.map((m) =>
              data.messageIds?.includes(m.id) ? { ...m, status: "read" } : m
            )
          );
        } else if (data.type === "message_edited") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === data.messageId
                ? { ...m, text: data.newText, isEdited: true, editedAt: data.editedAt }
                : m
            )
          );
        } else if (data.type === "message_deleted") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === data.messageId
                ? { ...m, isDeleted: true, text: data.text, fileUrl: null }
                : m
            )
          );
        } else if (data.type === "user_messages_purged") {
          setMessages((prev) => prev.filter((m) => m.sender?.id !== data.targetUserId));
        } else if (data.type === "presence_update") {
          if (data.membersCount !== undefined) {
            setOnlineCount(data.membersCount);
          }
          if (data.userJoined) {
            setRoomParticipants((prev) => {
              const filtered = prev.filter((u) => u.id !== data.userJoined.id);
              return [...filtered, data.userJoined];
            });
          }
          if (data.userLeft) {
            setRoomParticipants((prev) => prev.filter((u) => u.id !== data.userLeft.id));
          }
        } else if (data.type === "user_profile_updated") {
          if (data.user) {
            if (data.user.id === currentUser?.id) {
              setChatProfile((prev) => ({
                ...prev,
                chatUsername: data.user.username,
                avatarUrl: data.user.photoUrl,
              }));
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.sender?.id === data.user.id
                  ? {
                      ...m,
                      sender: {
                        ...m.sender,
                        username: data.user.username,
                        photoUrl: data.user.photoUrl,
                      },
                    }
                  : m
              )
            );
            setRoomParticipants((prev) =>
              prev.map((p) =>
                p.id === data.user.id
                  ? {
                      ...p,
                      username: data.user.username,
                      photoUrl: data.user.photoUrl,
                    }
                  : p
              )
            );
          }
        } else if (data.type === "session_timeout") {
          setIsIdleTimeout(true);
        } else if (data.type === "notice_updated") {
          setChatNotice(data.notice);
          setNoticeDraft(data.notice.text || "");
        } else if (data.type === "chat_purged") {
          setMessages([]);
        } else if (data.type === "user_typing") {
          setTypingUsers((prev) => {
            const next = new Set(prev);
            next.add(data.user.name);
            return next;
          });
          setTimeout(() => {
            setTypingUsers((prev) => {
              const next = new Set(prev);
              next.delete(data.user.name);
              return next;
            });
          }, 2500);
        } else if (data.type === "room_renamed") {
          setCurrentRoom((prev) => {
            if (prev && prev.id === data.roomId) {
              return { ...prev, name: data.newName };
            }
            return prev;
          });
          setRooms((prev) =>
            (Array.isArray(prev) ? prev : []).map((r) =>
              r && r.id === data.roomId ? { ...r, name: data.newName } : r
            )
          );
        } else if (data.type === "room_closed") {
          alert(`🔒 ${data.message || "This private chat was permanently closed and deleted."}`);
          setRooms((prev) => prev.filter((r) => r.id !== data.roomId));
          if (currentRoom.id === data.roomId) {
            handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
          }
        } else if (data.type === "left_room_success") {
          setRooms((prev) => prev.filter((r) => r.id !== data.roomId));
          if (currentRoom.id === data.roomId) {
            handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
          }
        } else if (data.type === "kicked_from_room") {
          alert(`🚫 ${data.reason || "You were removed from this group by the group admin."}`);
          setRooms((prev) => (Array.isArray(prev) ? prev.filter((r) => r.id !== data.roomId) : []));
          if (currentRoom?.id === data.roomId) {
            handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
          }
        } else if (data.type === "room_link_reset") {
          setCurrentRoom((prev) => {
            if (prev && prev.id === data.roomId) {
              return { ...prev, secretCode: data.newSecretCode };
            }
            return prev;
          });
          setRooms((prev) =>
            (Array.isArray(prev) ? prev : []).map((r) =>
              r && r.id === data.roomId ? { ...r, secretCode: data.newSecretCode } : r
            )
          );
          setShareRoomModal((prev) => {
            if (prev && prev.id === data.roomId) {
              return { ...prev, secretCode: data.newSecretCode };
            }
            return prev;
          });
          setMembersTargetRoom((prev) => {
            if (prev && prev.id === data.roomId) {
              return { ...prev, secretCode: data.newSecretCode };
            }
            return prev;
          });
        } else if (data.type === "remote_storage_wipe" || data.type === "remote_storage_wipe_all") {
          try {
            wipeAllDeviceOfflineStorage().then(() => {
              if (data.epoch) {
                localStorage.setItem("fsm_device_cache_epoch", String(data.epoch));
              }
              console.log("[STORAGE] 🧹 Executed remote storage reset from administrator via WebSocket.");
            }).catch(() => {});
          } catch (_) {}
        } else if (data.type === "blocked_status_update") {
          setIsBlocked(Boolean(data.isBlocked));
          if (data.message) {
            alert(data.message);
          }
        } else if (data.type === "admin_blocked_users_update") {
          if (Array.isArray(data.blockedUserIds)) {
            setBlockedUserIds(new Set(data.blockedUserIds));
          }
        } else if (data.type === "error") {
          console.warn("[CHAT-WS] Server error notice:", data);
          if (data.isRemovedByAdmin) {
            alert(`🚫 ${data.message || "You cannot join this group because you were removed by the group admin."}`);
            handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
            return;
          }
          if (
            data.code === "UNAUTHORIZED" ||
            String(data.message || "").toLowerCase().includes("unauthorized") ||
            String(data.message || "").toLowerCase().includes("authentication")
          ) {
            try {
              localStorage.removeItem("vault_token");
            } catch (_) {}

            // Auto-heal: If user is logged in, attempt automatic session refresh
            if (currentUser && !wsRef.current?.reconnectAttempted) {
              if (wsRef.current) wsRef.current.reconnectAttempted = true;
              console.log("[CHAT-WS] 🔄 Auto-healing chat session for logged-in student...");
              api.getChatWsToken({ userId: currentUser.id, email: currentUser.email })
                .then((fresh) => {
                  if (fresh?.token) {
                    setAuthToken(fresh.token);
                    setAuthError(null);
                    establishWebSocket();
                    return;
                  }
                  setAuthError(data.message || "Your login session has expired. Please sign in again.");
                })
                .catch(() => {
                  setAuthError(data.message || "Your login session has expired. Please sign in again.");
                });
              return;
            }

            setAuthError(data.message || "Your login session has expired. Please sign in again.");
          } else {
            console.error("[CHAT-WS] Chat error:", data.message);
          }
        }
      } catch (e) {
        console.warn("[CHAT-WS] Parse error:", e.message);
      }
    };

      ws.onerror = (err) => {
        console.warn("[CHAT-WS] Socket error:", err);
      };

      ws.onclose = (ev) => {
        clearTimers();
        setWsConnected(false);
        if (isCancelled) return;
        if (ev && ev.code === 1008) {
          isAuthRejected = true;
          return;
        }
        // If handshake never opened on this candidate, immediately failover to next direct backend WS URL!
        if (!didOpen && candidateIndex + 1 < candidates.length && !isAuthRejected) {
          establishWebSocket(candidateIndex + 1, token);
          return;
        }
        // Auto-reconnect with bounded backoff (2s -> 4s -> 6s)
        if (!isAuthRejected && reconnectAttempts < 8) {
          reconnectAttempts += 1;
          const delay = Math.min(6000, reconnectAttempts * 2000);
          reconnectTimer = setTimeout(() => {
            if (!isCancelled) establishWebSocket(0, "");
          }, delay);
        }
      };
    };

    establishWebSocket(0, "");

    return () => {
      isCancelled = true;
      clearTimers();
      setWsConnected(false);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [isOpen, currentUser?.id, wsReconnectNonce]);

  // 🔄 Seamless REST Backup Sync ONLY while WebSocket is disconnected (0 extra load when WS is live!)
  useEffect(() => {
    if (!isOpen || !currentUser || wsConnected) return;
    const pollId = setInterval(() => {
      const activeRoomId = currentRoomRef.current?.id || "public";
      api.getChatMessages(activeRoomId)
        .then((res) => {
          if (res && res.success && Array.isArray(res.messages)) {
            setMessages((prev) => {
              if (
                prev.length === res.messages.length &&
                prev[prev.length - 1]?.id === res.messages[res.messages.length - 1]?.id
              ) {
                return prev;
              }
              return res.messages;
            });
          }
        })
        .catch(() => {});
    }, 4000);
    return () => clearInterval(pollId);
  }, [isOpen, currentUser?.id, wsConnected]);

  // 🛡️ Mobile Keyboard Viewport Adjuster (Zero Overlap with Input Bar)
  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const handleViewportResize = () => {
      try {
        const vv = window.visualViewport;
        if (!vv) return;
        const offset = window.innerHeight - vv.height;
        setKeyboardOffset(offset > 50 ? offset : 0);
      } catch (_) {}
    };
    try {
      window.visualViewport.addEventListener("resize", handleViewportResize);
      window.visualViewport.addEventListener("scroll", handleViewportResize);
    } catch (_) {}
    return () => {
      try {
        window.visualViewport?.removeEventListener("resize", handleViewportResize);
        window.visualViewport?.removeEventListener("scroll", handleViewportResize);
      } catch (_) {}
    };
  }, []);

  const currentRoomRef = useRef(currentRoom);
  useEffect(() => {
    currentRoomRef.current = currentRoom;
  }, [currentRoom]);

  // ⚡ 1-Click Vault Note Share Listener - Opens Destination Choice Dialog (Public vs Private Pod)
  useEffect(() => {
    const handleShareNoteToChat = (e) => {
      const note = e.detail;
      if (!note) return;
      loadRoomsAndNotice();
      setShareNoteModal(note);
      const curId = currentRoomRef.current?.id;
      setShareTargetRoomId(curId || "public");
      setShareCustomText(`📚 Check out: ${note.title || note.subject || "Study Note"}`);
    };

    window.addEventListener("share_note_to_chat", handleShareNoteToChat);
    return () => window.removeEventListener("share_note_to_chat", handleShareNoteToChat);
  }, []);

  // ⚡ Auto Prefill Note Request Listener from Search Rescue Hub
  useEffect(() => {
    const handlePrefill = (e) => {
      const topic = e.detail?.topic || "Study Notes";
      setMessageText(`📢 Note Request: Does anyone have notes or solved PYQs for "${topic}"? Please share or upload!`);
    };
    window.addEventListener("prefill_student_chat_request", handlePrefill);
    return () => window.removeEventListener("prefill_student_chat_request", handlePrefill);
  }, []);

  // Universal Message Dispatcher (HTTP REST Primary + WebSocket Broadcast & Fallback — 100% Delivery Guarantee)
  const dispatchChatMessage = async (payload) => {
    const activeRoom = currentRoomRef.current || currentRoom;
    const finalPayload = {
      roomId: payload.roomId || activeRoom?.id || "public",
      secretCode: payload.secretCode !== undefined ? payload.secretCode : (activeRoom?.secretCode || ""),
      text: payload.text || "",
      messageType: payload.messageType || "text",
      fileUrl: payload.fileUrl || null,
      fileName: payload.fileName || null,
      fileSize: payload.fileSize || null,
      audioDuration: payload.audioDuration || null,
      noteData: payload.noteData || null,
      replyTo: payload.replyTo || null,
    };

    try {
      const res = await api.sendChatMessage(finalPayload);
      if (res && res.success && res.message) {
        if (finalPayload.roomId === (currentRoomRef.current?.id || currentRoom?.id)) {
          setMessages((prev) => {
            if (prev.some((m) => m && m.id === res.message.id)) return prev;
            return [...prev, res.message];
          });
          setTimeout(() => scrollToBottom("smooth"), 50);
        }
        return res.message;
      }
    } catch (restErr) {
      console.warn("[CHAT] REST send notice, attempting WebSocket fallback:", restErr.message);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "send_message",
            ...finalPayload,
          })
        );
        return true;
      }
      throw restErr;
    }
    return null;
  };

  const handleConfirmShareNote = async () => {
    if (!shareNoteModal) return;
    const note = shareNoteModal;
    const targetRoom =
      (Array.isArray(rooms) ? rooms : []).find((r) => r && r.id === shareTargetRoomId) ||
      (shareTargetRoomId === "public"
        ? { id: "public", name: "💬 Public Community Chat", isPrivate: false }
        : currentRoom);

    setShareNoteModal(null);
    playChime("send");

    if (currentRoom.id !== targetRoom.id) {
      handleSwitchRoom(targetRoom);
    }

    try {
      await dispatchChatMessage({
        roomId: targetRoom.id,
        secretCode: targetRoom.secretCode || "",
        text: shareCustomText.trim() || `Shared Note: ${note.title}`,
        messageType: "note",
        noteData: {
          id: note.id,
          title: note.title,
          subject: note.subject,
          branch: note.branch,
          year: note.year,
          fileSize: note.fileSize,
          fileUrl: note.fileUrl || note.downloadUrl || "",
        },
      });
      setTimeout(() => scrollToBottom("smooth"), 100);
    } catch (err) {
      alert("Could not share note to chat: " + err.message);
    }
  };

  // Switch Room
  const handleSwitchRoom = (room) => {
    setCurrentRoom(room);
    currentRoomRef.current = room;
    setActiveTab(room.isPrivate ? "private" : "public");
    setMessages([]);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "join_room",
          roomId: room.id,
          secretCode: room.secretCode || "",
        })
      );
    }
    api.getChatMessages(room.id).then((res) => {
      if (res && res.success && Array.isArray(res.messages)) {
        setMessages((prev) => (prev.length > 0 ? prev : res.messages));
        setTimeout(() => scrollToBottom("auto"), 80);
      }
    }).catch(() => {});
  };

  // Handle Input Change & Mention Trigger Detection (@)
  const handleInputChange = (e) => {
    const text = e.target.value;
    setMessageText(text);

    // Detect mention trigger when user types @
    const cursorPos = e.target.selectionStart || text.length;
    const textBeforeCursor = text.slice(0, cursorPos);
    const match = textBeforeCursor.match(/@([a-zA-Z0-9_.]*)$/);
    if (match) {
      setMentionQuery(match[1].toLowerCase());
      setShowMentionDropdown(true);
    } else {
      setShowMentionDropdown(false);
    }

    // Broadcast typing indicator
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      if (!typingTimeoutRef.current) {
        wsRef.current.send(JSON.stringify({ type: "typing", roomId: currentRoom.id }));
      }
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        typingTimeoutRef.current = null;
      }, 2500);
    }
  };

  // Insert Selected Mention into Message Input
  const insertMention = (tag) => {
    const input = textInputRef.current;
    if (!input) {
      setMessageText((prev) => prev + " " + tag + " ");
      setShowMentionDropdown(false);
      return;
    }

    const cursorPos = input.selectionStart || messageText.length;
    const textBeforeCursor = messageText.slice(0, cursorPos);
    const textAfterCursor = messageText.slice(cursorPos);

    const replacedBefore = textBeforeCursor.replace(/@([a-zA-Z0-9_.]*)$/, `${tag} `);
    const newFullText = replacedBefore + textAfterCursor;

    setMessageText(newFullText);
    setShowMentionDropdown(false);

    setTimeout(() => {
      input.focus();
      const newPos = replacedBefore.length;
      input.setSelectionRange(newPos, newPos);
    }, 10);
  };

  // Compute Active Mention Suggestions
  const mentionSuggestions = useMemo(() => {
    try {
      if (!showMentionDropdown) return [];
      const q = (mentionQuery || "").toLowerCase();

      const specialTags = [
        {
          id: "mention_all",
          tag: "@all",
          name: "All Members",
          subtitle: "Notify everyone in room",
          badge: "📢",
          color: "#fbbf24",
        },
        {
          id: "mention_admin",
          tag: "@admin",
          name: "Administrators",
          subtitle: "Notify support & admins",
          badge: "🛡️",
          color: "#f87171",
        },
      ];

      const userMap = new Map();
      // Add current room participants
      (roomParticipants || []).forEach((u) => {
        if (u && u.id && u.id !== currentUser?.id) {
          userMap.set(u.id, u);
        }
      });

      // Also collect senders from room messages
      (messages || []).forEach((m) => {
        if (m && m.sender && m.sender.id && m.sender.id !== currentUser?.id) {
          userMap.set(m.sender.id, {
            id: m.sender.id,
            name: m.sender.name || "Student",
            username: m.sender.username || "",
            photoUrl: m.sender.photoUrl || "",
            role: m.sender.role || "student",
          });
        }
      });

      const participantTags = Array.from(userMap.values()).map((u) => {
        const handle = u.username || (u.name || "").toLowerCase().replace(/[^a-z0-9_]/g, "") || "student";
        return {
          id: u.id,
          tag: `@${handle}`,
          name: u.name || "Student",
          username: u.username || "",
          photoUrl: u.photoUrl || "",
          subtitle: u.role === "admin" ? "Admin Staff" : "Student Scholar",
          badge: "👤",
          color: "#38bdf8",
        };
      });

      const combined = [...specialTags, ...participantTags];
      if (!q) return combined.slice(0, 8);

      return combined
        .filter((item) => {
          if (!item) return false;
          const tagMatch = (item.tag || "").toLowerCase().includes(q);
          const nameMatch = (item.name || "").toLowerCase().includes(q);
          const userMatch = item.username ? (item.username || "").toLowerCase().includes(q) : false;
          return tagMatch || nameMatch || userMatch;
        })
        .slice(0, 8);
    } catch (err) {
      console.warn("[CHAT] mentionSuggestions calculation fallback:", err);
      return [];
    }
  }, [showMentionDropdown, mentionQuery, roomParticipants, messages, currentUser?.id]);

  // Handle Avatar file picker select
  const handleAvatarFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setProfileMsg({ type: "error", text: "Please select an image file (PNG, JPG, WebP)." });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setProfileMsg({ type: "error", text: "Image size must be under 8 MB." });
      return;
    }
    setAvatarFile(file);
    try {
      const previewUrl = URL.createObjectURL(file);
      setAvatarPreview(previewUrl);
    } catch (_) {}
    setProfileMsg(null);
  };

  // Live Reserved Username Shield Check
  const isUsernameReserved = useMemo(() => {
    if (!editingUsername) return false;
    if (isAdmin) return false;
    const lower = editingUsername.toLowerCase().trim();
    const reservedList = [
      "admin", "administrator", "root", "staff", "mod", "moderator",
      "fsm", "freestudymaterial", "fsmadmin", "fsm_admin", "official", "support",
      "helpdesk", "system", "security", "owner", "superuser", "founder",
      "coreconcepts", "bot", "ai", "team", "securitybot", "fsmchat", "vault",
      "academic", "academic_cloud", "webmaster"
    ];
    return reservedList.some((r) => lower === r || lower.startsWith(r) || lower.includes(r));
  }, [editingUsername, isAdmin]);

  // Save Chat Profile & DP to Turso
  const handleSaveChatProfile = async () => {
    if (isUsernameReserved) {
      setProfileMsg({ type: "error", text: "This username is reserved for system administrators. Please choose a different student handle." });
      return;
    }
    const clean = editingUsername.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (clean && (clean.length < 3 || clean.length > 24)) {
      setProfileMsg({ type: "error", text: "Chat username must be between 3 and 24 characters (letters, numbers, and underscores)." });
      return;
    }

    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const res = await api.updateChatProfile({
        username: clean,
        avatarFile,
        photoUrl: avatarFile ? undefined : avatarPreview,
      });

      if (res && res.success && res.profile) {
        setChatProfile(res.profile);
        setProfileMsg({ type: "success", text: "✅ Chat profile & DP updated successfully!" });
        setTimeout(() => {
          setShowChatProfileModal(false);
          setProfileMsg(null);
        }, 1200);
      } else {
        setProfileMsg({ type: "error", text: res?.message || "Failed to update chat profile." });
      }
    } catch (err) {
      setProfileMsg({ type: "error", text: err.message || "Failed to save chat profile." });
    } finally {
      setSavingProfile(false);
    }
  };

  // Send Message (Guaranteed delivery on Enter key & Send button)
  const handleSendMessage = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const cleanText = messageText.trim();
    if (!cleanText || isBlocked) return;

    const activeRoom = currentRoomRef.current || currentRoom;
    const replyPayload = replyingTo
      ? {
          id: replyingTo.id,
          text: replyingTo.text,
          senderName: replyingTo.senderName,
          type: replyingTo.type,
        }
      : null;

    setMessageText("");
    setShowEmojiPicker(false);
    setReplyingTo(null);
    playChime("send");

    try {
      await dispatchChatMessage({
        roomId: activeRoom?.id || "public",
        secretCode: activeRoom?.secretCode || "",
        text: cleanText,
        messageType: "text",
        replyTo: replyPayload,
      });
    } catch (err) {
      console.error("[CHAT] Send message error:", err.message);
      setMessageText(cleanText);
      alert(err.message || "Could not send message. Please try again.");
    }
  };

  // Quick Emoji Reaction or Insert
  const handleQuickReaction = (emoji, msg = null) => {
    if (msg) {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "react_message",
            messageId: msg.id,
            emoji,
          })
        );
        playChime("heart");
      } else {
        playChime("heart");
        api.reactChatMessage(currentRoomRef.current?.id || currentRoom.id, msg.id, emoji)
          .then((res) => {
            if (res && res.success && res.reactions) {
              setMessages((prev) =>
                prev.map((m) => (m.id === msg.id ? { ...m, reactions: res.reactions } : m))
              );
            }
          })
          .catch(() => {});
      }
      setActiveMessageActionId(null);
    } else {
      setMessageText((prev) => prev + emoji);
      textInputRef.current?.focus();
    }
  };

  // Start Voice Note Recording
  const startRecording = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        alert("Audio recording is not supported on this browser.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mediaRecorder.start(100);
      setIsRecording(true);
      setRecordingDuration(0);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      alert("Microphone permission denied or not available: " + err.message);
    }
  };

  // Cancel Voice Note Recording
  const cancelRecording = () => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current.stream?.getTracks().forEach((track) => track.stop());
    }
    setIsRecording(false);
    setRecordingDuration(0);
    audioChunksRef.current = [];
  };

  useEffect(() => {
    if (!isOpen) {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try { mediaRecorderRef.current.stop(); } catch (_) {}
      }
      mediaRecorderRef.current?.stream?.getTracks().forEach((track) => track.stop());
    }
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try { mediaRecorderRef.current.stop(); } catch (_) {}
      }
      mediaRecorderRef.current?.stream?.getTracks().forEach((track) => track.stop());
    };
  }, [isOpen]);

  // Stop & Send Voice Note
  const sendRecording = async () => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;

    const duration = recordingDuration;
    setIsRecording(false);
    setRecordingDuration(0);

    recorder.onstop = async () => {
      try {
        recorder.stream?.getTracks().forEach((track) => track.stop());
        const audioBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        if (audioBlob.size < 500) return;

        const audioFile = new File([audioBlob], `voice-note-${Date.now()}.webm`, { type: "audio/webm" });
        setUploadingFile(true);
        const res = await api.uploadChatMedia(audioFile);
        if (res && res.success) {
          await dispatchChatMessage({
            text: `🎙️ Voice Note (${Math.floor(duration / 60)}:${(duration % 60).toString().padStart(2, "0")})`,
            messageType: "audio",
            fileUrl: res.fileUrl,
            fileName: res.fileName,
            fileSize: res.fileSize,
            audioDuration: duration,
            replyTo: replyingTo
              ? {
                  id: replyingTo.id,
                  text: replyingTo.text,
                  senderName: replyingTo.senderName,
                  type: replyingTo.type,
                }
              : null,
          });
          playChime("send");
          setReplyingTo(null);
        }
      } catch (err) {
        alert("Failed to send voice note: " + err.message);
      } finally {
        setUploadingFile(false);
        audioChunksRef.current = [];
      }
    };

    recorder.stop();
  };

  const handleFileUpload = async (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      alert("File size exceeds 50 MB limit.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    try {
      setUploadingFile(true);
      const res = await api.uploadChatMedia(file);
      if (res && res.success) {
        const isPdf = file.type?.includes("pdf") || file.name?.toLowerCase().endsWith(".pdf");
        const isImg = file.type?.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
        const msgType = isImg ? "image" : isPdf ? "document" : "file";

        await dispatchChatMessage({
          text: isPdf ? `📄 Academic Document: ${res.fileName || file.name}` : `🖼️ Image: ${res.fileName || file.name}`,
          messageType: msgType,
          fileUrl: res.fileUrl,
          fileName: res.fileName || file.name,
          fileSize: res.fileSize || file.size,
          replyTo: replyingTo
            ? {
                id: replyingTo.id,
                text: replyingTo.text,
                senderName: replyingTo.senderName,
                type: replyingTo.type,
              }
            : null,
        });
        playChime("send");
        setReplyingTo(null);
      }
    } catch (err) {
      alert("Failed to upload attachment: " + err.message);
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Double-tap on bubble triggers Heart pop
  const handleBubbleDoubleTap = (msg) => {
    if (msg.isDeleted) return;
    setFloatingHeartMsgId(msg.id);
    playChime("heart");
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "react_message",
          messageId: msg.id,
          emoji: "❤️",
        })
      );
    } else {
      api.reactChatMessage(currentRoomRef.current?.id || currentRoom.id, msg.id, "❤️")
        .then((res) => {
          if (res && res.success && res.reactions) {
            setMessages((prev) =>
              prev.map((m) => (m.id === msg.id ? { ...m, reactions: res.reactions } : m))
            );
          }
        })
        .catch(() => {});
    }
    setTimeout(() => {
      setFloatingHeartMsgId((prev) => (prev === msg.id ? null : prev));
    }, 900);
  };

  // Start reply to a message
  const handleStartReply = (msg) => {
    setReplyingTo({
      id: msg.id,
      text: msg.text,
      senderName: msg.sender?.name || "Scholar",
      type: msg.type,
      fileName: msg.fileName,
    });
    textInputRef.current?.focus();
  };

  // Smooth scroll to quoted message and pulse
  const scrollToMessage = (msgId) => {
    const el = document.getElementById(`scm-msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("scm-highlight-bubble");
      setTimeout(() => el.classList.remove("scm-highlight-bubble"), 1600);
    }
  };

  // Save Message Edit (WS Primary + REST Fallback)
  const handleSaveEdit = (messageId) => {
    const cleanNewText = editText.trim();
    if (!cleanNewText) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "edit_message",
          messageId,
          newText: cleanNewText,
        })
      );
    } else {
      api.editChatMessage(currentRoomRef.current?.id || currentRoom.id, messageId, cleanNewText)
        .then((res) => {
          if (res && res.success) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? { ...m, text: res.newText || cleanNewText, isEdited: true, editedAt: res.editedAt || new Date().toISOString() }
                  : m
              )
            );
          }
        })
        .catch((err) => alert(err.message || "Could not edit message."));
    }
    setEditingMessageId(null);
    setEditText("");
  };

  // Delete Message (Single — WS Primary + REST Fallback)
  const handleDeleteMessage = (messageId) => {
    if (!window.confirm("Delete this message?")) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "delete_message",
          messageId,
        })
      );
    } else {
      api.deleteChatMessage(currentRoomRef.current?.id || currentRoom.id, messageId)
        .then((res) => {
          if (res && res.success) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? { ...m, isDeleted: true, text: res.text || "🗑️ This message was deleted", fileUrl: null }
                  : m
              )
            );
          }
        })
        .catch((err) => alert(err.message || "Could not delete message."));
    }
  };

  // Admin Action: Delete ALL messages by a specific student in current chat
  const handleDeleteAllByUser = async (targetUserId, targetUserName = "this student") => {
    if (!targetUserId) return;
    if (
      !window.confirm(
        `⚠️ Admin Action: Delete ALL messages sent by "${targetUserName}" in ${currentRoom?.name || "chat"}?\n\nThis will permanently delete all messages, photos, and files sent by this student.`
      )
    ) {
      return;
    }
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "delete_user_messages",
            targetUserId,
            roomId: currentRoom.id,
          })
        );
      }
      await api.deleteUserChatMessages(targetUserId, currentRoom.id).catch(() => {});
      setMessages((prev) => prev.filter((m) => m.sender?.id !== targetUserId));
    } catch (err) {
      alert("Failed to delete user messages: " + err.message);
    }
  };

  // Live Student Search in Blocked Directory Modal
  const handleStudentSearchChange = async (query) => {
    setStudentSearchQuery(query);
    if (!query || query.trim().length < 2) {
      setStudentSearchResults([]);
      return;
    }
    try {
      setSearchingStudents(true);
      const res = await api.searchChatStudents(query.trim());
      if (res && res.success) {
        setStudentSearchResults(res.users || []);
      }
    } catch (e) {
      console.warn("[STUDENT-SEARCH] Error:", e.message);
    } finally {
      setSearchingStudents(false);
    }
  };

  // Create Private Chat Room
  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    try {
      setCreatingRoom(true);
      setCreateSuccess("");
      setJoinError("");
      const res = await api.createChatRoom(newRoomName, newRoomSecret, "");
      if (res && res.success) {
        setCreateSuccess(`Private Chat "${res.room.name}" created! Invite Code: ${res.room.secretCode}`);
        setNewRoomName("");
        setNewRoomSecret("");
        loadRoomsAndNotice();
        handleSwitchRoom(res.room);
        setShareRoomModal(res.room); // 🚀 Immediate Share Option after creating Private Chat!
      }
    } catch (err) {
      setJoinError(err.message || "Failed to create private chat.");
    } finally {
      setCreatingRoom(false);
    }
  };

  // Join Private Room via Code
  const handleJoinByCode = async (e) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    try {
      setJoinError("");
      const res = await api.joinChatRoom(joinCode.trim());
      if (res && res.success) {
        handleSwitchRoom(res.room);
        setJoinCode("");
        loadRoomsAndNotice();
      }
    } catch (err) {
      setJoinError(err.message || "Invalid invite code.");
    }
  };

  // Copy Room Secret Key
  const handleCopySecretKey = () => {
    if (!currentRoom.secretCode) return;
    navigator.clipboard.writeText(currentRoom.secretCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Share Private Chat Room (Opens Share Modal with 1-click Link, Code & Social Share)
  const handleSharePrivateRoom = (room = currentRoom) => {
    if (!room || !room.isPrivate) return;
    setShareRoomModal(room);
  };

  // Host / Admin Action: Rename Private Chat
  const openRenameModal = (room = currentRoom) => {
    const target = room || currentRoom;
    if (!target || !target.isPrivate) return;
    setRenameTargetRoom(target);
    setNewRoomNameInput(target.name || "");
    setRenameModalOpen(true);
  };

  const handleSaveRoomRename = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const target = renameTargetRoom || currentRoom;
    if (!target || !target.id) return;
    const trimmed = newRoomNameInput.trim();
    if (!trimmed) {
      alert("Please enter a valid room name.");
      return;
    }
    if (trimmed === target.name) {
      setRenameModalOpen(false);
      return;
    }

    try {
      setRenameLoading(true);
      // 1. Broadcast via WebSocket for instant 0ms update to all participants
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "rename_room",
            roomId: target.id,
            newName: trimmed,
          })
        );
      }

      // 2. Call REST API for server / Firestore persistence
      await api.renameChatRoom(target.id, trimmed).catch(() => {});

      // 3. Update local UI immediately
      setCurrentRoom((prev) => (prev && prev.id === target.id ? { ...prev, name: trimmed } : prev));
      setRooms((prev) =>
        (Array.isArray(prev) ? prev : []).map((r) =>
          r && r.id === target.id ? { ...r, name: trimmed } : r
        )
      );

      setRenameModalOpen(false);
    } catch (err) {
      alert("Failed to rename room: " + err.message);
    } finally {
      setRenameLoading(false);
    }
  };

  // Group Admin: Open Members & Group Controls Modal
  const openMembersModal = async (room = currentRoom) => {
    const target = room || currentRoom;
    if (!target || !target.isPrivate) return;
    setMembersTargetRoom(target);
    setMembersModalOpen(true);
    setMembersLoading(true);
    try {
      const data = await api.getChatRoomMembers(target.id);
      if (data && data.success) {
        setRoomMembersList(data.members || []);
        setRoomBannedList(data.bannedMembers || []);
      }
    } catch (err) {
      console.warn("Failed to fetch room members:", err);
    } finally {
      setMembersLoading(false);
    }
  };

  // Group Admin: Remove user WhatsApp-style (blocks rejoining via invite link)
  const handleRemoveMember = async (targetUserId, targetUserName) => {
    const target = membersTargetRoom || currentRoom;
    if (!target || !target.id) return;
    if (!confirm(`Are you sure you want to remove "${targetUserName || "this member"}" from the group?\n\nThey will be disconnected immediately and CANNOT rejoin with the invite link until you add them back.`)) {
      return;
    }
    try {
      const res = await api.removeUserFromChatRoom(target.id, targetUserId);
      if (res && res.success) {
        setRoomMembersList((prev) => prev.filter((m) => m.id !== targetUserId));
        setRoomBannedList((prev) => [
          ...prev.filter((m) => m.id !== targetUserId),
          { id: targetUserId, name: targetUserName || "Removed Member" },
        ]);
        alert(`🚫 ${targetUserName || "Member"} removed from group. They cannot rejoin via invite link.`);
      } else {
        alert(res?.message || "Failed to remove member.");
      }
    } catch (err) {
      alert("Error removing member: " + err.message);
    }
  };

  // Group Admin: Add member back (unbans and re-adds by ID or email)
  const handleAddMember = async (targetUserId = null, email = null) => {
    const target = membersTargetRoom || currentRoom;
    if (!target || !target.id) return;
    const finalEmail = email || addMemberInput.trim();
    if (!targetUserId && !finalEmail) {
      alert("Please enter a student email or ID to add.");
      return;
    }
    try {
      setAddMemberLoading(true);
      const res = await api.addUserToChatRoom(target.id, targetUserId, finalEmail);
      if (res && res.success) {
        setAddMemberInput("");
        const data = await api.getChatRoomMembers(target.id);
        if (data && data.success) {
          setRoomMembersList(data.members || []);
          setRoomBannedList(data.bannedMembers || []);
        }
        alert(res.message || "Member added back to the group successfully!");
      } else {
        alert(res?.message || "Failed to add member.");
      }
    } catch (err) {
      alert("Error adding member: " + err.message);
    } finally {
      setAddMemberLoading(false);
    }
  };

  // Group Admin: Reset Invite Link (Invalidates previous secret codes and links)
  const handleResetInviteLink = async (room = currentRoom) => {
    const target = room || membersTargetRoom || currentRoom;
    if (!target || !target.id) return;
    if (!confirm("Are you sure you want to reset the group invite link?\n\nPrevious links and secret codes will stop working immediately for all students.")) {
      return;
    }
    try {
      setResetLinkLoading(true);
      const res = await api.resetChatRoomLink(target.id);
      if (res && res.success && res.room) {
        const newCode = res.room.secretCode;
        setCurrentRoom((prev) => (prev && prev.id === target.id ? { ...prev, secretCode: newCode } : prev));
        setRooms((prev) =>
          (Array.isArray(prev) ? prev : []).map((r) =>
            r && r.id === target.id ? { ...r, secretCode: newCode } : r
          )
        );
        if (shareRoomModal && shareRoomModal.id === target.id) {
          setShareRoomModal((prev) => (prev ? { ...prev, secretCode: newCode } : prev));
        }
        if (membersTargetRoom && membersTargetRoom.id === target.id) {
          setMembersTargetRoom((prev) => (prev ? { ...prev, secretCode: newCode } : prev));
        }
        alert("✅ Group invite link reset successfully! Previous invite links and secret codes are now invalid.");
      } else {
        alert(res?.message || "Failed to reset link.");
      }
    } catch (err) {
      alert("Error resetting link: " + err.message);
    } finally {
      setResetLinkLoading(false);
    }
  };

  // Host / Admin Action: Permanently Delete Private Chat (Erased for everyone)
  const handleDeletePrivateRoom = async () => {
    if (!currentRoom.isPrivate) return;
    const confirmMsg = `Permanently delete "${currentRoom.name}"?\n\n• All messages, files, and chat history will be permanently erased for everyone.\n• This action cannot be undone.`;

    if (window.confirm(confirmMsg)) {
      try {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "close_room", roomId: currentRoom.id }));
        }
        await api.closeChatRoom(currentRoom.id).catch(() => {});
      } catch (err) {
        console.warn("[CHAT] Close room error:", err.message);
      }
      setRooms((prev) => prev.filter((r) => r.id !== currentRoom.id));
      handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
    }
  };

  // Participant Action: Leave Private Chat (Host stays; chat remains active for others)
  const handleLeavePrivateRoom = async () => {
    if (!currentRoom.isPrivate) return;
    const confirmMsg = `Leave "${currentRoom.name}"?\n\n• You will exit this private chat.\n• The chat will remain active for the host and other members.\n• You can rejoin later using the invite code.`;

    if (window.confirm(confirmMsg)) {
      try {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "leave_room", roomId: currentRoom.id }));
        }
        await api.leaveChatRoom(currentRoom.id).catch(() => {});
      } catch (err) {
        console.warn("[CHAT] Leave room error:", err.message);
      }
      setRooms((prev) => prev.filter((r) => r.id !== currentRoom.id));
      handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false });
    }
  };

  // Purge Room (Admin Only)
  const handlePurgeRoom = async () => {
    if (!window.confirm(`Admin Action: Clear all messages in "${currentRoom.name}"?`)) return;
    try {
      await api.purgeChatRoom(currentRoom.id);
      setMessages([]);
    } catch (err) {
      alert("Purge error: " + err.message);
    }
  };

  // Save Announcement Notice (Admin Only)
  const handleSaveNotice = async () => {
    try {
      const res = await api.updateChatNotice(noticeDraft);
      if (res && res.success) {
        setChatNotice(res.notice);
        setIsEditingNotice(false);
      }
    } catch (err) {
      alert("Failed to save notice: " + err.message);
    }
  };

  // Block / Unblock Student (Admin Only)
  const handleToggleBlockStudent = async (targetUserId, targetName) => {
    if (!targetUserId) return;
    const isCurrentlyBlocked = isUserBlocked(targetUserId);
    const actionPrompt = isCurrentlyBlocked
      ? `Unblock "${targetName || "this student"}" and restore full chat participation?`
      : `Restrict "${targetName || "this student"}" from participating in chat across all rooms?`;

    if (!window.confirm(actionPrompt)) return;

    try {
      const shouldBlock = !isCurrentlyBlocked;
      const res = await api.blockChatUser(targetUserId, shouldBlock);
      setBlockedUserIds((prev) => {
        const next = new Set(prev);
        if (shouldBlock) {
          next.add(targetUserId);
        } else {
          next.delete(targetUserId);
        }
        return next;
      });
      alert(res.message || (shouldBlock ? "Student restricted." : "Student unblocked."));
      if (showBlockedModal) {
        fetchBlockedStudents();
      }
    } catch (err) {
      alert("Action error: " + err.message);
    }
  };

  const fetchBlockedStudents = async () => {
    setLoadingBlockedList(true);
    try {
      const res = await api.getBlockedChatUsers();
      if (res && res.success && Array.isArray(res.blockedUsers)) {
        setBlockedStudentsList(res.blockedUsers);
        setBlockedUserIds(new Set(res.blockedUsers.map((u) => u.id)));
      }
    } catch (err) {
      console.warn("[BLOCKED-STUDENTS] Fetch error:", err.message);
    } finally {
      setLoadingBlockedList(false);
    }
  };

  // Render message content with rich preview cards
  const renderMessageContent = (msg, isMine) => {
    if (msg.isDeleted) {
      return (
        <span style={{ fontStyle: "italic", opacity: 0.75, display: "inline-flex", alignItems: "center", gap: "5px" }}>
          <Trash2 size={13} /> This message was deleted
        </span>
      );
    }

    if (msg.type === "audio") {
      return (
        <AudioMessagePlayer
          fileUrl={msg.fileUrl}
          duration={msg.audioDuration}
          isMine={isMine}
        />
      );
    }

    if (msg.type === "note") {
      return (
        <NoteChatCard
          noteData={msg.noteData}
          onPreviewNote={onPreviewNote}
          isMine={isMine}
        />
      );
    }

    if (msg.type === "pdf") {
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", minWidth: "210px", maxWidth: "100%" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              background: isMine ? "rgba(0,0,0,0.22)" : "rgba(15,23,42,0.6)",
              padding: "10px 12px",
              borderRadius: "12px",
              border: isMine ? "1px solid rgba(255,255,255,0.18)" : "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "10px",
                background: "linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                boxShadow: "0 4px 12px rgba(239, 68, 68, 0.35)",
              }}
            >
              <FileText size={20} color="#fff" />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: "0.86rem",
                  fontWeight: 700,
                  color: "#fff",
                  textOverflow: "ellipsis",
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                }}
                title={msg.fileName || "Academic Document.pdf"}
              >
                {msg.fileName || "Academic Document.pdf"}
              </div>
              <div style={{ fontSize: "0.72rem", color: isMine ? "rgba(255,255,255,0.75)" : "var(--text-dim)", marginTop: "2px" }}>
                {formatFileSize(msg.fileSize || 1048576)} • PDF Document
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
              {onPreviewNote && (
                <button
                  type="button"
                  onClick={() =>
                    onPreviewNote({
                      id: msg.id || "chat_pdf",
                      title: msg.fileName || "Academic Note Document",
                      fileUrl: msg.fileUrl,
                      fileSize: msg.fileSize,
                      originalName: msg.fileName,
                    })
                  }
                  style={{
                    padding: "6px 10px",
                    borderRadius: "8px",
                    background: isMine ? "rgba(255,255,255,0.22)" : "rgba(6, 182, 212, 0.2)",
                    color: isMine ? "#fff" : "#38bdf8",
                    border: isMine ? "1px solid rgba(255,255,255,0.3)" : "1px solid rgba(6, 182, 212, 0.35)",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                  }}
                  title="Open & Read in Virtual PDF Reader"
                >
                  <Eye size={13} />
                  <span>Read</span>
                </button>
              )}
              <a
                href={/^(https?:\/\/|\/|blob:)/i.test(String(msg.fileUrl || "").trim()) ? String(msg.fileUrl).trim() : "#"}
                download={msg.fileName || "Document.pdf"}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  background: isMine ? "rgba(255,255,255,0.2)" : "linear-gradient(135deg, #06b6d4, #3b82f6)",
                  color: "#fff",
                  textDecoration: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  flexShrink: 0,
                  transition: "transform 0.15s ease",
                }}
                title={`Download ${msg.fileName || "PDF"} (${formatFileSize(msg.fileSize || 1048576)})`}
              >
                <Download size={13} />
                <span>Save</span>
              </a>
            </div>
          </div>
          {msg.text && msg.text !== msg.fileName && (
            <span style={{ fontSize: "0.88rem", lineHeight: 1.45, wordBreak: "break-word" }}>{msg.text}</span>
          )}
        </div>
      );
    }

    if (msg.type === "image") {
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxWidth: "100%" }}>
          <div
            style={{
              position: "relative",
              borderRadius: "14px",
              overflow: "hidden",
              border: "1px solid rgba(255,255,255,0.15)",
              background: "rgba(0,0,0,0.3)",
              cursor: "pointer",
            }}
            onClick={() => setLightboxUrl(msg.fileUrl)}
          >
            <img
              src={msg.fileUrl}
              alt="Attachment"
              loading="lazy"
              style={{
                display: "block",
                maxWidth: "280px",
                width: "100%",
                maxHeight: "260px",
                objectFit: "cover",
                transition: "transform 0.2s ease",
              }}
            />
            <div
              style={{
                position: "absolute",
                bottom: "6px",
                right: "6px",
                background: "rgba(0,0,0,0.6)",
                backdropFilter: "blur(4px)",
                borderRadius: "6px",
                padding: "2px 6px",
                fontSize: "0.68rem",
                color: "#fff",
                display: "flex",
                alignItems: "center",
                gap: "3px",
              }}
            >
              <Eye size={11} /> Tap to expand
            </div>
          </div>
          {msg.text && msg.text !== msg.fileName && (
            <span style={{ fontSize: "0.88rem", lineHeight: 1.45, wordBreak: "break-word" }}>{msg.text}</span>
          )}
        </div>
      );
    }

    // Auto-link and mention detector (@all, @admin, @username)
    const combinedRegex = /(https?:\/\/[^\s]+|@all\b|@everyone\b|@admin\b|@admins\b|@[a-zA-Z0-9_.]+)/gi;
    const parts = (msg.text || "").split(combinedRegex);
    return (
      <span style={{ fontSize: "0.88rem", lineHeight: 1.45, wordBreak: "break-word", whiteSpace: "pre-wrap" }}>
        {parts.map((part, idx) => {
          if (!part) return null;
          if (/^https?:\/\//i.test(part)) {
            return (
              <a
                key={idx}
                href={part}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  color: isMine ? "#e0f2fe" : "var(--accent-cyan)",
                  textDecoration: "underline",
                  textUnderlineOffset: "2px",
                  fontWeight: 600,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                }}
              >
                {part} <ExternalLink size={11} />
              </a>
            );
          }
          if (/^@all\b|^@everyone\b/i.test(part)) {
            return (
              <span
                key={idx}
                style={{
                  background: "rgba(245, 158, 11, 0.22)",
                  color: "#fbbf24",
                  border: "1px solid rgba(245, 158, 11, 0.45)",
                  borderRadius: "5px",
                  padding: "1px 6px",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                  margin: "0 2px",
                }}
              >
                📢 {part}
              </span>
            );
          }
          if (/^@admin\b|^@admins\b/i.test(part)) {
            return (
              <span
                key={idx}
                style={{
                  background: "rgba(239, 68, 68, 0.22)",
                  color: "#f87171",
                  border: "1px solid rgba(239, 68, 68, 0.45)",
                  borderRadius: "5px",
                  padding: "1px 6px",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                  margin: "0 2px",
                }}
              >
                🛡️ {part}
              </span>
            );
          }
          if (/^@[a-zA-Z0-9_.]+/i.test(part)) {
            return (
              <span
                key={idx}
                style={{
                  background: "rgba(56, 189, 248, 0.18)",
                  color: "#38bdf8",
                  border: "1px solid rgba(56, 189, 248, 0.4)",
                  borderRadius: "5px",
                  padding: "1px 6px",
                  fontWeight: 600,
                  fontSize: "0.82rem",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "2px",
                  margin: "0 2px",
                }}
              >
                {part}
              </span>
            );
          }
          return part;
        })}
      </span>
    );
  };

  if (!isOpen) return null;

  return (
    <div
      className="scm-overlay scm-light-surface"
      onClick={onClose}
    >
      <style>{`
        /* =========================================================
           STUDENT CHAT MODAL — INSTAGRAM / WHATSAPP / SNAPCHAT VIBE
           Universal Fluid Responsiveness with ZERO Overlapping
           ========================================================= */
        .scm-overlay {
          position: fixed;
          inset: 0;
          z-index: 1200;
          background: rgba(15, 23, 42, 0.65);
          backdrop-filter: blur(14px);
          -webkit-backdrop-filter: blur(14px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          box-sizing: border-box;
          overflow: hidden;
        }

        .scm-window {
          max-width: 940px;
          width: 94vw;
          height: min(840px, 88vh);
          display: flex;
          flex-direction: column;
          background: #ffffff;
          border-radius: 24px;
          border: 1.5px solid #cbd5e1;
          box-shadow: 0 25px 70px -15px rgba(15, 23, 42, 0.25);
          overflow: hidden;
          position: relative;
          box-sizing: border-box;
          animation: scmScaleUp 0.22s cubic-bezier(0.16, 1, 0.3, 1);
        }

        @keyframes scmScaleUp {
          from { opacity: 0; transform: scale(0.97) translateY(8px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }

        /* Ambient WhatsApp Doodle Pattern (Light Studio) */
        .scm-chat-feed {
          flex: 1;
          overflow-y: auto;
          overflow-x: hidden;
          padding: 16px 20px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          background-color: #f8fafc;
          background-image: radial-gradient(rgba(15, 23, 42, 0.08) 1px, transparent 1px);
          background-size: 22px 22px;
          -webkit-overflow-scrolling: touch;
        }

        /* Message Bubble Transitions */
        .scm-bubble-row {
          display: flex;
          flex-direction: column;
          width: 100%;
          position: relative;
        }

        .scm-bubble-wrap {
          display: flex;
          align-items: flex-end;
          gap: 8px;
          max-width: 82%;
          position: relative;
        }

        .scm-bubble-wrap.mine {
          margin-left: auto;
          flex-direction: row;
        }

        .scm-bubble-wrap.theirs {
          margin-right: auto;
          flex-direction: row-reverse;
        }

        /* Instagram Gradient for Sent Messages */
        .scm-bubble-content.mine {
          background: linear-gradient(135deg, #0284c7 0%, #2563eb 50%, #4f46e5 100%);
          border-radius: 20px 20px 4px 20px;
          color: #ffffff !important;
          box-shadow: 0 4px 16px rgba(2, 132, 199, 0.3);
          border: 1.5px solid rgba(255, 255, 255, 0.25);
          font-size: 0.88rem;
          font-weight: 500;
        }

        /* Pure White Surface for Received Messages */
        .scm-bubble-content.theirs {
          background: #ffffff;
          border-radius: 20px 20px 20px 4px;
          color: #0f172a !important;
          border: 1.5px solid #e2e8f0;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
          font-size: 0.88rem;
          font-weight: 500;
        }

        /* Hover Reaction Bar */
        .scm-hover-actions {
          display: none;
          align-items: center;
          gap: 4px;
          background: #ffffff;
          backdrop-filter: blur(12px);
          border: 1.5px solid #cbd5e1;
          border-radius: 999px;
          padding: 3px 8px;
          box-shadow: 0 6px 18px rgba(15, 23, 42, 0.15);
          position: absolute;
          top: -26px;
          z-index: 10;
        }

        .scm-bubble-wrap.mine .scm-hover-actions {
          right: 4px;
        }

        .scm-bubble-wrap.theirs .scm-hover-actions {
          left: 4px;
        }

        .scm-bubble-wrap:hover .scm-hover-actions,
        .scm-hover-actions.active {
          display: flex;
        }

        /* Context Menu for Messages (Mobile & Desktop) */
        .scm-msg-context-menu {
          position: absolute;
          bottom: 28px;
          background: #ffffff;
          border: 1.5px solid #cbd5e1;
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
          padding: 6px;
          z-index: 120;
          display: flex;
          flex-direction: column;
          min-width: 195px;
          backdrop-filter: blur(14px);
        }

        .scm-bubble-wrap.mine .scm-msg-context-menu {
          right: 0;
        }

        .scm-bubble-wrap.theirs .scm-msg-context-menu {
          left: 0;
        }

        .scm-msg-context-menu button {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px 10px;
          border: none;
          background: transparent;
          color: #1e293b;
          font-size: 0.76rem;
          font-weight: 600;
          cursor: pointer;
          border-radius: 6px;
          text-align: left;
          width: 100%;
          transition: background 0.12s ease;
        }

        .scm-msg-context-menu button:hover {
          background: #f1f5f9;
        }

        /* Bouncing Dots Typing Animation */
        @keyframes scmBounce {
          0%, 60%, 100% { transform: translateY(0); }
          30% { transform: translateY(-5px); }
        }

        .scm-dot {
          display: inline-block;
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: var(--accent-cyan);
          animation: scmBounce 1.2s infinite ease-in-out;
        }
        .scm-dot:nth-child(2) { animation-delay: 0.18s; }
        .scm-dot:nth-child(3) { animation-delay: 0.36s; }

        /* Floating Instagram Heart Double-Tap Pop */
        @keyframes scmHeartPop {
          0% { transform: translate(-50%, -50%) scale(0.3); opacity: 0; }
          45% { transform: translate(-50%, -50%) scale(1.4); opacity: 1; }
          75% { transform: translate(-50%, -65%) scale(1.1); opacity: 0.9; }
          100% { transform: translate(-50%, -85%) scale(0.9); opacity: 0; }
        }

        .scm-floating-heart {
          position: absolute;
          top: 50%;
          left: 50%;
          font-size: 52px;
          animation: scmHeartPop 0.85s cubic-bezier(0.16, 1, 0.3, 1) forwards;
          pointer-events: none;
          z-index: 50;
          filter: drop-shadow(0 6px 16px rgba(239, 68, 68, 0.65));
        }

        /* Quoted message jump pulse */
        @keyframes scmPulseGlow {
          0% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.7); }
          50% { box-shadow: 0 0 0 10px rgba(56, 189, 248, 0); }
          100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0); }
        }

        .scm-pulse-highlight {
          animation: scmPulseGlow 1.4s ease-out;
        }

        /* Pulsing Recording Mic Indicator */
        @keyframes scmRecordPulse {
          0%, 100% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.25); opacity: 0.6; }
        }

        .scm-record-pulse {
          animation: scmRecordPulse 1s infinite ease-in-out;
        }

        /* Mobile Native App Viewport (<=640px) */
        @media (max-width: 640px) {
          .scm-overlay {
            padding: 0 !important;
          }
          .scm-window {
            width: 100vw !important;
            height: 100dvh !important;
            max-width: 100vw !important;
            max-height: 100dvh !important;
            border-radius: 0 !important;
            border: none !important;
          }
          .scm-header-wrap {
            padding: 10px 12px !important;
          }
          .scm-chat-feed {
            padding: 12px 10px !important;
          }
          .scm-bubble-wrap {
            max-width: 90% !important;
          }
          .scm-pill-input {
            font-size: 16px !important; /* Prevents auto zoom in iOS */
          }
          .scm-action-btn-text {
            display: none !important;
          }
          .scm-tabs-bar {
            padding: 6px 10px !important;
          }
        }
      `}</style>

      <div
        className="scm-window"
        style={{
          transform: keyboardOffset > 0 ? `translateY(-${keyboardOffset}px)` : undefined,
          transition: "transform 0.15s ease",
        }}
        onClick={(e) => {
          e.stopPropagation();
          setShowEmojiPicker(false);
          setActiveMessageActionId(null);
          setMessageContextMenuId(null);
        }}
      >
        {/* =========================================================
            HEADER APP BAR (INSTAGRAM / WHATSAPP HYBRID — ZERO OVERLAP)
            ========================================================= */}
        <div
          className="scm-header-wrap"
          style={{
            padding: "10px 16px",
            background: "#ffffff",
            borderBottom: "1.5px solid #e2e8f0",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            zIndex: 10,
          }}
        >
          {/* Row 1: Room Identity (Left) + Global Controls (Right) */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              width: "100%",
              minWidth: 0,
            }}
          >
            {/* Left: Back / Close & Room Identity */}
            <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: 1, overflow: "hidden" }}>
              {/* Back Button */}
              <button
                type="button"
                onClick={onClose}
                style={{
                  background: "#f1f5f9",
                  border: "1.5px solid #cbd5e1",
                  borderRadius: "10px",
                  width: "36px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#334155",
                  cursor: "pointer",
                  flexShrink: 0,
                  transition: "all 0.15s ease",
                }}
                title="Close Chat"
              >
                <ArrowLeft size={18} />
              </button>

              {/* Room Avatar with Instagram Story Gradient Ring */}
              <div
                style={{
                  position: "relative",
                  width: "40px",
                  height: "40px",
                  borderRadius: "50%",
                  padding: "2px",
                  background: currentRoom.isPrivate
                    ? "linear-gradient(135deg, #ef4444 0%, #f97316 100%)"
                    : "linear-gradient(45deg, #f09433 0%, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888 100%)",
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    borderRadius: "50%",
                    background: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#0f172a",
                    fontSize: "1.02rem",
                    boxShadow: "inset 0 0 4px rgba(0,0,0,0.06)",
                  }}
                >
                  {currentRoom.isPrivate ? <Lock size={17} color="#ef4444" /> : "🏛️"}
                </div>

                {/* Pulsing Active Online Dot */}
                <span
                  style={{
                    position: "absolute",
                    bottom: "1px",
                    right: "1px",
                    width: "11px",
                    height: "11px",
                    borderRadius: "50%",
                    background: "#10b981",
                    border: "2px solid #ffffff",
                    boxShadow: "0 0 6px #10b981",
                  }}
                />
              </div>

              {/* Room Title & Online Subtitle */}
              <div style={{ minWidth: 0, flex: 1, overflow: "hidden" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0, overflow: "hidden" }}>
                  <h3
                    style={{
                      margin: 0,
                      fontSize: "0.96rem",
                      fontWeight: 800,
                      color: "#0f172a",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      minWidth: 0,
                    }}
                    title={currentRoom.name}
                  >
                    {currentRoom.name}
                  </h3>
                  {currentRoom.isPrivate && (
                    <span
                      style={{
                        fontSize: "0.62rem",
                        fontWeight: 800,
                        padding: "2px 6px",
                        borderRadius: "6px",
                        background: "#eef2ff",
                        border: "1px solid #c7d2fe",
                        color: "#4338ca",
                        flexShrink: 0,
                        letterSpacing: "0.03em",
                      }}
                    >
                      PRIVATE
                    </span>
                  )}
                  {currentRoom.isPrivate && isAdmin && (
                    <span
                      style={{
                        fontSize: "0.62rem",
                        fontWeight: 800,
                        padding: "2px 6px",
                        borderRadius: "6px",
                        background: "#fff7ed",
                        border: "1px solid #fed7aa",
                        color: "#c2410c",
                        flexShrink: 0,
                      }}
                      title="Administrator active"
                    >
                      👑 ADMIN
                    </span>
                  )}
                </div>

                <div
                  style={{
                    fontSize: "0.73rem",
                    color: "#059669",
                    display: "flex",
                    alignItems: "center",
                    gap: "5px",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    marginTop: "2px",
                  }}
                >
                  <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#10b981", display: "inline-block", flexShrink: 0 }} />
                  <span style={{ color: "#475569", overflow: "hidden", textOverflow: "ellipsis" }}>
                    Active now • <strong style={{ color: "#059669" }}>{onlineCount}</strong> {currentRoom.isPrivate ? "student(s)" : "online"}
                  </span>
                </div>
              </div>
            </div>

            {/* Right Header Global Actions */}
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
              {/* Admin Purge Button */}
              {isAdmin && (
                <button
                  type="button"
                  onClick={handlePurgeRoom}
                  style={{
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    borderRadius: "8px",
                    padding: "5px 9px",
                    color: "#dc2626",
                    fontSize: "0.73rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                  title="Admin Action: Purge Messages"
                >
                  <Trash2 size={13} color="#dc2626" />
                  <span className="scm-action-btn-text">Purge</span>
                </button>
              )}

              {/* Admin Blocked Users Manager Button */}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    fetchBlockedStudents();
                    setShowBlockedModal(true);
                  }}
                  style={{
                    background: blockedUserIds.size > 0 ? "#fef2f2" : "#fffbeb",
                    border: blockedUserIds.size > 0 ? "1px solid #fecaca" : "1px solid #fde68a",
                    borderRadius: "8px",
                    padding: "5px 9px",
                    color: blockedUserIds.size > 0 ? "#dc2626" : "#b45309",
                    fontSize: "0.73rem",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    fontWeight: 700,
                  }}
                  title="View & manage blocked students across all rooms"
                >
                  {blockedUserIds.size > 0 ? <ShieldOff size={13} color="#dc2626" /> : <Shield size={13} color="#d97706" />}
                  <span className="scm-action-btn-text">
                    {blockedUserIds.size > 0 ? `${blockedUserIds.size} Blocked` : "Blocked"}
                  </span>
                </button>
              )}

              {/* Student Chat DP & Handle Button */}
              <button
                type="button"
                onClick={() => {
                  setEditingUsername(chatProfile?.chatUsername || "");
                  setAvatarPreview(chatProfile?.avatarUrl || "");
                  setAvatarFile(null);
                  setProfileMsg(null);
                  setShowChatProfileModal(true);
                }}
                style={{
                  background: "#f0f9ff",
                  border: "1px solid #bae6fd",
                  borderRadius: "999px",
                  padding: "3px 10px 3px 4px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
                title="Edit Chat Handle & Profile"
              >
                <div
                  style={{
                    width: "25px",
                    height: "25px",
                    borderRadius: "50%",
                    overflow: "hidden",
                    background: "#0284c7",
                    color: "#fff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "0.72rem",
                    fontWeight: 800,
                    flexShrink: 0,
                  }}
                >
                  {chatProfile?.avatarUrl ? (
                    <img src={chatProfile.avatarUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    (chatProfile?.chatUsername || currentUser?.name || "U").charAt(0).toUpperCase()
                  )}
                </div>
                <span style={{ fontSize: "0.73rem", fontWeight: 700, color: "#0369a1" }}>
                  {chatProfile?.chatUsername ? `@${chatProfile.chatUsername}` : "My Profile"}
                </span>
              </button>

              {/* Sound Chimes Mute / Unmute Toggle */}
              <button
                type="button"
                onClick={toggleSound}
                style={{
                  background: soundEnabled ? "#f0f9ff" : "#fef2f2",
                  border: soundEnabled ? "1px solid #bae6fd" : "1px solid #fecaca",
                  borderRadius: "8px",
                  padding: "5px 9px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  color: soundEnabled ? "#0369a1" : "#dc2626",
                  fontSize: "0.73rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
                title={soundEnabled ? "Chat Sound: ON (Click to Mute)" : "Chat Sound: MUTED (Click to Unmute)"}
                aria-label={soundEnabled ? "Mute Chat Sounds" : "Unmute Chat Sounds"}
              >
                {soundEnabled ? <Volume2 size={13} color="#0284c7" /> : <VolumeX size={13} color="#dc2626" />}
                <span className="scm-action-btn-text">
                  {soundEnabled ? "Sound ON" : "Muted"}
                </span>
              </button>

              {/* Close Button */}
              <button
                type="button"
                onClick={onClose}
                style={{
                  width: "34px",
                  height: "34px",
                  borderRadius: "10px",
                  background: "#fef2f2",
                  border: "1.5px solid #fecaca",
                  color: "#ef4444",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  flexShrink: 0,
                  boxShadow: "0 2px 6px rgba(239, 68, 68, 0.12)",
                  transition: "all 0.15s ease",
                }}
                title="Close Chat (ESC)"
              >
                <X size={17} strokeWidth={2.5} />
              </button>
            </div>
          </div>

          {/* Row 2 (Only when inside a Private Room): Dedicated Room Controls Strip — Zero Overlap */}
          {currentRoom.isPrivate && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                paddingTop: "6px",
                borderTop: "1px dashed #e2e8f0",
                overflowX: "auto",
                scrollbarWidth: "none",
                WebkitOverflowScrolling: "touch",
              }}
            >
              <span style={{ fontSize: "0.7rem", fontWeight: 700, color: "#64748b", marginRight: "2px", whiteSpace: "nowrap" }}>
                Room Controls:
              </span>

              {/* Quick Copy Invite Code Chip */}
              {currentRoom.secretCode && (
                <button
                  type="button"
                  onClick={handleCopySecretKey}
                  style={{
                    background: "#f0f9ff",
                    border: "1px solid #bae6fd",
                    borderRadius: "999px",
                    padding: "3px 10px",
                    color: "#0369a1",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Tap to copy Invite Code"
                >
                  {copiedCode ? <Check size={12} color="#059669" /> : <Copy size={12} color="#0284c7" />}
                  <span>Code: {currentRoom.secretCode}</span>
                </button>
              )}

              {/* Share Private Room Button */}
              {currentRoom.secretCode && (
                <button
                  type="button"
                  onClick={() => handleSharePrivateRoom(currentRoom)}
                  style={{
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    borderRadius: "999px",
                    padding: "3px 10px",
                    color: "#1d4ed8",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Share this Private Chat with peers"
                >
                  <Share2 size={12} color="#2563eb" />
                  <span>Share</span>
                </button>
              )}

              {/* Host or Admin: Rename Chat Button */}
              {(currentRoom.createdBy === currentUser?.id || isAdmin) && (
                <button
                  type="button"
                  onClick={() => openRenameModal(currentRoom)}
                  style={{
                    background: "#f0fdf4",
                    border: "1px solid #bbf7d0",
                    borderRadius: "999px",
                    padding: "3px 10px",
                    color: "#15803d",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Rename this private study room"
                >
                  <Edit2 size={11} color="#16a34a" />
                  <span>Rename</span>
                </button>
              )}

              {/* Host or Admin: Manage Members Button */}
              {(currentRoom.createdBy === currentUser?.id || isAdmin) && (
                <button
                  type="button"
                  onClick={() => openMembersModal(currentRoom)}
                  style={{
                    background: "#faf5ff",
                    border: "1px solid #e9d5ff",
                    borderRadius: "999px",
                    padding: "3px 10px",
                    color: "#7e22ce",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Manage members, add/remove students & reset invite link"
                >
                  <Users size={12} color="#9333ea" />
                  <span>Members</span>
                </button>
              )}

              {/* Host or Admin: Permanently Delete Chat Button */}
              {(currentRoom.createdBy === currentUser?.id || isAdmin) && (
                <button
                  type="button"
                  onClick={handleDeletePrivateRoom}
                  style={{
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    borderRadius: "999px",
                    padding: "3px 10px",
                    color: "#dc2626",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Permanently delete this private chat for all participants"
                >
                  <Trash2 size={12} color="#dc2626" />
                  <span>Delete Chat</span>
                </button>
              )}

              {/* Non-creator Joined Participant: Leave Chat Button */}
              {currentRoom.createdBy !== currentUser?.id && !isAdmin && (
                <button
                  type="button"
                  onClick={handleLeavePrivateRoom}
                  style={{
                    background: "#fffbeb",
                    border: "1px solid #fde68a",
                    borderRadius: "999px",
                    padding: "3px 10px",
                    color: "#b45309",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                  title="Leave this private chat (remains active for host and others)"
                >
                  <LogOut size={12} color="#d97706" />
                  <span>Leave Chat</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* =========================================================
            CHANNELS & STORY TABS BAR (INSTAGRAM PILLS)
            Guarantees ZERO wrap collision on narrow screens
            ========================================================= */}
        <div
          className="scm-tabs-bar"
          style={{
            padding: "8px 16px",
            background: "#f8fafc",
            borderBottom: "1.5px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            overflowX: "auto",
            scrollbarWidth: "none",
            WebkitOverflowScrolling: "touch",
          }}
        >
          {/* Public Chat Tab */}
          <button
            onClick={() => handleSwitchRoom({ id: "public", name: "💬 Public Community Chat", isPrivate: false })}
            style={{
              padding: "6px 14px",
              borderRadius: "999px",
              fontSize: "0.78rem",
              fontWeight: 700,
              cursor: "pointer",
              border: activeTab === "public" ? "1.5px solid #0284c7" : "1.5px solid #e2e8f0",
              background: activeTab === "public" ? "#e0f2fe" : "#ffffff",
              color: activeTab === "public" ? "#0369a1" : "#475569",
              whiteSpace: "nowrap",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              transition: "all 0.18s ease",
            }}
          >
            <span>💬 Public Chat</span>
          </button>

          {/* Private Chat Hub Tab */}
          <button
            onClick={() => setActiveTab("create_join")}
            style={{
              padding: "6px 14px",
              borderRadius: "999px",
              fontSize: "0.78rem",
              fontWeight: 700,
              cursor: "pointer",
              border: activeTab === "create_join" ? "1.5px solid #0284c7" : "1.5px solid #e2e8f0",
              background: activeTab === "create_join" ? "#e0f2fe" : "#ffffff",
              color: activeTab === "create_join" ? "#0369a1" : "#475569",
              whiteSpace: "nowrap",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              transition: "all 0.18s ease",
            }}
          >
            <Lock size={13} color={activeTab === "create_join" ? "#0284c7" : "#64748b"} />
            <span>🔒 Private Chat</span>
          </button>

          {/* Active Private Rooms Quick Switcher Pills */}
          {(Array.isArray(rooms) ? rooms : [])
            .filter((r) => r && r.isPrivate)
            .map((r) => {
              const isActive = currentRoom.id === r.id;
              return (
                <button
                  key={r.id}
                  onClick={() => {
                    if (r.isPrivate && !r.secretCode && !isAdmin) {
                      const code = window.prompt(`Enter Invite Code for "${r.name}":`);
                      if (!code || !code.trim()) return;
                      handleSwitchRoom({ ...r, secretCode: code.trim().toUpperCase() });
                    } else {
                      handleSwitchRoom(r);
                    }
                  }}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "999px",
                    fontSize: "0.76rem",
                    fontWeight: 600,
                    cursor: "pointer",
                    border: isActive ? "1.5px solid #0284c7" : "1.5px solid #e2e8f0",
                    background: isActive ? "#e0f2fe" : "#ffffff",
                    color: isActive ? "#0284c7" : "#64748b",
                    whiteSpace: "nowrap",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    transition: "all 0.18s ease",
                  }}
                  title={isAdmin ? `Admin Super Access (Code: ${r.secretCode || "Bypassed"})` : "Tap to open chat"}
                >
                  <Lock size={11} />
                  <span>{r.name}</span>
                </button>
              );
            })}
        </div>

        {/* 🔒 Session / Auth State Banner */}
        {authError && (
          <div
            style={{
              padding: "9px 16px",
              background: "linear-gradient(90deg, rgba(239, 68, 68, 0.18) 0%, rgba(185, 28, 28, 0.28) 100%)",
              borderBottom: "1px solid rgba(239, 68, 68, 0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              fontSize: "0.8rem",
              color: "#fca5a5",
              fontWeight: 600,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span>🔒</span>
              <span>{authError}</span>
            </div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              {currentUser && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setWsReconnectNonce((n) => n + 1);
                  }}
                  style={{
                    background: "rgba(255, 255, 255, 0.15)",
                    color: "#fff",
                    border: "1px solid rgba(255, 255, 255, 0.3)",
                    padding: "4px 10px",
                    borderRadius: "6px",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  🔄 Reconnect
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (typeof onClose === "function") onClose();
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("fsm:open-auth", { detail: { mode: "signin" } }));
                  }
                }}
                style={{
                  background: "#ef4444",
                  color: "#fff",
                  border: "none",
                  padding: "4px 12px",
                  borderRadius: "6px",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Sign In
              </button>
            </div>
          </div>
        )}

        {/* =========================================================
            PINNED NOTICE BANNER (WHATSAPP BROADCAST STYLE)
            ========================================================= */}
        {chatNotice && chatNotice.text && (
          <div
            style={{
              padding: "7px 16px",
              background: "#eff6ff",
              borderBottom: "1.5px solid #bfdbfe",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              fontSize: "0.78rem",
              color: "#1e3a8a",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flex: 1, minWidth: 0 }}>
              <Megaphone size={14} color="#2563eb" style={{ flexShrink: 0 }} />
              {isEditingNotice ? (
                <input
                  type="text"
                  value={noticeDraft}
                  onChange={(e) => setNoticeDraft(e.target.value)}
                  style={{
                    flex: 1,
                    background: "#ffffff",
                    color: "#0f172a",
                    border: "1.5px solid #93c5fd",
                    borderRadius: "6px",
                    padding: "3px 8px",
                    fontSize: "0.78rem",
                  }}
                />
              ) : (
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <strong style={{ color: "#1d4ed8" }}>Notice:</strong> {chatNotice.text}
                </span>
              )}
            </div>

            {isAdmin && (
              <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                {isEditingNotice ? (
                  <>
                    <button
                      onClick={handleSaveNotice}
                      style={{ background: "#0284c7", color: "#fff", border: "none", borderRadius: "4px", padding: "2px 8px", fontSize: "0.7rem", fontWeight: 700, cursor: "pointer" }}
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setIsEditingNotice(false)}
                      style={{ background: "transparent", color: "#475569", border: "1px solid #cbd5e1", borderRadius: "4px", padding: "2px 8px", fontSize: "0.7rem", cursor: "pointer" }}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setIsEditingNotice(true)}
                    style={{ background: "#dbeafe", color: "#1d4ed8", border: "1px solid #bfdbfe", borderRadius: "4px", padding: "2px 8px", fontSize: "0.7rem", cursor: "pointer", fontWeight: 700 }}
                    title="Edit Notice"
                  >
                    Edit
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* =========================================================
            MAIN BODY (GUEST STATE / POD VIEW / CHAT FEED)
            ========================================================= */}
        {!currentUser ? (
          /* GUEST / UNAUTHENTICATED STATE */
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "30px 20px",
              textAlign: "center",
              gap: "16px",
              background: "#ffffff",
            }}
          >
            <div
              style={{
                width: "68px",
                height: "68px",
                borderRadius: "50%",
                background: "#e0f2fe",
                border: "1.5px solid #bae6fd",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#0284c7",
              }}
            >
              <Users size={32} />
            </div>
            <div style={{ maxWidth: "420px" }}>
              <h3 style={{ margin: "0 0 8px", fontSize: "1.2rem", fontWeight: 800, color: "#0f172a" }}>
                Student Identity Required
              </h3>
              <p style={{ margin: 0, fontSize: "0.85rem", color: "#475569", lineHeight: 1.5 }}>
                Sign in with your student account to discuss engineering notes, share academic blueprints, and collaborate in Private Chats with your peers.
              </p>
            </div>
            <button
              onClick={() => onOpenAuth?.("signin")}
              className="btn-primary"
              style={{ padding: "10px 24px", fontSize: "0.9rem", fontWeight: 700 }}
            >
              Sign In to Enter Chat
            </button>
          </div>
        ) : activeTab === "create_join" ? (
          /* CREATE OR JOIN PRIVATE STUDY CHAT VIEW */
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "24px 20px",
              display: "flex",
              flexDirection: "column",
              gap: "20px",
              background: "#ffffff",
            }}
          >
            <div style={{ textAlign: "center", maxWidth: "520px", margin: "0 auto" }}>
              <div
                style={{
                  width: "58px",
                  height: "58px",
                  borderRadius: "18px",
                  background: "#e0f2fe",
                  border: "1.5px solid #bae6fd",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 12px",
                  color: "#0284c7",
                  boxShadow: "0 10px 25px rgba(2, 132, 199, 0.15)",
                }}
              >
                <Users size={28} />
              </div>
              <h2 style={{ fontSize: "1.3rem", fontWeight: 800, color: "#0f172a", margin: "0 0 6px" }}>
                Private Study Chats
              </h2>
              <p style={{ fontSize: "0.82rem", color: "#475569", margin: 0, lineHeight: 1.5 }}>
                Private chat rooms for focused study sessions. When all members leave or the chat is closed, all messages and shared files are permanently deleted.
              </p>
            </div>

            {joinError && (
              <div style={{ padding: "10px 14px", background: "#fef2f2", border: "1.5px solid #fecaca", borderRadius: "10px", color: "#dc2626", fontSize: "0.82rem", textAlign: "center", fontWeight: 600 }}>
                {joinError}
              </div>
            )}

            {createSuccess && (
              <div style={{ padding: "10px 14px", background: "#ecfdf5", border: "1.5px solid #a7f3d0", borderRadius: "10px", color: "#059669", fontSize: "0.82rem", textAlign: "center", fontWeight: 650 }}>
                {createSuccess}
              </div>
            )}

            {/* Responsive 1 or 2 Columns Grid */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "16px" }}>
              {/* Card 1: Create Private Chat */}
              <div style={{ background: "#f8fafc", border: "1.5px solid #cbd5e1", borderRadius: "16px", padding: "20px", boxShadow: "0 4px 16px rgba(15, 23, 42, 0.05)" }}>
                <h4 style={{ margin: "0 0 14px", fontSize: "0.95rem", fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: "8px" }}>
                  <Plus size={16} color="#0284c7" /> Create Private Chat
                </h4>

                <form onSubmit={handleCreateRoom} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  <div>
                    <label style={{ fontSize: "0.75rem", color: "#475569", display: "block", marginBottom: "4px", fontWeight: 650 }}>
                      Chat Name
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. DBMS Exam Revision"
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                      required
                      style={{ width: "100%", background: "#ffffff", border: "1.5px solid #cbd5e1", color: "#0f172a" }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: "0.75rem", color: "#475569", display: "block", marginBottom: "4px", fontWeight: 650 }}>
                      Invite Passcode (Optional)
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Auto-generated if left blank"
                      value={newRoomSecret}
                      onChange={(e) => setNewRoomSecret(e.target.value)}
                      style={{ width: "100%", background: "#ffffff", border: "1.5px solid #cbd5e1", color: "#0f172a" }}
                    />
                  </div>

                  <button type="submit" disabled={creatingRoom} className="btn-primary" style={{ marginTop: "6px", width: "100%" }}>
                    {creatingRoom ? "Creating..." : "✨ Create Private Chat"}
                  </button>
                </form>
              </div>

              {/* Card 2: Join Private Chat */}
              <div style={{ background: "#f8fafc", border: "1.5px solid #cbd5e1", borderRadius: "16px", padding: "20px", boxShadow: "0 4px 16px rgba(15, 23, 42, 0.05)" }}>
                <h4 style={{ margin: "0 0 14px", fontSize: "0.95rem", fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: "8px" }}>
                  <Key size={16} color="#0284c7" /> Join with Invite Code
                </h4>

                <form onSubmit={handleJoinByCode} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  <div>
                    <label style={{ fontSize: "0.75rem", color: "#475569", display: "block", marginBottom: "4px", fontWeight: 650 }}>
                      Chat Invite Code
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. CHAT-4912"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      required
                      style={{ width: "100%", background: "#ffffff", border: "1.5px solid #cbd5e1", color: "#0f172a" }}
                    />
                  </div>

                  <button type="submit" className="btn-secondary" style={{ marginTop: "24px", width: "100%" }}>
                    🚀 Join Private Chat
                  </button>
                </form>
              </div>
            </div>

            {/* Accessible Private Chats List */}
            {Array.isArray(rooms) && rooms.length > 1 && (
              <div>
                <h4 style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "14px 0 10px" }}>
                  Active Private Chats
                </h4>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "10px" }}>
                  {(Array.isArray(rooms) ? rooms : [])
                    .filter((r) => r && r.isPrivate)
                    .map((r) => (
                      <div
                        key={r.id}
                        onClick={() => {
                          if (r.isPrivate && !r.secretCode && !isAdmin) {
                            const code = window.prompt(`Enter Invite Code for "${r.name}":`);
                            if (!code || !code.trim()) return;
                            handleSwitchRoom({ ...r, secretCode: code.trim().toUpperCase() });
                          } else {
                            handleSwitchRoom(r);
                          }
                        }}
                        style={{
                          background: "#f8fafc",
                          border: "1.5px solid #cbd5e1",
                          borderRadius: "12px",
                          padding: "12px 14px",
                          cursor: "pointer",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "10px",
                          flexWrap: "wrap",
                          transition: "all 0.18s ease",
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1, paddingRight: "8px" }}>
                          <div style={{ fontSize: "0.88rem", fontWeight: 800, color: "#0f172a", textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" }}>
                            {r.name}
                          </div>
                          {r.secretCode ? (
                            <div style={{ fontSize: "0.73rem", color: "#0284c7", fontWeight: 700, marginTop: "2px" }}>
                              Code: {r.secretCode}
                            </div>
                          ) : isAdmin ? (
                            <div style={{ fontSize: "0.73rem", color: "#c2410c", fontWeight: 700, marginTop: "2px" }}>
                              👑 Administrator Access
                            </div>
                          ) : (
                            <div style={{ fontSize: "0.73rem", color: "#64748b", marginTop: "2px" }}>
                              🔒 Passcode Required
                            </div>
                          )}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0, flexWrap: "wrap" }}>
                          <span style={{ fontSize: "0.72rem", color: "#059669", fontWeight: 700 }}>
                            {r.membersCount} Online
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSharePrivateRoom(r);
                            }}
                            style={{
                              background: "#eff6ff",
                              border: "1px solid #bfdbfe",
                              borderRadius: "8px",
                              padding: "4px 8px",
                              color: "#1d4ed8",
                              fontSize: "0.72rem",
                              fontWeight: 700,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              cursor: "pointer",
                              transition: "all 0.15s ease",
                            }}
                            title="Share this Private Chat"
                          >
                            <Share2 size={12} color="#2563eb" />
                            <span>Share</span>
                          </button>
                          {(r.createdBy === currentUser?.id || isAdmin) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openRenameModal(r);
                              }}
                              style={{
                                background: "#f0fdf4",
                                border: "1px solid #bbf7d0",
                                borderRadius: "8px",
                                padding: "4px 8px",
                                color: "#15803d",
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                              }}
                              title="Rename this Private Chat"
                            >
                              <Edit2 size={11} color="#16a34a" />
                              <span>Rename</span>
                            </button>
                          )}
                          {(r.createdBy === currentUser?.id || isAdmin) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openMembersModal(r);
                              }}
                              style={{
                                background: "#faf5ff",
                                border: "1px solid #e9d5ff",
                                borderRadius: "8px",
                                padding: "4px 8px",
                                color: "#7e22ce",
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                              }}
                              title="Manage Members & Link"
                            >
                              <Users size={11} color="#9333ea" />
                              <span>Members</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* REGULAR CHAT FEED & INPUT VIEW */
          <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {/* MESSAGES LIST */}
            <div className="scm-chat-feed">
              {(!Array.isArray(messages) || messages.length === 0) ? (
                <div style={{ textAlign: "center", margin: "auto", color: "#475569", maxWidth: "340px", padding: "24px 20px" }}>
                  <div style={{ fontSize: "2.5rem", marginBottom: "10px" }}>💬</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, color: "#0f172a", marginBottom: "6px" }}>
                    Welcome to {currentRoom?.name || "Community Chat"}!
                  </div>
                  <div style={{ fontSize: "0.82rem", color: "#64748b", lineHeight: 1.5 }}>
                    Be the first to say hi, ask a question regarding exam topics, or share an academic note with classmates.
                  </div>
                </div>
              ) : (
                (Array.isArray(messages) ? messages : []).filter(Boolean).map((msg, index) => {
                  const isMine = msg?.sender?.id === currentUser?.id;
                  const senderRole = msg?.sender?.role || "student";
                  const isOfficialAdminMsg = Boolean(
                    msg?.sender?.id?.startsWith("sys_admin_") ||
                    msg?.sender?.isOfficialAdmin ||
                    msg?.sender?.isAdmin ||
                    senderRole === "admin" ||
                    senderRole === "half_admin" ||
                    (msg?.sender?.name && /admin|adm\s*\(|telegram/i.test(msg?.sender?.name)) ||
                    (msg?.telegramMsgId && (msg?.sender?.id?.startsWith("sys_admin_") || senderRole === "admin"))
                  );
                  const senderIsAdmin = isOfficialAdminMsg || msg?.sender?.isAdmin || senderRole === "admin" || senderRole === "half_admin";
                  const senderColor = isMine ? "#ffffff" : isOfficialAdminMsg ? "#f59e0b" : getUsernameColor(msg?.sender?.id, msg?.sender?.name);

                  // Date separator detection
                  const prevMsg = index > 0 ? messages[index - 1] : null;
                  const currentDate = msg?.createdAt ? new Date(msg.createdAt).toDateString() : "";
                  const prevDate = prevMsg?.createdAt ? new Date(prevMsg.createdAt).toDateString() : "";
                  const showDateSeparator = currentDate && currentDate !== prevDate;

                  return (
                    <React.Fragment key={msg.id}>
                      {/* Centered Date Separator Pill */}
                      {showDateSeparator && (
                        <div style={{ textAlign: "center", margin: "8px 0" }}>
                          <span
                            style={{
                              background: "#e2e8f0",
                              border: "1px solid #cbd5e1",
                              padding: "3px 12px",
                              borderRadius: "999px",
                              fontSize: "0.68rem",
                              fontWeight: 700,
                              color: "#334155",
                              letterSpacing: "0.3px",
                              boxShadow: "0 1px 4px rgba(15, 23, 42, 0.06)",
                            }}
                          >
                            {formatDateSeparator(msg.createdAt)}
                          </span>
                        </div>
                      )}

                      {/* Single Message Row */}
                      <div className="scm-bubble-row" id={`scm-msg-${msg.id}`}>
                        <div
                          className={`scm-bubble-wrap ${isMine ? "mine" : "theirs"}`}
                          onDoubleClick={() => handleBubbleDoubleTap(msg)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMessageActionId((prev) => (prev === msg.id ? null : msg.id));
                          }}
                        >
                          {/* Floating Instagram Double-Tap Pop Heart */}
                          {floatingHeartMsgId === msg.id && (
                            <div className="scm-floating-heart">❤️</div>
                          )}

                          {/* Student Avatar for Received Messages (Tap to View Profile) */}
                          {!isMine && (
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                if (msg.sender) {
                                  setViewingProfile(isOfficialAdminMsg ? { ...msg.sender, name: "👑 OFFICIAL ADMIN", isAdmin: true, isOfficialAdmin: true, role: "admin", username: "" } : msg.sender);
                                }
                              }}
                              style={{
                                width: "32px",
                                height: "32px",
                                borderRadius: "50%",
                                background: isOfficialAdminMsg ? "linear-gradient(135deg, #f59e0b, #ea580c)" : senderColor,
                                color: "#fff",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: "0.78rem",
                                fontWeight: 800,
                                flexShrink: 0,
                                cursor: "pointer",
                                boxShadow: isOfficialAdminMsg ? "0 2px 10px rgba(245, 158, 11, 0.45)" : "0 2px 8px rgba(0,0,0,0.3)",
                                transition: "transform 0.15s ease",
                                overflow: "hidden",
                              }}
                              title={isOfficialAdminMsg ? "Official Administrator Desk" : `View ${msg.sender?.name || "Student"}'s Profile`}
                            >
                              {isOfficialAdminMsg ? (
                                <Crown size={15} color="#fff" />
                              ) : msg.sender?.photoUrl ? (
                                <img
                                  src={msg.sender.photoUrl}
                                  alt=""
                                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                                />
                              ) : (
                                (msg.sender?.name || "S").charAt(0).toUpperCase()
                              )}
                            </div>
                          )}

                          {/* Floating Instagram/WhatsApp Reaction & Action Bar */}
                          {!msg.isDeleted && (
                            <div className={`scm-hover-actions ${activeMessageActionId === msg.id ? "active" : ""}`}>
                              {/* Quick Reaction Emojis */}
                              {["❤️", "👍", "😂", "🔥", "📚", "🙏"].map((emoji) => (
                                <button
                                  key={emoji}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleQuickReaction(emoji, msg);
                                  }}
                                  style={{
                                    background: "none",
                                    border: "none",
                                    fontSize: "0.85rem",
                                    cursor: "pointer",
                                    padding: "2px 4px",
                                    transition: "transform 0.15s ease",
                                  }}
                                  title={`React ${emoji}`}
                                >
                                  {emoji}
                                </button>
                              ))}

                              {/* Separator */}
                              <div style={{ width: "1px", height: "14px", background: "rgba(255,255,255,0.2)", margin: "0 2px" }} />

                              {/* Swipe / Click to Reply Action */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleStartReply(msg);
                                }}
                                style={{
                                  background: "rgba(56, 189, 248, 0.12)",
                                  border: "1px solid rgba(56, 189, 248, 0.3)",
                                  borderRadius: "6px",
                                  color: "var(--accent-cyan)",
                                  cursor: "pointer",
                                  padding: "2px 6px",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "3px",
                                  fontSize: "0.68rem",
                                  fontWeight: 600,
                                }}
                                title="Reply to message"
                              >
                                <CornerUpLeft size={11} />
                                <span>Reply</span>
                              </button>

                              {/* Prominent Edit Action (if mine or admin) */}
                              {(isMine || isAdmin) && !editingMessageId && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingMessageId(msg.id);
                                    setEditText(msg.text);
                                  }}
                                  style={{
                                    background: "rgba(52, 211, 153, 0.18)",
                                    border: "1px solid rgba(52, 211, 153, 0.4)",
                                    borderRadius: "6px",
                                    color: "#34d399",
                                    cursor: "pointer",
                                    padding: "2px 7px",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "3px",
                                    fontSize: "0.68rem",
                                    fontWeight: 700,
                                  }}
                                  title={isAdmin && !isMine ? "Admin Edit Message" : "Edit Message"}
                                >
                                  <Edit2 size={11} />
                                  <span>Edit</span>
                                </button>
                              )}

                              {/* Prominent Delete Action (if mine or admin) */}
                              {(isMine || isAdmin) && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteMessage(msg.id);
                                  }}
                                  style={{
                                    background: "rgba(239, 68, 68, 0.18)",
                                    border: "1px solid rgba(239, 68, 68, 0.4)",
                                    borderRadius: "6px",
                                    color: "#f87171",
                                    cursor: "pointer",
                                    padding: "2px 7px",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "3px",
                                    fontSize: "0.68rem",
                                    fontWeight: 700,
                                  }}
                                  title="Delete this message"
                                >
                                  <Trash2 size={11} />
                                  <span>Delete</span>
                                </button>
                              )}

                              {/* More Context Options Toggle */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMessageContextMenuId((prev) => (prev === msg.id ? null : msg.id));
                                }}
                                style={{
                                  background: "#f1f5f9",
                                  border: "1px solid #cbd5e1",
                                  borderRadius: "6px",
                                  color: "#334155",
                                  cursor: "pointer",
                                  padding: "2px 5px",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                                title="More options & moderation"
                              >
                                <MoreVertical size={12} />
                              </button>
                            </div>
                          )}

                          {/* Bubble Container */}
                          <div style={{ display: "flex", flexDirection: "column", maxWidth: "100%" }}>
                            <div
                              className={`scm-bubble-content ${isMine ? "mine" : "theirs"}`}
                              style={{
                                padding: "9px 13px 7px 13px",
                                maxWidth: "100%",
                                wordBreak: "break-word",
                              }}
                            >
                              {/* Header for Received Messages (Sender Name + Badges) */}
                              {!isMine && (
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "6px",
                                    marginBottom: "4px",
                                    fontSize: "0.74rem",
                                    cursor: "pointer",
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (msg.sender) {
                                      setViewingProfile(isOfficialAdminMsg ? { ...msg.sender, name: "👑 OFFICIAL ADMIN", isAdmin: true, isOfficialAdmin: true, role: "admin", username: "" } : msg.sender);
                                    }
                                  }}
                                >
                                  {isOfficialAdminMsg ? (
                                    <span
                                      style={{
                                        background: "linear-gradient(135deg, rgba(245, 158, 11, 0.25), rgba(234, 88, 12, 0.25))",
                                        border: "1px solid rgba(245, 158, 11, 0.5)",
                                        color: "#f59e0b",
                                        padding: "2px 8px",
                                        borderRadius: "5px",
                                        fontSize: "0.72rem",
                                        fontWeight: 800,
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: "4px",
                                      }}
                                    >
                                      <Crown size={11} /> 👑 OFFICIAL ADMIN
                                    </span>
                                  ) : (
                                    <>
                                      <span style={{ fontWeight: 800, color: senderColor }}>
                                        {msg.sender?.name || "Student Scholar"}
                                      </span>

                                      <span style={{ color: "var(--text-dim)", fontSize: "0.68rem" }}>
                                        • {msg.sender?.branch || "Engg"} {msg.sender?.year || ""}
                                      </span>
                                    </>
                                  )}

                                  {!senderIsAdmin && isUserBlocked(msg.sender?.id || msg.senderId) && (
                                    <span
                                      style={{
                                        background: "rgba(239, 68, 68, 0.2)",
                                        border: "1px solid rgba(239, 68, 68, 0.5)",
                                        color: "#f87171",
                                        padding: "1px 6px",
                                        borderRadius: "4px",
                                        fontSize: "0.6rem",
                                        fontWeight: 800,
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: "3px",
                                      }}
                                      title="This student is currently restricted/blocked from chat"
                                    >
                                      <ShieldOff size={8} /> RESTRICTED
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Quoted Reply Box (WhatsApp / Instagram Style) */}
                              {msg.replyTo && (
                                <div
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    scrollToMessage(msg.replyTo.id);
                                  }}
                                  style={{
                                    marginBottom: "6px",
                                    padding: "6px 10px",
                                    borderRadius: "8px",
                                    background: isMine ? "rgba(0,0,0,0.22)" : "rgba(15,23,42,0.65)",
                                    borderLeft: "3px solid #38bdf8",
                                    cursor: "pointer",
                                    fontSize: "0.74rem",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "2px",
                                  }}
                                  title="Tap to jump to quoted message"
                                >
                                  <span style={{ fontWeight: 800, color: "#38bdf8" }}>
                                    {(msg.replyTo.senderName || "Scholar").replace(/\(?🛡️\s*Telegram\s*Admin\)?/gi, "🛡️ Admin").replace(/Telegram Admin/gi, "Admin")}
                                  </span>
                                  <span style={{ opacity: 0.85, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    {msg.replyTo.type === "audio"
                                      ? "🎙️ Voice Note"
                                      : msg.replyTo.type === "note"
                                      ? "📚 Academic Note"
                                      : msg.replyTo.type === "pdf"
                                      ? `📎 ${msg.replyTo.fileName || "PDF Document"}`
                                      : msg.replyTo.type === "image"
                                      ? "📷 Photo"
                                      : msg.replyTo.text || "Message"}
                                  </span>
                                </div>
                              )}

                              {/* Editing Form Inline */}
                              {editingMessageId === msg.id ? (
                                <div style={{ display: "flex", flexDirection: "column", gap: "6px", minWidth: "200px" }}>
                                  <input
                                    type="text"
                                    value={editText}
                                    onChange={(e) => setEditText(e.target.value)}
                                    style={{
                                      background: "#080c16",
                                      color: "#fff",
                                      border: "1px solid rgba(255,255,255,0.25)",
                                      borderRadius: "6px",
                                      padding: "6px 8px",
                                      fontSize: "0.82rem",
                                    }}
                                    autoFocus
                                  />
                                  <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                                    <button
                                      onClick={() => handleSaveEdit(msg.id)}
                                      style={{ background: "#10b981", color: "#fff", border: "none", borderRadius: "4px", padding: "3px 8px", fontSize: "0.72rem", cursor: "pointer", fontWeight: 700 }}
                                    >
                                      Save
                                    </button>
                                    <button
                                      onClick={() => setEditingMessageId(null)}
                                      style={{ background: "transparent", color: "#cbd5e1", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "4px", padding: "3px 8px", fontSize: "0.72rem", cursor: "pointer" }}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                renderMessageContent(msg, isMine)
                              )}

                              {/* Timestamp & WhatsApp Double Checkmarks */}
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "flex-end",
                                  gap: "5px",
                                  marginTop: "4px",
                                  fontSize: "0.72rem",
                                  fontWeight: 600,
                                  color: isMine ? "#e0f2fe" : "#64748b",
                                }}
                              >
                                {msg.isEdited && <span style={{ fontStyle: "italic", opacity: 0.85 }}>(edited)</span>}
                                <span>{formatMessageTime(msg.createdAt)}</span>
                                {isMine && !msg.isDeleted && (
                                  <span
                                    style={{
                                      color: msg.status === "read" ? "#38bdf8" : "#e0f2fe",
                                      fontWeight: 900,
                                      fontSize: "0.78rem",
                                      letterSpacing: "-1px",
                                    }}
                                    title={
                                      msg.status === "read"
                                        ? "Read by classmates (Blue ticks)"
                                        : msg.status === "delivered"
                                        ? "Delivered to room"
                                        : "Sent"
                                    }
                                  >
                                    {msg.status === "sent" ? "✓" : "✓✓"}
                                  </span>
                                )}

                                {/* 3-Dots Action Menu Trigger on Bubble */}
                                {!msg.isDeleted && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setMessageContextMenuId((prev) => (prev === msg.id ? null : msg.id));
                                    }}
                                    style={{
                                      background: "transparent",
                                      border: "none",
                                      color: isMine ? "rgba(255, 255, 255, 0.7)" : "var(--text-dim)",
                                      cursor: "pointer",
                                      padding: "0 1px",
                                      display: "inline-flex",
                                      alignItems: "center",
                                      marginLeft: "3px",
                                    }}
                                    title="Message options"
                                  >
                                    <MoreVertical size={11} />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Context Popup Menu */}
                            {messageContextMenuId === msg.id && (
                              <div className="scm-msg-context-menu" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => {
                                    handleStartReply(msg);
                                    setMessageContextMenuId(null);
                                  }}
                                >
                                  <CornerUpLeft size={13} color="#38bdf8" />
                                  <span>Reply</span>
                                </button>

                                {(isMine || isAdmin) && !msg.isDeleted && (
                                  <button
                                    onClick={() => {
                                      setEditingMessageId(msg.id);
                                      setEditText(msg.text);
                                      setMessageContextMenuId(null);
                                    }}
                                  >
                                    <Edit2 size={13} color="#34d399" />
                                    <span>Edit Message</span>
                                  </button>
                                )}

                                {(isMine || isAdmin) && !msg.isDeleted && (
                                  <button
                                    onClick={() => {
                                      handleDeleteMessage(msg.id);
                                      setMessageContextMenuId(null);
                                    }}
                                    style={{ color: "#f87171" }}
                                  >
                                    <Trash2 size={13} color="#f87171" />
                                    <span>Delete Message</span>
                                  </button>
                                )}

                                {isAdmin && msg.sender?.id && (
                                  <button
                                    onClick={() => {
                                      handleDeleteAllByUser(msg.sender?.id, msg.sender?.name || "Student");
                                      setMessageContextMenuId(null);
                                    }}
                                    style={{ color: "#ef4444", borderTop: "1px solid rgba(255, 255, 255, 0.08)" }}
                                    title="Admin Action: Purge all messages from this user"
                                  >
                                    <Trash2 size={13} color="#ef4444" />
                                    <span>Delete ALL by {msg.sender?.name || "User"}</span>
                                  </button>
                                )}

                                {isAdmin && !isMine && msg.sender?.id && (
                                  <button
                                    onClick={() => {
                                      handleToggleBlockStudent(msg.sender?.id, msg.sender?.name);
                                      setMessageContextMenuId(null);
                                    }}
                                    style={{ color: isUserBlocked(msg.sender?.id) ? "#34d399" : "#f59e0b" }}
                                  >
                                    {isUserBlocked(msg.sender?.id) ? (
                                      <>
                                        <UserCheck size={13} color="#34d399" />
                                        <span>Unblock Student</span>
                                      </>
                                    ) : (
                                      <>
                                        <ShieldOff size={13} color="#f59e0b" />
                                        <span>Block Student</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            )}

                            {/* WhatsApp & Instagram Reaction Pills below bubble */}
                            {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  gap: "4px",
                                  marginTop: "3px",
                                  justifyContent: isMine ? "flex-end" : "flex-start",
                                }}
                              >
                                {Object.entries(msg.reactions).map(([emoji, userIds]) => {
                                  if (!Array.isArray(userIds) || userIds.length === 0) return null;
                                  const didIReact = userIds.includes(currentUser?.id);
                                  return (
                                    <button
                                      key={emoji}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleQuickReaction(emoji, msg);
                                      }}
                                      style={{
                                        background: didIReact ? "rgba(99, 102, 241, 0.12)" : "#ffffff",
                                        border: didIReact ? "1.5px solid #6366f1" : "1.5px solid #e2e8f0",
                                        borderRadius: "999px",
                                        padding: "2px 7px",
                                        fontSize: "0.72rem",
                                        color: didIReact ? "#4338ca" : "#1e293b",
                                        cursor: "pointer",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: "4px",
                                        boxShadow: didIReact ? "0 2px 8px rgba(99, 102, 241, 0.25)" : "0 2px 6px rgba(15, 23, 42, 0.06)",
                                        transform: didIReact ? "scale(1.05)" : "scale(1)",
                                        transition: "all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)",
                                      }}
                                      title={didIReact ? "You reacted. Tap to remove." : "Tap to react."}
                                    >
                                      <span>{emoji}</span>
                                      <span style={{ fontSize: "0.68rem", fontWeight: 700, color: didIReact ? "#4f46e5" : "#64748b" }}>
                                        {userIds.length}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* LIVE TYPING INDICATOR (INSTAGRAM / WHATSAPP STYLE) */}
            {typingUsers.size > 0 && (
              <div
                style={{
                  padding: "5px 20px",
                  background: "rgba(11, 16, 27, 0.9)",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: "0.74rem",
                  color: "var(--accent-cyan)",
                }}
              >
                <div style={{ display: "inline-flex", gap: "3px", alignItems: "center" }}>
                  <span className="scm-dot" />
                  <span className="scm-dot" />
                  <span className="scm-dot" />
                </div>
                <span>
                  <strong>{Array.from(typingUsers).join(", ")}</strong> {typingUsers.size === 1 ? "is" : "are"} typing...
                </span>
              </div>
            )}

            {/* RESTRICTED NOTICE BAR */}
            {isBlocked && (
              <div style={{ padding: "10px 18px", background: "rgba(239, 68, 68, 0.2)", borderTop: "1px solid rgba(239, 68, 68, 0.4)", color: "#fca5a5", fontSize: "0.8rem", textAlign: "center" }}>
                🚫 You have been restricted from participating in chat by the Administrator.
              </div>
            )}

            {/* QUICK EMOJI PICKER DRAWER */}
            {showEmojiPicker && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  padding: "10px 14px",
                  background: "#ffffff",
                  borderTop: "1px solid #e2e8f0",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: "6px",
                  maxHeight: "152px",
                  overflowY: "auto",
                  WebkitOverflowScrolling: "touch",
                  boxShadow: "0 -8px 24px rgba(15, 23, 42, 0.08)",
                  zIndex: 25,
                }}
              >
                {POPULAR_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleQuickReaction(emoji);
                    }}
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: "10px",
                      width: "38px",
                      height: "38px",
                      fontSize: "1.25rem",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      transition: "transform 0.12s ease, background 0.12s ease",
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {/* WhatsApp Style Replying To Banner */}
            {replyingTo && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 16px",
                  background: "rgba(15, 23, 42, 0.96)",
                  borderTop: "1px solid rgba(255, 255, 255, 0.08)",
                  borderLeft: "4px solid var(--accent-cyan)",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: "0.72rem", color: "var(--accent-cyan)", fontWeight: 700 }}>
                    Replying to {replyingTo.senderName}
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "#cbd5e1", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {replyingTo.type === "audio"
                      ? "🎙️ Voice Note"
                      : replyingTo.type === "note"
                      ? "📚 Academic Note"
                      : replyingTo.type === "pdf"
                      ? `📎 ${replyingTo.fileName || "PDF Document"}`
                      : replyingTo.type === "image"
                      ? "📷 Photo"
                      : replyingTo.text}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-dim)",
                    cursor: "pointer",
                    padding: "4px",
                  }}
                  title="Cancel Reply"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {/* Inactivity Idle Timeout Alert */}
            {isIdleTimeout && (
              <div
                style={{
                  padding: "10px 16px",
                  background: "rgba(245, 158, 11, 0.16)",
                  borderTop: "1px solid rgba(245, 158, 11, 0.35)",
                  borderBottom: "1px solid rgba(245, 158, 11, 0.35)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.82rem", color: "#fcd34d" }}>
                  <Clock size={16} />
                  <span>Disconnected due to 30 minutes of inactivity.</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsIdleTimeout(false);
                    if (currentUser) {
                      loadRoomsAndNotice();
                      handleSwitchRoom(currentRoom);
                    }
                  }}
                  style={{
                    background: "#f59e0b",
                    color: "#000",
                    border: "none",
                    borderRadius: "6px",
                    padding: "4px 10px",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Reconnect
                </button>
              </div>
            )}

            {/* =========================================================
                FLOATING INPUT BAR (INSTAGRAM DM & WHATSAPP HYBRID)
                ========================================================= */}
            <form
              onSubmit={handleSendMessage}
              style={{
                position: "relative",
                padding: "10px 16px max(12px, env(safe-area-inset-bottom, 12px)) 16px",
                background: "#ffffff",
                borderTop: "1.5px solid #e2e8f0",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              {/* Mention Suggestions Popover */}
              {showMentionDropdown && mentionSuggestions.length > 0 && (
                <div
                  style={{
                    position: "absolute",
                    bottom: "calc(100% + 6px)",
                    left: "16px",
                    right: "16px",
                    maxHeight: "220px",
                    overflowY: "auto",
                    background: "#ffffff",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "14px",
                    boxShadow: "0 10px 30px rgba(15, 23, 42, 0.15)",
                    padding: "6px",
                    zIndex: 60,
                    display: "flex",
                    flexDirection: "column",
                    gap: "2px",
                  }}
                >
                  <div
                    style={{
                      padding: "4px 8px",
                      fontSize: "0.7rem",
                      color: "#0284c7",
                      fontWeight: 700,
                      letterSpacing: "0.5px",
                      textTransform: "uppercase",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span>Mention Member or Admin (@)</span>
                    <span style={{ fontSize: "0.66rem", color: "#64748b", textTransform: "none" }}>Tap or Tab to choose</span>
                  </div>
                  {mentionSuggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => insertMention(item.tag)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                        padding: "7px 10px",
                        borderRadius: "8px",
                        background: "transparent",
                        border: "none",
                        cursor: "pointer",
                        textAlign: "left",
                        width: "100%",
                        transition: "background 0.15s ease",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = "#f1f5f9")}
                      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                    >
                      <div
                        style={{
                          width: "28px",
                          height: "28px",
                          borderRadius: "50%",
                          background: item.color ? `${item.color}20` : "#e0f2fe",
                          border: `1px solid ${item.color || "#bae6fd"}`,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "0.82rem",
                          color: item.color || "#0284c7",
                          flexShrink: 0,
                          overflow: "hidden",
                        }}
                      >
                        {item.photoUrl ? (
                          <img src={item.photoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                        ) : (
                          item.badge || (item.name || "U").charAt(0).toUpperCase()
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <span style={{ fontSize: "0.84rem", fontWeight: 700, color: item.color || "#0284c7" }}>
                            {item.tag}
                          </span>
                          <span style={{ fontSize: "0.76rem", color: "#334155", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {item.name}
                          </span>
                        </div>
                        <span style={{ fontSize: "0.7rem", color: "#64748b" }}>
                          {item.subtitle}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                style={{ display: "none" }}
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
              />

              {isRecording ? (
                /* LIVE VOICE NOTE RECORDING TOOLBAR */
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    background: "rgba(239, 68, 68, 0.12)",
                    border: "1px solid rgba(239, 68, 68, 0.35)",
                    borderRadius: "28px",
                    padding: "6px 14px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span
                      className="scm-record-pulse"
                      style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#ef4444", display: "inline-block" }}
                    />
                    <span style={{ fontSize: "0.86rem", fontWeight: 700, color: "#fca5a5", fontFamily: "var(--font-mono)" }}>
                      {Math.floor(recordingDuration / 60)}:{(recordingDuration % 60).toString().padStart(2, "0")}
                    </span>
                    <span style={{ fontSize: "0.76rem", color: "var(--text-dim)", marginLeft: "4px" }}>
                      Recording Voice Note...
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <button
                      type="button"
                      onClick={cancelRecording}
                      style={{
                        background: "rgba(255,255,255,0.08)",
                        border: "none",
                        borderRadius: "50%",
                        width: "32px",
                        height: "32px",
                        color: "#cbd5e1",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                      title="Cancel Recording"
                    >
                      <X size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={sendRecording}
                      style={{
                        background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                        border: "none",
                        borderRadius: "50%",
                        width: "34px",
                        height: "34px",
                        color: "#fff",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxShadow: "0 2px 10px rgba(16, 185, 129, 0.4)",
                      }}
                      title="Send Voice Note"
                    >
                      <Check size={18} />
                    </button>
                  </div>
                </div>
              ) : (
                /* REGULAR INPUT PILL */
                <>
                  <div
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      background: "#f8fafc",
                      border: "1.5px solid #cbd5e1",
                      borderRadius: "28px",
                      padding: "4px 8px 4px 12px",
                      gap: "8px",
                      minWidth: 0,
                      transition: "border-color 0.2s ease, background 0.2s ease",
                    }}
                  >
                    {/* Media Attachment Button */}
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingFile || isBlocked}
                      style={{
                        background: "none",
                        border: "none",
                        color: uploadingFile ? "#0284c7" : "#64748b",
                        cursor: "pointer",
                        padding: "6px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        borderRadius: "50%",
                      }}
                      title="Attach Academic PDF Note or Image (Up to 50 MB)"
                    >
                      {uploadingFile ? <RefreshCw size={18} className="spin" /> : <Paperclip size={18} />}
                    </button>

                    {/* Text Input */}
                    <input
                      ref={textInputRef}
                      type="text"
                      className="scm-pill-input"
                      placeholder={isBlocked ? "Participation restricted" : `Message ${currentRoom.name}...`}
                      value={messageText}
                      onChange={handleInputChange}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setShowMentionDropdown(false);
                        } else if (e.key === "Tab" && showMentionDropdown && mentionSuggestions.length > 0) {
                          e.preventDefault();
                          insertMention(mentionSuggestions[0].tag);
                        } else if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          if (showMentionDropdown && mentionSuggestions.length > 0 && mentionQuery) {
                            insertMention(mentionSuggestions[0].tag);
                          } else {
                            handleSendMessage(e);
                          }
                        }
                      }}
                      disabled={isBlocked}
                      style={{
                        flex: 1,
                        background: "transparent",
                        border: "none",
                        outline: "none",
                        color: "#0f172a",
                        fontSize: "0.9rem",
                        fontFamily: "inherit",
                        minWidth: 0,
                      }}
                    />

                    {/* Emoji Drawer Toggle */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowEmojiPicker((prev) => !prev);
                      }}
                      disabled={isBlocked}
                      style={{
                        background: "none",
                        border: "none",
                        color: showEmojiPicker ? "#0284c7" : "#64748b",
                        cursor: "pointer",
                        padding: "6px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        borderRadius: "50%",
                      }}
                      title="Insert Emoji"
                    >
                      <Smile size={18} />
                    </button>
                  </div>

                  {/* Send or Voice Note Mic Button */}
                  {messageText.trim() ? (
                    <button
                      type="submit"
                      disabled={isBlocked}
                      style={{
                        width: "42px",
                        height: "42px",
                        borderRadius: "50%",
                        border: "none",
                        background: "linear-gradient(135deg, #06b6d4 0%, #3b82f6 50%, #6366f1 100%)",
                        color: "#fff",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        boxShadow: "0 4px 16px rgba(6, 182, 212, 0.4)",
                        transition: "all 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
                        transform: "scale(1.05)",
                      }}
                      title="Send Message"
                    >
                      <Send size={17} style={{ marginLeft: "1px" }} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startRecording}
                      disabled={isBlocked || uploadingFile}
                      style={{
                        width: "42px",
                        height: "42px",
                        borderRadius: "50%",
                        border: "none",
                        background: "linear-gradient(135deg, #06b6d4 0%, #3b82f6 50%, #6366f1 100%)",
                        color: "#fff",
                        cursor: isBlocked ? "default" : "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        boxShadow: "0 4px 16px rgba(6, 182, 212, 0.4)",
                        transition: "transform 0.15s ease",
                      }}
                      title="Tap to record Voice Note"
                    >
                      <Mic size={18} />
                    </button>
                  )}
                </>
              )}
            </form>
          </div>
        )}
      </div>

      {/* =========================================================
          STUDENT PROFILE MODAL (AVATAR TAP)
          ========================================================= */}
      {viewingProfile && (
        <div
          onClick={() => setViewingProfile(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1500,
            background: "rgba(0,0,0,0.8)",
            backdropFilter: "blur(10px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: "340px",
              background: "#0f172a",
              border: "1px solid rgba(255,255,255,0.15)",
              borderRadius: "20px",
              padding: "24px 20px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              boxShadow: "0 20px 50px rgba(0,0,0,0.7)",
            }}
          >
            <div
              style={{
                width: "64px",
                height: "64px",
                borderRadius: "50%",
                background: (viewingProfile.isAdmin || viewingProfile.role === "admin" || viewingProfile.isOfficialAdmin || viewingProfile.id?.startsWith("sys_admin_") || (viewingProfile.name && /admin/i.test(viewingProfile.name)))
                  ? "linear-gradient(135deg, #f59e0b, #ea580c)"
                  : getUsernameColor(viewingProfile.id, viewingProfile.name),
                color: "#fff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "1.6rem",
                fontWeight: 800,
                marginBottom: "10px",
                boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
                overflow: "hidden",
              }}
            >
              {(viewingProfile.isAdmin || viewingProfile.role === "admin" || viewingProfile.isOfficialAdmin || viewingProfile.id?.startsWith("sys_admin_") || (viewingProfile.name && /admin/i.test(viewingProfile.name))) ? (
                <Crown size={28} color="#fff" />
              ) : viewingProfile.photoUrl ? (
                <img
                  src={viewingProfile.photoUrl}
                  alt=""
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              ) : (
                (viewingProfile.name || "S").charAt(0).toUpperCase()
              )}
            </div>
            <h3 style={{ margin: "0 0 2px", fontSize: "1.1rem", fontWeight: 800, color: "#fff" }}>
              {(viewingProfile.isAdmin || viewingProfile.role === "admin" || viewingProfile.isOfficialAdmin || viewingProfile.id?.startsWith("sys_admin_") || (viewingProfile.name && /admin/i.test(viewingProfile.name)))
                ? "👑 OFFICIAL ADMIN"
                : (viewingProfile.name || "Student Scholar")}
            </h3>
            {viewingProfile.username && !(viewingProfile.isAdmin || viewingProfile.role === "admin" || viewingProfile.isOfficialAdmin || viewingProfile.id?.startsWith("sys_admin_") || (viewingProfile.name && /admin/i.test(viewingProfile.name))) && (
              <div style={{ fontSize: "0.82rem", color: "#38bdf8", fontWeight: 700, marginBottom: "4px" }}>
                @{viewingProfile.username}
              </div>
            )}
            <div style={{ fontSize: "0.78rem", color: "var(--accent-cyan)", fontWeight: 700, marginBottom: "12px" }}>
              {(viewingProfile.isAdmin || viewingProfile.role === "admin" || viewingProfile.isOfficialAdmin || viewingProfile.id?.startsWith("sys_admin_") || (viewingProfile.name && /admin/i.test(viewingProfile.name)))
                ? "Authority Desk • Verified System Admin"
                : "🎓 Verified Student Scholar"}
            </div>

            <div style={{ width: "100%", background: "rgba(255,255,255,0.04)", borderRadius: "12px", padding: "12px", marginBottom: "16px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "0.8rem", color: "#cbd5e1" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>Branch:</span>
                <strong>{viewingProfile.branch || "General / CSE"}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>Year:</span>
                <strong>{viewingProfile.year || "B.Tech"}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>College:</span>
                <strong style={{ maxWidth: "160px", textOverflow: "ellipsis", overflow: "hidden", whiteSpace: "nowrap" }}>
                  {viewingProfile.college || "Campus"}
                </strong>
              </div>
            </div>

            <div style={{ display: "flex", gap: "8px", width: "100%" }}>
              <button
                type="button"
                onClick={() => {
                  const tag = viewingProfile.username ? `@${viewingProfile.username}` : `@${(viewingProfile.name || "Student").split(" ")[0]}`;
                  setMessageText((prev) => `${tag} ` + prev);
                  setViewingProfile(null);
                  textInputRef.current?.focus();
                }}
                className="btn-primary"
                style={{ flex: 1, padding: "8px", fontSize: "0.82rem" }}
              >
                Mention {viewingProfile.username ? `@${viewingProfile.username}` : `@${(viewingProfile.name || "Student").split(" ")[0]}`}
              </button>
              <button
                type="button"
                onClick={() => setViewingProfile(null)}
                className="btn-secondary"
                style={{ padding: "8px 14px", fontSize: "0.82rem" }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          CHAT PROFILE & DP MODAL (TURSO EDGE STORED)
          ========================================================= */}
      {showChatProfileModal && (
        <div
          onClick={() => setShowChatProfileModal(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.75)",
            backdropFilter: "blur(6px)",
            zIndex: 100010,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#ffffff",
              border: "1.5px solid #cbd5e1",
              borderRadius: "20px",
              padding: "24px",
              maxWidth: "380px",
              width: "100%",
              boxShadow: "0 25px 70px -15px rgba(15, 23, 42, 0.25)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              position: "relative",
            }}
          >
            {/* Close button */}
            <button
              onClick={() => setShowChatProfileModal(false)}
              style={{
                position: "absolute",
                top: "16px",
                right: "16px",
                background: "#fef2f2",
                border: "1.5px solid #fecaca",
                borderRadius: "50%",
                width: "32px",
                height: "32px",
                color: "#ef4444",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={16} strokeWidth={2.5} />
            </button>

            <h3 style={{ margin: "0 0 4px", fontSize: "1.15rem", fontWeight: 800, color: "#0f172a" }}>
              Chat Profile & Photo
            </h3>
            <p style={{ margin: "0 0 16px", fontSize: "0.78rem", color: "#64748b" }}>
              Customize your public chat avatar & handle
            </p>

            {/* Avatar Photo Preview with Upload Button */}
            <div style={{ position: "relative", marginBottom: "16px" }}>
              <div
                style={{
                  width: "90px",
                  height: "90px",
                  borderRadius: "50%",
                  border: "3px solid #0284c7",
                  overflow: "hidden",
                  background: "#f1f5f9",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "2rem",
                  fontWeight: 800,
                  color: "#0f172a",
                  boxShadow: "0 4px 20px rgba(2, 132, 199, 0.18)",
                }}
              >
                {avatarPreview ? (
                  <img src={avatarPreview} alt="Profile Avatar" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                ) : (
                  (editingUsername || currentUser?.name || "U").charAt(0).toUpperCase()
                )}
              </div>

              {/* Camera icon button */}
              <button
                type="button"
                onClick={() => profileFileInputRef.current?.click()}
                style={{
                  position: "absolute",
                  bottom: "0",
                  right: "0",
                  background: "linear-gradient(135deg, #0284c7, #2563eb)",
                  border: "2px solid #ffffff",
                  borderRadius: "50%",
                  width: "32px",
                  height: "32px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#fff",
                  cursor: "pointer",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
                }}
                title="Upload Profile Photo"
              >
                <Camera size={16} />
              </button>

              <input
                ref={profileFileInputRef}
                type="file"
                accept="image/png, image/jpeg, image/webp"
                style={{ display: "none" }}
                onChange={handleAvatarFileSelect}
              />
            </div>

            <button
              type="button"
              onClick={() => profileFileInputRef.current?.click()}
              style={{
                background: "#f0f9ff",
                border: "1.5px solid #bae6fd",
                borderRadius: "8px",
                padding: "6px 14px",
                color: "#0284c7",
                fontSize: "0.78rem",
                fontWeight: 700,
                cursor: "pointer",
                marginBottom: "16px",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <Camera size={14} />
              <span>Choose Profile Photo</span>
            </button>

            {/* Chat Handle input */}
            <div style={{ width: "100%", textAlign: "left", marginBottom: "14px" }}>
              <label style={{ fontSize: "0.76rem", fontWeight: 700, color: "#334155", display: "block", marginBottom: "6px" }}>
                Chat Handle (@username)
              </label>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  background: "#ffffff",
                  border: isUsernameReserved ? "1.5px solid #ef4444" : "1.5px solid #cbd5e1",
                  borderRadius: "10px",
                  padding: "0 12px",
                }}
              >
                <span style={{ color: isUsernameReserved ? "#ef4444" : "#0284c7", fontWeight: 800, fontSize: "0.9rem" }}>@</span>
                <input
                  type="text"
                  value={editingUsername}
                  onChange={(e) => setEditingUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                  placeholder="scholar_handle"
                  maxLength={24}
                  style={{
                    flex: 1,
                    background: "transparent",
                    border: "none",
                    padding: "10px 8px",
                    color: "#0f172a",
                    fontSize: "0.88rem",
                    outline: "none",
                    fontWeight: 600,
                  }}
                />
              </div>

              {isUsernameReserved && (
                <div style={{ fontSize: "0.72rem", color: "#f87171", fontWeight: 700, marginTop: "4px" }}>
                  ⚠️ Reserved for administrators. Please pick a student handle.
                </div>
              )}
            </div>

            {/* Feedback message */}
            {profileMsg && (
              <div
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: "8px",
                  marginBottom: "14px",
                  fontSize: "0.76rem",
                  fontWeight: 600,
                  background: profileMsg.type === "error" ? "rgba(239, 68, 68, 0.15)" : "rgba(16, 185, 129, 0.15)",
                  color: profileMsg.type === "error" ? "#fca5a5" : "#6ee7b7",
                  border: profileMsg.type === "error" ? "1px solid rgba(239, 68, 68, 0.3)" : "1px solid rgba(16, 185, 129, 0.3)",
                }}
              >
                {profileMsg.text}
              </div>
            )}

            {/* Save Button */}
            <button
              type="button"
              onClick={handleSaveChatProfile}
              disabled={savingProfile || isUsernameReserved}
              className="btn-primary"
              style={{
                width: "100%",
                padding: "10px",
                fontSize: "0.86rem",
                fontWeight: 700,
                opacity: savingProfile || isUsernameReserved ? 0.6 : 1,
                cursor: savingProfile || isUsernameReserved ? "not-allowed" : "pointer",
              }}
            >
              {savingProfile ? "Saving..." : "Save Chat Profile"}
            </button>
          </div>
        </div>
      )}

      {/* =========================================================
          IMAGE LIGHTBOX OVERLAY (INSTAGRAM PHOTO VIEWER)
          ========================================================= */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1400,
            background: "rgba(0,0,0,0.92)",
            backdropFilter: "blur(12px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
          }}
        >
          <div
            style={{ position: "relative", maxWidth: "92vw", maxHeight: "92vh" }}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxUrl}
              alt="Expanded Preview"
              style={{
                maxWidth: "100%",
                maxHeight: "85vh",
                borderRadius: "14px",
                boxShadow: "0 0 40px rgba(0,0,0,0.9)",
                display: "block",
                objectFit: "contain",
              }}
            />
            <div style={{ position: "absolute", top: "12px", right: "12px", display: "flex", gap: "8px" }}>
              <a
                href={/^(https?:\/\/|\/|blob:)/i.test(String(lightboxUrl || "").trim()) ? String(lightboxUrl).trim() : "#"}
                download="chat_attachment.png"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  background: "rgba(0,0,0,0.7)",
                  border: "1px solid rgba(255,255,255,0.2)",
                  color: "#fff",
                  borderRadius: "50%",
                  width: "36px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  textDecoration: "none",
                }}
                title="Download Image"
              >
                <Download size={16} />
              </a>
              <button
                onClick={() => setLightboxUrl(null)}
                style={{
                  background: "rgba(0,0,0,0.7)",
                  border: "1px solid rgba(255,255,255,0.2)",
                  color: "#fff",
                  borderRadius: "50%",
                  width: "36px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
                title="Close"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </div>
      )}
      {/* =========================================================
          ADMIN BLOCKED STUDENTS MANAGEMENT MODAL
          ========================================================= */}
      {showBlockedModal && (
        <div
          onClick={() => setShowBlockedModal(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1350,
            background: "rgba(0,0,0,0.82)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "#ffffff",
              border: "1.5px solid #cbd5e1",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "520px",
              maxHeight: "85vh",
              display: "flex",
              flexDirection: "column",
              boxShadow: "0 25px 70px -15px rgba(15, 23, 42, 0.25)",
              overflow: "hidden",
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: "14px 18px",
                borderBottom: "1.5px solid #e2e8f0",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "#fef2f2",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div
                  style={{
                    background: "#fee2e2",
                    borderRadius: "8px",
                    padding: "6px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <ShieldOff size={18} color="#ef4444" />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "#991b1b" }}>
                    Restricted Chat Students
                  </h3>
                  <p style={{ margin: 0, fontSize: "0.72rem", color: "#64748b" }}>
                    Manage students restricted from participating in chat across all rooms
                  </p>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button
                  onClick={fetchBlockedStudents}
                  disabled={loadingBlockedList}
                  style={{
                    background: "#ffffff",
                    border: "1px solid #fecaca",
                    borderRadius: "6px",
                    padding: "6px",
                    color: "#dc2626",
                    cursor: "pointer",
                  }}
                  title="Refresh list"
                >
                  <RefreshCw size={14} className={loadingBlockedList ? "spin" : ""} />
                </button>
                <button
                  onClick={() => setShowBlockedModal(false)}
                  style={{
                    background: "#ffffff",
                    border: "1px solid #fecaca",
                    borderRadius: "6px",
                    padding: "6px",
                    color: "#dc2626",
                    cursor: "pointer",
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Live Student Search Bar */}
            <div
              style={{
                padding: "12px 18px",
                borderBottom: "1.5px solid #e2e8f0",
                background: "#f8fafc",
              }}
            >
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <Search size={15} color="#64748b" style={{ position: "absolute", left: "12px" }} />
                <input
                  type="text"
                  value={studentSearchQuery}
                  onChange={(e) => handleStudentSearchChange(e.target.value)}
                  placeholder="🔍 Search student by name, email, or mobile..."
                  style={{
                    width: "100%",
                    background: "#ffffff",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "10px",
                    padding: "9px 34px 9px 36px",
                    fontSize: "0.82rem",
                    color: "#0f172a",
                    outline: "none",
                  }}
                />
                {studentSearchQuery && (
                  <button
                    onClick={() => {
                      setStudentSearchQuery("");
                      setStudentSearchResults([]);
                    }}
                    style={{
                      position: "absolute",
                      right: "10px",
                      background: "none",
                      border: "none",
                      color: "#64748b",
                      cursor: "pointer",
                      padding: "2px",
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Live Student Search Bar */}
            <div
              style={{
                padding: "16px",
                overflowY: "auto",
                flex: 1,
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              {/* If user is searching */}
              {studentSearchQuery.trim().length >= 2 ? (
                searchingStudents ? (
                  <div style={{ padding: "40px", textAlign: "center", color: "#64748b", fontSize: "0.85rem" }}>
                    <RefreshCw size={24} className="spin" style={{ marginBottom: "10px", opacity: 0.7 }} />
                    <div>Searching student directory...</div>
                  </div>
                ) : studentSearchResults.length === 0 ? (
                  <div style={{ padding: "40px 20px", textAlign: "center", color: "#64748b" }}>
                    <UserX size={36} color="#94a3b8" style={{ marginBottom: "10px", opacity: 0.6 }} />
                    <div style={{ fontSize: "0.88rem", fontWeight: 700, color: "#334155" }}>
                      No students found matching "{studentSearchQuery}"
                    </div>
                  </div>
                ) : (
                  studentSearchResults.map((st) => {
                    const blocked = isUserBlocked(st.id) || st.isBlocked;
                    return (
                      <div
                        key={st.id}
                        style={{
                          background: "#f8fafc",
                          border: "1.5px solid #e2e8f0",
                          borderRadius: "10px",
                          padding: "12px 14px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "12px",
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontWeight: 800, fontSize: "0.86rem", color: blocked ? "#dc2626" : "#0f172a" }}>
                              {st.name || "Student"}
                            </span>
                            {st.username && (
                              <span style={{ fontSize: "0.75rem", color: "#0284c7", fontWeight: 700 }}>@{st.username}</span>
                            )}
                            <span
                              style={{
                                background: blocked ? "#fef2f2" : "#ecfdf5",
                                color: blocked ? "#dc2626" : "#059669",
                                border: blocked ? "1px solid #fecaca" : "1px solid #a7f3d0",
                                fontSize: "0.62rem",
                                padding: "1px 6px",
                                borderRadius: "4px",
                                fontWeight: 700,
                              }}
                            >
                              {blocked ? "BLOCKED 🚫" : "ACTIVE ✅"}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: "0.72rem",
                              color: "#475569",
                              marginTop: "3px",
                              display: "flex",
                              flexDirection: "column",
                              gap: "2px",
                            }}
                          >
                            {st.email && st.email !== "N/A" && <div>✉️ {st.email}</div>}
                            {st.mobile && st.mobile !== "N/A" && <div>📱 {st.mobile}</div>}
                            {st.college && <div>🏫 {st.college} {st.year ? `(${st.year})` : ""}</div>}
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <button
                            onClick={() => handleToggleBlockStudent(st.id, st.name)}
                            style={{
                              background: blocked ? "#ecfdf5" : "#fef2f2",
                              border: blocked ? "1px solid #6ee7b7" : "1px solid #fecaca",
                              color: blocked ? "#059669" : "#dc2626",
                              borderRadius: "8px",
                              padding: "6px 10px",
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              whiteSpace: "nowrap",
                            }}
                            title={blocked ? "Restore student chat privileges" : "Restrict student from chat"}
                          >
                            {blocked ? <UserCheck size={13} /> : <ShieldOff size={13} />}
                            {blocked ? "Unblock" : "Block"}
                          </button>

                          <button
                            onClick={() => handleDeleteAllByUser(st.id, st.name)}
                            style={{
                              background: "#fef2f2",
                              border: "1px solid #fecaca",
                              color: "#dc2626",
                              borderRadius: "8px",
                              padding: "6px 9px",
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              whiteSpace: "nowrap",
                            }}
                            title="Purge all chat messages sent by this student"
                          >
                            <Trash2 size={12} color="#dc2626" />
                            <span>Purge Msgs</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )
              ) : (
                /* Default: Currently Restricted Students */
                loadingBlockedList ? (
                  <div style={{ padding: "40px", textAlign: "center", color: "#64748b", fontSize: "0.85rem" }}>
                    <RefreshCw size={24} className="spin" style={{ marginBottom: "10px", opacity: 0.7 }} />
                    <div>Loading restricted students directory...</div>
                  </div>
                ) : blockedStudentsList.length === 0 ? (
                  <div style={{ padding: "40px 20px", textAlign: "center", color: "#64748b" }}>
                    <UserCheck size={36} color="#059669" style={{ marginBottom: "10px", opacity: 0.8 }} />
                    <div style={{ fontSize: "0.9rem", fontWeight: 700, color: "#1e293b" }}>
                      No Students Currently Restricted
                    </div>
                    <div style={{ fontSize: "0.76rem", marginTop: "4px", color: "#64748b" }}>
                      Type a student's name, email, or mobile in the search box above to find and block any student.
                    </div>
                  </div>
                ) : (
                  blockedStudentsList.map((st) => (
                    <div
                      key={st.id}
                      style={{
                        background: "#f8fafc",
                        border: "1.5px solid #e2e8f0",
                        borderRadius: "10px",
                        padding: "12px 14px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span style={{ fontWeight: 800, fontSize: "0.86rem", color: "#dc2626" }}>
                            {st.name || "Student"}
                          </span>
                          <span
                            style={{
                              background: "#fef2f2",
                              color: "#dc2626",
                              border: "1px solid #fecaca",
                              fontSize: "0.62rem",
                              padding: "1px 6px",
                              borderRadius: "4px",
                              fontWeight: 700,
                            }}
                          >
                            BLOCKED
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: "0.72rem",
                            color: "#475569",
                            marginTop: "3px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "2px",
                          }}
                        >
                          {st.email && st.email !== "N/A" && <div>✉️ {st.email}</div>}
                          {st.mobile && st.mobile !== "N/A" && <div>📱 {st.mobile}</div>}
                          {st.college && <div>🏫 {st.college} {st.year ? `(${st.year})` : ""}</div>}
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <button
                          onClick={() => handleToggleBlockStudent(st.id, st.name)}
                          style={{
                            background: "#ecfdf5",
                            border: "1px solid #6ee7b7",
                            color: "#059669",
                            borderRadius: "8px",
                            padding: "6px 12px",
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                            whiteSpace: "nowrap",
                            transition: "all 0.15s ease",
                          }}
                          title="Unblock student and restore chat privileges"
                        >
                          <UserCheck size={13} />
                          Unblock
                        </button>

                        <button
                          onClick={() => handleDeleteAllByUser(st.id, st.name)}
                          style={{
                            background: "#fef2f2",
                            border: "1px solid #fecaca",
                            color: "#dc2626",
                            borderRadius: "8px",
                            padding: "6px 9px",
                            fontSize: "0.74rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            whiteSpace: "nowrap",
                          }}
                          title="Purge all chat messages sent by this student"
                        >
                          <Trash2 size={12} color="#dc2626" />
                          <span>Purge Msgs</span>
                        </button>
                      </div>
                    </div>
                  ))
                )
              )}
            </div>

            {/* Footer */}
            <div
              style={{
                padding: "12px 18px",
                borderTop: "1.5px solid #e2e8f0",
                background: "#f8fafc",
                display: "flex",
                justifyContent: "flex-end",
              }}
            >
              <button
                type="button"
                onClick={() => setShowBlockedModal(false)}
                style={{
                  background: "#e2e8f0",
                  border: "1px solid #cbd5e1",
                  borderRadius: "8px",
                  padding: "7px 16px",
                  color: "#1e293b",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📚 Share Note to Study Chat Destination Picker Modal */}
      {shareNoteModal && (
        <div
          onClick={() => setShareNoteModal(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1360,
            background: "rgba(0,0,0,0.85)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "linear-gradient(145deg, #0d1527, #070b14)",
              border: "1px solid rgba(6, 182, 212, 0.35)",
              borderRadius: "18px",
              width: "100%",
              maxWidth: "500px",
              maxHeight: "90vh",
              display: "flex",
              flexDirection: "column",
              boxShadow: "0 25px 60px rgba(0,0,0,0.85), 0 0 40px rgba(6,182,212,0.18)",
              overflow: "hidden",
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: "16px 20px",
                borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "rgba(6, 182, 212, 0.08)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div
                  style={{
                    background: "rgba(6, 182, 212, 0.2)",
                    borderRadius: "10px",
                    padding: "8px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--accent-cyan)",
                  }}
                >
                  <Share2 size={20} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: "#fff" }}>
                    Share Note to Study Chat
                  </h3>
                  <p style={{ margin: 0, fontSize: "0.74rem", color: "var(--text-dim)" }}>
                    Select destination room or private secret study pod
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareNoteModal(null)}
                style={{
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "none",
                  borderRadius: "8px",
                  padding: "6px",
                  color: "var(--text-dim)",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <X size={17} />
              </button>
            </div>

            {/* Content Body */}
            <div
              style={{
                padding: "20px",
                overflowY: "auto",
                flex: 1,
                display: "flex",
                flexDirection: "column",
                gap: "16px",
              }}
            >
              {/* Note Preview Box */}
              <div
                style={{
                  background: "rgba(255, 255, 255, 0.03)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: "12px",
                  padding: "14px",
                  display: "flex",
                  gap: "12px",
                  alignItems: "flex-start",
                }}
              >
                <div
                  style={{
                    background: "linear-gradient(135deg, rgba(99,102,241,0.25), rgba(6,182,212,0.25))",
                    border: "1px solid rgba(6,182,212,0.35)",
                    borderRadius: "10px",
                    padding: "10px",
                    color: "var(--accent-cyan)",
                    flexShrink: 0,
                  }}
                >
                  <BookOpen size={24} />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: "0.92rem", color: "#fff", lineHeight: 1.3, marginBottom: "4px" }}>
                    {shareNoteModal.title || "Academic Note"}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "6px" }}>
                    {shareNoteModal.subject && (
                      <span
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: "5px",
                          background: "rgba(99, 102, 241, 0.18)",
                          color: "#a5b4fc",
                          border: "1px solid rgba(99, 102, 241, 0.3)",
                        }}
                      >
                        {shareNoteModal.subject}
                      </span>
                    )}
                    {shareNoteModal.branch && (
                      <span
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: "5px",
                          background: "rgba(6, 182, 212, 0.15)",
                          color: "#67e8f9",
                          border: "1px solid rgba(6, 182, 212, 0.3)",
                        }}
                      >
                        {shareNoteModal.branch}
                      </span>
                    )}
                    {shareNoteModal.year && (
                      <span
                        style={{
                          fontSize: "0.68rem",
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: "5px",
                          background: "rgba(16, 185, 129, 0.15)",
                          color: "#6ee7b7",
                          border: "1px solid rgba(16, 185, 129, 0.3)",
                        }}
                      >
                        {shareNoteModal.year}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Destination Selector */}
              <div>
                <label
                  style={{
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    color: "#cbd5e1",
                    display: "block",
                    marginBottom: "8px",
                  }}
                >
                  Choose Destination Room:
                </label>

                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {/* Option 1: Public Hall */}
                  <div
                    onClick={() => setShareTargetRoomId("public")}
                    style={{
                      background: shareTargetRoomId === "public" ? "rgba(99, 102, 241, 0.15)" : "rgba(255, 255, 255, 0.02)",
                      border: shareTargetRoomId === "public" ? "1.5px solid #6366f1" : "1px solid rgba(255, 255, 255, 0.08)",
                      borderRadius: "10px",
                      padding: "12px 14px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      transition: "all 0.15s ease",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <Globe size={18} color={shareTargetRoomId === "public" ? "#818cf8" : "var(--text-dim)"} />
                      <div>
                        <div style={{ fontSize: "0.86rem", fontWeight: 700, color: shareTargetRoomId === "public" ? "#fff" : "#cbd5e1" }}>
                          🏛️ General Student Hall
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>
                          Public • Visible to all students in General Chat
                        </div>
                      </div>
                    </div>
                    {shareTargetRoomId === "public" && (
                      <CheckCircle size={18} color="#818cf8" />
                    )}
                  </div>

                  {/* Private Rooms */}
                  {(Array.isArray(rooms) ? rooms : []).filter((r) => r && r.isPrivate).map((pod) => {
                    const isSelected = shareTargetRoomId === pod.id;
                    return (
                      <div
                        key={pod.id}
                        onClick={() => setShareTargetRoomId(pod.id)}
                        style={{
                          background: isSelected ? "rgba(99, 102, 241, 0.15)" : "rgba(255, 255, 255, 0.02)",
                          border: isSelected ? "1.5px solid #6366f1" : "1px solid rgba(255, 255, 255, 0.08)",
                          borderRadius: "10px",
                          padding: "12px 14px",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                          <Lock size={18} color={isSelected ? "#818cf8" : "var(--accent-cyan)"} />
                          <div>
                            <div style={{ fontSize: "0.86rem", fontWeight: 700, color: isSelected ? "#fff" : "#cbd5e1" }}>
                              🔒 {pod.name}
                            </div>
                            <div style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>
                              Private Study Chat • Only joined members
                            </div>
                          </div>
                        </div>
                        {isSelected && (
                          <CheckCircle size={18} color="#818cf8" />
                        )}
                      </div>
                    );
                  })}

                  {/* If user has no private chats */}
                  {(Array.isArray(rooms) ? rooms : []).filter((r) => r && r.isPrivate).length === 0 && (
                    <div
                      style={{
                        padding: "10px 14px",
                        background: "rgba(99, 102, 241, 0.08)",
                        border: "1px dashed rgba(99, 102, 241, 0.3)",
                        borderRadius: "10px",
                        fontSize: "0.75rem",
                        color: "#a5b4fc",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                      }}
                    >
                      <span>🔒 No active Private Chats joined yet.</span>
                      <button
                        type="button"
                        onClick={() => {
                          setShareNoteModal(null);
                          setActiveTab("create_join");
                        }}
                        style={{
                          background: "rgba(99, 102, 241, 0.25)",
                          border: "1px solid rgba(99, 102, 241, 0.45)",
                          color: "#fff",
                          borderRadius: "6px",
                          padding: "3px 8px",
                          fontSize: "0.7rem",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        + Create Chat
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Optional Custom Message */}
              <div>
                <label
                  style={{
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    color: "#cbd5e1",
                    display: "block",
                    marginBottom: "6px",
                  }}
                >
                  Custom Message (Optional):
                </label>
                <input
                  type="text"
                  className="form-input"
                  value={shareCustomText}
                  onChange={(e) => setShareCustomText(e.target.value)}
                  placeholder="e.g. Check out this important unit for exams!"
                  style={{ width: "100%", fontSize: "0.82rem" }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleConfirmShareNote();
                    }
                  }}
                />
              </div>
            </div>

            {/* Footer Buttons */}
            <div
              style={{
                padding: "14px 20px",
                borderTop: "1px solid rgba(255, 255, 255, 0.08)",
                background: "rgba(0, 0, 0, 0.3)",
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: "10px",
              }}
            >
              <button
                type="button"
                onClick={() => setShareNoteModal(null)}
                style={{
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "none",
                  borderRadius: "8px",
                  padding: "8px 16px",
                  color: "#cbd5e1",
                  fontSize: "0.82rem",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmShareNote}
                style={{
                  background: "linear-gradient(135deg, #06b6d4, #3b82f6)",
                  border: "none",
                  borderRadius: "8px",
                  padding: "8px 20px",
                  color: "#fff",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  boxShadow: "0 4px 14px rgba(6, 182, 212, 0.35)",
                }}
              >
                <Send size={14} />
                <span>
                  Share to {shareTargetRoomId === "public" ? "Public Chat" : ((Array.isArray(rooms) ? rooms : []).find((r) => r && r.id === shareTargetRoomId)?.name || "Private Chat")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          SHARE PRIVATE CHAT MODAL
          ========================================================= */}
      {shareRoomModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(8px)",
            zIndex: 100000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
            animation: "fadeIn 0.2s ease-out",
          }}
          onClick={() => setShareRoomModal(null)}
        >
          <div
            style={{
              background: "linear-gradient(145deg, #0f172a, #1e293b)",
              border: "1px solid rgba(56, 189, 248, 0.35)",
              borderRadius: "20px",
              width: "100%",
              maxWidth: "460px",
              padding: "24px",
              boxShadow: "0 25px 60px -15px rgba(0, 0, 0, 0.7), 0 0 35px rgba(6, 182, 212, 0.2)",
              color: "#fff",
              position: "relative",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: "18px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div
                  style={{
                    width: "44px",
                    height: "44px",
                    borderRadius: "14px",
                    background: "linear-gradient(135deg, rgba(6, 182, 212, 0.25), rgba(59, 130, 246, 0.25))",
                    border: "1px solid rgba(56, 189, 248, 0.45)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#38bdf8",
                  }}
                >
                  <Share2 size={22} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: "#fff" }}>
                    Share Private Chat
                  </h3>
                  <div style={{ fontSize: "0.78rem", color: "var(--accent-cyan)", fontWeight: 600, marginTop: "2px" }}>
                    🔒 {shareRoomModal.name}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShareRoomModal(null)}
                style={{
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "none",
                  borderRadius: "8px",
                  padding: "6px",
                  color: "var(--text-dim)",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "all 0.15s ease",
                }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Subtext */}
            <p style={{ margin: "0 0 16px", fontSize: "0.8rem", color: "var(--text-dim)", lineHeight: 1.5 }}>
              Invite classmates or study buddies to join this private session. They can join using the code or the instant invite link.
            </p>

            {/* Invite Code Box */}
            <div
              style={{
                background: "rgba(255, 255, 255, 0.03)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: "14px",
                padding: "14px",
                marginBottom: "14px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  Private Chat Invite Code
                </span>
                <span style={{ fontSize: "0.7rem", color: "#34d399", fontWeight: 600 }}>
                  Active & Ready
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div
                  style={{
                    flex: 1,
                    background: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(56, 189, 248, 0.3)",
                    borderRadius: "10px",
                    padding: "10px 14px",
                    fontSize: "1.1rem",
                    fontWeight: 800,
                    letterSpacing: "2px",
                    color: "#38bdf8",
                    fontFamily: "monospace",
                    textAlign: "center",
                    userSelect: "all",
                  }}
                >
                  {shareRoomModal.secretCode || "FREE-ACCESS"}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (shareRoomModal.secretCode) {
                      navigator.clipboard.writeText(shareRoomModal.secretCode);
                      setCopiedShareCode(true);
                      setTimeout(() => setCopiedShareCode(false), 2000);
                    }
                  }}
                  style={{
                    background: copiedShareCode ? "rgba(16, 185, 129, 0.25)" : "rgba(255, 255, 255, 0.08)",
                    border: copiedShareCode ? "1px solid #10b981" : "1px solid rgba(255, 255, 255, 0.15)",
                    borderRadius: "10px",
                    padding: "10px 16px",
                    color: copiedShareCode ? "#34d399" : "#fff",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    transition: "all 0.18s ease",
                    whiteSpace: "nowrap",
                  }}
                >
                  {copiedShareCode ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copiedShareCode ? "Copied!" : "Copy Code"}</span>
                </button>
              </div>
            </div>

            {/* Direct Link Box */}
            <div
              style={{
                background: "rgba(255, 255, 255, 0.03)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: "14px",
                padding: "14px",
                marginBottom: "16px",
              }}
            >
              <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "8px" }}>
                Direct Join Link
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <input
                  type="text"
                  readOnly
                  value={`${window.location.origin}/?chat=private&code=${encodeURIComponent(shareRoomModal.secretCode || "")}`}
                  style={{
                    flex: 1,
                    background: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(255, 255, 255, 0.1)",
                    borderRadius: "10px",
                    padding: "9px 12px",
                    fontSize: "0.78rem",
                    color: "#cbd5e1",
                    fontFamily: "monospace",
                    outline: "none",
                  }}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  type="button"
                  onClick={() => {
                    const link = `${window.location.origin}/?chat=private&code=${encodeURIComponent(shareRoomModal.secretCode || "")}`;
                    navigator.clipboard.writeText(link);
                    setCopiedShareLink(true);
                    setTimeout(() => setCopiedShareLink(false), 2000);
                  }}
                  style={{
                    background: copiedShareLink ? "rgba(16, 185, 129, 0.25)" : "linear-gradient(135deg, rgba(6, 182, 212, 0.25), rgba(59, 130, 246, 0.25))",
                    border: copiedShareLink ? "1px solid #10b981" : "1px solid rgba(56, 189, 248, 0.4)",
                    borderRadius: "10px",
                    padding: "9px 16px",
                    color: copiedShareLink ? "#34d399" : "#38bdf8",
                    fontWeight: 700,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    transition: "all 0.18s ease",
                    whiteSpace: "nowrap",
                  }}
                >
                  {copiedShareLink ? <Check size={16} /> : <Copy size={16} />}
                  <span>{copiedShareLink ? "Copied!" : "Copy Link"}</span>
                </button>
              </div>

              {/* Group Admin: Reset Invite Link */}
              {(shareRoomModal.createdBy === currentUser?.id || isAdmin) && (
                <div style={{ marginTop: "10px", paddingTop: "10px", borderTop: "1px dashed rgba(255, 255, 255, 0.08)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>
                    Need a fresh link? Old links & codes will stop working.
                  </span>
                  <button
                    type="button"
                    disabled={resetLinkLoading}
                    onClick={() => handleResetInviteLink(shareRoomModal)}
                    style={{
                      background: "rgba(239, 68, 68, 0.12)",
                      border: "1px solid rgba(239, 68, 68, 0.35)",
                      borderRadius: "8px",
                      padding: "5px 10px",
                      color: "#f87171",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      cursor: resetLinkLoading ? "wait" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      transition: "all 0.15s ease",
                    }}
                    title="Generate a brand new invite code and link"
                  >
                    <RefreshCw size={12} className={resetLinkLoading ? "spin" : ""} />
                    <span>{resetLinkLoading ? "Resetting..." : "Reset Invite Link"}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Quick Social Share Buttons */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "16px" }}>
              {/* WhatsApp */}
              <a
                href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                  `🎓 Join my Private Chat on Free Study Material!\n\n🔒 Chat: "${shareRoomModal.name}"\n🔑 Invite Code: ${shareRoomModal.secretCode || ""}\n🔗 Link: ${window.location.origin}/?chat=private&code=${encodeURIComponent(shareRoomModal.secretCode || "")}\n\n(Encrypted & automatically deleted once everyone leaves.)`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  background: "rgba(37, 211, 102, 0.12)",
                  border: "1px solid rgba(37, 211, 102, 0.35)",
                  borderRadius: "12px",
                  padding: "10px 14px",
                  color: "#4ade80",
                  textDecoration: "none",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                  transition: "all 0.18s ease",
                }}
              >
                <span>💬 WhatsApp</span>
              </a>

              {/* Telegram */}
              <a
                href={`https://t.me/share/url?url=${encodeURIComponent(
                  `${window.location.origin}/?chat=private&code=${encodeURIComponent(shareRoomModal.secretCode || "")}`
                )}&text=${encodeURIComponent(`🎓 Join my Private Chat: "${shareRoomModal.name}" (Code: ${shareRoomModal.secretCode || ""})`)}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  background: "rgba(56, 189, 248, 0.12)",
                  border: "1px solid rgba(56, 189, 248, 0.35)",
                  borderRadius: "12px",
                  padding: "10px 14px",
                  color: "#38bdf8",
                  textDecoration: "none",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "8px",
                  transition: "all 0.18s ease",
                }}
              >
                <span>✈️ Telegram</span>
              </a>
            </div>

            {/* Native Share button if supported */}
            {typeof navigator !== "undefined" && navigator.share && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const link = `${window.location.origin}/?chat=private&code=${encodeURIComponent(shareRoomModal.secretCode || "")}`;
                    await navigator.share({
                      title: `Join Private Chat: ${shareRoomModal.name}`,
                      text: `🎓 Join my Private Chat "${shareRoomModal.name}" on Free Study Material!\n🔑 Invite Code: ${shareRoomModal.secretCode || ""}`,
                      url: link,
                    });
                  } catch (e) {
                    // ignore user abort
                  }
                }}
                style={{
                  width: "100%",
                  background: "rgba(255, 255, 255, 0.05)",
                  border: "1px solid rgba(255, 255, 255, 0.1)",
                  borderRadius: "12px",
                  padding: "9px",
                  color: "#cbd5e1",
                  fontSize: "0.8rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  marginBottom: "14px",
                }}
              >
                <Share2 size={14} />
                <span>More Share Options...</span>
              </button>
            )}

            {/* Ephemeral Privacy Notice */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                background: "rgba(99, 102, 241, 0.08)",
                border: "1px solid rgba(99, 102, 241, 0.2)",
                borderRadius: "10px",
                padding: "8px 12px",
                fontSize: "0.72rem",
                color: "#a5b4fc",
                lineHeight: 1.4,
              }}
            >
              <Lock size={14} style={{ flexShrink: 0 }} />
              <span>
                Ephemeral & Private: When all students leave, all chat messages and attachments are permanently deleted.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* RENAME PRIVATE CHAT MODAL */}
      {renameModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0, 0, 0, 0.78)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 10001,
            padding: "16px",
          }}
          onClick={() => setRenameModalOpen(false)}
        >
          <div
            style={{
              background: "#ffffff",
              border: "1.5px solid #cbd5e1",
              borderRadius: "16px",
              padding: "22px",
              width: "100%",
              maxWidth: "420px",
              boxShadow: "0 25px 70px -15px rgba(15, 23, 42, 0.25)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div style={{ width: "36px", height: "36px", borderRadius: "10px", background: "#e0f2fe", border: "1px solid #bae6fd", color: "#0284c7", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Edit2 size={16} />
                </div>
                <div>
                  <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: "#0f172a" }}>Rename Private Chat</h4>
                  <div style={{ fontSize: "0.72rem", color: "#64748b" }}>Update room name for all members</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRenameModalOpen(false)}
                style={{
                  background: "#fef2f2",
                  border: "1.5px solid #fecaca",
                  borderRadius: "8px",
                  color: "#ef4444",
                  cursor: "pointer",
                  width: "30px",
                  height: "30px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <X size={16} strokeWidth={2.5} />
              </button>
            </div>

            <form onSubmit={handleSaveRoomRename} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div>
                <label style={{ fontSize: "0.76rem", color: "#475569", display: "block", marginBottom: "6px", fontWeight: 650 }}>
                  Chat Name
                </label>
                <input
                  type="text"
                  className="form-input"
                  value={newRoomNameInput}
                  onChange={(e) => setNewRoomNameInput(e.target.value.slice(0, 60))}
                  placeholder="e.g. DBMS Exam Revision 2026"
                  autoFocus
                  required
                  style={{ width: "100%", fontSize: "0.88rem", boxSizing: "border-box", background: "#ffffff", border: "1.5px solid #cbd5e1", color: "#0f172a" }}
                />
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "0.68rem", color: "var(--text-dim)" }}>
                  <span>Visible to all current & future members</span>
                  <span>{newRoomNameInput.length}/60</span>
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" }}>
                <button
                  type="button"
                  onClick={() => setRenameModalOpen(false)}
                  className="btn-secondary"
                  style={{ padding: "8px 14px", fontSize: "0.8rem" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renameLoading || !newRoomNameInput.trim()}
                  className="btn-primary"
                  style={{
                    padding: "8px 16px",
                    fontSize: "0.8rem",
                    background: "linear-gradient(135deg, #0284c7 0%, #06b6d4 100%)",
                    border: "none",
                    color: "#fff",
                    fontWeight: 700,
                    borderRadius: "8px",
                    cursor: "pointer",
                  }}
                >
                  {renameLoading ? "Saving..." : "Save New Name"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MANAGE GROUP MEMBERS & CONTROLS MODAL (Group Admin WhatsApp-Style) */}
      {membersModalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(8px)",
            zIndex: 100000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
            animation: "fadeIn 0.2s ease-out",
          }}
          onClick={() => setMembersModalOpen(false)}
        >
          <div
            style={{
              background: "#ffffff",
              border: "1.5px solid #cbd5e1",
              borderRadius: "20px",
              width: "100%",
              maxWidth: "500px",
              maxHeight: "85vh",
              display: "flex",
              flexDirection: "column",
              padding: "24px",
              boxShadow: "0 25px 70px -15px rgba(15, 23, 42, 0.25)",
              color: "#0f172a",
              position: "relative",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: "16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div
                  style={{
                    width: "42px",
                    height: "42px",
                    borderRadius: "12px",
                    background: "#f3e8ff",
                    border: "1px solid #d8b4fe",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#9333ea",
                  }}
                >
                  <Users size={22} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: "#0f172a" }}>
                    Group Members & Admin
                  </h3>
                  <div style={{ fontSize: "0.76rem", color: "#7e22ce", fontWeight: 700, marginTop: "2px" }}>
                    🔒 {membersTargetRoom?.name || currentRoom.name}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMembersModalOpen(false)}
                style={{
                  background: "#fef2f2",
                  border: "1.5px solid #fecaca",
                  borderRadius: "8px",
                  padding: "6px",
                  color: "#ef4444",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                title="Close"
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>

            {/* Scrollable Content */}
            <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: "16px", paddingRight: "4px" }}>
              
              {/* Reset Link & Invite Code Bar */}
              <div
                style={{
                  background: "#f8fafc",
                  border: "1.5px solid #e2e8f0",
                  borderRadius: "14px",
                  padding: "12px 14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                }}
              >
                <div>
                  <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700 }}>
                    Group Secret Code
                  </div>
                  <div style={{ fontSize: "0.95rem", fontWeight: 800, color: "#0284c7", fontFamily: "monospace" }}>
                    {membersTargetRoom?.secretCode || currentRoom.secretCode}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    type="button"
                    onClick={() => {
                      const code = membersTargetRoom?.secretCode || currentRoom.secretCode;
                      const link = `${window.location.origin}/?chat=private&code=${encodeURIComponent(code || "")}`;
                      navigator.clipboard.writeText(link);
                      alert("Link copied to clipboard!");
                    }}
                    style={{
                      background: "#f0f9ff",
                      border: "1px solid #bae6fd",
                      borderRadius: "8px",
                      padding: "6px 10px",
                      color: "#0369a1",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Copy size={13} color="#0284c7" />
                    <span>Copy Link</span>
                  </button>
                  <button
                    type="button"
                    disabled={resetLinkLoading}
                    onClick={() => handleResetInviteLink(membersTargetRoom || currentRoom)}
                    style={{
                      background: "#fef2f2",
                      border: "1px solid #fecaca",
                      borderRadius: "8px",
                      padding: "6px 10px",
                      color: "#dc2626",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      cursor: resetLinkLoading ? "wait" : "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                    title="Invalidate old links and generate new one"
                  >
                    <RefreshCw size={13} className={resetLinkLoading ? "spin" : ""} />
                    <span>Reset Link</span>
                  </button>
                </div>
              </div>

              {/* Add Member Form */}
              <div
                style={{
                  background: "#f8fafc",
                  border: "1.5px solid #e2e8f0",
                  borderRadius: "14px",
                  padding: "14px",
                }}
              >
                <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#475569", textTransform: "uppercase", marginBottom: "8px" }}>
                  Add Student to Group (Direct Access)
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="text"
                    value={addMemberInput}
                    onChange={(e) => setAddMemberInput(e.target.value)}
                    placeholder="Enter student email or ID..."
                    style={{
                      flex: 1,
                      background: "#ffffff",
                      border: "1.5px solid #cbd5e1",
                      borderRadius: "10px",
                      padding: "8px 12px",
                      fontSize: "0.8rem",
                      color: "#0f172a",
                      outline: "none",
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddMember(null, addMemberInput);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={addMemberLoading || !addMemberInput.trim()}
                    onClick={() => handleAddMember(null, addMemberInput)}
                    style={{
                      background: "linear-gradient(135deg, #a855f7, #6366f1)",
                      border: "none",
                      borderRadius: "10px",
                      padding: "8px 14px",
                      color: "#fff",
                      fontWeight: 700,
                      fontSize: "0.8rem",
                      cursor: (addMemberLoading || !addMemberInput.trim()) ? "not-allowed" : "pointer",
                      opacity: (addMemberLoading || !addMemberInput.trim()) ? 0.6 : 1,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Plus size={15} />
                    <span>{addMemberLoading ? "Adding..." : "Add"}</span>
                  </button>
                </div>
              </div>

              {/* Active Members List */}
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span style={{ fontSize: "0.76rem", fontWeight: 800, color: "#475569", textTransform: "uppercase" }}>
                    Active Members ({roomMembersList.length})
                  </span>
                  {membersLoading && (
                    <span style={{ fontSize: "0.7rem", color: "#64748b" }}>Refreshing...</span>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {roomMembersList.map((m) => {
                    const isGroupHost = m.isHost || m.id === (membersTargetRoom?.createdBy || currentRoom.createdBy);
                    return (
                      <div
                        key={m.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "10px 12px",
                          background: "#f8fafc",
                          border: "1.5px solid #e2e8f0",
                          borderRadius: "12px",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                          <div
                            style={{
                              width: "34px",
                              height: "34px",
                              borderRadius: "10px",
                              background: isGroupHost ? "linear-gradient(135deg, #eab308, #f59e0b)" : "linear-gradient(135deg, #6366f1, #3b82f6)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontWeight: 800,
                              fontSize: "0.82rem",
                              color: "#fff",
                              overflow: "hidden",
                            }}
                          >
                            {m.photoUrl ? (
                              <img src={m.photoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                            ) : (
                              (m.name || "S").slice(0, 1).toUpperCase()
                            )}
                          </div>
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                              <span style={{ fontSize: "0.84rem", fontWeight: 800, color: "#0f172a" }}>
                                {m.name || "Student"}
                              </span>
                              {isGroupHost && (
                                <span
                                  style={{
                                    fontSize: "0.62rem",
                                    fontWeight: 800,
                                    background: "#fef3c7",
                                    border: "1px solid #fde68a",
                                    color: "#b45309",
                                    padding: "1px 5px",
                                    borderRadius: "4px",
                                  }}
                                >
                                  HOST
                                </span>
                              )}
                              {m.id === currentUser?.id && (
                                <span style={{ fontSize: "0.65rem", color: "#64748b", fontWeight: 600 }}>(You)</span>
                              )}
                            </div>
                            <div style={{ fontSize: "0.7rem", color: "#64748b" }}>
                              {m.isOnline ? "🟢 Active now" : "⚪ Offline"}
                            </div>
                          </div>
                        </div>

                        <div>
                          {isGroupHost ? (
                            <span style={{ fontSize: "0.72rem", color: "#b45309", fontWeight: 800 }}>
                              Group Creator
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRemoveMember(m.id, m.name)}
                              style={{
                                background: "#fef2f2",
                                border: "1px solid #fecaca",
                                borderRadius: "8px",
                                padding: "4px 10px",
                                color: "#dc2626",
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                transition: "all 0.15s ease",
                              }}
                              title="Remove user (prevents rejoining via invite link)"
                            >
                              <UserX size={12} />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Removed / Blocked Members List (WhatsApp Rule) */}
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "4px" }}>
                  <span style={{ fontSize: "0.76rem", fontWeight: 800, color: "#dc2626", textTransform: "uppercase" }}>
                    Removed Members ({roomBannedList.length})
                  </span>
                </div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", marginBottom: "8px" }}>
                  Removed users cannot rejoin using the invite link until you click "Add Back".
                </div>

                {roomBannedList.length === 0 ? (
                  <div style={{ fontSize: "0.76rem", color: "#64748b", fontStyle: "italic", padding: "8px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
                    No removed users.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    {roomBannedList.map((bm) => (
                      <div
                        key={bm.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "8px 12px",
                          background: "#fef2f2",
                          border: "1px solid #fecaca",
                          borderRadius: "10px",
                        }}
                      >
                        <div>
                          <div style={{ fontSize: "0.82rem", fontWeight: 800, color: "#0f172a" }}>
                            {bm.name || "Removed Member"}
                          </div>
                          {bm.email && (
                            <div style={{ fontSize: "0.68rem", color: "#64748b" }}>
                              {bm.email}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAddMember(bm.id, null)}
                          style={{
                            background: "#ecfdf5",
                            border: "1px solid #6ee7b7",
                            borderRadius: "8px",
                            padding: "4px 10px",
                            color: "#059669",
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                          }}
                          title="Allow user to rejoin group"
                        >
                          <UserCheck size={12} />
                          <span>Add Back</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>

            {/* Modal Footer */}
            <div style={{ marginTop: "16px", paddingTop: "12px", borderTop: "1.5px solid #e2e8f0", display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setMembersModalOpen(false)}
                style={{
                  background: "#f1f5f9",
                  border: "1px solid #cbd5e1",
                  borderRadius: "8px",
                  padding: "7px 18px",
                  color: "#334155",
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
