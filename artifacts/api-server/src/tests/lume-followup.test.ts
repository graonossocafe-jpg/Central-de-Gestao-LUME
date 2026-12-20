/**
 * Database-backed route tests. The context middleware below is test-local ONLY:
 * this tests policy/transactions independently of Clerk. Browser verification covers real auth separately.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, after, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq, sql } from "drizzle-orm";
import {
  db, pool, lumeParticipants as people, lumeEnrollments as enrollments, lumeMeetings as meetings,
  lumeParticipantMessages as messages, lumeParticipantFiles as files, lumeParticipantAttention as attention,
  lumeAttentionEvents as events, lumeNotifications as notifications, lumeContacts as contacts, lumeActivity as activity,
} from "@workspace/db";
import { ZodError } from "zod";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { personDtos } from "../lib/lume-data";
import conversations from "../routes/lume-conversations";
import fileRoutes, { matchesFileSignature } from "../routes/lume-participant-files";
import mentoring from "../routes/lume-mentoring";
import work from "../routes/lume-work";
import attentionRoutes from "../routes/lume-attention";
import peopleRoutes from "../routes/lume-people";

const scope = `test-followup:${randomUUID()}`;
const personId = randomUUID(), otherId = randomUUID(), enrollmentId = randomUUID();
const journeyPersonId = randomUUID(), oldJourneyPersonId = randomUUID(), trialJourneyPersonId = randomUUID(), laterJourneyPersonId = randomUUID(), blackPersonId = randomUUID();
const journeyEnrollmentId = randomUUID(), oldJourneyEnrollmentId = randomUUID(), laterJourneyEnrollmentId = randomUUID(), blackEnrollmentId = randomUUID();
const ctx = (role: Context["role"] = "mentor", assigned = true): Context => ({
  scope, userId: `test:${role}`, name: `Nome autenticado ${role}`, role, demo: false,
  participantId: role === "participant" ? personId : null, assignedIds: assigned ? [personId] : [],
});
const actors: Record<string, Context> = { mentor: ctx(), participant: ctx("participant"), stranger: ctx("mentor", false), operational: ctx("operational"),
  demo: { ...ctx("admin"), demo: true }, admin: ctx("admin"),
  welcomeMentor: { ...ctx(), assignedIds: [journeyPersonId, oldJourneyPersonId, trialJourneyPersonId, laterJourneyPersonId] },
  welcomeParticipant: { ...ctx("participant"), participantId: journeyPersonId },
  oldJourneyParticipant: { ...ctx("participant"), participantId: oldJourneyPersonId } };
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base: string;
const request = async (path: string, method = "GET", body?: unknown, actor = "mentor") => {
  const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-test-actor": actor }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json() as any };
};
const send = (body: string, extra: object = {}) => ({ body, channel: "shared", requestId: randomUUID(), ...extra });
const mentoringBody = (extra: object = {}) => ({ title: "Mentoria real", enrollmentId, startsAt: "2026-01-15T15:00:00.000Z", duration: 45, comment: "Plano combinado na mentoria", channel: "mentors", requestId: randomUUID(), ...extra });
before(async () => {
  await db.insert(people).values([
    { id: personId, scope, name: "Pessoa teste", email: `${personId}@example.invalid` },
    { id: otherId, scope, name: "Outra pessoa", email: `${otherId}@example.invalid` },
    { id: journeyPersonId, scope, name: "Jornada nova", email: `${journeyPersonId}@example.invalid`, membershipTenure: "new" },
    { id: oldJourneyPersonId, scope, name: "Jornada antiga", email: `${oldJourneyPersonId}@example.invalid`, membershipTenure: "over_three_months" },
    { id: trialJourneyPersonId, scope, name: "Teste sem matrícula", email: `${trialJourneyPersonId}@example.invalid`, membershipTenure: "new" },
    { id: laterJourneyPersonId, scope, name: "Matrícula posterior", email: `${laterJourneyPersonId}@example.invalid`, membershipTenure: "new" },
    { id: blackPersonId, scope, name: "Black teste", email: `${blackPersonId}@example.invalid` },
  ]);
  await db.insert(enrollments).values({ id: enrollmentId, scope, participantId: personId, productId: "circulo", productName: "Círculo", productVersion: 1,
    snapshot: {}, mode: "initial", ecosystemStart: "2098-01-01", ecosystemEnd: "2099-03-31", programStart: "2098-01-01", programEnd: "2098-03-31",
    sessionsTotal: 12, extraOnboarding: true, contractReference: "teste", reason: "teste isolado", requestId: randomUUID(), authorId: "test:admin" });
  await db.insert(enrollments).values([
    { id: journeyEnrollmentId, scope, participantId: journeyPersonId, productId: "jornada", productName: "Jornada", productVersion: 1,
      snapshot: {}, mode: "initial", ecosystemStart: "2098-01-01", ecosystemEnd: "2099-03-31", programStart: null, programEnd: null,
      sessionsTotal: 0, extraOnboarding: false, contractReference: "teste", reason: "teste isolado", requestId: randomUUID(), authorId: "test:admin" },
    { id: oldJourneyEnrollmentId, scope, participantId: oldJourneyPersonId, productId: "jornada", productName: "Jornada", productVersion: 1,
      snapshot: {}, mode: "initial", ecosystemStart: "2098-01-01", ecosystemEnd: "2099-03-31", programStart: null, programEnd: null,
      sessionsTotal: 0, extraOnboarding: false, contractReference: "teste", reason: "teste isolado", requestId: randomUUID(), authorId: "test:admin" },
    { id: blackEnrollmentId, scope, participantId: blackPersonId, productId: "black", productName: "LUME Black", productVersion: 1,
      snapshot: {}, mode: "initial", ecosystemStart: "2098-01-01", ecosystemEnd: "2099-03-31", programStart: "2098-01-01", programEnd: "2098-12-31",
      sessionsTotal: 12, extraOnboarding: true, contractReference: "teste", reason: "teste isolado", requestId: randomUUID(), authorId: "test:admin" },
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "mentor"]; next(); });
  app.use(conversations, fileRoutes, mentoring, work, attentionRoutes, peopleRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : (error as any)?.code === "23505" ? 409 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
  for (const table of [notifications, events, attention, files, messages, contacts, activity, meetings, enrollments, people]) await db.delete(table).where(eq(table.scope, scope));
  await pool.end();
});

test("duas audiências, identidade do servidor e citação restrita ao mesmo canal", async () => {
  const privateMessage = await request(`/participants/${personId}/messages`, "POST", send("Nota somente dos mentores", { channel: "mentors", author: "Nome falso", authorId: "fake", authorRole: "admin" }));
  assert.equal(privateMessage.status, 201);
  assert.equal(privateMessage.data.author, "Nome autenticado mentor");
  assert.equal(privateMessage.data.authorRole, "mentor");
  assert.equal((await request(`/participants/${personId}/conversations/mentors/latest`, "GET", undefined, "participant")).status, 403);
  for (const actor of ["stranger", "operational"]) assert.notEqual((await request(`/participants/${personId}/conversations/mentors/latest`, "GET", undefined, actor)).status, 200);
  const shared = await request(`/participants/${personId}/messages`, "POST", send("Mensagem do mentorado"), "participant");
  assert.equal(shared.status, 201);
  const quote = await request(`/participants/${personId}/messages`, "POST", send("Resposta com https://example.com", { quotedId: shared.data.id }));
  assert.equal(quote.status, 201);
  assert.equal(quote.data.quote.excerpt, "Mensagem do mentorado");
  assert.equal((await request(`/participants/${personId}/messages`, "POST", send("Vazamento?", { quotedId: privateMessage.data.id }))).status, 400);
  const visible = await request(`/participants/${personId}/conversations/shared/latest`, "GET", undefined, "participant");
  assert.equal(visible.status, 200);
  assert.equal(JSON.stringify(visible.data).includes("Nota somente dos mentores"), false);
  assert.equal((await request(`/participants/${otherId}/conversations/shared/latest`)).status, 404);
});
test("reenviar mensagem não duplica e não permite reaproveitar a chave em outro canal", async () => {
  const input = send("Mensagem idempotente");
  const first = await request(`/participants/${personId}/messages`, "POST", input);
  const replay = await request(`/participants/${personId}/messages`, "POST", input);
  assert.equal(first.status, 201); assert.equal(replay.data.id, first.data.id);
  assert.equal((await request(`/participants/${personId}/messages`, "POST", { ...input, channel: "mentors" })).status, 409);
});
test("paginação contínua sem sobreposição e cursor privado rejeitado", async () => {
  const now = Date.now();
  await db.insert(messages).values(Array.from({ length: 35 }, (_, i) => ({ id: randomUUID(), scope, participantId: personId, channel: "shared", body: `Mensagem ${i}`,
    author: "Nome autenticado mentor", authorId: "test:mentor", authorRole: "mentor", requestId: randomUUID(), createdAt: new Date(now + i) })));
  const page = await request(`/participants/${personId}/conversations/shared/latest`);
  assert.equal(page.data.messages.length, 30); assert.ok(page.data.nextCursor);
  const older = await request(`/participants/${personId}/conversations/shared/${page.data.nextCursor}`);
  assert.equal(older.status, 200);
  assert.ok(older.data.messages.length > 0);
  assert.equal(older.data.messages.some((m: any) => page.data.messages.some((n: any) => m.id === n.id)), false);
  const hidden = await request(`/participants/${personId}/conversations/mentors/latest`);
  assert.equal((await request(`/participants/${personId}/conversations/shared/${hidden.data.messages[0].id}`)).status, 404);
});
test("arquivos e resultados respeitam participante, dono e canal, incluindo revogação", async () => {
  const fileId = randomUUID();
  await db.insert(files).values({ id: fileId, scope, participantId: personId, channel: "mentors", ownerId: "test:mentor", author: "Mentor", name: "privado.pdf",
    size: 12, contentType: "application/pdf", objectPath: "/objects/test-not-real", ready: true });
  assert.equal((await request(`/participants/${personId}/messages`, "POST", send("Anexo", { attachmentIds: [fileId] }))).status, 400);
  assert.equal((await request(`/files/${fileId}`, "GET", undefined, "participant")).status, 403);
  assert.equal((await request(`/files/${fileId}`, "GET", undefined, "stranger")).status, 404);
  assert.equal((await request(`/uploads/${fileId}/complete`, "POST", undefined, "participant")).status, 404);
  assert.equal((await request(`/participants/${personId}/mindset`, "GET", undefined, "participant")).status, 200);
  assert.equal((await request(`/participants/${personId}/mindset`, "GET", undefined, "operational")).status, 403);
  const mindsetId = randomUUID();
  await db.insert(files).values({ id: mindsetId, scope, participantId: personId, channel: "mindset", ownerId: "test:participant", author: "Pessoa", name: "resultado.png",
    size: 12, contentType: "image/png", objectPath: "/objects/test-image", ready: true, testName: "Teste respondido" });
  const gallery = await request(`/participants/${personId}/mindset`, "GET", undefined, "participant");
  assert.equal(gallery.data[0].testName, "Teste respondido"); assert.equal(JSON.stringify(gallery.data).includes("objectPath"), false);
});
test("validar tamanho, tipo, autoria do mindset e assinaturas dos arquivos antes de publicar", async () => {
  for (const input of [{ channel: "shared", name: "x.exe", contentType: "application/x-msdownload", size: 12 },
    { channel: "shared", name: "x.png", contentType: "image/png", size: 10485761 },
    { channel: "mindset", name: "x.pdf", contentType: "application/pdf", size: 12, testName: "teste" },
    { channel: "mindset", name: "x.png", contentType: "image/png", size: 12 }]) {
    assert.equal((await request(`/participants/${personId}/uploads`, "POST", input)).status, 400);
  }
  assert.equal(matchesFileSignature("image/png", Buffer.from("<script>x</script>")), false);
  assert.equal(matchesFileSignature("image/png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
  assert.equal(matchesFileSignature("application/pdf", Buffer.from("%PDF-1.7")), true);
});
test("matrícula futura exibe 0/12 sem ativar vigência", async () => {
  const [p] = await personDtos(ctx());
  assert.equal(p?.sessionsTotal, 12); assert.equal(p?.sessionsDone, 0);
  assert.equal(p?.sessionEnrollmentStatus, "future"); assert.equal(p?.confirmedProductId, null);
  assert.equal(p?.sessionEnrollmentProductId, "circulo");
  assert.equal(p?.status, "pending");
});
test("boas-vindas exige resposta nova e matrícula confirmada na Jornada", async () => {
  const [journey] = await db.select().from(people).where(eq(people.id, journeyPersonId));
  const [older] = await db.select().from(people).where(eq(people.id, oldJourneyPersonId));
  const [trial] = await db.select().from(people).where(eq(people.id, trialJourneyPersonId));
  const [black] = await db.select().from(people).where(eq(people.id, blackPersonId));
  const [newDto] = await personDtos(ctx("admin"), [journey!]);
  const [oldDto] = await personDtos(ctx("admin"), [older!]);
  const [trialDto] = await personDtos(ctx("admin"), [trial!]);
  const [blackDto] = await personDtos(ctx("admin"), [black!]);
  assert.equal(newDto?.welcomeMeetingStatus, "available");
  assert.equal(newDto?.sessionsTotal, 0);
  assert.equal(oldDto?.welcomeMeetingStatus, null);
  assert.equal(trialDto?.welcomeMeetingStatus, null, "a declared trial with no enrollment does not grant the benefit");
  assert.equal(blackDto?.welcomeMeetingStatus, null);
  assert.equal(blackDto?.sessionsTotal, 12);
  const [laterPerson] = await db.select().from(people).where(eq(people.id, laterJourneyPersonId));
  assert.ok(laterPerson);
  const [beforeEnrollment] = await personDtos(ctx("admin"), [laterPerson]);
  assert.equal(beforeEnrollment?.welcomeMeetingStatus, null);
  await db.insert(enrollments).values({ id: laterJourneyEnrollmentId, scope, participantId: laterJourneyPersonId, productId: "jornada", productName: "Jornada", productVersion: 1,
    snapshot: {}, mode: "initial", ecosystemStart: "2098-01-01", ecosystemEnd: "2099-03-31", programStart: null, programEnd: null,
    sessionsTotal: 0, extraOnboarding: false, contractReference: "teste", reason: "matrícula confirmada depois do cadastro", requestId: randomUUID(), authorId: "test:admin" });
  const [afterEnrollment] = await personDtos(ctx("admin"), [laterPerson]);
  assert.equal(afterEnrollment?.welcomeMeetingStatus, "available", "the saved new-member answer becomes eligible after confirmation");
});
test("benefício da Jornada é reservado uma vez, preserva resposta e não consome créditos", async () => {
  const requestIdA = randomUUID(), requestIdB = randomUUID();
  const body = (requestId: string) => ({
    title: "Boas-vindas individual",
    participantId: journeyPersonId,
    enrollmentId: journeyEnrollmentId,
    type: "welcome_individual",
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    duration: 45,
    requestId,
  });
  const [resultA, resultB] = await Promise.all([
    request("/meetings", "POST", body(requestIdA), "welcomeMentor"),
    request("/meetings", "POST", body(requestIdB), "welcomeMentor"),
  ]);
  assert.deepEqual([resultA.status, resultB.status].sort(), [201, 409]);
  const accepted = resultA.status === 201 ? resultA : resultB;
  const acceptedRequestId = resultA.status === 201 ? requestIdA : requestIdB;
  const replay = await request("/meetings", "POST", body(acceptedRequestId), "welcomeMentor");
  assert.equal(replay.data.id, accepted.data.id, "same request ID returns the same meeting");
  assert.equal((await request("/meetings", "POST", body(randomUUID()), "welcomeMentor")).status, 409);

  assert.equal((await request(`/participants/${oldJourneyPersonId}`, "GET", undefined, "oldJourneyParticipant")).data.participant.welcomeMeetingStatus, null);
  assert.equal((await request("/meetings", "POST", { ...body(randomUUID()), participantId: oldJourneyPersonId, enrollmentId: oldJourneyEnrollmentId }, "welcomeMentor")).status, 403);
  assert.equal((await request("/meetings", "POST", { ...body(randomUUID()), participantId: trialJourneyPersonId, enrollmentId: randomUUID() }, "welcomeMentor")).status, 400);

  const selfRead = await request(`/participants/${journeyPersonId}`, "GET", undefined, "welcomeParticipant");
  assert.equal(selfRead.status, 200);
  assert.equal(selfRead.data.participant.membershipTenure, "new");
  assert.equal((await request(`/participants/${journeyPersonId}`, "GET", undefined, "welcomeMentor")).data.participant.membershipTenure, null);
  assert.equal((await request(`/participants/${otherId}`, "GET", undefined, "welcomeParticipant")).status, 404);
  assert.equal((await request(`/participants/${journeyPersonId}`, "PATCH", {
    version: selfRead.data.participant.version, membershipTenure: "over_three_months",
  }, "admin")).status, 403);

  const changedAnswer = await request(`/participants/${journeyPersonId}`, "PATCH", {
    version: selfRead.data.participant.version, membershipTenure: "over_three_months",
  }, "welcomeParticipant");
  assert.equal(changedAnswer.status, 200);
  const restoredAnswer = await request(`/participants/${journeyPersonId}`, "PATCH", {
    version: changedAnswer.data.version, membershipTenure: "new",
  }, "welcomeParticipant");
  assert.equal(restoredAnswer.status, 200);

  const meeting = await request(`/meetings/${accepted.data.id}`, "PATCH", {
    version: accepted.data.version, status: "completed", comment: "Encontro de boas-vindas concluído.", commentChannel: "shared",
  }, "welcomeMentor");
  assert.equal(meeting.status, 200, JSON.stringify(meeting.data));
  assert.equal((await request("/meetings", "POST", body(randomUUID()), "welcomeMentor")).status, 409, "completion permanently uses the one-time benefit");
  const [completedParticipant] = await db.select().from(people).where(eq(people.id, journeyPersonId));
  const [afterCompletion] = await personDtos(ctx("admin"), [completedParticipant!]);
  assert.equal(afterCompletion?.welcomeMeetingStatus, "used");
  assert.equal(afterCompletion?.sessionsDone, 0, "welcome meeting is not a regular session credit");
  const history = await db.select().from(meetings).where(and(eq(meetings.scope, scope), eq(meetings.participantId, journeyPersonId), eq(meetings.type, "welcome_individual")));
  assert.equal(history.length, 1);
  await db.delete(messages).where(eq(messages.meetingId, accepted.data.id));
  await db.delete(meetings).where(eq(meetings.id, accepted.data.id));
});
test("mentoria e comentário são atômicos, identificados e idempotentes", async () => {
  const input = mentoringBody();
  assert.equal((await request(`/participants/${personId}/mentoring`, "POST", { ...input, comment: "  " })).status, 400);
  assert.equal((await db.select().from(meetings).where(eq(meetings.scope, scope))).length, 0);
  const completed = await request(`/participants/${personId}/mentoring`, "POST", input);
  assert.equal(completed.status, 201, JSON.stringify(completed.data));
  assert.equal(completed.data.mentor, "Nome autenticado mentor");
  assert.equal((await request(`/participants/${personId}/mentoring`, "POST", input)).data.id, completed.data.id);
  assert.equal((await personDtos(ctx()))[0]?.sessionsDone, 1);
  const [comment] = await db.select().from(messages).where(eq(messages.meetingId, completed.data.id));
  assert.equal(comment?.authorId, "test:mentor"); assert.equal(comment?.channel, "mentors");
  assert.equal((await request(`/participants/${personId}/mentoring`, "POST", mentoringBody(), "participant")).status, 403);
});
test("edição personaliza metadados sem saldo e todos os caminhos de conclusão exigem comentário", async () => {
  const key = randomUUID();
  await db.insert(meetings).values({ id: key, scope, participantId: personId, enrollmentId, title: "Agendada", type: "individual",
    startsAt: new Date("2026-01-10T12:00:00Z"), mentor: "Mentor", duration: 60, requestId: randomUUID() });
  assert.equal((await request(`/meetings/${key}`, "PATCH", { version: 1, status: "completed" })).status, 400);
  assert.equal((await request(`/meetings/${key}`, "PATCH", { version: 1, status: "completed", comment: "Comentário", commentChannel: "shared" }, "operational")).status, 403);
  assert.equal((await request(`/meetings/${key}`, "PATCH", { version: 1, status: "completed", comment: "Comentário", commentChannel: "shared" })).status, 200);
  assert.equal((await request(`/meetings/${key}`, "PATCH", { version: 1, status: "completed", comment: "Duplicado", commentChannel: "shared" })).status, 409);
  const edit = await request(`/meetings/${key}`, "PATCH", { version: 2, title: "Título ajustado", duration: 35, startsAt: "2026-01-11T13:30:00Z" });
  assert.equal(edit.status, 200); assert.equal(edit.data.duration, 35);
  await db.insert(meetings).values(["onboarding", "group", "black_group"].map(type => ({
    id: randomUUID(), scope, participantId: personId, enrollmentId, title: "Não consome crédito individual", type,
    startsAt: new Date("2026-01-11T13:30:00Z"), mentor: "Mentor", status: "completed", requestId: randomUUID(),
  })));
  assert.equal((await personDtos(ctx()))[0]?.sessionsDone, 2);
});
test("duas conclusões concorrentes não ultrapassam as 12 contratadas", async () => {
  await db.insert(meetings).values(Array.from({ length: 9 }, () => ({ id: randomUUID(), scope, participantId: personId, enrollmentId, title: "Histórico de teste",
    type: "individual", startsAt: new Date("2026-01-10"), mentor: "Mentor", status: "completed", requestId: randomUUID() })));
  // 2 existing + 9 historical = 11. There is only one remaining credit.
  const results = await Promise.all([request(`/participants/${personId}/mentoring`, "POST", mentoringBody()), request(`/participants/${personId}/mentoring`, "POST", mentoringBody())]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  assert.equal((await personDtos(ctx()))[0]?.sessionsDone, 12);
  const linked = await db.execute(sql`select count(*)::int as n from lume_participant_messages where scope=${scope} and meeting_id is not null`);
  assert.equal(linked.rows[0]?.n, 3);
});
test("vela: apenas transições notificam, reenvio é deduplicado e inbox é privada", async () => {
  const input = { needsAttention: true, version: 0, requestId: randomUUID() };
  assert.equal((await request(`/participants/${personId}/attention`, "PUT", input, "participant")).status, 403);
  const first = await request(`/participants/${personId}/attention`, "PUT", input, "demo");
  assert.equal(first.status, 200); assert.equal(first.data.whatsappStatus, "disabled_demo");
  assert.equal((await request(`/participants/${personId}/attention`, "PUT", input, "demo")).status, 200);
  assert.equal((await request(`/participants/${personId}/attention`, "PUT", { ...input, requestId: randomUUID() }, "demo")).status, 200);
  assert.equal((await db.select().from(notifications).where(eq(notifications.scope, scope))).length, 1);
  const inbox = await request("/notifications", "GET", undefined, "demo");
  assert.equal(inbox.data.length, 1); assert.equal(inbox.data[0].readAt, null);
  assert.equal((await request(`/notifications/${inbox.data[0].id}/read`, "POST", undefined, "mentor")).status, 404);
  assert.equal((await request(`/notifications/${inbox.data[0].id}/read`, "POST", undefined, "demo")).status, 200);
  const participantInbox = await request("/notifications", "GET", undefined, "participant");
  assert.equal(participantInbox.status, 200, "participante acessa somente a própria caixa de lembretes");
  assert.deepEqual(participantInbox.data, []);
  await db.insert(notifications).values({ id: randomUUID(), scope, eventId: (await db.select().from(events).where(and(eq(events.scope, scope), eq(events.changed, true))))[0]!.id,
    participantId: personId, recipientId: actors.stranger!.userId });
  const unassigned = await request("/notifications", "GET", undefined, "stranger");
  assert.equal(unassigned.data[0].participantId, null);
  assert.equal((await request(`/participants/${personId}/attention`, "PUT", { needsAttention: false, version: 0, requestId: randomUUID() }, "demo")).status, 409);
  assert.equal((await request(`/participants/${personId}/attention`, "PUT", { needsAttention: false, version: 1, requestId: randomUUID() }, "demo")).status, 200);
  assert.equal((await request(`/participants/${personId}/attention`, "PUT", input, "demo")).data.needsAttention, false);
});
