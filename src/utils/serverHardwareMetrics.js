/**
 * ============================================================================
 * SERVER HARDWARE & LINUX CGROUP METRICS ENGINE
 * ============================================================================
 * Reads real container quotas & usage (cgroup v2 / v1) alongside bare-metal
 * host specs with delta-sampled CPU percentages (never stale boot averages).
 */

const os = require("os");
const fs = require("fs");

function readTrimmedFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, "utf8").trim();
    }
  } catch (_) {}
  return "";
}

/**
 * Resolves allocated vCPU quota from Linux cgroups (e.g. Render Free = 0.1 vCPU).
 * Returns null if CPU is uncapped (`max`) or not running inside a CPU cgroup.
 */
function getContainerCpuQuota() {
  // 1. Linux cgroup v2: /sys/fs/cgroup/cpu.max -> "<quota|max> <period>"
  const cpuMaxRaw = readTrimmedFile("/sys/fs/cgroup/cpu.max");
  if (cpuMaxRaw) {
    const parts = cpuMaxRaw.split(/\s+/);
    if (parts[0] === "max") {
      return { vcpu: null, quotaUs: null, periodUs: Number(parts[1]) || 100000, cgroupVersion: 2 };
    }
    const quotaUs = Number(parts[0]);
    const periodUs = Number(parts[1]) || 100000;
    if (Number.isFinite(quotaUs) && quotaUs > 0 && periodUs > 0) {
      return {
        vcpu: Number((quotaUs / periodUs).toFixed(2)),
        quotaUs,
        periodUs,
        cgroupVersion: 2,
      };
    }
  }

  // 2. Linux cgroup v1
  const v1Quota = Number(readTrimmedFile("/sys/fs/cgroup/cpu/cpu.cfs_quota_us") || 0);
  const v1Period = Number(readTrimmedFile("/sys/fs/cgroup/cpu/cpu.cfs_period_us") || 100000);
  if (Number.isFinite(v1Quota) && v1Quota > 0 && Number.isFinite(v1Period) && v1Period > 0) {
    return {
      vcpu: Number((v1Quota / v1Period).toFixed(2)),
      quotaUs: v1Quota,
      periodUs: v1Period,
      cgroupVersion: 1,
    };
  }

  return { vcpu: null, quotaUs: null, periodUs: 100000, cgroupVersion: null };
}

/**
 * Reads cumulative container CPU microseconds + throttle stats from Linux cgroups.
 */
function readContainerCpuStat() {
  // 1. Linux cgroup v2: /sys/fs/cgroup/cpu.stat -> key value lines
  const statRaw = readTrimmedFile("/sys/fs/cgroup/cpu.stat");
  if (statRaw) {
    const stats = {};
    for (const line of statRaw.split(/\r?\n/)) {
      const [k, v] = line.trim().split(/\s+/);
      if (k && v !== undefined && !Number.isNaN(Number(v))) {
        stats[k] = Number(v);
      }
    }
    if (typeof stats.usage_usec === "number") {
      return {
        usageUsec: stats.usage_usec,
        userUsec: stats.user_usec ?? 0,
        systemUsec: stats.system_usec ?? 0,
        nrThrottled: stats.nr_throttled ?? 0,
        throttledUsec: stats.throttled_usec ?? 0,
      };
    }
  }

  // 2. Linux cgroup v1: cpuacct.usage (nanoseconds)
  const v1UsageNs = Number(readTrimmedFile("/sys/fs/cgroup/cpuacct/cpuacct.usage") || 0);
  if (Number.isFinite(v1UsageNs) && v1UsageNs > 0) {
    return {
      usageUsec: Math.round(v1UsageNs / 1000),
      userUsec: 0,
      systemUsec: 0,
      nrThrottled: 0,
      throttledUsec: 0,
    };
  }

  return null;
}

/**
 * Resolves container memory limit and real kernel cgroup memory usage (bytes).
 */
