export const PANELS = [
  { id: "files", label: "Files", icon: "mods/files/file.svg" },
  { id: "changes", label: "Changes", icon: "mods/changes/changes.svg" },
  { id: "todos", label: "To-do", icon: "mods/workspace-chrome/circle-check.svg" },
  { id: "prompts", label: "Timeline", icon: "mods/polaris-timeline/icon.svg" },
  { id: "extensions", label: "Extensions", icon: "mods/polaris-extensions/icon.svg" },
  { id: "preview", label: "Preview", icon: "mods/polaris-preview/icon.svg" },
  { id: "obsidian", label: "Vault", icon: "mods/polaris-obsidian-vault/icon.svg" },
  { id: "explorer", label: "Explorer", icon: "mods/polaris-explorer/icon.svg" },
  { id: "machine", label: "Machine", icon: "mods/polaris-machine-monitor-macOS/icon.svg" },
];

export const DEFAULT_ENABLED = ["files", "changes"];

const KEY = "panel-buttons";
const known = new Set(PANELS.map(p => p.id));

function unique(ids) {
  return [...new Set(ids.filter(id => known.has(id)))];
}

function readMap(storage) {
  try {
    const map = JSON.parse(storage.getItem(KEY) ?? "{}");
    return map && typeof map === "object" && !Array.isArray(map) ? map : {};
  } catch {
    return {};
  }
}

export function readEnabled(storage, spaceId) {
  const ids = readMap(storage)[spaceId];
  return Array.isArray(ids) ? unique(ids) : [...DEFAULT_ENABLED];
}

export function writeEnabled(storage, spaceId, ids) {
  const map = readMap(storage);
  map[spaceId] = unique(ids);
  try {
    storage.setItem(KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function addPanel(ids, id) {
  return unique([...ids, id]);
}

export function removePanel(ids, id) {
  return ids.filter(x => x !== id);
}
