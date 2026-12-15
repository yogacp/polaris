// View model for the Machine panel: numbers in, labels and fractions out. Plain JS with no Herdr
// imports, so the tests run under Node. Colours are theme token names; main.js resolves them.

const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;
const TB = GB * KB;
const FRESH_SECONDS = 5;

function scaled(bytes, unit) {
  const value = bytes / unit;
  if (value >= 10) return String(Math.round(value));
  return String(Number(value.toFixed(1)));
}

function checkBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) throw new Error(`cannot show ${bytes} bytes`);
}

export function formatBytes(bytes) {
  checkBytes(bytes);
  if (bytes >= TB) return `${scaled(bytes, TB)} TB`;
  if (bytes >= GB) return `${scaled(bytes, GB)} GB`;
  if (bytes >= MB) return `${scaled(bytes, MB)} MB`;
  if (bytes >= KB) return `${scaled(bytes, KB)} KB`;
  return `${bytes} B`;
}

// The memory figures are always in GB, even under 1 GB, so the legend reads in one unit.
export function gbLabel(bytes) {
  checkBytes(bytes);
  return `${scaled(bytes, GB)} GB`;
}

export const PRESSURE_LEVELS = [
  { level: "ok", word: "Normal", tone: "done" },
  { level: "high", word: "Warning", tone: "working" },
  { level: "critical", word: "Critical", tone: "ansi1" },
];

export function pressureView(pressure) {
  const index = PRESSURE_LEVELS.findIndex((p) => p.level === pressure.level);
  if (index < 0) throw new Error(`unknown pressure level: ${pressure.level}`);
  const current = PRESSURE_LEVELS[index];
  return {
    word: current.word,
    tone: current.tone,
    markerFraction: (index + 0.5) / PRESSURE_LEVELS.length,
    levels: PRESSURE_LEVELS.map((p, i) => ({ word: p.word, tone: p.tone, current: i === index })),
    derived: pressure.source === "derived",
  };
}

// Ring order and colours follow the legend. The fractions are shares of the five parts, not of
// total memory: cached file pages overlap active pages, so the parts need not add up to total.
const MEMORY_PARTS = [
  { key: "wired", label: "Wired", field: "wiredBytes", tone: "ansi4" },
  { key: "active", label: "Active", field: "activeBytes", tone: "ansi12" },
  { key: "compressed", label: "Compressed", field: "compressedBytes", tone: "ansi5" },
  { key: "cached", label: "Cached files", field: "cachedBytes", tone: "ansi8" },
  { key: "free", label: "Free", field: "freeBytes", tone: "dim" },
];

export function memoryView(memory) {
  const sum = MEMORY_PARTS.reduce((total, part) => total + memory[part.field], 0);
  return {
    totalLabel: `${gbLabel(memory.totalBytes)} total`,
    inUseLabel: gbLabel(memory.inUseBytes),
    ring: MEMORY_PARTS.map((part) => ({
      key: part.key,
      tone: part.tone,
      fraction: sum > 0 ? memory[part.field] / sum : 0,
    })),
    legend: MEMORY_PARTS.map((part) => ({
      key: part.key,
      label: part.label,
      tone: part.tone,
      value: gbLabel(memory[part.field]),
    })),
    pressure: pressureView(memory.pressure),
  };
}

// The 10 percent rule lives in readings.js; the panel shows its flag and never recomputes it.
export function isLowSpace(disk) {
  return disk.lowSpace === true;
}

export function disksView(disks) {
  return disks.map((disk) => ({
    key: disk.mount,
    name: disk.name,
    lowSpace: isLowSpace(disk),
    freeLabel: `${formatBytes(disk.freeBytes)} free of ${formatBytes(disk.totalBytes)}`,
    // df's Capacity column, not used / total: on APFS the two differ.
    usedFraction: Math.min(1, Math.max(0, (100 - disk.percentFree) / 100)),
  }));
}

export function updatedLabel(takenAt, now) {
  const age = Math.max(0, Math.floor((now - takenAt) / 1000));
  return age < FRESH_SECONDS ? "updated just now" : `updated ${age}s ago`;
}

function basenameOf(path) {
  return path.split("/").filter(Boolean).pop() ?? path;
}

function whereOf(path) {
  if (path.includes("/Library/Developer/")) return "Xcode DerivedData";
  if (path.includes("/.npm/")) return "npm cache";
  return "App cache";
}

export function offerRows(items) {
  return items.map((item) => ({
    key: item.path,
    kind: item.kind,
    title: item.kind === "npm-cache" ? "npm cache" : basenameOf(item.path),
    where: whereOf(item.path),
    sizeLabel: item.sizeKb == null ? null : formatBytes(item.sizeKb * KB),
    error: item.error ?? null,
  }));
}

export function toggleKey(selected, key) {
  return selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
}

// Maps picked rows to cleanup.plan() selections. Rows that are gone after a reload, or whose
// size could not be read, are dropped here rather than sent.
export function selectionsFor(selected, items) {
  const byKey = new Map(items.map((item) => [item.path, item]));
  return selected
    .map((key) => byKey.get(key))
    .filter((item) => item && !item.error)
    .map((item) => (item.kind === "npm-cache" ? { type: "npm-cache" } : { type: "path", path: item.path }));
}

export function planView(plan) {
  const totalKb = plan.items.reduce((sum, item) => sum + item.sizeKb, 0);
  return {
    totalLabel: formatBytes(totalKb * KB),
    count: plan.items.length,
    lines: plan.items.map((item) => ({
      key: item.path,
      title: item.kind === "npm-cache" ? "npm cache" : basenameOf(item.path),
      sizeLabel: formatBytes(item.sizeKb * KB),
    })),
    refused: plan.refused.map((r) => ({ key: r.path ?? "selection", reason: r.reason })),
  };
}

export function resultSummary(results) {
  const done = results.filter((r) => r.ok).length;
  return `${done} of ${results.length} done`;
}

function itemsLabel(count) {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

// Trash is null when it holds nothing, so the Trash row reads "empty" instead of "0 items".
export function trashLine(trash) {
  if (!trash || trash.itemCount === 0) return "Trash is empty";
  return `Trash: ${formatBytes(trash.sizeKb * KB)}, ${itemsLabel(trash.itemCount)}`;
}

// planTrash() has no refused list and one item (the Trash folder), so it gets its own line.
export function trashPlanLine(plan) {
  const sizeKb = plan.items.reduce((sum, item) => sum + item.sizeKb, 0);
  return `Empty Trash: ${formatBytes(sizeKb * KB)}, ${itemsLabel(plan.itemCount)}`;
}
