import { and, eq, gte, inArray } from "drizzle-orm";
import { db, lumeAiUsage } from "@workspace/db";
import { logger } from "../logger";
import { estimateAiCostUsd } from "./pricing";
import { aiActorHash, currentAiMessage, saoPauloToday } from "./usage";

/**
 * The most one Iluminado can cost in a calendar month (decision 012). Close to it the call stops, and later the
 * chat moves to the cheapest model: the Lua keeps answering, and the care check never depends on this.
 */
export const AI_PERSON_CAP_USD_DEFAULT = 9;
const VOICE_STOPS_AT = 0.8;
const SAVER_STARTS_AT = 0.9;
export const AI_SAVER_MODEL = "gpt-6-luna";

export type AiPersonLevel = "normal" | "sem_voz" | "economico";

export function aiPersonCapUsd(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.LUME_AI_PERSON_CAP_USD);
  return Number.isFinite(value) && value > 0 ? value : AI_PERSON_CAP_USD_DEFAULT;
}

export function aiPersonLevel(spentUsd: number, capUsd = aiPersonCapUsd()): AiPersonLevel {
  if (spentUsd >= capUsd * SAVER_STARTS_AT) return "economico";
  return spentUsd >= capUsd * VOICE_STOPS_AT ? "sem_voz" : "normal";
}

async function spentThisMonth(scope: string, hashes: string[]): Promise<Map<string, number>> {
  const spent = new Map<string, number>();
  if (!hashes.length) return spent;
  const rows = await db.select().from(lumeAiUsage).where(and(
    eq(lumeAiUsage.scope, scope),
    inArray(lumeAiUsage.actorHash, hashes),
    gte(lumeAiUsage.eventDate, `${saoPauloToday().slice(0, 7)}-01`),
  ));
  for (const row of rows) spent.set(row.actorHash!, (spent.get(row.actorHash!) ?? 0) + estimateAiCostUsd(row.model, row));
  return spent;
}

/** Never throws: without a reading of the month, the Lua works as usual. */
export async function aiPersonLevelOf(scope: string, userId: string): Promise<AiPersonLevel> {
  try {
    const hash = aiActorHash(scope, userId);
    return aiPersonLevel((await spentThisMonth(scope, [hash])).get(hash) ?? 0);
  } catch {
    logger.warn("The person's AI spending could not be read; working as usual");
    return "normal";
  }
}

/** Answers the current chat message with the cheapest model. If OpenAI refuses it, the default model answers. */
export function answerWithSaverModel() {
  currentAiMessage()?.models.set("conversa", AI_SAVER_MODEL);
}

/** For the cost panel: how many people are near the limit, never who. */
export async function aiPersonCapSummary(scope: string, userIds: string[]) {
  const limitUsd = aiPersonCapUsd();
  const spent = [...(await spentThisMonth(scope, userIds.map((userId) => aiActorHash(scope, userId)))).values()];
  const levels = spent.map((value) => aiPersonLevel(value, limitUsd));
  const cents = (value: number) => Math.round(value * 100) / 100;
  return {
    limitUsd,
    voiceStopsUsd: cents(limitUsd * VOICE_STOPS_AT),
    saverStartsUsd: cents(limitUsd * SAVER_STARTS_AT),
    people: spent.length,
    highestUsd: spent.length ? cents(Math.max(...spent)) : null,
    withoutVoice: levels.filter((level) => level !== "normal").length,
    inSaver: levels.filter((level) => level === "economico").length,
  };
}
