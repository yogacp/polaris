// Vault panel: folders, notes and search on the left; tabbed notes on the right, read or edited.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, TextView, InputState, Input, ScrollHandle, EditorState, Editor } from "gpui-base";
import { exec, readTextFile, writeTextFile, home, appHome, theme, window as herdrWindow, checking, watchFolder, settings, shared, setShared, props, openOverlay, closeOverlay } from "herdr";
import { exists, writeFile } from "fs/promises";
import { scanVault, buildTree, resolveNote, readNote, isHiddenOnlyChange, errorDetail, folderRels, MAX_BYTES } from "./vault.js";
import { DEFAULT_LAYOUT, GRIP, TREE_SHARE, clampSidebar, clampTree, keyDelta, readLayout, treeHeight } from "./layout.js";
import { openTab, closeTab, pruneTabs } from "./tabs.js";
import { CONTENT_MIN, DEBOUNCE_MS, RESULT_CAP, TIMEOUT_MS, contentQuery, filterNames, grepArgs, isLatest, normalizeQuery, parseGrepOutput, shouldSearch } from "./search.js";
import { SAVE_DEBOUNCE_MS, canEdit, classifyFailure, fitsCap, saveLabel, shouldSave } from "./edit.js";
import { splitMermaid } from "./mermaid-blocks.js";
import { MARKUP, mermaidRange, wrapSelection } from "./markdown-edit.js";
import { diagramKey, renderDiagram } from "./mermaid.js";
import { OBSIDIAN_APP, OBSIDIAN_URL, VAULT_LABEL, VAULT_RELATIVE, setupSteps } from "./setup.js";

const FALLBACK_MS = 60000;
const LAYOUT_KEY = "vault.layout";
const TREE_FALLBACK = `${Math.round(TREE_SHARE * 100)}%`;
const ROW = 30;
const TOOL = 26;
const PAD = 8;
const GAP = 8;
// The panel's radius (16) minus its padding (10, from the layout), so the inner corners nest.
const RADIUS = 6;
const BOX_FONT = 13;
const BOX_LINE = 20;
const BOX_CHAR = 8;
const DOC_KEY = "vault.fullscreenDoc";
const DOC_WIDTH = 720;
const ICONS = "mods/polaris-obsidian-vault/icons";
const SEARCH_H = ROW;
const TREE_HEAD_H = ROW;
const NOTE_ERRORS = {
  "outside-vault": "This path is outside the vault.",
  "not-found": "This note no longer exists.",
  "not-markdown": "Only Markdown notes can be shown.",
  unreadable: "This note could not be read.",
};
const io = { run: exec, readText: (file) => readTextFile(file), exists, write: (file, text) => writeFile(file, text) };

const pad = (n) => String(n).padStart(2, "0");
const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const megabytes = (bytes) => (Math.round((bytes / 1024 / 1024) * 10) / 10).toFixed(1);

export default class ObsidianVault extends View {
  init(_props, cx) {
    if (props()?.diagram) {
      this.pinchScale = 1;
      return;
    }
    this.vault = `${home()}/${VAULT_RELATIVE}`;
    this.state = "loading";
    this.message = "";
    this.tree = [];
    this.notes = {};
    this.signature = "";
    this.folder = "";
    this.expanded = new Set();
    this.selected = null;
    this.content = null;
    this.loadToken = 0;
    this.busy = false;
    this.pending = false;
    this.watch = null;
    this.layout = readLayout(shared(LAYOUT_KEY));
    this.hot = null;
    this.drag = null;
    this.panelWidth = 0;
    this.columnHeight = 0;
    this.focus = { x: cx.focus_handle(), y: cx.focus_handle() };
    this.search = InputState.new({ placeholder: "Search notes" });
    this.search.on("change", (_e, cx) => this.typed(cx));
    this.query = "";
    this.found = null;
    this.searchSeq = 0;
    this.pendingSearch = null;
    this.bodyScroll = ScrollHandle.new();
    this.mode = "read";
    this.showSource = false;
    this.codeBox = null;
    this.draft = null;
    this.editNotice = null;
    this.diagrams = new Map();
    this.obsidianInstalled = false;
    this.toolDir = `${home()}/Library/Application Support/herdr-obsidian-vault/mermaid-tool`;
    if (checking()) return;
    if (props()?.doc) {
      this.docRel = props().doc;
      cx.spawn((cx) => this.openNote({ rel: this.docRel, mtimeMs: 0 }, cx));
      return;
    }
    setShared(DOC_KEY, null);
    cx.spawn((cx) => this.refresh(cx));
    this.watchVault(cx);
    cx.timer.every(FALLBACK_MS, (cx) => {
      if (!herdrWindow()?.visible) return;
      cx.spawn((cx) => this.refresh(cx));
      this.watchVault(cx);
    });
  }

  async close(cx) {
    this.stopWatch();
    this.cancelPending();
    if (this.draft) await this.saveDraft(this.draft, cx);
    if (this.docRel) setShared(DOC_KEY, null);
  }

