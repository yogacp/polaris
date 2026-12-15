import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  formatBytes, gbLabel, memoryView, memoryStack, pressureView, levelTone, chartGuides, disksView, isLowSpace, updatedLabel,
  offerRows, toggleKey, selectionsFor, planView, trashPlanLine, selectableKeys, selectionState,
  categoryOf, categoryCounts, filterChips, activeFilter, filterItems, visibleItems, filterState,
  selectAllIn, selectedTotals, selectedLabel, largestKb, shareOf, cleanupSummaryLabel, trashView, summaryView,
  CACHE_PREVIEW_COUNT, initialSections, toggledSections, isOpen,
  freshnessLabel, RELOAD_MS, reloadDue, keepSelection, offerErrorLines, cachesPreviewEnabled, cleanEnabled,
  trashPreviewEnabled, emptyTrashEnabled, planExpiry, permissionDenied, FULL_DISK_ACCESS,
  actionButton, resultsBox, withoutResults, RESULT_ROWS, RESULT_ROW_HEIGHT, RESULT_GAP, resultsListHeight,
  HISTORY_WINDOW_MS, HISTORY_SLOTS, pushHistory, chartSlots, historyPoint, clampPercent, pointY, chartX, dotTop,
  chartPoint, chartSegments, latestChartPoint, areaOutline, CHART_HEIGHT, CHART_TOP,
} from "../../mods/polaris-machine-monitor-macOS/view.js";
import { THRESHOLDS } from "../../mods/polaris-machine-monitor-macOS/readings.js";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

test("formatBytes keeps two decimals on GB and one on MB, and drops a trailing .0 on KB", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512 * 1024), "512 KB");
  assert.equal(formatBytes(9.6 * GB), "9.60 GB");
  assert.equal(formatBytes(16 * GB), "16.00 GB");
  assert.equal(formatBytes(245.4 * GB), "245.40 GB");
  assert.equal(formatBytes(3 * MB), "3 MB");
  assert.equal(formatBytes(1.8 * 1024 ** 4), "1.8 TB");
});

test("formatBytes and gbLabel refuse a negative or non-finite size", () => {
  assert.throws(() => formatBytes(-1), /cannot show/);
  assert.throws(() => gbLabel(Number.NaN), /cannot show/);
});

test("gbLabel always uses GB with two decimals, even under one GB", () => {
  assert.equal(gbLabel(GB / 2), "0.50 GB");
  assert.equal(gbLabel(3.92 * GB), "3.92 GB");
  assert.equal(gbLabel(0), "0.00 GB");
});

const memory = {
  totalBytes: 16 * GB,
  usedBytes: 9.6 * GB,
  appBytes: 4 * GB,
  wiredBytes: 2 * GB,
  compressedBytes: 3.6 * GB,
  cachedBytes: 4 * GB,
  freeBytes: 2.4 * GB,
  swapUsedBytes: 0.5 * GB,
  pressure: { level: "ok", source: "memory_pressure", percent: 49 },
};

test("memoryView shows Used as App + Wired + Compressed, with two-decimal GB", () => {
  const view = memoryView(memory);
  assert.equal(view.totalLabel, "16.00 GB");
  assert.deepEqual(view.legendLeft.map((r) => [r.label, r.value]), [
    ["Used", "9.60 GB"],
    ["Cached files", "4.00 GB"],
    ["Swap used", "0.50 GB"],
  ]);
  assert.equal(view.legendLeft[0].headline, true);
  assert.deepEqual(view.legendRight.map((r) => [r.label, r.value]), [
    ["App memory", "4.00 GB"],
    ["Wired", "2.00 GB"],
    ["Compressed", "3.60 GB"],
  ]);
});

