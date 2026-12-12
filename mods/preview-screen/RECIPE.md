# Preview screen

A hidden frame holder for the Preview. It shows nothing. It exists so the Preview can write its frames to a folder that is not its own: Herdr reloads a mod when a file changes inside its folder, but refreshes images in other mods' folders without reloading them.

**What you see**
- Nothing. The mod draws an empty view.

**How it behaves**
- Holds a ring of JPEG frames, `pane-<set>-<n>.jpg`, written by `polaris-preview`. The files are created at runtime and are not in the repo.

**Built from**
- Mod files: `main.js` (an empty view), `mod.json` (`place: none`).
- Used by: `polaris-preview`, which writes the frames.

**Watch out**
- Deleting the JPEG files is safe; the Preview writes them again.
- The mod must sit in `~/.config/herdr-app/mods/` next to `polaris-preview`.

**Done when**
- `herdr-app check` passes.
- With the Preview open, `mods/preview-screen/` gets new `.jpg` frames as the page changes.
