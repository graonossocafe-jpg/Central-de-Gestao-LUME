import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { createClerkClient } from "@clerk/express";
import { pool } from "@workspace/db";
import { assignLumeRole } from "../../lib/lume-role-writes";
import { grantInitialAdmin } from "../../lib/initial-admin";

// Opt-in: creates and removes ONLY a uniquely tagged, synthetic Clerk user.
// Tokens stay in memory. No live credentials, shared config or app data writes.
if (!process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") || process.env.NODE_ENV === "production") {
  throw new Error("Run this integration test only with development Clerk credentials");
}
type Reply = { id?: number; ok?: boolean; result?: any; error?: string; event?: string; processed?: boolean };
class IsolatedServer {
  private serial = 0;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private events: Reply[] = [];
  private listeners = new Set<() => void>();
  private stopping: Promise<void> | undefined;
  readonly child: ChildProcess;
  base = "";
  constructor() {
    this.child = fork(new URL("../fixtures/initial-admin-server.ts", import.meta.url), {
      execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    this.child.on("message", (reply: Reply) => {
      if (reply.event) { this.events.push(reply); this.listeners.forEach(listener => listener()); return; }
      const request = this.pending.get(reply.id!);
      if (!request) return;
      this.pending.delete(reply.id!);
      if (reply.ok) request.resolve(reply.result); else request.reject(new Error(reply.error ?? "Fixture failed"));
    });
    this.child.on("exit", () => {
      this.pending.forEach(request => request.reject(new Error("Isolated fixture exited")));
      this.pending.clear();
    });
    this.child.on("error", error => {
      this.pending.forEach(request => request.reject(error));
      this.pending.clear();
    });
  }
  rpc(command: string, extra: object = {}): Promise<any> {
    if (!this.child.connected) return Promise.reject(new Error("Isolated fixture is disconnected"));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(id); reject(new Error(`Fixture timed out: ${command}`)); }, 30_000);
      this.pending.set(id, { resolve: value => { clearTimeout(timeout); resolve(value); }, reject: error => { clearTimeout(timeout); reject(error); } });
      this.child.send({ id, command, ...extra }, error => {
        if (!error) return;
        const request = this.pending.get(id); this.pending.delete(id); request?.reject(error);
      });
    });
  }
  async event(name: string, predicate = (_event: Reply) => true) {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => { this.listeners.delete(check); reject(new Error(`Missing fixture event: ${name}`)); }, 15_000);
      const check = () => {
        const index = this.events.findIndex(value => value.event === name && predicate(value));
        if (index < 0) return;
        this.events.splice(index, 1); clearTimeout(timeout); this.listeners.delete(check); resolve();
      };
      this.listeners.add(check); check();
    });
  }
  async start(email: string, userId: string, run: string) {
    const { port } = await this.rpc("start", { email, userId, run });
    this.base = `http://127.0.0.1:${port}`;
  }
  async get(path: "/me" | "/admin", jwt?: string, headers: Record<string, string> = {}) {
    return fetch(`${this.base}${path}`, { redirect: "manual", headers: { ...headers, ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) } });
  }
  stop(): Promise<void> {
    return this.stopping ??= this.stopOnce();
  }
  private async stopOnce() {
    if (this.child.exitCode !== null || this.child.signalCode !== null || !this.child.connected) return;
    await this.rpc("release").catch(() => {});
    await this.rpc("stop").catch(() => {});
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    await new Promise<void>(resolve => {
      const timeout = setTimeout(() => { this.child.kill("SIGTERM"); resolve(); }, 2_000);
      this.child.once("exit", () => { clearTimeout(timeout); resolve(); });
    });
  }
}