  watchVault(cx) {
    cx.spawn(async (cx) => {
      if (this.watch) return;
      const watch = watchFolder(this.vault);
      this.watch = watch;
      let changed;
      try {
        changed = await watch;
      } catch (err) {
        console.log(`vault watch stopped: ${err.message ?? err}`);
        if (this.watch === watch) this.watch = null;
        return;
      }
      const current = this.watch === watch;
      if (current) this.watch = null;
      if (!isHiddenOnlyChange(this.vault, changed)) await this.refresh(cx);
      if (current) this.watchVault(cx);
    });
  }

  stopWatch() {
    const watch = this.watch;
    this.watch = null;
    watch?.cancel();
  }

  async refresh(cx) {
    if (this.busy) {
      this.pending = true;
      return;
    }
    this.busy = true;
    try {
      const scan = await scanVault(io, this.vault);
      const signature = JSON.stringify(scan);
      if (this.state === "ready" && signature === this.signature) return;
      this.signature = signature;
      this.state = "ready";
      this.message = "";
      this.tree = buildTree(scan.dirs);
      this.notes = scan.notes;
      if (!Object.hasOwn(this.notes, this.folder)) this.folder = "";
      const pruned = pruneTabs(this.layout.tabs, this.layout.active, this.knownRels());
      if (pruned.tabs.length !== this.layout.tabs.length || pruned.active !== this.layout.active) {
        this.layout.tabs = pruned.tabs;
        this.layout.active = pruned.active;
        this.save();
      }
      const wanted = this.selected ?? this.layout.active;
      const entry = wanted ? this.findNote(wanted) : null;
      if (!entry) {
        this.clearContent();
      } else if (this.content?.mtimeMs !== entry.mtimeMs) {
        cx.spawn((cx) => this.openNote(entry, cx));
      }
      cx.notify();
    } catch (err) {
      const missing = err.code === "ENOENT";
      const code = err.code ?? "unknown";
      const detail = errorDetail(err);
      const next = missing ? "missing" : `error:${code}:${detail}`;
      if (this.signature === next) return;
      this.signature = next;
      if (missing) this.obsidianInstalled = await io.exists(OBSIDIAN_APP);
      this.state = missing ? "missing" : "error";
      this.message = missing ? `No vault at ${VAULT_LABEL}.` : `The vault could not be read (${code}): ${detail}`;
      this.tree = [];
      this.notes = {};
      this.clearContent();
      cx.notify();
    } finally {
      this.busy = false;
      if (this.pending) {
        this.pending = false;
        cx.spawn((cx) => this.refresh(cx));
      }
    }
  }

  findNote(rel) {
    return Object.values(this.notes).flat().find((note) => note.rel === rel) ?? null;
  }

  async openNote(entry, cx) {
    const token = ++this.loadToken;
    if (this.content?.rel !== entry.rel) {
      this.mode = "read";
      this.showSource = false;
      this.dropBox();
    }
    this.selected = entry.rel;
    this.content = { rel: entry.rel, mtimeMs: entry.mtimeMs, status: "loading" };
    cx.notify();
    const content = await this.readContent(entry);
    if (token !== this.loadToken) return;
    this.content = content;
    if (content.status === "ok") {
      for (const segment of splitMermaid(content.text)) {
        if (segment.type === "mermaid") cx.spawn((cx) => this.drawDiagram(segment.code, cx));
      }
    }
    cx.notify();
  }

  async drawDiagram(code, cx) {
    const key = diagramKey(code);
    const status = this.diagrams.get(key)?.status;
    if (status === "loading" || status === "ready") return;
    this.diagrams.set(key, { status: "loading" });
    cx.notify();
    try {
      const { rel, width } = await renderDiagram(io, { code, appRoot: appHome(), toolDir: this.toolDir });
      this.diagrams.set(key, { status: "ready", rel, width });
    } catch (err) {
      this.diagrams.set(key, { status: "error", message: `Diagram could not be drawn: ${err.message}` });
    }
    cx.notify();
  }

  async createVault(cx) {
    const result = await io.run("mkdir", ["-p", this.vault]);
    if (result.code !== 0) {
      this.message = `The vault folder could not be created: ${(result.stderr || "").trim()}`;
      cx.notify();
      return;
    }
    await this.refresh(cx);
  }

  async readContent(entry) {
    const base = { rel: entry.rel, mtimeMs: entry.mtimeMs };
    const resolved = await resolveNote(io, this.vault, entry.rel);
    if (resolved.error) return { ...base, status: "error", message: NOTE_ERRORS[resolved.error] };
    try {
      const read = await readNote(io, resolved.path);
      if (read.status === "too-large") return { ...base, status: "too-large", size: read.size };
      if (read.status === "missing") return { ...base, status: "error", message: NOTE_ERRORS["not-found"] };
      return { ...base, status: "ok", text: read.text };
    } catch (err) {
      return { ...base, status: "error", message: `${NOTE_ERRORS.unreadable} (${err.code ?? "unknown"}): ${errorDetail(err)}` };
    }
  }

  selectFolder(node, cx) {
    this.folder = node.rel;
    if (node.children.length && this.expanded.has(node.rel)) this.expanded.delete(node.rel);
    else if (node.children.length) this.expanded.add(node.rel);
    cx.notify();
  }

  zoom() {
    const zoom = Number(settings().zoom);
    return zoom > 0 ? zoom : 1;
  }

  sidebarPx() {
    return this.panelWidth ? clampSidebar(this.layout.sidebar, this.panelWidth) : this.layout.sidebar;
  }

