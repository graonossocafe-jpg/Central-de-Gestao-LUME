import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesFileSignature } from "../lib/file-signature";

test("private task attachments validate common document signatures", () => {
  const officeZipHeader = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  for (const type of [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ]) {
    assert.equal(matchesFileSignature(type, officeZipHeader), true, `${type} should be accepted`);
    assert.equal(matchesFileSignature(type, Buffer.from("not a zip file")), false, `${type} must match its signature`);
  }
  assert.equal(matchesFileSignature("text/csv", Buffer.from("name,score\nLume,10")), true);
  assert.equal(matchesFileSignature("text/csv", Buffer.from([0, 1, 2])), false);
});
