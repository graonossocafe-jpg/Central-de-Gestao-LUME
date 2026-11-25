import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_LABEL_COLORS } from "../routes/lume-collaboration";

test("board label palette is exactly ten distinct accessible color values", () => {
  assert.equal(BOARD_LABEL_COLORS.length, 10);
  assert.equal(new Set(BOARD_LABEL_COLORS).size, 10);
  assert.ok(BOARD_LABEL_COLORS.every((color) => /^#[0-9A-F]{6}$/.test(color)));
});
