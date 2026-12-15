# Machine (macOS)

A right-panel tab that shows this Mac's memory, disk space and reclaimable caches. macOS only.

**What you see**
- Header: the Machine title with a pulse icon, a macOS tag, and "every 3s" on the right.
- Memory: a donut with the in-use GB in the centre, a legend of Wired, Active, Compressed, Cached files and Free (GB each), and a memory pressure bar (Normal, Warning, Critical) with a marker at the current level.
- Disk: one row per user volume with the name, "<free> free of <total>", and a thin bar for the used share. The user volumes are the root volume (shown as Macintosh HD) and any volume mounted under `/Volumes`. The system Data volume is filtered out by design. A "Low space" tag shows when the volume is nearly full, and the bar turns red.
- Summary: the total that can be freed, which is the selected cache sizes plus the home Trash size. Under it a stacked bar, gold for the selected caches and blue for the Trash, with a legend. The caption reads "can be freed once the Trash is emptied", because Trash space is only freed once it is emptied. With nothing selected and an empty Trash the bar is empty and reads "0 B can be freed".
- Caches is a collapsible section, closed by default. Its header is a button with a chevron (▸ closed, ▾ open) and shows "<count> found · <total size>" on the right. A click toggles it; Enter and Space rely on Button's built-in activation, not run in Herdr. Opening it reloads the list when no reload is blocked (see How it behaves). When open, it shows any "Could not read" lines, then filter chips (All, Dev, App), then Select all and Clear on the right. A chip whose category has no items is hidden, and System is hidden because nothing feeds it yet. The first 5 rows show, then "Show <n> more" expands the list to the rest of the current filter ("Show fewer" collapses it again). Each row has a checkbox, the name in semibold, the category label and the path in monospace (truncated), the size on the right, and a thin bar for its share of the largest item. The list is bounded to 240 px and scrolls on its own. The footer holds "<n> selected · <size>", Preview, and the primary Clean up. Preview and plan results sit below the footer and are not capped.
- Trash is a collapsible section, closed by default. Its header is a button with a chevron, and shows "<count> items · <size>" on the right. Opening it reloads the Trash under the same rule. When open it shows the size with "freed when emptied" next to it, and a note that the size covers only the home Trash. An info box says moving items to the Trash doesn't free space until you empty it. The footer holds Preview and the destructive Empty Trash….
- The whole panel scrolls when it is taller than the window, so the Caches footer is reached by scrolling to the Caches card. The open or closed state of Caches and Trash is kept in the panel's state, so the 3-second refresh does not close a section. It is not saved to disk.
- Footer: the commands it reads, and the age of the last successful reading: "updated just now" (under 5 s), then "updated Ns ago", then "updated Nm ago". Only this label redraws every second, through its own child view and a 1-second timer. Before the first reading it reads "waiting for the first reading".

**Cache categories** (no new scan location; they come from where cleanup.js already looks)
- Dev: the npm cache (`~/.npm/_cacache`) and the children of `~/Library/Developer/Xcode/DerivedData`.
- App: the direct children of `~/Library/Caches`.
- System: not scanned yet. Nothing produces System items, so its chip stays hidden. Adding it needs a separate decision first, with its own scan location and security review. Do not scan `~/Documents` or `.DS_Store` files as part of it without that decision.

