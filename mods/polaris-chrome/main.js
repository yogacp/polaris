// glass: a clone of Herdr's `workspace-chrome` mod 0.1.18 (Apache-2.0, see NOTICE), changed
// for Herdr Glass: an Appearance button in the footer, and on the macOS rail a taller brand block
// with the fold button under the traffic lights.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, checking, appHome, readTextFile, writeTextFile, layoutOptions, openOverlay, closeOverlay } from "herdr";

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

const SHIPPED = ["main", "terminals", "win98"];
const GLASS = [
  { id: "glass_0", label: "0%" },
  { id: "glass_25", label: "25%" },
  { id: "glass_50", label: "50%" },
  { id: "glass_75", label: "75%" },
  { id: "glass_100", label: "100%" },
];
const COLOURS = [
  { id: "none", label: "None" },
  { id: "solid_navy", label: "Navy", color: "#1c284c" },
  { id: "solid_ink", label: "Ink", color: "#0e1420" },
  { id: "solid_moss", label: "Moss", color: "#1d2a22" },
  { id: "solid_plum", label: "Plum", color: "#2a1d33" },
  { id: "solid_slate", label: "Slate", color: "#26313a" },
];
const settingsFile = () => `${appHome()}/settings.json`;

async function setOptions(changes) {
  const name = shared("layout");
  if (SHIPPED.includes(name)) throw new Error(`"${name}" is Herdr's own layout and is reset on start`);
  const file = settingsFile();
  const text = await readTextFile(file);
  if (text === null) throw new Error("settings.json was not found");
  const d = JSON.parse(text);
  d.layouts = { ...d.layouts, [name]: { ...d.layouts?.[name], ...changes } };
  const next = JSON.stringify(d, null, 2) + "\n";
  await writeTextFile(file, next, text);
  if ((await readTextFile(file)) !== next) throw new Error("settings.json changed while it was being saved");
}

export default class WorkspaceChrome extends View {
  write(changes, cx) {
    if (this.saving || Object.entries(changes).every(([key, value]) => layoutOptions()[key] === value)) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        await setOptions(changes);
        this.note = null;
      } catch (e) {
        this.note = `Couldn't save the look: ${e}`;
      }
      this.saving = false;
      cx.notify();
    });
  }
  appearance(t) {
    const { look, colour } = layoutOptions();
    const section = (label, body) => v_flex().gap(6).child(div().text_size(11).text_color(t.dim).child(label)).child(body);
    return v_flex().size_full().bg(t.popover).p(12).gap(14).text_size(13)
      .child(h_flex().h(26).items_center().justify_between()
        .child(div().font_semibold().text_color(t.foreground).child("Appearance"))
        .child(div().id("appearance-close").size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("Close")
          .on_click(() => closeOverlay(props().overlay))
          .child(svg("mods/polaris-chrome/x.svg").size(13))))
      .child(section("Glass", h_flex().h(28).p(2).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
        .children(GLASS.map((s) => {
          const on = colour === "none" && look === s.id;
          return div().id(`glass-${s.id}`).flex_1().h(24).flex().items_center().justify_center().rounded(6).text_size(11.5).cursor_pointer()
            .accessibility_label(`Glass ${s.label}`)
            .when(on, (el) => el.font_semibold().text_color(t.accent).bg(t.selected).border_1().border_color(t.accent))
            .when(!on, (el) => el.text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)))
            .on_click((_e, cx) => this.write({ look: s.id, colour: "none" }, cx))
            .child(s.label);
        }))))
      .child(section("Colour", h_flex().gap(6)
        .children(COLOURS.map((s) => {
          const on = colour === s.id;
          return v_flex().id(`colour-${s.id}`).flex_1().items_center().gap(4).py(4).rounded(8).border_1().cursor_pointer()
            .border_color(on ? t.accent : t.border)
            .when(on, (el) => el.bg(t.selected))
            .when(!on, (el) => el.hover((h) => h.bg(t.hover)))
            .accessibility_label(`Colour ${s.label}`)
            .on_click((_e, cx) => this.write({ colour: s.id }, cx))
            .child(div().size(22).rounded(6).bg(s.color ?? t.raised).border_1().border_color(t.border))
            .child(div().text_size(11).text_color(on ? t.foreground : t.muted).child(s.label));
        }))))
      .when(Boolean(this.note), (el) => el.child(div().text_size(11).text_color(t.blocked).truncate().child(this.note)));
  }
  button(id, label, action) {
    const t = theme();
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  render() {
    const t = theme();
    if (props()?.appearance) return this.appearance(t);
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
        .child(row("appearance", "palette", "Appearance", false, () => openOverlay({ mod: "polaris-chrome", kind: "dialog", width: 320, height: 260, props: { appearance: true } })))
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
