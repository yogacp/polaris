// Open note tabs for the Vault panel: the rules for opening, closing, limiting and restoring them. Pure: no herdr imports.
// A tab is a vault-relative path; the text of a note is never stored.

export const MAX_TABS = 8;

export function sanitizeTabs(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const tabs = [];
  for (const item of value) {
    if (typeof item !== "string" || item === "" || seen.has(item)) continue;
    seen.add(item);
    tabs.push(item);
    if (tabs.length === MAX_TABS) break;
  }
  return tabs;
}

export function sanitizeActive(tabs, active) {
  return tabs.includes(active) ? active : (tabs[0] ?? null);
}

// A ninth tab replaces the oldest tab that is not the active one.
export function openTab(tabs, active, rel) {
  if (tabs.includes(rel)) return { tabs, active: rel };
  const kept = tabs.length < MAX_TABS ? [...tabs] : tabs.filter((_, i) => i !== tabs.findIndex((tab) => tab !== active));
  return { tabs: [...kept, rel], active: rel };
}

export function closeTab(tabs, active, rel) {
  const index = tabs.indexOf(rel);
  if (index < 0) return { tabs, active };
  const next = tabs.filter((tab) => tab !== rel);
  if (active !== rel) return { tabs: next, active };
  return { tabs: next, active: next[Math.min(index, next.length - 1)] ?? null };
}

// Drops tabs whose note is gone from the vault.
export function pruneTabs(tabs, active, known) {
  const kept = tabs.filter((rel) => known.has(rel));
  return { tabs: kept, active: sanitizeActive(kept, active) };
}
