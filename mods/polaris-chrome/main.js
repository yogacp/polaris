// glass: a clone of Herdr's `workspace-chrome` mod 0.1.18 (Apache-2.0, see NOTICE), changed
// for Herdr Glass: an Appearance button in the footer, and on the macOS rail a taller brand block
// with the fold button under the traffic lights.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, checking, appHome, exec, readTextFile, writeTextFile, layoutOptions, openOverlay, closeOverlay } from "herdr";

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
// Each colour is the tint the layout's option paints; clear leaves the glass and the wallpaper.
const BACKGROUNDS = [
  { id: "clear", label: "Clear" },
  { id: "midnight", label: "Midnight", color: "#1c2748" },
  { id: "void", label: "Void", color: "#10151f" },
  { id: "aurora", label: "Aurora", color: "#1f2a1f" },
  { id: "nebula", label: "Nebula", color: "#2a1d2a" },
  { id: "dusk", label: "Dusk", color: "#262f35" },
];
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const FIRST = ["polaris-night.png", "polaris-aurora.png", "polaris-nebula.png", "polaris-horizon.png"];
const SEED = {
  presets: [{ name: "Polaris", default: true, glass: "glass_50", background: "clear", wallpaper: "backgrounds/polaris-night.png", ring: true }],
};
const settingsFile = () => `${appHome()}/settings.json`;
const picturesDir = () => `${appHome()}/backgrounds`;
const presetsFile = () => `${appHome()}/polaris-appearance-presets.json`;
const label = (path) => {
  const stem = path.split("/").pop().replace(/\.[^.]+$/, "").replace(/^polaris-/, "");
  return stem.charAt(0).toUpperCase() + stem.slice(1);
};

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

async function setWallpaper(path) {
  const name = shared("layout");
  if (SHIPPED.includes(name)) throw new Error(`"${name}" is Herdr's own layout and is reset on start`);
  const file = `${appHome()}/layouts/${name}.json`;
  const text = await readTextFile(file);
  if (text === null) throw new Error(`${name}.json was not found`);
  const d = JSON.parse(text);
  d.background = path ? { image: path, fit: "cover" } : "#00000000";
  const next = JSON.stringify(d, null, 2) + "\n";
  await writeTextFile(file, next, text);
  if ((await readTextFile(file)) !== next) throw new Error("the layout changed while it was being saved");
  run("layout.switch", { name });
}

async function readPresets() {
  const text = await readTextFile(presetsFile());
  if (text === null) {
    const seed = JSON.stringify(SEED, null, 2) + "\n";
    await writeTextFile(presetsFile(), seed, null);
    return SEED.presets;
  }
  return JSON.parse(text).presets ?? [];
}

async function writePresets(presets) {
  const text = await readTextFile(presetsFile());
  await writeTextFile(presetsFile(), JSON.stringify({ presets }, null, 2) + "\n", text);
}

