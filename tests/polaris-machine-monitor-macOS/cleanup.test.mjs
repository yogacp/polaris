import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname } from "node:path";
import { createCleanup } from "../../mods/polaris-machine-monitor-macOS/cleanup.js";

const HOME = "/h";
const CACHES = "/h/Library/Caches";
const DERIVED = "/h/Library/Developer/Xcode/DerivedData";
const NPM = "/h/.npm/_cacache";
const NPM_HOME = "/h/.npm";
const TRASH = "/h/.Trash";
const NOW = 1_000_000;
const SCRIPT = 'tell application "Finder" to empty the trash';

function makeFs(spec) {
  const entries = new Map();
  for (const [p, v] of Object.entries(spec)) {
    const parts = p.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const anc = "/" + parts.slice(0, i).join("/");
      if (!entries.has(anc)) entries.set(anc, { type: "dir" });
    }
    entries.set(p, typeof v === "string" ? { type: v } : { type: "link", target: v.link });
  }
  const notFound = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
  const resolvePath = (p) => {
    const parts = p.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < parts.length; i++) {
      const next = `${cur}/${parts[i]}`;
      const e = entries.get(next);
      if (!e) throw notFound(p);
      if (e.type === "link") return resolvePath([e.target, ...parts.slice(i + 1)].join("/"));
      cur = next;
    }
    return cur;
  };
  const renames = [];
  const failRename = new Set();
  const fs = {
    async lstat(p) {
      const e = entries.get(p);
      if (!e) throw notFound(p);
      return { isSymbolicLink: () => e.type === "link", isDirectory: () => e.type === "dir" };
    },
    async realpath(p) {
      return resolvePath(p);
    },
    async readdir(p) {
      const real = resolvePath(p);
      const e = entries.get(real);
      if (!e || e.type !== "dir") throw notFound(p);
      return [...entries.keys()]
        .filter((k) => k.startsWith(real + "/") && !k.slice(real.length + 1).includes("/"))
        .map((k) => k.slice(real.length + 1));
    },
    async rename(from, to) {
      renames.push({ from, to });
      if (failRename.has(from)) throw Object.assign(new Error(`EPERM: ${from}`), { code: "EPERM" });
      if (!entries.has(from)) throw notFound(from);
      if (entries.has(to)) throw Object.assign(new Error(`EEXIST: ${to}`), { code: "EEXIST" });
      if (!entries.has(dirname(to))) throw notFound(dirname(to));
      for (const k of [...entries.keys()]) {
        if (k === from || k.startsWith(from + "/")) {
          const v = entries.get(k);
          entries.delete(k);
          entries.set(to + k.slice(from.length), v);
        }
      }
    },
  };
  return { fs, entries, renames, failRename };
}

function makeRun({ sizes = {}, npmCode = 0, npmStderr = "", npmConfigured = NPM_HOME, osascript = { code: 0, stdout: "", stderr: "" } } = {}) {
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args: [...args], options });
    if (command === "/usr/bin/du") {
      const path = args[args.length - 1];
      if (sizes[path] === undefined || sizes[path] === null) {
        return { code: 1, stdout: "", stderr: `du: ${path}: No such file or directory` };
      }
      return { code: 0, stdout: `${sizes[path]}\t${path}\n`, stderr: "" };
    }
    if (command === "npm" && args[0] === "config") return { code: 0, stdout: `${npmConfigured}\n`, stderr: "" };
    if (command === "npm" && args[0] === "cache") return { code: npmCode, stdout: "", stderr: npmStderr };
    if (command === "/usr/bin/osascript") {
      if (osascript === "throw") throw new Error("spawn failed");
      return osascript;
    }
    return { code: 127, stdout: "", stderr: "unexpected command" };
  };
  return { run, calls, sizes };
}

const DEFAULT_FS = {
  [HOME]: "dir",
  [CACHES]: "dir",
  [`${CACHES}/com.a`]: "dir",
  [`${CACHES}/com.b`]: "dir",
  [TRASH]: "dir",
  [NPM]: "dir",
};

function setup({ spec = {}, fsSpec, sizes = {}, npmCode, npmStderr, npmConfigured, osascript, pin = true } = {}) {
  const fakeFs = makeFs({ ...(fsSpec ?? DEFAULT_FS), ...spec });
  const fakeRun = makeRun({
    sizes: { [NPM]: 100, [`${CACHES}/com.a`]: 10, [`${CACHES}/com.b`]: 20, ...sizes },
    npmCode,
    npmStderr,
    npmConfigured,
    osascript,
  });
  const clock = { now: NOW };
  const cleanup = createCleanup({ run: fakeRun.run, fs: fakeFs.fs, home: pin ? HOME : undefined, now: () => clock.now });
  return { cleanup, clock, ...fakeFs, ...fakeRun };
}

