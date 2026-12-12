// Pure rules for the Explorer context menu, rename, copy/paste and trash.
// Nothing here touches Herdr or the filesystem; main.js runs the commands these return.

// Paste and rename act on the folder shown, so search results offer neither.
export function emptyMenu(options = {}) {
  if (options.searching) return [{ id: "terminal", label: "Open in Terminal" }];
  return [
    { id: "terminal", label: "Open in Terminal" },
    { id: "paste", label: "Paste" },
  ];
}

// Folders copy their path as text. Files copy the files themselves.
export function entryMenu(selected, options = {}) {
  const folders = selected.filter((e) => e.isDir);
  const single = selected.length === 1;
  const items = [folders.length > 0 ? { id: "copy-path", label: "Copy Path" } : { id: "copy", label: "Copy" }];
  if (single && !options.searching) items.push({ id: "rename", label: "Rename" });
  if (single && folders.length === 1) items.push({ id: "terminal", label: "Open in Terminal" });
  items.push({ id: "trash", label: "Move to Trash" });
  return items;
}

export function copyPlan(selected) {
  const anyFolder = selected.some((e) => e.isDir);
  return { kind: anyFolder ? "text" : "files", paths: selected.map((e) => e.path) };
}

export function validateName(input, oldName, siblings) {
  const name = String(input ?? "").trim();
  if (name === "") return { ok: false, reason: "Name cannot be empty." };
  if (name === "." || name === "..") return { ok: false, reason: "That name is not allowed." };
  if (/[/\x00-\x1f\x7f]/.test(name)) return { ok: false, reason: "A name cannot contain “/” or control characters." };
  const clash = siblings.some((s) => s !== oldName && s.toLowerCase() === name.toLowerCase());
  if (clash) return { ok: false, reason: "An item with that name already exists." };
  return { ok: true, name };
}

// "a.png" -> "a_copy.png", then "a_copy2.png". Folders and dotfiles get the suffix at the end.
export function uniqueName(name, taken) {
  if (!taken.has(name.toLowerCase())) return name;
  const { stem, ext } = splitName(name);
  let candidate = `${stem}_copy${ext}`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem}_copy${n}${ext}`;
  return candidate;
}

export function pastePlan(sources, dir, takenNames) {
  const taken = new Set(takenNames.map((n) => n.toLowerCase()));
  const plan = [];
  const skipped = [];
  for (const src of sources) {
    // A folder cannot be pasted into itself or one of its own subfolders.
    if (!src.startsWith("/") || dir === src || dir.startsWith(`${src}/`) || !isSafeBasename(basename(src))) {
      skipped.push(src);
      continue;
    }
    const name = uniqueName(basename(src), taken);
    taken.add(name.toLowerCase());
    plan.push({ src, dst: `${dir}/${name}`, name });
  }
  return { plan, skipped };
}

export function renameArgs(dir, oldName, newName) {
  return ["-n", `${dir}/${oldName}`, `${dir}/${newName}`];
}

// -n: never overwrite; -R: copy folders with their contents.
export function copyArgs(src, dst) {
  return ["-R", "-n", src, dst];
}

// A pasted name must be a plain file name: no ".", "..", slashes or control characters.
export function isSafeBasename(name) {
  return name !== "" && name !== "." && name !== ".." && !/[\x00-\x1f\x7f/]/.test(name);
}

function splitName(name) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { stem: name, ext: "" };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

function basename(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}
