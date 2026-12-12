const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/mermaid-blocks.js");

test("text without fences is one markdown segment", async () => {
  const { splitMermaid } = await loaded;
  assert.deepEqual(splitMermaid("# Title\n\nbody"), [{ type: "markdown", text: "# Title\n\nbody" }]);
});

test("a mermaid fence becomes a diagram segment between markdown", async () => {
  const { splitMermaid } = await loaded;
  const text = "before\n```mermaid\nflowchart TD\n  A --> B\n```\nafter";
  assert.deepEqual(splitMermaid(text), [
    { type: "markdown", text: "before" },
    { type: "mermaid", code: "flowchart TD\n  A --> B" },
    { type: "markdown", text: "after" },
  ]);
});

test("two diagrams keep their order", async () => {
  const { splitMermaid } = await loaded;
  const text = "```mermaid\nA\n```\nmid\n```mermaid\nB\n```";
  assert.deepEqual(splitMermaid(text).map((s) => s.code ?? s.text), ["A", "mid", "B"]);
});

test("an unclosed mermaid fence stays markdown", async () => {
  const { splitMermaid } = await loaded;
  const text = "```mermaid\nflowchart TD\n  A --> B";
  assert.deepEqual(splitMermaid(text), [{ type: "markdown", text }]);
});

test("other fences, including json, are left alone", async () => {
  const { splitMermaid } = await loaded;
  const text = "```json\n{}\n```";
  assert.deepEqual(splitMermaid(text), [{ type: "markdown", text }]);
});

test("a longer fence closes only with a matching fence length", async () => {
  const { splitMermaid } = await loaded;
  const text = "````mermaid\nA\n```\nstill code\n````";
  assert.deepEqual(splitMermaid(text), [{ type: "mermaid", code: "A\n```\nstill code" }]);
});

test("hasMermaid reports whether a note has a diagram", async () => {
  const { hasMermaid } = await loaded;
  assert.equal(hasMermaid("plain"), false);
  assert.equal(hasMermaid("```mermaid\nA\n```"), true);
});