const npmCleanCalls = (t) => t.calls.filter((c) => c.command === "npm" && c.args[0] === "cache");

test("offer lists the npm cache and each Caches child, never the Caches folder itself", async () => {
  const t = setup({ spec: { [DERIVED]: "dir", [`${DERIVED}/Proj-abc`]: "dir" }, sizes: { [`${DERIVED}/Proj-abc`]: 300 } });
  const { items, errors } = await t.cleanup.offer(HOME);
  const paths = items.map((i) => i.path).sort();
  assert.deepEqual(paths, [`${CACHES}/com.a`, `${CACHES}/com.b`, `${DERIVED}/Proj-abc`, NPM].sort());
  assert.equal(paths.includes(CACHES), false);
  assert.equal(paths.includes(DERIVED), false);
  assert.deepEqual(errors, []);
  assert.equal(items.find((i) => i.path === `${CACHES}/com.a`).sizeKb, 10);
});

test("DerivedData is offered only when it exists", async () => {
  const t = setup();
  const { items } = await t.cleanup.offer(HOME);
  assert.equal(items.some((i) => i.path.startsWith(DERIVED)), false);
  assert.equal(items.length, 3);
});

test("an unreadable size is shown as unknown, not as 0", async () => {
  const t = setup({ sizes: { [`${CACHES}/com.b`]: null } });
  const { items } = await t.cleanup.offer(HOME);
  const b = items.find((i) => i.path === `${CACHES}/com.b`);
  assert.equal(b.sizeKb, null);
  assert.match(b.error, /du exited with 1/);
});

test("npm cache is not offered when .npm/_cacache is a symbolic link", async () => {
  const t = setup({ spec: { [NPM]: { link: "/elsewhere/cache" } } });
  const { items, errors } = await t.cleanup.offer(HOME);
  assert.equal(items.some((i) => i.kind === "npm-cache"), false);
  assert.match(errors[0].error, /not a real folder/);
});

test("npm cache is not offered when npm is configured to a cache other than <home>/.npm", async () => {
  const t = setup({ npmConfigured: "/Volumes/Ext/npm-cache" });
  const { items, errors } = await t.cleanup.offer(HOME);
  assert.equal(items.some((i) => i.kind === "npm-cache"), false);
  assert.match(errors[0].error, /npm uses \/Volumes\/Ext\/npm-cache, not \/h\/\.npm/);
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }]);
  assert.deepEqual(plan.items, []);
  assert.match(plan.refused[0].reason, /not \/h\/\.npm/);
  await t.cleanup.execute(plan, plan.token);
  assert.equal(npmCleanCalls(t).length, 0);
});

test("plan refuses paths outside the allowlisted roots and has no side effect", async () => {
  const t = setup({ spec: { "/h/Documents": "dir", "/h/Documents/keep": "dir", [`${CACHES}/com.a/sub`]: "dir" } });
  const plan = await t.cleanup.plan(HOME, [
    { type: "path", path: "/h/Documents/keep" },
    { type: "path", path: `${CACHES}/com.a/sub` },
    { type: "path", path: "/etc" },
  ]);
  assert.deepEqual(plan.items, []);
  assert.equal(plan.refused.length, 3);
  assert.match(plan.refused[0].reason, /outside the allowlist/);
  assert.equal(t.renames.length, 0);
  assert.equal(t.calls.every((c) => c.command === "/usr/bin/du"), true);
});

test("a symlink whose target is outside its root is refused", async () => {
  const t = setup({ spec: { "/h/Documents": "dir", "/h/Documents/keep": "dir", [`${CACHES}/evil`]: { link: "/h/Documents/keep" } } });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/evil` }]);
  assert.deepEqual(plan.items, []);
  assert.match(plan.refused[0].reason, /resolves outside its allowlisted root/);
});

test("a symlink whose target stays inside its root is planned and only the link is moved", async () => {
  const t = setup({ spec: { [`${CACHES}/alias`]: { link: `${CACHES}/com.a` } }, sizes: { [`${CACHES}/alias`]: 10 } });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/alias` }]);
  assert.equal(plan.items.length, 1);
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, true);
  assert.equal(t.entries.get(`${CACHES}/com.a`).type, "dir");
  assert.equal(t.entries.get(`${TRASH}/alias`).type, "link");
});

