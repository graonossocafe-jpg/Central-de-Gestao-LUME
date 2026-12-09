export type AgendaFrequency = "none" | "daily" | "weekly" | "fortnightly" | "monthly" | "custom";
export type AgendaUnit = "days" | "weeks" | "months";

export type AgendaRecurrence = {
  frequency: AgendaFrequency;
  interval: number;
  unit: AgendaUnit;
  weekdays: number[];
};

const DAY_MS = 86_400_000;

function asUtcDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Data da Agenda inválida.");
  const result = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value) {
    throw new Error("Data da Agenda inválida.");
  }
  return result;
}

function toDateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

function addDays(value: string, days: number) {
  const next = asUtcDate(value);
  next.setUTCDate(next.getUTCDate() + days);
  return toDateOnly(next);
}

function addMonthsClamped(current: string, anchor: string, months: number) {
  const from = asUtcDate(current);
  const anchorDay = asUtcDate(anchor).getUTCDate();
  const monthIndex = from.getUTCFullYear() * 12 + from.getUTCMonth() + months;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDateOnly(new Date(Date.UTC(year, month, Math.min(anchorDay, lastDay))));
}

function mondayOf(value: string) {
  const date = asUtcDate(value);
  const daysFromMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysFromMonday);
  return date;
}

function nextCustomWeekday(current: string, anchor: string, interval: number, weekdays: number[]) {
  const anchorMonday = mondayOf(anchor).getTime();
  const allowed = new Set(weekdays);
  for (let offset = 1; offset <= interval * 7 + 7; offset += 1) {
    const candidate = asUtcDate(current);
    candidate.setUTCDate(candidate.getUTCDate() + offset);
    const weekIndex = Math.floor((mondayOf(toDateOnly(candidate)).getTime() - anchorMonday) / (DAY_MS * 7));
    if (weekIndex >= 0 && weekIndex % interval === 0 && allowed.has(candidate.getUTCDay())) {
      return toDateOnly(candidate);
    }
  }
  throw new Error("Não foi possível calcular a próxima data personalizada.");
}

export function nextAgendaOccurrence(
  current: string,
  start: string,
  recurrence: AgendaRecurrence,
): string | null {
  if (recurrence.frequency === "none") return null;
  const interval = Math.trunc(recurrence.interval);
  if (!Number.isFinite(interval) || interval < 1 || interval > 999) {
    throw new Error("O intervalo da Agenda deve ser um número positivo de até 999.");
  }
  asUtcDate(current);
  asUtcDate(start);
  switch (recurrence.frequency) {
    case "daily": return addDays(current, 1);
    case "weekly": return addDays(current, 7);
    case "fortnightly": return addDays(current, 15);
    case "monthly": return addMonthsClamped(current, start, 1);
    case "custom":
      if (recurrence.unit === "days") return addDays(current, interval);
      if (recurrence.unit === "weeks") {
        if (recurrence.weekdays.length === 0 || recurrence.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
          throw new Error("Escolha pelo menos um dia da semana.");
        }
        return nextCustomWeekday(current, start, interval, recurrence.weekdays);
      }
      if (recurrence.unit === "months") return addMonthsClamped(current, start, interval);
      throw new Error("Unidade personalizada inválida.");
    default: return null;
  }
}
