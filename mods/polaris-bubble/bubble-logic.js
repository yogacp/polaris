// Pure helpers for the bubble. No herdr or gpui imports, so node:test can load them.

export const LEVEL_COLOR = { error: "blocked", warning: "working", success: "done", info: "accent" };

export function levelToken(level) {
  return Object.hasOwn(LEVEL_COLOR, level) ? LEVEL_COLOR[level] : "accent";
}

// Herdr's body and titles can run over several lines; the bubble shows one.
export function firstLine(s) {
  return String(s ?? "").split("\n", 1)[0];
}

// Same cleanup as the tabs mod: drops a leading status glyph from a terminal title.
export function cleanTitle(s) {
  return (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
}

// The agent's live title when it says something, else the tab's name when the person gave one.
// A path is checked on the raw title: cleanTitle strips the leading "~" or "/" first.
export function agentWhat({ title, terminal, programName }, tab) {
  const raw = (title ?? "").trim();
  const clean = cleanTitle(raw);
  const useful = clean && clean !== terminal && clean !== programName && !/^[~/]/.test(raw);
  return useful ? clean : tab?.named ? tab.name : null;
}

export function locationLine(spaceName, what) {
  return [spaceName, what].filter(Boolean).join(" · ") || null;
}
