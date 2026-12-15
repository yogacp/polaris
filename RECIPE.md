# Polaris

A night-sky glass layout for Herdr. Dark navy wallpaper, gold accents, and panels that blur what is behind them. The left column holds the brand, the spaces and the agents. The centre shows the tab strip and the chosen agent's terminal. The right panel holds files, changes, to-dos, an Obsidian vault, Claude Code plugins, a web preview, prompts and Explorer.

![Polaris](preview.png)

**What you see**
- Left column, 250 px wide (min 44 px, max 480 px). Top: a 46 px brand block (`polaris-chrome`) that drags the window. Middle: the spaces list and the agents list, each taking equal space. Bottom: a 97 px footer (`polaris-chrome`, with an Appearance row).
- Work area, top: a 42 px tab strip (`polaris-tabs`) with the space's tabs and the panel buttons.
- Work area, centre: the main terminal, 10 px padding and 10 px gap. Terminal padding 14 px horizontal, 16 px vertical; line height 1.12; font MesloLGM Nerd Font Mono 14 px.
- Right panel, 340 px wide: a stack of blocks, one shown at a time: files, changes, todos, obsidian, extensions, preview, prompts, explorer.
- Bottom: a 30 px status bar (`polaris-status`).
- Colours: accent `#f5c04a`, foreground `#f3f5fb`, muted `#9fb0d6`, dim `#6f7fa6`, done `#58c28b`, panel background `#0c17334d`, chrome `#121c3a80`. Theme `graphite`.
- Glass: 0, 25, 50, 75 or 100 percent, set in the Appearance dialog. Default is Glass 50%.

**How it behaves**
- The Appearance row in the footer opens the Appearance dialog. Panel opacity follows its Glass setting. Terminal opacity is set separately in the layout (0.5).
- Agent rows come from Herdr's shipped agents mod. This layout sets the colours they use (accent gold, done green).
- The tab strip's panel buttons open their panel in the right column: Changes, Explorer, Extensions, Files, Preview, Terminal, Timeline, To-do and Vault.
- The sidebar can be shown or hidden from the brand block, and dragged to resize (250 px default).

**Built from**
- Layout: `layouts/Polaris.json`. Node tree: `root` (row) > `sidebar` (brand, `sidebar-lists` with spaces and agents, footer) and `work` (tabs, `work-body` with `main` and `panel`), then `status`.
- Mods from this repo: `polaris-chrome` (brand, footer), `polaris-tabs` (tab strip), `polaris-status` (status bar), `polaris-todo-vault` (todos), `polaris-obsidian-vault` (obsidian), `polaris-extensions` (extensions), `polaris-preview` (preview), `polaris-timeline` (prompts), `polaris-explorer` (explorer), `polaris-bubble` (agent notifications), `polaris-machine-monitor-macOS` (Machine panel).
- Shared frame mod: `preview-screen`, which holds the Preview's frames.
- Shipped with Herdr: `spaces`, `agents`, `files`, `changes`, and the `main` pane.

**Watch out**
- Install by copying `layouts/Polaris.json` to `~/.config/herdr-app/layouts/`, and each `mods/<name>/` folder (including `preview-screen`) to `~/.config/herdr-app/mods/`. If a name is taken, rename the new one and update the mod names in the layout.
- The Obsidian and to-do panels read `~/Documents/Obsidian` and `~/Documents/Obsidian/TODO`. Create them, or change the constants in `mods/polaris-obsidian-vault/setup.js` and `mods/polaris-todo-vault/todo-core.js`.
- Needs Google Chrome (Preview and Mermaid), the Claude Code CLI (`claude`, for Extensions and Timeline's transcripts), and the Mermaid CLI, which installs itself on first use. Obsidian is optional.
- macOS only: Explorer uses `osascript`, Finder for Trash, and the pasteboard. The Machine panel is macOS only.
- `mods/preview-screen/*.jpg` are written at runtime and are not in the repo.
- The font is MesloLGM Nerd Font Mono. Without it, the layout falls back to the system monospace font.

**Done when**
- `herdr-app check` passes for every folder in `mods/`.
- `herdr-app status` shows `layout: Polaris` and `errors: []`.
- Switching to Polaris shows the sidebar, the tab strip, the terminal and the status bar.
- Changing Glass or Background in the Appearance dialog updates the panels.
- The Vault, To-do, Extensions, Preview, Timeline and Explorer panels open from the tab strip.
- `npm test` passes.
