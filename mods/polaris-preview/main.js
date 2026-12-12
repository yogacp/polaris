// The Preview: a web page you're building (usually your dev server), live, next
// to the agents building it. It runs in a headless Chrome of its own (web.js).
// Click, scroll and type in it as in a browser.
// Two places, the same view in each (the layout names them in props.view):
//   side: a child of the right panel's stack (id "preview"), beside the panes.
//   full: the other child of the "work-main" stack (id "preview-full"), in
//         place of the panes. Switching tab or space goes back to the panes.
// The bar's last two buttons move between them and close it; the tab bar's
// Preview button opens the one used last (tabs). As a pane in another
// layout (no props) it's always on show and has neither button.
// Each space keeps its own address (shared "preview.state").
//
// Frames go to the frame-holder mod (mods/preview-screen): Herdr refreshes
// images under mods/ when they change, but a write inside this mod's own folder
// would reload this mod. A changed image keeps its old picture for ~110 ms
// (measured: 100 to 135), then reloads, blank for ~40 ms meanwhile. So frames
// rotate through a ring of files stacked under the one on show, and each moves
// to the top once Herdr has let go of its last picture: the frame under it
// shows until its own is up, ~0.19 s after it arrived. That wait is Herdr's;
// a file shown the moment it is written is up in ~0.05 s, but Herdr reloads
// it all the same ~110 ms later, and it flickers. The ring is adapted from
// Herdr Simulator (MIT, see LICENSE-herdr-simulator.txt).
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, appHome, shared, setShared, nextCommand, props, layout, window, spaces, run, checking } from "herdr";
import { writeFile } from "fs/promises";
import { Buffer } from "buffer";
import { WebSession, devServers, keyFields } from "./web.js";
import { address, shortAddress, viewportFor, sameViewport } from "./rules.js";

const RING = 10;
// Sooner, and a slot can go on show with the picture it had RING frames ago.
const RELOAD_MS = 140;
// At most a frame every 30 ms: a file in the ring is rewritten (RING - 1) frames
// after its last write at the soonest, well after it stopped being on show.
const FRAME_MS = 30;
const frameFiles = (set) => Array.from({ length: RING }, (_, i) => `mods/preview-screen/${set}-${i}.jpg`);
const STATE = "preview.state";
// Each view's tab in the preview's browser, so a tab left behind is closed.
const TABS = "preview.tabs";
// Slots taken by open panes. globalThis is shared by every copy and starts
// empty when Herdr does.
const paneSlots = () => (globalThis.__PreviewPanes ??= new Set());

const ROW = 30;
const TOOL = 26;
const PAD = 8;
const GAP = 8;
const ICONS = "mods/polaris-preview/icons";
// Pixels per line, for a wheel that reports lines.
const LINE = 40;