  paneHeight() {
    return this.columnHeight ? this.columnHeight - SEARCH_H - TREE_HEAD_H : 0;
  }

  treePx() {
    return this.columnHeight ? treeHeight(this.layout.tree, this.paneHeight()) : this.layout.tree;
  }

  pointer(axis, e) {
    return (axis === "x" ? e.position.x : e.position.y) / this.zoom();
  }

  measure(key, px, cx) {
    const value = px / this.zoom();
    if (value === this[key]) return;
    this[key] = value;
    cx.notify();
  }

  startDrag(axis, e, cx) {
    if (axis === "x" ? !this.panelWidth : !this.paneHeight()) return;
    this.drag = {
      axis,
      at: this.pointer(axis, e),
      base: axis === "x" ? this.sidebarPx() : this.treePx(),
      from: { ...this.layout },
    };
    cx.notify();
  }

  moveDrag(e, cx) {
    const drag = this.drag;
    if (!drag) return;
    if (e.pressed_button !== "left") return this.endDrag(cx);
    const next = drag.base + this.pointer(drag.axis, e) - drag.at;
    if (drag.axis === "x") this.layout.sidebar = clampSidebar(next, this.panelWidth);
    else this.layout.tree = clampTree(next, this.paneHeight());
    cx.notify();
  }

