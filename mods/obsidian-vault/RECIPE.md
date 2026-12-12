# Obsidian Vault

A vault panel for Herdr: folders, notes and search on the left, and tabbed notes on the right, read or edited. A Mermaid block in a note is drawn as a picture. With no vault folder yet, the panel shows how to install Obsidian and create one.

**What you see**
- Left column: a folder tree and a note list, with a search field. A divider splits them; the default is 55% of the column, and the arrow keys move it.
- Right side: tabs for the open notes, in read or edit mode. Header buttons: Collapse all, Expand all, Collapse sidebar.
- Footer: "Notes are read from ~/Documents/Obsidian".
- With no vault: a setup card with three steps. Install Obsidian (Open Obsidian, or Get Obsidian). Create the vault (Create vault folder, which creates the folder only on click). Check again.

**How it behaves**
- Opening a note with a ```` ```mermaid ```` block shows "Drawing diagram." and then the picture. A failed render shows the Mermaid error and the source.
- Diagram pictures are cached in the Herdr app folder, under `obsidian-mermaid/`.
- Edit mode saves the note. If the file changed on disk, the panel shows a conflict and offers to reload. A note over 2 MB cannot be saved.
- Search runs `grep` over the vault and lists the matching lines.

**Built from**
- Mod files: `main.js` (panel), `vault.js` (folder and note listing), `search.js`, `edit.js` (edit rules), `mermaid.js` and `mermaid-blocks.js` (diagrams), `setup.js` (onboarding and paths), `layout.js` (dividers), `tabs.js`.
- Herdr functions: `exec`, `run`, `readTextFile`, `writeTextFile`, `home`, `appHome`, `watchFolder`, `settings`, `shared`, `setShared`, `checking`, `theme`, `window`.
- Programs: `grep`, `mkdir`, `mv`, `stat`, `readlink`, `open` (opens Obsidian), and `npm` (installs `@mermaid-js/mermaid-cli` 12.2.0, pinned, into `~/Library/Application Support/herdr-obsidian-vault/mermaid-tool`).
- Google Chrome renders the diagrams.

**Watch out**
- The first diagram downloads from npm, so it needs network access. The install takes up to five minutes.
- The vault path is `~/Documents/Obsidian`. Change `VAULT_RELATIVE` in `setup.js` for another folder.
- Diagrams use `securityLevel: strict`; HTML labels are off. Only a closed fence whose info string is exactly `mermaid` is drawn.
- The panel is macOS-specific for Obsidian's app path (`/Applications/Obsidian.app`).

**Done when**
- `herdr-app check` passes.
- With a vault folder, notes list, open and show in read mode.
- A note with a Mermaid flowchart shows a picture after the first render.
- With no vault folder, the setup card shows and "Create vault folder" creates it.
- `npm test` passes the mermaid, setup and vault-path tests.
