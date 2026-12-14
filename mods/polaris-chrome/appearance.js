// Logic for the Appearance dialog: the choices, the presets file, and the writes to
// settings.json and the layout. No imports. File access comes in as `files`
// ({ readTextFile, writeTextFile }), so tests can drive it with stubs; main.js does the Herdr calls.

export class ReportError extends Error {}

export const SHIPPED = ["main", "terminals", "win98"];
export const GLASS = [
  { id: "glass_0", label: "0%" },
  { id: "glass_25", label: "25%" },
  { id: "glass_50", label: "50%" },
  { id: "glass_75", label: "75%" },
  { id: "glass_100", label: "100%" },
];
// Each colour is the tint the layout's option paints; clear leaves the glass and the wallpaper.
export const BACKGROUNDS = [
  { id: "clear", label: "Clear" },
  { id: "midnight", label: "Midnight", color: "#1c2748" },
  { id: "void", label: "Void", color: "#10151f" },
  { id: "aurora", label: "Aurora", color: "#1f2a1f" },
  { id: "nebula", label: "Nebula", color: "#2a1d2a" },
  { id: "dusk", label: "Dusk", color: "#262f35" },
];
export const SEED = {
  presets: [{ name: "Polaris", default: true, glass: "glass_50", background: "clear", wallpaper: "backgrounds/polaris-night.png", ring: true }],
};
const LOOKS = GLASS.map((g) => g.id);
const TINTS = BACKGROUNDS.map((b) => b.id);
const PICTURE_NAME = /^[^.\\/\r\n][^\\/\r\n]*\.(png|jpe?g|webp|gif)$/i;
const PICTURE = /^backgrounds\/[^/\\]+\.(png|jpe?g|webp|gif)$/i;
export const SHIPPED_PICTURES = [
  "polaris-night.png", "polaris-aurora.png", "polaris-nebula.png", "polaris-horizon.png",
  "Aurora.jpg", "Forest.jpg", "Ocean.jpg", "Rose.jpg", "Sunset.png", "Violet.jpg",
];
export const TILE_ADD = "add";
export const TILE_NONE = "none";
const CLEAR_ROOT = "#00000000";
const CHECKS = {
  look: (v) => LOOKS.includes(v),
  background: (v) => TINTS.includes(v),
  ring: (v) => typeof v === "boolean",
};
const INVALID = "presets file is invalid";

const isPicture = (v) => typeof v === "string" && PICTURE.test(v) && !v.includes("..");
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const seedText = () => JSON.stringify(SEED, null, 2) + "\n";

export const label = (path) => {
  const stem = path.split("/").pop().replace(/\.[^.]+$/, "").replace(/^polaris-/, "");
  return stem.charAt(0).toUpperCase() + stem.slice(1);
};

// Names are compared without case or surrounding spaces, so "polaris" and " Polaris " are one name.
export const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The listing comes from `ls -1pL`: folders, and links to folders, end with a slash. Names with a slash are never plain files.
export function isPictureName(name) {
  return PICTURE_NAME.test(name);
}

export function pictureNames(lines) {
  return lines.filter((n) => n && isPictureName(n));
}

// User-added pictures come first, newest first (mtimes maps a name to milliseconds; without
// it they sort by name). Shipped pictures follow in the order of `shipped`.
export function orderPictures(names, mtimes, shipped) {
  const user = names
    .filter((n) => !shipped.includes(n))
    .sort((a, b) => (mtimes.get(b) ?? 0) - (mtimes.get(a) ?? 0) || a.localeCompare(b));
  return [...user, ...shipped.filter((n) => names.includes(n))];
}

export function pictureList(lines, mtimes = new Map(), shipped = SHIPPED_PICTURES) {
  return orderPictures(pictureNames(lines), mtimes, shipped).map((n) => `backgrounds/${n}`);
}

export function gridOrder(paths) {
  return [TILE_ADD, TILE_NONE, ...paths];
}

// choice is a picture path, or null for None. None is the clear root with no picture: a solid
// or gradient root is a background, not None.
export function wallpaperIs(choice, root) {
  return choice === null ? root === CLEAR_ROOT : root?.image === choice;
}

// The file dialog offers only the types PICTURE_NAME accepts; tests check the two match.
export const PICTURE_UTIS = {
  png: "public.png",
  jpg: "public.jpeg",
  jpeg: "public.jpeg",
  gif: "com.compuserve.gif",
  webp: "org.webmproject.webp",
};
const PICTURE_UTI_LIST = [...new Set(Object.values(PICTURE_UTIS))].map((u) => `"${u}"`).join(", ");
export const CHOOSER_SCRIPT = `POSIX path of (choose file of type {${PICTURE_UTI_LIST}} with prompt "Choose a wallpaper")`;
const CHOOSER_TIMEOUT = 120000;
// Exit 3 means the name is taken, or a file or link already sits at the name; cp -n never overwrites.
const COPY_SCRIPT = 'mkdir -p "$1" && t="$1/$(basename -- "$2")" && { [ ! -e "$t" ] && [ ! -L "$t" ] || exit 3; } && cp -n -- "$2" "$t"';

