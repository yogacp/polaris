const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/open-url.js");

test("obsidianUrl names the vault by its folder and encodes the note path", async () => {
  const { obsidianUrl } = await loaded;
  assert.equal(
    obsidianUrl("/Users/someone/Documents/Obsidian", "Projects/Plan & Notes.md"),
    "obsidian://open?vault=Obsidian&file=Projects%2FPlan%20%26%20Notes.md",
  );
});

test("obsidianUrl uses the nested vault folder and the path relative to it", async () => {
  const { obsidianUrl } = await loaded;
  assert.equal(
    obsidianUrl("/Users/someone/Documents/Obsidian/Eigerindo", "PROPOSALS/AGENTS/X.md"),
    "obsidian://open?vault=Eigerindo&file=PROPOSALS%2FAGENTS%2FX.md",
  );
});

test("obsidianUrl ignores a trailing slash and encodes a vault name with spaces", async () => {
  const { obsidianUrl } = await loaded;
  assert.equal(obsidianUrl("/Users/someone/My Vault/", "n.md"), "obsidian://open?vault=My%20Vault&file=n.md");
});

test("obsidianUrl rejects an empty vault or an empty note path", async () => {
  const { obsidianUrl } = await loaded;
  assert.throws(() => obsidianUrl("", "n.md"), TypeError);
  assert.throws(() => obsidianUrl("/", "n.md"), TypeError);
  assert.throws(() => obsidianUrl("/Users/someone/Obsidian", ""), TypeError);
  assert.throws(() => obsidianUrl(undefined, "n.md"), TypeError);
});

test("findVault walks up from the note to the nearest folder that holds .obsidian", async () => {
  const { findVault } = await loaded;
  const markers = new Set(["/Users/someone/Documents/Obsidian/Eigerindo"]);
  const checked = [];
  const found = await findVault("/Users/someone/Documents/Obsidian/Eigerindo/PROPOSALS/AGENTS/X.md", async (dir) => {
    checked.push(dir);
    return markers.has(dir);
  });
  assert.equal(found, "/Users/someone/Documents/Obsidian/Eigerindo");
  assert.deepEqual(checked, [
    "/Users/someone/Documents/Obsidian/Eigerindo/PROPOSALS/AGENTS",
    "/Users/someone/Documents/Obsidian/Eigerindo/PROPOSALS",
    "/Users/someone/Documents/Obsidian/Eigerindo",
  ]);
});

test("findVault prefers the nearest marker when a parent folder also holds .obsidian", async () => {
  const { findVault } = await loaded;
  const markers = new Set(["/Users/someone/Documents/Obsidian", "/Users/someone/Documents/Obsidian/Eigerindo"]);
  const found = await findVault("/Users/someone/Documents/Obsidian/Eigerindo/n.md", async (dir) => markers.has(dir));
  assert.equal(found, "/Users/someone/Documents/Obsidian/Eigerindo");
});

test("findVault returns null when no folder up to the root holds .obsidian", async () => {
  const { findVault } = await loaded;
  const found = await findVault("/Users/someone/Documents/Obsidian/Eigerindo/n.md", async () => false);
  assert.equal(found, null);
});
