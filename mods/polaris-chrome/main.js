// glass: a clone of Herdr's `workspace-chrome` mod 0.1.18 (Apache-2.0, see NOTICE), changed
// for Herdr Glass: an Appearance button in the footer, and on the macOS rail a taller brand block
// with the fold button under the traffic lights.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, checking, appHome, exec, readTextFile, writeTextFile, layoutOptions, openOverlay, closeOverlay } from "herdr";
import { GLASS, BACKGROUNDS, ReportError, label, gridOrder, pictureList, pictureNames, wallpaperIs, chooseWallpaper, copyWallpaper, TILE_ADD, TILE_NONE, readPresets, saveNewPreset, removeSavedPreset, applyAppearance, setOptions, setWallpaper, defaultPreset, matchPreset, missingWallpaper, summaryText } from "./appearance.js";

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

const settingsFile = () => `${appHome()}/settings.json`;
const picturesDir = () => `${appHome()}/backgrounds`;
const presetsFile = () => `${appHome()}/polaris-appearance-presets.json`;
const layoutFile = (name) => `${appHome()}/layouts/${name}.json`;
const files = { readTextFile, writeTextFile };
const COLUMN = 360, GAP = 16;
// h = border 1 + padding 5 + image 102 + gap 6 + label 16 + padding 5 + border 1.
const TILE = { w: 174, image: 102, h: 136, gap: 8 };