// run is exec(command, args, options). Returns the chosen path, or null when the chooser was cancelled.
export async function chooseWallpaper(run) {
  const chooser = await run("osascript", ["-e", CHOOSER_SCRIPT], { timeout: CHOOSER_TIMEOUT });
  if (chooser.code !== 0 || !chooser.stdout.trim()) return null;
  return chooser.stdout.replace(/\r?\n$/, "");
}

// Returns the copied file name. chosen is passed as an argument, never inside a shell string.
export async function copyWallpaper(run, dir, chosen) {
  const name = chosen.split("/").pop();
  if (!isPictureName(name)) throw new ReportError("that file is not a picture");
  const copy = await run("sh", ["-c", COPY_SCRIPT, "sh", dir, chosen]);
  if (copy.code === 3) throw new ReportError("a picture with that name is already there");
  if (copy.code !== 0) throw new Error("copy failed");
  return name;
}

// The reason a preset is unusable, or null. A key that is left out keeps the current value,
// so only the keys that are present are checked.
export function validatePreset(p) {
  if (!isObject(p)) return "is not an object";
  if (typeof p.name !== "string" || !p.name.trim()) return "has no name";
  if (p.glass !== undefined && !LOOKS.includes(p.glass)) return "has an unknown glass";
  if (p.background !== undefined && !TINTS.includes(p.background)) return "has an unknown background";
  if (p.wallpaper !== undefined && p.wallpaper !== null && !isPicture(p.wallpaper)) return "has a wallpaper outside backgrounds/";
  if (p.ring !== undefined && typeof p.ring !== "boolean") return "has a focus ring that is not on or off";
  if (p.default !== undefined && typeof p.default !== "boolean") return "has a default flag that is not true or false";
  return null;
}

// Reads the presets file. A file that is not an object with a presets array is refused. Entries that
// fail validation, or repeat a name, are dropped and counted; the good ones are kept.
export function parsePresets(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ReportError(INVALID);
  }
  if (!isObject(data) || !Array.isArray(data.presets)) throw new ReportError(INVALID);
  const presets = [];
  let dropped = 0;
  for (const p of data.presets) {
    if (validatePreset(p) || presets.some((q) => sameName(q.name, p.name))) dropped += 1;
    else presets.push(p);
  }
  return { presets, dropped };
}

// Returns the presets, how many entries were dropped, and the text read, which the next write
// passes as `expected`. A missing file is seeded with the Polaris preset.
export async function readPresets(files, path) {
  const text = await files.readTextFile(path);
  if (text === null) {
    await files.writeTextFile(path, seedText(), null);
    return { presets: SEED.presets, dropped: 0, text: seedText() };
  }
  return { ...parsePresets(text), text };
}

// Writes the list, then reads it back. The write is refused by the host if the file changed since `expected` was read.
export async function writePresets(files, path, presets, expected) {
  const next = JSON.stringify({ presets }, null, 2) + "\n";
  if (parsePresets(next).dropped) throw new ReportError(INVALID);
  await files.writeTextFile(path, next, expected);
  if ((await files.readTextFile(path)) !== next) throw new ReportError("presets file changed while it was being saved");
  return presets;
}

export function addPreset(presets, preset) {
  const name = typeof preset?.name === "string" ? preset.name.trim() : "";
  if (!name) throw new ReportError("Give the preset a name first.");
  for (const key of ["glass", "background", "wallpaper", "ring"]) {
    if (preset[key] === undefined) throw new ReportError("the current look could not be read");
  }
  const next = { name, glass: preset.glass, background: preset.background, wallpaper: preset.wallpaper, ring: preset.ring, default: false };
  const problem = validatePreset(next);
  if (problem) throw new ReportError(`the preset ${problem}`);
  if (presets.some((p) => sameName(p.name, name))) throw new ReportError(`a preset named “${name}” exists`);
  return [...presets, next];
}

export function removePreset(presets, name) {
  const target = presets.find((p) => p.name === name);
  if (!target) throw new ReportError(`no preset named “${name}”`);
  if (target.default) throw new ReportError(`“${name}” is the default preset and cannot be deleted`);
  return presets.filter((p) => p !== target);
}

export const defaultPreset = (presets) => presets.find((p) => p.default) ?? presets[0] ?? null;

// `state` is what the layout shows: glass, background, wallpaper (or null) and ring. A key the preset
// leaves out matches anything.
export function matchPreset(presets, state) {
  const same = (value, now) => value === undefined || value === now;
  return presets.find((p) => same(p.glass, state.glass) && same(p.background, state.background) && same(p.wallpaper, state.wallpaper) && same(p.ring, state.ring)) ?? null;
}

