import { test } from "node:test";
import assert from "node:assert/strict";
import { donutPaths } from "../../mods/polaris-machine-monitor-macOS/donut.js";
import { memoryView } from "../../mods/polaris-machine-monitor-macOS/view.js";

const GB = 1024 ** 3;
const num = (p) => Number(p.replace("%", ""));

test("donut segments drawn from memoryView fractions cover the ring once", () => {
  const view = memoryView({
    totalBytes: 16 * GB, wiredBytes: 2 * GB, activeBytes: 4 * GB, compressedBytes: 3.6 * GB,
    cachedBytes: 4 * GB, freeBytes: 2.4 * GB, inUseBytes: 9.6 * GB,
    pressure: { level: "ok", source: "memory_pressure" },
  });
  const paths = donutPaths(view.ring);
  assert.equal(paths.length, 5);
  const total = paths.reduce((sum, p) => sum + p.points.length, 0);
  assert.ok(total > 0);
  const fractionSum = view.ring.reduce((sum, p) => sum + p.fraction, 0);
  assert.ok(Math.abs(fractionSum - 1) < 1e-9);
});

test("a full ring starts and ends at the top, centre x 50 and outer radius 50", () => {
  const [ring] = donutPaths([{ key: "track", tone: "raised", fraction: 1 }]);
  const [x, y] = ring.points[0];
  assert.equal(num(x), 50);
  assert.equal(num(y), 0);
  const outerEnd = ring.points[(ring.points.length - 2) / 2];
  assert.ok(Math.abs(num(outerEnd[0]) - 50) < 0.01);
  assert.ok(Math.abs(num(outerEnd[1])) < 0.01);
});

test("every point stays inside the box", () => {
  for (const ring of donutPaths([{ key: "a", tone: "x", fraction: 0.37 }, { key: "b", tone: "y", fraction: 0.63 }])) {
    for (const [x, y] of ring.points) {
      assert.ok(num(x) >= 0 && num(x) <= 100);
      assert.ok(num(y) >= 0 && num(y) <= 100);
    }
  }
});

test("zero fractions draw nothing", () => {
  assert.deepEqual(donutPaths([{ key: "a", tone: "x", fraction: 0 }]), []);
});
