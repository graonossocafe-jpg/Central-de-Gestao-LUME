import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, like } from "drizzle-orm";
import { db, lumeLuaMemories, lumeParticipants } from "@workspace/db";
import type { Context } from "./lume-context";
import { HttpError } from "./lume-context";
import { containsCareRiskSignal, redactPrivateText } from "./lume-floor-messages";

/** How many memories the Lua reads before each conversation, and how many an account keeps. */
const MEMORIES_READ = 30;
/** Older achievements the Lua still reads, so an old "deu certo" can come back when the person doubts herself. */
const ACHIEVEMENTS_READ = 10;
const MEMORIES_KEPT = 300;
const CALL_SUMMARY_LENGTH = 720;
/** How the summary of a call starts in the notebook. */
export const CALL_SUMMARY_PREFIX = "Ligação: ";
const NAME_MARKER = /\{\{PRIMEIRO_NOME\}\}/g;
/** Durable facts ("tem TDAH", "a filha se chama Ana") that newer conversations must not push out of reach. */
const FACTS_READ = 25;
// Never kept, whoever tells them. Words about wanting to die or self-harm are also left out: those go to people, not to notes.
const SECRETS = /\b(senhas?|cpf|rg)\b/i;
// The notebook keeps what the person tells about her own health (decision 014). The Motor does not:
// it comes back to ask how things went, and nobody should be asked about a medicine.
const HEALTH = /\b(rem[eé]dios?|medica(?:ç|c)[aãoõ]\w*|\d+\s*mg|miligramas?|dose|doses|ritalina|venvanse|concerta|metilfenidato|lisdexanfetamina|antidepressivo\w*|diagn[oó]stic\w*|crise\w*|surto\w*)\b/i;

export type LuaMemoryKind = "fato" | "resumo" | "conquista";
export type LuaMemorySource = "chat" | "voz";

async function ownerNames(c: Context): Promise<string[]> {
  const names = [c.name];
  if (c.participantId) {
    const [person] = await db.select({ name: lumeParticipants.name }).from(lumeParticipants)
      .where(and(eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, c.participantId))).limit(1);
    if (person?.name) names.push(person.name);
  }
  return names.filter((name) => name.trim().length >= 2);
}

const mustNotKeep = (text: string) => SECRETS.test(text) || containsCareRiskSignal(text);

