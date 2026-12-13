const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/markdown-edit.js");
const blocks = import("../../mods/polaris-obsidian-vault/mermaid-blocks.js");

test("wrapSelection wraps the selection and keeps it selected inside the markers", async () => {
  const { wrapSelection, MARKUP } = await loaded;
  assert.deepEqual(wrapSelection("hello world", 6, 11, MARKUP.b), {
    from: 6,
    to: 11,
    insert: "**world**",
    selection: { start: 8, end: 13 },
  });
});

test("wrapSelection with no selection inserts the pair and puts the cursor between them", async () => {
  const { wrapSelection, MARKUP } = await loaded;
  assert.deepEqual(wrapSelection("ab", 1, 1, MARKUP.i), {
    from: 1,
    to: 1,
    insert: "**",
    selection: { start: 2, end: 2 },
  });
  assert.deepEqual(wrapSelection("", 0, 0, MARKUP.k), {
    from: 0,
    to: 0,
    insert: "[]()",
    selection: { start: 1, end: 1 },
  });
});

test("wrapSelection at the end of the text stays inside the text", async () => {
  const { wrapSelection, MARKUP } = await loaded;
  assert.deepEqual(wrapSelection("go", 0, 2, MARKUP.e), {
    from: 0,
    to: 2,
    insert: "`go`",
    selection: { start: 1, end: 3 },
  });
});

test("wrapSelection wraps an unmatched marker inside the selection without unwrapping", async () => {
  const { wrapSelection, MARKUP } = await loaded;
  assert.equal(wrapSelection("a*b", 1, 2, MARKUP.b).insert, "**" + "*" + "**");
  assert.equal(wrapSelection("x **y", 2, 5, MARKUP.i).insert, "*" + "**y" + "*");
});

test("wrapSelection clamps out-of-range and reversed selections", async () => {
  const { wrapSelection, MARKUP } = await loaded;
  assert.deepEqual(wrapSelection("abc", -5, 99, MARKUP.b), {
    from: 0,
    to: 3,
    insert: "**abc**",
    selection: { start: 2, end: 5 },
  });
  assert.equal(wrapSelection("abc", 3, 1, MARKUP.b).from, 1);
});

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
