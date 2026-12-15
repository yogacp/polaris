import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldNotifySystem, systemCommand } from "../../mods/polaris-bubble/system-notify.js";

const NASTY = { title: `Fix "login" \\ path's\nnext -rf`, body: "-e 'display dialog \"x\"'" };
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const HERDR = "/Users/someone/.local/bin/herdr-app";
const focus = (terminal) => ({ name: "agent.focus", args: { terminal } });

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

function executeOf(args) {
  const i = args.indexOf("-execute");
  return i === -1 ? undefined : args[i + 1];
}

test("shouldNotifySystem posts only when Herdr is not the active window", () => {
  assert.equal(shouldNotifySystem({ active: true }), false);
  assert.equal(shouldNotifySystem({ active: false }), true);
  assert.equal(shouldNotifySystem(null), true);
  assert.equal(shouldNotifySystem(undefined), true);
  assert.equal(shouldNotifySystem({}), true);
});

test("macOS runs terminal-notifier with title and message as argv, never a shell string", () => {
  const call = systemCommand("macos", NASTY);
  assert.equal(call.command, "terminal-notifier");
  assert.deepEqual(call.args, ["-title", NASTY.title, "-message", NASTY.body]);
});

test("macOS title or body that starts with a dash stays a value", () => {
  assert.deepEqual(systemCommand("macos", { title: "--help", body: "-rf" }).args, [
    "-title", "--help", "-message", "-rf",
  ]);
});

test("macOS empty body is passed as an empty string so the -message value is kept", () => {
  assert.deepEqual(systemCommand("macos", { title: "Done", body: "" }).args, [
    "-title", "Done", "-message", "",
  ]);
});

test("macOS never uses osascript, with or without a click action", () => {
  const inputs = [
    { title: "t", body: "b" },
    { title: "t", body: "b", action: focus("t7"), herdrApp: HERDR },
    { title: "t", body: "b", action: focus("bad id"), herdrApp: HERDR },
  ];
  for (const input of inputs) {
    const call = systemCommand("macos", input);
    assert.notEqual(call.command, "osascript");
    assert.equal(call.args.includes("osascript"), false);
    assert.equal(call.args.some((a) => a.includes("osascript")), false);
  }
});

test("macOS adds -execute with a quoted herdr-app path and the terminal id", () => {
  const call = systemCommand("macos", { ...NASTY, action: focus("t7"), herdrApp: HERDR });
  assert.deepEqual(call.args, [
    "-title", NASTY.title, "-message", NASTY.body,
    "-execute", `'${HERDR}' do agent.focus --terminal t7`,
  ]);
});

test("macOS quotes a herdr-app path with spaces and single quotes", () => {
  const herdrApp = "/opt/my tools/it's/herdr-app";
  const execute = executeOf(systemCommand("macos", { title: "t", action: focus("t7"), herdrApp }).args);
  assert.equal(execute, "'/opt/my tools/it'\\''s/herdr-app' do agent.focus --terminal t7");
});

test("macOS accepts terminal ids of letters, digits, underscore and dash up to 64 characters", () => {
  for (const terminal of ["t7", "agent_1-B", "a".repeat(64)]) {
    const execute = executeOf(systemCommand("macos", { title: "t", action: focus(terminal), herdrApp: HERDR }).args);
    assert.equal(execute, `'${HERDR}' do agent.focus --terminal ${terminal}`);
  }
});

test("macOS omits -execute for a terminal id that does not match", () => {
  const bad = ["", "a".repeat(65), "t 7", "t7;rm -rf ~", "t7 && whoami", "t$(id)", "t7\n", 7, null];
  for (const terminal of bad) {
    const args = systemCommand("macos", { title: "t", body: "b", action: focus(terminal), herdrApp: HERDR }).args;
    assert.equal(args.includes("-execute"), false, `terminal ${JSON.stringify(terminal)}`);
    assert.deepEqual(args, ["-title", "t", "-message", "b"]);
  }
});

test("macOS omits -execute when the action is missing or is not agent.focus", () => {
  const actions = [undefined, null, {}, { name: "pane.focus", args: { terminal: "t7" } }, { name: "agent.focus" }];
  for (const action of actions) {
    const args = systemCommand("macos", { title: "t", body: "b", action, herdrApp: HERDR }).args;
    assert.equal(args.includes("-execute"), false, JSON.stringify(action));
  }
});

test("macOS omits -execute when herdr-app was not found or is not an absolute path", () => {
  for (const herdrApp of [undefined, null, "", "herdr-app", "/bad\npath/herdr-app"]) {
    const args = systemCommand("macos", { title: "t", body: "b", action: focus("t7"), herdrApp }).args;
    assert.equal(args.includes("-execute"), false, JSON.stringify(herdrApp));
  }
});

test("macOS with an empty title posts nothing", () => {
  assert.equal(systemCommand("macos", { title: "", body: "x", action: focus("t7"), herdrApp: HERDR }), null);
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