test("a dangling symlink is refused", async () => {
  const t = setup({ spec: { [`${CACHES}/gone`]: { link: "/h/nowhere" } } });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/gone` }]);
  assert.deepEqual(plan.items, []);
  assert.match(plan.refused[0].reason, /cannot resolve, dangling or missing/);
  assert.equal(t.renames.length, 0);
});

test("a root, the home folder, or the filesystem root is refused", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [
    { type: "path", path: CACHES },
    { type: "path", path: DERIVED },
    { type: "path", path: NPM },
    { type: "path", path: HOME },
    { type: "path", path: "/" },
    { type: "path", path: `${CACHES}/../..` },
  ]);
  assert.deepEqual(plan.items, []);
  const reasons = plan.refused.map((r) => r.reason);
  assert.equal(reasons.length, 6);
  assert.match(reasons[0], /allowlist root itself/);
  assert.match(reasons[1], /allowlist root itself/);
  assert.match(reasons[2], /allowlist root itself/);
  assert.match(reasons[3], /home folder/);
  assert.match(reasons[4], /filesystem root/);
  assert.match(reasons[5], /must not contain \.\. segments/);
  assert.equal(t.renames.length, 0);
});

test("a relative home or a home of / is rejected before anything is read", async () => {
  const t = setup({ pin: false });
  await assert.rejects(t.cleanup.plan("relative/home", []), /absolute path/);
  await assert.rejects(t.cleanup.plan("/", []), /filesystem root/);
  assert.equal(t.calls.length, 0);
});

test("Library/Caches symlinked to home: no item from home is offered, planned, or moved", async () => {
  const fsSpec = {
    [HOME]: "dir",
    [`${HOME}/Documents`]: "dir",
    [`${HOME}/Documents/keep.txt`]: "dir",
    [`${HOME}/Library`]: "dir",
    [CACHES]: { link: HOME },
    [TRASH]: "dir",
    [NPM]: "dir",
  };
  const t = setup({ fsSpec });
  const { items, errors } = await t.cleanup.offer(HOME);
  assert.deepEqual(items.map((i) => i.path), [NPM]);
  assert.match(errors[0].error, /Library\/Caches does not resolve to its own folder under home/);
  const plan = await t.cleanup.plan(HOME, [
    { type: "path", path: `${CACHES}/Documents` },
    { type: "path", path: `${HOME}/Documents/keep.txt` },
  ]);
  assert.deepEqual(plan.items, []);
  assert.equal(plan.refused.length, 2);
  assert.equal(t.renames.length, 0);
});

test("a Caches root swapped to a symlink after planning is refused at execute and nothing moves", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  t.entries.set(CACHES, { type: "link", target: HOME });
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /stale plan: Library\/Caches does not resolve/);
  assert.equal(t.renames.length, 0);
});

test("execute without the matching confirmation runs nothing", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }, { type: "path", path: `${CACHES}/com.a` }]);
  const missing = await t.cleanup.execute(plan, undefined);
  const wrong = await t.cleanup.execute(plan, "not-the-token");
  const empty = await t.cleanup.execute(plan, "");
  for (const results of [missing, wrong, empty]) {
    assert.equal(results.length, 2);
    assert.equal(results.every((r) => r.ok === false), true);
  }
  assert.equal(t.renames.length, 0);
  assert.equal(npmCleanCalls(t).length, 0);
});

test("a tampered size keeps the old token and is refused, so nothing moves", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }, { type: "path", path: `${CACHES}/com.a` }]);
  const tampered = { ...plan, items: plan.items.map((item) => ({ ...item, sizeKb: item.sizeKb + 1 })) };
  const results = await t.cleanup.execute(tampered, plan.token);
  assert.equal(results.length, 2);
  assert.equal(results.every((r) => r.ok === false), true);
  assert.match(results[0].error, /plan does not match its token/);
  assert.equal(t.renames.length, 0);
  assert.equal(npmCleanCalls(t).length, 0);
});

test("a confirmation taken from a different plan is refused", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  const other = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.b` }]);
  const results = await t.cleanup.execute(plan, other.token);
  assert.equal(results[0].ok, false);
  assert.equal(t.renames.length, 0);
});

