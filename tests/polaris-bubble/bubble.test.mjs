import { test } from "node:test";
import assert from "node:assert/strict";
import { levelToken, firstLine, cleanTitle, agentWhat, locationLine } from "../../mods/polaris-bubble/bubble-logic.js";

test("each notification level maps to its theme colour token", () => {
  assert.equal(levelToken("error"), "blocked");
  assert.equal(levelToken("warning"), "working");
  assert.equal(levelToken("success"), "done");
  assert.equal(levelToken("info"), "accent");
});

test("unknown or missing levels fall back to accent, including inherited object keys", () => {
  assert.equal(levelToken("fatal"), "accent");
  assert.equal(levelToken(undefined), "accent");
  assert.equal(levelToken("constructor"), "accent");
  assert.equal(levelToken("__proto__"), "accent");
});

test("firstLine keeps only the first line and tolerates missing text", () => {
  assert.equal(firstLine("one\ntwo"), "one");
  assert.equal(firstLine(""), "");
  assert.equal(firstLine(undefined), "");
});

test("cleanTitle drops a leading status glyph and a bracket status tag", () => {
  assert.equal(cleanTitle("✳ Fix login"), "Fix login");
  assert.equal(cleanTitle("[ ! ] Waiting"), "Waiting");
  assert.equal(cleanTitle(null), "");
});

test("agentWhat uses the agent's live title when it is useful", () => {
  assert.equal(agentWhat({ title: "✳ Fix login", terminal: "t7", programName: "claude" }, { named: false }), "Fix login");
});

test("agentWhat falls back to a named tab when the title is not useful", () => {
  const named = { name: "fix login", named: true };
  assert.equal(agentWhat({ title: "t7", terminal: "t7", programName: "claude" }, named), "fix login");
  assert.equal(agentWhat({ title: "claude", terminal: "t7", programName: "claude" }, named), "fix login");
  assert.equal(agentWhat({ title: "~/work/app", terminal: "t7", programName: "claude" }, named), "fix login");
});

test("agentWhat returns nothing when the title is not useful and the tab is unnamed", () => {
  assert.equal(agentWhat({ title: "/tmp", terminal: "t7", programName: "zsh" }, { name: "1", named: false }), null);
  assert.equal(agentWhat({ title: "", terminal: "t7" }, undefined), null);
});

test("locationLine joins space and what with a middle dot", () => {
  assert.equal(locationLine("Polaris", "Fix login"), "Polaris · Fix login");
});

test("locationLine leaves out a missing space, a missing name, or both", () => {
  assert.equal(locationLine(undefined, "Fix login"), "Fix login");
  assert.equal(locationLine("", "Fix login"), "Fix login");
  assert.equal(locationLine("Polaris", null), "Polaris");
  assert.equal(locationLine(null, ""), null);
  assert.equal(locationLine(undefined, undefined), null);
});