  endDrag(cx) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (drag.from.sidebar !== this.layout.sidebar || drag.from.tree !== this.layout.tree) this.save();
    cx.notify();
  }

  nudge(axis, key, cx) {
    const delta = keyDelta(axis, key);
    if (!delta) return;
    if (axis === "x") {
      if (!this.panelWidth) return;
      this.layout.sidebar = clampSidebar(this.sidebarPx() + delta, this.panelWidth);
    } else {
      if (!this.paneHeight()) return;
      this.layout.tree = clampTree(this.treePx() + delta, this.paneHeight());
    }
    this.save();
    cx.notify();
  }

  reset(axis, cx) {
    if (axis === "x") this.layout.sidebar = DEFAULT_LAYOUT.sidebar;
    else this.layout.tree = DEFAULT_LAYOUT.tree;
    this.save();
    cx.notify();
  }

  save() {
    setShared(LAYOUT_KEY, { ...this.layout });
  }

  cancelPending() {
    this.pendingSearch?.cancel();
    this.pendingSearch = null;
  }

  typed(cx) {
    const query = normalizeQuery(this.search.value());
    if (query === this.query) return;
    this.query = query;
    this.searchSeq++;
    this.cancelPending();
    if (shouldSearch(query, this.found?.query)) {
      const seq = this.searchSeq;
      this.pendingSearch = cx.timer.after(DEBOUNCE_MS, (cx) => cx.spawn((cx) => this.runContent(query, seq, cx)));
    } else if (!contentQuery(query)) {
      this.found = null;
    }
    cx.notify();
  }

  knownRels() {
    return new Set(this.docRel ? [this.docRel] : Object.values(this.notes).flat().map((note) => note.rel));
  }

  async runContent(query, seq, cx) {
    if (!isLatest(seq, this.searchSeq)) return;
    let next;
    try {
      const result = await exec("grep", grepArgs(query, this.vault), { timeout: TIMEOUT_MS });
      if (result.code === 1) next = { query, hits: [], capped: false };
      else if (result.code === 0) next = { query, ...parseGrepOutput(result.stdout, this.vault, this.knownRels()) };
      else throw new Error(result.stderr?.trim() || `grep exited with ${result.code}`);
    } catch (err) {
      next = { query, error: `Search failed: ${errorDetail(err)}` };
    }
    if (!isLatest(seq, this.searchSeq)) return;
    this.found = next;
    cx.notify();
  }

  openHit(rel, cx) {
    const entry = this.findNote(rel);
    if (!entry) return;
    this.bodyScroll.scroll_to_item(0);
    this.openEntry(entry, cx);
  }

  openEntry(entry, cx) {
    cx.spawn(async (cx) => {
      if (!(await this.leaveDraft(entry.rel, cx))) return;
      const next = openTab(this.layout.tabs, this.layout.active, entry.rel);
      this.layout.tabs = next.tabs;
      this.layout.active = next.active;
      this.save();
      await this.openNote(entry, cx);
    });
  }

  closeTabAt(rel, cx) {
    cx.spawn(async (cx) => {
      const before = this.layout.active;
      const next = closeTab(this.layout.tabs, before, rel);
      if (!(await this.leaveDraft(next.active, cx))) return;
      this.layout.tabs = next.tabs;
      this.layout.active = next.active;
      this.save();
      const entry = next.active ? this.findNote(next.active) : null;
      if (entry && next.active !== before) await this.openNote(entry, cx);
      else if (!entry) this.clearContent();
      cx.notify();
    });
  }

  clearContent() {
    this.selected = null;
    this.content = null;
    this.draft = null;
    this.loadToken++;
  }

  // Saves the open draft before another note takes its place. Returns false when it could not be saved.
  async leaveDraft(nextRel, cx) {
    const draft = this.draft;
    if (!draft || draft.rel === nextRel) return true;
    if (!(await this.saveDraft(draft, cx))) return false;
    this.draft = null;
    this.mode = "read";
    return true;
  }

  isEditing() {
    return this.mode === "edit" && !!this.draft && this.content?.rel === this.draft.rel;
  }

  async fileType(rel) {
    const result = await io.run("stat", ["-f", "%HT", `${this.vault}/${rel}`]);
    return result.code === 0 ? result.stdout.trim() : "";
  }

  async setMode(mode, cx) {
    this.editNotice = null;
    if (mode === "read") {
      if (this.draft && !(await this.saveDraft(this.draft, cx))) return;
      this.mode = "read";
      this.dropBox();
      cx.notify();
      return;
    }
    if (!this.docRel && shared(DOC_KEY) && shared(DOC_KEY) === this.content?.rel) {
      this.editNotice = "Editing is open in the fullscreen view.";
      cx.notify();
      return;
    }
    if (this.docStale) {
      this.docStale = false;
      const entry = this.findNote(this.content?.rel);
      if (entry) await this.openNote(entry, cx);
    }
    const content = this.content;
    if (!content || content.status !== "ok") {
      this.editNotice = "Only an open, readable note can be edited.";
      cx.notify();
      return;
    }
    if (!canEdit(content.rel, this.knownRels(), await this.fileType(content.rel))) {
      this.editNotice = "This note cannot be edited.";
      cx.notify();
      return;
    }
    if (!this.draft || this.draft.rel !== content.rel) {
      if (this.draft && !(await this.saveDraft(this.draft, cx))) return;
      this.draft = this.newDraft(content);
    }
    this.mode = "edit";
    const state = this.draft.state;
    cx.notify();
    cx.timer.after(100, () => state.focus());
  }

  newDraft(content) {
    const draft = { rel: content.rel, savedText: content.text, savedAt: null, status: "saved", timer: null, state: null };
    draft.state = EditorState.new({ language: "markdown", value: content.text });
    draft.state.set_soft_wrap(true);
    draft.state.on("change", (_e, cx) => this.edited(draft, cx));
    return draft;
  }

  edited(draft, cx) {
    if (this.draft !== draft) return;
    draft.timer?.cancel();
    draft.timer = null;
    if (shouldSave(draft.state.value(), draft.savedText)) {
      draft.status = "dirty";
      draft.timer = cx.timer.after(SAVE_DEBOUNCE_MS, (cx) => cx.spawn((cx) => this.saveDraft(draft, cx)));
    } else {
      draft.status = "saved";
    }
    cx.notify();
  }

  // Writes the draft with the last-saved text as the expected value; a file that changed on disk is never overwritten.
  // Returns true when the draft is on disk.
  async saveDraft(draft, cx) {
    draft.timer?.cancel();
    draft.timer = null;
    const text = draft.state.value();
    if (!shouldSave(text, draft.savedText)) {
      draft.status = "saved";
    } else if (!fitsCap(text)) {
      draft.status = "too-large";
    } else {
      draft.status = "saving";
      cx.notify();
      try {
        await writeTextFile(`${this.vault}/${draft.rel}`, text, draft.savedText);
        draft.savedText = text;
        draft.savedAt = Date.now();
        draft.status = shouldSave(draft.state.value(), draft.savedText) ? "dirty" : "saved";
        if (this.content?.rel === draft.rel && this.content.status === "ok") this.content = { ...this.content, text };
      } catch (err) {
        const disk = await readTextFile(`${this.vault}/${draft.rel}`).catch(() => null);
        draft.status = classifyFailure(disk, draft.savedText);
      }
    }
    cx.notify();
    return draft.status === "saved";
  }

  async reloadDraft(cx) {
    const draft = this.draft;
    if (!draft) return;
    const disk = await readTextFile(`${this.vault}/${draft.rel}`).catch(() => null);
    if (disk === null) {
      draft.status = "failed";
    } else {
      draft.savedText = disk;
      draft.savedAt = Date.now();
      draft.state.set_value(disk);
      draft.status = "saved";
      if (this.content?.rel === draft.rel && this.content.status === "ok") this.content = { ...this.content, text: disk };
    }
    cx.notify();
  }

  statusText() {
    if (this.draft && this.content?.rel === this.draft.rel) return saveLabel(this.draft.status, this.draft.savedAt);
    return this.editNotice ?? "";
  }

  render(cx) {
    const t = theme();
    if (props()?.diagram) return this.fullscreen(props().diagram, t);
    if (props()?.doc) return this.docView(t);
    if (this.state === "missing") return this.setupView(t);
    if (this.state !== "ready") {
      const text = this.state === "loading" ? "Loading the vault." : this.message;
      return v_flex().id("ob-message").size_full().items_center().justify_center().p(16).text_color(t.muted).text_size(13).child(text);
    }
    return h_flex().id("ob-root").size_full().p(PAD).bg(t.background).text_size(13).text_color(t.foreground)
      .on_size_change((size, cx) => this.measure("panelWidth", size.width, cx))
      .on_window_mouse_move((e, cx) => this.moveDrag(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.endDrag(cx))
      .on_key_down((e, cx) => {
        if (e.keystroke === "ctrl-b") this.toggleSidebar(cx);
      })
      .children(this.layout.collapsed ? [this.reader(t)] : [this.sidebar(t), this.divider("x", t), this.reader(t)]);
  }

  toggleSidebar(cx) {
    this.layout.collapsed = !this.layout.collapsed;
    this.save();
    cx.notify();
  }

  treeHead(t) {
    return h_flex().id("ob-tree-head").h(TREE_HEAD_H).flex_none().px(6).gap(10).items_center().justify_end().text_size(11).text_color(t.muted).children([
      div().id("ob-collapse-all").cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          this.expanded = new Set();
          cx.notify();
        })
        .child("Collapse all"),
      div().id("ob-expand-all").cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          this.expanded = new Set(folderRels(this.tree));
          cx.notify();
        })
        .child("Expand all"),
    ]);
  }

  toggleButton(t) {
    const label = this.layout.collapsed ? "Expand sidebar" : "Collapse sidebar";
    return h_flex().id("ob-toggle").size(TOOL).flex_none().items_center().justify_center().rounded(RADIUS).cursor_pointer()
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label)
      .on_click((_e, cx) => this.toggleSidebar(cx))
      .child(svg(`${ICONS}/sidebar.svg`).size(14));
  }

  sidebar(t) {
    return v_flex().id("ob-side").w(this.sidebarPx()).h_full().min_h(0).bg(t.chrome)
      .on_size_change((size, cx) => this.measure("columnHeight", size.height, cx))
      .children([
        this.searchBox(t),
        this.treeHead(t),
        v_flex().id("ob-tree").h(this.treePx() ?? TREE_FALLBACK).flex_none().min_h(0).overflow_y_scrollbar().p(6).children([
          this.folderRow({ rel: "", name: "Vault", children: [] }, 0, t),
          ...this.treeRows(this.tree, 1, t),
        ]),
        this.divider("y", t),
        v_flex().id("ob-notes").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2).children(this.query ? this.searchRows(t) : this.noteRows(t)),
      ]);
  }

  searchBox(t) {
    return h_flex().id("ob-search").h(SEARCH_H).flex_none().items_center().child(
      Input.new(this.search).flex_1().h(TOOL).px(9).rounded(RADIUS).border_1().border_color(t.input).text_size(12.5),
    );
  }

  searchRows(t) {
    const names = filterNames(Object.values(this.notes).flat(), this.query);
    const nameRows = names.length ? names.map((note) => this.noteRow(note, t)) : [this.hint("No note names match.", t)];
    return [this.sectionLabel("Names", t), ...nameRows, this.sectionLabel("Contents", t), ...this.contentRows(t)];
  }

  contentRows(t) {
    const found = this.found;
    if (!contentQuery(this.query)) return [this.hint(`Type ${CONTENT_MIN} or more characters to search inside notes.`, t)];
    if (found?.query !== this.query) return [this.hint("Searching notes.", t)];
    if (found.error) return [div().p(6).text_color(t.blocked).child(found.error)];
    if (!found.hits.length) return [this.hint("No matching lines.", t)];
    const rows = found.hits.map((hit) => this.hitRow(hit, t));
    if (found.capped) rows.push(this.hint(`More than ${RESULT_CAP} matches. Showing the first ${RESULT_CAP}; refine the search for the rest.`, t));
    return rows;
  }

  hitRow(hit, t) {
    return v_flex().id(`ob-hit-${hit.rel}-${hit.line}`).px(8).py(4).rounded(4).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.openHit(hit.rel, cx))
      .child(div().truncate().child(hit.rel))
      .child(div().text_size(11).text_color(t.dim).truncate().child(`${hit.line}: ${hit.text}`));
  }

  sectionLabel(text, t) {
    return div().px(8).pt(8).pb(2).text_size(11).text_color(t.dim).child(text);
  }

  hint(text, t) {
    return div().p(6).text_color(t.dim).child(text);
  }

  divider(axis, t) {
    const vertical = axis === "x";
    const handle = this.focus[axis];
    const lit = this.hot === axis || this.drag?.axis === axis || handle.is_focused();
    const line = vertical ? div().w(1).h_full() : div().h(1).w_full();
    const hit = vertical ? h_flex().w(GRIP).h_full().cursor_col_resize() : v_flex().h(GRIP).w_full().cursor_row_resize();
    return hit.id(`ob-split-${axis}`).flex_none().items_center().justify_center()
      .track_focus(handle).tab_stop(true)
      .accessibility_label(vertical ? "Resize sidebar" : "Resize folders and notes")
      .on_hover((hovered, cx) => {
        this.hot = hovered ? axis : null;
        cx.notify();
      })
      .on_mouse_down("left", (e, cx) => {
        handle.focus();
        if (e.click_count === 2) return this.reset(axis, cx);
        this.startDrag(axis, e, cx);
      })
      .on_key_down((e, cx) => this.nudge(axis, e.key, cx))
      .child(line.bg(lit ? t.accent : t.border));
  }

  treeRows(nodes, depth, t) {
    return nodes.flatMap((node) => {
      const open = this.expanded.has(node.rel);
      const row = this.folderRow(node, depth, t);
      return open ? [row, ...this.treeRows(node.children, depth + 1, t)] : [row];
    });
  }

  folderRow(node, depth, t) {
    const open = this.expanded.has(node.rel);
    const marker = node.children.length ? (open ? "▾" : "▸") : "";
    return h_flex().id(`ob-dir-${node.rel}`).pl(6 + depth * 14).pr(6).py(3).rounded(4).gap(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(this.folder === node.rel, (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.selectFolder(node, cx))
      .child(div().w(10).text_color(t.dim).child(marker))
      .child(div().flex_1().min_w(0).truncate().child(node.name));
  }

  noteRows(t) {
    const notes = this.notes[this.folder] ?? [];
    if (!notes.length) return [div().p(6).text_color(t.dim).child("No notes in this folder.")];
    return notes.map((note) => this.noteRow(note, t));
  }

  noteRow(note, t) {
    return v_flex().id(`ob-note-${note.rel}`).px(8).py(4).rounded(4).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(this.selected === note.rel, (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.openEntry(note, cx))
      .child(div().truncate().child(note.name.slice(0, -3)))
      .child(div().text_size(11).text_color(t.dim).child(stamp(note.mtimeMs)));
  }

  tabStrip(t) {
    return h_flex().id("ob-tabs").h(TOOL).flex_1().min_w(0).px(2).gap(2).items_center().rounded(RADIUS).border(1).border_color(t.border).overflow_x_scrollbar()
      .children(this.layout.tabs.map((rel) => this.tabItem(rel, t)));
  }

  tabItem(rel, t) {
    const entry = this.findNote(rel);
    const name = entry ? entry.name.slice(0, -3) : rel;
    const active = this.layout.active === rel;
    return h_flex().id(`ob-tab-${rel}`).h(TOOL - 4).pl(8).pr(2).gap(6).items_center().flex_none().max_w(200).rounded(RADIUS).cursor_pointer()
      .when(active, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (entry) this.openEntry(entry, cx);
      })
      .child(div().min_w(0).truncate().text_color(active ? t.foreground : t.muted).child(name))
      .child(div().id(`ob-tab-close-${rel}`).w(18).h(18).flex_none().items_center().justify_center().rounded(3).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .accessibility_label(`Close ${name}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.closeTabAt(rel, cx))
        .child("×"));
  }

  modeToggle(t) {
    const segment = (mode, icon, label) => {
      const active = this.mode === mode;
      return h_flex().id(`ob-mode-${mode}`).size(TOOL).flex_none().items_center().justify_center().rounded(RADIUS).cursor_pointer()
        .text_color(active ? t.foreground : t.muted)
        .when(active, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(`${label} mode`)
        .accessibility_label(`${label} mode`)
        .on_click((_e, cx) => cx.spawn((cx) => this.setMode(mode, cx)))
        .child(svg(`${ICONS}/${icon}.svg`).size(14));
    };
    return h_flex().id("ob-mode").flex_none().gap(3).items_center().children([segment("read", "book-open", "Read"), segment("edit", "pencil", "Edit")]);
  }

  reader(t) {
    const rel = this.content?.rel;
    return v_flex().id("ob-reader").flex_1().min_w(0).min_h(0).size_full().children([
      h_flex().id("ob-tab-row").h(ROW).flex_none().items_center().gap(4).children([
        this.toggleButton(t),
        this.layout.tabs.length ? this.tabStrip(t) : div().flex_1(),
      ]),
      h_flex().id("ob-head").h(ROW).flex_none().items_center().gap(6).children([
        div().flex_1().min_w(0).text_size(12).text_color(t.muted).truncate().child(rel ?? ""),
        this.modeToggle(t),
        this.docButton(t),
        this.isEditing() && this.showSource && this.hasMermaid() ? this.sourceButton("ob-source-toggle", this.showSource, t, (cx) => this.toggleSource(cx)) : div(),
        div().id("ob-save").flex_none().text_size(11).text_color(t.dim).child(this.statusText()),
      ]),
      this.isEditing() && this.showSource ? this.editorBody(t) : v_flex().id("ob-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.bodyScroll).px(PAD).pt(GAP).pb(PAD).child(this.body(t)),
    ]);
  }

  hasMermaid() {
    const c = this.content;
    return c?.status === "ok" && splitMermaid(c.text).some((segment) => segment.type === "mermaid");
  }

  sourceButton(id, active, t, onClick) {
    return h_flex().id(id).size(TOOL).flex_none().items_center().justify_center().rounded(RADIUS).cursor_pointer()
      .text_color(active ? t.foreground : t.muted)
      .when(active, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Show Mermaid source")
      .accessibility_label("Show Mermaid source")
      .on_click((_e, cx) => onClick(cx))
      .child("</>");
  }

  toggleSource(cx) {
    this.showSource = !this.showSource;
    this.dropBox();
    cx.notify();
  }

  toggleBox(index, cx) {
    if (this.codeBox?.index === index) this.dropBox();
    else this.openBox(index);
    cx.notify();
  }

  openBox(index) {
    const range = mermaidRange(this.draft.state.value(), index);
    if (!range) return;
    this.dropBox();
    const text = this.draft.state.value();
    const state = EditorState.new({ value: text.slice(range.start, range.end), font_size: BOX_FONT, line_numbers: false });
    state.on("change", (_e, cx) => this.syncBox(cx));
    this.codeBox = { index, state };
  }

  dropBox() {
    this.codeBox?.state.release();
    this.codeBox = null;
  }

  syncBox(cx) {
    const { codeBox: box, draft } = this;
    if (!box || !draft) return;
    const range = mermaidRange(draft.state.value(), box.index);
    if (!range) return;
    const code = box.state.value();
    if (code === draft.state.value().slice(range.start, range.end)) return;
    draft.state.set_selected_range(range);
    draft.state.replace(code);
    this.edited(draft, cx);
  }

  codeBoxView(index, t) {
    const lines = this.codeBox.state.value().split("\n");
    const longest = Math.max(...lines.map((line) => line.length));
    return div().id(`ob-diagram-box-${index}`).p(PAD).border_1().border_color(t.border).rounded(RADIUS).children([
      Editor.new(this.codeBox.state).w(Math.max(120, longest * BOX_CHAR)).h(lines.length * BOX_LINE),
    ]);
  }

  markup(e, cx) {
    const primary = herdrWindow()?.platform === "macos" ? e.modifiers.platform : e.modifiers.control;
    const markers = MARKUP[e.key];
    if (!primary || e.modifiers.shift || e.modifiers.alt || !markers || !this.draft) return;
    cx.stop_propagation();
    const state = this.draft.state;
    const range = state.selected_range();
    const edit = wrapSelection(state.value(), range.start, range.end, markers);
    state.set_selected_range({ start: edit.from, end: edit.to });
    state.replace(edit.insert);
    state.set_selected_range(edit.selection);
  }

  editorBody(t) {
    const draft = this.draft;
    return v_flex().id("ob-editor").flex_1().min_h(0).px(PAD).pt(GAP).pb(PAD).gap(GAP).on_key_down((e, cx) => this.markup(e, cx)).children([
      draft.status === "conflict"
        ? div().id("ob-reload").h(TOOL).px(8).items_center().rounded(RADIUS).cursor_pointer().border_1().border_color(t.input)
          .hover((s) => s.bg(t.hover))
          .accessibility_label("Reload from disk")
          .on_click((_e, cx) => cx.spawn((cx) => this.reloadDraft(cx)))
          .child("Reload from disk")
        : div(),
      Editor.new(draft.state).size_full(),
    ]);
  }

  body(t) {
    const c = this.content;
    if (!c) return div().text_color(t.muted).child("Select a note to read it.");
    if (c.status === "loading") return div().text_color(t.muted).child("Loading the note.");
    if (c.status === "error") return div().text_color(t.blocked).child(c.message);
    if (c.status === "too-large") {
      return div().text_color(t.muted).child(`This note is ${megabytes(c.size)} MB. Notes over ${megabytes(MAX_BYTES)} MB are not shown.`);
    }
    if (!c.text.trim()) return div().text_color(t.muted).child("This note is empty.");
    const segments = splitMermaid(c.text);
    // Links are not followed in this version, so a click on one does nothing.
    if (!segments.some((segment) => segment.type === "mermaid")) {
      return TextView.markdown(`ob-md-${c.rel}`, c.text).selectable(true).raw_html(false).on_link_click(() => {});
    }
    return v_flex().id(`ob-note-${c.rel}`).gap(GAP).children(segments.map((segment, i) => (segment.type === "mermaid"
      ? this.diagram(segment.code, i, t)
      : TextView.markdown(`ob-md-${c.rel}-${i}`, segment.text).selectable(true).raw_html(false).on_link_click(() => {}))));
  }

  diagram(code, index, t) {
    const d = this.diagrams.get(diagramKey(code));
    if (d?.status === "ready") {
      return v_flex().id(`ob-diagram-${index}`).gap(6).children([
        h_flex().justify_end().child(h_flex().id(`ob-diagram-tools-${index}`).h(TOOL).flex_none().items_center().rounded(RADIUS).border_1().border_color(t.border).children([
          ...(this.isEditing() ? [this.sourceButton(`ob-source-toggle-${index}`, this.codeBox?.index === index, t, (cx) => this.toggleBox(index, cx))] : []),
          h_flex().id(`ob-diagram-full-${index}`).size(TOOL).flex_none().items_center().justify_center().rounded(RADIUS).cursor_pointer()
            .text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Fullscreen")
            .accessibility_label("Open diagram fullscreen")
            .on_click(() => {
              openOverlay({ mod: "polaris-obsidian-vault", kind: "dialog", width: 0.9, height: 0.9, props: { diagram: d.rel } });
            })
            .child(svg("mods/preview/icons/maximize.svg").size(14)),
        ])),
        div().id(`ob-diagram-scroll-${index}`).overflow_x_scroll().child(this.codeBox?.index === index ? this.codeBoxView(index, t) : image(d.rel).w(d.width).flex_none()),
      ]);
    }
    if (d?.status === "error") {
      return v_flex().id(`ob-diagram-${index}`).gap(6).children([
        div().text_color(t.blocked).child(d.message),
        TextView.markdown(`ob-diagram-src-${index}`, fenced(code)).selectable(true).raw_html(false),
      ]);
    }
    return div().id(`ob-diagram-${index}`).text_color(t.muted).child("Drawing diagram.");
  }

  docButton(t) {
    return this.content?.status === "ok"
      ? h_flex().id("ob-doc-open").size(TOOL).flex_none().items_center().justify_center().rounded(RADIUS).cursor_pointer()
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Open note fullscreen")
        .accessibility_label("Open note fullscreen")
        .on_click((_e, cx) => this.openDoc(cx))
        .child(svg("mods/preview/icons/maximize.svg").size(14))
      : div();
  }

  openDoc(cx) {
    cx.spawn(async (cx) => {
      const rel = this.content?.rel;
      if (this.content?.status !== "ok" || shared(DOC_KEY)) return;
      if (this.draft && !(await this.saveDraft(this.draft, cx))) return;
      this.draft = null;
      this.mode = "read";
      this.dropBox();
      this.docStale = true;
      setShared(DOC_KEY, rel);
      openOverlay({ mod: "polaris-obsidian-vault", kind: "dialog", width: 0.9, height: 0.9, props: { doc: rel } });
      cx.notify();
    });
  }

  docView(t) {
    return v_flex().id("ob-doc").size_full().p(PAD).gap(GAP).bg(t.background).text_color(t.foreground).children([
      h_flex().id("ob-doc-head").h(ROW).flex_none().items_center().gap(6).children([
        div().flex_1().min_w(0).text_size(12).text_color(t.muted).truncate().child(props().doc),
        this.modeToggle(t),
        this.isEditing() && this.showSource && this.hasMermaid() ? this.sourceButton("ob-source-toggle", this.showSource, t, (cx) => this.toggleSource(cx)) : div(),
        div().id("ob-save").flex_none().text_size(11).text_color(t.dim).child(this.statusText()),
        this.setupButton("ob-doc-close", "Close", t, () => closeOverlay(props().overlay))
          .accessibility_label("Close fullscreen note"),
      ]),
      this.editNotice ? div().text_color(t.blocked).child(this.editNotice) : div(),
      this.isEditing() && this.showSource ? this.editorBody(t) : v_flex().id("ob-doc-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.bodyScroll).px(PAD).pt(GAP).pb(PAD).child(this.docBody(t)),
    ]);
  }

  docBody(t) {
    const c = this.content;
    if (c?.status !== "ok") return this.body(t);
    const readable = !this.isEditing();
    return v_flex().id(`ob-doc-note-${c.rel}`).w_full().gap(GAP).children(splitMermaid(c.text).map((segment, i) => (segment.type === "mermaid"
      ? this.diagram(segment.code, i, t)
      : v_flex().id(`ob-doc-text-${i}`).w_full().when(readable, (el) => el.max_w(DOC_WIDTH).mx_auto()).child(
        TextView.markdown(`ob-doc-md-${c.rel}-${i}`, segment.text).selectable(true).raw_html(false).on_link_click(() => {}),
      ))));
  }

  fullscreen(rel, t) {
    const picture = image(rel).flex_none();
    return v_flex().id("ob-fullscreen").size_full().p(PAD).gap(GAP).bg(t.background).text_color(t.foreground).children([
      h_flex().justify_end().child(this.setupButton("ob-fullscreen-close", "Close", t, () => closeOverlay(props().overlay))
        .accessibility_label("Close fullscreen diagram")),
      div().id("ob-fullscreen-scroll").flex_1().min_h(0).overflow_scroll()
        .on_size_change((size, cx) => this.measure("fullWidth", size.width, cx))
        .on_pinch((e, cx) => {
          this.pinchScale = Math.min(4, Math.max(0.5, this.pinchScale * (1 + e.delta)));
          cx.notify();
        })
        .child(this.fullWidth ? picture.w(this.fullWidth * this.pinchScale) : picture.min_w_full()),
    ]);
  }

  setupView(t) {
    const steps = setupSteps({ obsidianInstalled: this.obsidianInstalled, vaultLabel: VAULT_LABEL });
    return v_flex().id("ob-setup").size_full().p(16).gap(12).overflow_y_scrollbar().text_size(13).text_color(t.foreground).children([
      div().font_semibold().child("No Obsidian vault yet"),
      div().text_color(t.muted).child(`Notes are read from ${VAULT_LABEL}.`),
      ...steps.map((step, i) => v_flex().id(`ob-step-${step.id}`).gap(4).children([
        div().text_color(step.done ? t.muted : t.foreground).child(`${i + 1}. ${step.title}${step.done ? " (done)" : ""}`),
        div().text_color(t.muted).child(step.text),
      ])),
      h_flex().gap(8).flex_wrap().children([
        this.setupButton("ob-open-obsidian", this.obsidianInstalled ? "Open Obsidian" : "Get Obsidian", t, () => {
          io.run("open", this.obsidianInstalled ? ["-a", "Obsidian"] : [OBSIDIAN_URL]);
        }),
        this.setupButton("ob-create-vault", "Create vault folder", t, (_e, cx) => cx.spawn((cx) => this.createVault(cx))),
        this.setupButton("ob-check-again", "Check again", t, (_e, cx) => cx.spawn((cx) => this.refresh(cx))),
      ]),
      this.message ? div().text_color(t.blocked).child(this.message) : div(),
    ]);
  }

  setupButton(id, label, t, onClick) {
    return div().id(id).h(TOOL).px(10).items_center().rounded(RADIUS).cursor_pointer().border_1().border_color(t.input)
      .hover((s) => s.bg(t.hover))
      .on_click(onClick)
      .child(label);
  }
}

// A fence longer than any backtick run in the source, so the source cannot close it early.
function fenced(code) {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${code}\n${fence}`;
}
