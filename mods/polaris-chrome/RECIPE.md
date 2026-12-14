# Sidebar chrome

The brand block at the top of the left sidebar, and the footer at the bottom with the Appearance row.

**What you see**
- Brand block, 46 px high: the Herdr mark and name. On macOS it is taller, with the fold button under the traffic lights.
- Footer, 97 px high: Appearance, Settings, Add machine, and Show or Hide sidebar.
- Icons: 32 SVGs from Herdr's `workspace-chrome` (Apache-2.0), plus `palette.svg`.

**How it behaves**
- Appearance opens the Appearance dialog: Glass 0 to 100 percent, background, wallpaper, focus ring, and presets.
- Settings runs `app.settings`. Add machine is shown in the footer.
- The sidebar's edge can be dragged to resize it. The width decides whether it is narrow, not a flag.

**Built from**
- Mod files: `main.js`, a clone of Herdr's shipped `workspace-chrome` mod 0.1.18 (Apache-2.0, see the root NOTICE), with the Appearance row and the taller brand block; the SVG icons.
- Herdr functions: `theme`, `run`, `props`, `window`, `shared`, `setShared`, `updates`, `layout`, `checking`.
- Commands: `app.settings`, `mod.open`, `layout.resize`.
- Props: `footer` (true) on the footer block.

**Watch out**
- The footer and brand are separate blocks in the layout. Use the same `polaris-chrome` mod for both, with `props.footer` set on the footer only.
- The brand block's fold button only appears on macOS.

**Done when**
- `herdr-app check` passes.
- The brand block is 46 px and the footer 97 px in the Polaris layout.
- Appearance opens the Appearance dialog, and changing a choice updates the panels.
- Show or Hide sidebar toggles the left column.
