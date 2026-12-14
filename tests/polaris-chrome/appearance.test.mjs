import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as A from "../../mods/polaris-chrome/appearance.js";

const P = "/home/x/polaris-appearance-presets.json";
const S = "/home/x/settings.json";
const L = "/home/x/layouts/Polaris.json";
const PATHS = { settings: S, layout: L };
const PICTURES = ["backgrounds/polaris-night.png", "backgrounds/polaris-aurora.png"];
const SEEDED = JSON.stringify(A.SEED, null, 2) + "\n";
const SETTINGS = JSON.stringify({ layouts: { Polaris: { look: "glass_50", background: "midnight", ring: true } } }, null, 2) + "\n";
const LAYOUT = JSON.stringify({ id: "root", background: "#00000000" }, null, 2) + "\n";

// A stub of the host's file calls. writeTextFile refuses when the file is not as `expected` says,
// like the host. `hooks` can change a file between reads or make a write fail.
function store(initial = {}, hooks = {}) {
  const files = new Map(Object.entries(initial));
  const writes = [];
  const reads = [];
  const current = (p) => (files.has(p) ? files.get(p) : null);
  return {
    files,
    writes,
    reads,
    readTextFile: async (p) => {
      reads.push(p);
      const text = current(p);
      if (hooks.afterRead) hooks.afterRead(p, files, reads.length);
      return text;
    },
    writeTextFile: async (p, text, expected) => {
      writes.push(p);
      if (hooks.failWrite && hooks.failWrite(p, writes.length)) throw new Error("EACCES /private/secret");
      if (current(p) !== expected) throw new Error("file changed while it was being saved");
      if (hooks.corruptWrite) text = hooks.corruptWrite(text);
      files.set(p, text);
      return null;
    },
  };
}

const presetWith = (over) => ({ name: "Mine", glass: "glass_25", background: "dusk", wallpaper: "backgrounds/polaris-night.png", ring: false, ...over });
const rejects = (promise, pattern) => assert.rejects(promise, (e) => { assert.match(e.message, pattern); return true; });

test("the seeded Polaris preset is valid", () => {
  assert.equal(A.validatePreset(A.SEED.presets[0]), null);
});

test("N-01 a corrupt presets file is refused and not overwritten", async () => {
  for (const bad of ["{not json", "null", "[]", "{}", '{"presets":"x"}']) {
    const s = store({ [P]: bad });
    await rejects(A.saveNewPreset(s, P, presetWith({ name: "New" })), /presets file is invalid/);
    await rejects(A.removeSavedPreset(s, P, "Polaris"), /presets file is invalid/);
    assert.equal(s.writes.length, 0, `wrote over ${bad}`);
    assert.equal(s.files.get(P), bad);
  }
});

test("N-02 an invalid preset is refused before anything is written", async () => {
  const cases = [
    { glass: "glass_10" },
    { background: "neon" },
    { wallpaper: "backgrounds/x.exe" },
    { wallpaper: "backgrounds/../../x.png" },
    { ring: "yes" },
  ];
  for (const over of cases) {
    const s = store({ [P]: SEEDED });
    await rejects(A.saveNewPreset(s, P, presetWith({ name: "Bad", ...over })), /the preset /);
    assert.equal(s.writes.length, 0, JSON.stringify(over));
  }
  const s = store({ [S]: SETTINGS, [L]: LAYOUT });
  await rejects(A.applyAppearance(s, PATHS, "Polaris", { name: "Bad", glass: "glass_50", background: "neon", ring: true, wallpaper: null }, PICTURES), /the preset has an unknown background/);
  assert.equal(s.writes.length, 0);
});

test("N-02 layout values are checked before settings.json is written", async () => {
  const s = store({ [S]: SETTINGS });
  await rejects(A.setOptions(s, S, "Polaris", { look: "glass_10" }), /look “glass_10” is not a choice/);
  await rejects(A.setOptions(s, S, "Polaris", { hue: "red" }), /unknown option/);
  assert.equal(s.writes.length, 0);
});

