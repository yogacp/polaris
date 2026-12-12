# Status bar

A 30 px bar at the bottom of the window: the active space and its agents, and the shortcuts for the common actions.

**What you see**
- The current machine ("This computer", or the machine's name).
- Shortcut hints written as `Ctrl+`, `Alt+` and `Shift+` combinations.
- No top border; the bar sits in the glass card with its own border.

**How it behaves**
- The bar opens the app palette (`app.palette`).
- Text sits 16 px in, like the sidebar's labels.

**Built from**
- Mod file: `main.js`, a clone of Herdr's shipped `workspace-status` mod 0.1.18 (Apache-2.0, see the root NOTICE), changed for the Polaris look.
- Herdr functions: `spaces`, `agents`, `theme`, `run`, `window`, `keys`.
- Command: `app.palette`.

**Watch out**
- The shortcut hints show the bindings from the person's `keys.json`. Rebinding changes what the bar shows.
- A theme `colors` override on the block does not reach the mod, which is why it is a clone.

**Done when**
- `herdr-app check` passes.
- The bar shows at the bottom of the Polaris layout, at 30 px.
- Clicking a shortcut hint opens the palette.
