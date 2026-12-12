# Polaris Explorer

A folder browser for the shown space. Drag files from it into any agent's chat to paste their paths, copy and paste files, rename items, move them to the Trash, and search names below the folder.

![Polaris Explorer](preview.png)

## What you see

- A header line, "Drag files into an agent's chat to paste their paths."
- A row with **Up**, the breadcrumb of the folder being browsed, and **Show hidden: on/off**.
- A **Filter this folder** box. Typing searches names in this folder and in its subfolders, six levels deep. Results show the parent folder path beside each name.
- A list: folders first, then files, each sorted case-insensitively. Files show their size.
- Right-click menus: on a folder, **Copy Path**, **Rename**, **Open in Terminal**, **Move to Trash**. On a file, **Copy**, **Rename**, **Move to Trash**. On empty space, **Open in Terminal** and **Paste**. Screenshots: `docs/context-menu-folder.png` and `docs/context-menu-empty.png`.
- A confirmation dialog before anything goes to the Trash.

## How it behaves

- It starts in the folder of the active space (the mod's `folder` prop, else the space's folder). Switching space keeps the folder you are browsing.
- Up and the breadcrumb go to any folder you can open, up to `/`. Paths containing `..` are refused.
- Click selects, Cmd or Ctrl toggles, Shift extends, Cmd+A selects all. Dragging a row drags the whole selection into a terminal, and the paths are pasted without Enter.
- Double-click a folder, or press Enter on it, to open it. The chevron opens a folder with one click.
- Cmd+C copies files to the clipboard as file references. If a folder is selected, it copies the paths as text.
- Cmd+V pastes files copied from Finder or from this mod into the folder shown. A name that already exists gets `_copy` before the extension (`a.png` becomes `a_copy.png`, then `a_copy2.png`). Nothing is overwritten.
- Delete or Backspace, or **Move to Trash**, asks first and then moves the items to the Trash through Finder, so **Put Back** restores them.
- The list refreshes every 3 seconds while the window is visible.
- Explorer does not read agent status. Drag-to-paste works the same whether an agent is working, blocked, done, or idle.

## Built from

- **Node tree:** one mod block that takes `props().folder` (optional). A layout places it in a column or a pane. `mod.json` has `"place": "none"` and one palette entry, **Explorer**.
- **Mod files:** `main.js` (the view and its commands), `list.js` (listing and name search), `menu.js` (menu rules, name checks, paste plan), `selection.js` (selection rules).
- **Herdr functions:** `spaces()`, `props()`, `shared()`, `setShared()`, `checking()`, `home()`, `theme()`, `window()`, `exec()`, `notify()`, `run("tab.new", { folder })`.
- **gpui-kit and gpui-base:** `View`, `div`, `svg`, `Input`, `InputState`, `h_flex`, `v_flex`.
- **Programs run with `exec` (argument arrays, no shell):** `find` (listing, search, and a symlink check before paste), `stat -f` (type, mtime, size), `test` (existence checks before rename and paste), `cp -R -n` (paste), `mv -n` (rename), `osascript -l JavaScript` (clipboard read and write through NSPasteboard, and Move to Trash through Finder).
- **Shared state key:** `explorer.state` (show hidden).
- **Art:** Polaris file and folder icons in `icons/` (chosen by `icons/icon-map.json` through `icons.js`), the Lucide chevron in `icons/` and the Lucide mod icon `icon.svg` (ISC licence, with Feather notices).

## Watch out

- **Access:** the mod reads any folder you can open. It writes only when you rename, paste, or move to the Trash.
- **Network:** none. The mod makes no network requests.
- **Commands run:** `find`, `stat`, `test`, `cp`, `mv`, and `osascript`. There is no shell, and paths are passed as arguments.
- **macOS only.** Listing uses BSD `stat -f`, and copy, paste, and Move to Trash use `osascript`. Remote spaces show "Explorer shows folders on this computer only."
- **Trash:** Move to Trash goes through Finder and needs Automation permission for Finder the first time. macOS may also ask permission to read Desktop, Documents, or Downloads.
- **Search:** skips `Library`, `node_modules`, `.git`, and hidden folders unless Show hidden is on. It stops at depth 6, shows at most 500 results, and times out after 10 seconds.
- **Symlinks** are listed as links and never followed. A paste refuses a folder that contains a symlink.
- **Rename and paste** act on the folder shown. They are disabled while search results are shown.
- **Rename** uses `mv -n`. A rename that only changes letter case may be refused by `mv -n` (not verified on every file system).

## Done when

1. `node --test tests/` prints `pass 51` and `fail 0`.
2. `herdr-app check <mod folder>` prints `check passed`, and `herdr-app status` lists no errors for `polaris-explorer`.
3. In the app: the list shows the folder with folders first. Double-click a folder and Up both work, and Up stops at `/`.
4. Typing a name in the filter finds a match in a subfolder, and the parent path is shown.
5. Copy one file with Cmd+C, paste with Cmd+V in the same folder, and check that the copy is named `<name>_copy.<ext>`.
6. Rename a file inline, then move it to the Trash, confirm the dialog, and check that Finder's Trash contains it.
7. Drag a row into an agent's chat, and check that its path is pasted without Enter.