test("memoryStack fractions sum to 1 in the order App, Wired, Compressed, Cached, Free", () => {
  const stack = memoryStack(memory);
  assert.deepEqual(stack.map((p) => p.label), ["App memory", "Wired", "Compressed", "Cached files", "Free"]);
  const sum = stack.reduce((total, part) => total + part.fraction, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test("memoryStack is all zeros, not NaN, when every part is zero", () => {
  const stack = memoryStack({ ...memory, appBytes: 0, wiredBytes: 0, compressedBytes: 0, cachedBytes: 0, freeBytes: 0 });
  assert.ok(stack.every((part) => part.fraction === 0));
});

test("pressureView names the level, its colour, and whether the reading was derived", () => {
  assert.deepEqual(pressureView({ level: "high", source: "memory_pressure" }), { word: "Warning", tone: "working", derived: false });
  assert.equal(pressureView({ level: "ok", source: "derived" }).derived, true);
  assert.equal(pressureView({ level: "critical", source: "memory_pressure" }).word, "Critical");
  assert.throws(() => pressureView({ level: "bogus", source: "x" }), /unknown pressure level/);
});

test("levelTone gives each level its colour and refuses an unknown level", () => {
  assert.equal(levelTone("ok"), "done");
  assert.equal(levelTone("high"), "working");
  assert.equal(levelTone("critical"), "ansi1");
  assert.throws(() => levelTone("bogus"), /unknown pressure level/);
});

test("chartGuides sit at readings.js thresholds, 85 for Warning and 95 for Critical", () => {
  assert.equal(THRESHOLDS.pressure.high, 85);
  assert.equal(THRESHOLDS.pressure.critical, 95);
  assert.deepEqual(chartGuides().map((g) => [g.percent, g.label]), [[85, "Warning 85%"], [95, "Critical 95%"]]);
});

test("pushHistory starts from an empty buffer and appends the newest point on the right", () => {
  const first = pushHistory([], { takenAt: 0, percent: 10, level: "ok" });
  assert.equal(first.length, 1);
  const second = pushHistory(first, { takenAt: 3000, percent: 20, level: "ok" });
  assert.deepEqual(second.map((p) => p.percent), [10, 20]);
});

test("pushHistory drops points that are three minutes old or more", () => {
  const buffer = [{ takenAt: 0, percent: 1 }, { takenAt: 3000, percent: 2 }];
  const next = pushHistory(buffer, { takenAt: HISTORY_WINDOW_MS, percent: 3 });
  assert.deepEqual(next.map((p) => p.percent), [2, 3]);
});

test("pushHistory keeps exactly 60 points at a 3-second cadence and drops the oldest", () => {
  let buffer = [];
  for (let i = 0; i < 100; i++) buffer = pushHistory(buffer, { takenAt: i * 3000, percent: i });
  assert.equal(HISTORY_SLOTS, 60);
  assert.equal(buffer.length, 60);
  assert.equal(buffer[0].percent, 40);
  assert.equal(buffer.at(-1).percent, 99);
});

test("chartSlots pads the left with empty slots until the buffer fills", () => {
  const slots = chartSlots([]);
  assert.equal(slots.length, 60);
  assert.ok(slots.every((s) => s === null));
  const filled = chartSlots(Array.from({ length: 60 }, (_, i) => ({ takenAt: i * 3000, percent: i })));
  assert.equal(filled[0].percent, 0);
  assert.equal(filled[59].percent, 59);
});

test("clampPercent keeps a percent between 0 and 100 and refuses a non-finite value", () => {
  assert.equal(clampPercent(-5), 0);
  assert.equal(clampPercent(120), 100);
  assert.equal(clampPercent(49.5), 49.5);
  assert.throws(() => clampPercent(Number.NaN), /cannot chart/);
});

test("pointY puts 100 percent at the top of the plot and 0 percent at the bottom, clamped", () => {
  assert.equal(CHART_HEIGHT, 104);
  assert.equal(pointY(100), CHART_TOP);
  assert.equal(pointY(0), CHART_HEIGHT);
  assert.equal(pointY(50), (CHART_TOP + CHART_HEIGHT) / 2);
  assert.equal(pointY(150), CHART_TOP);
  assert.equal(pointY(-10), CHART_HEIGHT);
});

test("pointY keeps the Critical guide's label (13 px above it) inside the plot", () => {
  assert.ok(pointY(95) - 13 >= 0);
});

test("chartX maps the 60 slots across the full width, oldest at 0 and now at 100", () => {
  assert.equal(chartX(0), 0);
  assert.equal(chartX(59), 100);
  assert.equal(chartX(30), (30 / 59) * 100);
  assert.throws(() => chartX(60), RangeError);
  assert.throws(() => chartX(-1), RangeError);
  assert.throws(() => chartX(1.5), RangeError);
});

test("dotTop centres the dot on the point and keeps it inside the plot", () => {
  assert.equal(dotTop(50), 47);
  assert.equal(dotTop(CHART_TOP), CHART_TOP - 3);
  assert.equal(dotTop(0), 0);
  assert.equal(dotTop(CHART_HEIGHT), CHART_HEIGHT - 6);
});

test("chartPoint gives x as a percent of the width, y in pixels from the clamped percent, and the level's tone", () => {
  assert.deepEqual(chartPoint(59, { percent: 100, level: "critical" }), { x: 100, y: CHART_TOP, level: "critical", tone: "ansi1" });
  assert.deepEqual(chartPoint(0, { percent: 120, level: "ok" }), { x: 0, y: CHART_TOP, level: "ok", tone: "done" });
});

test("chartSegments on an empty window draws nothing and has no latest point", () => {
  assert.deepEqual(chartSegments(chartSlots([])), []);
  assert.equal(latestChartPoint(chartSlots([])), null);
  assert.deepEqual(chartSegments([]), []);
  assert.equal(latestChartPoint([]), null);
});

test("chartSegments splits the line by level and shares the boundary point between neighbours", () => {
  const readings = [
    { percent: 10, level: "ok" }, { percent: 20, level: "ok" },
    { percent: 86, level: "high" }, { percent: 90, level: "high" },
    { percent: 96, level: "critical" }, { percent: 97, level: "critical" },
    { percent: 50, level: "ok" },
  ].map((r, i) => ({ takenAt: i * 3000, ...r }));
  const segments = chartSegments(chartSlots(readings));
  assert.deepEqual(segments.map((s) => s.level), ["ok", "high", "critical", "ok"]);
  assert.deepEqual(segments.map((s) => s.points.map((p) => p.x)), [
    [chartX(53), chartX(54), chartX(55)],
    [chartX(55), chartX(56), chartX(57)],
    [chartX(57), chartX(58), chartX(59)],
    [chartX(59)],
  ]);
  assert.equal(segments[0].tone, "done");
  assert.equal(segments[2].tone, "ansi1");
});

test("chartSegments leaves a gap where the window has an empty slot", () => {
  const entry = { percent: 10, level: "ok" };
  const segments = chartSegments([entry, null, entry]);
  assert.deepEqual(segments.map((s) => s.points.map((p) => p.x)), [[chartX(0)], [chartX(2)]]);
});

test("latestChartPoint is the newest reading at the right edge once the buffer has one", () => {
  const slots = chartSlots([{ takenAt: 0, percent: 30, level: "ok" }]);
  assert.deepEqual(latestChartPoint(slots), { x: 100, y: pointY(30), level: "ok", tone: "done" });
});

test("areaOutline closes the segment down to the bottom of the plot", () => {
  const outline = areaOutline([{ x: 10, y: 20 }, { x: 30, y: 40 }]);
  assert.deepEqual(outline.slice(2), [{ x: 30, y: CHART_HEIGHT }, { x: 10, y: CHART_HEIGHT }]);
});

test("historyPoint reads the clamped percent and the level from the memory reading", () => {
  const point = historyPoint({ pressure: { level: "critical", source: "memory_pressure", percent: 101 } }, 7000);
  assert.deepEqual(point, { takenAt: 7000, percent: 100, level: "critical" });
});

test("low-space tag follows the readings flag and never recomputes it", () => {
  assert.equal(isLowSpace({ lowSpace: true, percentFree: 50 }), true);
  assert.equal(isLowSpace({ lowSpace: false, percentFree: 3 }), false);
  assert.equal(isLowSpace({ percentFree: 3 }), false);
});

test("trashPlanLine sums the plan's items and reads the plan's own item count", () => {
  const plan = { items: [{ kind: "empty-trash", path: "/h/.Trash", sizeKb: 2 * 1024 * 1024 }], itemCount: 1 };
  assert.equal(trashPlanLine(plan), "Empty Trash: 2.00 GB, 1 item");
  assert.equal(trashPlanLine({ ...plan, itemCount: 3 }), "Empty Trash: 2.00 GB, 3 items");
});

test("disksView shows free of total and fills the bar by df's used share", () => {
  const [row] = disksView([{
    name: "Macintosh HD", mount: "/", totalBytes: 245 * GB, usedBytes: 100 * GB, freeBytes: 21 * GB, percentFree: 57,
  }]);
  assert.equal(row.freeLabel, "21.00 GB free of 245.00 GB");
  assert.equal(row.lowSpace, false);
  assert.equal(row.usedFraction, 0.43);
});

test("updatedLabel says just now under 5 seconds and counts seconds after", () => {
  assert.equal(updatedLabel(1000, 1000 + 4999), "updated just now");
  assert.equal(updatedLabel(1000, 1000 + 12000), "updated 12s ago");
});

const items = [
  { kind: "npm-cache", path: "/h/.npm/_cacache", sizeKb: 2048 },
  { kind: "trash", path: "/h/Library/Caches/com.app", sizeKb: 1024 },
  { kind: "trash", path: "/h/Library/Developer/Xcode/DerivedData/Proj-abc", sizeKb: 4096 },
  { kind: "trash", path: "/h/Library/Caches/broken", sizeKb: null, error: "du exited with 1" },
];

test("toggleKey adds a key and removes it on the second toggle", () => {
  const once = toggleKey([], "/a");
  assert.deepEqual(once, ["/a"]);
  assert.deepEqual(toggleKey(once, "/a"), []);
});

test("offerRows labels each item with its category and a short path, and keeps unknown sizes unsized", () => {
  const rows = offerRows(items);
  assert.equal(rows[0].title, "npm cache");
  assert.equal(rows[0].categoryLabel, "Dev");
  assert.equal(rows[0].path, "/h/.npm/_cacache");
  assert.equal(offerRows([{ kind: "npm-cache", path: "/Users/ict/.npm/_cacache", sizeKb: 1 }])[0].path, "~/.npm/_cacache");
  assert.equal(rows[1].title, "com.app");
  assert.equal(rows[1].categoryLabel, "App");
  assert.equal(rows[2].categoryLabel, "Dev");
  assert.equal(rows[2].sizeLabel, "4 MB");
  assert.equal(rows[3].sizeLabel, null);
  assert.equal(rows[3].sizeKb, null);
  assert.equal(rows[3].error, "du exited with 1");
});

test("selectionsFor maps picked rows to plan selections and drops broken or vanished ones", () => {
  const picked = ["/h/.npm/_cacache", "/h/Library/Caches/broken", "/h/gone", "/h/Library/Caches/com.app"];
  assert.deepEqual(selectionsFor(picked, items), [
    { type: "npm-cache" },
    { type: "path", path: "/h/Library/Caches/com.app" },
  ]);
});

test("planView totals the sizes and lists refused selections", () => {
  const view = planView({
    items: [{ kind: "trash", path: "/h/Library/Caches/com.app", sizeKb: 1024 }, { kind: "npm-cache", path: "/h/.npm/_cacache", sizeKb: 1024 }],
    refused: [{ path: "/h/x", reason: "outside the allowlist" }],
  });
  assert.equal(view.totalLabel, "2 MB");
  assert.equal(view.count, 2);
  assert.deepEqual(view.refused, [{ key: "/h/x", reason: "outside the allowlist" }]);
});

test("selectableKeys keeps only items with a known size, so Select all skips 'Size unknown' rows", () => {
  assert.deepEqual(selectableKeys(items), [
    "/h/.npm/_cacache",
    "/h/Library/Caches/com.app",
    "/h/Library/Developer/Xcode/DerivedData/Proj-abc",
  ]);
  assert.deepEqual(selectableKeys([{ kind: "trash", path: "/h/x", sizeKb: 5, error: "du exited with 1" }]), []);
  assert.deepEqual(selectableKeys([]), []);
});

test("selectionState clears the picked set and drops a plan made for the old selection", () => {
  const state = selectionState([]);
  assert.deepEqual(state.selected, []);
  assert.equal(state.plan, null);
  assert.equal(state.planError, "");
  assert.equal(state.results, null);
});

test("a selection change invalidates a plan made for the previous selection", () => {
  const next = selectionState(toggleKey(["/a"], "/b"));
  assert.deepEqual(next.selected, ["/a", "/b"]);
  assert.equal(next.plan, null);
  assert.equal(next.results, null);
  assert.deepEqual(selectionState(selectableKeys(items)).selected, selectableKeys(items));
});

const sized = [
  { kind: "npm-cache", path: "/h/.npm/_cacache", sizeKb: 1024 },
  { kind: "trash", path: "/h/Library/Developer/Xcode/DerivedData/A", sizeKb: 2048 },
  { kind: "trash", path: "/h/Library/Developer/Xcode/DerivedData/B", sizeKb: null, error: "du exited with 1" },
  { kind: "trash", path: "/h/Library/Caches/app1", sizeKb: 512 },
  { kind: "trash", path: "/h/Library/Caches/app2", sizeKb: null, error: "Operation not permitted" },
];

test("categoryOf maps npm and DerivedData to Dev, other cache folders to App, and never to System", () => {
  assert.equal(categoryOf(sized[0]), "dev");
  assert.equal(categoryOf(sized[1]), "dev");
  assert.equal(categoryOf(sized[3]), "app");
  assert.equal(categoryOf({ kind: "trash", path: "/h/Documents/x" }), "app");
});

test("categoryCounts counts All, Dev and App, and System stays at zero", () => {
  assert.deepEqual(categoryCounts(sized), { all: 5, dev: 3, app: 2, system: 0 });
  assert.deepEqual(categoryCounts([]), { all: 0, dev: 0, app: 0, system: 0 });
});

test("filterChips always shows All and hides a category whose count is zero", () => {
  assert.deepEqual(filterChips(categoryCounts(sized), "all").map((c) => c.key), ["all", "dev", "app"]);
  assert.deepEqual(filterChips(categoryCounts([sized[0]]), "dev").map((c) => c.key), ["all", "dev"]);
  const chips = filterChips(categoryCounts(sized), "app");
  assert.deepEqual(chips.map((c) => c.active), [false, false, true]);
});

test("activeFilter falls back to All when the chosen category is empty after a reload", () => {
  assert.equal(activeFilter("dev", categoryCounts(sized)), "dev");
  assert.equal(activeFilter("system", categoryCounts(sized)), "all");
  assert.equal(activeFilter("dev", categoryCounts([sized[3]])), "all");
});

test("filterState changes only what is shown: selection and plan are kept", () => {
  const state = { ...selectionState(["/h/.npm/_cacache"]), plan: { items: [] }, planError: "", results: [{ ok: true }] };
  const next = filterState(state, "app", categoryCounts(sized));
  assert.equal(next.filter, "app");
  assert.equal(next.selected, state.selected);
  assert.equal(next.plan, state.plan);
  assert.equal(next.results, state.results);
});

test("visibleItems shows the first five of the filtered view and counts the rest", () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ kind: "trash", path: `/h/Library/Caches/app${i}`, sizeKb: i }));
  assert.equal(CACHE_PREVIEW_COUNT, 5);
  const collapsed = visibleItems(many, "all", false);
  assert.equal(collapsed.shown.length, 5);
  assert.equal(collapsed.hiddenCount, 3);
  const expanded = visibleItems(many, "all", true);
  assert.equal(expanded.shown.length, 8);
  assert.equal(expanded.hiddenCount, 0);
});

