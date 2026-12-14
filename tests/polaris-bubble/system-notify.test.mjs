import { test } from "node:test";
import assert from "node:assert/strict";
import { APPLESCRIPT, shouldNotifySystem, systemCommand } from "../../mods/polaris-bubble/system-notify.js";

const NASTY = { title: `Fix "login" \\ path's\nnext -rf`, body: "-e 'display dialog \"x\"'" };
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeWindowsScript(args) {
  assert.deepEqual(args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
  return Buffer.from(args[3], "base64").toString("utf16le");
}

function decodeWindowsPayloads(script) {
  const [title, body] = [...script.matchAll(/FromBase64String\('([^']*)'\)/g)].map(([, b64]) =>
    Buffer.from(b64, "base64").toString("utf8"),
  );
  return { title, body };
}

test("shouldNotifySystem posts only when Herdr is not the active window", () => {
  assert.equal(shouldNotifySystem({ active: true }), false);
  assert.equal(shouldNotifySystem({ active: false }), true);
  assert.equal(shouldNotifySystem(null), true);
  assert.equal(shouldNotifySystem(undefined), true);
  assert.equal(shouldNotifySystem({}), true);
});

test("the AppleScript source is fixed and holds no user text", () => {
  assert.deepEqual(APPLESCRIPT, [
    "on run argv",
    "display notification (item 2 of argv) with title (item 1 of argv)",
    "end run",
  ]);
  assert.ok(APPLESCRIPT.every((line) => !line.includes("${") && !line.includes('"')));
});

test("macOS runs osascript with a fixed script and title and body as argv after --", () => {
  const call = systemCommand("macos", NASTY);
  assert.equal(call.command, "osascript");
  assert.deepEqual(call.args, [
    "-e", "on run argv",
    "-e", "display notification (item 2 of argv) with title (item 1 of argv)",
    "-e", "end run",
    "--", NASTY.title, NASTY.body,
  ]);
});

test("macOS script source does not change when the text changes", () => {
  const scriptOf = (args) => args.slice(0, args.indexOf("--"));
  assert.deepEqual(scriptOf(systemCommand("macos", NASTY).args), scriptOf(systemCommand("macos", { title: "a", body: "b" }).args));
});

test("macOS empty body is passed as an empty string so the item count stays 2", () => {
  const args = systemCommand("macos", { title: "Done", body: "" }).args;
  assert.equal(args.at(-1), "");
  assert.equal(args.at(-2), "Done");
});

test("Linux runs notify-send with -- before separate title and body", () => {
  assert.deepEqual(systemCommand("linux", NASTY), {
    command: "notify-send",
    args: ["--", NASTY.title, NASTY.body],
  });
  assert.deepEqual(systemCommand("linux", { title: "Done" }).args, ["--", "Done", ""]);
});

test("Windows runs powershell -EncodedCommand and the raw text never appears in the script", () => {
  const call = systemCommand("windows", NASTY);
  assert.equal(call.command, "powershell");
  const script = decodeWindowsScript(call.args);
  assert.equal(script.includes(NASTY.title), false);
  assert.equal(script.includes(NASTY.body), false);
  assert.match(script, /ShowBalloonTip\(5000\)/);
});

test("Windows payloads round-trip the title and body exactly", () => {
  const script = decodeWindowsScript(systemCommand("windows", NASTY).args);
  assert.deepEqual(decodeWindowsPayloads(script), NASTY);
  const empty = decodeWindowsScript(systemCommand("windows", { title: "Done", body: "" }).args);
  assert.deepEqual(decodeWindowsPayloads(empty), { title: "Done", body: "" });
});

test("Windows base64 payloads use only the base64 alphabet, so they cannot break the script", () => {
  const script = decodeWindowsScript(systemCommand("windows", NASTY).args);
  for (const [, b64] of script.matchAll(/FromBase64String\('([^']*)'\)/g)) {
    assert.match(b64, BASE64);
  }
});

test("an empty title posts nothing on any platform", () => {
  for (const platform of ["macos", "linux", "windows"]) {
    assert.equal(systemCommand(platform, { title: "", body: "x" }), null);
    assert.equal(systemCommand(platform, { body: "x" }), null);
  }
});

test("unknown, missing, or null platform posts nothing", () => {
  assert.equal(systemCommand(undefined, { title: "t", body: "b" }), null);
  assert.equal(systemCommand(null, { title: "t", body: "b" }), null);
  assert.equal(systemCommand("freebsd", { title: "t", body: "b" }), null);
  assert.equal(systemCommand("constructor", { title: "t", body: "b" }), null);
});
