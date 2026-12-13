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
