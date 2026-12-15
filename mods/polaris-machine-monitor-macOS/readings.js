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
const MEMORY_PRESSURE_FREE = /System-wide memory free percentage:\s*(\d+)%/;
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
    if (!isUserVolume(mount)) continue;
    const total = Number(blocks);
    const free = Number(available);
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

export function parseVmStat(stdout) {
  const text = String(stdout);
  const size = VM_PAGE_SIZE.exec(text.split(/\r?\n/, 1)[0]);
  if (!size) throw new Error("unexpected vm_stat output: missing page size on the first line");
  const counts = {};
  for (const [key, label] of Object.entries(VM_COUNTS)) {
    const line = new RegExp(`^${label}:\\s+(\\d+)\\.?\\s*$`, "m").exec(text);
    if (!line) throw new Error(`unexpected vm_stat output: missing "${label}"`);
    counts[key] = Number(line[1]);
  }
  return { pageSize: Number(size[1]), ...counts };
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

export function memoryFigures({ vmStat, memsize }) {
  const page = vmStat.pageSize;
  const totalBytes = memsize;
  const wiredBytes = vmStat.wiredDown * page;
  const activeBytes = vmStat.active * page;
  const compressedBytes = vmStat.compressor * page;
  const cachedBytes = vmStat.fileBacked * page;
  const freeBytes = (vmStat.free + vmStat.speculative) * page;
  const inUseBytes = wiredBytes + activeBytes + compressedBytes;
  if (!(totalBytes > 0) || inUseBytes > totalBytes) {
    throw new Error("unexpected memory figures: in-use pages exceed total memory");
  }
  return { totalBytes, wiredBytes, activeBytes, compressedBytes, cachedBytes, freeBytes, inUseBytes };
}

export function pressureLevel(percentUsed) {
  if (!Number.isFinite(percentUsed)) throw new Error(`unexpected percentUsed: ${percentUsed}`);
  if (percentUsed >= THRESHOLDS.pressure.critical) return "critical";
  if (percentUsed >= THRESHOLDS.pressure.high) return "high";
  return "ok";
}

export function resolvePressure(memory, memoryPressureStdout) {
  const freePercent = parseMemoryPressure(memoryPressureStdout);
  if (freePercent !== null) return { level: pressureLevel(100 - freePercent), source: "memory_pressure" };
  return { level: pressureLevel((memory.inUseBytes / memory.totalBytes) * 100), source: "derived" };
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
// page counts and reported with source "derived".
async function pressureOutput(run) {
  try {
    return await output(run, "memory_pressure", MEMORY_PRESSURE, []);
  } catch {
    return null;
  }
}

export async function sample(run) {
  const [vmText, memText, pressureText, dfText] = await Promise.all([
    output(run, "vm_stat", VM_STAT, []),
    output(run, "sysctl -n hw.memsize", SYSCTL, ["-n", "hw.memsize"]),
    pressureOutput(run),
    output(run, "df -k -l", DF, ["-k", "-l"]),
  ]);
  const figures = memoryFigures({ vmStat: parseVmStat(vmText), memsize: parseMemTotal(memText) });
  const memory = { ...figures, pressure: resolvePressure(figures, pressureText) };
  return { memory, disks: parseDf(dfText), takenAt: Date.now() };
}
