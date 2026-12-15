import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatBytes, gbLabel, memoryView, pressureView, disksView, isLowSpace, updatedLabel,
  offerRows, toggleKey, selectionsFor, planView, trashLine, trashPlanLine,
} from "../../mods/polaris-machine-monitor-macOS/view.js";

const GB = 1024 ** 3;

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

test("trashLine says empty for null and spells the size and item count otherwise", () => {
  assert.equal(trashLine(null), "Trash is empty");
  assert.equal(trashLine({ sizeKb: 0, itemCount: 0 }), "Trash is empty");
  assert.equal(trashLine({ sizeKb: 2 * 1024 * 1024, itemCount: 1 }), "Trash: 2 GB, 1 item");
  assert.equal(trashLine({ sizeKb: 1536, itemCount: 14 }), "Trash: 1.5 MB, 14 items");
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

test("offerRows labels each item and marks a size that could not be read", () => {
  const rows = offerRows(items);
  assert.equal(rows[0].title, "npm cache");
  assert.equal(rows[1].title, "com.app");
  assert.equal(rows[1].where, "App cache");
  assert.equal(rows[2].where, "Xcode DerivedData");
  assert.equal(rows[2].sizeLabel, "4 MB");
  assert.equal(rows[3].sizeLabel, null);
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