export default class WorkspaceChrome extends View {
  presets = [];
  pictures = [];
  picturesLoaded = false;
  init(p, cx) {
    if (!(props()?.appearance || p?.appearance)) return;
    this.nameInput = InputState.new({ placeholder: "Preset name" });
    this.nameInput.on("submit", (_e, cx) => this.savePreset(cx));
    this.scan(cx);
    cx.timer.every(3000, (cx) => this.scan(cx));
    cx.spawn(async (cx) => {
      try {
        const read = await readPresets(files, presetsFile());
        this.presets = read.presets;
        this.note = read.dropped ? "presets file is invalid" : null;
      } catch (e) {
        this.note = e instanceof ReportError ? e.message : "couldn't read presets";
      }
      cx.notify();
    });
  }
  // Rereads backgrounds/, so a picture added in the file manager shows up while the dialog is open.
  async scan(cx) {
    try {
      const r = await exec("ls", ["-1pL", picturesDir()]);
      const lines = r.code === 0 ? r.stdout.split("\n") : [];
      const listed = pictureList(lines, await this.modifiedTimes(pictureNames(lines)));
      if (!this.picturesLoaded || listed.join("\n") !== this.pictures.join("\n")) {
        this.pictures = listed;
        this.picturesLoaded = true;
        cx.notify();
      }
    } catch {
      this.note = "couldn't read backgrounds";
      cx.notify();
    }
  }
  // Empty when stat cannot give one time per file, so the pictures then sort by name.
  async modifiedTimes(names) {
    if (!names.length) return new Map();
    const r = await exec("stat", ["-f", "%m", ...names.map((n) => `${picturesDir()}/${n}`)]);
    const seconds = r.code === 0 ? r.stdout.split("\n").filter((s) => /^\d+$/.test(s)) : [];
    if (seconds.length !== names.length) return new Map();
    return new Map(names.map((n, i) => [n, Number(seconds[i]) * 1000]));
  }
  addPicture(cx) {
    cx.spawn(async (cx) => {
      try {
        const chosen = await chooseWallpaper(exec);
        if (chosen === null) return;
        await copyWallpaper(exec, picturesDir(), chosen);
        this.note = null;
        await this.scan(cx);
      } catch (e) {
        this.note = e instanceof ReportError ? e.message : "couldn't add the picture";
      }
      cx.notify();
    });
  }
  act(cx, job, fallback) {
    if (this.saving) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        await job(cx);
        this.note = null;
      } catch (e) {
        this.note = e instanceof ReportError ? e.message : fallback;
      }
      this.saving = false;
      cx.notify();
    });
  }
  write(changes, cx) {
    if (Object.entries(changes).every(([key, value]) => layoutOptions()[key] === value)) return;
    this.act(cx, () => setOptions(files, settingsFile(), shared("layout"), changes), "couldn't save the look");
  }
  pickWallpaper(path, cx) {
    if (wallpaperIs(path, layout()?.background)) return;
    const name = shared("layout");
    this.act(cx, async () => {
      await setWallpaper(files, layoutFile(name), name, path);
      run("layout.switch", { name });
    }, "couldn't save the look");
  }
  applyPreset(preset, cx) {
    const name = shared("layout");
    this.act(cx, async () => {
      await applyAppearance(files, { settings: settingsFile(), layout: layoutFile(name) }, name, preset, this.picturesLoaded ? this.pictures : null);
      run("layout.switch", { name });
    }, "couldn't save the look");
  }
  savePreset(cx) {
    if (!this.nameInput) {
      this.note = "Reopen the dialog to save a preset.";
      cx.notify();
      return;
    }
    const name = this.nameInput.value();
    const { look, background, ring } = layoutOptions();
    const wallpaper = layout()?.background?.image ?? null;
    this.act(cx, async () => {
      this.presets = await saveNewPreset(files, presetsFile(), { name, glass: look, background, wallpaper, ring });
      this.nameInput.set_value("");
    }, "couldn't save presets");
  }
  deletePreset(name, cx) {
    this.act(cx, async () => {
      this.presets = await removeSavedPreset(files, presetsFile(), name);
    }, "couldn't save presets");
  }
  reset(cx) {
    const preset = defaultPreset(this.presets);
    if (preset) this.applyPreset(preset, cx);
  }
  preview(t) {
    const { look, background, ring } = layoutOptions();
    const wallpaper = layout()?.background?.image ?? null;
    const state = { glass: look, background, wallpaper, ring };
    const missing = missingWallpaper(wallpaper, this.pictures, this.picturesLoaded);
    const match = matchPreset(this.presets, state);
    const tile = missing
      ? div().w(56).h(38).rounded(6).flex_none().flex().items_center().justify_center().bg(t.raised).text_size(9).text_color(t.blocked).child("Missing")
      : wallpaper ? image(wallpaper).w(56).h(38).rounded(6).flex_none() : div().w(56).h(38).rounded(6).flex_none().bg(t.raised);
    return h_flex().p(10).gap(12).items_center().rounded(10).border_1().border_color(t.border).bg(t.background)
      .child(tile)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center()
          .child(div().font_semibold().text_color(t.foreground).truncate().child(match?.name ?? "Custom"))
          .when(Boolean(match?.default), (el) => el.px(6).py(1).rounded(4).text_size(10).text_color(t.accent).bg(t.selected).child("Default")))
        .child(div().text_size(11.5).text_color(t.muted).truncate().child(summaryText(state, missing))))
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
  wallpapers(t, wallpaper, noneOn, pictures) {
    const tileLabel = (text, color) => div().px(2).truncate().line_height("16px").text_size(11.5).text_color(color).child(text);
    const fixed = {
      [TILE_ADD]: v_flex().id("wallpaper-add").w(TILE.w).p(5).gap(6).rounded(10).cursor_pointer()
        .border_1().border_color(t.border).hover((h) => h.bg(t.hover))
        .accessibility_label("Add picture")
        .on_click((_e, cx) => this.addPicture(cx))
        .child(div().w(TILE.w - 12).h(TILE.image).rounded(7).flex().items_center().justify_center().border_1().border_dashed().border_color(t.border).text_color(t.muted)
          .child(svg("mods/polaris-chrome/folder-plus.svg").size(16)))
        .child(tileLabel("Add picture", t.muted)),
      [TILE_NONE]: v_flex().id("wallpaper-none").w(TILE.w).p(5).gap(6).rounded(10).cursor_pointer()
        .border_1().border_color(noneOn ? t.accent : t.border).hover((h) => h.bg(t.hover))
        .accessibility_label("No wallpaper")
        .on_click((_e, cx) => this.pickWallpaper(null, cx))
        .child(div().w(TILE.w - 12).h(TILE.image).rounded(7).bg(t.raised))
        .child(tileLabel("None", noneOn ? t.accent : t.muted)),
    };
    const picture = (path) => {
      const on = wallpaper === path;
      return v_flex().id(`wallpaper-${path}`).w(TILE.w).p(5).gap(6).rounded(10).cursor_pointer()
        .border_1().border_color(on ? t.accent : t.border).hover((h) => h.bg(t.hover))
        .accessibility_label(`Wallpaper ${label(path)}`)
        .on_click((_e, cx) => this.pickWallpaper(path, cx))
        .child(image(path).w(TILE.w - 12).h(TILE.image).rounded(7))
        .child(tileLabel(label(path), on ? t.accent : t.muted));
    };
    const tiles = gridOrder(pictures).map((key) => fixed[key] ?? picture(key));
    const rows = Math.min(Math.ceil(tiles.length / 2), 2);
    return v_flex().w(COLUMN).flex_none().gap(6)
      .child(h_flex().justify_between().items_center()
        .child(div().text_size(11).text_color(t.dim).child("Wallpaper"))
        .when(Boolean(wallpaper), (el) => el.child(div().text_size(11).text_color(t.accent).child(label(wallpaper)))))
      .child(v_flex().h(rows * (TILE.h + TILE.gap) - TILE.gap)
        .child(v_flex().id("wallpapers").flex_1().min_h(0).overflow_y_scrollbar().mode("always")
          .child(h_flex().flex_wrap().gap(TILE.gap).children(tiles))));
  }
  appearance(t) {
    const { look, background, ring } = layoutOptions();
    const wallpaper = layout()?.background?.image ?? null;
    const noneOn = wallpaperIs(null, layout()?.background);
    const glass = GLASS.find((g) => g.id === look)?.label;
    return v_flex().size_full().bg(t.popover).p(GAP).gap(GAP).text_size(13)
      .child(h_flex().h(26).items_center().justify_between()
        .child(div().font_semibold().text_color(t.foreground).child("Appearance"))
        .child(div().id("appearance-close").size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("Close")
          .on_click(() => closeOverlay(props().overlay))
          .child(svg("mods/polaris-chrome/x.svg").size(13))))
      .child(h_flex().gap(GAP).items_stretch()
        .child(v_flex().w(COLUMN).flex_none().gap(12)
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
                .child("Save"))))))
        .child(this.wallpapers(t, wallpaper, noneOn, this.pictures)))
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
        .child(row("appearance", "palette", "Appearance", false, () => openOverlay({ mod: "polaris-chrome", kind: "dialog", width: 768, height: 460, props: { appearance: true } })))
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