**How it behaves**
- Readings refresh every 3 seconds (`cx.timer.every(3000)`). The timer skips a tick while a reading is still running, and it skips while the window is not visible.
- Memory pressure comes from `memory_pressure`. If that gives no reading, the level is estimated from memory in use and the panel says so under the bar.
- Memory in use is wired + active + compressed pages. Free is free + speculative pages. Cached files are shown in the legend but are not part of in use. Active pages can include file-backed pages, so on a busy Mac the in-use figure can read high while the Mac is responsive. The pressure level comes from `memory_pressure`, not from that figure.
- A volume is "Low space" when 10 percent of its space or less is free. The 10 percent rule is applied in `readings.js`; the panel shows the flag and does not recompute it.
- Reloading Caches and Trash: the lists load when the panel starts, after Clean up or Empty Trash, when a section is opened, and in the background at most once every 60 seconds while the window is visible (`reloadDue` in `view.js`). Opening a section reloads at once, even inside the 60 seconds. No reload runs while a load is already running, while a Preview result is pending (caches or Trash), or while Clean up or Empty Trash is running. When a reload changes the list, picked rows that no longer exist are dropped and the rest stay picked. Because a plan blocks reloads, a reload never changes a plan.
- Caches are read with one `du` per folder, about 130 folders, so the first load takes a while and the list reads "Looking for caches…" until it finishes. Each reload repeats that pass. No timeout is set on the pass.
- Errors are shown, not dropped. `cleanup.js` reports a root it could not read (for example a permission error, or npm not using `~/.npm`); the Caches section lists each one as "Could not read <path>: <reason>". A missing root is not an error and is not listed. A row whose size could not be read shows "?" and "Size unknown" with the reason.
- Cleanup is two steps. Preview reads the sizes of the picked items and returns a plan with a token. Clean up runs that plan only, and only with its own token. Picking or unpicking an item, Select all, or Clear clears the plan. A plan that returns after the selection changed is dropped. Nothing is deleted until Clean up is pressed.
- Button gating (`view.js`): Preview for Caches is disabled with nothing selected or while cleaning. Clean up is enabled only when a plan with items exists and no clean is running. Preview for Trash is disabled when the Trash is missing or empty, so the panel never asks for a plan of an empty Trash. Empty Trash is enabled only when a Trash plan with items exists and no empty is running.
- Changing the filter chip only changes which rows are shown. It keeps the selection and any plan.
- Select all picks only the items in the current filter view that have a known size, and it adds them to the selection. An item shown with "?" and "Size unknown" stays visible and unselected, because it cannot be planned.
- Full Disk Access is needed for some folders. Trash and some Caches folders can show an error such as "Operation not permitted" until macOS grants Full Disk Access to the app that runs Herdr (System Settings, Privacy & Security, Full Disk Access).
- npm cache is cleared with `npm cache clean --force`, with a 120-second timeout. If it does not finish, the item reports "did not finish" and says part of the cache may already be gone; re-plan to see what remains. Other items move to the Trash.
- Before any item moves to the Trash, `.Trash` is checked again (plan, execute, and again before each move). A symlinked or missing `.Trash` refuses the move, and nothing moves.
- Plan age is checked before the size pass and again right before the first move, so a slow `du` pass cannot push a plan past its 10-minute limit. `cleanup.js` enforces that limit whatever the panel shows.
- Trash: Preview reads the Trash size. Empty Trash is permanent. It empties the Trash through Finder, so macOS may ask for Automation permission the first time. The prompt names the app that runs `osascript`: Herdr, or Polaris.app if Polaris was launched from there. The error text for a denied prompt is still written in `cleanup.js` and names Polaris until that file is changed. **Finder empties the Trash on every connected volume, not only the home Trash.** The size and item count shown cover only `~/.Trash`. Empty Trash refuses if the item count changed since planning.
- Plan expiry cue (not shown yet): once the cue is wired, a plan will show "Preview expires in N min" (N counted up from the plan's creation, rounded up), and "Preview expired, press Preview again" after the limit. The panel needs `cleanup.js` to export its plan limit, and it reads that constant rather than copying the number. `view.js` already has `planExpiry(createdAt, now, limitMs)`.

**Full Disk Access**
- macOS blocks some Trash and cache folders. When that happens, the Caches or Trash header shows a round "?" button labelled "Help: Full Disk Access". The button appears only when macOS blocked a folder in that section, and only then.
- Clicking it opens a help box inside that card, with the title "Some folders are blocked by macOS". The box closes with its Close button. Opening or closing it runs no action and reloads nothing, and the open state is kept through the 3-second refresh.
- The steps, in the panel's own words:
  1. Open System Settings > Privacy & Security > Full Disk Access.
  2. Turn on the app that runs Herdr (Herdr.app). If you launch Polaris from ~/Applications, turn on Polaris.app too.
  3. Quit Herdr completely (Cmd+Q), then open it again.
  4. Open the Machine panel: sizes load again when the panel starts.
- Removing Full Disk Access turns the blocked sizes off again.
- The text lives in `FULL_DISK_ACCESS` in `view.js`. The check that shows the button is `permissionDenied` in `view.js`: it looks for "Operation not permitted" in the Caches and Trash error texts, ignoring case.

**Built from**
- Mod files: `main.js` (panel and wiring), `view.js` (labels, fractions, categories, summary and plan view, reload and gating decisions, no Herdr imports), `donut.js` (ring geometry), `readings.js` (`vm_stat`, `sysctl`, `memory_pressure`, `df`), `cleanup.js` and `fs-adapter.js` (the cleanup plans), the SVG icons, and `check.svg` (copied from `polaris-chrome`, Lucide ISC). The cache card's stack icon is drawn from three bars, not from an SVG file.
- Herdr functions: `exec`, `theme`, `home`, `settings`, `checking`, `window`. The mod imports `fs/promises` for the fs adapter; other installed Polaris mods import it too (see the report of this change).
- Tab: registered in `mods/polaris-tabs/panel-store.js` (`PANELS`) and in `layouts/Polaris.json` (`panel-body`).

**Watch out**
- The memory "in use" figure is wired + active + compressed. See How it behaves. The pressure level comes from `memory_pressure`, not from that figure.
- On APFS, df's Capacity column is not used over total. The free space shown is the container's free space.
- Cache sizes are read with `du` at plan time. Clean up re-checks each size and refuses a stale plan.
- The Trash cannot be restored from the panel. Check the Trash in Finder before emptying it.
- Accepted limit: `npm` is found through PATH, not an absolute path, so the npm cache step runs whichever `npm` the user's PATH resolves first. The home pin and the `npm config get cache` check still limit what it can touch. The four macOS tools (`vm_stat`, `sysctl`, `memory_pressure`, `df`) and `du`, `stat`, `realpath`, `mv`, and `osascript` use absolute paths.

**Done when**
- `npm test` passes, including the view and donut tests.
- `herdr-app check mods/polaris-machine-monitor-macOS` passes.
- The Machine tab appears in the right panel's tab menu, and the memory, disk and cache sections show real figures.
- Plan and Clean up remove nothing until Clean up is pressed, and Empty Trash runs only after a Preview.
- Not verified in this change: the Full Disk Access "?" button and help box in Herdr (their look, their layout at the narrowest panel width, keyboard activation, and that focus returns to the "?" button on Close), the Full Disk Access steps on the current macOS version, the layout and the visual match in Herdr (the summary bar colours (`t.working` read as gold and `t.ansi4` as blue, not checked against the theme), the chip row width at the panel's narrowest size, the spacing, the chevron glyphs, the whole-panel scroll, the bounded Caches list scrolling alone at 240 px, the footer's once-a-second label, the reload timing and the reload while a section is open, the "Could not read" lines in a real run, and the disclosure's Enter/Space activation through `Button` (the header has no real aria-expanded: its accessible name says "expanded" or "collapsed", because the `Accordion` parts in `gpui-kit.d.ts` are not exported by the runtime), a real cache clean, the Finder Trash action and its Automation prompt (including that it empties other volumes too), the npm 120-second timeout in a real run (the timeout behaviour of Herdr's `exec` is taken from its typings), and the tab in Herdr.
