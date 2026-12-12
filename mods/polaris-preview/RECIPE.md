# Preview

A web page you are building, shown live in a panel beside the agents: usually your dev server, in a headless Chrome of its own. You can click, scroll and type in it as in a browser.

**What you see**
- An address bar, with Desktop, Mobile and App view buttons.
- The page, in a 420 px right panel, or full width in the work area.
- Buttons for back, forward, reload, open externally, and close.

**How it behaves**
- Only this computer: a bare port, or a `localhost`, `127.0.0.1` or `[::1]` address, over http or https. Other hosts, `file:`, `data:` and credentials are rejected.
- Each space keeps its own address.
- Frames are written to a ring of files in `mods/preview-screen/`, so the image updates without reloading this mod.
- Two places show the same view: the side panel, and the full work area. The bar's last two buttons move between them.

**Built from**
- Mod files: `main.js` (panel), `rules.js` (address rules), `web.js` (headless Chrome, its debugging port, and the frame loop).
- Shared mod: `preview-screen` (holds the frames; included in this repo).
- Herdr functions: `exec`, `fetch`, `readTextFile`, `home`, `appHome`, `shared`, `setShared`, `nextCommand`, `props`, `layout`, `window`, `spaces`, `run`, `checking`.
- Programs: `sh` (starts Chrome with a profile in the app folder, and stops it), `curl` for the Chrome debugging endpoint on 127.0.0.1.
- Commands: `layout.show`, `layout.hide`, `layout.select`.
- Adapted from Herdr Simulator (MIT, see `LICENSE-herdr-simulator.txt`).

**Watch out**
- Needs Google Chrome installed. The debugging port is on 127.0.0.1 only.
- The panel runs a shell command to start Chrome, and a shell command to stop it. Both take paths as arguments, not spliced into the script.
- Frame files are rendered at runtime and are not in the repo (see `.gitignore`).
- Herdr reloads images when they change; the ring of files exists to avoid a blank flicker.

**Done when**
- `herdr-app check` passes for `polaris-preview` and `preview-screen`.
- Typing `localhost:3000` (or any running local port) loads the page.
- A second address on another host is rejected with a message.
- Clicking into the page and typing reaches the page.
- Switching spaces keeps each space's own address.
- Note: this mod has no tests yet, so no test step is listed.
