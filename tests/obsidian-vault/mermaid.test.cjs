const { test } = require("node:test");
const assert = require("node:assert/strict");

const loaded = import("../../mods/polaris-obsidian-vault/mermaid.js");

const APP = "/app";
const TOOL = "/tool";
const CODE = "flowchart TD\n  A --> B";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320" width="100%"><defs><marker viewBox="0 0 10 10"></marker></defs></svg>';

function fakeIo({ existing = [], failRender = null, failMove = null, failInstall = null, svg = SVG } = {}) {
  const calls = [];
  const present = new Set(existing);
  const io = {
    calls,
    exists: async (p) => present.has(p),
    readText: async () => svg,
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
  assert.match(diagramKey(CODE), /^v2-[0-9a-f]+$/);
});

test("renderArgs passes files as separate argv entries with transparent background", async () => {
  const { renderArgs } = await loaded;
  assert.deepEqual(renderArgs({ input: "i.mmd", output: "o.svg", config: "c.json", puppeteer: "p.json" }), [
    "-i", "i.mmd", "-o", "o.svg", "-c", "c.json", "-p", "p.json", "-b", "transparent", "-s", "2", "-q",
  ]);
});

test("svgWidth reads the root viewBox width, not a nested one", async () => {
  const { svgWidth } = await loaded;
  assert.equal(svgWidth(SVG), 480);
  assert.equal(svgWidth('<svg viewBox="0,0,312.5,90"></svg>'), 312.5);
});

test("svgWidth returns null when the viewBox is missing, malformed or not positive", async () => {
  const { svgWidth } = await loaded;
  assert.equal(svgWidth("<svg width=\"100%\"></svg>"), null);
  assert.equal(svgWidth('<svg viewBox="0 0 abc 10"></svg>'), null);
  assert.equal(svgWidth('<svg viewBox="0 0 -5 10"></svg>'), null);
  assert.equal(svgWidth('<svg viewBox="0 0 10"></svg>'), null);
  assert.equal(svgWidth("not an svg"), null);
});

test("installArgs pins the Mermaid CLI version and skips install scripts", async () => {
  const { installArgs, MERMAID_VERSION } = await loaded;
  assert.deepEqual(installArgs(TOOL), [
    "install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", TOOL, `@mermaid-js/mermaid-cli@${MERMAID_VERSION}`,
  ]);
  assert.equal(MERMAID_VERSION, "12.2.0");
});

test("a cached drawing is returned with its width without running any tool", async () => {
  const { renderDiagram, diagramKey, CACHE_DIR } = await loaded;
  const key = diagramKey(CODE);
  const io = fakeIo({ existing: [CHROME, `${APP}/${CACHE_DIR}/${key}.svg`] });
  const drawn = await renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL });
  assert.deepEqual(drawn, { rel: `${CACHE_DIR}/${key}.svg`, width: 480 });
  assert.deepEqual(io.calls, []);
});

test("a cached drawing without a readable viewBox is an error, not a guessed width", async () => {
  const { renderDiagram, diagramKey, CACHE_DIR } = await loaded;
  const key = diagramKey(CODE);
  const io = fakeIo({ existing: [CHROME, `${APP}/${CACHE_DIR}/${key}.svg`], svg: "<svg></svg>" });
  await assert.rejects(renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL }), /no readable width/);
});

test("a new diagram is installed once, rendered to a temp file and moved into place", async () => {
  const { renderDiagram, diagramKey, CACHE_DIR } = await loaded;
  const key = diagramKey(CODE);
  const io = fakeIo({ existing: [CHROME] });
  const drawn = await renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL });
  assert.deepEqual(drawn, { rel: `${CACHE_DIR}/${key}.svg`, width: 480 });
  const commands = io.calls.filter((c) => c[0] !== "write").map((c) => c[0]);
  assert.deepEqual(commands, ["mkdir", "npm", "mkdir", `${TOOL}/node_modules/.bin/mmdc`, "mv"]);
  const render = io.calls.find((c) => c[0].endsWith("mmdc"));
  assert.equal(render[render.indexOf("-o") + 1], `${APP}/${CACHE_DIR}/${key}.tmp.svg`);
  const mv = io.calls.find((c) => c[0] === "mv");
  assert.deepEqual(mv, ["mv", "-f", `${APP}/${CACHE_DIR}/${key}.tmp.svg`, `${APP}/${drawn.rel}`]);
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

test("a rendered SVG without a viewBox fails and is not moved into the cache", async () => {
  const { renderDiagram } = await loaded;
  const io = fakeIo({ existing: [CHROME, `${TOOL}/node_modules/.bin/mmdc`], svg: '<svg width="100%"></svg>' });
  await assert.rejects(renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL }), /no readable width/);
  assert.equal(io.calls.some((c) => c[0] === "mv"), false);
});

test("a rendered SVG with an unparseable viewBox fails and is not moved into the cache", async () => {
  const { renderDiagram } = await loaded;
  const io = fakeIo({ existing: [CHROME, `${TOOL}/node_modules/.bin/mmdc`], svg: '<svg viewBox="0 0 wide 10"></svg>' });
  await assert.rejects(renderDiagram(io, { code: CODE, appRoot: APP, toolDir: TOOL }), /no readable width/);
  assert.equal(io.calls.some((c) => c[0] === "mv"), false);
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
