const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-extensions/claude.js");

const entry = (id, installs) => ({ id, name: id.split("@")[0], marketplace: id.split("@")[1], description: "", installs, version: "" });

test("catalogCount counts uninstalled plugins without ordering them", async () => {
  const { catalogCount } = await loaded;
  const available = [entry("a@m", 5), entry("b@m", null), entry("c@m", 9)];
  assert.equal(catalogCount(available, new Set(["a@m"]), ""), 2);
  assert.equal(catalogCount(available, new Set(), "c"), 1);
});

test("catalogRows orders by installs descending, then id, and counts the full match", async () => {
  const { catalogRows } = await loaded;
  const available = [entry("b@m", 5), entry("z@m", null), entry("a@m", 5), entry("c@m", 9)];
  const rows = catalogRows(available, new Set(), "", 3);
  assert.equal(rows.total, 4);
  assert.deepEqual(rows.shown.map((r) => r.id), ["c@m", "a@m", "b@m"]);
});

test("catalogRows uses plain code-unit order for ids, not locale collation", async () => {
  const { catalogRows } = await loaded;
  const available = [entry("b@m", 1), entry("B@m", 1), entry("a@m", 1)];
  assert.deepEqual(catalogRows(available, new Set(), "", 10).shown.map((r) => r.id), ["B@m", "a@m", "b@m"]);
});
