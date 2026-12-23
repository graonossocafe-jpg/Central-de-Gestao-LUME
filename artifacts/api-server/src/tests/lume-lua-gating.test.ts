import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { ZodError } from "zod";
import { db, lumeConsents, pool } from "@workspace/db";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import lua from "../routes/lume-lua";

const contexts: Record<string, Context> = {
  participant: {
    scope: "fixture:participant-a", userId: "fixture-user-a", name: "Iluminado fictício",
    role: "participant", demo: false, participantId: "fixture-person-a", assignedIds: [],
  },
  mentor: {
    scope: "fixture:mentor", userId: "fixture-mentor", name: "Mentor fictício",
    role: "mentor", demo: false, participantId: null, assignedIds: ["fixture-person-a"],
  },
  admin: {
    scope: "fixture:admin", userId: "fixture-admin", name: "Gestor fictício",
    role: "admin", demo: false, participantId: null, assignedIds: [],
  },
  otherParticipant: {
    scope: "fixture:participant-b", userId: "fixture-user-b", name: "Outro Iluminado fictício",
    role: "participant", demo: false, participantId: "fixture-person-b", assignedIds: [],
  },
  demo: {
    scope: "fixture:demo", userId: "fixture-demo", name: "Demonstração",
    role: "admin", demo: true, participantId: null, assignedIds: [],
  },
};

const requestFetch = globalThis.fetch.bind(globalThis);
const previousEnabledFlag = process.env.LUME_AI_ENABLED;
const originalProviderFetch = globalThis.fetch;
let providerCalls = 0;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

before(async () => {
  await db.insert(lumeConsents).values(["participant", "otherParticipant"].map((profile) => {
    const c = contexts[profile]!;
    return {
      id: randomUUID(),
      scope: c.scope,
      userId: c.userId,
      participantId: null,
      termVersion: "beta-2027-01b",
      acceptedAt: new Date(),
    };
  }));
  // Keep the feature explicitly off; the API route returns before reading its key or contacting a provider.
  process.env.LUME_AI_ENABLED = "false";
  globalThis.fetch = (async () => {
    providerCalls += 1;
    throw new Error("Unexpected provider/network call in gating test");
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.lume = contexts[req.get("x-fixture-profile") ?? "participant"];
    next();
  });
  app.use(lua);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "Erro" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  globalThis.fetch = originalProviderFetch;
  if (previousEnabledFlag === undefined) delete process.env.LUME_AI_ENABLED;
  else process.env.LUME_AI_ENABLED = previousEnabledFlag;
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, contexts.participant!.scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, contexts.otherParticipant!.scope));
  await pool.end();
});

async function api(path: string, profile: string, method = "GET", body?: unknown) {
  const response = await requestFetch(`${base}${path}`, {
    method,
    headers: {
      "x-fixture-profile": profile,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as { enabled?: boolean; error?: string } };
}

test("status stays disabled for isolated test profiles without exposing provider configuration", async () => {
  for (const profile of ["participant", "mentor", "admin", "otherParticipant"]) {
    const result = await api("/lua/status", profile);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { enabled: false });
  }
});

test("chat reports a recoverable disabled response and never calls the provider", async () => {
  for (const profile of ["participant", "mentor", "admin", "otherParticipant"]) {
    const result = await api("/lua/chat", profile, "POST", {
      message: "Consultar o Ponto B fictício",
      contextTaskId: "fixture-task-outside-current-profile",
      history: [],
    });
    assert.equal(result.status, 503);
    assert.match(result.body.error ?? "", /não foi ativada/i);
  }
  assert.equal(providerCalls, 0);
});

test("isolated demo scope cannot use the authenticated AI endpoint", async () => {
  assert.deepEqual((await api("/lua/status", "demo")).body, { enabled: false });
  const response = await api("/lua/chat", "demo", "POST", { message: "Olá", history: [] });
  assert.equal(response.status, 403);
  assert.equal(providerCalls, 0);
});

test("o ditado respeita a chave desligada e a demonstração, sem chamar a OpenAI", async () => {
  const before = providerCalls;
  const audio = new Uint8Array(4000).fill(1);
  const send = (profile: string, contentType = "audio/webm") => requestFetch(`${base}/lua/transcribe`, {
    method: "POST",
    headers: { "x-fixture-profile": profile, "content-type": contentType },
    body: audio,
  });
  const disabled = await send("participant");
  assert.equal(disabled.status, 503);
  assert.match(((await disabled.json()) as { error: string }).error, /transcrição não está disponível/);
  const notAudio = await send("participant", "application/octet-stream");
  assert.equal(notAudio.status, 503, "sem chave, nem chega a olhar o corpo");
  assert.equal(providerCalls, before);
});
