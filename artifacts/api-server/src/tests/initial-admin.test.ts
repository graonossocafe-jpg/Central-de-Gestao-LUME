import test from "node:test";
import assert from "node:assert/strict";
import { shouldGrantInitialAdmin, type AdminIdentity } from "../lib/initial-admin";

function identity(email = "owner@example.com", verified = true): AdminIdentity {
  return {
    id: "test-owner", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: email, verification: { status: verified ? "verified" : "unverified" } }] as AdminIdentity["emailAddresses"],
    publicMetadata: { role: "participant" }, privateMetadata: {},
  };
}

test("bootstrap requires the exact provider-verified primary address configured by the owner", () => {
  assert.equal(shouldGrantInitialAdmin(identity(), " OWNER@example.com "), true);
  assert.equal(shouldGrantInitialAdmin(identity(), undefined), false);
  assert.equal(shouldGrantInitialAdmin(identity(), "different@example.com"), false);
  assert.equal(shouldGrantInitialAdmin(identity("owner@example.com", false), "owner@example.com"), false);
  const secondary = { ...identity(), primaryEmailAddressId: "different-primary" };
  assert.equal(shouldGrantInitialAdmin(secondary, "owner@example.com"), false);
});

test("bootstrap cannot restore revoked privileges or trust public metadata as its grant marker", () => {
  const processed = { ...identity(), privateMetadata: { lumeInitialAdminGranted: true }, publicMetadata: { role: "participant" } };
  assert.equal(shouldGrantInitialAdmin(processed, "owner@example.com"), false);
  const spoofed = { ...identity("stranger@example.com"), publicMetadata: { role: "admin", email: "owner@example.com" } };
  assert.equal(shouldGrantInitialAdmin(spoofed, "owner@example.com"), false);
});
