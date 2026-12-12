// Folder browser for the shown space. Rows are drag sources for terminals; a right-click menu copies, pastes, renames and moves items to the Trash.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { checking, exec, home, notify, props, run, setShared, shared, spaces, theme, window } from "herdr";
import { crumbs, filterEntries, isSafePath, listDir, parentOf, searchNames } from "./list.js";
import { dragSet, emptySelection, move, pick, primaryDown, prune, selectAll } from "./selection.js";
import { copyArgs, copyPlan, emptyMenu, entryMenu, pastePlan, renameArgs, uniqueName, validateName } from "./menu.js";

const POLL_MS = 3000;
const STATE_KEY = "explorer.state";
const io = { run: (command, args) => exec(command, args, { on: undefined, timeout: 10000 }) };
// Paths arrive as argv, never spliced into the script. Both file references go on the pasteboard.
const COPY_FILES = `function run(argv) {
  ObjC.import("AppKit");
  const pasteboard = $.NSPasteboard.generalPasteboard;
  const urls = $.NSMutableArray.alloc.init;
  for (const path of argv) urls.addObject($.NSURL.fileURLWithPath(path));
  pasteboard.clearContents;
  const ok = pasteboard.writeObjects(urls);
  // Keep this process alive briefly: without it the pasteboard server sometimes keeps only the first file.
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.3));
  return JSON.stringify({ ok });
}`;
const COPY_TEXT = `function run(argv) {
  ObjC.import("AppKit");
  const pasteboard = $.NSPasteboard.generalPasteboard;
  pasteboard.clearContents;
  const ok = pasteboard.setStringForType(argv.join("\\n"), $.NSPasteboardTypeString);
  return JSON.stringify({ ok });
}`;
const READ_FILES = `function run() {
  ObjC.import("AppKit");
  const pasteboard = $.NSPasteboard.generalPasteboard;
  const found = pasteboard.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL), $.NSDictionary.dictionary);
  const paths = [];
  if (found) {
    for (let i = 0; i < found.count; i++) {
      const url = found.objectAtIndex(i);
      if (url.isFileURL) paths.push(ObjC.unwrap(url.path));
    }
  }
  return JSON.stringify(paths);
}`;
// Finder moves items to the Trash, where Put Back can restore them.
const TRASH_FILES = `function run(argv) {
  const Finder = Application("Finder");
  for (const path of argv) Finder.delete(Path(path));
  return JSON.stringify({ ok: true });
}`;

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

// Breadcrumbs compare paths as written, so a trailing slash would make the first crumb a different path.
function plainPath(path) {
  return path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;
}

function shownFolder() {
  const space = spaces().find((s) => s.active);
  return { root: plainPath(props()?.folder || space?.folder || home()), remote: Boolean(space?.machine) };
}

function showHidden() {
  return shared(STATE_KEY)?.showHidden === true;
}

function isMac() {
  return window()?.platform === "macos";
}

// Existence is checked on disk: the listing hides dotfiles and stops at 2000 entries.
async function pathExists(path) {
  const r = await io.run("test", ["-e", path]);
  return r.code === 0;
}

// Mutations act on the folder name, so refuse a folder that became a link or vanished after it was listed.
async function folderIsPlain(path) {
  const link = await io.run("test", ["-L", path]);
  if (link.code === 0) return false;
  const dir = await io.run("test", ["-d", path]);
  return dir.code === 0;
}

