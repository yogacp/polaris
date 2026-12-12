const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const explorer = path.join(__dirname, "../../mods/polaris-explorer");
const loaded = import("../../mods/polaris-explorer/icons.js");
const map = JSON.parse(fs.readFileSync(path.join(explorer, "icons/icon-map.json"), "utf8"));
const file = (name) => ({ name, isDir: false });
const folder = (name) => ({ name, isDir: true });

test("folders use the git and package icons, others the plain folder icon", async () => {
  const { iconFor } = await loaded;
  assert.equal(iconFor(folder(".git")), "folder-git.svg");
  assert.equal(iconFor(folder("node_modules")), "folder-package.svg");
  assert.equal(iconFor(folder("src")), "folder.svg");
  assert.equal(iconFor(folder("open")), "folder.svg");
});

test("files pick the icon by exact name first, then by extension, ignoring case", async () => {
  const { iconFor } = await loaded;
  assert.equal(iconFor(file("Dockerfile")), "file-config.svg");
  assert.equal(iconFor(file(".gitignore")), "file-git.svg");
  assert.equal(iconFor(file("package-lock.json")), "file-secret.svg");
  assert.equal(iconFor(file("photo.JPG")), "file-image.svg");
  assert.equal(iconFor(file("backup.tar.gz")), "file-archive.svg");
});

test("unknown names and extensions fall back to the generic file icon", async () => {
  const { iconFor } = await loaded;
  assert.equal(iconFor(file("notes")), "file-generic.svg");
  assert.equal(iconFor(file("weird.xyz")), "file-generic.svg");
  assert.equal(iconFor(file(".env")), "file-generic.svg");
  assert.equal(iconFor(file("constructor")), "file-generic.svg");
  assert.equal(iconFor(file("a.constructor")), "file-generic.svg");
});

test("the icon tables agree with icons/icon-map.json, except the open-folder entry rows do not use", async () => {
  const { iconFor } = await loaded;
  for (const [name, icon] of Object.entries(map.folders).filter(([name]) => name !== "open")) {
    assert.equal(iconFor(folder(name)), icon, name);
  }
  for (const [name, icon] of Object.entries(map.filenames)) assert.equal(iconFor(file(name)), icon, name);
  for (const [ext, icon] of Object.entries(map.extensions)) assert.equal(iconFor(file(`x.${ext}`)), icon, ext);
  assert.equal(iconFor(folder("plain")), map.default_folder);
  assert.equal(iconFor(file("plain")), map.default_file);
});

test("every icon the map can return exists in the icons folder", () => {
  const values = [map.default_file, map.default_folder, ...Object.values(map.folders), ...Object.values(map.extensions), ...Object.values(map.filenames)];
  for (const icon of new Set(values)) {
    assert.ok(fs.existsSync(path.join(explorer, "icons", icon)), icon);
  }
});
