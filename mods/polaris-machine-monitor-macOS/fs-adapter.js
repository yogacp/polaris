// The fs surface cleanup.js needs, built on the same run() the readings use. Herdr's fs module has no
// lstat, realpath or rename, and Node's fs.rename overwrites its destination, so each call goes through
// an absolute macOS binary with an argv array (no PATH lookup, no shell).
//
// rename is `mv -n`, which can exit 0 without moving anything, or move the item into a folder that
// appeared at the destination. So an existing destination is refused before mv runs. After mv, the folder
// that holds the item must be realpath(home)/.Trash and the destination must hold the source's own inode
// (read before the move). A process that recreates the source right after the move does not turn a good
// move into a failure. A copy across volumes is reported as a failure, not as success. The checks run
// after the move, so a race can still move an item to the wrong place; the failure reports where it went.
// renamex_np with RENAME_EXCL would prevent it but needs a native helper.

const STAT = "/usr/bin/stat";
const REALPATH = "/bin/realpath";
const MV = "/bin/mv";
const NOT_FOUND = /No such file or directory/;

function asNotFound(out, path) {
  const detail = String(out.stderr ?? "").trim();
  if (NOT_FOUND.test(detail)) return Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  return new Error(`exited with ${out.code}${detail ? `: ${detail}` : ""}`);
}

export function createFsAdapter({ run, readdir, home }) {
  async function lstat(path) {
    const out = await run(STAT, ["-f", "%i %HT", path]);
    if (out.code !== 0) throw asNotFound(out, path);
    const match = /^(\d+) (.+)$/.exec(String(out.stdout ?? "").trim());
    if (!match) throw new Error(`stat output not understood for ${path}`);
    const [, ino, type] = match;
    return {
      ino,
      isSymbolicLink: () => type === "Symbolic Link",
      isDirectory: () => type === "Directory",
    };
  }

  async function lstatOrNull(path) {
    try {
      return await lstat(path);
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
  }

  async function realpath(path) {
    if (!path.startsWith("/")) throw new Error("realpath needs an absolute path");
    const out = await run(REALPATH, [path]);
    if (out.code !== 0) throw asNotFound(out, path);
    return String(out.stdout ?? "").replace(/\r?\n$/, "");
  }

  async function assertLandedInTrash(to) {
    const cut = to.lastIndexOf("/");
    const dir = to.slice(0, cut) || "/";
    const name = to.slice(cut + 1);
    let expected;
    let actual;
    try {
      expected = `${await realpath(home)}/.Trash`;
      actual = await realpath(dir);
    } catch (err) {
      throw new Error(`could not verify where ${to} was moved (${err.message}); it was not moved back`);
    }
    if (actual !== expected) {
      throw new Error(`moved to an unexpected location: ${actual}/${name} (expected the Trash at ${expected}); it was not moved back`);
    }
  }

  return {
    lstat,
    realpath,
    async readdir(path) {
      try {
        return await readdir(path);
      } catch (err) {
        if (!err.code && NOT_FOUND.test(String(err.message))) err.code = "ENOENT";
        throw err;
      }
    },
    async rename(from, to) {
      if (typeof home !== "string" || !home.startsWith("/")) throw new Error("no absolute home folder configured; nothing was moved");
      const source = await lstat(from);
      if ((await lstatOrNull(to)) !== null) throw Object.assign(new Error(`not moved: ${to} already exists`), { code: "EEXIST" });
      const out = await run(MV, ["-n", "--", from, to]);
      if (out.code !== 0) throw new Error(`mv exited with ${out.code}: ${String(out.stderr ?? "").trim()}`);
      await assertLandedInTrash(to);
      const dest = await lstatOrNull(to);
      if (dest === null) throw Object.assign(new Error(`not moved: nothing at ${to} after mv`), { code: "ENOENT" });
      if (dest.ino !== source.ino) {
        throw Object.assign(new Error(`moved to an unexpected location: ${to} is not the moved item (mv may have moved it into a folder)`), { code: "EEXIST" });
      }
    },
  };
}
