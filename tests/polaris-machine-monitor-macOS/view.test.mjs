import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatBytes, gbLabel, memoryView, pressureView, disksView, isLowSpace, updatedLabel,
  offerRows, toggleKey, selectionsFor, planView, trashPlanLine, selectableKeys, selectionState,
  categoryOf, categoryCounts, filterChips, activeFilter, filterItems, visibleItems, filterState,
  selectAllIn, selectedTotals, selectedLabel, largestKb, shareOf, cachesHeaderLabel, trashView, summaryView,
  CACHE_PREVIEW_COUNT,
} from "../../mods/polaris-machine-monitor-macOS/view.js";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

test("formatBytes picks a unit and drops a trailing .0", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512 * 1024), "512 KB");
  assert.equal(formatBytes(9.6 * GB), "9.6 GB");
  assert.equal(formatBytes(16 * GB), "16 GB");
  assert.equal(formatBytes(245.4 * GB), "245 GB");
  assert.equal(formatBytes(1.8 * 1024 ** 4), "1.8 TB");
});

test("formatBytes and gbLabel refuse a negative or non-finite size", () => {
  assert.throws(() => formatBytes(-1), /cannot show/);
  assert.throws(() => gbLabel(Number.NaN), /cannot show/);
});

test("gbLabel always uses GB, even under one GB", () => {
  assert.equal(gbLabel(GB / 2), "0.5 GB");
  assert.equal(gbLabel(3.7 * GB), "3.7 GB");
});

const memory = {
  totalBytes: 16 * GB,
  wiredBytes: 2 * GB,
  activeBytes: 4 * GB,
  compressedBytes: 3.6 * GB,
  cachedBytes: 4 * GB,
  freeBytes: 2.4 * GB,
  inUseBytes: 9.6 * GB,
  pressure: { level: "ok", source: "memory_pressure" },
};

test("memoryView ring fractions sum to 1 and follow the legend order", () => {
  const view = memoryView(memory);
  const sum = view.ring.reduce((total, part) => total + part.fraction, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.deepEqual(view.legend.map((r) => r.label), ["Wired", "Active", "Compressed", "Cached files", "Free"]);
  assert.equal(view.totalLabel, "16 GB total");
  assert.equal(view.inUseLabel, "9.6 GB");
});

test("memoryView ring is empty, not NaN, when every part is zero", () => {
  const view = memoryView({ ...memory, wiredBytes: 0, activeBytes: 0, compressedBytes: 0, cachedBytes: 0, freeBytes: 0, inUseBytes: 0 });
  assert.ok(view.ring.every((part) => part.fraction === 0));
});

test("pressure marker sits at the centre of its level's third", () => {
  assert.equal(pressureView({ level: "ok", source: "memory_pressure" }).markerFraction, 1 / 6);
  assert.equal(pressureView({ level: "high", source: "memory_pressure" }).markerFraction, 1 / 2);
  assert.equal(pressureView({ level: "critical", source: "derived" }).markerFraction, 5 / 6);
});

test("pressureView names the level and marks only the current segment", () => {
  const view = pressureView({ level: "high", source: "memory_pressure" });
  assert.equal(view.word, "Warning");
  assert.deepEqual(view.levels.map((l) => l.current), [false, true, false]);
  assert.equal(view.derived, false);
  assert.equal(pressureView({ level: "ok", source: "derived" }).derived, true);
  assert.throws(() => pressureView({ level: "bogus", source: "x" }), /unknown pressure level/);
});

test("low-space tag follows the readings flag and never recomputes it", () => {
  assert.equal(isLowSpace({ lowSpace: true, percentFree: 50 }), true);
  assert.equal(isLowSpace({ lowSpace: false, percentFree: 3 }), false);
  assert.equal(isLowSpace({ percentFree: 3 }), false);
});

test("trashPlanLine sums the plan's items and reads the plan's own item count", () => {
  const plan = { items: [{ kind: "empty-trash", path: "/h/.Trash", sizeKb: 2 * 1024 * 1024 }], itemCount: 1 };
  assert.equal(trashPlanLine(plan), "Empty Trash: 2 GB, 1 item");
  assert.equal(trashPlanLine({ ...plan, itemCount: 3 }), "Empty Trash: 2 GB, 3 items");
});

test("disksView shows free of total and fills the bar by df's used share", () => {
  const [row] = disksView([{
    name: "Macintosh HD", mount: "/", totalBytes: 245 * GB, usedBytes: 100 * GB, freeBytes: 21 * GB, percentFree: 57,
  }]);
  assert.equal(row.freeLabel, "21 GB free of 245 GB");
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

test("cachesHeaderLabel reads count found and the total of known sizes", () => {
  assert.equal(cachesHeaderLabel(sized), "5 found · 3.5 MB");
  assert.equal(cachesHeaderLabel([]), "0 found · 0 B");
});

test("trashView reads an empty or missing Trash as zero items and zero bytes", () => {
  assert.deepEqual(trashView(null), { countLabel: "0 items", sizeLabel: "0 B" });
  assert.deepEqual(trashView({ sizeKb: 1536, itemCount: 1 }), { countLabel: "1 item", sizeLabel: "1.5 MB" });
  assert.deepEqual(trashView({ sizeKb: 2 * 1024 * 1024, itemCount: 14 }), { countLabel: "14 items", sizeLabel: "2 GB" });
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
