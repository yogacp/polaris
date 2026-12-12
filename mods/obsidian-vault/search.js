// Search rules for the Vault panel: query handling, the grep command, and parsing its output. Pure: no herdr imports.

export const CONTENT_MIN = 2;
export const DEBOUNCE_MS = 300;
export const TIMEOUT_MS = 10000;
export const RESULT_CAP = 200;
export const LINE_CAP = 120;

export function normalizeQuery(raw) {
  return typeof raw === "string" ? raw.trim() : "";
}

export function contentQuery(query) {
  return query.length >= CONTENT_MIN ? query : null;
}

export function shouldSearch(query, lastQuery) {
  return contentQuery(query) !== null && query !== lastQuery;
}

export const isLatest = (token, latest) => token === latest;

// argv only, the query is one fixed-string argument. --null is the NUL-after-filename flag on the
// macOS BSD grep, where -Z means decompress.
export function grepArgs(query, root) {
  return ["-r", "-i", "-F", "-n", "-H", "--null", "--include=*.md", "--exclude-dir=.*", "-e", query, "--", root];
}

export function filterNames(notes, query) {
  const needle = query.toLowerCase();
  return notes.filter((note) => note.name.slice(0, -3).toLowerCase().includes(needle));
}

const isSafeRel = (rel) =>
  rel !== "" && !rel.startsWith("/") && rel.split("/").every((segment) => segment !== "" && !segment.startsWith("."));

// Each record is "<path>\0<line>:<text>". known holds the vault-relative notes the scan listed, so
// hidden entries and symlinks, which the scan skips, can never appear as results.
export function parseGrepOutput(stdout, root, known) {
  const prefix = root.endsWith("/") ? root : `${root}/`;
  const hits = [];
  for (const record of stdout.split("\n")) {
    const nul = record.indexOf("\0");
    if (nul < 0) continue;
    const match = /^(\d+):(.*)$/.exec(record.slice(nul + 1));
    const path = record.slice(0, nul);
    if (!match || !path.startsWith(prefix)) continue;
    const rel = path.slice(prefix.length);
    if (!isSafeRel(rel) || !known.has(rel)) continue;
    if (hits.length === RESULT_CAP) return { hits, capped: true };
    hits.push({ rel, line: Number(match[1]), text: Array.from(match[2].trim()).slice(0, LINE_CAP).join("") });
  }
  return { hits, capped: false };
}
