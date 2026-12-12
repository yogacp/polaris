const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/mermaid.js");

const APP = "/app";
const TOOL = "/tool";
const CODE = "flowchart TD\n  A --> B";

function fakeIo({ existing = [], failRender = null, failMove = null, failInstall = null } = {}) {
  const calls = [];
  const present = new Set(existing);
  const io = {
    calls,
    exists: async (p) => present.has(p),
    write: async (file, text) => {
      calls.push(["write", file, text]);
      present.add(file);
    },
    run: async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === "npm" && failInstall) return { code: 1, stdout: "", stderr: failInstall };
      if (cmd === "npm") present.add(`${TOOL}/node_modules/.bin/mmdc`);
      if (cmd.endsWith("mmdc") && failRender) return { code: 1, stdout: "", stderr: failRender };
      if (cmd === "mv" && failMove) return { code: 1, stdout: "", stderr: failMove };
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  return io;
}

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test("diagramKey is stable and differs for different sources", async () => {
  const { diagramKey } = await loaded;
  assert.equal(diagramKey(CODE), diagramKey(CODE));
  assert.notEqual(diagramKey(CODE), diagramKey(CODE + " "));
  assert.match(diagramKey(CODE), /^[0-9a-f]+$/);
});

test("renderArgs passes files as separate argv entries with transparent background", async () => {
  const { renderArgs } = await loaded;
  assert.deepEqual(renderArgs({ input: "i.mmd", output: "o.png", config: "c.json", puppeteer: "p.json" }), [
    "-i", "i.mmd", "-o", "o.png", "-c", "c.json", "-p", "p.json", "-b", "transparent", "-s", "2", "-q",
  ]);
});

test("installArgs pins the Mermaid CLI version and skips install scripts", async () => {
  const { installArgs, MERMAID_VERSION } = await loaded;
  assert.deepEqual(installArgs(TOOL), [
    "install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", TOOL, `@mermaid-js/mermaid-cli@${MERMAID_VERSION}`,
  ]);
  assert.equal(MERMAID_VERSION, "12.2.0");
});

test("a cached drawing is returned without running any tool", async () => {
  const { renderDiagram, diagramKey, CACHE_DIR } = await loaded;
  const key = diagramKey(CODE);
  const io = fakeIo({ existing: [CHROME, `${APP}/${CACHE_DIR}/${key}.png`] });
  const rel = await renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL });
  assert.equal(rel, `${CACHE_DIR}/${key}.png`);
  assert.deepEqual(io.calls, []);
});

test("a new diagram is installed once, rendered to a temp file and moved into place", async () => {
  const { renderDiagram, diagramKey, CACHE_DIR } = await loaded;
  const key = diagramKey(CODE);
  const io = fakeIo({ existing: [CHROME] });
  const rel = await renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL });
  assert.equal(rel, `${CACHE_DIR}/${key}.png`);
  const commands = io.calls.filter((c) => c[0] !== "write").map((c) => c[0]);
  assert.deepEqual(commands, ["mkdir", "npm", "mkdir", `${TOOL}/node_modules/.bin/mmdc`, "mv"]);
  const mv = io.calls.find((c) => c[0] === "mv");
  assert.deepEqual(mv, ["mv", "-f", `${APP}/${CACHE_DIR}/${key}.tmp.png`, `${APP}/${rel}`]);
  const source = io.calls.find((c) => c[0] === "write" && c[1].endsWith(".mmd"));
  assert.equal(source[2], CODE);
});

test("a missing Chrome surfaces as the renderer's error, with no separate Chrome check", async () => {
  const { renderDiagram } = await loaded;
  const io = fakeIo({ existing: [`${TOOL}/node_modules/.bin/mmdc`], failRender: "Could not find Chrome" });
  const asked = [];
  const exists = io.exists;
  io.exists = async (p) => {
    asked.push(p);
    return exists(p);
  };
  await assert.rejects(
    renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL }),
    /Mermaid could not render the diagram: Could not find Chrome/,
  );
  assert.equal(asked.includes(CHROME), false);
  const puppeteer = io.calls.find((c) => c[0] === "write" && c[1].endsWith("puppeteer.json"));
  assert.equal(JSON.parse(puppeteer[2]).executablePath, CHROME);
});

test("a render failure is reported with its stderr and leaves no final file", async () => {
  const { renderDiagram } = await loaded;
  const io = fakeIo({ existing: [CHROME, `${TOOL}/node_modules/.bin/mmdc`], failRender: "Parse error on line 2" });
  await assert.rejects(renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL }), /Parse error on line 2/);
  assert.equal(io.calls.some((c) => c[0] === "mv"), false);
});

test("an install failure stops before rendering", async () => {
  const { renderDiagram } = await loaded;
  const io = fakeIo({ existing: [CHROME], failInstall: "ENOTFOUND registry" });
  await assert.rejects(renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL }), /could not be installed: ENOTFOUND/);
  assert.equal(io.calls.some((c) => c[0].endsWith("mmdc")), false);
});

test("oversized sources are refused before any work", async () => {
  const { renderDiagram, MAX_SOURCE } = await loaded;
  const io = fakeIo({ existing: [CHROME] });
  await assert.rejects(renderDiagram(io, { code: "A".repeat(MAX_SOURCE + 1), appRoot: APP, toolDir: TOOL }), /too large/);
  assert.deepEqual(io.calls, []);
});
