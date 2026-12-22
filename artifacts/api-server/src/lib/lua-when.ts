/**
 * O dia e a hora que a pessoa escreveu na mensagem. O servidor confere o que a Lua entendeu, mas só quando a
 * mensagem diz UM dia ou UMA hora sem dúvida; com dois ou mais ("de hoje para amanhã", "academia às 7 e médico
 * às 15"), vale o que a Lua separou para cada item.
 */
import { businessDate } from "./lume-catalog";

export function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function mondayOf(date: string) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - ((value.getUTCDay() + 6) % 7));
  return value.toISOString().slice(0, 10);
}

const WEEKDAYS: Array<[RegExp, number]> = [
  [/\bsegunda(?:-feira)?\b/, 1], [/\bter[cç]a(?:-feira)?\b/, 2], [/\bquarta(?:-feira)?\b/, 3],
  [/\bquinta(?:-feira)?\b/, 4], [/\bsexta(?:-feira)?\b/, 5], [/\bs[áa]bado\b/, 6], [/\bdomingo\b/, 0],
];

function validDate(value: string) {
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Todos os dias citados, sem repetir. "Ontem" conta: é de onde a tarefa sai, não para onde vai. */
export function mentionedDates(message: string, today = businessDate()): string[] {
  const text = message.toLocaleLowerCase("pt-BR");
  const found: string[] = [];
  for (const match of text.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)) found.push(match[1]!);
  for (const match of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/g)) {
    found.push(`${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}`);
  }
  if (/\bhoje\b/.test(text)) found.push(today);
  if (/\bontem\b/.test(text)) found.push(shiftDate(today, -1));
  if (/\bdepois\s+de\s+amanh[ãa]/.test(text)) found.push(shiftDate(today, 2));
  if (/(?:^|\s)amanh[ãa](?:$|\s|[,.!?;:])/.test(text.replace(/\bdepois\s+de\s+amanh[ãa]/g, " "))) found.push(shiftDate(today, 1));
  if (/\bpr[oó]xima semana\b/.test(text)) found.push(shiftDate(mondayOf(today), 7));
  if (/\b(?:esta|essa) semana\b/.test(text)) found.push(mondayOf(today));
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  for (const [pattern, day] of WEEKDAYS) {
    if (pattern.test(text)) found.push(shiftDate(today, (day - weekday + 7) % 7 || 7));
  }
  return [...new Set(found.filter(validDate))];
}

/** "15/01" ou "dia 31": a pessoa disse um dia, mas quem completa o mês ou o ano é a Lua. */
function hasPartialDate(message: string) {
  return /\bdia\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b(?!\/)|\b\d{1,2}\s+de\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/i.test(message);
}

export function hasDate(message: string) {
  return mentionedDates(message).length > 0 || hasPartialDate(message);
}

/** O dia, quando só um foi dito. "Ontem" e "esta semana" sozinhos não viram data nova: quem entende é a Lua. */
export function onlyDate(message: string, today = businessDate()): string | null {
  const dates = mentionedDates(message, today);
  const full = /\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g;
  if (dates.length !== 1 || hasPartialDate(message.replace(full, " "))) return null;
  const written = /\b20\d{2}-\d{2}-\d{2}\b/.test(message) || full.test(message);
  return dates[0]! < today && !written ? null : dates[0]!;
}

const CLOCK = String.raw`(\d{1,2})(?:(?::|h)([0-5]\d))?(?:\s*(?:horas|h)\b)?(?![\d/])(\s+e\s+meia\b)?(\s+(?:da|de)\s+(?:manh[ãa]|tarde|noite|madrugada))?`;
const BEFORE_CLOCK = String.raw`(?:às|as|à|pras|pra\s+as|para\s+as|para\s+às)`;
const DURATION = /(?:\b(?:em|daqui(?:\s+a)?|por|durante|de|dura|mais|uns|umas)\s+)$/;

/** `sure` é falso quando a hora serve para manhã e noite ("às 3", "às 8"): aí a Lua escolhe o período. */
export type SaidTime = { value: string; sure: boolean };

function clockValue(hour: string, minute?: string, half?: string, period?: string): SaidTime | null {
  let value = Number(hour);
  if (value > 23) return null;
  const part = period?.trim().split(/\s+/).pop();
  if (part === "tarde" && value < 12) value += 12;
  if (part === "noite") value = value === 12 ? 0 : value < 12 ? value + 12 : value;
  return {
    value: `${String(value).padStart(2, "0")}:${half ? "30" : minute ?? "00"}`,
    sure: Boolean(part) || value === 0 || value >= 12 || hour.startsWith("0"),
  };
}

