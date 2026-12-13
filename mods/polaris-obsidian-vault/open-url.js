// The obsidian:// link that opens one note in the vault at vaultPath. The vault name is the folder's last segment.

export function obsidianUrl(vaultPath, relPath) {
  const vault = String(vaultPath ?? "").split("/").filter(Boolean).pop() ?? "";
  const file = String(relPath ?? "");
  if (!vault || !file) throw new TypeError("An Obsidian link needs a vault folder and a note path.");
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(file)}`;
}