test("visibleItems counts 'more' inside the current filter, not the whole list", () => {
  const mixed = [
    ...Array.from({ length: 7 }, (_, i) => ({ kind: "trash", path: `/h/Library/Developer/Xcode/DerivedData/p${i}`, sizeKb: 1 })),
    ...Array.from({ length: 2 }, (_, i) => ({ kind: "trash", path: `/h/Library/Caches/a${i}`, sizeKb: 1 })),
  ];
  assert.deepEqual(visibleItems(mixed, "app", false), { shown: mixed.slice(7), hiddenCount: 0 });
  assert.equal(visibleItems(mixed, "dev", false).hiddenCount, 2);
});

test("selectAllIn picks only selectable items of the current filter view and keeps other picks", () => {
  const devOnly = filterItems(sized, "dev");
  assert.deepEqual(selectAllIn([], devOnly), ["/h/.npm/_cacache", "/h/Library/Developer/Xcode/DerivedData/A"]);
  assert.deepEqual(selectAllIn(["/h/Library/Caches/app1"], devOnly), [
    "/h/Library/Caches/app1",
    "/h/.npm/_cacache",
    "/h/Library/Developer/Xcode/DerivedData/A",
  ]);
  assert.deepEqual(selectAllIn([], filterItems(sized, "all")), selectableKeys(sized));
  assert.deepEqual(selectAllIn(["/h/.npm/_cacache"], []), ["/h/.npm/_cacache"]);
});

