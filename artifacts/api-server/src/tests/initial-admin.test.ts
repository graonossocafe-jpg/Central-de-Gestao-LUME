import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { grantInitialAdmin, provisionConfiguredInitialAdmin, shouldGrantInitialAdmin, type AdminIdentity } from "../lib/initial-admin";
import { assignLumeRole, type IdentityUser, type RoleClient } from "../lib/lume-role-writes";
import { resolveLumeIdentity } from "../lib/lume-context";

after(() => pool.end());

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

function providerFixture() {
  // Minimal deterministic provider double. The opt-in Clerk integration below
  // the tests/integration directory exercises real SDK User resources instead.
  let record = { ...identity(), id: `synthetic:${randomUUID()}`, publicMetadata: { role: "participant", keepPublic: "preserved" }, privateMetadata: { keepPrivate: "preserved" } } as unknown as IdentityUser;
  let adminWrites = 0;
  let reads = 0;
  const snapshot = () => structuredClone(record);
  const client: RoleClient = { users: {
    getUser: async () => { reads++; return snapshot(); },
    getUserList: async () => ({ data: [snapshot()], totalCount: 1 }),
    updateUserMetadata: async (_id, patch) => {
      if (patch.publicMetadata?.role === "admin") adminWrites++;
      record = { ...record, publicMetadata: { ...record.publicMetadata, ...patch.publicMetadata }, privateMetadata: { ...record.privateMetadata, ...patch.privateMetadata } } as IdentityUser;
      return snapshot();
    },
  } };
  return { client, snapshot, adminWrites: () => adminWrites, reads: () => reads };
}

test("startup and first access serialize the grant and stale snapshots cannot undo revocation", async () => {
  const fixture = providerFixture();
  const stale = fixture.snapshot();
  await Promise.all([
    provisionConfiguredInitialAdmin({ client: fixture.client, email: "owner@example.com" }),
    grantInitialAdmin(fixture.client, stale, "owner@example.com"),
    grantInitialAdmin(fixture.client, stale, "owner@example.com"),
  ]);
  assert.equal(fixture.adminWrites(), 1);
  assert.equal(fixture.snapshot().privateMetadata.lumeInitialAdminGranted, true);
  await assignLumeRole(fixture.client, stale.id, "participant");
  // Includes a previously ADMIN snapshot, not just an unprocessed snapshot.
  const staleAdmin = { ...stale, publicMetadata: { role: "admin" }, privateMetadata: { lumeInitialAdminGranted: true } } as unknown as IdentityUser;
  assert.equal((await grantInitialAdmin(fixture.client, staleAdmin, "owner@example.com")).publicMetadata.role, "participant");
  assert.equal((await grantInitialAdmin(fixture.client, stale, "owner@example.com")).publicMetadata.role, "participant");
  assert.equal(await provisionConfiguredInitialAdmin({ client: fixture.client, email: "owner@example.com" }), "already_processed");
  assert.equal(fixture.adminWrites(), 1);
  assert.equal(fixture.snapshot().publicMetadata.keepPublic, "preserved");
  assert.equal(fixture.snapshot().privateMetadata.keepPrivate, "preserved");
});

test("an explicit operator decision wins even before the first automatic grant", async () => {
  const fixture = providerFixture();
  const stale = fixture.snapshot();
  await assignLumeRole(fixture.client, stale.id, "mentor");
  assert.equal((await grantInitialAdmin(fixture.client, stale, "owner@example.com")).publicMetadata.role, "mentor");
  assert.equal(fixture.adminWrites(), 0);
});

test("isolated empty configuration never falls back to the real configured owner", async () => {
  const fixture = providerFixture();
  assert.equal(await provisionConfiguredInitialAdmin({ client: fixture.client, email: undefined }), "not_configured");
  assert.equal(fixture.adminWrites(), 0);
});

test("normal authenticated reads use fresh provider roles without a redundant bootstrap read", async () => {
  const fixture = providerFixture();
  const id = fixture.snapshot().id;
  await assignLumeRole(fixture.client, id, "admin");
  const before = fixture.reads();
  assert.equal((await resolveLumeIdentity(id, { client: fixture.client, initialAdminEmail: "owner@example.com" })).role, "admin");
  assert.equal(fixture.reads() - before, 1);
  await assignLumeRole(fixture.client, id, "participant");
  assert.equal((await resolveLumeIdentity(id, { client: fixture.client, initialAdminEmail: "owner@example.com" })).role, "participant");
});

test("an unverified email is accepted only for a server-marked public trial identity", async () => {
  const publicTrial = {
    ...identity("trial@example.invalid", false),
    id: "trial-user",
    privateMetadata: { lumePublicTrialSignup: true },
  } as unknown as IdentityUser;
  const unmarked = {
    ...identity("unverified@example.invalid", false),
    id: "unmarked-user",
  } as unknown as IdentityUser;
  const records = new Map([[publicTrial.id, publicTrial], [unmarked.id, unmarked]]);
  const client: RoleClient = {
    users: {
      getUser: async (id) => records.get(id)!,
      getUserList: async () => ({ data: [...records.values()], totalCount: records.size }),
      updateUserMetadata: async (id, patch) => {
        const current = records.get(id)!;
        const updated = {
          ...current,
          publicMetadata: { ...current.publicMetadata, ...patch.publicMetadata },
          privateMetadata: { ...current.privateMetadata, ...patch.privateMetadata },
        } as IdentityUser;
        records.set(id, updated);
        return updated;
      },
    },
  };

  const allowed = await resolveLumeIdentity(publicTrial.id, { client, initialAdminEmail: undefined });
  assert.equal(allowed.publicTrialSignup, true);
  assert.equal(allowed.role, "participant");
  await assert.rejects(
    () => resolveLumeIdentity(unmarked.id, { client, initialAdminEmail: undefined }),
    (error: unknown) => (error as { status?: number }).status === 403,
  );
});
