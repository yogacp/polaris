# Polaris

A night-sky glass layout and a set of mods for [Herdr](https://github.com/herdrdev/herdr-app), the desktop app for running coding agents side by side. Polaris keeps the code in view while agents write it: files, changes, notes, a to-do list, a web preview and Claude Code's plugins sit in one right-hand panel, next to the terminals.

![Polaris](layouts/Polaris.png)

## What's here

- **`layouts/Polaris.json`**: the layout. Its look is set from the Appearance dialog.
- **`mods/`**: the mods the layout uses. Each has a `RECIPE.md` that describes what it shows and does.

| Mod | What it does |
| --- | --- |
| `polaris-explorer` | Folder browser with drag into chats, copy, paste, rename and Trash. Polaris file icons. |
| `polaris-obsidian-vault` | Read and edit notes from an Obsidian vault, with Mermaid diagrams. |
| `polaris-todo-vault` | A to-do list kept in a Markdown file in the vault. |
| `polaris-timeline` | The prompts sent to the focused Claude Code agent. |
| `polaris-extensions` | Claude Code plugins, marketplaces, MCP servers and skills. |
| `polaris-preview` | A live web page (your dev server) in a headless Chrome, beside the agents. |
| `polaris-tabs` | The tab strip and the panel buttons. |
| `polaris-chrome` | The sidebar brand and footer, with the Appearance choice. |
| `polaris-status` | The status bar at the bottom. |
| `polaris-bubble` | Agent notifications as a floating glass bubble, plus a system notification when Herdr is in the background. |
| `polaris-machine-monitor-macOS` | The Machine panel: memory pressure over 3 minutes, disk space, and cache and Trash cleanup. macOS only. |
| `preview-screen` | Holds the frames for `polaris-preview`. It shows nothing. |

## Previews

<table>
<tr><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/layouts/Polaris.png" alt="Polaris layout preview"><br><code>Polaris layout</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-explorer/preview.png" alt="polaris-explorer preview"><br><code>polaris-explorer</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-obsidian-vault/preview.png" alt="polaris-obsidian-vault preview"><br><code>polaris-obsidian-vault</code></td></tr>
<tr><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-todo-vault/preview.png" alt="polaris-todo-vault preview"><br><code>polaris-todo-vault</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-timeline/preview.png" alt="polaris-timeline preview"><br><code>polaris-timeline</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-extensions/preview.png" alt="polaris-extensions preview"><br><code>polaris-extensions</code></td></tr>
<tr><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-preview/preview.png" alt="polaris-preview preview"><br><code>polaris-preview</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-tabs/preview.png" alt="polaris-tabs preview"><br><code>polaris-tabs</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-chrome/preview.png" alt="polaris-chrome preview"><br><code>polaris-chrome</code></td></tr>
<tr><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/polaris-status/preview.png" alt="polaris-status preview"><br><code>polaris-status</code></td><td width="33%"><img src="https://raw.githubusercontent.com/yogacp/polaris/main/mods/preview-screen/preview.png" alt="preview-screen preview"><br><code>preview-screen</code></td></tr>
</table>

## The look

Polaris is dark navy with gold accents. Open **Appearance** in the footer to change it:

- **Glass**: 0, 25, 50, 75 or 100 percent. The default is 50%.
- **Background**: Clear, Midnight, Void, Aurora, Nebula or Dusk. Clear keeps the wallpaper.
- **Wallpaper**: a shipped picture, None, or **Add picture** to copy your own PNG, JPEG, GIF or WebP into the backgrounds folder.
- **Focus ring**: on or off.
- **Presets**: save the current choice under a name and switch back to it later. The Polaris preset is the default.

## The tour

### Explorer

Browse the folder of the space you are in. Drag a file or folder into an agent's chat to paste its path. Right-click to copy, paste, rename or move to the Trash. Cmd+C and Cmd+V copy and paste files. Move to Trash asks first.

### Obsidian Vault and To-do

Notes from `~/Documents/Obsidian` open in tabs, in read or edit mode. A Mermaid diagram in a note is drawn as a picture. If there is no vault folder yet, the panel shows how to install Obsidian and create one.

The to-do list is `~/Documents/Obsidian/TODO/todo.md`, so the same list shows in Obsidian.

### Timeline

The prompts sent to the focused Claude Code agent, with its activity under each one.

### Extensions

Claude Code's plugins, the marketplaces they come from, the MCP servers they declare, and the skills on disk. Browse the catalogue and install a plugin. Install and remove need a second click to confirm.

### Preview

Your dev server in a panel, live. Click, scroll and type in it. It accepts only addresses on this computer (`localhost`, `127.0.0.1` or `[::1]`).

## Install

Polaris needs Herdr. Copy the files into Herdr's folder:

```sh
cp layouts/Polaris.json ~/.config/herdr-app/layouts/
cp -R mods/* ~/.config/herdr-app/mods/
```

If a name is already taken in your Herdr folder, rename the new file or folder, and update the mod names in the layout to match. Then check each mod:

```sh
herdr-app check ~/.config/herdr-app/mods/polaris-explorer
```

Switch to the Polaris layout in Herdr. Deleting the copied files removes it, and your own layout stays as it was.

### Requirements

- Herdr desktop app, on macOS for the full set. Explorer uses Finder and the pasteboard, and Obsidian uses `/Applications/Obsidian.app`. The Machine panel is macOS only, and it may need Full Disk Access for the Trash and some caches.
- Google Chrome, for the Preview and for Mermaid diagrams.
- The Claude Code CLI (`claude`), for Extensions and for the Timeline's transcripts.
- Obsidian, optional, for the vault and to-do panels.
- The font MesloLGM Nerd Font Mono. Without it, the layout falls back to the system monospace font.

### Paths

- Vault: `~/Documents/Obsidian`. Change `VAULT_RELATIVE` in `mods/polaris-obsidian-vault/setup.js` for another folder.
- To-do: `~/Documents/Obsidian/TODO`. Change `TODO_RELATIVE` in `mods/polaris-todo-vault/todo-core.js`.

## What the mods run and read

Some mods use the network or run programs on purpose. Each mod's `RECIPE.md` has the full list.

- **polaris-obsidian-vault** installs the Mermaid CLI (`@mermaid-js/mermaid-cli` 12.2.0, pinned) from npm the first time a diagram is drawn, and runs `grep` for search.
- **polaris-extensions** runs the `claude` CLI and reads marketplace sources you add. Only `https://` URLs are accepted.
- **polaris-preview** starts Chrome with a debugging port on 127.0.0.1 and talks to it only on that address.
- **polaris-explorer** runs `osascript`, `cp`, `mv` and `find` on the paths you pick.
- **polaris-timeline** reads the transcript files of Claude Code agents.
- **polaris-bubble** posts a system notification with `osascript` on macOS, `notify-send` on Linux, or PowerShell on Windows, only when the Herdr window is not active.
- **polaris-machine-monitor-macOS** runs `vm_stat`, `sysctl`, `memory_pressure` and `df` to read the Mac, and `du` on the cache and Trash folders. It moves cache folders to `~/.Trash` with `mv`, and empties the Trash through Finder with `osascript`. It runs `npm cache clean` only on `~/.npm`. Some folders need Full Disk Access.

## How the repository works

- `layouts/` holds the layout. `mods/` holds one folder per mod, with a `RECIPE.md` and, where there is one, a `preview.png`.
- `tests/` holds the Node tests. They run without Herdr:

  ```sh
  npm test
  ```

- `NOTICE` and `LICENSE-APACHE-2.0.txt` cover the mods that clone Herdr's own mods, and the Lucide-style icons.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md). Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Credits

- Herdr Desktop (Apache-2.0): the `polaris-status`, `polaris-tabs` and `polaris-chrome` mods clone its shipped mods. See `NOTICE`.
- Lucide (ISC): the icon shapes. See `NOTICE`.
- Herdr Simulator (MIT): the frame ring in `polaris-preview`. See `mods/polaris-preview/LICENSE-herdr-simulator.txt`.
- Mermaid CLI (MIT): installed at runtime by `polaris-obsidian-vault`, not bundled.

## License

MIT. See [LICENSE](LICENSE). Third-party material keeps its own licence, as listed in [NOTICE](NOTICE).
