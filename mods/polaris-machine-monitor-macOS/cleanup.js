const sep = "/";

function isAbsolute(p) {
  return typeof p === "string" && p.startsWith("/");
}

// Herdr's mod runtime cannot load Node builtins, so these cover only the POSIX forms this module uses.
// A ".." segment is refused rather than collapsed: the module is fail-closed.
function resolve(p) {
  if (!isAbsolute(p)) throw new Error("path must be absolute");
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  if (parts.includes("..")) throw new Error("path must not contain .. segments");
  return "/" + parts.join("/");
}

function join(...parts) {
  return resolve(parts.filter((s) => s !== "").join("/"));
}

function basename(p) {
  const n = resolve(p);
  return n === "/" ? "" : n.slice(n.lastIndexOf("/") + 1);
}

function dirname(p) {
  const n = resolve(p);
  const i = n.lastIndexOf("/");
  return i === 0 ? "/" : n.slice(0, i);
}

function relative(from, to) {
  const a = resolve(from);
  const b = resolve(to);
  if (a === b) return "";
  const prefix = a === "/" ? "/" : a + "/";
  if (!b.startsWith(prefix)) throw new Error("path is outside its root");
  return b.slice(prefix.length);
}

const DU = "/usr/bin/du";
const OSASCRIPT = "/usr/bin/osascript";
const EMPTY_TRASH_SCRIPT = 'tell application "Finder" to empty the trash';
const NPM_CLEAN_ARGS = ["cache", "clean", "--force"];
const NPM_CLEAN_TIMEOUT_MS = 2 * 60 * 1000;
const FINDER_DENIED = /-1743|Not authorized to send Apple events/;
const MAX_TRASH_NAME_TRIES = 1000;
const MAX_PLAN_AGE_MS = 10 * 60 * 1000;

function layout(home) {
  if (typeof home !== "string" || !isAbsolute(home)) throw new Error("home must be an absolute path");
  const h = resolve(home);
  if (h === "/") throw new Error("home must not be the filesystem root");
  return {
    home: h,
    npm: join(h, ".npm", "_cacache"),
    npmHome: join(h, ".npm"),
    caches: join(h, "Library", "Caches"),
    derived: join(h, "Library", "Developer", "Xcode", "DerivedData"),
    trash: join(h, ".Trash"),
  };
}

