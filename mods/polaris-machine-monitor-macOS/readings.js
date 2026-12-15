const KIB = 1024;

export const THRESHOLDS = {
  pressure: { high: 85, critical: 95 },
  lowSpaceFreePercent: 10,
};

const DF_HEADER = "Filesystem";
const DF_ROW = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d{1,3})%\s+\d+\s+\d+\s+\d+%\s+(.+)$/;
const DF_NUMBERS_LINE = /^\d/;
const VM_PAGE_SIZE = /page size of (\d+) bytes/;
const VM_COUNTS = {
  free: "Pages free",
  speculative: "Pages speculative",
  active: "Pages active",
  inactive: "Pages inactive",
  wiredDown: "Pages wired down",
  compressor: "Pages occupied by compressor",
  fileBacked: "File-backed pages",
};
const VM_ANONYMOUS = "Anonymous pages";
const MEMORY_PRESSURE_FREE = /System-wide memory free percentage:\s*(\d+)%/;
const SWAP_USED = /used\s*=\s*(\d+(?:\.\d+)?)([KMG])/;
const SWAP_UNIT_BYTES = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 };
// Absolute paths, so a PATH entry cannot replace the tool.
const VM_STAT = "/usr/bin/vm_stat";
const SYSCTL = "/usr/sbin/sysctl";
const MEMORY_PRESSURE = "/usr/bin/memory_pressure";
const DF = "/bin/df";

function isUserVolume(mount) {
  return mount === "/" || mount.startsWith("/Volumes/");
}

function volumeName(mount) {
  return mount === "/" ? "Macintosh HD" : mount.split("/").pop();
}

function dfCount(digits, column, mount) {
  const value = Number(digits);
  if (!Number.isSafeInteger(value) || !Number.isSafeInteger(value * KIB)) {
    throw new Error(`unexpected df -k -l output: ${column} is out of range on ${mount}`);
  }
  return value;
}

export function parseDf(stdout) {
  const lines = String(stdout).split(/\r?\n/);
  const header = lines.findIndex((line) => line.startsWith(DF_HEADER));
  if (header === -1) throw new Error("unexpected df -k -l output: missing Filesystem header");
  const body = lines.slice(header + 1).map((line) => line.trim()).filter(Boolean);
  if (body.length === 0) throw new Error("unexpected df -k -l output: no data rows after the header");

  const volumes = [];
  for (let i = 0; i < body.length; i++) {
    let line = body[i];
    if (!/\s/.test(line) && DF_NUMBERS_LINE.test(body[i + 1] ?? "")) line += ` ${body[++i]}`;
    const match = DF_ROW.exec(line);
    if (!match) throw new Error(`unexpected df -k -l output: cannot read row "${line}"`);
    const [, , blocks, , available, capacity, mount] = match;
    if (Number(capacity) > 100) throw new Error(`unexpected df -k -l output: capacity ${capacity}% on ${mount}`);
    const total = dfCount(blocks, "1024-blocks", mount);
    const free = dfCount(available, "Available", mount);
    if (!isUserVolume(mount)) continue;
    if (total <= 0 || free > total) throw new Error(`unexpected df -k -l output: available out of range on ${mount}`);
    // Free space is the container's Available over its size. df's Capacity column is not used: on APFS it
    // covers only the sealed system volume and hides a nearly full container.
    const percentFree = (free * 100) / total;
    volumes.push({
      name: volumeName(mount),
      mount,
      totalBytes: total * KIB,
      usedBytes: (total - free) * KIB,
      freeBytes: free * KIB,
      percentFree,
      lowSpace: percentFree <= THRESHOLDS.lowSpaceFreePercent,
    });
  }
  if (!volumes.some((volume) => volume.mount === "/")) {
    throw new Error("unexpected df -k -l output: no root volume (/) row");
  }
  return volumes;
}

function countOf(text, label) {
  const line = new RegExp(`^${label}:\\s+(\\d+)\\.?\\s*$`, "m").exec(text);
  if (!line) return null;
  const value = Number(line[1]);
  if (!Number.isSafeInteger(value)) throw new Error(`unexpected vm_stat output: "${label}" is out of range`);
  return value;
}

export function parseVmStat(stdout) {
  const text = String(stdout);
  const size = VM_PAGE_SIZE.exec(text.split(/\r?\n/, 1)[0]);
  if (!size) throw new Error("unexpected vm_stat output: missing page size on the first line");
  const pageSize = Number(size[1]);
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) {
    throw new Error("unexpected vm_stat output: page size must be a positive integer");
  }
  const counts = {};
  for (const [key, label] of Object.entries(VM_COUNTS)) {
    const value = countOf(text, label);
    if (value === null) throw new Error(`unexpected vm_stat output: missing "${label}"`);
    counts[key] = value;
  }
  return { pageSize, ...counts, anonymous: countOf(text, VM_ANONYMOUS) };
}