export default class WorkspaceChrome extends View {
  init(p, cx) {
    if (!p?.appearance) return;
    this.nameInput = InputState.new({ placeholder: "Preset name" });
    this.nameInput.on("submit", (_e, cx) => this.savePreset(cx));
    this.presets = [];
    this.pictures = [];
    this.scan(cx);
    cx.timer.every(3000, (cx) => this.scan(cx));
    cx.spawn(async (cx) => {
      try {
        this.presets = await readPresets();
      } catch (e) {
        this.note = `Couldn't read the presets: ${e}`;
      }
      cx.notify();
    });
  }
  // Rereads backgrounds/, so a picture added in the file manager shows up while the dialog is open.
  async scan(cx) {
    const r = await exec("ls", ["-1", picturesDir()]);
    const files = r.code === 0 ? r.stdout.split("\n").filter((n) => IMAGE.test(n)) : [];
    const rank = (n) => (FIRST.includes(n) ? FIRST.indexOf(n) : FIRST.length);
    const pictures = files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((n) => `backgrounds/${n}`);
    if (pictures.join("\n") !== this.pictures.join("\n")) {
      this.pictures = pictures;
      cx.notify();
    }
  }
  openFolder() {
    exec("sh", ["-c", 'mkdir -p "$1" && { open "$1" 2>/dev/null || xdg-open "$1"; }', "open", picturesDir()]);
  }
  act(cx, job) {
    if (this.saving) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        await job();
        this.note = null;
      } catch (e) {
        this.note = `Couldn't save: ${e}`;
      }
      this.saving = false;
      cx.notify();
    });
  }
  write(changes, cx) {
    if (Object.entries(changes).every(([key, value]) => layoutOptions()[key] === value)) return;
    this.act(cx, () => setOptions(changes));
  }
  applyPreset(preset, cx) {
    this.act(cx, async () => {
      await setOptions({ look: preset.glass, background: preset.background, ring: preset.ring });
      await setWallpaper(preset.wallpaper);
    });
  }
  savePreset(cx) {
    const name = this.nameInput.value().trim();
    if (!name) {
      this.note = "Give the preset a name first.";
      cx.notify();
      return;
    }
    const { look, background, ring } = layoutOptions();
    const wallpaper = layout()?.background?.image ?? null;
    this.act(cx, async () => {
      const presets = await readPresets();
      if (presets.some((p) => p.name === name)) throw new Error(`a preset named “${name}” exists`);
      const next = [...presets, { name, default: false, glass: look, background, wallpaper, ring }];
      await writePresets(next);
      this.presets = next;
      this.nameInput.set_value("");
    });
  }
  deletePreset(name, cx) {
    this.act(cx, async () => {
      const next = (await readPresets()).filter((p) => p.name !== name);
      await writePresets(next);
      this.presets = next;
    });
  }
  reset(cx) {
    const preset = this.presets.find((p) => p.default) ?? this.presets[0];
    if (preset) this.applyPreset(preset, cx);
  }
  preview(t) {
    const { look, background, ring } = layoutOptions();
    const wallpaper = layout()?.background?.image ?? null;
    const match = this.presets.find((p) => p.glass === look && p.background === background && p.wallpaper === wallpaper && p.ring === ring);
    const glass = GLASS.find((g) => g.id === look)?.label ?? "";
    const tint = BACKGROUNDS.find((b) => b.id === background)?.label ?? "Clear";
    const picture = wallpaper ? `${label(wallpaper)} wallpaper` : "No wallpaper";
    return h_flex().p(10).gap(12).items_center().rounded(10).border_1().border_color(t.border).bg(t.background)
      .child(wallpaper ? image(wallpaper).w(56).h(38).rounded(6).flex_none() : div().w(56).h(38).rounded(6).flex_none().bg(t.raised))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center()
          .child(div().font_semibold().text_color(t.foreground).truncate().child(match?.name ?? "Custom"))
          .when(Boolean(match?.default), (el) => el.px(6).py(1).rounded(4).text_size(10).text_color(t.accent).bg(t.selected).child("Default")))
        .child(div().text_size(11.5).text_color(t.muted).truncate().child(`Glass ${glass} · ${tint} · ${picture}`)))
      .child(div().id("appearance-reset").h(26).px(10).flex().items_center().gap(4).rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.muted).cursor_pointer()
        .hover((h) => h.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.reset(cx))
        .child("Reset"));
  }
  section(t, title, value, body) {
    return v_flex().gap(6)
      .child(h_flex().justify_between().items_center()
        .child(div().text_size(11).text_color(t.dim).child(title))
        .when(Boolean(value), (el) => el.child(div().text_size(11).text_color(t.accent).child(value))))
      .child(body);
  }
  appearance(t) {
    const { look, background, ring } = layoutOptions();
    const wallpaper = layout()?.background?.image ?? null;
    const pictures = this.pictures;
    const glass = GLASS.find((g) => g.id === look)?.label;
    return v_flex().size_full().bg(t.popover).p(12).gap(12).text_size(13)
      .child(h_flex().h(26).items_center().justify_between()
        .child(div().font_semibold().text_color(t.foreground).child("Appearance"))
        .child(div().id("appearance-close").size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("Close")
          .on_click(() => closeOverlay(props().overlay))
          .child(svg("mods/polaris-chrome/x.svg").size(13))))
      .child(this.preview(t))
      .child(this.section(t, "Glass", glass, h_flex().h(28).p(2).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
        .children(GLASS.map((s) => {
          const on = look === s.id;
          return div().id(`glass-${s.id}`).flex_1().h(24).flex().items_center().justify_center().rounded(6).text_size(11.5).cursor_pointer()
            .accessibility_label(`Glass ${s.label}`)
            .when(on, (el) => el.font_semibold().text_color(t.accent).bg(t.selected).border_1().border_color(t.accent))
            .when(!on, (el) => el.text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)))
            .on_click((_e, cx) => this.write({ look: s.id }, cx))
            .child(s.label);
        }))))
      .child(this.section(t, "Backgrounds", BACKGROUNDS.find((b) => b.id === background)?.label, h_flex().gap(5)
        .children(BACKGROUNDS.map((s) => {
          const on = background === s.id;
          return v_flex().id(`background-${s.id}`).flex_1().min_w(0).items_center().gap(4).py(4).rounded(8).border_1().cursor_pointer()
            .border_color(on ? t.accent : t.border)
            .when(on, (el) => el.bg(t.selected))
            .when(!on, (el) => el.hover((h) => h.bg(t.hover)))
            .accessibility_label(`Background ${s.label}`)
            .on_click((_e, cx) => this.write({ background: s.id }, cx))
            .child(div().size(22).rounded(6).bg(s.color ?? t.raised).border_1().border_color(t.border))
            .child(div().w_full().px(2).text_size(10.5).text_center().truncate().text_color(on ? t.foreground : t.muted).child(s.label));
        }))))
      .child(h_flex().h(28).items_center().justify_between()
        .child(div().text_size(12).text_color(t.muted).child("Focus ring"))
        .child(div().id("ring-switch").w(34).h(20).p(2).flex().items_center().rounded_full().border_1().border_color(ring ? t.accent : t.border).bg(ring ? t.selected : t.background).cursor_pointer()
          .accessibility_label(ring ? "Focus ring on" : "Focus ring off")
          .when(ring, (el) => el.justify_end())
          .on_click((_e, cx) => this.write({ ring: !ring }, cx))
          .child(div().size(14).rounded_full().bg(ring ? t.accent : t.dim))))
      .child(this.section(t, "Wallpaper", wallpaper ? label(wallpaper) : null, div().id("wallpapers").max_h(160).overflow_y_scroll()
        .child(h_flex().flex_wrap().gap(6)
          .children(pictures.map((path) => {
            const on = wallpaper === path;
            return v_flex().id(`wallpaper-${path}`).w(62).items_center().gap(4).cursor_pointer()
              .accessibility_label(`Wallpaper ${label(path)}`)
              .on_click((_e, cx) => this.act(cx, () => setWallpaper(path)))
              .child(image(path).w(62).h(40).rounded(6).border_1().border_color(on ? t.accent : t.border))
              .child(div().w_full().text_size(10.5).text_center().truncate().text_color(on ? t.accent : t.muted).child(label(path)));
          }))
          .child(v_flex().id("wallpaper-add").w(62).items_center().gap(4).cursor_pointer()
            .accessibility_label("Add picture")
            .on_click(() => this.openFolder())
            .child(div().w(62).h(40).flex().items_center().justify_center().rounded(6).border_1().border_color(t.border).border_dashed().text_color(t.muted)
              .child(svg("mods/polaris-chrome/folder-plus.svg").size(16)))
            .child(div().w_full().text_size(10.5).text_center().text_color(t.muted).child("Add picture"))))))
      .child(this.section(t, "Presets", null, v_flex().gap(6)
        .child(h_flex().flex_wrap().gap(6)
          .children(this.presets.map((p) => h_flex().id(`preset-${p.name}`).h(24).pl(8).pr(p.default ? 8 : 2).gap(4).items_center().rounded(6).border_1().border_color(t.border).text_size(11.5).text_color(t.muted)
            .hover((h) => h.bg(t.hover).text_color(t.foreground))
            .child(div().id(`preset-apply-${p.name}`).cursor_pointer().on_click((_e, cx) => this.applyPreset(p, cx)).child(p.name))
            .when(!p.default, (el) => el.child(div().id(`preset-delete-${p.name}`).size(20).flex().items_center().justify_center().rounded(4).cursor_pointer()
              .accessibility_label(`Delete preset ${p.name}`)
              .on_click((_e, cx) => this.deletePreset(p.name, cx))
              .child(svg("mods/polaris-chrome/x.svg").size(10)))))))
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().child(this.nameInput ? Input.new(this.nameInput) : null))
          .child(div().id("preset-save").h(28).px(10).flex().items_center().rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.muted).cursor_pointer()
            .hover((h) => h.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => this.savePreset(cx))
            .child("Save")))))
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
        .child(row("appearance", "palette", "Appearance", false, () => openOverlay({ mod: "polaris-chrome", kind: "dialog", width: 360, height: 640, props: { appearance: true } })))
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
