import { and, eq } from "drizzle-orm";
import { db, lumeFloorHistory, lumeFloorItems, lumeFloorProfiles } from "@workspace/db";
import { HttpError, type Context } from "./lume-context";
import { businessDate } from "./lume-catalog";
import { id } from "./lume-data";

type FloorExecutor = Pick<typeof db, "select" | "insert" | "update">;
export type FloorItemInput = { id?: string; text: string; pillar: string };
type FloorSnapshot = { id: string; text: string; pillar: string; position: number };

export async function persistFloorItems(
  tx: FloorExecutor,
  c: Context,
  participantId: string,
  expectedVersion: number,
  inputs: FloorItemInput[],
  source: "manual" | "lua_accepted" | "participant_initial" | "participant_adjust_week" | "participant_reduce" | "participant_increase" = "manual",
) {
  const [profile] = await tx.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, c.scope), eq(lumeFloorProfiles.participantId, participantId),
  )).limit(1);
  const currentVersion = profile?.version ?? 0;
  if (currentVersion !== expectedVersion) throw new HttpError(409, "O piso mudou em outra sessão. Recarregue antes de salvar.");
  const existing = await tx.select().from(lumeFloorItems).where(and(
    eq(lumeFloorItems.scope, c.scope), eq(lumeFloorItems.participantId, participantId),
  ));
  const existingById = new Map(existing.map((item) => [item.id, item]));
  for (const item of inputs) {
    if (item.id && !existingById.get(item.id)?.active) throw new HttpError(400, "Um comportamento informado não pertence ao piso ativo.");
  }
  const before = existing.filter((item) => item.active).sort((a, b) => a.position - b.position).map((item) => ({
    id: item.id, text: item.behavior, pillar: item.pillar, position: item.position,
  }));
  const after: FloorSnapshot[] = [];
  for (const [position, input] of inputs.entries()) {
    const previous = input.id ? existingById.get(input.id) : undefined;
    const text = input.text.trim();
    const changedMeaning = Boolean(previous && (previous.behavior !== text || previous.pillar !== input.pillar));
    const itemId = previous && !changedMeaning ? previous.id : id();
    const normalized = { id: itemId, text, pillar: input.pillar, position };
    after.push(normalized);
    if (previous && !changedMeaning) {
      await tx.update(lumeFloorItems).set({
        behavior: normalized.text, pillar: normalized.pillar, position, active: true, updatedAt: new Date(),
      }).where(and(eq(lumeFloorItems.scope, c.scope), eq(lumeFloorItems.participantId, participantId), eq(lumeFloorItems.id, itemId)));
    } else {
      await tx.insert(lumeFloorItems).values({
        id: itemId, scope: c.scope, participantId, behavior: normalized.text,
        pillar: normalized.pillar, position, active: true,
      });
    }
  }
  const keep = after.map((item) => item.id);
  for (const item of existing.filter((row) => row.active && !keep.includes(row.id))) {
    await tx.update(lumeFloorItems).set({ active: false, updatedAt: new Date() }).where(and(
      eq(lumeFloorItems.scope, c.scope), eq(lumeFloorItems.participantId, participantId), eq(lumeFloorItems.id, item.id),
    ));
  }
  const nextVersion = currentVersion + 1;
  if (profile) {
    await tx.update(lumeFloorProfiles).set({
      version: nextVersion,
      changedBy: c.userId,
      updatedAt: new Date(),
      ...(source === "participant_initial" ? { startedOn: businessDate() } : {}),
    })
      .where(and(eq(lumeFloorProfiles.scope, c.scope), eq(lumeFloorProfiles.participantId, participantId)));
  } else {
    await tx.insert(lumeFloorProfiles).values({
      id: id(), scope: c.scope, participantId, startedOn: businessDate(), version: nextVersion, changedBy: c.userId,
    });
  }
  await tx.insert(lumeFloorHistory).values({
    id: id(), scope: c.scope, participantId, actorId: c.userId, actorName: c.name,
    beforeItems: before, afterItems: after, source,
  });
  return nextVersion;
}
