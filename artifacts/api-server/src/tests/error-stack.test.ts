import assert from "node:assert/strict";
import { test } from "node:test";
import { safeStackFrames } from "../lib/error-stack";

test("stack traces keep frames but omit possibly sensitive error messages", () => {
  const trace = safeStackFrames(new Error("message contains private input"));
  assert.ok(trace?.includes("at "));
  assert.equal(trace?.includes("private input"), false);
  assert.equal(safeStackFrames("not an error"), undefined);
});
