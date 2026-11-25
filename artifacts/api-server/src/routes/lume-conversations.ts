import { Router } from "express";
import { and, eq, desc, lt, or, inArray, sql } from "drizzle-orm";
import { db, lumeParticipantMessages as messages, lumeParticipantFiles as files } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError } from "../lib/lume-context";
import { id } from "../lib/lume-data";
import { requireConversation, messageDtos } from "../lib/lume-followup";

const router = Router();
router.get("/participants/:id/conversations/:channel/:cursor", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId, channel, cursor } = V.ListParticipantMessagesParams.parse(req.params);
  await requireConversation(c, participantId, channel);
  const where = and(eq(messages.scope, c.scope), eq(messages.participantId, participantId), eq(messages.channel, channel));
  let boundary;
  if (cursor !== "latest") {
    const [anchor] = await db.select().from(messages).where(and(where, eq(messages.id, cursor)));
    if (!anchor) throw new HttpError(404, "Página não encontrada nesta conversa.");
    boundary = or(lt(messages.createdAt, anchor.createdAt), and(eq(messages.createdAt, anchor.createdAt), lt(messages.id, anchor.id)));
  }
  const page = await db.select().from(messages).where(and(where, boundary)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(31);
  const selected = page.slice(0, 30);
  const nextCursor = page.length > 30 ? selected.at(-1)!.id : null;
  res.json(V.ListParticipantMessagesResponse.parse({ messages: await messageDtos(c, selected.reverse()), nextCursor }));
});
router.post("/participants/:id/messages", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.SendParticipantMessageParams.parse(req.params);
  const data = V.SendParticipantMessageBody.parse(req.body);
  await requireConversation(c, participantId, data.channel);
  const attachmentIds = [...new Set(data.attachmentIds ?? [])].sort();
  if (!data.body.trim() && !attachmentIds.length) throw new HttpError(400, "Escreva uma mensagem ou anexe um arquivo.");
  const row = await db.transaction(async tx => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [existing] = await tx.select().from(messages).where(and(eq(messages.scope, c.scope), eq(messages.authorId, c.userId), eq(messages.requestId, data.requestId)));
    if (existing) {
      const attached = await tx.select({ id: files.id }).from(files).where(and(eq(files.scope, c.scope), eq(files.messageId, existing.id)));
      if (existing.participantId !== participantId || existing.channel !== data.channel || existing.body !== data.body.trim() || existing.quotedId !== (data.quotedId ?? null) ||
          JSON.stringify(attached.map(f => f.id).sort()) !== JSON.stringify(attachmentIds)) throw new HttpError(409, "Identificador de envio já utilizado em outra mensagem.");
      return existing;
    }
    if (data.quotedId) {
      const [quote] = await tx.select().from(messages).where(and(eq(messages.scope, c.scope), eq(messages.id, data.quotedId), eq(messages.participantId, participantId), eq(messages.channel, data.channel)));
      if (!quote) throw new HttpError(400, "Só é possível citar uma mensagem desta mesma conversa.");
    }
    if (attachmentIds.length) {
      const selected = await tx.select().from(files).where(and(eq(files.scope, c.scope), inArray(files.id, attachmentIds)));
      if (selected.length !== attachmentIds.length || selected.some(f => !f.ready || f.ownerId !== c.userId || f.participantId !== participantId || f.channel !== data.channel || f.messageId)) {
        throw new HttpError(400, "Anexo indisponível ou pertencente a outra conversa.");
      }
    }
    const [created] = await tx.insert(messages).values({ id: id(), scope: c.scope, participantId, channel: data.channel,
      body: data.body.trim(), quotedId: data.quotedId ?? null, authorId: c.userId, author: c.name, authorRole: c.role, requestId: data.requestId }).returning();
    if (attachmentIds.length) await tx.update(files).set({ messageId: created!.id }).where(and(eq(files.scope, c.scope), inArray(files.id, attachmentIds)));
    return created!;
  });
  res.status(201).json(V.SendParticipantMessageResponse.parse((await messageDtos(c, [row]))[0]));
});
export default router;
