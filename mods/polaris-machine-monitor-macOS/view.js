// View model for the Machine panel: numbers in, labels and fractions out. Plain JS with no Herdr
// imports, so the tests run under Node. Colours are theme token names; main.js resolves them.

import { THRESHOLDS } from "./readings.js";

const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;
const TB = GB * KB;
const FRESH_SECONDS = 5;
export const CACHE_PREVIEW_COUNT = 5;

function scaled(bytes, unit) {
  const value = bytes / unit;
  if (value >= 10) return String(Math.round(value));
  return String(Number(value.toFixed(1)));
}

function checkBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) throw new Error(`cannot show ${bytes} bytes`);
}

// Every GB value has two decimals (3.92 GB). MB, KB and TB keep their own rules.
export function formatBytes(bytes) {
  checkBytes(bytes);
  if (bytes >= TB) return `${scaled(bytes, TB)} TB`;
  if (bytes >= GB) return gbLabel(bytes);
  if (bytes >= MB) return `${scaled(bytes, MB)} MB`;
  if (bytes >= KB) return `${scaled(bytes, KB)} KB`;
  return `${bytes} B`;
}

export function gbLabel(bytes) {
  checkBytes(bytes);
  return `${(bytes / GB).toFixed(2)} GB`;
}

export const PRESSURE_LEVELS = [
  { level: "ok", word: "Normal", tone: "done" },
  { level: "high", word: "Warning", tone: "working" },
  { level: "critical", word: "Critical", tone: "ansi1" },
];

function pressureLevelOf(level) {
  const found = PRESSURE_LEVELS.find((p) => p.level === level);
  if (!found) throw new Error(`unknown pressure level: ${level}`);
  return found;
}

// The colour of a level, for the badge and for each point on the chart.
export function levelTone(level) {
  return pressureLevelOf(level).tone;
}

export function pressureView(pressure) {
  const current = pressureLevelOf(pressure.level);
  return {
    word: current.word,
    tone: current.tone,
    derived: pressure.source === "derived",
  };
}

// The dashed guides on the pressure chart, at readings.js's own thresholds.
export function chartGuides() {
  return [
    { percent: THRESHOLDS.pressure.high, label: `Warning ${THRESHOLDS.pressure.high}%`, tone: levelTone("high") },
    { percent: THRESHOLDS.pressure.critical, label: `Critical ${THRESHOLDS.pressure.critical}%`, tone: levelTone("critical") },
  ];
}

// Three minutes of pressure, one point per 3-second reading. The buffer lives in panel state only:
// it is never saved, and it starts empty each time the panel starts.
export const HISTORY_WINDOW_MS = 3 * 60 * 1000;
export const HISTORY_SLOTS = 60;

export function clampPercent(percent) {
  if (!Number.isFinite(percent)) throw new Error(`cannot chart pressure ${percent}`);
  return Math.min(100, Math.max(0, percent));
}

export function historyPoint(memory, takenAt) {
  return { takenAt, percent: clampPercent(memory.pressure.percent), level: memory.pressure.level };
}

// Drops points at or past the window and keeps the newest HISTORY_SLOTS. At a 3-second cadence the
// buffer holds exactly 60 points.
export function pushHistory(buffer, point) {
  const kept = buffer.filter((p) => point.takenAt - p.takenAt < HISTORY_WINDOW_MS);
  return [...kept, point].slice(-HISTORY_SLOTS);
}

// One entry per chart slot, oldest first. Empty slots sit on the left until the buffer fills.
export function chartSlots(buffer) {
  const empty = Array.from({ length: Math.max(0, HISTORY_SLOTS - buffer.length) }, () => null);
  return [...empty, ...buffer.slice(-HISTORY_SLOTS)];
}

// The plot is CHART_HEIGHT pixels tall. The top CHART_TOP pixels stay above the 100 percent line,
// so the Critical label fits inside the plot above its 95 percent guide.
export const CHART_HEIGHT = 104;
export const CHART_TOP = 14;
export const DOT_SIZE = 6;

