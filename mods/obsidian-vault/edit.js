// Edit-mode rules for the Vault panel: when to save, when a save is a conflict, what may be edited, and the status text.
// Pure: no herdr imports.
import { MAX_BYTES } from "./vault.js";

export const SAVE_DEBOUNCE_MS = 1000;
export const CONFLICT_TEXT = "Changed on disk. Your edits are kept here; reload or copy them.";

export function shouldSave(text, savedText) {
  return text !== savedText;
}

// writeTextFile rejects when the file no longer matches the expected text. A file that is gone, or
// unchanged, is a plain failure; a file that now differs is a conflict and is never overwritten.
export function classifyFailure(diskText, savedText) {
  return diskText === null || diskText === savedText ? "failed" : "conflict";
}

export function fitsCap(text) {
  return new TextEncoder().encode(text).length <= MAX_BYTES;
}

export function canEdit(rel, known, fileType) {
  if (typeof rel !== "string" || !rel.endsWith(".md")) return false;
  if (rel.split("/").some((segment) => segment === "" || segment === ".." || segment.startsWith("."))) return false;
  return known.has(rel) && fileType === "Regular File";
}

const pad = (n) => String(n).padStart(2, "0");
export function clock(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function saveLabel(status, savedAt) {
  if (status === "dirty") return "Not saved";
  if (status === "saving") return "Saving…";
  if (status === "saved") return savedAt ? `Saved ${clock(savedAt)}` : "";
  if (status === "conflict") return CONFLICT_TEXT;
  if (status === "too-large") return "Not saved: the note is over 2 MB.";
  return "Not saved: the file could not be written.";
}
