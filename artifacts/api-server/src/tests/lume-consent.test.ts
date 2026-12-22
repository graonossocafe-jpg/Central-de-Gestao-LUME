import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import {
  db,
  pool,
  lumeAssignments,
  lumeConsents,
  lumeEnrollments,
  lumeFloorDailyMessages,
  lumeParticipants,
  lumeSettings,
  lumeUsers,
} from "@workspace/db";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { DEFAULT_BETA_TERM_VERSION } from "../lib/lume-consent";
import consentRoutes from "../routes/lume-consent";
import overviewRoutes from "../routes/lume-overview";
import floorRoutes from "../routes/lume-floor";
import floorWeeklyRoutes from "../routes/lume-floor-weekly";
import floorMessageRoutes from "../routes/lume-floor-messages";
import luaRoutes from "../routes/lume-lua";
import luaImageRoutes from "../routes/lume-lua-images";
import voiceRoutes from "../routes/lume-voice";

const scope = `test-consent:${randomUUID()}`;
const participantId = randomUUID();
const participantUserId = `participant:${participantId}`;
const mentorId = `mentor:${randomUUID()}`;
const adminId = `admin:${randomUUID()}`;
const operationalId = `operational:${randomUUID()}`;
const today = businessDate();

const actor = (role: Context["role"], participant: string | null, id: string, assignedIds: string[] = []): Context => ({
  scope, userId: id, name: `Conta ${role}`, role, demo: false, participantId: participant, assignedIds,
});

const actors: Record<string, Context> = {
  participant: actor("participant", participantId, participantUserId),
  mentor: actor("mentor", null, mentorId, [participantId]),
  admin: actor("admin", null, adminId),
  operational: actor("operational", null, operationalId),
};

let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

const request = async (which: string, path: string, method = "GET", body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-actor": which },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) as any : null };
};

