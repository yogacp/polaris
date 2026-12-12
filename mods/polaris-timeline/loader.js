import { completeLines, errorDetail, newestTranscript, parseLines, SHOW_LIMIT, summarizeRecords, transcriptDir } from "./timeline.js";

// Herdr's exec returns stdout as text and caps it at 8 MiB, so one tail read must stay under that.
export const TAIL_CAP_BYTES = 8 * 1024 * 1024;
const FIRST_TAIL_BYTES = 4 * 1024 * 1024;
export const STAT_FORMAT = "%HT\t%m\t%z\t%N";
const READ_TIMEOUT_MS = 10000;
const STAT_LINE = /^([^\t]+)\t(\d+)\t(\d+)\t(.+)$/;

const none = (state, detail = null) => ({
  state,
  file: null,
  prompts: [],
  lastAt: null,
  context: null,
  windowed: false,
  windowBytes: 0,
  detail,
});

// The window of the last `span` bytes of a file of `size` bytes.
export function windowAt(size, span) {
  const start = Math.max(0, size - span);
  return { start, bytes: size - start };
}

// Lines of "<type>\t<mtime seconds>\t<size>\t<path>" from stat -f STAT_FORMAT, for paths in `dir`.
// `type` is the link's own type: stat -f does not follow symlinks on macOS.
export function parseStatLines(stdout, dir) {
  const entries = [];
  for (const line of String(stdout).split("\n")) {
    if (line === "") continue;
    const match = STAT_LINE.exec(line);
    if (match === null) throw new Error("unexpected stat output");
    const [, type, mtime, size, path] = match;
    if (!path.startsWith(`${dir}/`)) throw new Error("unexpected stat output");
    entries.push({ type, name: path.slice(dir.length + 1), size: Number(size), mtimeMs: Number(mtime) * 1000 });
  }
  return entries;
}

// Read-only. Returns { state, file, prompts, lastAt, context, windowed, windowBytes, detail }; state is one of
// "nofolder" | "notfound" | "unreadable" | "empty" | "ok". `detail` is the error text when unreadable.
// `windowed` means the read stopped before the start of the file, so the prompts cover only the last `windowBytes`.
// `cache` (a Map owned by the caller) holds the last read of one transcript; it is reused while
// that file's size and mtime are unchanged. `io` is { run(cmd, args, options), readdir(dir), exists(path) }.
export async function loadTimeline(home, cwd, cache = new Map(), io) {
  const dir = transcriptDir(home, cwd);
  if (dir === null) return none("nofolder");
  try {
    if (!(await io.exists(dir))) return none("notfound");
    const names = (await io.readdir(dir)).filter((name) => name.endsWith(".jsonl"));
    const entries = names.length === 0
      ? []
      : parseStatLines(await runOk(io, "stat", ["-f", STAT_FORMAT, ...names.map((name) => `${dir}/${name}`)]), dir)
        .filter((entry) => entry.type === "Regular File");
    const file = newestTranscript(entries);
    if (file === null) return none("notfound");
    const path = `${dir}/${file}`;
    const { size, mtimeMs } = entries.find((entry) => entry.name === file);
    const hit = cache.get(path);
    if (hit && hit.size === size && hit.mtimeMs === mtimeMs) return hit.result;
    const { summary, windowed, bytes } = await readTail(io, path, size);
    const { prompts, lastAt, context } = summary;
    const result = {
      state: prompts.length > 0 || windowed ? "ok" : "empty",
      file,
      prompts,
      lastAt,
      context,
      windowed,
      windowBytes: bytes,
      detail: null,
    };
    cache.clear();
    cache.set(path, { size, mtimeMs, result });
    return result;
  } catch (error) {
    if (error && error.code === "ENOENT") return none("notfound");
    return none("unreadable", errorDetail(error));
  }
}

// Reads from the end of the file, doubling the window until it holds SHOW_LIMIT prompts, reaches
// the start of the file, or hits `cap` bytes. `size` is the file size from stat. `bytes <= cap`.
export async function readTail(io, path, size, cap = TAIL_CAP_BYTES) {
  let span = Math.min(FIRST_TAIL_BYTES, cap);
  for (;;) {
    const { start, bytes } = windowAt(size, span);
    const text = await tailText(io, path, bytes);
    const summary = summarizeRecords(parseLines(completeLines(text, start > 0)));
    const windowed = start > 0;
    if (summary.prompts.length >= SHOW_LIMIT || !windowed || span >= cap) {
      return { summary, windowed, bytes };
    }
    span = Math.min(span * 2, cap);
  }
}

async function tailText(io, path, bytes) {
  const stdout = await runOk(io, "tail", ["-c", String(bytes), path]);
  return Buffer.isBuffer(stdout) ? stdout.toString("utf8") : String(stdout);
}

async function runOk(io, cmd, args) {
  const result = await io.run(cmd, args, { timeout: READ_TIMEOUT_MS });
  if (result.code !== 0) {
    throw new Error((result.stderr || `${cmd} exited with ${result.code}`).trim());
  }
  return result.stdout;
}
