import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db, lumeAiModelChanges } from "@workspace/db";
import { logger } from "../logger";
import { aiPriceFor } from "./pricing";
import { aiConfigFor, type AiPurpose, type AiTextPurpose } from "./purposes";

/**
 * The owner switches models on screen (decision 010). Order: test on the owner's own account → choice for
 * everyone → LUME_AI_MODEL_<USE> → default in the code. Only models with a known price can be chosen, so
 * the cost panel never guesses.
 */
export const AI_TEXT_MODELS = [
  { model: "gpt-6.2-astra", label: "Astra" },
  { model: "gpt-6.2-sol", label: "Sol" },
  { model: "gpt-6-luna", label: "Luna" },
] as const;
export const AI_VOICE_MODELS = [
  { model: "gpt-realtime-2.1", label: "Voz 2.1" },
  { model: "gpt-realtime-2.1-mini", label: "Voz 2.1 mini" },
] as const;
export const AI_VOICE_MODEL_DEFAULT = "gpt-realtime-2.1-mini";

/**
 * Uses the owner can switch. "cuidado" stays out on purpose: it is what notices that someone is at risk, and a
 * swap there needs its own tests. "testable" = the owner is the one who receives it, so testing alone makes sense.
 */
export const AI_SWITCHABLE = [
  { purpose: "conversa", testable: true },
  // Only an Iluminado can call, so a test on the owner's account would never be heard.
  { purpose: "voz", testable: false },
  { purpose: "mentoria", testable: true },
  { purpose: "resumo_voz", testable: true },
  { purpose: "rapido", testable: true },
  { purpose: "mensagem_amigo", testable: false },
  { purpose: "sugestao_piso", testable: false },
] as const satisfies ReadonlyArray<{ purpose: AiPurpose; testable: boolean }>;
export type AiSwitchablePurpose = typeof AI_SWITCHABLE[number]["purpose"];

export function isAiSwitchable(purpose: AiPurpose): purpose is AiSwitchablePurpose {
  return AI_SWITCHABLE.some((item) => item.purpose === purpose);
}

export function aiModelOptions(purpose: AiPurpose): ReadonlyArray<{ model: string; label: string }> {
  return purpose === "voz" ? AI_VOICE_MODELS : AI_TEXT_MODELS;
}

export function aiDefaultModel(purpose: AiSwitchablePurpose): string {
  if (purpose !== "voz") return aiConfigFor(purpose as AiTextPurpose).model;
  return process.env.LUME_VOICE_MODEL?.trim() || AI_VOICE_MODEL_DEFAULT;
}

type Choice = { purpose: string; appliesTo: string; model: string | null };
const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; rows: Promise<Choice[]> }>();

function currentChoices(scope: string): Promise<Choice[]> {
  const known = cache.get(scope);
  if (known && Date.now() - known.at < CACHE_MS) return known.rows;
  const rows = db.selectDistinctOn([lumeAiModelChanges.purpose, lumeAiModelChanges.appliesTo], {
    purpose: lumeAiModelChanges.purpose, appliesTo: lumeAiModelChanges.appliesTo, model: lumeAiModelChanges.model,
  }).from(lumeAiModelChanges).where(eq(lumeAiModelChanges.scope, scope))
    .orderBy(lumeAiModelChanges.purpose, lumeAiModelChanges.appliesTo, desc(lumeAiModelChanges.createdAt))
    // The Lua always answers: with no reading of the choices, the default model does.
    .catch((): Choice[] => { logger.warn("AI model choices could not be read; using the defaults"); return []; });
  if (cache.size > 200) cache.clear();
  cache.set(scope, { at: Date.now(), rows });
  return rows;
}

function pick(choices: Choice[], purpose: AiSwitchablePurpose, appliesTo: string) {
  // A private test left over from when this use could be tested alone no longer counts.
  if (appliesTo && !AI_SWITCHABLE.some((item) => item.purpose === purpose && item.testable)) return null;
  const model = choices.find((row) => row.purpose === purpose && row.appliesTo === appliesTo)?.model;
  return model && aiModelOptions(purpose).some((option) => option.model === model) ? model : null;
}

/** The model for this use and this account. Never throws. */
export async function chosenAiModel(purpose: AiPurpose, actor: { scope: string; userId: string } | null): Promise<string | null> {
  if (!isAiSwitchable(purpose) || actor?.scope.startsWith("demo:")) return null;
  const choices = await currentChoices(actor?.scope ?? "live");
  return (actor ? pick(choices, purpose, actor.userId) : null) ?? pick(choices, purpose, "");
}

export async function setAiModel(input: {
  scope: string; userId: string; purpose: AiSwitchablePurpose; audience: "eu" | "todos"; model: string | null;
}) {
  await db.insert(lumeAiModelChanges).values({
    id: randomUUID(), scope: input.scope, purpose: input.purpose,
    appliesTo: input.audience === "eu" ? input.userId : "", model: input.model, changedBy: input.userId,
  });
  cache.delete(input.scope);
}

export async function aiModelSettings(scope: string, userId: string, canChange: boolean) {
  cache.delete(scope);
  const [choices, log] = await Promise.all([
    currentChoices(scope),
    db.select().from(lumeAiModelChanges).where(eq(lumeAiModelChanges.scope, scope))
      .orderBy(desc(lumeAiModelChanges.createdAt)).limit(40),
  ]);
  return {
    canChange,
    purposes: AI_SWITCHABLE.map(({ purpose, testable }) => ({
      purpose,
      testable,
      defaultModel: aiDefaultModel(purpose),
      everyone: pick(choices, purpose, "") ?? aiDefaultModel(purpose),
      mine: pick(choices, purpose, userId),
      options: aiModelOptions(purpose).map(({ model, label }) => {
        const { price } = aiPriceFor(model);
        return { model, label, inputUsd: price.audioInput ?? price.input, outputUsd: price.audioOutput ?? price.output };
      }),
    })),
    changes: log.filter((row) => row.appliesTo === "" || row.appliesTo === userId).slice(0, 8).map((row) => ({
      purpose: row.purpose,
      audience: row.appliesTo === "" ? "todos" as const : "eu" as const,
      model: row.model,
      changedAt: row.createdAt.toISOString(),
    })),
  };
}
