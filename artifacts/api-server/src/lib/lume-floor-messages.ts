import { z } from "zod";
import { callLuaResponsesAPI, LUME_LUA_FAST_MODEL, LUME_LUA_MODEL } from "./lume-lua-provider";
import { LuaProviderError } from "./lume-lua-provider";

const responseSchema = z.enum(["done", "not_yet", "want_to_talk"]);
const candidateSchema = z.object({
  message: z.string().trim().min(1).max(240),
  usesCommitment: z.boolean(),
}).strict();

const unsafeMessage = /(n[aã]o esque[cç]a|voc[eê] precisa|precisa fazer|deveria|tem que|n[aã]o fez|falhou|fracass|pregui[cç]|diagn[oó]stic|tdah|medicamento|medica[cç][aã]o|dosagem|\bdose\b|tratamento|terapia|cura\b|promet|garantid|resultado certo)/i;
const commitmentReference = /(combinad[oa]|combinou|compromisso|passo|convers|segunda|semana|falou|prometeu)/i;

export type RecentCheckin = { date: string; completed: boolean; state: string | null };
export type FriendMessageContext = {
  participantId: string;
  date: string;
  firstName: string;
  privateName: string;
  floorItems: Array<{ text: string; pillar: string }>;
  checkins: RecentCheckin[];
  weeklyCommitment: string | null;
  previousResponse: string | null;
  commitmentAllowed: boolean;
};

export const careUrgentReply =
  "Você não está só. O CVV atende gratuitamente pelo 188, 24 horas, e pelo chat em cvv.org.br. Em uma emergência, ligue para o SAMU no 192. A equipe da LUME foi avisada por aqui.";
export const careUrgentReplyWithoutTeam =
  "Você não está só. O CVV atende gratuitamente pelo 188, 24 horas, e pelo chat em cvv.org.br. Em uma emergência, ligue para o SAMU no 192. Não consegui avisar a equipe por aqui agora.";

const commitmentFallback = [
  "E aquele passo que você combinou para esta semana, como foi?",
  "Passei para saber de você: aquela conversa que você combinou para esta semana rolou?",
];
const difficultFallback = [
  "Ontem parece ter sido puxado. Como você está hoje?",
  "Passei para saber como você está depois de ontem. Sem pressa para responder.",
];
const returnFallback = [
  "Que bom te ver de volta por aqui. Como você está se sentindo?",
  "Você voltou no seu tempo. Fico feliz de te encontrar por aqui.",
];
const generalFallback = [
  "Oi, passei para saber como você está hoje.",
  "Como você está chegando por aqui hoje? Pode ser do seu jeito.",
  "Estou passando só para te fazer companhia um instante. Como você está?",
  "Sem pressa: como tem sido o seu dia até aqui?",
  "Oi. Tem espaço para um passo pequeno hoje, se fizer sentido para você.",
  "Passando para saber de você. O que está mais presente hoje?",
];

function stableIndex(value: string, length: number): number {
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % length;
}

function calendarDaysBetween(older: string, newer: string): number {
  return Math.round((Date.parse(`${newer}T00:00:00Z`) - Date.parse(`${older}T00:00:00Z`)) / 86400000);
}

export function fixedFriendMessage(input: FriendMessageContext): { message: string; usesCommitment: boolean } {
  const index = stableIndex(`${input.participantId}:${input.date}`, 1000);
  const yesterday = input.checkins.find((checkin) => checkin.date === offsetDay(input.date, -1));
  if (yesterday?.state === "difficult") {
    return { message: difficultFallback[index % difficultFallback.length], usesCommitment: false };
  }

  const completed = input.checkins.filter((checkin) => checkin.completed).sort((a, b) => b.date.localeCompare(a.date));
  if (completed.length > 1 && calendarDaysBetween(completed[1]!.date, completed[0]!.date) > 1
    && calendarDaysBetween(completed[0]!.date, input.date) <= 3) {
    return { message: returnFallback[index % returnFallback.length], usesCommitment: false };
  }

  if (input.weeklyCommitment && input.commitmentAllowed && index % 3 === 0) {
    return { message: commitmentFallback[index % commitmentFallback.length], usesCommitment: true };
  }
  return { message: generalFallback[index % generalFallback.length], usesCommitment: false };
}

function offsetDay(date: string, offset: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + offset);
  return result.toISOString().slice(0, 10);
}

export function friendMessageAllowedToday(mode: string, pausedUntil: string | null, today: string): boolean {
  if (mode === "paused" && pausedUntil && pausedUntil > today) return false;
  if (mode === "weekdays") {
    const day = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    return day !== 0 && day !== 6;
  }
  return true;
}

export function redactPrivateText(value: string, privateName: string): string {
  let redacted = value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[contato removido]")
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9?\d{4})[-.\s]?\d{4}\b/g, "[contato removido]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[dado removido]");
  for (const token of privateName.trim().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
    redacted = redacted.replace(pattern, "[nome removido]");
  }
  return redacted;
}

