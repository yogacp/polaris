const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-todo-vault/todo-core.js");

test("the task file sits in TODO inside the default vault", async () => {
  const { TODO_RELATIVE } = await loaded;
  assert.equal(TODO_RELATIVE, "Documents/Obsidian/TODO");
});
