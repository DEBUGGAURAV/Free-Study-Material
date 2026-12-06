/**
 * ============================================================================
 * 🤖 CLIENT HARDWARE & NETWORK ADAPTIVE ENGINE
 * ============================================================================
 * Solves the Old / Budget Device problem:
 * - Detects client device RAM (GB), CPU cores, mobile form factor & connection
 * - Dynamically evaluates all Tab 10 "auto" settings to optimal parameters
 * - Anti-Crash Guard: If Admin configured "High" (e.g. 20 peers, 10 OCR pages,
 *   Float32 AI), but student opens on an old/budget phone (2GB RAM, 2 cores),
 *   this engine safely clamps heavy workloads so the browser NEVER crashes!
 * ============================================================================
 */

import { detectClientNetworkProfile } from "./clientCompressor";

export const DEFAULT_TECH_SETTINGS = {
  enableCdnAutoPrewarm: true,
  cdnMaxRamItems: "auto",
  enableP2pAirDrop: true,
  p2pMaxPeers: "auto",
  autoP2pHardwareGuard: true,
  enableClientAi: true,
  aiQuantization: "auto",
  aiMaxContextChunks: "auto",
  enableClientOcr: true,
  ocrMaxPages: "auto",
  ocrBinarization: true,
  enableClientCompression: true,
  compressionQuality: "auto",
  autoNetworkAdaptive: true,
  removeUnusedXrefs: true,
  enableOfflineQueue: true,
  inactivityTimeoutMinutes: "auto",
  enableInactivityWarning: true,
  enableDbWriteShield: true,
  dbWriteShieldMode: "auto",
  enableFormulaClipper: true,
  enableStudyRoom: true,
  studyRoomMaxUsers: "auto",
  enableSmartDeduplication: true,
  dedupMaxVarianceMB: 3,
  dedupMaxVarianceBytes: 3 * 1024 * 1024,
  enableAiMermaid: true,
  enableWebPush: true,
  enableShareRevisionCard: true,
  enablePdfBranding: true,
  pdfBrandingSiteUrl: "freestudymaterial.pages.dev",
  pdfCornerStyle: "qr_and_link",
  pdfCornerDestination: "note",
  enableTelegramConnect: true,
  telegramGroupUrl: "https://t.me/AKTUNOTESGROUP",
};

/**
 * Detect client hardware specifications and performance tier
 */
