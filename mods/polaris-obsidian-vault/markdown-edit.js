// Pure helpers for the Mermaid source box: the offsets of each note segment, and the code range of one diagram.
// Offsets are UTF-16 code units, as the editor reports its selection.

const FENCE = /^(`{3,})[ \t]*mermaid[ \t]*$/;

export function segmentSpans(text) {
  const lines = text.split("\n");
  const starts = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const lineEnd = (line) => starts[line] + lines[line].length;
  const spans = [];
  let plain = null;
  let i = 0;
  while (i < lines.length) {
    const open = FENCE.exec(lines[i]);
    const close = open ? lines.findIndex((line, at) => at > i && line.trim() === open[1]) : -1;
    if (close !== -1) {
      if (plain !== null) spans.push({ type: "markdown", from: starts[plain], to: lineEnd(i - 1) });
      plain = null;
      const from = starts[i + 1];
      const to = close > i + 1 ? lineEnd(close - 1) : from;
      spans.push({ type: "mermaid", from, to });
      i = close + 1;
      continue;
    }
    if (plain === null) plain = i;
    i += 1;
  }
  if (plain !== null) spans.push({ type: "markdown", from: starts[plain], to: lineEnd(lines.length - 1) });
  return spans;
}

export function mermaidRange(text, index) {
  const span = segmentSpans(text)[index];
  return span?.type === "mermaid" ? { start: span.from, end: span.to } : null;
}