const sleep = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The pointer as a 0..1 fraction of the element it is over.
function fraction(e) {
  const p = e.local_position;
  const b = e.bounds;
  return p && b ? { x: clamp(p.x / b.width, 0, 1), y: clamp(p.y / b.height, 0, 1) } : null;
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function claimPaneSlot() {
  const taken = paneSlots();
  for (let i = 1; ; i++) {
    if (!taken.has(`pane-${i}`)) {
      taken.add(`pane-${i}`);
      return `pane-${i}`;
    }
  }
}

// Base64 to bytes: Buffer's, else by hand.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
let b64Table = null;
function fromBase64(text) {
  try {
    const b = Buffer.from(text, "base64");
    // A Buffer that ignored the encoding is as long as the text.
    if (b.length && b.length < text.length) return b;
  } catch {}
  if (!b64Table) { b64Table = new Uint8Array(128); for (let i = 0; i < 64; i++) b64Table[B64.charCodeAt(i)] = i; }
  let len = text.length;
  while (len && text[len - 1] === "=") len--;
  const out = new Uint8Array((len * 3) >> 2);
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < len; i++) {
    acc = (acc << 6) | b64Table[text.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return out;
}

// Where the layout shows this view, and what the tab bar's button does.
function places() {
  const root = layout();
  const panel = findNode(root, "panel"), body = findNode(root, "panel-body"), main = findNode(root, "work-main");
  const has = { side: Boolean(findNode(body, "preview")), full: Boolean(findNode(main, "preview-full")) };
  const side = has.side && panel && !panel.hidden && body?.active === "preview";
  const full = has.full && main?.active === "preview-full";
  return { has, side, full };
}
function showPlace(mode) {
  const at = places();
  setShared(STATE, { ...(shared(STATE) ?? {}), mode });
  if (mode === "full") {
    if (at.side) run("layout.hide", { id: "panel" });
    run("layout.select", { stack: "work-main", child: "preview-full" });
  } else {
    if (at.full) run("layout.select", { stack: "work-main", child: "main" });
    run("layout.select", { stack: "panel-body", child: "preview" });
    run("layout.show", { id: "panel" });
  }
}
function hidePlace(mode) {
  if (mode === "full") run("layout.select", { stack: "work-main", child: "main" });
  else run("layout.hide", { id: "panel" });
}

export default class Preview extends View {
  init(_props, cx) {
    // "side" or "full" in the layout, else a pane's own slot.
    this.place = ["side", "full"].includes(props()?.view) ? props().view : null;
    this.view = this.place ?? claimPaneSlot();
    this.frames = frameFiles(this.view);
    // Indexes into this.frames, bottom to top; the last is on show.
    this.stack = this.frames.map((_, i) => i);
    this.next = 0;
    this.due = 0;
    this.size = { width: 360, height: 720 };
    this.focus = cx.focus_handle();
    this.closed = false;
    // phase: idle | no-url | starting | unreachable | live | error.
    this.phase = { kind: "idle" };

    this.web = null; // the tab's session
    this.viewport = null; // { width, height, scale, mobile } the page has now
    this.going = null; // the address the tab was last sent to
    this.navId = 0; // that navigation's command, whose result says whether it loaded
    this.mainFrame = null;
    this.retryAt = 0;
    this.copyId = 0;
    this.servers = [];
    this.typing = false;
    this.pressed = null; // the mouse button held on the page
    this.input = InputState.new({ placeholder: "localhost:3000" });
    // A refused address keeps the bar and the focus, so it can be corrected.
    this.input.on("submit", (_e, cx) => { if (this.setUrl(this.input.value())) this.focus.focus(); cx.notify(); });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", (_e, cx) => { this.typing = false; this.fillBar(); cx.notify(); });

    // The tab and space on show when the full view opened: another one means
    // you went somewhere, so the panes come back.
    this.cameFrom = null;
    this.hiddenSince = 0;
    this.fillBar();
    if (checking()) return;
    cx.spawn((cx) => this.run(cx));
    cx.timer.every(400, (cx) => this.sync(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "focus") this.focus.focus();
        cx.notify();
      }
    });
  }

  async close() {
    this.closed = true;
    paneSlots().delete(this.view);
    const web = this.web;
    this.web = null;
    await web?.close();
  }

  // The shown space's own choices.
  space() { return spaces().find((p) => p.active) ?? null; }
  state() { return shared(STATE) ?? {}; }
  mine() { return this.state().spaces?.[this.space()?.id] ?? {}; }
  put(patch) {
    const s = this.state(), id = this.space()?.id;
    if (!id) return;
    setShared(STATE, { ...s, spaces: { ...(s.spaces ?? {}), [id]: { ...(s.spaces?.[id] ?? {}), ...patch } } });
  }
  url() { return this.mine().url || null; }
  phone() { return Boolean(this.mine().phone); }

  // False when the text isn't an address on this computer: the page stays as it was.
  setUrl(text) {
    const url = address(text);
    if (!url) return false;
    this.put({ url });
    this.retryAt = 0;
    return true;
  }
  // The bar shows where the page is, unless you're typing in it.
  fillBar() {
    if (this.typing) return;
    const text = shortAddress(this.url());
    if (this.input.value() !== text) this.input.set_value(text);
  }

  // Herdr keeps a copy running once it has shown, so this one goes on while its
  // place is closed or showing something else; it stops streaming then. A pane
  // can't tell whether its tab shows, so panes always stream.
  hidden() {
    if (window()?.visible === false) return true;
    if (!this.place) return false;
    return !places()[this.place];
  }

  set(phase, cx) {
    this.phase = phase;
    cx.notify();
  }

  async run(cx) {
    while (!this.closed) {
      try {
        if (this.hidden()) {
          await sleep(cx, 400);
          continue;
        }
        await this.runWeb(cx);
      } catch (e) {
        if (this.closed) return;
        this.set({ kind: "error", message: String(e?.message ?? e) }, cx);
        await sleep(cx, 4000);
      }
    }
  }

  // Every 400 ms: what a loop waiting on its stream can't see for itself.
  sync(cx) {
    const hidden = this.hidden();
    const now = Date.now();
    if (hidden) this.hiddenSince ||= now; else this.hiddenSince = 0;
    this.fillBar();
    // The full view: a tab or space other than the one it opened over.
    if (this.place === "full") {
      const space = this.space(), here = `${space?.id}/${space?.tabs?.find((x) => x.active)?.id}`;
      if (hidden) this.cameFrom = null;
      else if (this.cameFrom == null) this.cameFrom = here;
      else if (this.cameFrom !== here) { this.cameFrom = null; hidePlace("full"); return; }
    }
    const web = this.web;
    if (web) {
      const gone = !this.url();
      // Its tab closes when it's no longer wanted, or after two minutes unseen.
      if (gone || (hidden && now - this.hiddenSince > 120000)) { this.web = null; web.close(); return; }
      if (hidden !== !web.casting) web.cast(!hidden);
      if (hidden) return;
      this.fit(web);
      const url = this.url();
      if (url !== this.going) this.go(web, url, cx);
      else if (this.retryAt && now >= this.retryAt) { this.retryAt = 0; this.navId = web.navigate(url); }
    }
  }

  // ---- Web ----

  // The space the page has, in logical pixels.
  area() {
    return { width: Math.max(160, Math.floor(this.size.width - 2 * PAD)), height: Math.max(160, Math.floor(this.size.height - this.barHeight() - 2 * PAD - GAP)) };
  }
  // Too narrow for one row: the address gets a row of its own.
  narrow() { return this.size.width < 460; }
  barRows() { return this.narrow() ? 2 : 1; }
  barHeight() { return this.barRows() * ROW + (this.barRows() - 1) * 6; }
  // The page's size: the area's, or a phone's.
  wanted() {
    const dpr = window()?.scale_factor ?? (window()?.platform === "macos" ? 2 : 1);
    return viewportFor(this.phone(), this.area(), dpr);
  }
  fit(web) {
    const w = this.wanted(), v = this.viewport;
    if (sameViewport(v, w)) return;
    // A drag of the panel's edge settles first: sized on the second look alike.
    const key = `${w.width}x${w.height}x${w.scale}x${w.mobile}`;
    if (v && this.fitting !== key) { this.fitting = key; return; }
    this.resizeTo(web, w);
  }
  resizeTo(web, w) {
    this.fitting = null;
    this.viewport = w;
    web.resize(w.width, w.height, w.scale, w.mobile);
  }
  // A click applies at once: fit() would wait a tick for the settle.
  applyViewport() {
    if (this.web) this.resizeTo(this.web, this.wanted());
  }
  setView(phone, cx) {
    this.put({ phone });
    this.applyViewport();
    cx.notify();
  }

  go(web, url, cx) {
    this.going = url;
    this.retryAt = 0;
    this.navId = web.navigate(url);
    if (this.phase.kind !== "live") this.set({ kind: "starting", url }, cx);
    this.fillBar();
  }

  async runWeb(cx) {
    const url = this.url();
    if (!url) {
      this.servers = await devServers(this.space()?.folder);
      this.set({ kind: "no-url" }, cx);
      await sleep(cx, 2000);
      return;
    }
    this.set({ kind: "starting", url }, cx);
    const web = await WebSession.open(shared(TABS)?.[this.view]);
    setShared(TABS, { ...(shared(TABS) ?? {}), [this.view]: web.id });
    if (this.closed) return void web.close();
    this.web = web;
    this.viewport = null;
    this.mainFrame = null;
    this.pressed = null;
    try {
      web.send("Page.enable");
      this.fit(web);
      web.cast(true);
      this.go(web, url, cx);
      for (;;) {
        const m = await web.read();
        if (this.web !== web) break;
        await this.webMessage(web, m, cx);
      }
    } catch (e) {
      // Closed here (no address, the view going): not an error.
      if (this.web === web) throw e;
    } finally {
      if (this.web === web) this.web = null;
      await web.close();
    }
  }

  async webMessage(web, m, cx) {
    if (m.method === "Page.screencastFrame") {
      web.send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
      const now = Date.now();
      // Chrome's own "can't be reached" page stays off screen.
      if (this.retryAt || now < this.due) return;
      this.due = Math.max(this.due, now - FRAME_MS) + FRAME_MS;
      await this.show(fromBase64(m.params.data), cx);
      if (this.phase.kind !== "live") this.set({ kind: "live" }, cx);
    } else if (m.id && m.id === this.navId) {
      const failed = m.result?.errorText;
      if (failed && failed !== "net::ERR_ABORTED") {
        this.retryAt = Date.now() + 2000;
        this.set({ kind: "unreachable", url: this.going }, cx);
      }
    } else if (m.id && m.id === this.copyId) {
      const text = m.result?.result?.value;
      if (text) cx.write_to_clipboard(text);
    } else if (m.method === "Page.frameNavigated" && !m.params.frame.parentId) {
      this.mainFrame = m.params.frame.id;
      this.moved(m.params.frame.url, cx);
    } else if (m.method === "Page.navigatedWithinDocument" && m.params.frameId === this.mainFrame) {
      this.moved(m.params.url, cx);
    }
  }

  // The page went somewhere itself (a link, a redirect): the space keeps it.
  moved(url, cx) {
    if (!/^https?:|^file:/.test(url) || url === this.going) return;
    this.going = url;
    this.put({ url });
    this.fillBar();
    cx.notify();
  }

  // A point on the screen as the page's CSS pixels.
  at(e) {
    const p = fraction(e), v = this.viewport;
    return p && v ? { x: Math.round(p.x * v.width), y: Math.round(p.y * v.height) } : null;
  }

  webKeyDown(e, cx) {
    const web = this.web;
    if (!web) return;
    const mac = window()?.platform === "macos";
    const chord = mac ? e.modifiers.platform : e.modifiers.control && !e.modifiers.alt;
    if (chord) {
      const k = e.key;
      if (k === "v") { const text = cx.read_from_clipboard(); if (text) web.insert(text); }
      else if (k === "c" || k === "x") { this.copyId = web.send("Runtime.evaluate", { expression: "String(window.getSelection())", returnByValue: true }); if (k === "x") web.key("rawKeyDown", { key: "x", code: "KeyX", windowsVirtualKeyCode: 88 }, ["cut"]); }
      else if (k === "a") web.key("rawKeyDown", { key: "a", code: "KeyA", windowsVirtualKeyCode: 65 }, ["selectAll"]);
      else if (k === "z") web.key("rawKeyDown", { key: "z", code: "KeyZ", windowsVirtualKeyCode: 90 }, [e.modifiers.shift ? "redo" : "undo"]);
      else if (k === "r") web.reload();
      else if (k === "l") this.input.focus();
      else if (k === "[" || k === "left") web.history(-1);
      else if (k === "]" || k === "right") web.history(1);
      // Any other chord stays Herdr's.
      else return;
      cx.stop_propagation();
      return;
    }
    if (e.modifiers.platform) return;
    const f = keyFields(e);
    if (!f) return;
    cx.stop_propagation();
    web.key(f.text ? "keyDown" : "rawKeyDown", f);
  }

  webKeyUp(e, cx) {
    const web = this.web;
    if (!web || e.modifiers.platform) return;
    const f = keyFields(e);
    if (!f) return;
    cx.stop_propagation();
    web.key("keyUp", { ...f, text: undefined });
  }

  webScreen(t, w, h) {
    const down = (button) => (e) => {
      this.focus.focus();
      const p = this.at(e);
      if (!p || !this.web) return;
      this.pressed = button;
      this.web.mouse("mousePressed", p, { button, clicks: e.click_count ?? 1, modifiers: e.modifiers });
    };
    const up = (button) => (e) => {
      const p = this.at(e);
      if (!p || !this.web || this.pressed !== button) return;
      this.pressed = null;
      this.last = p;
      this.web.mouse("mouseReleased", p, { button, clicks: e.click_count ?? 1, modifiers: e.modifiers });
    };
    return div().id("page").relative().w(w).h(h).rounded(8).overflow_hidden()
      .children(this.stack.map((i) => image(this.frames[i]).absolute().top(0).left(0).w(w).h(h)))
      .on_mouse_down("left", down("left")).on_mouse_up("left", up("left"))
      .on_mouse_down("right", down("right")).on_mouse_up("right", up("right"))
      .on_mouse_move((e) => {
        const p = this.at(e);
        if (!p || !this.web) return;
        this.last = p;
        this.web.mouse("mouseMoved", p, { button: this.pressed ?? "none", modifiers: e.modifiers });
      })
      // Let go outside the page: the press ends where the pointer last was.
      .on_hover((hovered) => {
        if (hovered || !this.pressed || !this.web) return;
        this.web.mouse("mouseReleased", this.last ?? { x: 0, y: 0 }, { button: this.pressed, clicks: 1 });
        this.pressed = null;
      })
      .on_scroll_wheel((e) => {
        const p = this.at(e);
        if (!p || !this.web) return;
        const d = e.delta_lines ? { x: e.delta_lines.x * LINE, y: e.delta_lines.y * LINE } : e.delta;
        this.web.wheel(p, -d.x, -d.y, e.modifiers);
      });
  }

  // ---- Both ----

  // A frame, to the ring: it goes on show once Herdr has reloaded its file.
  async show(bytes, cx) {
    const slot = this.next;
    this.next = (slot + 1) % RING;
    await writeFile(`${appHome()}/${this.frames[slot]}`, bytes);
    cx.timer.after(RELOAD_MS, (cx) => {
      this.stack = [...this.stack.filter((i) => i !== slot), slot];
      cx.notify();
    });
  }

  // What shows in place of the picture, or null while there is one.
  note() {
    const p = this.phase;
    switch (p.kind) {
      case "live": return null;
      case "idle": return "";
      case "no-url": return "";
      case "unreachable": return `Can't reach ${shortAddress(p.url)}. Start its server and it shows here.`;
      case "starting": return p.url ? `Opening ${shortAddress(p.url)}…` : "Starting…";
      case "error": return p.message;
    }
    return "";
  }

  tool(t, id, icon, tip, enabled, action, hoverColor) {
    return h_flex().id(`tool-${id}`).size(TOOL).flex_none().items_center().justify_center().rounded(6)
      .text_color(enabled ? t.muted : t.dim).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(hoverColor ?? t.foreground))
        .on_click((_e, cx) => action(cx)))
      .when(!enabled, (el) => el.opacity(0.5))
      .child(svg(`${ICONS}/${icon}.svg`).size(14));
  }

  // Desktop | Mobile | App: the picked view on `raised`. Clicking the picked one does nothing.
  // App is not built yet: shown, disabled.
  sources(t) {
    const phone = this.phone();
    const one = (id, icon, tip, on, enabled, action) => h_flex().id(`source-${id}`).w(TOOL).h(TOOL - 4).flex_none().items_center().justify_center().rounded(5)
      .tooltip(tip).bg(on ? t.raised : t.chrome).text_color(on ? t.foreground : t.dim)
      .when(!enabled, (el) => el.opacity(0.5).cursor_default())
      .when(enabled && !on, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => action(cx)))
      .child(svg(`${ICONS}/${icon}.svg`).size(14));
    return h_flex().flex_none().h(TOOL).px(2).gap(2).items_center().rounded(7).bg(t.chrome).border(1).border_color(t.border)
      .child(one("desktop", "globe", "Desktop view", !phone, true, (cx) => this.setView(false, cx)))
      .child(one("mobile", "phone-portrait", "Mobile view", phone, true, (cx) => this.setView(true, cx)))
      .child(one("app", "smartphone", "App preview comes later", false, false));
  }

  addressBar(t) {
    return h_flex().id("address").flex_1().min_w(0).h(ROW).items_center().rounded(8).border(1).border_color(t.border).bg(t.surface)
      .child(Input.new(this.input).flex_1().min_w(0).h(ROW - 2).px(9).text_size(12.5).text_color(t.foreground));
  }

  webTools(t, narrow) {
    const on = Boolean(this.web);
    const url = this.url();
    return [
      this.tool(t, "back", "arrow-left", "Back", on, () => this.web?.history(-1)),
      ...(narrow ? [] : [this.tool(t, "forward", "arrow-right", "Forward", on, () => this.web?.history(1))]),
      this.tool(t, "reload", "rotate-cw", "Reload", on, () => { this.retryAt = 0; this.navId = this.web?.reload() ?? 0; }),
      narrow ? div().flex_1() : this.addressBar(t),
      this.tool(t, "open", "external-link", "Open in your browser", Boolean(url), (cx) => cx.open_url(url)),
    ];
  }

  // No address yet: what to type, and the dev servers running in this project.
  welcome(t) {
    const name = this.space()?.name;
    return v_flex().size_full().items_center().justify_center().gap(10).p(20)
      .child(svg(`${ICONS}/globe.svg`).size(22).text_color(t.dim))
      .child(div().text_size(13).text_color(t.foreground).child("Preview a web app"))
      .child(div().max_w(300).text_center().text_size(12).text_color(t.dim).child("Type its address above: 3000 is enough for localhost:3000."))
      .when(this.servers.length > 0, (el) => el
        .child(div().pt(6).text_size(11).text_color(t.dim).child(name ? `Running in ${name}` : "Running here"))
        .children(this.servers.slice(0, 6).map((s) => h_flex().id(`server-${s.port}`).h(28).px(10).gap(8).items_center().rounded(7).cursor_pointer()
          .border(1).border_color(t.border).bg(t.surface).hover((x) => x.bg(t.hover))
          .on_click((_e, cx) => { this.setUrl(String(s.port)); this.fillBar(); cx.notify(); })
          .child(div().text_size(12.5).text_color(t.foreground).child(`localhost:${s.port}`))
          .child(div().text_size(11).text_color(t.dim).child(s.command)))));
  }

  render() {
    const t = theme();
    const at = this.place ? places() : null;
    const note = this.note();
    const narrow = this.narrow();

    const a = this.area(), v = this.viewport ?? this.wanted();
    // The page at its own size, or as large as fits for a phone's.
    const k = Math.min(a.width / v.width, a.height / v.height, 1);
    const w = Math.round(v.width * k), h = Math.round(v.height * k);
    const body = this.phase.kind === "no-url" ? this.welcome(t)
      : note == null ? this.webScreen(t, w, h)
      : v_flex().size_full().items_center().justify_center().p(24).child(div().max_w(340).text_center().text_size(12).text_color(t.dim).child(note));
    const screen = v_flex().id("page-frame").flex_1().min_h(0).items_center().justify_center().rounded(8)
      .border(1).border_color(t.border).bg(note == null && !v.mobile ? t.background : t.surface).overflow_hidden().child(body);

    // Side or full, and close: only where the layout has both places.
    const ends = [
      ...(at?.has.side && at?.has.full ? [this.tool(t, "place", this.place === "full" ? "panel-right" : "maximize", this.place === "full" ? "Show beside the panes" : "Show in full", true,
        () => showPlace(this.place === "full" ? "side" : "full"))] : []),
      ...(this.place ? [this.tool(t, "close", "x", "Close the preview", true, () => hidePlace(this.place))] : []),
    ];
    const row = (...items) => h_flex().h(ROW).flex_none().items_center().gap(3).children(items);
    const rows = !narrow
      ? [row(this.sources(t), ...this.webTools(t, false), ...ends)]
      : [row(this.sources(t), ...this.webTools(t, true), ...ends), row(this.addressBar(t))];

    return v_flex().id("preview").relative().size_full().p(PAD).gap(GAP).bg(t.background)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(v_flex().flex_none().gap(6).children(rows))
      .child(v_flex().id("preview-keys").flex_1().min_h(0).track_focus(this.focus)
        .on_key_down((e, cx) => this.webKeyDown(e, cx))
        .on_key_up((e, cx) => this.webKeyUp(e, cx))
        .child(screen));
  }
}
