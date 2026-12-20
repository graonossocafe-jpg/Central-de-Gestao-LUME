import { Router } from "express";
import { and, eq, isNull, sql, desc } from "drizzle-orm";
import { db, lumeParticipants as people, lumeProducts as products, lumeEnrollments as enrollments, lumeTasks as tasks, lumeContacts as contacts } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, requireRole, HttpError } from "../lib/lume-context";
import { id, mustPerson, personDtos, catalogFor, enrollmentDtos, listTasksFor, listMeetingsFor, listActivityFor, audit, personFilter } from "../lib/lume-data";
import { addCalendarMonths } from "../lib/lume-catalog";
import { resolveTaskPlacement } from "./lume-boards";
import { syncCircleSessionSchedulingTasks } from "../lib/lume-scheduling-tasks";
import { approveNow } from "../lib/lume-approval";

const router = Router();
router.get("/products", async (_req, res) => {
  res.json(V.ListProductsResponse.parse(await catalogFor(context(res))));
});
router.patch("/products/:id", async (req, res) => {
  const c = context(res); requireRole(c, "admin");
  const { id: key } = V.UpdateProductParams.parse(req.params);
  const data = V.UpdateProductBody.parse(req.body);
  const [before] = await db.select().from(products).where(and(eq(products.scope, c.scope), eq(products.productKey, key)));
  if (!before) throw new HttpError(404, "Produto não encontrado.");
  await db.transaction(async (tx) => {
    const [row] = await tx.update(products).set({ description: data.description, version: sql`${products.version} + 1` }).where(and(eq(products.id, before.id), eq(products.version, data.version))).returning();
    if (!row) throw new HttpError(409, "O catálogo mudou. Recarregue para revisar a nova versão.");
    await audit(tx, c, { title: "Nova versão do catálogo", kind: "product", description: "Descrição atualizada sem alterar contratações anteriores.", previous: before });
  });
  res.json(V.UpdateProductResponse.parse((await catalogFor(c)).find((p) => p.id === key)));
});
router.get("/participants", async (req, res) => {
  const query = V.ListParticipantsQueryParams.parse(req.query);
  let rows = await personDtos(context(res));
  if (query.search) { const s = query.search.toLocaleLowerCase("pt-BR"); rows = rows.filter((r) => `${r.name} ${r.email}`.toLocaleLowerCase("pt-BR").includes(s)); }
  if (query.product) rows = rows.filter((r) => (r.confirmedProductId ?? r.productId) === query.product);
  if (query.status) rows = rows.filter((r) => r.status === query.status);
  res.json(V.ListParticipantsResponse.parse(rows));
});
router.post("/participants", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "operational");
  const data = V.CreateParticipantBody.parse(req.body);
  const row = await db.transaction(async (tx) => {
    const [person] = await tx.insert(people).values({ ...data, email: data.email.toLowerCase().trim(), id: id(), scope: c.scope, name: data.name.trim() }).returning();
    await audit(tx, c, { title: "Cadastro criado", kind: "participant", participantId: person!.id, description: "Pacote informado aguardando conferência." });
    return person!;
  });
  res.status(201).json(V.CreateParticipantResponse.parse((await personDtos(c, [row]))[0]));
});
router.get("/participants/:id", async (req, res) => {
  const c = context(res); const { id: key } = V.GetParticipantParams.parse(req.params);
  const p = await mustPerson(c, key);
  const [persons, es, ts, ms, activity, cs] = await Promise.all([
    personDtos(c, [p]), enrollmentDtos(c, key), listTasksFor(c), listMeetingsFor(c), listActivityFor(c, key),
    db.select().from(contacts).where(and(eq(contacts.scope, c.scope), eq(contacts.participantId, key))).orderBy(desc(contacts.createdAt)),
  ]);
  res.json(V.GetParticipantResponse.parse({
    participant: persons[0], enrollments: es,
    tasks: ts.filter((t) => t.participantId === key), meetings: ms.filter((m) => m.participantId === key),
    contacts: c.role === "participant" ? [] : cs.map(({ scope, ...r }) => ({ ...r, createdAt: r.createdAt.toISOString() })), activity,
  }));
});
router.patch("/participants/:id", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "participant");
  const { id: key } = V.UpdateParticipantParams.parse(req.params);
  const before = await mustPerson(c, key); const { version, membershipTenure, ...data } = V.UpdateParticipantBody.parse(req.body);
  if (membershipTenure !== undefined && c.role !== "participant") throw new HttpError(403, "Só a própria pessoa pode informar há quanto tempo faz parte da LUME.");
  if (c.role !== "admin" && data.mentor !== undefined) throw new HttpError(403, "A atribuição do mentor é uma ação administrativa.");
  if (c.role === "mentor" && (data.productId !== undefined || data.name !== undefined)) throw new HttpError(403, "Alteração cadastral restrita à pessoa ou gestão.");
  const person = await db.transaction(async (tx) => {
    const [row] = await tx.update(people).set({
      ...data,
      ...(membershipTenure !== undefined ? { membershipTenure } : {}),
      version: sql`${people.version} + 1`,
    }).where(and(personFilter(c), eq(people.id, key), eq(people.version, version))).returning();
    if (!row) throw new HttpError(409, "O cadastro mudou em outra sessão. Recarregue antes de salvar.");
    await audit(tx, c, { title: "Cadastro atualizado", kind: "participant", participantId: key, visibility: "shared", description: data.productId && data.productId !== before.productId ? "Pacote informado corrigido; sem nova vigência, saldo ou kit automático." : membershipTenure !== undefined && membershipTenure !== before.membershipTenure ? "Tempo de participação informado pela própria pessoa." : "Dados e objetivos atualizados.", previous: before });
    return row;
  });
  res.json(V.UpdateParticipantResponse.parse((await personDtos(c, [person]))[0]));
});
router.post("/participants/:id/approve", async (req, res) => {
  const c = context(res); requireRole(c, "admin");
  const { id: key } = V.ApproveParticipantParams.parse(req.params);
  res.json(V.ApproveParticipantResponse.parse(await approveNow(c, { participantId: key })));
});
router.post("/participants/:id/enrollments", async (req, res) => {
  const c = context(res); requireRole(c, "admin");
  const { id: key } = V.CreateEnrollmentParams.parse(req.params);
  const parsed = V.CreateEnrollmentBody.parse(req.body);
  const data = {
    ...parsed,
    ecosystemStart: parsed.ecosystemStart.toISOString().slice(0, 10),
    ecosystemEnd: parsed.ecosystemEnd.toISOString().slice(0, 10),
    programStart: parsed.programStart?.toISOString().slice(0, 10) ?? null,
    programEnd: parsed.programEnd?.toISOString().slice(0, 10) ?? null,
  };
  await mustPerson(c, key);
  if (data.ecosystemEnd <= data.ecosystemStart) throw new HttpError(400, "O término deve ser posterior ao início.");
  if (data.programStart && data.programEnd && data.programEnd <= data.programStart) throw new HttpError(400, "Confira as datas do acompanhamento.");
  const product = (await catalogFor(c)).find((p) => p.id === data.productId)!;
  if (product.individualSessions && (!data.programStart || !data.programEnd)) throw new HttpError(400, "Informe início e término do acompanhamento, separados do ecossistema.");
  const enrollment = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id = ${key} and scope = ${c.scope} for update`);
    const [existing] = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.requestId, data.requestId)));
    if (existing) {
      if (existing.participantId !== key || existing.productId !== data.productId || existing.ecosystemStart !== data.ecosystemStart || existing.ecosystemEnd !== data.ecosystemEnd) throw new HttpError(409, "Identificador já utilizado em outra operação.");
      return existing;
    }
    const previous = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.participantId, key)));
    if (data.mode === "initial" && previous.length) throw new HttpError(409, "Já existe contratação. Use renovação, upgrade ou concessão, preservando o histórico.");
    if (data.mode === "upgrade" && !previous.length) throw new HttpError(400, "Upgrade exige contratação anterior.");
    const [row] = await tx.insert(enrollments).values({ ...data, id: id(), scope: c.scope, participantId: key, productName: product.name, productVersion: product.version, snapshot: product, sessionsTotal: product.individualSessions, extraOnboarding: product.extraOnboarding, authorId: c.userId }).returning();
    await tx.update(people).set({ status: "active", version: sql`${people.version} + 1` }).where(and(eq(people.scope, c.scope), eq(people.id, key)));
    // A new program gets one scheduling task. Not a completed session, no credit consumed.
    if (product.extraOnboarding) {
      const placement = await resolveTaskPlacement(c, null, null, "later", tx);
      const [lastTask] = await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
        .where(and(
          eq(tasks.scope, c.scope),
          eq(tasks.boardId, placement.boardId),
          placement.sectionId ? eq(tasks.sectionId, placement.sectionId) : isNull(tasks.sectionId),
          eq(tasks.archived, false),
        ));
      await tx.insert(tasks).values({
        id: id(), scope: c.scope, ownerId: c.userId, participantId: key,
        boardId: placement.boardId, sectionId: placement.sectionId, status: placement.status,
        position: lastTask.position + 1,
        title: `Agendar onboarding extra · ${product.name}`,
        description: "Com Vitor, separado dos 12 encontros individuais.",
        visibility: "team", origin: "enrollment", triggerKey: `onboarding:${row!.id}`,
        assignee: "Gean", area: "Operação das mentorias",
      }).onConflictDoNothing();
    }
    await syncCircleSessionSchedulingTasks(tx, c, key);
    await audit(tx, c, { title: "Contratação confirmada", kind: "enrollment", participantId: key, visibility: "shared", description: `${product.name} · ${data.ecosystemStart} a ${data.ecosystemEnd}. ${data.reason}`, previous: previous.map((e) => ({ id: e.id, ecosystemStart: e.ecosystemStart, ecosystemEnd: e.ecosystemEnd })) });
    return row!;
  });
  const rows = await enrollmentDtos(c, key);
  res.status(201).json(V.CreateEnrollmentResponse.parse(rows.find((e) => e.id === enrollment.id)));
});
router.post("/contacts", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational");
  const data = V.CreateContactBody.parse(req.body); await mustPerson(c, data.participantId);
  const row = await db.transaction(async (tx) => {
    const [r] = await tx.insert(contacts).values({ ...data, id: id(), scope: c.scope, author: c.name }).returning();
    await audit(tx, c, { title: data.type === "attempted_call" ? "Tentativa de ligação registrada" : "Contato registrado", kind: "contact", participantId: data.participantId, description: "Consulte o registro para conferir o resultado e os combinados." });
    return r!;
  });
  res.status(201).json(V.CreateContactResponse.parse(row));
});
export default router;