test("selectedTotals sums only picked items with a known size", () => {
  assert.deepEqual(selectedTotals(sized, ["/h/.npm/_cacache", "/h/Library/Developer/Xcode/DerivedData/B", "/h/gone"]), { count: 1, kb: 1024 });
  assert.equal(selectedLabel(sized, ["/h/Library/Developer/Xcode/DerivedData/A", "/h/.npm/_cacache"]), "2 selected · 3 MB");
  assert.equal(selectedLabel(sized, []), "0 selected · 0 B");
});

test("largestKb ignores unknown sizes and shareOf draws each item against the largest", () => {
  const max = largestKb(sized);
  assert.equal(max, 2048);
  assert.equal(shareOf(1024, max), 0.5);
  assert.equal(shareOf(2048, max), 1);
  assert.equal(shareOf(null, max), 0);
  assert.equal(shareOf(5, 0), 0);
});

test("cleanupSummaryLabel reads the cache count, the known total, and the Trash in one line", () => {
  assert.equal(cleanupSummaryLabel(sized, { sizeKb: 3 * 1024, itemCount: 2 }), "5 caches · 3.5 MB · Trash 3 MB");
  assert.equal(cleanupSummaryLabel([sized[0]], null), "1 cache · 1 MB · Trash 0 B");
  assert.equal(cleanupSummaryLabel([], null), "0 caches · 0 B · Trash 0 B");
  assert.equal(cleanupSummaryLabel([{ kind: "trash", path: "/h/x", sizeKb: 2 * 1024 * 1024 }], { sizeKb: 2 * 1024 * 1024, itemCount: 1 }),
    "1 cache · 2.00 GB · Trash 2.00 GB");
});

