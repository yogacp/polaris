// What the panel tells a person who has no vault yet: install Obsidian, make the vault folder, check again.
export const OBSIDIAN_APP = "/Applications/Obsidian.app";
export const OBSIDIAN_URL = "https://obsidian.md/download";
// The vault folder, relative to the home folder. Change it to match your own vault.
export const VAULT_RELATIVE = "Documents/Obsidian";
export const VAULT_LABEL = `~/${VAULT_RELATIVE}`;

export function setupSteps({ obsidianInstalled, vaultLabel }) {
  return [
    {
      id: "install",
      done: obsidianInstalled,
      title: "Install Obsidian",
      text: obsidianInstalled ? "Obsidian is installed." : `Download Obsidian from ${OBSIDIAN_URL} and move it to Applications.`,
    },
    {
      id: "vault",
      done: false,
      title: "Create the vault",
      text: `Make the folder ${vaultLabel}, or in Obsidian choose "Open folder as vault" and pick it. Notes you put there appear here.`,
    },
    {
      id: "check",
      done: false,
      title: "Check again",
      text: "Press Check again once the folder exists.",
    },
  ];
}