export function mentionedTimes(message: string): SaidTime[] {
  const text = message.toLocaleLowerCase("pt-BR").replace(/\bmeio[- ]dia\b/g, "às 12h").replace(/\bmeia[- ]noite\b/g, "às 00h");
  const found: SaidTime[] = [];
  const taken: Array<[number, number]> = [];
  const add = (match: RegExpMatchArray, groups: Array<string | undefined>) => {
    const start = match.index!;
    if (taken.some(([from, to]) => start < to && start + match[0].length > from)) return;
    const time = clockValue(groups[0]!, groups[1], groups[2], groups[3]);
    if (!time) return;
    taken.push([start, start + match[0].length]);
    if (!found.some((item) => item.value === time.value)) found.push(time);
  };
  for (const match of text.matchAll(new RegExp(`(?:^|\\s)${BEFORE_CLOCK}\\s+${CLOCK}`, "g"))) add(match, match.slice(1));
  // "8h", "8:30", "15 horas" sem "às" na frente: hora, desde que não seja duração ("em 2 horas", "por 1h").
  for (const match of text.matchAll(/(?<![\d/:])(\d{1,2})(?:[:h]([0-5]\d)|\s*(?:h|horas))(?![\da-z])/g)) {
    if (!DURATION.test(text.slice(0, match.index!))) add(match, [match[1], match[2]]);
  }
  return found;
}

/** "Das 14 às 15h30": início e fim. */
export function mentionedRange(message: string): { inicio: SaidTime; fim: SaidTime } | null {
  const text = message.toLocaleLowerCase("pt-BR");
  const match = new RegExp(`(?:^|\\s)das?\\s+${CLOCK}\\s+(?:às?|as|até\\s+(?:às?|as))\\s+${CLOCK}`).exec(text);
  if (!match) return null;
  const inicio = clockValue(match[1]!, match[2], match[3], match[4] ?? match[8]);
  const fim = clockValue(match[5]!, match[6], match[7], match[8]);
  return inicio && fim ? { inicio, fim } : null;
}

/** A hora da mensagem corrige a da Lua, menos quando as duas são a mesma no relógio ("às 3" e 15:00). */
export function settleTime(chosen: unknown, said: SaidTime): string {
  if (typeof chosen !== "string") return said.value;
  const clock = (value: string) => `${Number(value.slice(0, 2)) % 12}:${value.slice(3)}`;
  return !said.sure && clock(chosen) === clock(said.value) ? chosen : said.value;
}

/** "Academia às 8 e o médico amanhã": mais de um item, então nada do que foi dito vale para todos. */
export function oneItemOnly(message: string) {
  return !/[,;\n]|\s(?:e|tamb[ée]m)\s(?!meia\b)/i.test(message.trim());
}

export type LuaVoiceTurn = { role: "user" | "assistant"; content: string };

const SHORT_YES = /^(sim|pode|pode sim|isso|isso mesmo|t[áa]|beleza|ok|okay|claro|manda|fechado|bora|faz|fa[çc]a|por favor|com certeza|perfeito|exato)(?![\p{L}\p{N}])/iu;

/**
 * The words that authorize a voice action. Usually the person's last turn. A short "sim"/"pode"
 * answering the Lua's own question ("Quer que eu crie…?") is the order itself, so that question
 * counts with it. A "não" never does.
 */
export function voiceActionMessage(turns: LuaVoiceTurn[]): string {
  let userIndex = -1;
  for (let index = turns.length - 1; index >= 0; index--) {
    if (turns[index]!.role === "user") { userIndex = index; break; }
  }
  if (userIndex < 0) return "";
  const latest = turns[userIndex]!.content.trim();
  const answer = latest.replace(/[.!,]+$/u, "");
  if (answer.length > 40 || !SHORT_YES.test(answer) || /(?<![\p{L}\p{N}])n[ãa]o(?![\p{L}\p{N}])/iu.test(answer)) return latest;
  const asked = turns[userIndex - 1];
  if (asked?.role !== "assistant" || !asked.content.includes("?")) return latest;
  return `${asked.content}\n${latest}`;
}

/**
 * For changing a day or time, an order can take two messages: "muda a academia" → "Para que horas?" → "8h".
 * A short answer that brings the day or time is read together with the order it completes.
 */
export function orderAcrossTurns(turns: LuaVoiceTurn[]): string {
  const own = voiceActionMessage(turns);
  const index = turns.map((turn) => turn.role).lastIndexOf("user");
  const latest = turns[index]?.content.trim() ?? "";
  if (own !== latest || latest.length > 40 || turns[index - 1]?.role !== "assistant" || !turns[index - 1]!.content.includes("?")) return own;
  if (/(?<![\p{L}])n[ãa]o(?![\p{L}])/iu.test(latest) || !(hasDate(latest) || mentionedTimes(latest).length || /^\D{0,12}\d{1,2}\D{0,3}$/.test(latest))) return own;
  const order = turns.slice(0, index - 1).filter((turn) => turn.role === "user").at(-1);
  return order ? `${order.content}\n${latest}` : own;
}