test("changing createdAt breaks the token, so a plan cannot be made to look fresh", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  const results = await t.cleanup.execute({ ...plan, createdAt: plan.createdAt - 1 }, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /plan does not match its token/);
  assert.equal(t.renames.length, 0);
});

test("a plan older than the maximum age is refused", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  t.clock.now += 10 * 60 * 1000 + 1;
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /plan is too old/);
  assert.equal(t.renames.length, 0);
});

test("a plan made for one home is refused by a cleanup pinned to another home", async () => {
  const t = setup();
  const other = createCleanup({ run: t.run, fs: t.fs, home: "/other", now: () => NOW });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  const results = await other.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /plan is for another home/);
  await assert.rejects(other.plan(HOME, []), /created for another home/);
  assert.equal(t.renames.length, 0);
});

test("a stale plan is refused when a size changed since planning", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }, { type: "path", path: `${CACHES}/com.a` }]);
  t.sizes[`${CACHES}/com.a`] = 99;
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results.every((r) => r.ok === false), true);
  assert.match(results.find((r) => r.path === `${CACHES}/com.a`).error, /stale plan: size changed from 10 to 99 KB/);
  assert.match(results.find((r) => r.path === NPM).error, /not run/);
  assert.equal(t.renames.length, 0);
  assert.equal(npmCleanCalls(t).length, 0);
});

test("a stale plan is refused when a path vanished since planning", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "path", path: `${CACHES}/com.b` }]);
  t.entries.delete(`${CACHES}/com.b`);
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results.every((r) => r.ok === false), true);
  assert.match(results.find((r) => r.path === `${CACHES}/com.b`).error, /stale plan: target is missing/);
  assert.equal(t.renames.length, 0);
});

test("each item is re-checked immediately before its own move", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "path", path: `${CACHES}/com.b` }]);
  const moveOriginal = t.fs.rename;
  t.fs.rename = async (from, to) => {
    if (from === `${CACHES}/com.a`) t.entries.set(`${CACHES}/com.b`, { type: "link", target: HOME });
    return moveOriginal(from, to);
  };
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results.find((r) => r.path === `${CACHES}/com.a`).ok, true);
  const b = results.find((r) => r.path === `${CACHES}/com.b`);
  assert.equal(b.ok, false);
  assert.match(b.error, /resolves outside its allowlisted root/);
  assert.deepEqual(t.renames, [{ from: `${CACHES}/com.a`, to: `${TRASH}/com.a` }]);
});

test("a trash name collision gets a numeric suffix and never overwrites", async () => {
  const t = setup({ spec: { [`${TRASH}/com.a`]: "dir", [`${TRASH}/com.a 2`]: "dir" } });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, true);
  assert.deepEqual(t.renames, [{ from: `${CACHES}/com.a`, to: `${TRASH}/com.a 3` }]);
  assert.equal(t.entries.get(`${TRASH}/com.a`).type, "dir");
  assert.equal(t.entries.get(`${TRASH}/com.a 2`).type, "dir");
  assert.equal(t.entries.has(`${CACHES}/com.a`), false);
});

test("one failing item does not stop the batch and is reported per item", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "path", path: `${CACHES}/com.b` }]);
  t.failRename.add(`${CACHES}/com.a`);
  const results = await t.cleanup.execute(plan, plan.token);
  const a = results.find((r) => r.path === `${CACHES}/com.a`);
  const b = results.find((r) => r.path === `${CACHES}/com.b`);
  assert.equal(a.ok, false);
  assert.match(a.error, /EPERM/);
  assert.deepEqual(b, { path: `${CACHES}/com.b`, ok: true, error: null });
  assert.equal(t.entries.has(`${TRASH}/com.b`), true);
  assert.equal(t.entries.has(`${CACHES}/com.a`), true);
});

test("a du failure makes the item unplannable instead of counting it as 0", async () => {
  const t = setup({ sizes: { [`${CACHES}/com.b`]: null } });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "path", path: `${CACHES}/com.b` }]);
  assert.deepEqual(plan.items.map((i) => i.path), [`${CACHES}/com.a`]);
  assert.equal(plan.refused.length, 1);
  assert.match(plan.refused[0].reason, /size unknown/);
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results.length, 1);
  assert.equal(t.entries.has(`${CACHES}/com.b`), true);
});