test("N-03 an empty name is refused with its own message", async () => {
  const s = store({ [P]: SEEDED });
  await rejects(A.saveNewPreset(s, P, presetWith({ name: "   " })), /Give the preset a name first/);
  assert.equal(s.writes.length, 0);
});

test("N-03 names match case-insensitively and ignore surrounding spaces", async () => {
  const s = store({ [P]: SEEDED });
  await rejects(A.saveNewPreset(s, P, presetWith({ name: "polaris" })), /a preset named “polaris” exists/);
  await rejects(A.saveNewPreset(s, P, presetWith({ name: " POLARIS " })), /exists/);
  assert.equal(s.writes.length, 0);
  const saved = await A.saveNewPreset(s, P, presetWith({ name: "  Mine  " }));
  assert.equal(saved.at(-1).name, "Mine");
});

test("N-04 the default preset cannot be deleted, even when the button is bypassed", async () => {
  const s = store({ [P]: SEEDED });
  await rejects(A.removeSavedPreset(s, P, "Polaris"), /default preset and cannot be deleted/);
  assert.equal(s.writes.length, 0);
  assert.throws(() => A.removePreset(A.SEED.presets, "Polaris"), /cannot be deleted/);
});

test("N-05 a write that reads back different text is reported, not treated as saved", async () => {
  const s = store({ [P]: SEEDED }, { corruptWrite: () => "{}" });
  await rejects(A.saveNewPreset(s, P, presetWith({ name: "New" })), /changed while it was being saved/);
});

test("low 4: the presets file is read once before the write, and a change between reads is refused", async () => {
  const s = store({ [P]: SEEDED }, {
    afterRead: (p, files, n) => {
      if (n === 1) files.set(p, JSON.stringify({ presets: [] }));
    },
  });
  await rejects(A.saveNewPreset(s, P, presetWith({ name: "New" })), /file changed/);
  assert.equal(s.reads.filter((p) => p === P).length, 1);
  assert.equal(s.writes.length, 1);
  assert.equal(s.files.get(P), JSON.stringify({ presets: [] }));
});

test("medium 1: entries that fail validation are dropped, the good ones kept", () => {
  const text = JSON.stringify({
    presets: [
      { name: "Good", glass: "glass_50", background: "clear", wallpaper: null, ring: true },
      { name: "Bad wall", glass: "glass_50", wallpaper: "/etc/passwd" },
      { name: "Bad glass", glass: "glass_10", ring: true },
      { name: "Bad tint", glass: "glass_50", background: "neon", ring: true },
      { name: "Bad ring", glass: "glass_50", ring: "yes" },
    ],
  });
  const { presets, dropped } = A.parsePresets(text);
  assert.deepEqual(presets.map((p) => p.name), ["Good"]);
  assert.equal(dropped, 4);
});

test("medium 1: a key left out is not written as undefined, and keeps the current value", async () => {
  const { presets } = A.parsePresets(JSON.stringify({ presets: [{ name: "Half", glass: "glass_25" }] }));
  assert.equal("background" in presets[0], false);
  assert.equal("ring" in presets[0], false);
  const s = store({ [S]: SETTINGS, [L]: LAYOUT });
  await A.applyAppearance(s, PATHS, "Polaris", presets[0], PICTURES);
  const written = JSON.parse(s.files.get(S)).layouts.Polaris;
  assert.equal(written.look, "glass_25");
  assert.equal(written.background, "midnight");
  assert.equal(written.ring, true);
  assert.equal(s.files.get(S).includes("undefined"), false);
});

