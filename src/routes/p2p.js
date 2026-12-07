const express = require("express");
const router = express.Router();
const { p2pLimiter, getClientIp } = require("../middleware/rateLimit");
const { authenticateToken } = require("../middleware/auth");

// Apply rate limiting across all P2P Mesh & AirDrop signaling endpoints
router.use(p2pLimiter);

// Ephemeral in-memory P2P Mesh state (zero database overhead)
// Structure: noteId -> Map(peerId -> { peerId, ip, lastSeen, meta })
const meshSeeders = new Map();
// Signaling message queues: peerId -> Array of signals
const signalQueue = new Map();

/**
 * Robust IPv4/IPv6 subnet parser for Wi-Fi / LAN peer grouping
 */
function getSubnet(ip) {
  if (!ip || typeof ip !== "string") return "unknown";
  if (ip.includes(":")) {
    return ip.split(":").slice(0, 4).join(":"); // IPv6 /64 prefix
  }
  return ip.split(".").slice(0, 3).join("."); // IPv4 /24 prefix
}

// Cleanup inactive peers every 30 seconds (peers not heard from in 45s)
setInterval(() => {
  const now = Date.now();
  for (const [noteId, peers] of meshSeeders.entries()) {
    for (const [peerId, data] of peers.entries()) {
      if (now - data.lastSeen > 45000) {
        peers.delete(peerId);
      }
    }
    if (peers.size === 0) {
      meshSeeders.delete(noteId);
    }
  }

  // Cleanup signals older than 30s
  for (const [peerId, signals] of signalQueue.entries()) {
    const freshSignals = signals.filter((s) => now - s.timestamp < 30000);
    if (freshSignals.length === 0) {
      signalQueue.delete(peerId);
    } else {
      signalQueue.set(peerId, freshSignals);
    }
  }
}, 30000).unref();

/**
 * POST /api/p2p/announce
 * Client announces it has cached chunks for noteId and is ready to seed
 */
