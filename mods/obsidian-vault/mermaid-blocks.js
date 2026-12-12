// Splits a note into Markdown text and Mermaid diagram sources, keeping their order.
// Only a closed fence whose info string is exactly "mermaid" is a diagram.

const FENCE = /^(`{3,})[ \t]*mermaid[ \t]*$/;

export function splitMermaid(text) {
  const lines = text.split("\n");
  const segments = [];
  let plain = [];
  let i = 0;
  while (i < lines.length) {
    const open = FENCE.exec(lines[i]);
    if (open) {
      const fence = open[1];
      const close = lines.findIndex((line, at) => at > i && line.trim() === fence);
      if (close !== -1) {
        if (plain.length) segments.push({ type: "markdown", text: plain.join("\n") });
        plain = [];
        segments.push({ type: "mermaid", code: lines.slice(i + 1, close).join("\n") });
        i = close + 1;
        continue;
      }
    }
    plain.push(lines[i]);
    i += 1;
  }
  if (plain.length) segments.push({ type: "markdown", text: plain.join("\n") });
  return segments;
}

export function hasMermaid(text) {
  return splitMermaid(text).some((segment) => segment.type === "mermaid");
}
