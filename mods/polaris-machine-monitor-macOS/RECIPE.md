# Machine (macOS)

A right-panel tab that shows this Mac's memory, disk space and reclaimable caches. macOS only.

**What you see**
- Header: the Machine title with a pulse icon, a macOS tag, and "every 3s" on the right.
- Memory: a donut with the in-use GB in the centre, a legend of Wired, Active, Compressed, Cached files and Free (GB each), and a memory pressure bar (Normal, Warning, Critical) with a marker at the current level.
- Disk: one row per volume with the name, "<free> free of <total>", and a thin bar for the used share. A "Low space" tag shows when the volume is nearly full, and the bar turns red.
- Summary: the total that can be freed, which is the selected cache sizes plus the home Trash size. Under it a stacked bar, gold for the selected caches and blue for the Trash, with a legend. The caption reads "can be freed once the Trash is emptied", because Trash space is only freed once it is emptied. With nothing selected and an empty Trash the bar is empty and reads "0 B can be freed".
- Caches: the header shows "<count> found · <total size>". Under it are filter chips (All, Dev, App), then Select all and Clear on the right. A chip whose category has no items is hidden, and System is hidden because nothing feeds it yet. The first 5 rows show, then "Show <n> more" expands the list to the rest of the current filter ("Show fewer" collapses it again). Each row has a checkbox, the name in semibold, the category label and the path in monospace (truncated), the size on the right, and a thin bar for its share of the largest item. Only the list scrolls. The footer holds "<n> selected · <size>", Preview, and the primary Clean up. Preview and plan results sit below the footer and are capped in height, so the footer stays visible.
- Trash: the item count in the header, the size with "freed when emptied" next to it, and a note that the size covers only the home Trash. An info box says moving items to the Trash doesn't free space until you empty it. The footer holds Preview and the destructive Empty Trash….
- Footer: the commands it reads, and "updated just now" or "updated Ns ago".

**Cache categories** (no new scan location; they come from where cleanup.js already looks)
- Dev: the npm cache (`~/.npm/_cacache`) and the children of `~/Library/Developer/Xcode/DerivedData`.
- App: the direct children of `~/Library/Caches`.
- System: not scanned yet. Nothing produces System items, so its chip stays hidden. Adding it needs a separate decision first, with its own scan location and security review. Do not scan `~/Documents` or `.DS_Store` files as part of it without that decision.

**How it behaves**
- Readings refresh every 3 seconds (`cx.timer.every(3000)`). The timer skips a tick while a reading is still running, and it skips while the window is not visible.
- Memory pressure comes from `memory_pressure`. If that gives no reading, the level is estimated from memory in use and the panel says so under the bar.
- A volume is "Low space" when 10 percent of its space or less is free. The 10 percent rule is applied in `readings.js`; the panel shows the flag and does not recompute it.
- Cleanup is two steps. Preview reads the sizes of the picked items and returns a plan with a token. Clean up runs that plan only, and only with its own token. Picking or unpicking an item, Select all, or Clear clears the plan. A plan that returns after the selection changed is dropped. Nothing is deleted until Clean up is pressed.
- Changing the filter chip only changes which rows are shown. It keeps the selection and any plan.
- Select all picks only the items in the current filter view that have a known size, and it adds them to the selection. An item shown with "?" and "Size unknown" stays visible and unselected, because it cannot be planned.
- Full Disk Access is needed for some folders. Trash and some Caches folders can show an error such as "Operation not permitted" until macOS grants Full Disk Access to the app that runs Herdr (System Settings, Privacy & Security, Full Disk Access).
- npm cache is cleared with `npm cache clean --force`, with a 120-second timeout. If it does not finish, the item reports "did not finish" and says part of the cache may already be gone; re-plan to see what remains. Other items move to the Trash.
- Before any item moves to the Trash, `.Trash` is checked again (plan, execute, and again before each move). A symlinked or missing `.Trash` refuses the move, and nothing moves.
- Plan age is checked before the size pass and again right before the first move, so a slow `du` pass cannot push a plan past its 10-minute limit.
- Trash: Preview reads the Trash size. Empty Trash is permanent. It empties the Trash through Finder, so macOS may ask for Automation permission the first time. **Finder empties the Trash on every connected volume, not only the home Trash.** The size and item count shown cover only `~/.Trash`. Empty Trash refuses if the item count changed since planning.

**Built from**
- Mod files: `main.js` (panel and wiring), `view.js` (labels, fractions, categories, summary and plan view, no Herdr imports), `donut.js` (ring geometry), `readings.js` (`vm_stat`, `sysctl`, `memory_pressure`, `df`), `cleanup.js` and `fs-adapter.js` (the cleanup plans), the SVG icons, and `check.svg` (copied from `polaris-chrome`, Lucide ISC). The cache card's stack icon is drawn from three bars, not from an SVG file.
- Herdr functions: `exec`, `theme`, `home`, `settings`, `checking`, `window`.
- Tab: registered in `mods/polaris-tabs/panel-store.js` (`PANELS`) and in `layouts/Polaris.json` (`panel-body`).

**Watch out**
- The memory "in use" figure is total minus free and speculative pages, so it counts inactive file cache. On a busy Mac it can read close to total and the pressure can read Critical while the Mac is responsive. The pressure level comes from `memory_pressure`, not from that figure.
- On APFS, df's Capacity column is not used over total. The free space shown is the container's free space.
- Cache sizes are read with `du` at plan time. Clean up re-checks each size and refuses a stale plan.
- The Trash cannot be restored from the panel. Check the Trash in Finder before emptying it.
- Accepted limit: `npm` is found through PATH, not an absolute path, so the npm cache step runs whichever `npm` the user's PATH resolves first. The home pin and the `npm config get cache` check still limit what it can touch. The four macOS tools (`vm_stat`, `sysctl`, `memory_pressure`, `df`) and `du`, `stat`, `realpath`, `mv`, and `osascript` use absolute paths.

**Done when**
- `npm test` passes, including the view and donut tests.
- `herdr-app check mods/polaris-machine-monitor-macOS` passes.
- The Machine tab appears in the right panel's tab menu, and the memory, disk and cache sections show real figures.
- Plan and Clean up remove nothing until Clean up is pressed, and Empty Trash runs only after a Preview.
- Not verified in this change: the layout and the visual match in Herdr (the summary bar colours (`t.working` read as gold and `t.ansi4` as blue, not checked against the theme), the chip row width at the panel's narrowest size, and the footer staying visible at short panel heights), a real cache clean, the Finder Trash action and its Automation prompt (including that it empties other volumes too), the npm 120-second timeout in a real run (the timeout behaviour of Herdr's `exec` is taken from its typings), and the tab in Herdr.
