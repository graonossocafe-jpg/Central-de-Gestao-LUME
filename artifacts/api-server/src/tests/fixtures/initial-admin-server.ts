/** Private, short-lived test process. Never mounted by the application. */
import express from "express";
import { createClerkClient, clerkMiddleware, getAuth } from "@clerk/express";
import { pool } from "@workspace/db";
import type { AddressInfo } from "node:net";
import { provisionConfiguredInitialAdmin } from "../../lib/initial-admin";
import { HttpError, requireRole, resolveLumeIdentity, type Context } from "../../lib/lume-context";
import type { RoleClient } from "../../lib/lume-role-writes";

if (!process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") || process.env.NODE_ENV === "production") {
  throw new Error("This fixture only supports development Clerk");
}
const provider = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
let options: { client: RoleClient; email: string } | undefined;
let adminWrites = 0;
let releaseGrant: (() => void) | undefined;
let grantGate: Promise<void> | undefined;
const send = (value: object) => { process.send?.(value); };

type Command = { id: number; command: "start"; email: string; userId: string; run: string }
  | { id: number; command: "bootstrap" | "pause" | "release" | "stats" | "stop" };
process.on("message", async (message: Command) => {
  try {
    let result: unknown;
    if (message.command === "start") {
      if (options || !/^[0-9a-f-]{36}$/.test(message.run) || message.email !== `lume-bootstrap-qa-${message.run}@example.com`) throw new Error("Unsafe fixture configuration");
      const { userId, run, email } = message;
      const check = (user: Awaited<ReturnType<typeof provider.users.getUser>>) => {
        if (user.id !== userId || user.privateMetadata.lumeQaBootstrapRun !== run) throw new Error("Identity is outside this fixture");
        return user;
      };
      const client: RoleClient = { users: {
        getUser: async id => {
          if (id !== userId) throw new Error("Identity is outside this fixture");
          const user = check(await provider.users.getUser(id));
          send({ event: "identityRead", processed: user.privateMetadata.lumeInitialAdminGranted === true });
          return user;
        },
        getUserList: async params => {
          if (params?.emailAddress?.length !== 1 || params.emailAddress[0] !== email) throw new Error("Lookup is outside this fixture");
          const response = await provider.users.getUserList(params);
          response.data.forEach(check);
          return response;
        },
        updateUserMetadata: async (id, patch) => {
          if (id !== userId) throw new Error("Mutation is outside this fixture");
          if (patch.publicMetadata?.role === "admin") {
            if (grantGate) { send({ event: "grantPaused" }); await grantGate; }
            adminWrites++;
          }
          return check(await provider.users.updateUserMetadata(id, patch));
        },
      } };
      options = { client, email };
      const app = express();
      app.use(clerkMiddleware({ publishableKey: process.env.CLERK_PUBLISHABLE_KEY, secretKey: process.env.CLERK_SECRET_KEY }));
      app.get(["/me", "/admin"], async (req, res) => {
        const subject = getAuth(req).userId;
        if (!subject) throw new HttpError(401, "Authentication required");
        if (subject !== userId) throw new HttpError(403, "Identity is outside this fixture");
        const identity = await resolveLumeIdentity(subject, { client, initialAdminEmail: email });
        if (req.path === "/admin") requireRole({ ...identity, userId: subject, scope: "test", demo: false, participantId: null, assignedIds: [] } satisfies Context, "admin");
        res.json({ role: identity.role });
      });
      app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        res.status(error instanceof HttpError ? error.status : 500).json({ error: error instanceof Error ? error.name : "Error" });
      });
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>(resolve => server!.once("listening", resolve));
      result = { port: (server.address() as AddressInfo).port };
    } else if (message.command === "bootstrap") {
      if (!options) throw new Error("Fixture not started");
      result = await provisionConfiguredInitialAdmin(options);
    } else if (message.command === "pause") {
      grantGate = new Promise<void>(resolve => { releaseGrant = resolve; });
    } else if (message.command === "release") {
      releaseGrant?.(); grantGate = undefined;
    } else if (message.command === "stats") {
      result = { adminWrites };
    } else {
      releaseGrant?.();
      if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      await pool.end();
      send({ id: message.id, ok: true });
      setImmediate(() => process.exit(0));
      return;
    }
    send({ id: message.id, ok: true, result });
  } catch (error) {
    send({ id: message.id, ok: false, error: error instanceof Error ? error.message : "Fixture error" });
  }
});
