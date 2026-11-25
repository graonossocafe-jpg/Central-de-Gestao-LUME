import { and, eq, inArray } from "drizzle-orm";
import { db, lumeParticipantMessages as messages, lumeParticipantFiles as files } from "@workspace/db";
import { type Context, HttpError } from "./lume-context";
import { id, mustPerson, type Tx } from "./lume-data";

export type Channel = "shared" | "mentors";
export function canMentor(c: Context) { return c.role === "admin" || c.role === "mentor"; }
export async function requireConversation(c: Context, participantId: string, channel: string, tx: typeof db | Tx = db) {
  await mustPerson(c, participantId, tx);
  if (!["shared", "mentors", "mindset"].includes(channel) ||
      !(canMentor(c) || (c.role === "participant" && c.participantId === participantId && channel !== "mentors"))) {
    throw new HttpError(403, "Esta conversa é restrita à audiência indicada. Operação não tem acesso às notas da mentoria.");
  }
}
export const fileDto = (f: typeof files.$inferSelect) => ({
  id: f.id, name: f.name, size: f.size, contentType: f.contentType, channel: f.channel,
  author: f.author, createdAt: f.createdAt.toISOString(), testName: f.testName,
});
export async function messageDtos(c: Context, rows: (typeof messages.$inferSelect)[], tx: typeof db | Tx = db) {
  if (!rows.length) return [];
  const attachments = await tx.select().from(files).where(and(eq(files.scope, c.scope), eq(files.ready, true), inArray(files.messageId, rows.map(r => r.id))));
  const quotedIds = rows.flatMap(r => r.quotedId ? [r.quotedId] : []);
  const quotes = quotedIds.length ? await tx.select().from(messages).where(and(eq(messages.scope, c.scope), inArray(messages.id, quotedIds))) : [];
  return rows.map(r => {
    // Defend reads as well as writes: a corrupt cross-channel reference must never leak content.
    const quote = quotes.find(q => q.id === r.quotedId && q.channel === r.channel && q.participantId === r.participantId);
    return { id: r.id, channel: r.channel, body: r.body, authorId: r.authorId, author: r.author, authorRole: r.authorRole,
      createdAt: r.createdAt.toISOString(), quote: quote ? { id: quote.id, author: quote.author, excerpt: quote.body.slice(0, 240) } : null,
      files: attachments.filter(f => f.messageId === r.id && f.channel === r.channel && f.participantId === r.participantId).map(fileDto) };
  });
}
export async function writeMentorComment(tx: Tx, c: Context, participantId: string, meetingId: string, comment: string | undefined, channel: string | undefined) {
  if (!canMentor(c)) throw new HttpError(403, "Somente a mentoria ou administração pode registrar uma mentoria realizada.");
  if (!comment?.trim() || !channel || !["shared", "mentors"].includes(channel)) throw new HttpError(400, "Para concluir a mentoria, escreva um comentário e escolha quem pode ler.");
  await requireConversation(c, participantId, channel, tx);
  await tx.insert(messages).values({ id: id(), scope: c.scope, participantId, channel, body: comment.trim(), authorId: c.userId,
    author: c.name, authorRole: c.role, requestId: `meeting:${meetingId}`, meetingId });
}