/** Cleans a memory before it is stored: no contacts, documents or the person's own name; health only where asked for. */
export async function cleanLuaMemoryText(
  c: Context, value: string, { health = false, maxLength = 400 }: { health?: boolean; maxLength?: number } = {},
): Promise<string | null> {
  let text = value.replace(NAME_MARKER, "a pessoa").replace(/\s+/g, " ").trim();
  for (const name of await ownerNames(c)) {
    text = redactPrivateText(text, name).replace(/\[nome removido\](?:\s+\[nome removido\])*/g, "a pessoa");
  }
  text = text.replace(/\[(?:contato|dado) removido\]/g, "").replace(/\s+/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim().slice(0, maxLength);
  if (text.length < 3 || mustNotKeep(text) || (!health && HEALTH.test(text))) return null;
  return text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
}

/** Writes one memory to the account's own notebook. Returns false when it is not something to keep. */
export async function saveLuaMemory(c: Context, input: { kind: LuaMemoryKind; source: LuaMemorySource; text: string }) {
  if (c.demo) return false;
  // A call summary has several sentences: one that must not be kept leaves alone, instead of erasing the whole call.
  const text = input.source === "voz" && input.kind === "resumo"
    ? await cleanLuaMemoryText(c, input.text.split(/(?<=[.!?…])\s+/)
      .filter((sentence) => !mustNotKeep(sentence)).join(" "), { health: true, maxLength: CALL_SUMMARY_LENGTH })
    : await cleanLuaMemoryText(c, input.text, { health: true });
  if (!text) return false;
  const recent = await db.select({ id: lumeLuaMemories.id, text: lumeLuaMemories.text }).from(lumeLuaMemories)
    .where(and(eq(lumeLuaMemories.scope, c.scope), eq(lumeLuaMemories.ownerId, c.userId)))
    .orderBy(desc(lumeLuaMemories.createdAt)).limit(MEMORIES_KEPT + 20);
  const normalized = text.toLocaleLowerCase("pt-BR");
  if (recent.slice(0, 50).some((item) => item.text.toLocaleLowerCase("pt-BR") === normalized)) return true;
  await db.insert(lumeLuaMemories).values({
    id: randomUUID(),
    scope: c.scope,
    ownerId: c.userId,
    kind: input.kind,
    source: input.source,
    text,
  });
  const overflow = recent.slice(MEMORIES_KEPT - 1).map((item) => item.id);
  if (overflow.length) {
    await db.delete(lumeLuaMemories).where(and(
      eq(lumeLuaMemories.scope, c.scope),
      eq(lumeLuaMemories.ownerId, c.userId),
      inArray(lumeLuaMemories.id, overflow),
    ));
  }
  return true;
}

/** The most recent memories plus older facts and achievements, oldest first, as the Lua reads them. */
export async function loadLuaMemories(c: Context) {
  if (c.demo) return [];
  const columns = {
    id: lumeLuaMemories.id,
    kind: lumeLuaMemories.kind,
    source: lumeLuaMemories.source,
    text: lumeLuaMemories.text,
    createdAt: lumeLuaMemories.createdAt,
  };
  const own = and(eq(lumeLuaMemories.scope, c.scope), eq(lumeLuaMemories.ownerId, c.userId));
  const [recent, facts, achievements] = await Promise.all([
    db.select(columns).from(lumeLuaMemories).where(own)
      .orderBy(desc(lumeLuaMemories.createdAt)).limit(MEMORIES_READ),
    db.select(columns).from(lumeLuaMemories).where(and(own, eq(lumeLuaMemories.kind, "fato")))
      .orderBy(desc(lumeLuaMemories.createdAt)).limit(MEMORIES_READ + FACTS_READ),
    db.select(columns).from(lumeLuaMemories).where(and(own, eq(lumeLuaMemories.kind, "conquista")))
      .orderBy(desc(lumeLuaMemories.createdAt)).limit(MEMORIES_READ + ACHIEVEMENTS_READ),
  ]);
  const seen = new Set(recent.map((row) => row.id));
  const older = achievements.filter((row) => !seen.has(row.id)).slice(0, ACHIEVEMENTS_READ);
  const olderFacts = facts.filter((row) => !seen.has(row.id)).slice(0, FACTS_READ);
  const rows = [...recent, ...olderFacts, ...older].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return rows.map((row) => ({
    quando: row.createdAt.toISOString().slice(0, 10),
    tipo: row.kind,
    onde: row.source,
    texto: row.text,
  }));
}

const CALL_REMEMBERED_DAYS = 30;

/** What the last call was about, to open the next one from there. */
export async function lastLuaCall(c: Context): Promise<{ at: Date; text: string } | null> {
  if (c.demo) return null;
  const [row] = await db.select({ at: lumeLuaMemories.createdAt, text: lumeLuaMemories.text }).from(lumeLuaMemories).where(and(
    eq(lumeLuaMemories.scope, c.scope),
    eq(lumeLuaMemories.ownerId, c.userId),
    eq(lumeLuaMemories.source, "voz"),
    eq(lumeLuaMemories.kind, "resumo"),
    like(lumeLuaMemories.text, `${CALL_SUMMARY_PREFIX}%`),
    gte(lumeLuaMemories.createdAt, new Date(Date.now() - CALL_REMEMBERED_DAYS * 86_400_000)),
  )).orderBy(desc(lumeLuaMemories.createdAt)).limit(1);
  return row ?? null;
}

/** Everything in the account's notebook, newest first, for "O que a Lua lembra". */
export async function listLuaMemories(c: Context) {
  return db.select({
    id: lumeLuaMemories.id,
    kind: lumeLuaMemories.kind,
    source: lumeLuaMemories.source,
    text: lumeLuaMemories.text,
    createdAt: lumeLuaMemories.createdAt,
  }).from(lumeLuaMemories)
    .where(and(eq(lumeLuaMemories.scope, c.scope), eq(lumeLuaMemories.ownerId, c.userId)))
    .orderBy(desc(lumeLuaMemories.createdAt), asc(lumeLuaMemories.id)).limit(MEMORIES_KEPT);
}

export async function deleteLuaMemory(c: Context, id: string) {
  const removed = await db.delete(lumeLuaMemories).where(and(
    eq(lumeLuaMemories.scope, c.scope),
    eq(lumeLuaMemories.ownerId, c.userId),
    eq(lumeLuaMemories.id, id),
  )).returning({ id: lumeLuaMemories.id });
  if (!removed.length) throw new HttpError(404, "Essa lembrança não está no seu caderno.");
}

export async function clearLuaMemories(c: Context) {
  await db.delete(lumeLuaMemories).where(and(
    eq(lumeLuaMemories.scope, c.scope),
    eq(lumeLuaMemories.ownerId, c.userId),
  ));
}