test("trashView reads an empty or missing Trash as zero items and zero bytes", () => {
  assert.deepEqual(trashView(null), { countLabel: "0 items", sizeLabel: "0 B" });
  assert.deepEqual(trashView({ sizeKb: 1536, itemCount: 1 }), { countLabel: "1 item", sizeLabel: "1.5 MB" });
  assert.deepEqual(trashView({ sizeKb: 2 * 1024 * 1024, itemCount: 14 }), { countLabel: "14 items", sizeLabel: "2.00 GB" });
});

test("summaryView totals the selected caches and the Trash, with the Trash caveat", () => {
  const trash = { sizeKb: 3 * 1024, itemCount: 2 };
  const view = summaryView(sized, ["/h/.npm/_cacache", "/h/Library/Caches/app1"], trash);
  assert.equal(view.totalLabel, "4.5 MB");
  assert.equal(view.cachesLabel, "Caches 1.5 MB selected");
  assert.equal(view.trashLabel, "Trash 3 MB");
  assert.equal(view.caption, "can be freed once the Trash is emptied");
  assert.ok(Math.abs(view.cachesFraction + view.trashFraction - 1) < 1e-9);
  assert.ok(Math.abs(view.cachesFraction - 1 / 3) < 1e-9);
});

test("summaryView with nothing selected and no Trash is an empty bar reading 0 B", () => {
  const view = summaryView(sized, [], null);
  assert.equal(view.totalLabel, "0 B");
  assert.equal(view.caption, "can be freed");
  assert.equal(view.cachesFraction, 0);
  assert.equal(view.trashFraction, 0);
});