test("medium 2: malformed presets files and null entries never reach the dialog as a non-array", () => {
  for (const bad of ['{"presets":"x"}', "null", '"text"', "[1,2]"]) {
    assert.throws(() => A.parsePresets(bad), /presets file is invalid/);
  }
  const { presets, dropped } = A.parsePresets(JSON.stringify({ presets: [null, 5, "x", presetWith({ name: "Ok" })] }));
  assert.ok(Array.isArray(presets));
  assert.deepEqual(presets.map((p) => p.name), ["Ok"]);
  assert.equal(dropped, 3);
});

test("N-07 a preset without a background keeps the current background", async () => {
  const preset = { name: "NoBg", glass: "glass_25", wallpaper: null, ring: false };
  assert.equal(A.validatePreset(preset), null);
  assert.deepEqual(A.optionsOf(preset), { look: "glass_25", ring: false });
  const s = store({ [S]: SETTINGS, [L]: LAYOUT });
  await A.applyAppearance(s, PATHS, "Polaris", preset, PICTURES);
  const written = JSON.parse(s.files.get(S)).layouts.Polaris;
  assert.equal(written.background, "midnight");
  assert.equal(written.look, "glass_25");
});

test("N-08 the folder listing skips folders and names with a slash", () => {
  const listed = A.pictureList(["a.png", "dir.png/", "notes.txt", "x/y.png", "polaris-night.png", "", "Zed.jpg"]);
  assert.deepEqual(listed, ["backgrounds/a.png", "backgrounds/Zed.jpg", "backgrounds/polaris-night.png"]);
});