// The y position of a percent in pixels, 0 at the top of the plot. Values outside 0 to 100 are clamped.
export function pointY(percent) {
  return CHART_TOP + (1 - clampPercent(percent) / 100) * (CHART_HEIGHT - CHART_TOP);
}

// The x position of a slot as a percent of the plot width: slot 0 is the left edge (3 min ago), the last slot the right edge (now).
export function chartX(index) {
  if (!Number.isInteger(index) || index < 0 || index >= HISTORY_SLOTS) throw new RangeError(`no chart slot ${index}`);
  return (index / (HISTORY_SLOTS - 1)) * 100;
}

// The top of the latest-point dot, kept inside the plot.
export function dotTop(y) {
  return Math.min(CHART_HEIGHT - DOT_SIZE, Math.max(0, y - DOT_SIZE / 2));
}

export function chartPoint(index, entry) {
  return { x: chartX(index), y: pointY(entry.percent), level: entry.level, tone: levelTone(entry.level) };
}

// Runs of one level, drawn one colour each. The point where the level changes ends one run and starts
// the next, so the two colours meet at that point. Empty slots break the line.
export function chartSegments(slots) {
  const segments = [];
  let current = null;
  slots.forEach((entry, index) => {
    if (!entry) {
      current = null;
      return;
    }
    const point = chartPoint(index, entry);
    if (current?.level === point.level) {
      current.points.push(point);
      return;
    }
    if (current) current.points.push(point);
    current = { level: point.level, tone: point.tone, points: [point] };
    segments.push(current);
  });
  return segments;
}

export function latestChartPoint(slots) {
  const index = slots.length - 1;
  return index >= 0 && slots[index] ? chartPoint(index, slots[index]) : null;
}

// The closed outline under a segment: its points, then straight down to the bottom of the plot.
export function areaOutline(points) {
  const first = points[0];
  const last = points.at(-1);
  return [...points, { x: last.x, y: CHART_HEIGHT }, { x: first.x, y: CHART_HEIGHT }];
}

const STACK_PARTS = [
  { key: "app", label: "App memory", field: "appBytes", tone: "ansi12" },
  { key: "wired", label: "Wired", field: "wiredBytes", tone: "ansi4" },
  { key: "compressed", label: "Compressed", field: "compressedBytes", tone: "ansi5" },
  { key: "cached", label: "Cached files", field: "cachedBytes", tone: "ansi8" },
  { key: "free", label: "Free", field: "freeBytes", tone: "dim" },
];

// The five parts are shares of their own sum, so the fractions add to 1. A zero total gives empty segments.
export function memoryStack(memory) {
  const sum = STACK_PARTS.reduce((total, part) => total + memory[part.field], 0);
  return STACK_PARTS.map((part) => ({
    key: part.key,
    label: part.label,
    tone: part.tone,
    fraction: sum > 0 ? memory[part.field] / sum : 0,
  }));
}

function toneOf(key) {
  return STACK_PARTS.find((part) => part.key === key)?.tone ?? null;
}

