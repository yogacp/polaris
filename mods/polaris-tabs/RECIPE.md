# Tabs

The tab strip at the top of the work area: the space's terminal tabs, and the buttons that show or hide the side panels.

**What you see**
- Tab pills, 8 px from the card's edge, 8 px corner radius, 26 px high. No bottom border.
- Panel buttons after the tabs: Changes, Explorer, Extensions, Files, Preview, Terminal, Timeline, To-do, Vault, and "Add panel".
- On Windows, window buttons (minimise, maximise or restore, close).

**How it behaves**
- Clicking a tab selects it. Tabs can be renamed, moved and closed (`tab.rename`, `tab.move`, `tab.close`).
- A panel button shows or hides its panel in the right column.
- The buttons a space shows are saved per space. If saving fails, the strip says "This space's panel buttons could not be saved."

**Built from**
- Mod files: `main.js`, a clone of Herdr's shipped `tabs` mod 0.1.18 (Apache-2.0, see the root NOTICE), with the Polaris spacing; `panel-store.js` (per-space panel buttons); window-button SVGs copied from Herdr.
- Herdr functions: `spaces`, `panes`, `run`, `openOverlay`, `theme`, `window`, `shared`, `setShared`, `layout`, `settings`, `notify`.
- Commands: `tab.select`, `tab.rename`, `tab.move`, `tab.close`, `layout.show`, `layout.hide`, `layout.select`, `window.minimize`, `window.maximize`, `window.close`.

**Watch out**
- The panel buttons only work in a layout that has those panels (Polaris does).
- Blocks after the strip in its row get the edge spacing, so a mod's own panel button lines up.

**Done when**
- `herdr-app check` passes.
- The tab pills and panel buttons sit in the strip, 26 px high.
- Clicking Vault shows the Obsidian panel on the right; clicking it again hides it.
- Adding a panel button and reopening the space keeps it.