router.post("/announce", (req, res) => {
  try {
    const { peerId, noteId, meta } = req.body;
    if (!peerId || !noteId || typeof peerId !== "string" || typeof noteId !== "string") {
      return res.status(400).json({ success: false, message: "Valid peerId and noteId required" });
    }

    // Security: Input length bounds
    if (peerId.length > 100 || noteId.length > 100) {
      return res.status(400).json({ success: false, message: "Identifier exceeds permitted length" });
    }

    const clientIp = getClientIp(req);
    const subnet = getSubnet(clientIp); // Group by local subnet / Wi-Fi range

    if (!meshSeeders.has(noteId)) {
      if (meshSeeders.size >= 1000) {
        // Evict oldest note pool
        const oldestNote = meshSeeders.keys().next().value;
        meshSeeders.delete(oldestNote);
      }
      meshSeeders.set(noteId, new Map());
    }

    const notePeers = meshSeeders.get(noteId);
    if (notePeers.size >= 200) {
      // Evict oldest peer in this note
      const oldestPeer = notePeers.keys().next().value;
      notePeers.delete(oldestPeer);
    }

    notePeers.set(peerId, {
      peerId,
      noteId,
      ip: clientIp,
      subnet,
      meta: (meta && typeof meta === "object") ? meta : {},
      lastSeen: Date.now(),
    });

    return res.json({
      success: true,
      message: "Seeder announced successfully in P2P mesh",
      subnet,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/p2p/peers/:noteId
 * Discover online peers who have the note chunks (prioritizing same subnet/Wi-Fi)
 */
router.get("/peers/:noteId", (req, res) => {
  try {
    const { noteId } = req.params;
    const clientIp = getClientIp(req);
    const subnet = getSubnet(clientIp);
    const currentPeerId = req.query.peerId;

    const peersMap = meshSeeders.get(noteId);
    if (!peersMap || peersMap.size === 0) {
      return res.json({ success: true, peers: [], isLocalAvailable: false });
    }

    const activePeers = [];
    const now = Date.now();

    for (const [peerId, peer] of peersMap.entries()) {
      if (peerId !== currentPeerId && now - peer.lastSeen <= 45000) {
        activePeers.push({
          peerId: peer.peerId,
          isLocalWifi: peer.subnet === subnet,
          lastSeen: peer.lastSeen,
        });
      }
    }

    // Sort: same Wi-Fi subnet peers first!
    activePeers.sort((a, b) => (b.isLocalWifi ? 1 : 0) - (a.isLocalWifi ? 1 : 0));

    let limit = parseInt(req.query.limit, 10);
    if (!limit || isNaN(limit)) {
      let adminRouter = null;
      try {
        adminRouter = require("./admin");
      } catch {}
      const techSettings = adminRouter && adminRouter.getTechSettings ? adminRouter.getTechSettings() : null;
      const cfgPeers = techSettings?.p2pMaxPeers;
      limit = cfgPeers && cfgPeers !== "auto" ? parseInt(cfgPeers, 10) : 10;
    }
    limit = Math.min(Math.max(limit, 1), 20);

    return res.json({
      success: true,
      peers: activePeers.slice(0, limit),
      isLocalAvailable: activePeers.some((p) => p.isLocalWifi),
      totalPeers: activePeers.length,
      limit,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/p2p/signal
 * Relays SDP offer, SDP answer, or ICE candidate between two peers
 */
router.post("/signal", (req, res) => {
  try {
    const { fromPeerId, toPeerId, signal } = req.body;
    if (!toPeerId || !signal || typeof toPeerId !== "string") {
      return res.status(400).json({ success: false, message: "Valid toPeerId and signal required" });
    }

    if (toPeerId.length > 100 || (fromPeerId && fromPeerId.length > 100)) {
      return res.status(400).json({ success: false, message: "Peer ID exceeds permitted length" });
    }

    // Security: Limit signal payload size (protect against heap memory bloat)
    try {
      const sigStr = typeof signal === "string" ? signal : JSON.stringify(signal);
      if (sigStr.length > 8192) {
        return res.status(400).json({ success: false, message: "Signal payload exceeds permitted length" });
      }
    } catch (_) {
      return res.status(400).json({ success: false, message: "Malformed signal payload" });
    }

    if (!signalQueue.has(toPeerId)) {
      if (signalQueue.size >= 2000) {
        const oldestQueue = signalQueue.keys().next().value;
        signalQueue.delete(oldestQueue);
      }
      signalQueue.set(toPeerId, []);
    }

    const queue = signalQueue.get(toPeerId);
    if (queue.length >= 50) {
      queue.shift(); // Evict oldest signal to protect server RAM against flood
    }

    queue.push({
      fromPeerId: String(fromPeerId || "").slice(0, 100),
      signal,
      timestamp: Date.now(),
    });

    return res.json({ success: true, message: "Signal queued" });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/p2p/signals/:peerId
 * Polls pending signaling messages for a peer
 */
router.get("/signals/:peerId", authenticateToken, (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ success: false, message: "Authentication required for P2P signaling" });
    }
    const peerId = String(req.params.peerId || "").slice(0, 100);
    const signals = signalQueue.get(peerId) || [];
    signalQueue.delete(peerId); // Cleanly flush and remove map key to prevent empty array memory leak

    return res.json({ success: true, signals });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ============================================================================
// ⚡ Campus AirDrop Live Auto-Signaling Relay (1-Tap QR Mesh Peer Handshake)
// ============================================================================
const MAX_AIRDROP_SESSIONS = 500;
const airdropSessions = new Map();

// Periodic prune every 60s
setInterval(() => {
  const now = Date.now();
  for (const [code, item] of airdropSessions.entries()) {
    if (now - item.createdAt > 300000) { // 5 minutes TTL
      airdropSessions.delete(code);
    }
  }
}, 60000).unref();

/**
 * POST /api/p2p/airdrop/offer
 * Sender registers WebRTC offer with pairing code
 */
router.post("/airdrop/offer", authenticateToken, (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ success: false, message: "Authentication required for Campus AirDrop" });
    }
    const { code, offerToken, note } = req.body || {};
    if (!code || !offerToken || typeof offerToken !== "string") {
      return res.status(400).json({ success: false, message: "Valid pairing code and offerToken are required" });
    }
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (cleanCode.length < 4) {
      return res.status(400).json({ success: false, message: "Pairing code must be at least 4 characters" });
    }
    if (airdropSessions.has(cleanCode)) {
      return res.status(409).json({ success: false, message: "Pairing code already active; generate a fresh code" });
    }
    if (offerToken.length > 8192) {
      return res.status(400).json({ success: false, message: "offerToken exceeds permitted length" });
    }

    // DoS Defense: Cap Map size to 500 and evict oldest session (LRU)
    if (airdropSessions.size >= MAX_AIRDROP_SESSIONS) {
      const oldestKey = airdropSessions.keys().next().value;
      airdropSessions.delete(oldestKey);
    }

    // Heap Memory Protection: Strictly sanitize and bound note metadata
    const safeNote = note && typeof note === "object" ? {
      id: String(note.id || "").slice(0, 64),
      title: String(note.title || "").slice(0, 150),
      subject: String(note.subject || "").slice(0, 100),
      branch: String(note.branch || "").slice(0, 100),
    } : null;

    airdropSessions.set(cleanCode, {
      code: cleanCode,
      offerToken,
      note: safeNote,
      answerToken: null,
      createdAt: Date.now(),
    });
    return res.json({ success: true, code: cleanCode });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/p2p/airdrop/offer/:code
 * Receiver fetches WebRTC offer using the pairing code heard via sound or scanned via QR
 */
router.get("/airdrop/offer/:code", (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (cleanCode.length < 3) {
      return res.status(400).json({ success: false, message: "Invalid pairing code" });
    }
    const item = airdropSessions.get(cleanCode);
    if (!item || !item.offerToken) {
      return res.status(404).json({ success: false, message: "No active AirDrop offer found for this code." });
    }
    return res.json({
      success: true,
      offerToken: item.offerToken,
      note: item.note,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/p2p/airdrop/answer
 * Receiver submits WebRTC answer for the pairing code
 */
router.post("/airdrop/answer", (req, res) => {
  try {
    const { code, answerToken } = req.body || {};
    if (!code || !answerToken || typeof answerToken !== "string") {
      return res.status(400).json({ success: false, message: "Valid pairing code and answerToken are required" });
    }
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (cleanCode.length < 3) {
      return res.status(400).json({ success: false, message: "Invalid pairing code" });
    }
    if (answerToken.length > 8192) {
      return res.status(400).json({ success: false, message: "answerToken exceeds permitted length" });
    }
    const item = airdropSessions.get(cleanCode);
    if (!item) {
      return res.status(404).json({ success: false, message: "AirDrop session expired or not found." });
    }
    item.answerToken = answerToken;
    return res.json({ success: true, message: "Answer recorded successfully" });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/p2p/airdrop/answer/:code
 * Sender polls for Receiver's answer
 */
router.get("/airdrop/answer/:code", (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (cleanCode.length < 3) {
      return res.status(400).json({ success: false, message: "Invalid pairing code" });
    }
    const item = airdropSessions.get(cleanCode);
    if (!item) {
      return res.status(404).json({ success: false, message: "Session expired" });
    }
    if (!item.answerToken) {
      return res.json({ success: true, ready: false });
    }
    return res.json({ success: true, ready: true, answerToken: item.answerToken });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/p2p/stats
 * Overview of global mesh state
 */
router.get("/stats", (req, res) => {
  let totalSeeders = 0;
  let activeNotesSeeded = meshSeeders.size;
  for (const peers of meshSeeders.values()) {
    totalSeeders += peers.size;
  }

  return res.json({
    success: true,
    activeNotesSeeded,
    totalSeeders,
    protocol: "WebRTC DataChannel Mesh (Campus/Hostel Wi-Fi Accelerator)",
  });
});

module.exports = router;