test("summaryView with only the Trash puts the whole bar in the Trash segment", () => {
  const view = summaryView(sized, [], { sizeKb: 1024, itemCount: 1 });
  assert.equal(view.totalLabel, "1 MB");
  assert.equal(view.trashFraction, 1);
  assert.equal(view.cachesFraction, 0);
});

test("summaryView ignores an unknown-size item even when it is in the selection", () => {
  const view = summaryView(sized, ["/h/Library/Caches/app2"], null);
  assert.equal(view.totalLabel, "0 B");
  assert.equal(view.cachesLabel, "Caches 0 B selected");
});

test("the Cleanup section and its help box start closed", () => {
  const sections = initialSections();
  assert.equal(isOpen(sections, "cleanup"), false);
  assert.equal(isOpen(sections, "cleanupHelp"), false);
});

test("toggling the help box does not change the section, and the other way round", () => {
  const opened = toggledSections(initialSections(), "cleanup", true);
  assert.equal(isOpen(opened, "cleanup"), true);
  assert.equal(isOpen(opened, "cleanupHelp"), false);
  const helpOpen = toggledSections(opened, "cleanupHelp", true);
  const closed = toggledSections(helpOpen, "cleanup", false);
  assert.equal(isOpen(closed, "cleanup"), false);
  assert.equal(isOpen(closed, "cleanupHelp"), true);
});

test("toggledSections returns a new object and leaves the old state unchanged", () => {
  const before = initialSections();
  const after = toggledSections(before, "cleanup", true);
  assert.notEqual(after, before);
  assert.equal(isOpen(before, "cleanup"), false);
});

test("toggledSections refuses an unknown section, including the old caches and trash keys", () => {
  assert.throws(() => toggledSections(initialSections(), "system", true), /unknown section/);
  assert.throws(() => toggledSections(initialSections(), "caches", true), /unknown section/);
});

test("the open state survives a refresh that replaces the readings", () => {
  let state = { sections: toggledSections(initialSections(), "cleanup", true), reading: { takenAt: 1 } };
  state = { ...state, reading: { takenAt: 4000 } };
  assert.equal(isOpen(state.sections, "cleanup"), true);
  assert.equal(isOpen(state.sections, "cleanupHelp"), false);
});

test("updatedLabel moves from seconds to minutes", () => {
  assert.equal(updatedLabel(0, 59_000), "updated 59s ago");
  assert.equal(updatedLabel(0, 60_000), "updated 1m ago");
  assert.equal(updatedLabel(0, 125_000), "updated 2m ago");
});

test("freshnessLabel says waiting before the first successful reading", () => {
  assert.equal(freshnessLabel(null, 5000), "waiting for the first reading");
  assert.equal(freshnessLabel(1000, 1000), "updated just now");
});

test("reloadDue never runs while a load is in flight, a plan is pending or an action runs", () => {
  assert.equal(reloadDue({ now: 0, loadedAt: null, inFlight: true, busy: false, visible: true }), false);
  assert.equal(reloadDue({ now: 0, loadedAt: null, inFlight: false, busy: true, visible: true, opened: true }), false);
  assert.equal(reloadDue({ now: 0, loadedAt: 0, inFlight: false, busy: true, visible: true }), false);
});

test("reloadDue runs a background reload at most once every RELOAD_MS", () => {
  assert.equal(RELOAD_MS, 60_000);
  assert.equal(reloadDue({ now: 1000, loadedAt: null, inFlight: false, busy: false, visible: true }), true);
  assert.equal(reloadDue({ now: 59_999, loadedAt: 0, inFlight: false, busy: false, visible: true }), false);
  assert.equal(reloadDue({ now: 60_000, loadedAt: 0, inFlight: false, busy: false, visible: true }), true);
});

