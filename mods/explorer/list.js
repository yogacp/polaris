const MAX_ENTRIES = 2000;
const STAT_FORMAT = "%HT\t%m\t%z";
const STAT_BATCH = 200;
const SEARCH_DEPTH = 6;
const SEARCH_MAX = 500;
// Folders that are huge and never what a name search means. Hidden paths are skipped unless shown.
const SEARCH_SKIP = ["Library", "node_modules", ".git"];

// Names come from find -print0, so a newline inside a name cannot split a record.
// stat prints only type, mtime and size, one line per path, in the order given.
export async function listDir(io, dir, options = {}) {
  if (!isAbsoluteDir(dir)) return { ok: false, reason: "invalid directory" };

  const found = await runCommand(io, "find", [dir, "-mindepth", "1", "-maxdepth", "1", "-print0"]);
  if (found.error) return { ok: false, reason: found.error };

  const prefix = `${dir.replace(/\/+$/, "")}/`;
  const showHidden = options.showHidden === true;
  const names = String(found.stdout ?? "").split("\0")
    .filter((path) => path.startsWith(prefix) && path.length > prefix.length)
    .map((path) => path.slice(prefix.length))
    .filter((name) => !name.includes("/") && (showHidden || !name.startsWith(".")));

  const stat = await statPaths(io, names.map((name) => prefix + name));
  if (stat.error) return { ok: false, reason: stat.error };
  const entries = names.map((name, i) => ({ name, path: prefix + name, ...stat.infos[i] }));
  entries.sort(compareEntries);

  return { ok: true, entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES };
}

// Recursive name search below dir. Matching happens here, never in the shell. find exits 1 when it
// meets an unreadable folder but still prints everything else, so partial output is kept.
export async function searchNames(io, dir, query, options = {}) {
  if (!isAbsoluteDir(dir) || !isSafePath(dir)) return { ok: false, reason: "invalid directory" };
  const needle = String(query ?? "").trim().toLowerCase();
  if (needle === "") return { ok: true, entries: [], truncated: false };
  const showHidden = options.showHidden === true;

  const skip = SEARCH_SKIP.flatMap((name, i) => [...(i > 0 ? ["-o"] : []), "-name", name]);
  const hidden = showHidden ? [] : ["-o", "-name", ".*"];
  const args = [dir, "-mindepth", "1", "-maxdepth", String(SEARCH_DEPTH), "(", ...skip, ...hidden, ")", "-prune", "-o", "-print0"];

  let res;
  try {
    res = await io.run("find", args);
  } catch {
    return { ok: false, reason: "search timed out or failed" };
  }
  const out = String(res?.stdout ?? "");
  if (!res || (res.code !== 0 && out === "")) {
    return { ok: false, reason: firstLine(res?.stderr) || `search failed (exit ${res?.code})` };
  }

  const prefix = `${dir.replace(/\/+$/, "")}/`;
  const matches = out.split("\0")
    .filter((path) => path.startsWith(prefix) && path.length > prefix.length)
    .filter((path) => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      return (showHidden || !name.startsWith(".")) && name.toLowerCase().includes(needle);
    });
  const picked = matches.slice(0, SEARCH_MAX);

  const stat = await statPaths(io, picked);
  if (stat.error) return { ok: false, reason: stat.error };
  const entries = picked.map((path, i) => ({
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    // Parent folder relative to dir, "" for items directly inside dir.
    rel: path.slice(prefix.length, path.lastIndexOf("/")),
    ...stat.infos[i],
  }));
  entries.sort(compareEntries);

  return { ok: true, entries, truncated: matches.length > SEARCH_MAX };
}

// Any absolute path without traversal segments may be browsed, not only the space's folder.
export function isSafePath(path) {
  return typeof path === "string" && path.startsWith("/") && !/[\0\n\r]/.test(path) && !path.split("/").includes("..");
}

export function parentOf(dir) {
  if (!isSafePath(dir)) return null;
  const d = trim(dir);
  if (d === "/") return null;
  return d.slice(0, d.lastIndexOf("/")) || "/";
}

export function insideRoot(root, path) {
  if (typeof root !== "string" || typeof path !== "string") return false;
  if (!root.startsWith("/") || !path.startsWith("/")) return false;
  if (path.split("/").includes("..")) return false;
  const r = trim(root);
  if (!r.startsWith("/")) return false;
  return path === r || path.startsWith(r === "/" ? "/" : `${r}/`);
}

// The trail starts at the space's folder when the directory is inside it, otherwise at "/".
export function crumbs(root, dir) {
  if (!isSafePath(dir)) return [];
  const d = trim(dir);
  const r = insideRoot(root, dir) ? trim(root) : "/";
  const out = [{ label: r === "/" ? "/" : lastSegment(r), path: r }];
  let acc = r === "/" ? "" : r;
  for (const seg of d.slice(acc.length).split("/").filter(Boolean)) {
    acc = `${acc}/${seg}`;
    out.push({ label: seg, path: acc });
  }
  return out;
}

export function filterEntries(entries, query) {
  const q = (query ?? "").toLowerCase();
  return entries.filter((e) => e.name.toLowerCase().includes(q));
}

async function statPaths(io, paths) {
  const infos = [];
  for (let i = 0; i < paths.length; i += STAT_BATCH) {
    const batch = paths.slice(i, i + STAT_BATCH);
    const stat = await runCommand(io, "stat", ["-f", STAT_FORMAT, ...batch]);
    if (stat.error) return { error: stat.error };
    const lines = String(stat.stdout ?? "").split("\n").filter((line) => line !== "");
    if (lines.length !== batch.length) return { error: "unexpected stat output" };
    const parsed = lines.map(parseStat);
    if (parsed.some((info) => info === null)) return { error: "unexpected stat output" };
    infos.push(...parsed);
  }
  return { infos };
}

async function runCommand(io, command, args) {
  let res;
  try {
    res = await io.run(command, args);
  } catch {
    return { error: "timed out or failed" };
  }
  if (!res || res.code !== 0) return { error: firstLine(res?.stderr) || `exit code ${res?.code}` };
  return { stdout: res.stdout };
}

function parseStat(line) {
  const fields = line.split("\t");
  if (fields.length !== 3) return null;
  const [type, mtimeText, sizeText] = fields;
  const mtime = Number(mtimeText);
  const size = Number(sizeText);
  if (!Number.isFinite(mtime) || !Number.isFinite(size)) return null;
  return {
    isDir: type === "Directory",
    // Targets are not resolved (no realpath), so a link is never treated as a folder.
    isLink: type === "Symbolic Link",
    size,
    mtime,
  };
}

function isAbsoluteDir(dir) {
  return typeof dir === "string" && dir.startsWith("/") && !/[\0\n\r]/.test(dir);
}

function compareEntries(a, b) {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function trim(p) {
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

function lastSegment(p) {
  return p.slice(p.lastIndexOf("/") + 1);
}

function firstLine(text) {
  return String(text ?? "").split("\n")[0].trim().slice(0, 120);
}