function getContainerMemoryStats() {
  let limitBytes = null;
  let cgroupUsedBytes = null;

  // 1. cgroup v2
  const v2Max = readTrimmedFile("/sys/fs/cgroup/memory.max");
  if (v2Max && v2Max !== "max") {
    const val = parseInt(v2Max, 10);
    if (!Number.isNaN(val) && val > 0 && val < 1099511627776) limitBytes = val;
  }
  const v2Current = readTrimmedFile("/sys/fs/cgroup/memory.current");
  if (v2Current) {
    const val = parseInt(v2Current, 10);
    if (!Number.isNaN(val) && val >= 0 && val < 1099511627776) {
      let workingSet = val;
      const v2Stat = readTrimmedFile("/sys/fs/cgroup/memory.stat");
      if (v2Stat) {
        const match = v2Stat.match(/^inactive_file\s+(\d+)/m);
        if (match && match[1]) {
          const inactiveFile = parseInt(match[1], 10);
          if (!Number.isNaN(inactiveFile) && inactiveFile > 0 && inactiveFile < val) {
            workingSet = val - inactiveFile;
          }
        }
      }
      cgroupUsedBytes = workingSet;
    }
  }

  // 2. cgroup v1 fallback
  if (!limitBytes) {
    const v1Limit = readTrimmedFile("/sys/fs/cgroup/memory/memory.limit_in_bytes");
    if (v1Limit) {
      const val = parseInt(v1Limit, 10);
      if (!Number.isNaN(val) && val > 0 && val < 1099511627776) limitBytes = val;
    }
  }
  if (cgroupUsedBytes === null) {
    const v1Usage = readTrimmedFile("/sys/fs/cgroup/memory/memory.usage_in_bytes");
    if (v1Usage) {
      const val = parseInt(v1Usage, 10);
      if (!Number.isNaN(val) && val >= 0 && val < 1099511627776) {
        let workingSet = val;
        const v1Stat = readTrimmedFile("/sys/fs/cgroup/memory/memory.stat");
        if (v1Stat) {
          const match = v1Stat.match(/^total_inactive_file\s+(\d+)/m);
          if (match && match[1]) {
            const inactiveFile = parseInt(match[1], 10);
            if (!Number.isNaN(inactiveFile) && inactiveFile > 0 && inactiveFile < val) {
              workingSet = val - inactiveFile;
            }
          }
        }
        cgroupUsedBytes = workingSet;
      }
    }
  }

  // 3. Env / Platform fallback (or host total on local dev)
  if (!limitBytes) {
    const envMb = parseInt(process.env.RAM_LIMIT_MB, 10);
    const isRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL);
    if (!Number.isNaN(envMb) && envMb > 0) {
      limitBytes = envMb * 1024 * 1024;
    } else if (isRender) {
      limitBytes = 512 * 1024 * 1024;
    } else {
      limitBytes = os.totalmem() || 512 * 1024 * 1024;
    }
  }

  return { limitBytes, cgroupUsedBytes };
}

/**
 * Resolves live CPU clock frequency if `os.cpus()[0].speed` is 0 on AWS/KVM containers.
 */
function resolveCpuSpeedMHz(cpus) {
  const osSpeed = Number(cpus?.[0]?.speed || 0);
  if (osSpeed > 0) return Math.round(osSpeed);

  const cpuInfo = readTrimmedFile("/proc/cpuinfo");
  if (cpuInfo) {
    const m = cpuInfo.match(/cpu MHz\s*:\s*([0-9.]+)/i);
    if (m && m[1]) {
      const parsed = Math.round(Number(m[1]));
      if (parsed > 0) return parsed;
    }
  }

  const scalingCur = Number(readTrimmedFile("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq") || 0);
  if (scalingCur > 0) return Math.round(scalingCur / 1000);

  const cpuMaxFreq = Number(readTrimmedFile("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq") || 0);
  if (cpuMaxFreq > 0) return Math.round(cpuMaxFreq / 1000);

  return 0;
}

function readHostCpuTotals() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const core of cpus) {
    for (const type of Object.keys(core.times || {})) {
      total += core.times[type];
    }
    idle += core.times?.idle || 0;
  }
  return { idle, total, count: cpus.length || 1, cpus };
}