export const missingWallpaper = (wallpaper, pictures, loaded) => Boolean(wallpaper) && loaded && !pictures.includes(wallpaper);

export function summaryText(state, missing = false) {
  const glass = GLASS.find((g) => g.id === state.glass)?.label ?? "";
  const tint = BACKGROUNDS.find((b) => b.id === state.background)?.label ?? "Clear";
  const picture = state.wallpaper ? `${label(state.wallpaper)} wallpaper${missing ? " missing" : ""}` : "No wallpaper";
  return `Glass ${glass} · ${tint} · ${picture}`;
}

// The layout options a preset sets. A key the preset leaves out is not set.
export function optionsOf(preset) {
  const options = {};
  for (const [key, option] of [["glass", "look"], ["background", "background"], ["ring", "ring"]]) {
    if (preset[key] !== undefined) options[option] = preset[key];
  }
  return options;
}

export function invalidOptions(changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (!(key in CHECKS)) return `unknown option “${key}”`;
    if (!CHECKS[key](value)) return `${key} “${value}” is not a choice`;
  }
  return null;
}

function refuseShipped(layoutName) {
  if (SHIPPED.includes(layoutName)) throw new ReportError(`"${layoutName}" is Herdr's own layout and is reset on start`);
}

export function mergeSettings(text, layoutName, changes) {
  const d = JSON.parse(text);
  if (!isObject(d)) throw new ReportError("settings.json is not an object");
  d.layouts = { ...d.layouts, [layoutName]: { ...d.layouts?.[layoutName], ...changes } };
  return JSON.stringify(d, null, 2) + "\n";
}

export function withWallpaper(text, picture) {
  const d = JSON.parse(text);
  if (!isObject(d)) throw new ReportError("the layout is not an object");
  d.background = picture ? { image: picture, fit: "cover" } : CLEAR_ROOT;
  return JSON.stringify(d, null, 2) + "\n";
}

export async function saveNewPreset(files, path, input) {
  const read = await readPresets(files, path);
  if (read.dropped) throw new ReportError(INVALID);
  return writePresets(files, path, addPreset(read.presets, input), read.text);
}

export async function removeSavedPreset(files, path, name) {
  const read = await readPresets(files, path);
  if (read.dropped) throw new ReportError(INVALID);
  return writePresets(files, path, removePreset(read.presets, name), read.text);
}

// Writes settings.json, reads it back, and returns the text it replaced and the text it wrote.
export async function setOptions(files, settingsPath, layoutName, changes) {
  refuseShipped(layoutName);
  const problem = invalidOptions(changes);
  if (problem) throw new ReportError(problem);
  const text = await files.readTextFile(settingsPath);
  if (text === null) throw new ReportError("settings.json was not found");
  const next = mergeSettings(text, layoutName, changes);
  await files.writeTextFile(settingsPath, next, text);
  if ((await files.readTextFile(settingsPath)) !== next) throw new ReportError("settings.json changed while it was being saved");
  return { previous: text, next };
}

// Writes the layout's root picture, reads it back, and returns the text it replaced and the text it wrote.
export async function setWallpaper(files, layoutPath, layoutName, picture) {
  refuseShipped(layoutName);
  const text = await files.readTextFile(layoutPath);
  if (text === null) throw new ReportError(`${layoutName}.json was not found`);
  const next = withWallpaper(text, picture);
  await files.writeTextFile(layoutPath, next, text);
  if ((await files.readTextFile(layoutPath)) !== next) throw new ReportError("the layout changed while it was being saved");
  return { previous: text, next };
}

// The layout is written first, then settings.json. If the settings write fails, the layout is restored
// to the text read before it. The caller switches the layout only when this resolves. `pictures` is null
// while the folder has not been listed yet.
export async function applyAppearance(files, paths, layoutName, preset, pictures) {
  refuseShipped(layoutName);
  const problem = validatePreset(preset);
  if (problem) throw new ReportError(`the preset ${problem}`);
  if (preset.wallpaper) {
    if (pictures === null) throw new ReportError("the pictures are still loading");
    if (missingWallpaper(preset.wallpaper, pictures, true)) throw new ReportError(`the wallpaper “${label(preset.wallpaper)}” is missing`);
  }
  const layout = preset.wallpaper === undefined ? null : await setWallpaper(files, paths.layout, layoutName, preset.wallpaper);
  try {
    await setOptions(files, paths.settings, layoutName, optionsOf(preset));
  } catch {
    if (!layout) throw new ReportError("the look could not be applied");
    try {
      await files.writeTextFile(paths.layout, layout.previous, layout.next);
    } catch {
      throw new ReportError("the look could not be applied and the wallpaper could not be put back");
    }
    throw new ReportError("the look could not be applied; the wallpaper was put back");
  }
}