export function parseSwapUsage(stdout) {
  const text = String(stdout ?? "");
  const match = SWAP_USED.exec(text);
  if (!match) throw new Error(`unexpected sysctl -n vm.swapusage output: "${text.trim()}"`);
  const bytes = Math.round(Number(match[1]) * SWAP_UNIT_BYTES[match[2]]);
  if (!Number.isSafeInteger(bytes)) {
    throw new Error(`unexpected sysctl -n vm.swapusage output: used value is out of range: "${match[0]}"`);
  }
  return bytes;
}

export function parseMemTotal(stdout) {
  const text = String(stdout).trim();
  const bytes = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new Error(`unexpected sysctl -n hw.memsize output: "${text}"`);
  }
  return bytes;
}

export function parseMemoryPressure(stdout) {
  const match = MEMORY_PRESSURE_FREE.exec(String(stdout ?? ""));
  if (!match) return null;
  const free = Number(match[1]);
  return free <= 100 ? free : null;
}

// App = anonymous pages (Activity Monitor); without that vm_stat line, the pages that are not file-backed.
export function memoryFigures({ vmStat, memsize, swapUsedBytes }) {
  const page = vmStat.pageSize;
  const totalBytes = memsize;
  const appPages = vmStat.anonymous ?? vmStat.active + vmStat.inactive + vmStat.speculative - vmStat.fileBacked;
  if (appPages < 0) {
    throw new Error("unexpected vm_stat output: App memory is negative (active + inactive + speculative - File-backed pages)");
  }
  const appBytes = appPages * page;
  const wiredBytes = vmStat.wiredDown * page;
  const compressedBytes = vmStat.compressor * page;
  const cachedBytes = vmStat.fileBacked * page;
  const freeBytes = (vmStat.free + vmStat.speculative) * page;
  const usedBytes = appBytes + wiredBytes + compressedBytes;
  if (!(totalBytes > 0) || usedBytes > totalBytes) {
    throw new Error("unexpected memory figures: used memory exceeds total memory");
  }
  if (freeBytes > totalBytes) throw new Error("unexpected memory figures: free memory exceeds total memory");
  if (cachedBytes > totalBytes) throw new Error("unexpected memory figures: cached memory exceeds total memory");
  return { totalBytes, usedBytes, appBytes, wiredBytes, compressedBytes, cachedBytes, freeBytes, swapUsedBytes };
}

export function pressureLevel(percentUsed) {
  if (!Number.isFinite(percentUsed)) throw new Error(`unexpected percentUsed: ${percentUsed}`);
  if (percentUsed >= THRESHOLDS.pressure.critical) return "critical";
  if (percentUsed >= THRESHOLDS.pressure.high) return "high";
  return "ok";
}

export function resolvePressure(memory, memoryPressureStdout, failureReason = null) {
  const freePercent = parseMemoryPressure(memoryPressureStdout);
  if (freePercent !== null) {
    const percent = 100 - freePercent;
    return { level: pressureLevel(percent), source: "memory_pressure", percent };
  }
  const percent = (memory.usedBytes / memory.totalBytes) * 100;
  return { level: pressureLevel(percent), source: "derived", percent, reason: failureReason ?? "unparseable output" };
}

async function output(run, label, command, args) {
  let result;
  try {
    result = await run(command, args);
  } catch (err) {
    throw new Error(`${label} could not run: ${err.message}`, { cause: err });
  }
  if (result?.code !== 0) {
    const detail = String(result?.stderr ?? "").trim();
    throw new Error(`${label} exited with code ${result?.code}${detail ? `: ${detail}` : ""}`);
  }
  return String(result.stdout ?? "");
}

// memory_pressure is optional: when it fails to run or exits non-zero, the level is derived from the
// page counts and reported with source "derived" and the reason it was not used.
async function pressureOutput(run) {
  let result;
  try {
    result = await run(MEMORY_PRESSURE, []);
  } catch {
    return { stdout: null, reason: "memory_pressure could not run" };
  }
  if (result?.code !== 0) return { stdout: null, reason: `memory_pressure exited ${result?.code}` };
  return { stdout: String(result.stdout ?? ""), reason: null };
}

export async function sample(run) {
  const [vmText, memText, swapText, pressure, dfText] = await Promise.all([
    output(run, "vm_stat", VM_STAT, []),
    output(run, "sysctl -n hw.memsize", SYSCTL, ["-n", "hw.memsize"]),
    output(run, "sysctl -n vm.swapusage", SYSCTL, ["-n", "vm.swapusage"]),
    pressureOutput(run),
    output(run, "df -k -l", DF, ["-k", "-l"]),
  ]);
  const figures = memoryFigures({
    vmStat: parseVmStat(vmText),
    memsize: parseMemTotal(memText),
    swapUsedBytes: parseSwapUsage(swapText),
  });
  const memory = { ...figures, pressure: resolvePressure(figures, pressure.stdout, pressure.reason) };
  return { memory, disks: parseDf(dfText), takenAt: Date.now() };
}