function formatUptimeStr(sec) {
  const safe = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(safe / 86400);
  const h = Math.floor((safe % 86400) / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(" ") || "0s";
}

// Unified sampled snapshot shared by /api/admin/system/hardware and clusterTelemetryService
let baselineSample = null;
let lastComputedCpuSnapshot = null;
let lastSampledWallMs = 0;

function takeCpuBaseline() {
  return {
    hrTimeNs: process.hrtime.bigint(),
    host: readHostCpuTotals(),
    cgroupStat: readContainerCpuStat(),
    procUsage: process.cpuUsage(),
  };
}

// Capture boot baseline and compute a clean 1-second warmup sample shortly after boot
baselineSample = takeCpuBaseline();
setTimeout(() => {
  try {
    getSampledCpuMetrics(true);
  } catch (_) {}
}, 1000).unref?.();

function getSampledCpuMetrics(forceSample = false) {
  const nowMs = Date.now();
  const cpuQuota = getContainerCpuQuota();
  const cpus = os.cpus() || [];
  const hostCores = cpus.length || 1;
  const effectiveVcpu = cpuQuota.vcpu || hostCores;

  // Reuse recent sample if less than 750ms elapsed so back-to-back calls return consistent numbers
  if (!forceSample && lastComputedCpuSnapshot && nowMs - lastSampledWallMs < 750) {
    return lastComputedCpuSnapshot;
  }

  const current = takeCpuBaseline();
  if (!baselineSample) {
    baselineSample = current;
  }

  const elapsedUsec = Number(current.hrTimeNs - baselineSample.hrTimeNs) / 1000;
  let hostCpuPercent = lastComputedCpuSnapshot?.hostCpuPercent ?? 0;
  let containerCpuPercent = lastComputedCpuSnapshot?.containerCpuPercent ?? 0;
  let processCpuPercent = lastComputedCpuSnapshot?.processCpuPercent ?? 0;

  if (elapsedUsec >= 150000) {
    // 1. Live Host CPU % (delta across all host logical cores since previous sample)
    const deltaTotal = current.host.total - baselineSample.host.total;
    const deltaIdle = current.host.idle - baselineSample.host.idle;
    if (deltaTotal > 0) {
      hostCpuPercent = Math.max(0, Math.min(100, Math.round(((deltaTotal - deltaIdle) / deltaTotal) * 100)));
    }

    // 2. Node.js process CPU % normalized against container vCPU quota
    const procDiff = process.cpuUsage(baselineSample.procUsage);
    const procCpuUsec = (procDiff.user || 0) + (procDiff.system || 0);
    processCpuPercent = Math.max(
      0,
      Math.min(100, Math.round((procCpuUsec / (elapsedUsec * effectiveVcpu)) * 100))
    );

    // 3. Container cgroup CPU % (accurate total container usage against Render quota!)
    if (current.cgroupStat && baselineSample.cgroupStat) {
      const cgroupDeltaUsec = Math.max(0, current.cgroupStat.usageUsec - baselineSample.cgroupStat.usageUsec);
      containerCpuPercent = Math.max(
        0,
        Math.min(100, Math.round((cgroupDeltaUsec / (elapsedUsec * effectiveVcpu)) * 100))
      );
    } else {
      containerCpuPercent = processCpuPercent;
    }

    baselineSample = current;
    lastSampledWallMs = nowMs;
  }

  // Primary CPU % shown for this backend node: container-accurate % when inside cgroup, else live delta host %
  const primaryUsagePercent = current.cgroupStat ? containerCpuPercent : hostCpuPercent;

  const snapshot = {
    model: (cpus[0]?.model || "Unknown Processor").trim(),
    speedMHz: resolveCpuSpeedMHz(cpus),
    cores: hostCores,
    hostCores,
    allocatedVcpu: cpuQuota.vcpu,
    effectiveVcpu,
    isContainerCapped: Boolean(cpuQuota.vcpu && cpuQuota.vcpu < hostCores),
    architecture: os.arch(),
    usagePercent: primaryUsagePercent,
    containerCpuPercent,
    hostCpuPercent,
    processCpuPercent,
    throttledCount: current.cgroupStat?.nrThrottled ?? 0,
    throttledSeconds: current.cgroupStat ? Math.round((current.cgroupStat.throttledUsec || 0) / 1e6) : 0,
    loadAvg: (os.loadavg ? os.loadavg() : [0, 0, 0]).map((l) => Number((l || 0).toFixed(2))),
  };

  lastComputedCpuSnapshot = snapshot;
  return snapshot;
}

/**
 * Returns one unified, internally consistent hardware telemetry snapshot
 * combining container quota/cgroup metrics and bare-metal host specs.
 */
function collectServerHardwareSnapshot() {
  const cpu = getSampledCpuMetrics(false);

  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();
  const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
  const hostMemUsagePercent = totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0;

  const procMem = process.memoryUsage();
  const rssMB = Math.round(procMem.rss / 1048576);
  const heapUsedMB = Math.round(procMem.heapUsed / 1048576);
  const heapTotalMB = Math.round(procMem.heapTotal / 1048576);
  const externalMB = Math.round((procMem.external || 0) / 1048576);

  const { limitBytes: containerLimitBytes, cgroupUsedBytes } = getContainerMemoryStats();
  const containerLimitMB = Math.round(containerLimitBytes / 1048576);
  const cgroupUsedMB = cgroupUsedBytes !== null ? Math.round(cgroupUsedBytes / 1048576) : null;
  const containerUsedMB = cgroupUsedMB !== null ? cgroupUsedMB : rssMB;
  const containerFreeMB = Math.max(0, containerLimitMB - containerUsedMB);
  const containerUsagePercent = Math.min(
    100,
    Math.max(0, containerLimitMB > 0 ? Math.round((containerUsedMB / containerLimitMB) * 100) : 0)
  );

  const netInterfaces = os.networkInterfaces ? os.networkInterfaces() : {};
  const activeNets = [];
  for (const [ifName, addrs] of Object.entries(netInterfaces)) {
    for (const a of addrs || []) {
      if (!a.internal && a.family === "IPv4") {
        activeNets.push({ iface: ifName, address: a.address, netmask: a.netmask });
      }
    }
  }

  const sysUptimeSec = Math.floor(os.uptime());
  const procUptimeSec = Math.floor(process.uptime());

  return {
    cpu,
    containerMemory: {
      limitBytes: containerLimitBytes,
      limitMB: containerLimitMB,
      limitGB: (containerLimitBytes / 1073741824).toFixed(2),
      usedMB: containerUsedMB,
      cgroupUsedMB,
      rssMB,
      usagePercent: containerUsagePercent,
      freeMB: containerFreeMB,
      isCgroupMeasured: cgroupUsedBytes !== null,
    },
    hostMemory: {
      totalBytes: totalMemBytes,
      freeBytes: freeMemBytes,
      usedBytes: usedMemBytes,
      totalMB: Math.round(totalMemBytes / 1048576),
      usedMB: Math.round(usedMemBytes / 1048576),
      freeMB: Math.round(freeMemBytes / 1048576),
      totalGB: (totalMemBytes / 1073741824).toFixed(2),
      freeGB: (freeMemBytes / 1073741824).toFixed(2),
      usedGB: (usedMemBytes / 1073741824).toFixed(2),
      usagePercent: hostMemUsagePercent,
    },
    v8ProcessMemory: {
      rssMB,
      heapTotalMB,
      heapUsedMB,
      externalMB,
    },
    os: {
      platform: os.platform(),
      type: os.type(),
      release: os.release(),
      hostname: os.hostname(),
      arch: os.arch(),
      uptimeSeconds: sysUptimeSec,
      uptimeFormatted: formatUptimeStr(sysUptimeSec),
    },
    process: {
      pid: process.pid,
      nodeVersion: process.version,
      uptimeSeconds: procUptimeSec,
      uptimeFormatted: formatUptimeStr(procUptimeSec),
    },
    network: {
      interfaces: activeNets,
      port: process.env.PORT || 5000,
    },
  };
}

module.exports = {
  collectServerHardwareSnapshot,
  formatUptimeStr,
};
