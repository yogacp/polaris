// glass: a clone of Herdr's `tabs` mod 0.1.18 (Apache-2.0, see NOTICE), changed for Herdr Glass:
// no bottom border, since the bar sits in a glass card with its own border, and the
// sidebar's spacing: tab pills 8px from the card's edge with an 8px radius, 26px high like
// the panel buttons. Blocks after it in its row (a mod's own panel button) get the edge.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, settings, notify } from "herdr";
import { PANELS, readEnabled, writeEnabled, addPanel, removePanel } from "./panel-store.js";

// Per-space panel buttons live in shared state, which Herdr saves to disk, so they survive a restart.
const panelStorage = {
  getItem: () => JSON.stringify(shared("panel-buttons") ?? {}),
  setItem: (_key, value) => { setShared("panel-buttons", JSON.parse(value)); },
};

// glass: true when this mod's block has blocks after it in its row, such as a mod's own
// panel button; then they carry the bar's right edge and this one ends with the 3px gap.
function followed(node) {
  const kids = node?.children ?? [];
  const at = kids.findIndex(k => k.content?.mod === "herdr-glass-tabs");
  if (at >= 0) return node.type === "row" && at < kids.length - 1;
  return kids.some(followed);
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

const press = (e) => e.key === "enter" || e.key === "space";

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.adding = false;
    this.focus = Object.fromEntries(["add", ...PANELS.flatMap(p => [`add-${p.id}`, `x-${p.id}`])].map(k => [k, cx.focus_handle()]));
  }

  setPanels(space, ids, cx) {
    if (!writeEnabled(panelStorage, space.id, ids)) notify({ title: "Panel buttons", body: "This space's panel buttons could not be saved", level: "warning" });
    this.adding = false;
    cx.notify();
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(8).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      return h_flex().id(`tab-${c.id}`).h(26).px(8).gap(7).rounded(8).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(8, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 8;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = space ? readEnabled(panelStorage, space.id) : [];
    this.syncPanel(space, panel, body, enabled);
    const shownPanels = PANELS.filter(p => enabled.includes(p.id) && find(body, p.id));
    const removeX = (p, close) => div().id(`panel-remove-${p.id}`).size(14).flex_none().flex().items_center().justify_center().rounded(7).text_color(t.dim).hover(s => s.text_color(t.foreground))
      .tab_stop(true).track_focus(this.focus[`x-${p.id}`]).accessibility_label(`Remove ${p.label}`)
      .on_key_down((e, cx) => { if (press(e)) { close(); this.setPanels(space, removePanel(enabled, p.id), cx); } })
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); close(); this.setPanels(space, removePanel(enabled, p.id), cx); })
      .child(svg("mods/pane/close.svg").size(10));
    const panelButton = (p) => {
      const on = panel && !panel.hidden && body?.active === p.id;
      return h_flex().id(`panel-${p.id}`).h(26).pl(8).pr(4).gap(5).flex_none().items_center().rounded(8)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: p.id }); run("layout.show", { id: "panel" }); }
        }).child(svg(p.icon).size(14)).child(p.label)
        .child(removeX(p, () => { if (on) run("layout.hide", { id: "panel" }); }));
    };
    const addMenu = () => button("panel-add", "+", () => openOverlay({ mod: "panel-add", kind: "popup", width: 190, height: 260, props: { space: space.id } }))
      .accessibility_label("Add panel").tab_stop(true).track_focus(this.focus.add);
    const workMain = find(root, "work-main");
    const previewSide = panel && !panel.hidden && body?.active === "preview";
    const previewFull = workMain?.active === "preview-full";
    const previewButton = (p) => {
      const on = previewSide || previewFull;
      return h_flex().id("panel-preview").h(26).pl(8).pr(4).gap(5).flex_none().items_center().rounded(8)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (previewFull) run("layout.select", { stack: "work-main", child: "main" });
          if (previewSide) run("layout.hide", { id: "panel" });
          if (on) return;
          if (workMain && (shared("over9k.preview") ?? {}).mode === "full") return run("layout.select", { stack: "work-main", child: "preview-full" });
          run("layout.select", { stack: "panel-body", child: "preview" }); run("layout.show", { id: "panel" });
        }).child(svg(p.icon).size(14)).child(p.label)
        .child(removeX(p, () => {
          if (previewFull) run("layout.select", { stack: "work-main", child: "main" });
          if (previewSide) run("layout.hide", { id: "panel" });
        }));
    };
    return h_flex().size_full().min_w(0).pr(followed(root) ? 3 : 8).pl(lightsPadding).gap(3).items_center().bg(t.chrome)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children([...shown.map(item), button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))]))
      .children(shownPanels.map(p => p.id === "preview" ? previewButton(p) : panelButton(p)))
      .when(Boolean(space), el => el.child(addMenu()))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/polaris-tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/polaris-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/polaris-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
