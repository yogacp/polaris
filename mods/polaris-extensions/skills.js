// Pure helpers for the Skills tab: the SKILL.md front matter, the skill folders on disk, the row
// model and the search filter. The file system is passed in as { readdir, readFile, exists }, so
// the node tests can run it on a temp tree. No imports from "herdr" or "gpui-kit".

import { isPluginId, nameOf } from "./claude.js";

export const PERSONAL = "personal";
export const DESCRIPTION_MAX = 120;
const SKILL_FILE = "SKILL.md";
const MAX_CHARS = 64 * 1024;

// The description from the "description:" line of the YAML front matter that opens the file. A
// quoted value loses its quotes. A block scalar (">-", "|", ...) takes the indented lines under it,
// up to the first blank or unindented line, joined by spaces. Returns "" when there is no front
// matter or no such line.
export function frontMatterDescription(text) {
  const lines = String(text ?? "").replace(/^﻿/, "").split(/\r?\n/);
  const close = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
  if (lines[0]?.trim() !== "---" || close < 0) return "";
  const body = lines.slice(1, close);
  const at = body.findIndex((l) => l.startsWith("description:"));
  if (at < 0) return "";
  const value = body[at].slice("description:".length).trim();
  if (/^[>|][+-]?$/.test(value)) {
    const block = [];
    for (const l of body.slice(at + 1)) {
      if (!/^\s+\S/.test(l)) break;
      block.push(l.trim());
    }
    return block.join(" ");
  }
  const quoted = value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0];
  return quoted ? value.slice(1, -1) : value;
}

// One line, at most `max` characters, the cut end marked with an ellipsis.
export function oneLine(text, max = DESCRIPTION_MAX) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export const skillsRoot = (dir) => `${dir.replace(/\/+$/, "")}/skills`;

// `claude plugin list --json --available` text: one { plugin, dir } per installed plugin that
// declares an installPath. `dir` is the plugin's install folder; its skills sit in <dir>/skills.
export function pluginInstallPaths(catalogText) {
  const data = JSON.parse(catalogText);
  const installed = Array.isArray(data?.installed) ? data.installed : [];
  return installed
    .filter((e) => e && isPluginId(e.id) && typeof e.installPath === "string" && e.installPath !== "")
    .map((e) => ({ plugin: nameOf(e.id), dir: e.installPath }));
}

const attempt = async (fn) => {
  try {
    return { ok: true, value: await fn() };
  } catch {
    return { ok: false, value: null };
  }
};

// The skills under one <root>/<name>/SKILL.md layout. A name that is not a folder holding a
// SKILL.md is left out without a count. A SKILL.md that exists but cannot be read is counted.
async function scanRoot(fs, root, source) {
  const listed = await attempt(() => fs.readdir(root));
  if (!listed.ok || !Array.isArray(listed.value)) return { skills: [], skipped: 0 };
  const names = listed.value.filter((n) => typeof n === "string" && n !== "" && !n.startsWith(".")).sort();
  const skills = [];
  let skipped = 0;
  for (const name of names) {
    const file = `${root}/${name}/${SKILL_FILE}`;
    const found = await attempt(() => fs.exists(file));
    if (!found.ok || found.value !== true) continue;
    const text = await attempt(() => fs.readFile(file, "utf8"));
    if (!text.ok || typeof text.value !== "string") {
      skipped += 1;
      continue;
    }
    skills.push({ name, source, description: oneLine(frontMatterDescription(text.value.slice(0, MAX_CHARS))) });
  }
  return { skills, skipped };
}

// Personal skills first (from personalDir, the ~/.claude/skills folder), then each plugin's, in the
// order given. Returns { skills, skipped }. Missing folders are empty, not errors.
export async function readSkills(fs, { personalDir, plugins }) {
  const roots = [{ root: personalDir, source: PERSONAL }, ...plugins.map((p) => ({ root: skillsRoot(p.dir), source: p.plugin }))];
  const skills = [];
  let skipped = 0;
  for (const { root, source } of roots) {
    const r = await scanRoot(fs, root, source);
    skills.push(...r.skills);
    skipped += r.skipped;
  }
  return { skills, skipped };
}

// Case-insensitive match on name, source and description. An empty query keeps everything.
export function filterSkills(skills, query) {
  const q = (query ?? "").trim().toLowerCase();
  if (q === "") return skills;
  return skills.filter((s) => [s.name, s.source, s.description].some((f) => f.toLowerCase().includes(q)));
}
