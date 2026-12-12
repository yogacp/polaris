// Draws Mermaid diagrams to PNG with the pinned Mermaid CLI and the system's Google Chrome.
// Output is cached under the app's own folder (not mods/, which reloads on every write),
// keyed by the diagram source. io is the vault's IO: io.run (exec, argv only), io.exists, io.write, io.mkdir.

export const MERMAID_VERSION = "12.2.0";
export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const CACHE_DIR = "obsidian-mermaid";
export const MAX_SOURCE = 20000;
export const RENDER_TIMEOUT_MS = 120000;
export const INSTALL_TIMEOUT_MS = 300000;

const MERMAID_CONFIG = { securityLevel: "strict", theme: "dark", htmlLabels: false, flowchart: { htmlLabels: false } };

// FNV-1a over UTF-16 code units; a cache name, not a security check.
export function diagramKey(code) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < code.length; i += 1) {
    hash ^= code.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}${code.length.toString(16)}`;
}

export function renderArgs({ input, output, config, puppeteer }) {
  return ["-i", input, "-o", output, "-c", config, "-p", puppeteer, "-b", "transparent", "-s", "2", "-q"];
}

export function installArgs(toolDir) {
  return ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", toolDir, `@mermaid-js/mermaid-cli@${MERMAID_VERSION}`];
}

export function toolPaths(toolDir) {
  return { bin: `${toolDir}/node_modules/.bin/mmdc` };
}

function failure(prefix, stderr, code) {
  const detail = (stderr || `exit code ${code}`).trim().slice(0, 300);
  return new Error(`${prefix}: ${detail}`);
}

async function ensureTool(io, toolDir) {
  const { bin } = toolPaths(toolDir);
  if (await io.exists(bin)) return bin;
  await io.run("mkdir", ["-p", toolDir]);
  const result = await io.run("npm", installArgs(toolDir), { timeout: INSTALL_TIMEOUT_MS });
  if (result.code !== 0) throw failure("The Mermaid CLI could not be installed", result.stderr, result.code);
  return bin;
}

// Returns the cached image path, relative to the app's folder, so image() can load it.
export async function renderDiagram(io, { code, appRoot, toolDir }) {
  if (code.length > MAX_SOURCE) throw new Error("the diagram is too large to draw");
  if (!(await io.exists(CHROME))) throw new Error("Google Chrome is needed to draw diagrams");
  const key = diagramKey(code);
  const rel = `${CACHE_DIR}/${key}.png`;
  const cacheDir = `${appRoot}/${CACHE_DIR}`;
  const finalPath = `${appRoot}/${rel}`;
  if (await io.exists(finalPath)) return rel;

  const bin = await ensureTool(io, toolDir);
  await io.run("mkdir", ["-p", cacheDir]);
  const input = `${cacheDir}/${key}.mmd`;
  const config = `${cacheDir}/mermaid.json`;
  const puppeteer = `${cacheDir}/puppeteer.json`;
  const tmp = `${cacheDir}/${key}.tmp.png`;
  await io.write(input, code);
  await io.write(config, JSON.stringify(MERMAID_CONFIG));
  await io.write(puppeteer, JSON.stringify({ executablePath: CHROME }));

  const result = await io.run(bin, renderArgs({ input, output: tmp, config, puppeteer }), { timeout: RENDER_TIMEOUT_MS });
  if (result.code !== 0) throw failure("Mermaid could not render the diagram", result.stderr, result.code);
  const moved = await io.run("mv", ["-f", tmp, finalPath]);
  if (moved.code !== 0) throw failure("The drawing could not be saved", moved.stderr, moved.code);
  return rel;
}
