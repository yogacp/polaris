// View model for the Machine panel: numbers in, labels and fractions out. Plain JS with no Herdr
// imports, so the tests run under Node. Colours are theme token names; main.js resolves them.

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

export function cachesHeaderLabel(items) {
  const totalKb = items.filter(isSelectable).reduce((sum, item) => sum + item.sizeKb, 0);
  return `${items.length} found · ${formatBytes(totalKb * KB)}`;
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
