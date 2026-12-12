const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/setup.js");

test("the default vault is a neutral folder under the home folder", async () => {
  const { VAULT_RELATIVE, VAULT_LABEL } = await loaded;
  assert.equal(VAULT_RELATIVE, "Documents/Obsidian");
  assert.equal(VAULT_LABEL, "~/Documents/Obsidian");
});
