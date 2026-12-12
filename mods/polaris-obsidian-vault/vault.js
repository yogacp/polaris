// Read-only access to an Obsidian vault: which entries to show, what order, what may be opened.
// Herdr's fs/promises has no realpath, stat or lstat, so filesystem work goes through io:
// io.run(cmd, args) (exec with a fixed argv, no shell), io.readText(file) and io.exists(path).
// The commands are BSD tools (macOS): readlink -f and stat -f.

export const MAX_BYTES = 2 * 1024 * 1024;

const SCAN_FORMAT = "%HT\t%m\t%N";

const separatorOf = (p) => (p.includes("\\") && !p.includes("/") ? "\\" : "/");

export function isVisibleName(name) {
  return !name.startsWith(".");
}

export function isMarkdownFile(name) {
  return isVisibleName(name) && name.endsWith(".md");
}

export function sizeDecision(size) {
  return size > MAX_BYTES ? "too-large" : "read";
}

export function sortByMtime(files) {
  return [...files].sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
}

// True only when target is root itself or lies below it, with a real separator in between.
export function isInside(root, target) {
  if (!root || target.split(/[\\/]/).includes("..")) return false;
  if (target === root) return true;
  const sep = separatorOf(root);
  const prefix = root.endsWith(sep) ? root : root + sep;
  return target.startsWith(prefix);
}

// True only when every changed path lies below root inside a hidden entry. An empty list, the root itself or any visible path means a full refresh.
export function isHiddenOnlyChange(root, changedPaths) {
  if (!root || !Array.isArray(changedPaths) || changedPaths.length === 0) return false;
  const sep = separatorOf(root);
  const prefix = root.endsWith(sep) ? root : root + sep;
  return changedPaths.every((target) => {
    if (typeof target !== "string" || !target.startsWith(prefix)) return false;
    const segments = target.slice(prefix.length).split(/[\\/]/);
    return !segments.includes("..") && segments.some((name) => !isVisibleName(name));
  });
}

export function folderRels(nodes) {
  return nodes.flatMap((node) => [node.rel, ...folderRels(node.children)]);
}

export function buildTree(dirs) {
  const nodes = new Map(dirs.map((rel) => [rel, { rel, name: rel.slice(rel.lastIndexOf("/") + 1), children: [] }]));
  const top = [];
  for (const node of nodes.values()) {
    const at = node.rel.lastIndexOf("/");
    const parent = at < 0 ? null : nodes.get(node.rel.slice(0, at));
    (parent ? parent.children : top).push(node);
  }
  const sortAll = (list) => {
    list.sort((a, b) => a.name.localeCompare(b.name));
    list.forEach((node) => sortAll(node.children));
    return list;
  };
  return sortAll(top);
}

export function errorDetail(err) {
  return String(err?.message ?? err).slice(0, 120);
}

// Lines of "<type>\t<mtime seconds>\t<path>" from stat -f SCAN_FORMAT. The path is everything after the second tab.
export function parseScanLines(stdout) {
  return stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const match = /^([^\t]+)\t(\d+)\t(.+)$/.exec(line);
      if (!match) throw new Error(`unexpected stat output: ${line.slice(0, 60)}`);
      return { type: match[1], mtimeMs: Number(match[2]) * 1000, path: match[3] };
    });
}

function enoent(message) {
  return Object.assign(new Error(message), { code: "ENOENT" });
}

async function runOk(io, cmd, args) {
  const result = await io.run(cmd, args);
  if (result.code !== 0) {
    throw new Error((result.stderr || `${cmd} exited with ${result.code}`).trim());
  }
  return result.stdout;
}

// readlink -f prints nothing on stderr for a missing path, so the missing case is checked with exists.
async function realPath(io, p) {
  const result = await io.run("readlink", ["-f", p]);
  if (result.code === 0) return result.stdout.replace(/\n$/, "");
  if (!(await io.exists(p))) throw enoent(`${p} does not exist`);
  throw new Error(`readlink failed (${result.code}): ${result.stderr.trim()}`);
}

// rel is a vault-relative path with "/" separators. Rejects absolute paths and "..".
export async function resolveNote(io, rootPath, rel) {
  if (typeof rel !== "string" || rel === "" || rel.startsWith("/") || rel.split(/[\\/]/).includes("..")) {
    return { error: "outside-vault" };
  }
  let root, target;
  try {
    root = await realPath(io, rootPath);
    target = await realPath(io, `${root}/${rel}`);
  } catch (err) {
    return { error: err.code === "ENOENT" ? "not-found" : "unreadable" };
  }
  if (!isInside(root, target) || target === root) return { error: "outside-vault" };
  if (!target.endsWith(".md")) return { error: "not-markdown" };
  return { path: target };
}

// Lists folders and notes without following symlinks and without entering hidden entries.
export async function scanVault(io, rootPath) {
  const root = await realPath(io, rootPath);
  const stdout = await runOk(io, "find", [
    root, "-mindepth", "1", "(", "-name", ".*", "-prune", ")", "-o", "-exec", "stat", "-f", SCAN_FORMAT, "{}", "+",
  ]);
  const dirs = [];
  const files = [];
  for (const entry of parseScanLines(stdout)) {
    if (!entry.path.startsWith(root + "/")) continue;
    const rel = entry.path.slice(root.length + 1);
    if (entry.type === "Directory") {
      dirs.push(rel);
    } else if (entry.type === "Regular File" && isMarkdownFile(rel.slice(rel.lastIndexOf("/") + 1))) {
      files.push({ name: rel.slice(rel.lastIndexOf("/") + 1), rel, mtimeMs: entry.mtimeMs });
    }
  }
  const notes = { "": [] };
  for (const rel of dirs) notes[rel] = [];
  for (const file of files) {
    const at = file.rel.lastIndexOf("/");
    notes[at < 0 ? "" : file.rel.slice(0, at)].push(file);
  }
  for (const key of Object.keys(notes)) notes[key] = sortByMtime(notes[key]);
  return { dirs: dirs.sort(), notes };
}

// Reads a note only if its size is within the cap; the stat comes before any read.
export async function readNote(io, file) {
  const [type, sizeText] = (await runOk(io, "stat", ["-f", "%HT\t%z", file])).trim().split("\t");
  if (type !== "Regular File" || !/^\d+$/.test(sizeText ?? "")) throw new Error("not a regular file");
  const size = Number(sizeText);
  if (sizeDecision(size) === "too-large") return { status: "too-large", size };
  const text = await io.readText(file);
  if (text === null) return { status: "missing" };
  return { status: "ok", text };
}
