import { test } from "node:test";
import assert from "node:assert/strict";
import { createFsAdapter } from "../../mods/polaris-machine-monitor-macOS/fs-adapter.js";

const HOME = "/h";
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const missing = (path) => ({ code: 1, stdout: "", stderr: `stat: ${path}: stat: No such file or directory\n` });

// A fake filesystem: path -> { type, ino }. mv -n semantics: an existing destination is kept and the
// move exits 0, exactly as /bin/mv does. onMove runs after a successful move (used to recreate a source
// or to change what realpath reports). realpaths maps a path to its resolved form; null makes realpath fail.
function fakeRun(files, { onMove, mvCode = 0, mvCopies = false, realpaths = {} } = {}) {
  const calls = [];
  let nextIno = 1000;
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (command === "/usr/bin/stat") {
      const entry = files.get(args.at(-1));
      return entry ? ok(`${entry.ino} ${entry.type}\n`) : missing(args.at(-1));
    }
    if (command === "/bin/mv") {
      if (mvCode !== 0) return { code: mvCode, stdout: "", stderr: "mv: permission denied" };
      const [from, to] = args.slice(-2);
      if (!files.has(from)) return { code: 1, stdout: "", stderr: `mv: ${from}: No such file or directory` };
      if (!files.has(to)) {
        const entry = files.get(from);
        files.set(to, mvCopies ? { type: entry.type, ino: nextIno++ } : entry);
        files.delete(from);
        onMove?.(from, to, files, realpaths);
      }
      return ok();
    }
    if (command === "/bin/realpath") {
      const path = args[0];
      if (!(path in realpaths)) return ok(`${path}\n`);
      const real = realpaths[path];
      return real === null ? { code: 1, stdout: "", stderr: `realpath: ${path}: Permission denied` } : ok(`${real}\n`);
    }
    throw new Error(`unexpected command ${command}`);
  };
  return { run, calls };
}

const adapter = (run) => createFsAdapter({ run, readdir: async () => [], home: HOME });

test("lstat reports a symbolic link, a directory, and a missing path as ENOENT", async () => {
  const files = new Map([["/h/link", { type: "Symbolic Link", ino: "1" }], ["/h/dir", { type: "Directory", ino: "2" }]]);
  const fs = adapter(fakeRun(files).run);
  assert.equal((await fs.lstat("/h/link")).isSymbolicLink(), true);
  assert.equal((await fs.lstat("/h/dir")).isDirectory(), true);
  await assert.rejects(fs.lstat("/h/nope"), (err) => err.code === "ENOENT");
});

test("every macOS command runs by absolute path, never through a PATH lookup", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "7" }], ["/h", { type: "Directory", ino: "1" }]]);
  const { run, calls } = fakeRun(files);
  const fs = adapter(run);
  await fs.lstat("/h/src");
  await fs.realpath("/h");
  await fs.rename("/h/src", "/h/.Trash/dst");
  assert.deepEqual(calls.map((c) => c[0]), [
    "/usr/bin/stat",
    "/bin/realpath",
    "/usr/bin/stat",
    "/usr/bin/stat",
    "/bin/mv",
    "/bin/realpath",
    "/bin/realpath",
    "/usr/bin/stat",
  ]);
});

test("realpath refuses a relative path before running anything", async () => {
  const { run, calls } = fakeRun(new Map());
  const fs = adapter(run);
  await assert.rejects(fs.realpath("relative/path"), /absolute path/);
  assert.equal(calls.length, 0);
});

test("rename refuses an existing destination before mv runs, and nothing moves", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }], ["/h/.Trash/src", { type: "Directory", ino: "2" }]]);
  const { run, calls } = fakeRun(files);
  const fs = adapter(run);
  await assert.rejects(fs.rename("/h/src", "/h/.Trash/src"), (err) => err.code === "EEXIST");
  assert.equal(calls.some((c) => c[0] === "/bin/mv"), false);
  assert.equal(calls.some((c) => c[0] === "/bin/realpath"), false);
  assert.equal(files.get("/h/src").ino, "1");
  assert.equal(files.get("/h/.Trash/src").ino, "2");
});

test("rename refuses before anything runs when no home folder is configured", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  const { run, calls } = fakeRun(files);
  const fs = createFsAdapter({ run, readdir: async () => [] });
  await assert.rejects(fs.rename("/h/src", "/h/.Trash/src"), /no absolute home folder configured; nothing was moved/);
  assert.equal(calls.length, 0);
});

