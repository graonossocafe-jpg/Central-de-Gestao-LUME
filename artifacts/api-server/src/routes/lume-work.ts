import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, lumeTasks as tasks, lumeMeetings as meetings, lumeEnrollments as enrollments } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { id, audit, mustPerson, mustTask, listTasksFor, listMeetingsFor, meetingRowDto } from "../lib/lume-data";
import { resolveTaskPlacement } from "./lume-boards";
import { writeMentorComment } from "../lib/lume-followup";
import { requireIndividualCredit } from "../lib/lume-mentoring";
import { syncCircleSessionSchedulingTasks } from "../lib/lume-scheduling-tasks";
const router = Router();

router.get("/tasks", async (req, res) => {
  const c = context(res); const query = V.ListTasksQueryParams.parse(req.query);
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, c, query.participantId));
  let rows = await listTasksFor(c);
  if (query.participantId) rows = rows.filter((r) => r.participantId === query.participantId);
  if (query.boardId) rows = rows.filter((r) => r.boardId === query.boardId);
  if (query.search) rows = rows.filter((r) => `${r.title} ${r.description}`.toLocaleLowerCase("pt-BR").includes(query.search!.toLocaleLowerCase("pt-BR")));
  res.json(V.ListTasksResponse.parse(rows));
});
router.post("/tasks", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational", "participant");
  const parsed = V.CreateTaskBody.parse(req.body);
  const data = { ...parsed, dueDate: parsed.dueDate?.toISOString().slice(0, 10) ?? null, plannedDate: parsed.plannedDate?.toISOString().slice(0, 10) ?? null };
  if (!data.title.trim()) throw new HttpError(400, "Informe um título para a tarefa.");
  const placement = await resolveTaskPlacement(c, data.boardId, data.sectionId, data.sectionId ? (data.status ?? null) : (data.status ?? "later"));
  if (data.participantId) await mustPerson(c, data.participantId);
  if (c.role === "participant" && data.visibility === "team") throw new HttpError(403, "Use tarefa privada ou compartilhada com seu acompanhamento.");
  if (data.visibility === "shared" && !data.participantId) throw new HttpError(400, "Uma tarefa compartilhada precisa de participante.");
  if (c.role === "participant" && data.participantId && data.participantId !== c.participantId) throw new HttpError(403, "Não é possível vincular outra pessoa.");
  const rowId = await db.transaction(async (tx) => {
    const taskId = id();
     await tx.insert(tasks).values({
       ...data,
       title: data.title.trim(),
       id: taskId,
       scope: c.scope,
       ownerId: c.userId,
       boardId: placement.boardId,
       sectionId: placement.sectionId,
       status: placement.status,
       assignee: data.assignee ?? c.name,
       participantId: data.participantId ?? (c.role === "participant" ? c.participantId : null),
     });
    await audit(tx, c, { title: "Tarefa criada", kind: "task", description: data.title, participantId: data.participantId, visibility: data.visibility });
    return taskId;
  });
  res.status(201).json(V.CreateTaskResponse.parse((await listTasksFor(c)).find((t) => t.id === rowId)));
});
router.patch("/tasks/:id", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational", "participant");
  const { id: key } = V.UpdateTaskParams.parse(req.params);
  const before = await mustTask(c, key); const { version, dueDate, plannedDate, ...parsed } = V.UpdateTaskBody.parse(req.body);
  const sectionWasMoved = parsed.sectionId !== undefined && parsed.sectionId !== before.sectionId;
  const shouldChooseByStatus = parsed.status !== undefined || (parsed.boardId !== undefined && parsed.boardId !== before.boardId);
  const requestedSectionId = sectionWasMoved ? parsed.sectionId : shouldChooseByStatus ? null : (parsed.sectionId ?? before.sectionId);
  const statusHint = sectionWasMoved ? null : (parsed.status ?? before.status);
  const placement = await resolveTaskPlacement(
    c,
    parsed.boardId ?? before.boardId,
    requestedSectionId,
    statusHint,
    undefined,
    Boolean(before.boardId && !parsed.boardId && parsed.sectionId === undefined),
  );
  const data = {
    ...parsed,
    boardId: placement.boardId,
    sectionId: placement.sectionId,
    status: placement.status,
    ...(dueDate !== undefined ? { dueDate: dueDate?.toISOString().slice(0, 10) ?? null } : {}),
    ...(plannedDate !== undefined ? { plannedDate: plannedDate?.toISOString().slice(0, 10) ?? null } : {}),
  };
  if (data.title !== undefined && !data.title.trim()) throw new HttpError(400, "Informe um título.");
  const row = await db.transaction(async (tx) => {
    const [r] = await tx.update(tasks).set({ ...data, version: sql`${tasks.version} + 1` }).where(and(eq(tasks.scope, c.scope), eq(tasks.id, key), eq(tasks.version, version))).returning();
    if (!r) throw new HttpError(409, "Esta tarefa mudou. Recarregue antes de salvar.");
    await audit(tx, c, { title: data.archived ? "Tarefa arquivada" : data.status === "done" ? "Tarefa concluída" : "Tarefa atualizada", kind: "task", description: r.title, participantId: r.participantId, visibility: r.visibility, previous: before });
    return r;
  });
  const { scope, ownerId, archived, triggerKey, ...dto } = row;
  const name = row.participantId ? (await mustPerson(c, row.participantId)).name : null;
  res.json(V.UpdateTaskResponse.parse({ ...dto, participantName: name, createdAt: row.createdAt.toISOString() }));
});
router.get("/meetings", async (_req, res) => {
  res.json(V.ListMeetingsResponse.parse(await listMeetingsFor(context(res))));
});
router.post("/meetings", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational");
  const data = V.CreateMeetingBody.parse(req.body);
  await mustPerson(c, data.participantId);
  const rowId = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${data.participantId} and scope=${c.scope} for update`);
    const [existing] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.requestId, data.requestId)));
    if (existing) {
      if (existing.participantId !== data.participantId || existing.type !== data.type) throw new HttpError(409, "Identificador já utilizado.");
      await syncCircleSessionSchedulingTasks(tx, c, data.participantId);
      return existing.id;
    }
    if (data.type === "individual" || data.type === "onboarding" || data.type === "black_group") {
      if (!data.enrollmentId) throw new HttpError(400, "Selecione a contratação deste encontro.");
      const [e] = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.id, data.enrollmentId), eq(enrollments.participantId, data.participantId)));
      if (!e) throw new HttpError(400, "Contratação não encontrada para esta pessoa.");
      if (data.type === "individual" && e.sessionsTotal === 0) throw new HttpError(400, "A Jornada não inclui encontros individuais.");
      if (data.type === "onboarding") {
        if (!e.extraOnboarding) throw new HttpError(400, "A Jornada não possui onboarding individual obrigatório.");
        const prior = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.enrollmentId, e.id), eq(meetings.type, "onboarding")));
        if (prior.some((m) => m.status !== "cancelled")) throw new HttpError(409, "Já existe onboarding para esta contratação. Remarque o encontro existente.");
      }
      if (data.type === "black_group" && e.productId !== "black") throw new HttpError(400, "Grupo específico para a LUME Black.");
    } else if (data.enrollmentId) {
      const [e] = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.id, data.enrollmentId), eq(enrollments.participantId, data.participantId)));
      if (!e) throw new HttpError(400, "Contratação inválida.");
    }
    const meetingId = id();
    await tx.insert(meetings).values({ ...data, id: meetingId, scope: c.scope, startsAt: new Date(data.startsAt), mentor: data.mentor ?? c.name });
    await audit(tx, c, { title: "Encontro agendado na central", kind: "meeting", participantId: data.participantId, visibility: "shared", description: data.title });
    await syncCircleSessionSchedulingTasks(tx, c, data.participantId);
    return meetingId;
  });
  res.status(201).json(V.CreateMeetingResponse.parse(await meetingRowDto(c, rowId)));
});
router.patch("/meetings/:id", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational");
  const { id: key } = V.UpdateMeetingParams.parse(req.params);
  const before = await meetingRowDto(c, key);
  const { version, comment, commentChannel, ...data } = V.UpdateMeetingBody.parse(req.body);
  if (data.title !== undefined && !data.title.trim()) throw new HttpError(400, "Informe o título do encontro.");
  await db.transaction(async (tx) => {
    // Serialize credit changes and scheduling updates for the same participant.
    await tx.execute(sql`select id from lume_participants where id=${before.participantId} and scope=${c.scope} for update`);
    const [current] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.id, key)));
    if (!current || current.version !== version) throw new HttpError(409, "Este encontro mudou. Recarregue antes de salvar.");
    if (current.type === "individual" && current.status === "completed" && data.status && data.status !== "completed") {
      throw new HttpError(409, "Uma mentoria realizada preserva seu histórico e crédito. Você pode editar nome, horário e duração.");
    }
    if (data.status === "completed" && current.type === "individual" && current.status !== "completed") {
      if (new Date(data.startsAt ?? current.startsAt).getTime() > Date.now() + 300000) throw new HttpError(400, "O encontro ainda está no futuro. Confira a data antes de concluir.");
      await requireIndividualCredit(tx, c.scope, current.participantId, current.enrollmentId);
      await writeMentorComment(tx, c, current.participantId, key, comment, commentChannel);
    }
    await tx.update(meetings).set({ ...data,
      ...(data.status === "completed" && current.type === "individual" && current.status !== "completed" ? { mentor: c.name } : {}),
      ...(data.startsAt ? { startsAt: new Date(data.startsAt) } : {}), version: sql`${meetings.version} + 1` }).where(and(eq(meetings.scope, c.scope), eq(meetings.id, key), eq(meetings.version, version)));
    await syncCircleSessionSchedulingTasks(tx, c, current.participantId);
    await audit(tx, c, { title: data.status === "completed" ? "Encontro realizado" : "Encontro atualizado", kind: "meeting", participantId: current.participantId, visibility: "shared", description: current.type === "onboarding" ? "Onboarding extra; nenhum crédito dos 12 individuais consumido." : current.title, previous: current });
  });
  res.json(V.UpdateMeetingResponse.parse(await meetingRowDto(c, key)));
});
export default router;