function byPath(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

// The token is the canonical serialization itself, not a digest: fixed key order, sorted items,
// compared exactly. It is never shown to the user; the two-step confirmation is the real guard.
function tokenFor(home, createdAt, items) {
  return JSON.stringify({
    home,
    createdAt,
    items: [...items].sort(byPath).map(({ kind, path, sizeKb, itemCount }) => ({ kind, path, sizeKb, itemCount })),
  });
}

function finderError(out) {
  const detail = String(out.stderr ?? "").trim();
  if (FINDER_DENIED.test(detail)) {
    return "Finder did not allow Polaris to empty the Trash. Allow it under System Settings > Privacy & Security > Automation, then try again.";
  }
  return `osascript exited with ${out.code}${detail ? `: ${detail}` : ""}`;
}

export function createCleanup({ run, fs, home, now = Date.now, maxPlanAgeMs = MAX_PLAN_AGE_MS }) {
  const pinnedHome = home == null ? null : layout(home).home;

  function layoutFor(h) {
    const r = layout(h);
    if (pinnedHome !== null && r.home !== pinnedHome) throw new Error("this cleanup was created for another home");
    return r;
  }

  function planRefusal(p, confirmation) {
    if (typeof p?.token !== "string" || confirmation !== p.token) {
      return "confirmation does not match this plan; nothing was run";
    }
    if (!Array.isArray(p.items)) return "plan has no items; nothing was run";
    if (pinnedHome !== null && p.home !== pinnedHome) return "plan is for another home; nothing was run";
    const age = now() - p.createdAt;
    if (!Number.isFinite(age) || age < 0) return "plan time is not valid; re-plan required";
    if (age > maxPlanAgeMs) return "plan is too old; re-plan required";
    if (tokenFor(p.home, p.createdAt, p.items) !== p.token) return "plan does not match its token; nothing was run";
    return null;
  }

  async function sizeOf(path) {
    const out = await run(DU, ["-sk", path]);
    if (out.code !== 0) throw new Error(`du exited with ${out.code}: ${String(out.stderr ?? "").trim()}`);
    const match = /^(\d+)\s/.exec(String(out.stdout ?? ""));
    if (!match) throw new Error("du output not understood");
    return Number(match[1]);
  }

  async function lstatOrNull(path) {
    try {
      return await fs.lstat(path);
    } catch (err) {
      if (err.code === "ENOENT") return null;
      throw err;
    }
  }

  async function statOrThrow(path, label) {
    try {
      return await fs.lstat(path);
    } catch (err) {
      throw Object.assign(new Error(`${label} is missing (${err.code ?? err.message})`), { code: err.code });
    }
  }

  // An allowlisted root must resolve to its own place under the real home. A root that is a symlink,
  // or that points anywhere else (for example at home itself), would turn its children into home's children.
  async function trustedRoot(r, dir) {
    const real = await fs.realpath(dir);
    const expected = join(await fs.realpath(r.home), relative(r.home, dir));
    if (real !== expected) throw new Error(`${relative(r.home, dir)} does not resolve to its own folder under home`);
    return real;
  }

  async function checkNpm(r) {
    const label = "npm cache";
    for (const p of [r.npmHome, r.npm]) {
      const st = await statOrThrow(p, label);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${label} is not a real folder`);
    }
    const out = await run("npm", ["config", "get", "cache"], { cwd: r.home });
    if (out.code !== 0) throw new Error(`npm config get cache exited with ${out.code}`);
    const configured = String(out.stdout ?? "").trim();
    if (configured !== r.npmHome) throw new Error(`npm uses ${configured}, not ${r.npmHome}; not offered`);
    return r.npm;
  }

  async function checkTrash(r, path) {
    if (typeof path !== "string" || !isAbsolute(path)) throw new Error("path must be absolute");
    const p = resolve(path);
    if (p === "/" || p === r.home) throw new Error("refuses the filesystem root or the home folder");
    if (p === r.caches || p === r.derived || p === r.npm) throw new Error("refuses an allowlist root itself");
    const parent = dirname(p);
    if (parent !== r.caches && parent !== r.derived) throw new Error("outside the allowlist");
    const root = await trustedRoot(r, parent);
    await statOrThrow(p, "target");
    let real;
    try {
      real = await fs.realpath(p);
    } catch (err) {
      throw new Error(`cannot resolve, dangling or missing (${err.code ?? err.message})`);
    }
    if (real === root || !real.startsWith(root + sep)) throw new Error("resolves outside its allowlisted root");
    return p;
  }

  async function plan(home, selections = []) {
    const r = layoutFor(home);
    const items = [];
    const refused = [];
    const seen = new Set();
    for (const sel of selections) {
      let target;
      try {
        if (sel?.type === "npm-cache") target = { kind: "npm-cache", path: await checkNpm(r) };
        else if (sel?.type === "path") {
          target = { kind: "trash", path: await checkTrash(r, sel.path) };
          await trashReady(r);
        } else throw new Error("unknown selection");
      } catch (err) {
        refused.push({ selection: sel, reason: err.message });
        continue;
      }
      if (seen.has(target.path)) continue;
      seen.add(target.path);
      try {
        items.push({ ...target, sizeKb: await sizeOf(target.path) });
      } catch (err) {
        refused.push({ path: target.path, reason: `size unknown: ${err.message}` });
      }
    }
    items.sort(byPath);
    const createdAt = now();
    return { home: r.home, createdAt, items, refused, token: tokenFor(r.home, createdAt, items) };
  }

  // A missing .Trash has nowhere to move to, so it refuses too. A symlinked or foreign .Trash throws.
  async function trashReady(r) {
    if ((await checkTrashFolder(r)) === null) throw new Error("Trash is missing; nothing was moved");
  }

  async function moveToTrash(r, path) {
    const name = basename(path);
    for (let n = 1; n <= MAX_TRASH_NAME_TRIES; n++) {
      const dest = join(r.trash, n === 1 ? name : `${name} ${n}`);
      if ((await lstatOrNull(dest)) === null) {
        // fs.rename must fail when dest exists; a plain POSIX rename would overwrite it.
        await fs.rename(path, dest);
        return dest;
      }
    }
    throw new Error("no free name in the Trash");
  }

  async function execute(p, confirmation) {
    const items = Array.isArray(p?.items) ? p.items : [];
    const refusal = planRefusal(p, confirmation);
    if (refusal) return items.map((item) => ({ path: item.path, ok: false, error: refusal }));

    const r = layoutFor(p.home);
    const problems = new Map();
    for (const item of items) {
      try {
        if (item.kind === "npm-cache") await checkNpm(r);
        else {
          await checkTrash(r, item.path);
          await trashReady(r);
        }
        const sizeKb = await sizeOf(item.path);
        if (sizeKb !== item.sizeKb) throw new Error(`size changed from ${item.sizeKb} to ${sizeKb} KB`);
      } catch (err) {
        problems.set(item.path, err.message);
      }
    }
    if (problems.size > 0) {
      return items.map((item) => ({
        path: item.path,
        ok: false,
        error: problems.has(item.path)
          ? `stale plan: ${problems.get(item.path)}; re-plan required`
          : "not run: another item in this plan is stale; re-plan required",
      }));
    }

    // The du pass can take a while, so the plan age is checked again before anything moves.
    const lateRefusal = planRefusal(p, confirmation);
    if (lateRefusal) return items.map((item) => ({ path: item.path, ok: false, error: lateRefusal }));

    const results = [];
    for (const item of items) {
      try {
        if (item.kind === "npm-cache") {
          await checkNpm(r);
          let out;
          try {
            out = await run("npm", [...NPM_CLEAN_ARGS, "--cache", r.npmHome], { cwd: r.home, timeout: NPM_CLEAN_TIMEOUT_MS });
          } catch (err) {
            throw new Error(`npm cache clean did not finish (${err.message}); part of the cache may already be removed, re-plan to see what remains`);
          }
          if (out.code !== 0) throw new Error(`npm cache clean exited with ${out.code}: ${String(out.stderr ?? "").trim()}`);
        } else {
          await checkTrash(r, item.path);
          await trashReady(r);
          await moveToTrash(r, item.path);
        }
        results.push({ path: item.path, ok: true, error: null });
      } catch (err) {
        results.push({ path: item.path, ok: false, error: err.message });
      }
    }
    return results;
  }

  async function childrenOf(dir, errors) {
    try {
      return (await fs.readdir(dir)).map((name) => join(dir, name));
    } catch (err) {
      if (err.code !== "ENOENT") errors.push({ root: dir, error: err.message });
      return [];
    }
  }

  async function describe(item) {
    try {
      return { ...item, sizeKb: await sizeOf(item.path), error: null };
    } catch (err) {
      return { ...item, sizeKb: null, error: err.message };
    }
  }

  async function offer(home) {
    const r = layoutFor(home);
    const errors = [];
    const candidates = [];
    try {
      await checkNpm(r);
      candidates.push({ kind: "npm-cache", path: r.npm });
    } catch (err) {
      if (err.code !== "ENOENT") errors.push({ root: r.npm, error: err.message });
    }
    for (const dir of [r.derived, r.caches]) {
      try {
        await trustedRoot(r, dir);
      } catch (err) {
        if (err.code !== "ENOENT") errors.push({ root: dir, error: err.message });
        continue;
      }
      for (const path of await childrenOf(dir, errors)) candidates.push({ kind: "trash", path });
    }
    const items = [];
    for (const candidate of candidates) items.push(await describe(candidate));
    return { items, errors };
  }

  async function checkTrashFolder(r) {
    const st = await lstatOrNull(r.trash);
    if (st === null) return null;
    if (st.isSymbolicLink()) throw new Error(".Trash is a symbolic link; refused");
    if (!st.isDirectory()) throw new Error(".Trash is not a folder; refused");
    const real = await fs.realpath(r.trash);
    if (real !== join(await fs.realpath(r.home), ".Trash")) throw new Error(".Trash does not resolve to <home>/.Trash; refused");
    return real;
  }

  async function offerTrash(home) {
    const r = layoutFor(home);
    if ((await checkTrashFolder(r)) === null) return null;
    const sizeKb = await sizeOf(r.trash);
    const itemCount = (await fs.readdir(r.trash)).length;
    return { path: r.trash, sizeKb, itemCount };
  }

  async function planTrash(home) {
    const r = layoutFor(home);
    const offered = await offerTrash(home);
    if (offered === null) throw new Error("Trash is missing; nothing to empty");
    if (offered.itemCount === 0) throw new Error("Trash is already empty");
    const createdAt = now();
    const items = [{ kind: "empty-trash", path: r.trash, sizeKb: offered.sizeKb, itemCount: offered.itemCount }];
    return { home: r.home, createdAt, items, itemCount: offered.itemCount, token: tokenFor(r.home, createdAt, items) };
  }

  async function executeTrash(p, confirmation) {
    const refusal = planRefusal(p, confirmation);
    if (refusal) return { ok: false, error: refusal };
    const [item] = p.items;
    if (p.items.length !== 1 || item.kind !== "empty-trash") return { ok: false, error: "not an empty-Trash plan; nothing was run" };
    const r = layoutFor(p.home);
    try {
      if ((await checkTrashFolder(r)) === null) return { ok: false, error: "Trash is missing; nothing was run" };
      const sizeKb = await sizeOf(r.trash);
      if (sizeKb !== item.sizeKb) {
        return { ok: false, error: `stale plan: size changed from ${item.sizeKb} to ${sizeKb} KB; re-plan required` };
      }
      // Finder empties every volume's Trash, so an item count change matters even when the size did not move.
      const itemCount = (await fs.readdir(r.trash)).length;
      if (itemCount !== item.itemCount) {
        return { ok: false, error: `stale plan: item count changed from ${item.itemCount} to ${itemCount}; re-plan required` };
      }
    } catch (err) {
      return { ok: false, error: `stale plan: ${err.message}; re-plan required` };
    }
    try {
      const out = await run(OSASCRIPT, ["-e", EMPTY_TRASH_SCRIPT]);
      if (out.code !== 0) return { ok: false, error: finderError(out) };
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: `could not start osascript: ${err.message}` };
    }
  }

  return { offer, plan, execute, offerTrash, planTrash, executeTrash };
}