test("the npm cache runs with --cache pinned to <home>/.npm and cwd at home", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }]);
  const results = await t.cleanup.execute(plan, plan.token);
  assert.deepEqual(results, [{ path: NPM, ok: true, error: null }]);
  assert.deepEqual(npmCleanCalls(t), [
    { command: "npm", args: ["cache", "clean", "--force", "--cache", NPM_HOME], options: { cwd: HOME, timeout: 120_000 } },
  ]);
  assert.equal(t.renames.length, 0);
  assert.equal(t.entries.has(NPM), true);
  assert.equal(t.calls.every((c) => c.command === "/usr/bin/du" || c.command === "npm"), true);
});

test("a failing npm cache clean is reported on its item", async () => {
  const t = setup({ npmCode: 1, npmStderr: "EACCES" });
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }]);
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /npm cache clean exited with 1: EACCES/);
});

test("an npm cache clean that does not finish is reported as partial, with a re-plan hint", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "npm-cache" }]);
  const run = async (command, args, options) => {
    if (command === "npm" && args[0] === "cache") throw new Error("timed out after 120000 ms");
    return t.run(command, args, options);
  };
  const cleanup = createCleanup({ run, fs: t.fs, home: HOME, now: () => t.clock.now });
  const results = await cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /npm cache clean did not finish \(timed out after 120000 ms\).*part of the cache may already be removed.*re-plan/);
});

test("plan age is checked again after the du pass and before any move", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  const run = async (command, args, options) => {
    if (command === "/usr/bin/du") t.clock.now += 10 * 60 * 1000 + 1;
    return t.run(command, args, options);
  };
  const cleanup = createCleanup({ run, fs: t.fs, home: HOME, now: () => t.clock.now });
  const results = await cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /plan is too old/);
  assert.equal(t.renames.length, 0);
});

test("the plan token is stable for the same paths, sizes and time, and changes when a size changes", async () => {
  const t = setup();
  const first = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "npm-cache" }]);
  const again = await t.cleanup.plan(HOME, [{ type: "npm-cache" }, { type: "path", path: `${CACHES}/com.a` }]);
  assert.equal(first.token, again.token);
  t.sizes[`${CACHES}/com.a`] = 11;
  const changed = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "npm-cache" }]);
  assert.notEqual(first.token, changed.token);
});

test("offerTrash reports the folder's size and entry count", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const trash = await t.cleanup.offerTrash(HOME);
  assert.deepEqual(trash, { path: TRASH, sizeKb: 500, itemCount: 1 });
});

test("offerTrash returns null when there is no Trash folder", async () => {
  const t = setup({ fsSpec: { [HOME]: "dir", [CACHES]: "dir" } });
  assert.equal(await t.cleanup.offerTrash(HOME), null);
});

test("a symlinked .Trash is refused by offer, plan, and execute", async () => {
  const t = setup({ spec: { [TRASH]: { link: "/Volumes/Ext/Trash" } }, sizes: { [TRASH]: 500 } });
  await assert.rejects(t.cleanup.offerTrash(HOME), /symbolic link; refused/);
  await assert.rejects(t.cleanup.planTrash(HOME), /symbolic link; refused/);
});

test("a .Trash swapped to a symlink after planning is refused at execute", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const plan = await t.cleanup.planTrash(HOME);
  t.entries.set(TRASH, { type: "link", target: "/Volumes/Ext/Trash" });
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.equal(result.ok, false);
  assert.match(result.error, /symbolic link; refused/);
  assert.equal(t.calls.some((c) => c.command === "/usr/bin/osascript"), false);
});

test("a symlinked .Trash refuses cache items at plan, and at execute nothing moves", async () => {
  const t = setup({ sizes: { [TRASH]: 500 } });
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  t.entries.set(TRASH, { type: "link", target: "/Volumes/Ext/Trash" });
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /\.Trash is a symbolic link; refused/);
  assert.equal(t.renames.length, 0);
  const fresh = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }]);
  assert.equal(fresh.items.length, 0);
  assert.match(fresh.refused[0].reason, /\.Trash is a symbolic link; refused/);
  assert.equal(t.renames.length, 0);
});

