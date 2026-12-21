import type { GoogleCalendarEvent } from "../google-calendar-provider";

/**
 * Regras da proatividade (método, nosso; plano "Proatividade contextual"). Puras: sem banco, sem rede.
 * Os números são hipóteses do beta, ajustáveis com o que a medição mostrar.
 */
export const PROACTIVE_KINDS = ["checkin", "agenda", "retomada"] as const;
export type ProactiveKind = typeof PROACTIVE_KINDS[number];

/** Janela em que a Lua pode chegar (minutos do dia em São Paulo). O check-in foi a pessoa que marcou: janela maior. */
export const PROACTIVE_HOURS: Record<ProactiveKind, { from: number; to: number }> = {
  checkin: { from: 6 * 60, to: 23 * 60 },
  agenda: { from: 8 * 60, to: 21 * 60 },
  retomada: { from: 8 * 60, to: 21 * 60 },
};
/** No máximo 2 abordagens por dia por iniciativa da Lua; check-ins combinados contam à parte, até 4. */
export const DAILY_LIMIT = { checkin: 4, initiative: 2 } as const;
export const AGENDA_LEAD_MINUTES = 120;
export const AGENDA_MIN_LEAD_MINUTES = 30;
export const RETOMADA_AFTER_DAYS = 2;
export const RETOMADA_UNTIL_DAYS = 10;
export const RETOMADA_COOLDOWN_DAYS = 7;
export const SILENT_AFTER_CHECKIN_HOURS = 24;
export const SILENT_WITHOUT_CHECKIN_DAYS = 3;
/** Uma abordagem sem resposta some do app depois disso: a Lua não acumula cobranças. */
export const APPROACH_EXPIRES_HOURS = 12;

const SAO_PAULO_OFFSET_MS = 3 * 60 * 60 * 1000; // UTC-3, sem horário de verão

export function saoPauloMinutes(instant: Date) {
  const local = new Date(instant.getTime() - SAO_PAULO_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

export function saoPauloDay(instant: Date) {
  return new Date(instant.getTime() - SAO_PAULO_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant of a São Paulo day at the given minute of the day. */
export function saoPauloAt(day: string, minutes: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + SAO_PAULO_OFFSET_MS + minutes * 60_000);
}

export function withinProactiveHours(kind: ProactiveKind, instant: Date) {
  const minutes = saoPauloMinutes(instant);
  const hours = PROACTIVE_HOURS[kind];
  return minutes >= hours.from && minutes < hours.to;
}

export function ceilToMinute(instant: Date) {
  return new Date(Math.ceil(instant.getTime() / 60_000) * 60_000);
}

/**
 * When to offer help with a meeting: two hours before, never before 8h (then at 8h, if there is still time),
 * never after 21h, and only with at least 30 minutes left. Null means "don't".
 */
export function agendaNoticeTime(start: Date, now: Date): Date | null {
  let at = ceilToMinute(new Date(Math.max(start.getTime() - AGENDA_LEAD_MINUTES * 60_000, now.getTime())));
  const minutes = saoPauloMinutes(at);
  if (minutes < PROACTIVE_HOURS.agenda.from) at = saoPauloAt(saoPauloDay(at), PROACTIVE_HOURS.agenda.from);
  if (!withinProactiveHours("agenda", at)) return null;
  if (start.getTime() - at.getTime() < AGENDA_MIN_LEAD_MINUTES * 60_000) return null;
  return at;
}

/**
 * A meeting worth preparing: a timed event with other people or a call link, that the person did not decline
 * and that the Central did not create itself (the Lua's own focus blocks are not meetings).
 */
export function isMeetingToPrepare(event: GoogleCalendarEvent & { hangoutLink?: string; conferenceData?: unknown }) {
  if (!event.id || !event.start?.dateTime) return false;
  if (event.extendedProperties?.private?.lumeApp) return false;
  const attendees = event.attendees ?? [];
  const self = attendees.find((attendee) => (attendee as { self?: boolean }).self);
  if (self?.responseStatus === "declined") return false;
  return attendees.length >= 2 || Boolean(event.hangoutLink) || Boolean(event.conferenceData);
}

/**
 * What the browser notice says. Always generic: it shows on the lock screen, so it never carries the task,
 * the agreement or the meeting. The details are only inside the Central.
 */
export const NOTICE_TEXT: Record<ProactiveKind, { title: string; body: string }> = {
  checkin: { title: "Lua", body: "Chegou a hora do que vocês combinaram. Bora?" },
  agenda: { title: "Lua", body: "Tem um compromisso chegando. Quer preparar comigo?" },
  retomada: { title: "Lua", body: "Sem culpa: que tal retomar com 2 minutos?" },
};