export function memoryView(memory) {
  const row = (key, label, value, headline = false) => ({ key, label, value: gbLabel(value), tone: toneOf(key), headline });
  return {
    totalLabel: gbLabel(memory.totalBytes),
    pressure: pressureView(memory.pressure),
    stack: memoryStack(memory),
    legendLeft: [
      row("used", "Used", memory.usedBytes, true),
      row("cached", "Cached files", memory.cachedBytes),
      row("swap", "Swap used", memory.swapUsedBytes),
    ],
    legendRight: [
      row("app", "App memory", memory.appBytes),
      row("wired", "Wired", memory.wiredBytes),
      row("compressed", "Compressed", memory.compressedBytes),
    ],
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
  if (age < FRESH_SECONDS) return "updated just now";
  if (age < 60) return `updated ${age}s ago`;
  return `updated ${Math.floor(age / 60)}m ago`;
}

// The footer's age label. takenAt is the last successful reading; a failed read leaves it old.
export function freshnessLabel(takenAt, now) {
  return takenAt == null ? "waiting for the first reading" : updatedLabel(takenAt, now);
}

// Background reloads of Caches and Trash run at most this often. Opening a section reloads at once.
export const RELOAD_MS = 60 * 1000;

// Decides one reload. Nothing reloads while a load is running, a plan is pending, or an action is
// running (busy). A background reload also waits for a visible window and for RELOAD_MS since the
// last load; a load that failed counts as a load, so a broken root is not retried every tick.
export function reloadDue({ now, loadedAt, inFlight, busy, visible, opened = false }) {
  if (inFlight || busy) return false;
  if (opened) return true;
  if (!visible) return false;
  return loadedAt == null || now - loadedAt >= RELOAD_MS;
}

// After a reload, picked rows that no longer exist are dropped and the rest stay picked.
export function keepSelection(selected, items) {
  const keys = new Set(items.map((item) => item.path));
  return selected.filter((key) => keys.has(key));
}

// cleanup.offer() lists each root it could not read. The panel shows every one; none is dropped.
export function offerErrorLines(errors) {
  return errors.map((e) => `Could not read ${tildePath(e.root)}: ${e.error}`);
}

// Gating for the buttons. The panel disables a control when its function returns false. Preview and
// Clean up are partners: while either runs, both are off.
export function cachesPreviewEnabled({ selectedCount, cleaning, planning }) {
  return selectedCount > 0 && !cleaning && !planning;
}

export function cleanEnabled({ plan, cleaning, planning }) {
  return Boolean(plan && plan.items.length > 0 && !cleaning && !planning);
}

export function trashPreviewEnabled({ trash, emptying, trashPlanning }) {
  return Boolean(trash && trash.itemCount > 0 && !emptying && !trashPlanning);
}

export function emptyTrashEnabled({ trashPlan, emptying, trashPlanning }) {
  return Boolean(trashPlan && trashPlan.items.length > 0 && !emptying && !trashPlanning);
}

// One action button. Its label and spinner follow the busy flag, and it is off while busy.
export function actionButton({ busy, enabled, idleLabel, busyLabel }) {
  return { label: busy ? busyLabel : idleLabel, spinning: busy, disabled: busy || !enabled };
}

// A results box shows at most RESULT_ROWS rows. Past that it keeps its height and scrolls inside.
export const RESULT_ROWS = 10;
export const RESULT_ROW_HEIGHT = 20;
export const RESULT_GAP = 2;

export function resultsBox(count) {
  return { rows: Math.min(count, RESULT_ROWS), scroll: count > RESULT_ROWS };
}

// Height of the scroll area: RESULT_ROWS rows and the gaps between them, so 10 rows fit without a scroll.
export function resultsListHeight() {
  return RESULT_ROWS * RESULT_ROW_HEIGHT + (RESULT_ROWS - 1) * RESULT_GAP;
}

// Clears the result of the last Clean up or Preview. Selection and plan are kept, so Done and a new
// Preview never change what is picked.
export function withoutResults(state) {
  return { selected: state.selected, plan: state.plan, planError: state.planError, results: null };
}

// The plan limit is cleanup.js's own constant, passed in by the caller. limitMs must be a finite number.
// Minutes round up, so the label never reads 0 before the plan has expired.
export function planExpiry(createdAt, now, limitMs) {
  if (!Number.isFinite(limitMs) || limitMs <= 0) throw new Error("plan limit must be a positive number");
  const remaining = createdAt + limitMs - now;
  if (remaining <= 0) return { expired: true, label: "Preview expired, press Preview again" };
  return { expired: false, label: `Preview expires in ${Math.ceil(remaining / 60000)} min` };
}

// Categories come from where cleanup.js finds an item, with no new scan location. Dev is the npm
// cache and the Xcode DerivedData folders; App is the direct children of ~/Library/Caches. Nothing
// produces System yet, so its chip stays hidden. Adding it needs its own decision first.
export const CATEGORIES = [
  { key: "all", label: "All" },
  { key: "dev", label: "Dev" },
  { key: "app", label: "App" },
  { key: "system", label: "System" },
];

function labelOf(key) {
  return CATEGORIES.find((c) => c.key === key).label;
}

export function categoryOf(item) {
  if (item.kind === "npm-cache" || item.path.includes("/Library/Developer/")) return "dev";
  return "app";
}

export function categoryCounts(items) {
  const counts = { all: items.length, dev: 0, app: 0, system: 0 };
  for (const item of items) counts[categoryOf(item)] += 1;
  return counts;
}

// Chips with no items are hidden. "All" always shows.
export function filterChips(counts, active) {
  return CATEGORIES.filter((c) => c.key === "all" || counts[c.key] > 0)
    .map((c) => ({ key: c.key, label: c.label, count: counts[c.key], active: c.key === active }));
}

// A filter whose category has no items (after a reload, say) falls back to All.
export function activeFilter(filter, counts) {
  return counts[filter] > 0 ? filter : "all";
}

export function filterItems(items, filter) {
  return filter === "all" ? items : items.filter((item) => categoryOf(item) === filter);
}

// Shows the first CACHE_PREVIEW_COUNT rows of the filtered view unless expanded.
export function visibleItems(items, filter, expanded) {
  const inView = filterItems(items, filter);
  const shown = expanded ? inView : inView.slice(0, CACHE_PREVIEW_COUNT);
  return { shown, hiddenCount: inView.length - shown.length };
}

// Changing the filter only changes what is shown. The selection and any plan are carried over
// unchanged, so the person can filter without losing a reviewed plan.
export function filterState(state, filter, counts) {
  return {
    filter: activeFilter(filter, counts),
    selected: state.selected,
    plan: state.plan,
    planError: state.planError,
    results: state.results,
  };
}

function tildePath(path) {
  return path.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
}

function basenameOf(path) {
  return path.split("/").filter(Boolean).pop() ?? path;
}

export function isSelectable(item) {
  return item.sizeKb != null && !item.error;
}

export function offerRows(items) {
  return items.map((item) => {
    const category = categoryOf(item);
    return {
      key: item.path,
      kind: item.kind,
      title: item.kind === "npm-cache" ? "npm cache" : basenameOf(item.path),
      category,
      categoryLabel: labelOf(category),
      path: tildePath(item.path),
      sizeKb: item.sizeKb ?? null,
      sizeLabel: item.sizeKb == null ? null : formatBytes(item.sizeKb * KB),
      error: item.error ?? null,
    };
  });
}

export function toggleKey(selected, key) {
  return selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
}

// An item with an unknown size cannot be planned, so Select all leaves it out.
export function selectableKeys(items) {
  return items.filter(isSelectable).map((item) => item.path);
}

// Select all adds the selectable items of the current filter view to the selection. It does not
// clear items picked in another view.
export function selectAllIn(selected, viewItems) {
  return [...selected, ...selectableKeys(viewItems).filter((key) => !selected.includes(key))];
}

// Every change to the picked set drops the plan and its result, so Clean can only run on a plan
// made for the current selection.
export function selectionState(selected) {
  return { selected, plan: null, planError: "", results: null };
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

// Picked items that still exist and have a known size. Used by the footer and the summary.
export function selectedTotals(items, selected) {
  const picked = items.filter((item) => selected.includes(item.path) && isSelectable(item));
  return { count: picked.length, kb: picked.reduce((sum, item) => sum + item.sizeKb, 0) };
}

export function selectedLabel(items, selected) {
  const totals = selectedTotals(items, selected);
  return `${totals.count} selected · ${formatBytes(totals.kb * KB)}`;
}

export function largestKb(items) {
  return items.filter(isSelectable).reduce((max, item) => Math.max(max, item.sizeKb), 0);
}

// A row's bar is its share of the largest item. It is only a visual hint.
export function shareOf(sizeKb, maxKb) {
  return sizeKb != null && maxKb > 0 ? Math.min(1, sizeKb / maxKb) : 0;
}

function itemsLabel(count) {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

// Trash is null when it holds nothing, so both labels read as zero.
export function trashView(trash) {
  return {
    countLabel: itemsLabel(trash?.itemCount ?? 0),
    sizeLabel: formatBytes((trash?.sizeKb ?? 0) * KB),
  };
}

// The Cleanup header: every cache found (with the sizes that are known) and the Trash.
export function cleanupSummaryLabel(items, trash) {
  const cachesKb = items.filter(isSelectable).reduce((sum, item) => sum + item.sizeKb, 0);
  const count = items.length;
  return `${count} ${count === 1 ? "cache" : "caches"} · ${formatBytes(cachesKb * KB)} · Trash ${formatBytes((trash?.sizeKb ?? 0) * KB)}`;
}

const SECTION_KEYS = ["cleanup", "cleanupHelp"];

// The Cleanup section and its help box start closed. The object lives on the panel, so a refresh keeps it; it is never saved.
export function initialSections() {
  return { cleanup: false, cleanupHelp: false };
}

// macOS answers a protected folder with "Operation not permitted" (du). Node's own EPERM text is lowercase,
// so the match ignores case.
const PERMISSION_DENIED = /operation not permitted/i;

export function permissionDenied(messages) {
  return messages.some((message) => typeof message === "string" && PERMISSION_DENIED.test(message));
}

// The help box shown inside the Cleanup card when macOS blocked one of its folders. main.js draws it as written.
export const FULL_DISK_ACCESS = {
  title: "Some folders are blocked by macOS",
  body: "macOS needs Full Disk Access for Herdr to read Trash and some caches.",
  steps: [
    "Open System Settings > Privacy & Security > Full Disk Access.",
    "Turn on the app that runs Herdr (Herdr.app). If you launch Polaris from ~/Applications, turn on Polaris.app too.",
    "Quit Herdr completely (Cmd+Q), then open it again.",
    "Open the Machine panel: sizes load again when the panel starts.",
  ],
  note: "Removing Full Disk Access turns the blocked sizes off again.",
};

export function toggledSections(sections, key, open) {
  if (!SECTION_KEYS.includes(key)) throw new Error(`unknown section: ${key}`);
  return { ...sections, [key]: open === true };
}

export function isOpen(sections, key) {
  return sections[key] === true;
}

// The bar's two segments: selected caches and the home Trash. The Trash only frees space once it is
// emptied, so the caption says so whenever the Trash is counted.
export function summaryView(items, selected, trash) {
  const cachesKb = selectedTotals(items, selected).kb;
  const trashKb = trash?.sizeKb ?? 0;
  const totalKb = cachesKb + trashKb;
  return {
    totalLabel: formatBytes(totalKb * KB),
    caption: trashKb > 0 ? "can be freed once the Trash is emptied" : "can be freed",
    cachesLabel: `Caches ${formatBytes(cachesKb * KB)} selected`,
    trashLabel: `Trash ${formatBytes(trashKb * KB)}`,
    cachesFraction: totalKb > 0 ? cachesKb / totalKb : 0,
    trashFraction: totalKb > 0 ? trashKb / totalKb : 0,
  };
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

// planTrash() has no refused list and one item (the Trash folder), so it gets its own line.
export function trashPlanLine(plan) {
  const sizeKb = plan.items.reduce((sum, item) => sum + item.sizeKb, 0);
  return `Empty Trash: ${formatBytes(sizeKb * KB)}, ${itemsLabel(plan.itemCount)}`;
}