test(".Trash swapped to a symlink between two moves stops the second move", async () => {
  const t = setup();
  const plan = await t.cleanup.plan(HOME, [{ type: "path", path: `${CACHES}/com.a` }, { type: "path", path: `${CACHES}/com.b` }]);
  const moveOriginal = t.fs.rename;
  t.fs.rename = async (from, to) => {
    await moveOriginal(from, to);
    if (from === `${CACHES}/com.a`) t.entries.set(TRASH, { type: "link", target: "/Volumes/Ext/Trash" });
  };
  const results = await t.cleanup.execute(plan, plan.token);
  assert.equal(results.find((r) => r.path === `${CACHES}/com.a`).ok, true);
  const b = results.find((r) => r.path === `${CACHES}/com.b`);
  assert.equal(b.ok, false);
  assert.match(b.error, /\.Trash is a symbolic link; refused/);
  assert.deepEqual(t.renames, [{ from: `${CACHES}/com.a`, to: `${TRASH}/com.a` }]);
});

test("a .Trash that is a folder but resolves outside home is refused", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const realpathOriginal = t.fs.realpath;
  t.fs.realpath = async (p) => (p === TRASH ? "/Volumes/Ext/Trash" : realpathOriginal(p));
  await assert.rejects(t.cleanup.offerTrash(HOME), /does not resolve to <home>\/\.Trash; refused/);
});

test("planTrash refuses an empty Trash and a missing one", async () => {
  const empty = setup({ sizes: { [TRASH]: 0 } });
  await assert.rejects(empty.cleanup.planTrash(HOME), /already empty/);
  const missing = setup({ fsSpec: { [HOME]: "dir", [CACHES]: "dir" } });
  await assert.rejects(missing.cleanup.planTrash(HOME), /Trash is missing/);
});

test("executeTrash empties the Trash through osascript argv only, and never renames or removes", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const plan = await t.cleanup.planTrash(HOME);
  assert.equal(plan.items[0].kind, "empty-trash");
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.deepEqual(result, { ok: true, error: null });
  assert.deepEqual(
    t.calls.filter((c) => c.command === "/usr/bin/osascript"),
    [{ command: "/usr/bin/osascript", args: ["-e", SCRIPT], options: undefined }],
  );
  assert.equal(t.renames.length, 0);
  assert.equal(t.calls.every((c) => c.command === "/usr/bin/du" || c.command === "/usr/bin/osascript"), true);
});

test("executeTrash without the matching confirmation runs nothing", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const plan = await t.cleanup.planTrash(HOME);
  assert.equal((await t.cleanup.executeTrash(plan, "wrong")).ok, false);
  assert.equal((await t.cleanup.executeTrash(plan, undefined)).ok, false);
  assert.equal(t.calls.some((c) => c.command === "/usr/bin/osascript"), false);
});

test("executeTrash refuses when the Trash size changed since planning", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const plan = await t.cleanup.planTrash(HOME);
  t.sizes[TRASH] = 600;
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.equal(result.ok, false);
  assert.match(result.error, /stale plan: size changed from 500 to 600 KB/);
  assert.equal(t.calls.some((c) => c.command === "/usr/bin/osascript"), false);
});

test("executeTrash refuses when the item count changed even though the size did not", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 } });
  const plan = await t.cleanup.planTrash(HOME);
  assert.equal(plan.items[0].itemCount, 1);
  t.entries.set(`${TRASH}/new.zip`, { type: "dir" });
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.equal(result.ok, false);
  assert.match(result.error, /stale plan: item count changed from 1 to 2; re-plan required/);
  assert.equal(t.calls.some((c) => c.command === "/usr/bin/osascript"), false);
});

test("executeTrash reports a Finder Automation denial with a clear message", async () => {
  const osascript = { code: 1, stdout: "", stderr: "execution error: Not authorized to send Apple events to Finder. (-1743)" };
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 }, osascript });
  const plan = await t.cleanup.planTrash(HOME);
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.equal(result.ok, false);
  assert.match(result.error, /did not allow Polaris to empty the Trash.*Automation/);
});

test("executeTrash reports other osascript failures with their exit code and stderr", async () => {
  const osascript = { code: 1, stdout: "", stderr: "execution error: boom (-128)" };
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 }, osascript });
  const plan = await t.cleanup.planTrash(HOME);
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.deepEqual(result, { ok: false, error: "osascript exited with 1: execution error: boom (-128)" });
});

test("executeTrash reports a failure to start osascript instead of throwing", async () => {
  const t = setup({ spec: { [`${TRASH}/old.zip`]: "dir" }, sizes: { [TRASH]: 500 }, osascript: "throw" });
  const plan = await t.cleanup.planTrash(HOME);
  const result = await t.cleanup.executeTrash(plan, plan.token);
  assert.deepEqual(result, { ok: false, error: "could not start osascript: spawn failed" });
});
