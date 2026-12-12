const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/obsidian-vault/setup.js");

test("with Obsidian installed, the install step is done and points at the vault", async () => {
  const { setupSteps } = await loaded;
  const steps = setupSteps({ obsidianInstalled: true, vaultLabel: "~/Documents/Obsidian/Eigerindo" });
  assert.deepEqual(steps.map((s) => s.id), ["install", "vault", "check"]);
  assert.equal(steps[0].done, true);
  assert.equal(steps[0].text, "Obsidian is installed.");
  assert.match(steps[1].text, /~\/Documents\/Obsidian\/Eigerindo/);
});

test("without Obsidian, the install step links to the download page", async () => {
  const { setupSteps, OBSIDIAN_URL } = await loaded;
  const [install] = setupSteps({ obsidianInstalled: false, vaultLabel: "x" });
  assert.equal(install.done, false);
  assert.ok(install.text.includes(OBSIDIAN_URL));
});