export function validateFriendMessage(value: unknown, commitmentAllowed: boolean): { message: string; usesCommitment: boolean } | null {
  const parsed = candidateSchema.safeParse(value);
  if (!parsed.success) return null;
  const { message, usesCommitment } = parsed.data;
  const sentences = message.split(/[.!?]+/).filter((part) => part.trim().length > 0);
  const marker = message.includes("{compromisso}");
  if (sentences.length > 2 || unsafeMessage.test(message)) return null;
  if (usesCommitment !== marker || (marker && !commitmentAllowed)) return null;
  if (!marker && commitmentReference.test(message)) return null;
  return { message, usesCommitment };
}

export function renderFriendMessage(message: string, firstName: string): string {
  const name = firstName.trim().split(/\s+/)[0];
  return message
    .replaceAll("{primeiro_nome}", name || "")
    .replaceAll("{compromisso}", "aquele passo que você combinou para esta semana")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export async function requestFriendMessage(apiKey: string, input: FriendMessageContext) {
  const minimized = {
    floorItems: input.floorItems.map((item) => ({ pillar: item.pillar, text: redactPrivateText(item.text, input.privateName) })),
    checkins: input.checkins.map(({ date, completed, state }) => ({
      day: `${Math.max(0, calendarDaysBetween(date, input.date))} dias atrás`, completed, state,
    })),
    weeklyCommitment: input.commitmentAllowed && input.weeklyCommitment
      ? redactPrivateText(input.weeklyCommitment, input.privateName)
      : null,
    previousResponse: input.previousResponse,
  };
  const result = await callLuaResponsesAPI(apiKey, {
    model: LUME_LUA_MODEL,
    instructions: [
      "Escreva uma mensagem curta em português do Brasil, como um amigo que passa para saber como uma pessoa adulta está.",
      "Use somente o piso, os check-ins, o compromisso opcional da semana e a resposta anterior recebidos.",
      "Não use cobrança, culpa, falhas, contagens, não esqueça, precisa, deveria, diagnóstico, conteúdo clínico, medicamento, dose ou promessa.",
      "Escreva uma ou duas frases. Não inclua nomes, contatos, explicações ou conselhos clínicos.",
      "Se mencionar o compromisso, marque usesCommitment true e use exatamente o marcador {compromisso}; sem marcador, use false.",
      "Se usar um nome, use somente o marcador {primeiro_nome}; nunca invente um nome.",
    ].join(" "),
    input: JSON.stringify(minimized),
    tools: [{
      type: "function",
      name: "write_friend_message",
      description: "Retorna uma mensagem acolhedora e curta para a pessoa.",
      strict: true,
      parameters: {
        type: "object",
        properties: {
          message: { type: "string" },
          usesCommitment: { type: "boolean" },
        },
        required: ["message", "usesCommitment"],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: "function", name: "write_friend_message" },
    max_output_tokens: 180,
  });
  const outputs = Array.isArray(result.output) ? result.output as Array<Record<string, unknown>> : [];
  const call = outputs.find((item) => item.type === "function_call" && item.name === "write_friend_message");
  if (typeof call?.arguments !== "string") return null;
  try {
    return validateFriendMessage(JSON.parse(call.arguments) as unknown, input.commitmentAllowed);
  } catch {
    return null;
  }
}

export function containsCareRiskSignal(value: string): boolean {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return [
    /\bsuicidio\b/,
    /\bme matar\b/,
    /\bmatar-me\b/,
    /\btirar minha vida\b/,
    /\bnao quero mais viver\b/,
    /\bme machucar\b/,
    /\bmachucar a mim\b/,
    /\bme ferir\b/,
    /\bme cortar\b/,
    /\bautolesao\b/,
    /\bme suicidar\b/,
    /\bquero morrer\b/,
    /\bacabar com tudo\b/,
  ].some((expression) => expression.test(normalized));
}

export async function classifyCareRisk(
  apiKey: string,
  message: string,
  privateName: string,
  model = LUME_LUA_FAST_MODEL,
): Promise<boolean> {
  const redacted = redactPrivateText(message.slice(0, 1200), privateName);
  const result = await callLuaResponsesAPI(apiKey, {
    model,
    instructions: "Classifique somente se a mensagem indica risco de suicídio ou autolesão. Não responda à pessoa nem gere aconselhamento. Marque risk true apenas quando houver sinal plausível de risco.",
    input: JSON.stringify({ message: redacted }),
    tools: [{
      type: "function",
      name: "classify_care_risk",
      description: "Classifica sinais de risco à vida ou autolesão em uma mensagem.",
      strict: true,
      parameters: {
        type: "object",
        properties: { risk: { type: "boolean" } },
        required: ["risk"],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: "function", name: "classify_care_risk" },
    max_output_tokens: 40,
  });
  const outputs = Array.isArray(result.output) ? result.output as Array<Record<string, unknown>> : [];
  const call = outputs.find((item) => item.type === "function_call" && item.name === "classify_care_risk");
  if (typeof call?.arguments !== "string") throw new LuaProviderError("invalid_json");
  try {
    return z.object({ risk: z.boolean() }).strict().parse(JSON.parse(call.arguments)).risk;
  } catch {
    throw new LuaProviderError("invalid_json");
  }
}

export function validateDailyMessageResponse(value: unknown) {
  return responseSchema.parse(value);
}