export function detectClientHardwareProfile() {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      tier: "mid",
      cores: 4,
      memoryGB: 4,
      isMobile: false,
      isLowEnd: false,
      isUltraLowEnd: false,
      isPowerSave: false,
      label: "Desktop Standard",
      realRomGB: 256,
      realRomLabel: "256 GB Fast SSD",
    };
  }

  const ua = navigator.userAgent || "";
  const chPlatform = (navigator.userAgentData?.platform || "").toLowerCase();
  let cores = navigator.hardwareConcurrency || 4;
  const hasDeviceMemory = typeof navigator.deviceMemory === "number" && navigator.deviceMemory > 0;
  let memoryGB = hasDeviceMemory ? navigator.deviceMemory : 4; // Note: Chromium deviceMemory is capped at 8 GB
  const memoryCapped = Boolean(hasDeviceMemory && navigator.deviceMemory >= 8);
  const isTouch = "ontouchstart" in window || (navigator.maxTouchPoints || 0) > 0;
  const isIphone = /iPhone/i.test(ua);
  const isIpad = /iPad/i.test(ua) || (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1);
  const isMac = (/Macintosh|Mac OS X/i.test(ua) || chPlatform === "macos") && !isIphone && !isIpad;
  const isWindows = /Windows/i.test(ua) || chPlatform === "windows";
  const isAndroid = /Android/i.test(ua) || chPlatform === "android";
  const isLinuxDesktop = /Linux/i.test(ua) && !isAndroid && !/CrOS/i.test(ua);
  // Platform-accurate mobile detection: NEVER classify a resized Windows/Mac/Linux desktop window as mobile!
  const isMobile = Boolean(
    isIphone ||
    isAndroid ||
    navigator.userAgentData?.mobile === true ||
    (!isWindows && !isMac && !isLinuxDesktop && !isIpad && /webOS|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua))
  );

  // Safari WebKit (iOS & macOS) does not expose navigator.deviceMemory. Use safe internal tiering only:
  if (!hasDeviceMemory) {
    if (isMac) {
      memoryGB = cores >= 10 ? 16 : 8;
    } else if (isIphone || isIpad) {
      cores = Math.max(cores, 6);
      memoryGB = 6;
    }
  }

  const memoryLabel = hasDeviceMemory
    ? (memoryCapped ? `${navigator.deviceMemory}+ GB RAM (Browser Cap)` : `${navigator.deviceMemory} GB RAM`)
    : isMac
    ? "Unified Memory (Browser Hidden)"
    : isIphone || isIpad
    ? "Apple RAM (Browser Hidden)"
    : "Hidden by Browser";

  // Estimated storage tier (clearly labeled as Est. because browsers sandbox physical disk size)
  let realRomGB = 128;
  let realRomLabel = "~128 GB Storage (Est.)";

  if (isMac) {
    realRomGB = cores >= 12 ? 1024 : (cores >= 10 ? 512 : 256);
    realRomLabel = realRomGB >= 1024 ? "~1 TB Apple SSD (Est.)" : `~${realRomGB} GB Apple SSD (Est.)`;
  } else if (isIphone || isIpad) {
    realRomGB = 128;
    realRomLabel = "~128 GB Apple NVMe (Est.)";
  } else if (!isMobile) {
    realRomGB = cores >= 12 && memoryGB >= 8 ? 512 : 256;
    realRomLabel = `~${realRomGB} GB SSD (Est.)`;
  } else {
    realRomGB = memoryGB >= 8 && cores >= 8 ? 256 : memoryGB >= 4 || cores >= 6 ? 128 : 64;
    realRomLabel = `~${realRomGB} GB ROM (Est.)`;
  }

  // Ultra low-end: 2GB or less RAM, or dual core, or 2G network
  const isUltraLowEnd = !isMac && !isIphone && !isIpad && ((hasDeviceMemory && memoryGB <= 2) || cores <= 2);
  const isLowEnd = isUltraLowEnd || (!isMac && !isIphone && !isIpad && ((hasDeviceMemory && memoryGB < 4) || cores < 4 || (isMobile && hasDeviceMemory && memoryGB <= 3)));

  let tier = "mid";
  if (isUltraLowEnd) {
    tier = "ultra_low";
  } else if (isLowEnd) {
    tier = "low";
  } else if (isMac || (cores >= 8 && memoryGB >= 8 && !isMobile)) {
    tier = "workstation";
  } else if (cores >= 6 && memoryGB >= 6) {
    tier = "high";
  }

  let networkProfile = null;
  try {
    networkProfile = detectClientNetworkProfile();
  } catch (_) {
    networkProfile = { isSlow: false, effectiveType: "4g" };
  }

  const isMeteredOrSlow = networkProfile?.isSlow || networkProfile?.saveData;

  const ramSnippet = hasDeviceMemory ? (memoryCapped ? `${memoryGB}GB+ RAM` : `${memoryGB}GB RAM`) : (isMac ? "Unified Memory" : "Browser RAM Hidden");
  const label = isMac
    ? `Apple Mac (${cores} Threads, ${ramSnippet})`
    : isIphone
    ? `Apple iPhone (${cores} Cores)`
    : isIpad
    ? `Apple iPad (${cores} Cores)`
    : isUltraLowEnd
    ? `Budget Device (${cores} Threads, ${ramSnippet})`
    : isLowEnd
    ? `Entry Device (${cores} Threads, ${ramSnippet})`
    : tier === "workstation"
    ? `Desktop Workstation (${cores} Threads, ${ramSnippet})`
    : `${isMobile ? "Mobile Device" : "Desktop PC"} (${cores} Threads, ${ramSnippet})`;

  return {
    tier,
    cores,
    memoryGB: hasDeviceMemory ? memoryGB : null,
    memoryCapped,
    memoryLabel,
    realRomGB,
    realRomLabel,
    isMobile,
    isTouch,
    isLowEnd,
    isUltraLowEnd,
    isMeteredOrSlow,
    networkProfile,
    label,
  };
}