test("low 3: the real ls -1pL skips folders, links to folders and dangling links", () => {
  const dir = mkdtempSync(join(tmpdir(), "polaris-pictures-"));
  try {
    mkdirSync(join(dir, "real-dir"));
    mkdirSync(join(dir, "folder.png"));
    writeFileSync(join(dir, "a.png"), "x");
    symlinkSync(join(dir, "a.png"), join(dir, "link-file.png"));
    symlinkSync(join(dir, "real-dir"), join(dir, "link-dir.png"));
    symlinkSync(join(dir, "nowhere"), join(dir, "dangling.png"));
    const lines = execFileSync("ls", ["-1pL", dir], { encoding: "utf8" }).split("\n");
    assert.deepEqual(A.pictureList(lines), ["backgrounds/a.png", "backgrounds/link-file.png"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("N-10 when settings.json fails, the layout is put back to the text read before it", async () => {
  const s = store({ [S]: SETTINGS, [L]: LAYOUT }, { failWrite: (p) => p === S });
  await rejects(A.applyAppearance(s, PATHS, "Polaris", presetWith({ name: "X", wallpaper: "backgrounds/polaris-aurora.png" }), PICTURES), /wallpaper was put back/);
  assert.deepEqual(s.writes, [L, S, L]);
  assert.equal(s.files.get(L), LAYOUT);
});

test("N-10 when the rollback also fails, the message says the wallpaper could not be put back", async () => {
  const s = store({ [S]: SETTINGS, [L]: LAYOUT }, { failWrite: (p, n) => p === S || n > 1 });
  await rejects(A.applyAppearance(s, PATHS, "Polaris", presetWith({ name: "X", wallpaper: "backgrounds/polaris-aurora.png" }), PICTURES), /could not be put back/);
});

test("N-10 a successful apply writes the layout first, then settings", async () => {
  const s = store({ [S]: SETTINGS, [L]: LAYOUT });
  await A.applyAppearance(s, PATHS, "Polaris", presetWith({ name: "X", wallpaper: "backgrounds/polaris-aurora.png" }), PICTURES);
  assert.deepEqual(s.writes, [L, S]);
  assert.equal(JSON.parse(s.files.get(L)).background.image, "backgrounds/polaris-aurora.png");
});

test("N-11 saving the same preset twice keeps one entry", async () => {
  const s = store({ [P]: SEEDED });
  const first = await A.saveNewPreset(s, P, presetWith({ name: "Twice" }));
  assert.equal(first.length, 2);
  await rejects(A.saveNewPreset(s, P, presetWith({ name: "Twice" })), /exists/);
  assert.equal(JSON.parse(s.files.get(P)).presets.length, 2);
});

test("missing wallpaper: an apply refuses without writing, and the summary says missing", async () => {
  const s = store({ [S]: SETTINGS, [L]: LAYOUT });
  await rejects(A.applyAppearance(s, PATHS, "Polaris", presetWith({ name: "Gone", wallpaper: "backgrounds/deleted.png" }), PICTURES), /is missing/);
  await rejects(A.applyAppearance(s, PATHS, "Polaris", presetWith({ name: "Gone", wallpaper: "backgrounds/polaris-night.png" }), null), /still loading/);
  assert.equal(s.writes.length, 0);
  assert.equal(A.missingWallpaper("backgrounds/deleted.png", PICTURES, true), true);
  assert.equal(A.missingWallpaper("backgrounds/deleted.png", PICTURES, false), false);
  assert.match(A.summaryText({ glass: "glass_50", background: "clear", wallpaper: "backgrounds/deleted.png", ring: true }, true), /Deleted wallpaper missing$/);
});

test("low 6: parse errors carry a fixed message, host errors do not reach the dialog as ReportError", async () => {
  assert.throws(() => A.parsePresets("{bad"), (e) => e instanceof A.ReportError && e.message === "presets file is invalid");
  const s = store({ [P]: SEEDED }, { failWrite: () => true });
  await assert.rejects(A.saveNewPreset(s, P, presetWith({ name: "New" })), (e) => !(e instanceof A.ReportError) && /EACCES/.test(e.message));
});

test("matchPreset: a key the preset leaves out matches anything", () => {
  const presets = [{ name: "Partial", glass: "glass_50", ring: true }];
  assert.equal(A.matchPreset(presets, { glass: "glass_50", background: "void", wallpaper: null, ring: true })?.name, "Partial");
  assert.equal(A.matchPreset(presets, { glass: "glass_25", background: "void", wallpaper: null, ring: true }), null);
});

test("None: a null wallpaper is valid, applies without a missing-file error, and writes the clear root", async () => {
  const preset = { name: "None", glass: "glass_50", background: "clear", wallpaper: null, ring: true };
  assert.equal(A.validatePreset(preset), null);
  assert.equal(A.missingWallpaper(null, [], true), false);
  assert.equal(A.summaryText({ glass: "glass_50", background: "clear", wallpaper: null, ring: true }), "Glass 50% · Clear · No wallpaper");
  const s = store({ [S]: SETTINGS, [L]: LAYOUT });
  await A.applyAppearance(s, PATHS, "Polaris", preset, null);
  assert.equal(JSON.parse(s.files.get(L)).background, "#00000000");
  assert.deepEqual(s.writes, [L, S]);
});

test("defaultPreset returns the default, else the first, else null", () => {
  assert.equal(A.defaultPreset(A.SEED.presets).name, "Polaris");
  assert.equal(A.defaultPreset([presetWith({ name: "Only" })]).name, "Only");
  assert.equal(A.defaultPreset([]), null);
});

test("pictureList puts the user-added picture first, then the shipped set in its order", () => {
  assert.deepEqual(A.pictureList(["zz.png", "polaris-horizon.png", "polaris-night.png"]), ["backgrounds/zz.png", "backgrounds/polaris-night.png", "backgrounds/polaris-horizon.png"]);
});

test("orderPictures lists a user-added picture before the shipped ones", () => {
  assert.deepEqual(A.orderPictures(["polaris-night.png", "Forest.jpg", "zz.png"], new Map(), A.SHIPPED_PICTURES), ["zz.png", "polaris-night.png", "Forest.jpg"]);
});

test("orderPictures puts the newest user-added picture first", () => {
  const mtimes = new Map([["old.png", 1000], ["new.png", 3000], ["mid.png", 2000]]);
  assert.deepEqual(A.orderPictures(["old.png", "polaris-night.png", "new.png", "mid.png"], mtimes, A.SHIPPED_PICTURES), ["new.png", "mid.png", "old.png", "polaris-night.png"]);
});

test("orderPictures sorts user-added pictures by name when no mtimes are given", () => {
  assert.deepEqual(A.orderPictures(["zz.png", "a.png", "polaris-night.png"], new Map(), A.SHIPPED_PICTURES), ["a.png", "zz.png", "polaris-night.png"]);
});

test("the grid builds Add picture and None first, then the pictures in order", () => {
  const listed = A.pictureList(["zz.png", "polaris-night.png"], new Map([["zz.png", 1]]));
  assert.deepEqual(A.gridOrder(listed), ["add", "none", "backgrounds/zz.png", "backgrounds/polaris-night.png"]);
});

test("None is selected only for the clear root with no picture", () => {
  assert.equal(A.wallpaperIs(null, "#00000000"), true);
  assert.equal(A.wallpaperIs(null, { image: "backgrounds/polaris-night.png", fit: "cover" }), false);
  assert.equal(A.wallpaperIs(null, "#1c2748"), false);
  assert.equal(A.wallpaperIs(null, { gradient: ["#2a6cbd", "#0b2a57"], angle: 165 }), false);
  assert.equal(A.wallpaperIs(null, undefined), false);
});

test("a picture is selected only when the root shows that picture", () => {
  const root = { image: "backgrounds/polaris-night.png", fit: "cover" };
  assert.equal(A.wallpaperIs("backgrounds/polaris-night.png", root), true);
  assert.equal(A.wallpaperIs("backgrounds/Forest.jpg", root), false);
  assert.equal(A.wallpaperIs("backgrounds/polaris-night.png", "#00000000"), false);
});

test("a folder with only shipped pictures keeps the shipped order", () => {
  assert.deepEqual(A.orderPictures(["Violet.jpg", "polaris-horizon.png", "Aurora.jpg", "polaris-night.png"], new Map(), A.SHIPPED_PICTURES), ["polaris-night.png", "polaris-horizon.png", "Aurora.jpg", "Violet.jpg"]);
});

test("isPictureName accepts the five image types, case-insensitively", () => {
  for (const name of ["a.png", "a.jpg", "a.jpeg", "a.webp", "a.gif", "A.PNG", "a.b.png"]) assert.equal(A.isPictureName(name), true, name);
});

test("isPictureName refuses other types, no extension, a separator, a leading dot, and a newline", () => {
  for (const name of ["a.txt", "a.pdf", "photo", "dir/a.png", "dir\\a.png", ".png", ".hidden.png", "a\nb.png", "a.png\n"]) assert.equal(A.isPictureName(name), false, JSON.stringify(name));
});

test("the file dialog offers exactly the picture types isPictureName accepts", () => {
  const candidates = ["png", "jpg", "jpe", "jpeg", "gif", "webp", "heic", "tif", "tiff", "bmp", "svg", "avif", "ico", "psd", "jp2", "jxl"];
  const accepted = candidates.filter((ext) => A.isPictureName(`a.${ext}`)).sort();
  assert.deepEqual(Object.keys(A.PICTURE_UTIS).sort(), accepted);
  const offered = [...A.CHOOSER_SCRIPT.match(/\{([^}]*)\}/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(offered, [...new Set(Object.values(A.PICTURE_UTIS))].sort());
});

const realRun = (command, args) => {
  const r = spawnSync(command, args, { encoding: "utf8" });
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};
const refused = (message) => (e) => e instanceof A.ReportError && e.message === message;
const TAKEN = "a picture with that name is already there";
const NOT_PICTURE = "that file is not a picture";

test("a cancelled chooser does nothing: no copy, no error, and a 120 s timeout", async () => {
  const calls = [];
  const cancelled = async (command, args, options) => {
    calls.push({ command, timeout: options?.timeout });
    return { code: 1, stdout: "", stderr: "User canceled." };
  };
  assert.equal(await A.chooseWallpaper(cancelled), null);
  assert.deepEqual(calls, [{ command: "osascript", timeout: 120000 }]);
  assert.equal(await A.chooseWallpaper(async () => ({ code: 0, stdout: "\n", stderr: "" })), null);
});

test("a taken name is refused and the existing file's content is unchanged", async () => {
  const src = mkdtempSync(join(tmpdir(), "polaris-src-"));
  const dir = mkdtempSync(join(tmpdir(), "polaris-add-"));
  try {
    writeFileSync(join(src, "wall.png"), "new");
    writeFileSync(join(dir, "wall.png"), "old");
    await assert.rejects(A.copyWallpaper(realRun, dir, join(src, "wall.png")), refused(TAKEN));
    assert.equal(readFileSync(join(dir, "wall.png"), "utf8"), "old");
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a dangling symlink at the target name is refused, and nothing is written through it", async () => {
  const src = mkdtempSync(join(tmpdir(), "polaris-src-"));
  const dir = mkdtempSync(join(tmpdir(), "polaris-add-"));
  const outside = mkdtempSync(join(tmpdir(), "polaris-outside-"));
  try {
    writeFileSync(join(src, "wall.png"), "new");
    symlinkSync(join(outside, "escape.png"), join(dir, "wall.png"));
    await assert.rejects(A.copyWallpaper(realRun, dir, join(src, "wall.png")), refused(TAKEN));
    assert.equal(existsSync(join(outside, "escape.png")), false);
    assert.equal(lstatSync(join(dir, "wall.png")).isSymbolicLink(), true);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a name that is only .png, or has a newline, is refused and nothing is copied", async () => {
  const src = mkdtempSync(join(tmpdir(), "polaris-src-"));
  const dir = mkdtempSync(join(tmpdir(), "polaris-add-"));
  try {
    writeFileSync(join(src, ".png"), "x");
    writeFileSync(join(src, "a\nb.png"), "x");
    await assert.rejects(A.copyWallpaper(realRun, dir, join(src, ".png")), refused(NOT_PICTURE));
    await assert.rejects(A.copyWallpaper(realRun, dir, join(src, "a\nb.png")), refused(NOT_PICTURE));
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a picture whose path has spaces and quotes is copied without a shell string", async () => {
  const src = mkdtempSync(join(tmpdir(), "polaris-src-"));
  const dir = join(mkdtempSync(join(tmpdir(), "polaris-add-")), "backgrounds");
  try {
    const file = join(src, "it's a \"sky\".png");
    writeFileSync(file, "sky");
    assert.equal(await A.copyWallpaper(realRun, dir, file), 'it\'s a "sky".png');
    assert.equal(readFileSync(join(dir, 'it\'s a "sky".png'), "utf8"), "sky");
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(join(dir, ".."), { recursive: true, force: true });
  }
});

test("a name that starts with a dash is copied, not read as an option", async () => {
  const src = mkdtempSync(join(tmpdir(), "polaris-src-"));
  const dir = mkdtempSync(join(tmpdir(), "polaris-add-"));
  try {
    writeFileSync(join(src, "-x.png"), "dash");
    assert.equal(await A.copyWallpaper(realRun, dir, join(src, "-x.png")), "-x.png");
    assert.equal(readFileSync(join(dir, "-x.png"), "utf8"), "dash");
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a chosen file that is not a picture is refused and not copied", async () => {
  const src = mkdtempSync(join(tmpdir(), "polaris-src-"));
  const dir = mkdtempSync(join(tmpdir(), "polaris-add-"));
  try {
    writeFileSync(join(src, "notes.txt"), "x");
    await assert.rejects(A.copyWallpaper(realRun, dir, join(src, "notes.txt")), refused(NOT_PICTURE));
    assert.equal(existsSync(join(dir, "notes.txt")), false);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