test("reloadDue skips background reloads while the window is hidden", () => {
  assert.equal(reloadDue({ now: 60_000, loadedAt: 0, inFlight: false, busy: false, visible: false }), false);
});

test("reloadDue reloads a section the moment it opens, even inside the 60-second window", () => {
  assert.equal(reloadDue({ now: 5000, loadedAt: 0, inFlight: false, busy: false, visible: true, opened: true }), true);
});

test("keepSelection drops rows that disappeared and keeps the rest in order", () => {
  const items = [{ path: "/a" }, { path: "/c" }];
  assert.deepEqual(keepSelection(["/c", "/b", "/a"], items), ["/c", "/a"]);
  assert.deepEqual(keepSelection([], items), []);
});

test("offerErrorLines lists every root that could not be read, with home shortened", () => {
  const lines = offerErrorLines([
    { root: "/Users/ann/Library/Caches", error: "EACCES: permission denied" },
    { root: "/Users/ann/.npm/_cacache", error: "npm uses /x, not /y; not offered" },
  ]);
  assert.deepEqual(lines, [
    "Could not read ~/Library/Caches: EACCES: permission denied",
    "Could not read ~/.npm/_cacache: npm uses /x, not /y; not offered",
  ]);
  assert.deepEqual(offerErrorLines([]), []);
});

test("cachesPreviewEnabled needs a selection and no running action", () => {
  assert.equal(cachesPreviewEnabled({ selectedCount: 0, cleaning: false }), false);
  assert.equal(cachesPreviewEnabled({ selectedCount: 2, cleaning: true }), false);
  assert.equal(cachesPreviewEnabled({ selectedCount: 2, cleaning: false }), true);
});

test("cleanEnabled needs a plan with items and no running clean", () => {
  assert.equal(cleanEnabled({ plan: null, cleaning: false }), false);
  assert.equal(cleanEnabled({ plan: { items: [] }, cleaning: false }), false);
  assert.equal(cleanEnabled({ plan: { items: [{}] }, cleaning: true }), false);
  assert.equal(cleanEnabled({ plan: { items: [{}] }, cleaning: false }), true);
});

test("trashPreviewEnabled is off when the Trash is missing, empty, or emptying", () => {
  assert.equal(trashPreviewEnabled({ trash: null, emptying: false }), false);
  assert.equal(trashPreviewEnabled({ trash: { itemCount: 0, sizeKb: 0 }, emptying: false }), false);
  assert.equal(trashPreviewEnabled({ trash: { itemCount: 2, sizeKb: 5 }, emptying: true }), false);
  assert.equal(trashPreviewEnabled({ trash: { itemCount: 2, sizeKb: 5 }, emptying: false }), true);
});

test("emptyTrashEnabled needs a Trash plan with items and no running empty", () => {
  assert.equal(emptyTrashEnabled({ trashPlan: null, emptying: false }), false);
  assert.equal(emptyTrashEnabled({ trashPlan: { items: [] }, emptying: false }), false);
  assert.equal(emptyTrashEnabled({ trashPlan: { items: [{}] }, emptying: true }), false);
  assert.equal(emptyTrashEnabled({ trashPlan: { items: [{}] }, emptying: false }), true);
});

test("a running Preview turns off its partner Clean up, and a running Trash plan turns off Empty Trash", () => {
  const plan = { items: [{}] };
  assert.equal(cleanEnabled({ plan, cleaning: false, planning: true }), false);
  assert.equal(cachesPreviewEnabled({ selectedCount: 2, cleaning: false, planning: true }), false);
  assert.equal(emptyTrashEnabled({ trashPlan: plan, emptying: false, trashPlanning: true }), false);
  assert.equal(trashPreviewEnabled({ trash: { itemCount: 2, sizeKb: 5 }, emptying: false, trashPlanning: true }), false);
});

test("actionButton shows the busy label and spinner only while busy, and is off while busy", () => {
  const preview = { idleLabel: "Preview", busyLabel: "Previewing…" };
  assert.deepEqual(actionButton({ busy: true, enabled: true, ...preview }), { label: "Previewing…", spinning: true, disabled: true });
  assert.deepEqual(actionButton({ busy: false, enabled: true, ...preview }), { label: "Preview", spinning: false, disabled: false });
  assert.deepEqual(actionButton({ busy: false, enabled: false, ...preview }), { label: "Preview", spinning: false, disabled: true });
  assert.equal(actionButton({ busy: false, enabled: true, idleLabel: "Empty Trash…", busyLabel: "Emptying…" }).spinning, false);
});

