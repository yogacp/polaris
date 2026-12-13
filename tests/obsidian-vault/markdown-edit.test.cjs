const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/markdown-edit.js");
const blocks = import("../../mods/polaris-obsidian-vault/mermaid-blocks.js");

test("segmentSpans agrees with splitMermaid on text and order", async () => {
  const { segmentSpans } = await loaded;
  const { splitMermaid } = await blocks;
  const cases = [
    "",
    "# Title\n\nbody",
    "a\n```mermaid\nA --> B\n```\nb",
    "```mermaid\n```",
    "```mermaid\nunclosed",
    "x\n```mermaid\nA\n```\n```mermaid\nB\nC\n```\n",
    "```mermaid\nA\n````\n",
    "para\n\n```mermaid\nflowchart TD\n  A\n```",
  ];
  for (const text of cases) {
    const fromSpans = segmentSpans(text).map((span) => ({ type: span.type, text: text.slice(span.from, span.to) }));
    const fromBlocks = splitMermaid(text).map((segment) => ({
      type: segment.type,
      text: segment.type === "mermaid" ? segment.code : segment.text,
    }));
    assert.deepEqual(fromSpans, fromBlocks, JSON.stringify(text));
  }
});

test("mermaidRange returns the code range of the Nth segment, and null for markdown or out of range", async () => {
  const { mermaidRange } = await loaded;
  const text = "# t\n```mermaid\nA\n```\n```mermaid\nB\nC\n```";
  const second = mermaidRange(text, 2);
  assert.equal(text.slice(second.start, second.end), "B\nC");
  assert.equal(mermaidRange(text, 0), null);
  assert.equal(mermaidRange(text, 9), null);
});