before(async () => {
  await db.insert(lumeSettings).values({ scope });
  await db.insert(lumeParticipants).values({
    id: participantId,
    scope,
    ownerId: participantUserId,
    name: "Iluminado Consentimento",
    email: `${participantId}@example.invalid`,
  });
  await db.insert(lumeEnrollments).values({
    id: randomUUID(),
    scope,
    participantId,
    productId: "jornada",
    productName: "Jornada de Ascensão",
    productVersion: 1,
    snapshot: {},
    mode: "initial",
    ecosystemStart: today,
    ecosystemEnd: today,
    programStart: null,
    programEnd: null,
    sessionsTotal: 0,
    extraOnboarding: false,
    contractReference: "fixture-consent",
    reason: "test",
    requestId: randomUUID(),
    authorId: adminId,
  });
  await db.insert(lumeUsers).values([
    { id: mentorId, name: "Mentor Consentimento", email: `${mentorId}@example.invalid` },
    { id: operationalId, name: "Operação Consentimento", email: `${operationalId}@example.invalid` },
  ]);
  await db.insert(lumeAssignments).values({
    id: randomUUID(),
    scope,
    userId: mentorId,
    participantId,
    kind: "mentor",
  });

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.lume = actors[req.get("x-test-actor") ?? "participant"];
    next();
  });
  app.use("/api/lume", consentRoutes, overviewRoutes, floorRoutes, floorWeeklyRoutes, floorMessageRoutes, luaRoutes, luaImageRoutes, voiceRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json(error.code ? { error: error.message, code: error.code } : { error: error.message });
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({ error: "Confira os campos." });
      return;
    }
    res.status(500).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}/api/lume`;
});

after(async () => {
  delete process.env.LUME_BETA_TERM_VERSION;
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await db.delete(lumeFloorDailyMessages).where(eq(lumeFloorDailyMessages.scope, scope));
  await db.delete(lumeAssignments).where(eq(lumeAssignments.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeSettings).where(eq(lumeSettings.scope, scope));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, mentorId));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, operationalId));
  await pool.end();
});

test("participante sem aceite recebe 403 consent_required em todas as rotas protegidas", async () => {
  delete process.env.LUME_BETA_TERM_VERSION;

  const status = await request("participant", "/consent/me");
  assert.equal(status.status, 200);
  assert.equal(status.data.required, true);
  assert.equal(status.data.accepted, false);
  assert.equal(status.data.termVersion, DEFAULT_BETA_TERM_VERSION);
  assert.equal(status.data.betaEndDate, "31/01/2027");

  const checks: Array<{ name: string; res: Promise<{ status: number; data: any }> }> = [
    { name: "GET floor", res: request("participant", `/participants/${participantId}/floor`) },
    { name: "GET floor/today", res: request("participant", `/participants/${participantId}/floor/today`) },
    { name: "PUT floor/today", res: request("participant", `/participants/${participantId}/floor/today`, "PUT", { version: 0, state: "good" }) },
    { name: "PUT weekly-commitment", res: request("participant", `/participants/${participantId}/floor/weekly-commitment`, "PUT", { version: 0, text: "Dormir cedo" }) },
    { name: "GET daily-message", res: request("participant", `/participants/${participantId}/floor/daily-message`) },
    { name: "POST daily-message", res: request("participant", `/participants/${participantId}/floor/daily-message`, "POST") },
    { name: "POST lua/chat", res: request("participant", "/lua/chat", "POST", { message: "Oi Lua" }) },
    { name: "POST lua/chat/stream", res: request("participant", "/lua/chat/stream", "POST", { message: "Oi Lua" }) },
    { name: "POST lua/images", res: request("participant", "/lua/images", "POST", { filename: "foto.jpg", contentType: "image/jpeg", sizeBytes: 1024 }) },
    { name: "POST lua/images/:id/complete", res: request("participant", `/lua/images/${randomUUID()}/complete`, "POST") },
    { name: "DELETE lua/images/:id", res: request("participant", `/lua/images/${randomUUID()}`, "DELETE") },
    { name: "POST lua/voice/calls", res: request("participant", "/lua/voice/calls", "POST") },
    { name: "POST lua/voice/socket-ticket", res: request("participant", `/lua/voice/calls/${randomUUID()}/socket-ticket`, "POST") },
  ];

  for (const check of checks) {
    const out = await check.res;
    assert.equal(out.status, 403, `${check.name} deve retornar 403`);
    assert.equal(out.data?.code, "consent_required", `${check.name} deve retornar code consent_required`);
  }
  const unsolicitedMessages = await db.select().from(lumeFloorDailyMessages).where(eq(lumeFloorDailyMessages.scope, scope));
  assert.equal(unsolicitedMessages.length, 0, "nenhuma mensagem automática é criada antes do aceite");
});

test("papéis de equipe (admin, operação e mentor) são isentos do termo e admin edita os campos do termo", async () => {
  for (const role of ["admin", "operational", "mentor"] as const) {
    const status = await request(role, "/consent/me");
    assert.equal(status.status, 200);
    assert.equal(status.data.required, false);
    assert.equal(status.data.accepted, true);
  }

  // Mentor/admin/operational can read participant floor without accepting participant consent
  assert.equal((await request("mentor", `/participants/${participantId}/floor`)).status, 200);
  assert.equal((await request("operational", `/participants/${participantId}/floor`)).status, 200);
  const before = await request("admin", "/settings");
  assert.equal((await request("operational", "/settings", "PATCH", { version: before.data.version, betaEndDate: "01/03/2027" })).status, 403);

  // Admin updates beta term settings
  const current = await request("admin", "/settings");
  assert.equal(current.status, 200);
  const updated = await request("admin", "/settings", "PATCH", {
    version: current.data.version,
    betaContactEmail: "privacidade@lume.example",
    betaDataController: "LUME Mentoria Ltda — CNPJ 12.345.678/0001-90",
    betaEndDate: "28/02/2027",
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.betaContactEmail, "privacidade@lume.example");
  assert.equal(updated.data.betaDataController, "LUME Mentoria Ltda — CNPJ 12.345.678/0001-90");
  assert.equal(updated.data.betaEndDate, "28/02/2027");

  const statusForParticipant = await request("participant", "/consent/me");
  assert.equal(statusForParticipant.data.contactEmail, "privacidade@lume.example");
  assert.equal(statusForParticipant.data.dataController, "LUME Mentoria Ltda — CNPJ 12.345.678/0001-90");
  assert.equal(statusForParticipant.data.betaEndDate, "28/02/2027");
});

test("aceite registra versão e data/hora, libera rotas e nova versão exige novo aceite", async () => {
  delete process.env.LUME_BETA_TERM_VERSION;

  const accepted = await request("participant", "/consent/me/accept", "POST");
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.accepted, true);
  assert.equal(accepted.data.termVersion, DEFAULT_BETA_TERM_VERSION);
  assert.ok(accepted.data.acceptedAt);

  // Idempotent repeat does not duplicate rows
  const acceptedAgain = await request("participant", "/consent/me/accept", "POST");
  assert.equal(acceptedAgain.status, 200);
  const rows = await db.select().from(lumeConsents).where(and(
    eq(lumeConsents.scope, scope),
    eq(lumeConsents.userId, participantUserId),
    eq(lumeConsents.termVersion, DEFAULT_BETA_TERM_VERSION),
  ));
  assert.equal(rows.length, 1);

  // Protected routes now work for the participant
  const floorRes = await request("participant", `/participants/${participantId}/floor/today`);
  assert.equal(floorRes.status, 200);
  const msgRes = await request("participant", `/participants/${participantId}/floor/daily-message`);
  assert.equal(msgRes.status, 200);

  // The term that promised never to keep health is not valid anymore, even if a server still names it.
  process.env.LUME_BETA_TERM_VERSION = "beta-2027-01";
  assert.equal((await request("participant", "/consent/me")).data.termVersion, DEFAULT_BETA_TERM_VERSION);

  // Version bump requires re-acceptance and fails closed again
  process.env.LUME_BETA_TERM_VERSION = "beta-2027-02";
  const bumpedStatus = await request("participant", "/consent/me");
  assert.equal(bumpedStatus.status, 200);
  assert.equal(bumpedStatus.data.accepted, false);
  assert.equal(bumpedStatus.data.termVersion, "beta-2027-02");

  const blockedAgain = await request("participant", `/participants/${participantId}/floor/today`);
  assert.equal(blockedAgain.status, 403);
  assert.equal(blockedAgain.data?.code, "consent_required");
});