async function freeName(dir, base, taken) {
  let name = uniqueName(base, taken);
  while (await pathExists(`${dir}/${name}`)) {
    taken.add(name.toLowerCase());
    name = uniqueName(base, taken);
  }
  taken.add(name.toLowerCase());
  return name;
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

export default class Explorer extends View {
  init(_props, cx) {
    this.root = null; this.remote = false; this.dir = null;
    this.entries = []; this.truncated = false; this.error = null;
    this.loaded = false; this.loading = false; this.seq = 0; this.seen = null;
    this.query = ""; this.handles = new Map(); this.sel = emptySelection();
    this.menu = null; this.renaming = null; this.renameInput = null; this.confirmTrash = null; this.renamePending = false;
    this.search = null; this.searchSeq = 0;
    if (checking()) return;
    this.filter = InputState.new({ placeholder: "Filter this folder" });
    this.filter.on("change", (_e, cx) => {
      this.query = this.filter.value();
      this.closeOverlays();
      this.startSearch(cx);
      this.sync(cx);
      cx.notify();
    });
    const { root, remote } = shownFolder();
    this.open(root, remote, cx);
    cx.timer.every(POLL_MS, (cx) => {
      if (window()?.visible && !this.loading) this.load(cx);
    });
  }

  close() {
    this.filter?.release();
    this.releaseRename();
  }

  open(root, remote, cx) {
    this.closeOverlays();
    if (!remote && !isSafePath(root)) {
      Object.assign(this, { root: null, remote, dir: null, entries: [], truncated: false, error: "This folder cannot be opened.", loaded: true, seen: null, sel: emptySelection() });
      return;
    }
    Object.assign(this, { root, remote, dir: root, entries: [], truncated: false, error: null, loaded: false, seen: null, sel: emptySelection() });
    this.load(cx);
  }

  // Switching space moves the breadcrumb anchor but keeps the folder being browsed.
  followSpace(root, remote, cx) {
    if (remote || this.remote || !this.dir) return this.open(root, remote, cx);
    Object.assign(this, { root, remote, seen: null });
    this.load(cx);
  }

  load(cx) {
    if (checking() || !this.root || this.remote) return;
    const id = ++this.seq, dir = this.dir, hidden = showHidden();
    this.loading = true;
    cx.spawn(async (cx) => {
      let result;
      try {
        result = await listDir(io, dir, { showHidden: hidden });
      } catch {
        result = { ok: false, reason: "Cannot read this folder." };
      }
      if (id !== this.seq) return;
      this.loading = false;
      const seen = JSON.stringify([dir, hidden, result]);
      if (seen === this.seen) return;
      this.seen = seen;
      this.loaded = true;
      this.error = result.ok ? null : result.reason;
      this.entries = result.ok ? result.entries : [];
      this.truncated = result.ok && result.truncated;
      this.sync(cx);
      if (this.isSearching()) this.startSearch(cx, 0);
      cx.notify();
    });
  }

  enter(path, cx) {
    if (!this.root || this.remote || path === this.dir || !isSafePath(path)) return;
    if (this.isSearching()) this.clearSearch();
    this.closeOverlays();
    Object.assign(this, { dir: path, entries: [], truncated: false, error: null, loaded: false, seen: null, sel: emptySelection() });
    this.load(cx);
    this.sync(cx);
    cx.notify();
  }

  toggleHidden(cx) {
    setShared(STATE_KEY, { showHidden: !showHidden() });
    this.load(cx);
    this.startSearch(cx, 0);
    cx.notify();
  }

  isSearching() {
    return this.query.trim() !== "";
  }

  listedEntries() {
    return this.isSearching() ? (this.search?.entries ?? []) : this.entries;
  }

  // Name search runs below the shown folder. The short delay turns a burst of keystrokes into one search.
  startSearch(cx, delay = 300) {
    const seq = ++this.searchSeq;
    const query = this.query;
    const dir = this.dir;
    if (query.trim() === "" || this.remote || !dir) {
      this.search = null;
      return;
    }
    this.search = { query, entries: [], truncated: false, error: null, loading: true };
    const run = (cx) => {
      if (seq !== this.searchSeq) return;
      cx.spawn(async (cx) => {
        const result = await searchNames(io, dir, query, { showHidden: showHidden() });
        if (seq !== this.searchSeq) return;
        this.search = {
          query,
          entries: result.ok ? result.entries : [],
          truncated: result.ok && result.truncated,
          error: result.ok ? null : result.reason,
          loading: false,
        };
        this.sync(cx);
        cx.notify();
      });
    };
    if (delay > 0) cx.timer.after(delay, run);
    else run(cx);
  }

  clearSearch() {
    this.query = "";
    this.searchSeq += 1;
    this.search = null;
    this.filter?.set_value("");
  }

  searchStatus(visible) {
    if (!this.search || this.search.loading) return "Searching…";
    if (this.search.error) return this.search.error;
    if (visible.length === 0) return "No matches in this folder or its subfolders.";
    if (this.search.truncated) return "Too many matches to show. Type more of the name to narrow it.";
    return null;
  }

  visible() {
    if (this.isSearching()) return this.search?.entries ?? [];
    return filterEntries(this.entries, this.query).slice()
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  }

  order() {
    return this.visible().map((e) => e.path);
  }

  selectedEntries() {
    return this.listedEntries().filter((e) => this.sel.selected.includes(e.path));
  }

  // Focus handles are created here, in callbacks, never in render. Keeping one per
  // visible control means a poll that leaves the listing unchanged keeps keyboard focus.
  sync(cx) {
    if (!this.dir) return;
    const order = this.order();
    this.sel = prune(this.sel, order);
    const ids = [
      "up", "hidden",
      ...crumbs(this.root, this.dir).map((c) => `crumb:${c.path}`),
      ...order.map((p) => `row:${p}`),
    ];
    this.handles = new Map(ids.map((id) => [id, this.handles.get(id) ?? cx.focus_handle()]));
  }

  activatable(el, id, run) {
    let next = el.on_click((_e, cx) => run(cx));
    const handle = this.handles.get(id);
    if (handle) {
      next = next.track_focus(handle).tab_stop(true).on_key_down((e, cx) => {
        if (e.key === "enter" || e.key === "space") run(cx);
      });
    }
    return next;
  }

  select(path, modifiers) {
    this.sel = pick(this.sel, this.order(), path, { shift: modifiers.shift, primary: primaryDown(modifiers, isMac()) });
    this.handles.get(`row:${path}`)?.focus();
  }

  step(delta, extend) {
    this.sel = move(this.sel, this.order(), delta, extend);
    this.handles.get(`row:${this.sel.cursor}`)?.focus();
  }

  keyDown(e, cx) {
    const primary = primaryDown(e.modifiers, isMac());
    if (e.key === "escape") {
      if (!this.closeOverlays()) return;
    } else if (this.renaming) {
      return;
    } else if (e.key === "up" || e.key === "down") this.step(e.key === "up" ? -1 : 1, e.modifiers.shift);
    else if (e.key === "enter") {
      const entry = this.visible().find((x) => x.path === this.sel.cursor);
      if (entry?.isDir) this.enter(entry.path, cx);
    } else if (primary && e.key === "a") this.sel = selectAll(this.order());
    else if (primary && e.key === "c") this.copySelected(cx);
    else if (primary && e.key === "v") this.paste(cx);
    else if ((e.key === "delete" || e.key === "backspace") && !primary) {
      const paths = this.selectedEntries().map((x) => x.path);
      if (paths.length === 0) return;
      this.confirmTrash = paths;
    } else return;
    cx.notify();
  }

  // Closes the open menu, the Trash confirmation and an inline rename. Returns whether anything was open.
  closeOverlays() {
    const was = Boolean(this.menu || this.confirmTrash || this.renaming);
    this.menu = null;
    this.confirmTrash = null;
    this.releaseRename();
    return was;
  }

  releaseRename() {
    this.renameInput?.release?.();
    this.renameInput = null;
    this.renaming = null;
  }

  copySelected(cx) {
    const selected = this.selectedEntries();
    if (selected.length === 0) return;
    if (!isMac()) {
      notify({ title: "Explorer", body: "Copying is available on macOS only.", level: "warning" });
      return;
    }
    const { kind, paths } = copyPlan(selected);
    cx.spawn(async () => {
      try {
        const script = kind === "text" ? COPY_TEXT : COPY_FILES;
        const r = await exec("osascript", ["-l", "JavaScript", "-e", script, "--", ...paths], { on: undefined, timeout: 10000 });
        if (r.code !== 0 || JSON.parse(r.stdout).ok !== true) throw new Error(r.stderr || "clipboard write failed");
        const body = kind === "text" ? `Copied ${plural(paths.length, "path", "paths")} to the clipboard.` : `Copied ${plural(paths.length, "item", "items")} to the clipboard.`;
        notify({ title: "Explorer", body, level: "success", timeout: 3000 });
      } catch {
        notify({ title: "Explorer", body: "Could not copy to the clipboard.", level: "error" });
      }
    });
  }

  paste(cx) {
    if (this.remote || !this.dir) return;
    if (this.isSearching()) {
      notify({ title: "Explorer", body: "Clear the filter to paste into this folder.", level: "warning" });
      return;
    }
    if (!isMac()) {
      notify({ title: "Explorer", body: "Pasting is available on macOS only.", level: "warning" });
      return;
    }
    const dir = this.dir, names = this.entries.map((e) => e.name);
    cx.spawn(async (cx) => {
      try {
        if (!(await folderIsPlain(dir))) throw new Error("this folder is a link or no longer exists");
        const r = await exec("osascript", ["-l", "JavaScript", "-e", READ_FILES], { on: undefined, timeout: 10000 });
        if (r.code !== 0) throw new Error(r.stderr || "clipboard read failed");
        const sources = JSON.parse(r.stdout);
        if (sources.length === 0) {
          notify({ title: "Explorer", body: "Nothing to paste. Copy files first.", level: "warning" });
          return;
        }
        const { plan, skipped } = pastePlan(sources, dir, names);
        const taken = new Set(names.map((n) => n.toLowerCase()));
        let pasted = 0;
        let linked = 0;
        for (const item of plan) {
          // Symbolic links would carry their targets (for example ~/.ssh) into this folder.
          const link = await exec("find", [item.src, "-type", "l", "-print", "-quit"], { on: undefined, timeout: 60000 });
          if (link.code !== 0) throw new Error(link.stderr || `could not check ${item.name}`);
          if (link.stdout.trim() !== "") {
            linked += 1;
            continue;
          }
          const base = item.src.slice(item.src.lastIndexOf("/") + 1);
          const name = await freeName(dir, base, taken);
          const c = await exec("cp", copyArgs(item.src, `${dir}/${name}`), { on: undefined, timeout: 120000 });
          if (c.code !== 0) throw new Error(c.stderr || `could not copy ${name}`);
          pasted += 1;
        }
        notify({ title: "Explorer", body: `Pasted ${plural(pasted, "item", "items")}.`, level: "success", timeout: 3000 });
        const left = skipped.length + linked;
        if (left > 0) notify({ title: "Explorer", body: `Skipped ${plural(left, "item", "items")}: unsafe names, symbolic links, or folders that cannot go here.`, level: "warning" });
      } catch (error) {
        notify({ title: "Explorer", body: `Could not paste: ${String(error?.message ?? error).slice(0, 120)}`, level: "error" });
      } finally {
        this.load(cx);
        cx.notify();
      }
    });
  }

  openMenu(path, at, cx) {
    if (this.remote) return;
    this.releaseRename();
    this.confirmTrash = null;
    if (path !== null && !this.sel.selected.includes(path)) this.select(path, {});
    this.menu = { path, x: at.x, y: at.y };
    cx.notify();
  }

  runMenu(id, cx) {
    const menu = this.menu;
    this.menu = null;
    const selected = this.selectedEntries();
    if (id === "paste") this.paste(cx);
    else if (id === "copy" || id === "copy-path") this.copySelected(cx);
    else if (id === "rename" && selected.length === 1) this.startRename(selected[0], cx);
    else if (id === "terminal") this.openTerminal(menu?.path === null ? this.dir : selected[0]?.path, cx);
    else if (id === "trash" && selected.length > 0) this.confirmTrash = selected.map((e) => e.path);
    cx.notify();
  }

  openTerminal(folder, cx) {
    if (!folder) return;
    try {
      run("tab.new", { folder });
    } catch (error) {
      notify({ title: "Explorer", body: `Could not open a terminal: ${String(error?.message ?? error).slice(0, 120)}`, level: "error" });
    }
    cx.notify();
  }

  startRename(entry, cx) {
    this.releaseRename();
    this.renaming = entry.path;
    this.renameInput = InputState.new({ value: entry.name });
    this.renameInput.on("submit", (_e, cx) => this.commitRename(cx));
    this.renameInput.focus();
    cx.notify();
  }

  commitRename(cx) {
    if (this.renamePending) return;
    const path = this.renaming;
    const entry = this.entries.find((e) => e.path === path);
    if (!entry || !this.renameInput) return this.cancelRename(cx);
    const check = validateName(this.renameInput.value(), entry.name, this.entries.map((e) => e.name));
    if (!check.ok) {
      notify({ title: "Explorer", body: check.reason, level: "warning" });
      return;
    }
    if (check.name === entry.name) return this.cancelRename(cx);
    const dir = this.dir;
    const caseOnly = check.name.toLowerCase() === entry.name.toLowerCase();
    this.renamePending = true;
    cx.spawn(async (cx) => {
      try {
        if (!(await folderIsPlain(dir))) throw new Error("this folder is a link or no longer exists");
        if (!caseOnly && (await pathExists(`${dir}/${check.name}`))) throw new Error("an item with that name already exists");
        const r = await exec("mv", renameArgs(dir, entry.name, check.name), { on: undefined, timeout: 10000 });
        if (r.code !== 0) throw new Error(r.stderr || "rename failed");
        if (!caseOnly && (await pathExists(`${dir}/${entry.name}`))) throw new Error("the item was not renamed");
        if (this.renaming === path) this.releaseRename();
      } catch (error) {
        notify({ title: "Explorer", body: `Could not rename: ${String(error?.message ?? error).slice(0, 120)}`, level: "error" });
      } finally {
        this.renamePending = false;
      }
      this.load(cx);
      cx.notify();
    });
  }

  cancelRename(cx) {
    this.releaseRename();
    cx.notify();
  }

  trashConfirmed(cx) {
    const paths = this.confirmTrash;
    this.confirmTrash = null;
    if (!paths || paths.length === 0) return;
    if (!isMac()) {
      notify({ title: "Explorer", body: "Move to Trash is available on macOS only.", level: "warning" });
      return;
    }
    const dir = this.dir;
    cx.spawn(async (cx) => {
      try {
        if (!(await folderIsPlain(dir))) throw new Error("this folder is a link or no longer exists");
        const r = await exec("osascript", ["-l", "JavaScript", "-e", TRASH_FILES, "--", ...paths], { on: undefined, timeout: 60000 });
        if (r.code !== 0) throw new Error(r.stderr || "move to Trash failed");
        notify({ title: "Explorer", body: `Moved ${plural(paths.length, "item", "items")} to the Trash.`, level: "success", timeout: 3000 });
      } catch (error) {
        notify({ title: "Explorer", body: `Could not move to the Trash: ${String(error?.message ?? error).slice(0, 120)}`, level: "error" });
      }
      this.load(cx);
      cx.notify();
    });
  }

  row(entry, t) {
    const path = entry.path, selected = this.sel.selected.includes(path), handle = this.handles.get(`row:${path}`);
    const renaming = this.renaming === path && this.renameInput;
    let el = h_flex().id(`row-${path}`).h(28).flex_none().px(8).gap(7).items_center().rounded(7).cursor_pointer()
      .border_1().border_color(t.background).focus((s) => s.border_color(t.accent))
      .when(selected, (r) => r.bg(t.selected))
      .when(!selected, (r) => r.hover((s) => s.bg(t.hover)))
      .when(!renaming, (r) => r.drag_paths(dragSet(this.sel, path)))
      .on_mouse_down("left", (e, cx) => {
        const m = e.modifiers ?? {};
        this.pendingCollapse = null;
        if (renaming) return;
        if (entry.isDir && (e.click_count ?? 1) >= 2) {
          this.enter(path, cx);
          cx.notify();
          return;
        }
        if (selected && !m.shift && !m.platform && !m.control) { this.pendingCollapse = path; return; }
        this.select(path, m);
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pendingCollapse !== path) return;
        this.pendingCollapse = null;
        this.select(path, {});
        cx.notify();
      })
      .on_mouse_down("right", (e, cx) => {
        cx.stop_propagation();
        this.openMenu(path, e.local_position ?? { x: 0, y: 0 }, cx);
      })
      .child(entry.isDir
        ? h_flex().id(`open-${path}`).flex_none().w(16).h(24).justify_center().cursor_pointer()
          .on_mouse_down("left", (_e, cx) => {
            cx.stop_propagation();
            this.enter(path, cx);
            cx.notify();
          })
          .child(svg("mods/explorer/icons/chevron-right.svg").size(12).text_color(t.dim))
        : div().w(16).flex_none())
      .child(svg(`mods/explorer/icons/${entry.isDir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted));
    if (renaming) {
      el = el.child(div().flex_1().min_w(0)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
        .on_key_down((e, cx) => {
          if (e.key === "escape") this.cancelRename(cx);
        })
        .child(Input.new(this.renameInput).h(24).px(6).rounded(5).bg(t.raised).border_1().border_color(t.accent)));
    } else {
      el = el.child(div().flex_1().min_w(0).truncate().child(entry.name));
      if (entry.rel) el = el.child(div().flex_none().max_w(180).truncate().text_size(11).text_color(t.dim).child(entry.rel));
    }
    el = el.when(!entry.isDir && !renaming, (r) => r.child(div().flex_none().text_size(11).text_color(t.dim).child(formatSize(entry.size))));
    if (handle) el = el.track_focus(handle).tab_stop(true);
    return el;
  }

  menuView(items, at, t) {
    return v_flex().id("explorer-menu").absolute().left(at.x).top(at.y).w(176).p(4).gap(1).rounded(8)
      .border_1().border_color(t.border).bg(t.popover)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
      .children(items.map((item) => h_flex().id(`menu-${item.id}`).h(26).px(8).rounded(6).items_center().cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => {
          cx.stop_propagation();
          this.runMenu(item.id, cx);
        })
        .child(item.label)));
  }

  trashDialog(t) {
    const count = this.confirmTrash.length;
    const button = (id, label, onClick, color) => h_flex().id(id).h(26).px(10).rounded(7).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover)).text_color(color)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(label);
    return v_flex().id("explorer-confirm").absolute().left(0).top(0).w_full().h_full().items_center().justify_center()
      .child(v_flex().w(240).p(14).gap(10).rounded(10).border_1().border_color(t.border).bg(t.popover)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_mouse_down("right", (_e, cx) => cx.stop_propagation())
        .child(div().font_semibold().child(`Move ${plural(count, "item", "items")} to the Trash?`))
        .child(div().text_size(12).text_color(t.dim).child("You can put them back from the Trash."))
        .child(h_flex().gap(8).justify_end()
          .child(button("confirm-cancel", "Cancel", (cx) => { this.confirmTrash = null; cx.notify(); }, t.foreground))
          .child(button("confirm-trash", "Move to Trash", (cx) => this.trashConfirmed(cx), t.ansi1))));
  }

  render(cx) {
    const { root, remote } = shownFolder();
    if (root !== this.root || remote !== this.remote) this.followSpace(root, remote, cx);
    const t = theme();
    const visible = this.visible();
    const parent = parentOf(this.dir);
    const trail = this.root && this.dir ? crumbs(this.root, this.dir) : [];
    const hidden = showHidden();
    const status = this.remote ? "Explorer shows folders on this computer only."
      : this.isSearching() ? this.searchStatus(visible)
      : this.error ? this.error
      : !this.loaded ? "Loading…"
      : this.entries.length === 0 ? "This folder is empty."
      : visible.length === 0 ? "No entries match the filter."
      : null;

    const upEnabled = parent !== null && parent !== undefined;
    let up = h_flex().id("explorer-up").flex_none().h(26).px(8).rounded(7).items_center()
      .text_color(upEnabled ? t.foreground : t.dim).child("Up");
    if (upEnabled) up = this.activatable(up.cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)), "up", (cx) => this.enter(parent, cx));

    const emptyMenuOpen = this.menu && this.menu.path === null;
    // Rows are 28px tall with a 1px gap. The menu is drawn by the list so it sits above every row.
    const rowIndex = this.menu && this.menu.path !== null ? visible.findIndex((e) => e.path === this.menu.path) : -1;
    const rowMenu = rowIndex >= 0
      ? this.menuView(entryMenu(this.selectedEntries(), { searching: this.isSearching() }), { x: 6 + this.menu.x, y: rowIndex * 29 + this.menu.y }, t)
      : null;
    return v_flex().id("explorer").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13).bg(t.background)
      .on_mouse_down("left", (_e, cx) => { if (this.closeOverlays()) cx.notify(); })
      .on_mouse_down("right", (_e, cx) => { if (this.closeOverlays()) cx.notify(); })
      .child(div().flex_none().px(12).pt(10).pb(6).text_size(12).text_color(t.dim)
        .child("Drag files into an agent's chat to paste their paths."))
      .child(h_flex().flex_none().px(12).pb(6).gap(6).items_center()
        .child(up)
        .child(h_flex().id("explorer-crumbs").flex_1().min_w(0).gap(2).items_center().overflow_x_scrollbar()
          .children(trail.flatMap((c, i) => [
            ...(i ? [div().flex_none().text_color(t.dim).child("/")] : []),
            this.activatable(h_flex().id(`crumb-${c.path}`).flex_none().h(26).px(5).rounded(6).items_center().cursor_pointer()
              .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(c.label),
            `crumb:${c.path}`, (cx) => this.enter(c.path, cx)),
          ])))
        .child(this.activatable(h_flex().id("explorer-hidden").flex_none().h(26).px(8).rounded(7).items_center().cursor_pointer()
          .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(`Show hidden: ${hidden ? "on" : "off"}`),
        "hidden", (cx) => this.toggleHidden(cx))))
      .when(Boolean(this.filter), (el) => el.child(v_flex().flex_none().px(12).pb(8)
        .child(Input.new(this.filter).h(30).px(9).rounded(7).bg(t.raised).border_1().border_color(t.border))))
      .when(Boolean(status), (el) => el.child(div().flex_none().px(14).pb(6).text_size(12)
        .text_color(this.error ? t.ansi1 : t.dim).child(status)))
      .child(v_flex().id("explorer-list").relative().flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6).gap(1)
        .on_key_down((e, cx) => this.keyDown(e, cx))
        .on_mouse_down("right", (e, cx) => {
          cx.stop_propagation();
          this.openMenu(null, e.local_position ?? { x: 0, y: 0 }, cx);
        })
        .children(visible.map((e) => this.row(e, t)))
        .when(Boolean(rowMenu), (el) => el.child(rowMenu))
        .when(Boolean(emptyMenuOpen), (el) => el.child(this.menuView(emptyMenu({ searching: this.isSearching() }), this.menu, t))))
      .when(this.truncated, (el) => el.child(div().flex_none().px(14).pb(8).text_size(11).text_color(t.dim)
        .child("Truncated: showing the first 2000 entries.")))
      .when(Boolean(this.confirmTrash), (el) => el.child(this.trashDialog(t)));
  }
}
