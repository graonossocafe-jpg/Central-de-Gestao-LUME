import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, lumeMeetings as meetings, lumeContacts as contacts, lumeParticipantMessages as messages } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, requireRole, HttpError } from "../lib/lume-context";
import { id, mustPerson, audit, meetingRowDto } from "../lib/lume-data";
import { requireConversation, writeMentorComment } from "../lib/lume-followup";
import { requireIndividualCredit } from "../lib/lume-mentoring";
import { syncCircleSessionSchedulingTasks } from "../lib/lume-scheduling-tasks";

const router = Router();
router.post("/participants/:id/mentoring", async (req, res): Promise<void> => {
  const c = context(res); requireRole(c, "admin", "mentor");
  const { id: participantId } = V.RegisterMentoringParams.parse(req.params);
  const data = V.RegisterMentoringBody.parse(req.body);
  await mustPerson(c, participantId);
  await requireConversation(c, participantId, data.channel);
  if (!data.title.trim() || !data.comment.trim()) throw new HttpError(400, "Informe título e comentário da mentoria.");
  if (new Date(data.startsAt).getTime() > Date.now() + 300000) throw new HttpError(400, "Uma mentoria realizada não pode estar no futuro. Use Encontro para agendar.");
  const meetingId = await db.transaction(async tx => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [existing] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.requestId, data.requestId)));
    if (existing) {
      const [comment] = await tx.select().from(messages).where(and(eq(messages.scope, c.scope), eq(messages.meetingId, existing.id)));
      if (existing.participantId !== participantId || existing.type !== "individual" || existing.enrollmentId !== data.enrollmentId ||
        existing.title !== data.title.trim() || existing.startsAt.getTime() !== new Date(data.startsAt).getTime() || existing.duration !== data.duration ||
        comment?.authorId !== c.userId || comment?.body !== data.comment.trim() || comment?.channel !== data.channel) throw new HttpError(409, "Identificador já utilizado em outro registro.");
      return existing.id;
    }
    await requireIndividualCredit(tx, c.scope, participantId, data.enrollmentId);
    const key = id();
    await tx.insert(meetings).values({ id: key, scope: c.scope, participantId, enrollmentId: data.enrollmentId, title: data.title.trim(),
      type: "individual", startsAt: new Date(data.startsAt), duration: data.duration, mentor: c.name, status: "completed", requestId: data.requestId });
    await writeMentorComment(tx, c, participantId, key, data.comment, data.channel);
    await tx.insert(contacts).values({ id: id(), scope: c.scope, participantId, author: c.name, type: "completed_call", summary: "Mentoria registrada. Comentário disponível na conversa com a audiência escolhida." });
    await audit(tx, c, { title: "Mentoria realizada", kind: "meeting", participantId, visibility: "shared", description: "Uma sessão individual registrada na matrícula, com comentário obrigatório." });
    await syncCircleSessionSchedulingTasks(tx, c, participantId);
    return key;
  });
  res.status(201).json(V.RegisterMentoringResponse.parse(await meetingRowDto(c, meetingId)));
});
export default router;