/**
 * Compute the effective runtime configuration for a student's device.
 * Even if Admin sets "High" limits, this ensures old devices never crash.
 *
 * @param {Object} rawSettings Settings loaded from tech_controls
 * @returns {Object} Final safe, device-adapted parameters
 */
export function getEffectiveTechConfig(rawSettings = {}) {
  const hw = detectClientHardwareProfile();
  const guardEnabled = rawSettings.autoP2pHardwareGuard !== false;
  const netGuardEnabled = rawSettings.autoNetworkAdaptive !== false;

  // 1. Edge CDN RAM items (Max cached in memory)
  let cdnMaxRamItems = 50;
  if (rawSettings.cdnMaxRamItems === "auto" || !rawSettings.cdnMaxRamItems) {
    if (hw.isUltraLowEnd) cdnMaxRamItems = 15;
    else if (hw.isLowEnd) cdnMaxRamItems = 30;
    else if (hw.tier === "workstation") cdnMaxRamItems = 100;
    else cdnMaxRamItems = 50;
  } else {
    cdnMaxRamItems = parseInt(rawSettings.cdnMaxRamItems, 10) || 50;
    // Anti-Crash Clamp: If old phone and admin set 100, clamp to 25
    if (guardEnabled && hw.isUltraLowEnd && cdnMaxRamItems > 25) {
      cdnMaxRamItems = 25;
    }
  }

  // 2. P2P Campus AirDrop Max Peers
  let p2pMaxPeers = 5;
  if (rawSettings.p2pMaxPeers === "auto" || !rawSettings.p2pMaxPeers) {
    if (hw.isUltraLowEnd || hw.isMeteredOrSlow) p2pMaxPeers = 2;
    else if (hw.isLowEnd) p2pMaxPeers = 4;
    else if (hw.tier === "workstation") p2pMaxPeers = 15;
    else p2pMaxPeers = 8;
  } else {
    p2pMaxPeers = parseInt(rawSettings.p2pMaxPeers, 10) || 8;
    // Anti-Crash Clamp: Never open 20 WebRTC peer connections on a budget phone
    if (guardEnabled && hw.isLowEnd && p2pMaxPeers > 4) {
      p2pMaxPeers = 4;
    }
  }

  // 3. Client Neural AI Quantization
  let aiQuantization = "int8";
  if (rawSettings.aiQuantization === "auto" || !rawSettings.aiQuantization) {
    if (hw.isUltraLowEnd || hw.isLowEnd) aiQuantization = "int4";
    else if (hw.tier === "workstation") aiQuantization = "float32";
    else aiQuantization = "int8";
  } else {
    aiQuantization = rawSettings.aiQuantization;
    // Anti-Crash Clamp: Float32 causes OOM on <3GB RAM devices
    if (guardEnabled && hw.isLowEnd && aiQuantization === "float32") {
      aiQuantization = "int8";
    }
  }

  // 4. Max RAG Context Chunks
  let aiMaxContextChunks = 10;
  if (rawSettings.aiMaxContextChunks === "auto" || !rawSettings.aiMaxContextChunks) {
    if (hw.isUltraLowEnd) aiMaxContextChunks = 3;
    else if (hw.isLowEnd) aiMaxContextChunks = 5;
    else if (hw.tier === "workstation") aiMaxContextChunks = 20;
    else aiMaxContextChunks = 10;
  } else {
    aiMaxContextChunks = parseInt(rawSettings.aiMaxContextChunks, 10) || 10;
    if (guardEnabled && hw.isLowEnd && aiMaxContextChunks > 8) {
      aiMaxContextChunks = 8;
    }
  }

  // 5. Client WASM OCR Max Pages
  let ocrMaxPages = 5;
  if (rawSettings.ocrMaxPages === "auto" || !rawSettings.ocrMaxPages) {
    if (hw.isUltraLowEnd) ocrMaxPages = 2;
    else if (hw.isLowEnd) ocrMaxPages = 3;
    else if (hw.tier === "workstation") ocrMaxPages = 15;
    else ocrMaxPages = 5;
  } else {
    ocrMaxPages = parseInt(rawSettings.ocrMaxPages, 10) || 5;
    // Anti-Crash Clamp: Tesseract WASM heap easily crashes mobile tabs on 10+ pages
    if (guardEnabled && hw.isLowEnd && ocrMaxPages > 3) {
      ocrMaxPages = 3;
    }
  }

  // 6. Adaptive PDF Compressor Quality
  let compressionQuality = 0.65;
  if (rawSettings.compressionQuality === "auto" || !rawSettings.compressionQuality) {
    if (hw.isMeteredOrSlow || hw.isUltraLowEnd) compressionQuality = 0.50;
    else if (hw.isLowEnd) compressionQuality = 0.65;
    else compressionQuality = 0.80;
  } else {
    compressionQuality = parseFloat(rawSettings.compressionQuality) || 0.65;
    if (netGuardEnabled && hw.isMeteredOrSlow && compressionQuality > 0.50) {
      compressionQuality = 0.50;
    }
  }

  // 7. Inactivity Timeout
  let inactivityTimeoutMinutes = 30;
  if (rawSettings.inactivityTimeoutMinutes === "auto" || rawSettings.inactivityTimeoutMinutes === undefined) {
    inactivityTimeoutMinutes = hw.isMobile ? 15 : 30;
  } else {
    inactivityTimeoutMinutes = parseInt(rawSettings.inactivityTimeoutMinutes, 10);
    if (isNaN(inactivityTimeoutMinutes)) inactivityTimeoutMinutes = 30;
  }

  // 8. Collaborative Study Room Max Users
  let studyRoomMaxUsers = 8;
  if (rawSettings.studyRoomMaxUsers === "auto" || !rawSettings.studyRoomMaxUsers) {
    studyRoomMaxUsers = hw.isMobile ? 4 : 8;
  } else {
    studyRoomMaxUsers = parseInt(rawSettings.studyRoomMaxUsers, 10) || 8;
    if (guardEnabled && hw.isLowEnd && studyRoomMaxUsers > 6) {
      studyRoomMaxUsers = 6;
    }
  }

  return {
    hardwareProfile: hw,
    cdnMaxRamItems,
    p2pMaxPeers,
    aiQuantization,
    aiMaxContextChunks,
    ocrMaxPages,
    compressionQuality,
    inactivityTimeoutMinutes,
    studyRoomMaxUsers,
    isAdaptiveActive: true,
  };
}