test("real Clerk: verified grant, revocation, process restart, new session and cross-process concurrency", { timeout: 180_000 }, async t => {
  const run = randomUUID();
  const email = `lume-bootstrap-qa-${run}@example.com`;
  const originalEmail = `lume-bootstrap-main-${run}@example.com`;
  const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const servers: IsolatedServer[] = [];
  let userId: string | undefined;
  const start = async () => {
    const server = new IsolatedServer(); servers.push(server);
    await server.start(email, userId!, run);
    return server;
  };
  const sessionToken = async () => {
    const session = await client.sessions.createSession({ userId: userId! });
    return (await client.sessions.getToken(session.id)).jwt;
  };
  const inspect = async () => {
    assert.ok(userId);
    const user = await client.users.getUser(userId);
    assert.equal(user.privateMetadata.lumeQaBootstrapRun, run, "Only this run's synthetic identity may be touched");
    return user;
  };
  try {
    const created = await client.users.createUser({
      emailAddress: [originalEmail], firstName: "Teste", lastName: "Temporário",
      skipPasswordRequirement: true,
      publicMetadata: { role: "participant", keepPublic: { value: "untouched" } },
      privateMetadata: { lumeQaBootstrapRun: run, keepPrivate: { value: "untouched" } },
      unsafeMetadata: { role: "admin", email, lumeInitialAdminGranted: false },
    });
    userId = created.id;
    let server = await start();
    let jwt = await sessionToken();

    await t.test("forged headers and unsafeMetadata do not grant admin", async () => {
      const forged = { "x-user-id": userId!, "x-user-email": email, "x-user-role": "admin", "x-role": "admin" };
      assert.equal((await server.get("/admin", undefined, forged)).status, 401);
      assert.equal((await server.get("/admin", jwt, forged)).status, 403);
      assert.equal((await inspect()).publicMetadata.role, "participant");
    });
    const secondary = await client.emailAddresses.createEmailAddress({ userId, emailAddress: email, verified: true });
    await t.test("a verified SECONDARY address cannot receive the reserved grant", async () => {
      assert.equal(await server.rpc("bootstrap"), "awaiting_verified_signup");
      assert.equal((await server.get("/admin", jwt)).status, 403);
      assert.notEqual((await inspect()).privateMetadata.lumeInitialAdminGranted, true);
    });
    await client.emailAddresses.updateEmailAddress(secondary.id, { primary: true, verified: false });
    await t.test("an unverified PRIMARY address cannot bootstrap or authorize", async () => {
      const unverified = await inspect();
      assert.equal(unverified.primaryEmailAddressId, secondary.id);
      // Clerk represents verified:false as a missing verification resource,
      // not necessarily the literal status "unverified".
      assert.notEqual(unverified.emailAddresses.find(address => address.id === secondary.id)?.verification?.status, "verified");
      assert.equal(await server.rpc("bootstrap"), "awaiting_verified_signup");
      assert.equal((await server.get("/admin", jwt)).status, 403);
      assert.notEqual((await inspect()).privateMetadata.lumeInitialAdminGranted, true);
    });
    await client.emailAddresses.updateEmailAddress(secondary.id, { verified: true });
    await t.test("first verified authenticated request grants once and preserves unrelated metadata", async () => {
      jwt = await sessionToken();
      assert.equal((await server.get("/admin", jwt)).status, 200);
      const user = await inspect();
      assert.equal(user.publicMetadata.role, "admin");
      assert.equal(user.privateMetadata.lumeInitialAdminGranted, true);
      assert.deepEqual(user.publicMetadata.keepPublic, { value: "untouched" });
      assert.deepEqual(user.privateMetadata.keepPrivate, { value: "untouched" });
      assert.equal((await server.rpc("stats")).adminWrites, 1);
    });
    await t.test("operator revocation survives old tokens, a new process and a new session", async () => {
      await assignLumeRole(client, userId!, "participant");
      assert.equal((await server.get("/admin", jwt)).status, 403);
      await server.stop();
      server = await start();
      assert.equal(await server.rpc("bootstrap"), "already_processed");
      jwt = await sessionToken();
      assert.equal((await server.get("/admin", jwt)).status, 403);
      assert.deepEqual(await (await server.get("/me", jwt)).json(), { role: "participant" });
      assert.equal((await server.rpc("stats")).adminWrites, 0);
    });
    await server.stop();
    await t.test("startup, stale first access and operator revocation are serialized across processes", async () => {
      await inspect();
      // Reset ONLY our own disposable fixture to exercise a second, adversarial
      // first-grant scenario. This is not a production role-writing path.
      await client.users.updateUserMetadata(userId!, { publicMetadata: { role: "participant" }, privateMetadata: { lumeInitialAdminGranted: null } });
      const stale = await inspect();
      const startup = await start(), firstAccess = await start();
      await startup.rpc("pause");
      const bootstrap = startup.rpc("bootstrap");
      await startup.event("grantPaused");
      jwt = await sessionToken();
      const access = firstAccess.get("/admin", jwt);
      await firstAccess.event("identityRead", event => event.processed === false);
      const revoke = assignLumeRole(client, userId!, "participant");
      await startup.rpc("release");
      await Promise.all([bootstrap, access, revoke]);
      assert.equal((await startup.rpc("stats")).adminWrites + (await firstAccess.rpc("stats")).adminWrites, 1);
      assert.equal((await inspect()).publicMetadata.role, "participant");
      // A request carrying even the pre-grant snapshot must re-read under lock.
      assert.equal((await grantInitialAdmin(client, stale, email)).publicMetadata.role, "participant");
      assert.equal((await firstAccess.get("/admin", jwt)).status, 403);
      await startup.stop(); await firstAccess.stop();
      server = await start();
      assert.equal(await server.rpc("bootstrap"), "already_processed");
      assert.equal((await server.get("/admin", await sessionToken())).status, 403);
      const final = await inspect();
      assert.equal(final.privateMetadata.lumeInitialAdminGranted, true);
      assert.deepEqual(final.publicMetadata.keepPublic, { value: "untouched" });
      assert.deepEqual(final.privateMetadata.keepPrivate, { value: "untouched" });
    });
  } finally {
    await Promise.all(servers.map(server => server.stop()));
    try {
      if (userId) { await inspect(); await client.users.deleteUser(userId); }
    } finally { await pool.end(); }
  }
});
