import assert from "node:assert/strict";
import { test } from "node:test";
import { safeStackFrames } from "../lib/error-stack";

test("stack traces keep frames but omit possibly sensitive error messages", () => {
  const trace = safeStackFrames(new Error("message contains private input"));
  assert.ok(trace?.includes("at "));
  assert.equal(trace?.includes("private input"), false);
  assert.equal(safeStackFrames("not an error"), undefined);
});

test("a message with several lines never reaches the log, not even when it looks like a frame", () => {
  const trace = safeStackFrames(new Error("Failed query: insert into notes values ($1)\nparams: tomo remédio para dormir\n    at casa da Ana (rua:1:2)"));
  assert.ok(trace?.includes("error-stack.test"));
  assert.doesNotMatch(trace!, /params|remédio|Ana|Failed query/);
  const changed = new Error("first");
  changed.message = "changed later";
  assert.doesNotMatch(safeStackFrames(changed) ?? "", /first|changed/);
});