/**
 * 💾 Universal Display ROM Helper: Converts device specs into realistic physical ROM / SSD strings
 */
export function getDisplayRom(specs) {
  if (!specs) return "128GB ROM";
  if (specs.realRomLabel && typeof specs.realRomLabel === "string" && specs.realRomLabel.trim() && !/Quota/i.test(specs.realRomLabel)) {
    return specs.realRomLabel.trim();
  }
  if (specs.realRomGB && Number(specs.realRomGB) >= 32) {
    const isM = Boolean(specs.isMobile);
    return `~${Number(specs.realRomGB) >= 1024 ? "1 TB" : `${specs.realRomGB} GB`} ${isM ? "ROM" : "SSD"} (Est.)`;
  }
  if (specs.romGB && Number(specs.romGB) >= 32) {
    const isM = Boolean(specs.isMobile);
    return `~${Number(specs.romGB) >= 1024 ? "1 TB" : `${specs.romGB} GB`} ${isM ? "ROM" : "SSD"} (Est.)`;
  }
  const isMob = Boolean(
    specs.isMobile ||
    (specs.brand && /Phone|Redmi|Samsung|OnePlus|Vivo|Realme|Oppo|Pixel|iPhone/i.test(specs.brand)) ||
    (specs.label && /Phone|Mobile|iPhone/i.test(specs.label))
  );
  const rawStorage = specs.storage || specs.storageGB || 0;
  const numStorage = Number(rawStorage);
  if (numStorage > 0 && numStorage < 32) {
    const mem = Number(specs.memoryGB || 4);
    if (!isMob) {
      return mem >= 16 ? "512GB Fast SSD" : "256GB SSD";
    }
    return mem >= 8 ? "256GB ROM" : mem >= 6 ? "128GB ROM" : "128GB ROM";
  }
  if (specs.storage && typeof specs.storage === "string" && !specs.storage.includes("Fast Storage")) {
    return specs.storage;
  }
  return isMob ? "128GB ROM" : "256GB SSD";
}