test("rename succeeds when the item lands in realpath(home)/.Trash with the source's inode", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  await adapter(fakeRun(files).run).rename("/h/src", "/h/.Trash/src");
  assert.equal(files.get("/h/.Trash/src").ino, "1");
  assert.equal(files.has("/h/src"), false);
});

test("rename fails when a folder appears at the destination after the check and mv moves the item into it", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  const { run: statRun } = fakeRun(files);
  const run = async (command, args) => {
    if (command !== "/bin/mv") return statRun(command, args);
    files.set("/h/.Trash/src", { type: "Directory", ino: "5" });
    files.set("/h/.Trash/src/src", files.get("/h/src"));
    files.delete("/h/src");
    return ok();
  };
  await assert.rejects(adapter(run).rename("/h/src", "/h/.Trash/src"), (err) => err.code === "EEXIST" && /not the moved item/.test(err.message));
  assert.equal(files.has("/h/.Trash/src/src"), true);
});

test("rename succeeds when the source is gone after mv -n", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  await adapter(fakeRun(files).run).rename("/h/src", "/h/.Trash/src");
  assert.equal(files.get("/h/.Trash/src").ino, "1");
  assert.equal(files.has("/h/src"), false);
});

test("rename succeeds when the app recreates the source right after the move (inode decides, not existence)", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  const onMove = (from, _to, map) => map.set(from, { type: "Directory", ino: "99" });
  await adapter(fakeRun(files, { onMove }).run).rename("/h/src", "/h/.Trash/src");
  assert.equal(files.get("/h/.Trash/src").ino, "1");
  assert.equal(files.get("/h/src").ino, "99");
});

test("rename reports a copy across volumes as a failure, since the item is not the one that was moved", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  await assert.rejects(adapter(fakeRun(files, { mvCopies: true }).run).rename("/h/src", "/h/.Trash/src"), (err) => err.code === "EEXIST");
  assert.equal(files.has("/h/.Trash/src"), true);
});

test("rename fails when mv exits 0 but nothing is at the destination", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  const run = async (command, args) => {
    if (command === "/bin/mv") return ok();
    return fakeRun(files).run(command, args);
  };
  await assert.rejects(adapter(run).rename("/h/src", "/h/.Trash/src"), (err) => err.code === "ENOENT" && /nothing at/.test(err.message));
});

test("rename reports mv's own failure with its stderr", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  await assert.rejects(adapter(fakeRun(files, { mvCode: 1 }).run).rename("/h/src", "/h/.Trash/src"), /mv exited with 1: mv: permission denied/);
});

test("rename reports the location and does not move back when the Trash resolves outside home after the move", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  const onMove = (_from, _to, _map, realpaths) => {
    realpaths["/h/.Trash"] = "/Volumes/Other/.Trash";
  };
  const fs = adapter(fakeRun(files, { onMove }).run);
  await assert.rejects(
    fs.rename("/h/src", "/h/.Trash/src"),
    (err) => /^moved to an unexpected location: \/Volumes\/Other\/\.Trash\/src \(expected the Trash at \/h\/\.Trash\)/.test(err.message),
  );
  assert.equal(files.get("/h/.Trash/src").ino, "1");
  assert.equal(files.has("/h/src"), false);
});

test("rename fails closed when the Trash folder cannot be resolved after the move", async () => {
  const files = new Map([["/h/src", { type: "Directory", ino: "1" }]]);
  const onMove = (_from, _to, _map, realpaths) => {
    realpaths["/h/.Trash"] = null;
  };
  const fs = adapter(fakeRun(files, { onMove }).run);
  await assert.rejects(fs.rename("/h/src", "/h/.Trash/src"), /could not verify where \/h\/\.Trash\/src was moved .* it was not moved back/);
  assert.equal(files.has("/h/.Trash/src"), true);
});

test("readdir maps a missing folder to ENOENT when the error carries only a message", async () => {
  const fs = createFsAdapter({ run: async () => ok(), readdir: async () => { throw new Error("No such file or directory"); }, home: HOME });
  await assert.rejects(fs.readdir("/h/none"), (err) => err.code === "ENOENT");
});