test("resultsBox shows up to RESULT_ROWS rows and scrolls only past them", () => {
  assert.equal(RESULT_ROWS, 10);
  assert.deepEqual(resultsBox(0), { rows: 0, scroll: false });
  assert.deepEqual(resultsBox(10), { rows: 10, scroll: false });
  assert.deepEqual(resultsBox(11), { rows: 10, scroll: true });
  assert.deepEqual(resultsBox(133), { rows: 10, scroll: true });
});

test("the results scroll area fits exactly RESULT_ROWS rows, so ten rows need no scroll", () => {
  assert.equal(resultsListHeight(), 10 * RESULT_ROW_HEIGHT + 9 * RESULT_GAP);
  assert.equal(resultsListHeight(), 218);
});

test("withoutResults clears only the result: Done and a new Preview keep the selection and plan", () => {
  const state = { selected: ["/a", "/b"], plan: { items: [{}] }, planError: "", results: [{ ok: true, path: "/a" }] };
  assert.deepEqual(withoutResults(state), { selected: ["/a", "/b"], plan: { items: [{}] }, planError: "", results: null });
  assert.equal(withoutResults({ ...state, results: null }).results, null);
});

test("planExpiry counts down in whole minutes, rounding up, and reads expired at the limit", () => {
  const limit = 10 * 60 * 1000;
  assert.equal(planExpiry(0, 0, limit).label, "Preview expires in 10 min");
  assert.equal(planExpiry(0, 60_000, limit).label, "Preview expires in 9 min");
  assert.equal(planExpiry(0, limit - 1, limit).label, "Preview expires in 1 min");
  assert.equal(planExpiry(0, limit - 1, limit).expired, false);
  assert.deepEqual(planExpiry(0, limit, limit), { expired: true, label: "Preview expired, press Preview again" });
});

test("planExpiry refuses a limit that is not a positive number", () => {
  assert.throws(() => planExpiry(0, 0, undefined), /plan limit/);
  assert.throws(() => planExpiry(0, 0, 0), /plan limit/);
});

test("main.js reads the limit from cleanup.js and never copies the number", async () => {
  const source = await readFile(new URL("../../mods/polaris-machine-monitor-macOS/main.js", import.meta.url), "utf8");
  assert.match(source, /PLAN_LIMIT_MS = cleanupModule\.MAX_PLAN_AGE_MS/);
  assert.match(source, /PLAN_LIMIT_MS \? planExpiry\(this\.plan\.createdAt, Date\.now\(\), PLAN_LIMIT_MS\) : null/);
  assert.doesNotMatch(source, /600000|10 \* 60 \* 1000/);
});

test("main.js passes home to createFsAdapter, the same value it passes to createCleanup", async () => {
  const source = await readFile(new URL("../../mods/polaris-machine-monitor-macOS/main.js", import.meta.url), "utf8");
  assert.match(source, /createFsAdapter\(\{ run: exec, readdir: \(path\) => fsp\.readdir\(path\), home: home\(\) \}\)/);
});

test("permissionDenied is true when a message has du's Operation not permitted", () => {
  assert.equal(permissionDenied(["du exited with 1: du: /Users/ann/Library/Caches/x: Operation not permitted"]), true);
});

test("permissionDenied is false when no message names a protected folder", () => {
  assert.equal(permissionDenied(["Size unknown: EACCES: permission denied", "du output not understood"]), false);
});

test("permissionDenied is false for an empty list", () => {
  assert.equal(permissionDenied([]), false);
});

test("permissionDenied ignores other text and missing messages, and matches Node's lowercase EPERM", () => {
  assert.equal(permissionDenied(["Could not read ~/Library/Caches: EMFILE: too many open files", null, undefined, ""]), false);
  assert.equal(permissionDenied(["EPERM: operation not permitted, lstat '/Users/ann/Library/Caches'"]), true);
});

test("FULL_DISK_ACCESS has the title, body, four steps in order, and the note", () => {
  assert.equal(FULL_DISK_ACCESS.title, "Some folders are blocked by macOS");
  assert.equal(FULL_DISK_ACCESS.body, "macOS needs Full Disk Access for Herdr to read Trash and some caches.");
  assert.deepEqual(FULL_DISK_ACCESS.steps, [
    "Open System Settings > Privacy & Security > Full Disk Access.",
    "Turn on the app that runs Herdr (Herdr.app). If you launch Polaris from ~/Applications, turn on Polaris.app too.",
    "Quit Herdr completely (Cmd+Q), then open it again.",
    "Open the Machine panel: sizes load again when the panel starts.",
  ]);
  assert.equal(FULL_DISK_ACCESS.note, "Removing Full Disk Access turns the blocked sizes off again.");
});
