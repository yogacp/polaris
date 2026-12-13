// The obsidian:// link for one note. Obsidian's vault is the folder that holds .obsidian, found by walking up from the note.

export async function findVault(notePath, isVault) {
  let dir = notePath.slice(0, notePath.lastIndexOf("/"));
  while (dir) {
    if (await isVault(dir)) return dir;
    dir = dir.slice(0, dir.lastIndexOf("/"));
  }
  return null;
}

export function obsidianUrl(vaultFolder, relPath) {
  const vault = String(vaultFolder ?? "").split("/").filter(Boolean).pop() ?? "";
  const file = String(relPath ?? "");
  if (!vault || !file) throw new TypeError("An Obsidian link needs a vault folder and a note path.");
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(file)}`;
}
