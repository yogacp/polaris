// glass: a clone of Herdr's `workspace-chrome` mod 0.1.18 (Apache-2.0, see NOTICE), changed
// for Herdr Glass: a Look row in the footer, and on the macOS rail a taller brand block
// with the fold button under the traffic lights.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, checking, appHome, readTextFile, writeTextFile } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  const folding = !narrow();
  run("layout.resize", { id: "sidebar", px: folding ? (window()?.platform === "macos" ? 76 : 44) : (shared("sidebar.width") ?? 268) });
  fitBrand(folding);
}

// glass: on the macOS rail the traffic lights fill the top row, so the brand block grows
// a second row and the unfold button sits under the lights, where the fold button was.
const BRAND = 46, BRAND_RAIL = 84;
function fitBrand(collapsed) {
  if (checking()) return;
  const want = collapsed && window()?.platform === "macos" && !window()?.fullscreen ? BRAND_RAIL : BRAND;
  if (find(layout(), "brand")?.size?.px !== want) run("layout.resize", { id: "brand", px: want });
}

// Look: the same layout write herdr-glass-bg makes, but it keeps each node's own base color
// and changes only the alpha, so the Polaris navy stays navy.
const SHIPPED = ["main", "terminals", "win98"];
const CARDS = ["sidebar", "tabs", "status", "panel"];
const PERCENTS = [0, 25, 50, 75, 100];
const SEGMENTS = ["solid", ...PERCENTS].map((id) => ({ id, label: id === "solid" ? "Solid" : `${id}%` }));
const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const alphaOf = (p) => Math.round((p / 100) * 255);
const layoutFile = () => `${appHome()}/layouts/${shared("layout")}.json`;

function nodes(root) {
  const out = {};
  const walk = (n) => { if (n?.id) out[n.id] = n; (n?.children ?? []).forEach(walk); };
  walk(root);
  return out;
}

function lookOf(d) {
  const bg = nodes(d).sidebar?.background;
  if (typeof bg !== "string" || !HEX.test(bg)) return null;
  if (bg.length === 7) return "solid";
  const alpha = parseInt(bg.slice(7), 16);
  return PERCENTS.reduce((best, p) => (Math.abs(alphaOf(p) - alpha) < Math.abs(alphaOf(best) - alpha) ? p : best));
}

function withLook(bg, look) {
  if (typeof bg !== "string" || !HEX.test(bg)) throw new Error(`unexpected background ${JSON.stringify(bg)}`);
  const base = bg.slice(0, 7);
  return look === "solid" ? base : base + alphaOf(look).toString(16).padStart(2, "0");
}

async function setLook(look) {
  const name = shared("layout");
  if (SHIPPED.includes(name)) throw new Error(`"${name}" is Herdr's own layout and is reset on start`);
  const file = layoutFile();
  const text = await readTextFile(file);
  if (text === null) throw new Error("the layout file was not found");
  const d = JSON.parse(text);
  const n = nodes(d);
  for (const id of CARDS) if (n[id]) n[id].background = withLook(n[id].background, look);
  if (n.main?.content?.pane) n.main.content.pane.background = withLook(n.main.content.pane.background, look);
  const next = JSON.stringify(d, null, 2) + "\n";
  await writeTextFile(file, next, text);
  if ((await readTextFile(file)) !== next) throw new Error("the layout changed while it was being saved");
  return look;
}

export default class WorkspaceChrome extends View {
  init(_props, cx) {
    if (props()?.footer) this.loadLook(cx);
  }
  loadLook(cx) {
    cx.spawn(async (cx) => {
      try {
        this.look = lookOf(JSON.parse(await readTextFile(layoutFile())));
        this.note = null;
      } catch (e) {
        this.look = null;
        this.note = `Couldn't read the layout: ${e}`;
      }
      cx.notify();
    });
  }
  pick(look, cx) {
    if (this.saving || look === this.look) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        this.look = await setLook(look);
        try {
          run("layout.switch", { name: shared("layout") });
          this.note = null;
        } catch (e) {
          this.note = `Couldn't apply the look: ${e}`;
        }
      } catch (e) {
        this.note = `Couldn't save the layout: ${e}`;
        this.loadLook(cx);
      }
      this.saving = false;
      cx.notify();
    });
  }
  lookBlock(t) {
    const value = this.look === "solid" ? "Solid" : typeof this.look === "number" ? `Glass ${this.look}%` : "";
    return v_flex().pt(6).gap(6)
      .child(h_flex().h(20).px(8).items_center().justify_between().text_size(12)
        .child(div().text_color(t.dim).child("Look"))
        .child(div().text_color(t.accent).child(value)))
      .child(h_flex().h(28).p(2).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
        .children(SEGMENTS.map((s) => {
          const on = this.look === s.id;
          return div().id(`look-${s.id}`).flex_1().h(24).flex().items_center().justify_center().rounded(6).text_size(11.5).cursor_pointer()
            .accessibility_label(`Look ${s.label}`)
            .when(on, (el) => el.font_semibold().text_color(t.accent).bg(t.selected).border_1().border_color(t.accent))
            .when(!on, (el) => el.text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)))
            .on_click((_e, cx) => this.pick(s.id, cx))
            .child(s.label);
        })))
      .when(Boolean(this.note), (el) => el.child(div().px(8).text_size(11).text_color(t.blocked).truncate().child(this.note)));
  }
  button(id, label, action) {
    const t = theme();
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  render() {
    const t = theme();
    const collapsed = narrow();
    if (props()?.footer) {
      const row = (id, icon, label, dim, action) => h_flex().id(id).h(28).px(8).gap(9).items_center().rounded(8)
        .when(collapsed, el => el.relative().w(32).px(0).justify_center().tooltip(label))
        .text_color(dim ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(action).child(svg(`mods/polaris-chrome/${icon}.svg`).size(14))
        .when(!collapsed, el => el.child(label));
      const ready = div().size(6).rounded_full().bg(t.accent);
      return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(8).text_size(13)
        .when(collapsed, el => el.px(0).items_center())
        .child(row("settings", "settings", "Settings", false, () => run("app.settings"))
          .when(Boolean(updates().app.ready), el => el.child(collapsed ? ready.absolute().top(5).right(6) : ready)))
        .when(!collapsed, el => el.child(this.lookBlock(t)))
        .child(row("machine", "plus", "Add machine", true, () => run("mod.open", { name: "machine-add" })));
    }
    // A rail made by dragging the edge, not the button, still needs the second row.
    fitBrand(collapsed);
    const toggle = this.button("sidebar-toggle", svg("mods/polaris-chrome/sidebar.svg").size(15), toggleSidebar);
    if (collapsed && window()?.platform === "macos" && !window()?.fullscreen) {
      return v_flex().size_full().bg(t.chrome).items_center().justify_end().pb(10).child(toggle.tooltip("Show sidebar"));
    }
    return h_flex().size_full().bg(t.chrome).pl(collapsed ? 6 : 14).pr(10).gap(4).items_center().text_size(13.5)
      .when(window()?.platform === "macos" && !window()?.fullscreen && !collapsed, el => el.pl(76))
      .when(!collapsed, el => el.child(h_flex().flex_1().gap(8).items_center().child(image("frame/welcome/herdr.png").size(20).rounded(5)).child(div().font_semibold().text_color(t.foreground).child("Herdr"))))
      .when(!collapsed, el => el.child(this.button("search", svg("mods/polaris-chrome/search.svg").size(15), () => run("mod.open", { name: "picker" }))))
      .child(toggle.tooltip(collapsed ? "Show sidebar" : "Hide sidebar"));
  }
}
