export type FloorFlame = "ready" | "lit" | "rekindled";
export type TeamFloorFlame = FloorFlame | "low";

export function calendarDaysBetween(from: string, to: string): number {
  const parse = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Data de calendário inválida.");
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new Error("Data de calendário inválida.");
    }
    return date.getTime();
  };
  return Math.floor((parse(to) - parse(from)) / 86_400_000);
}

export function daysAwayAfterReturn(previousCompletedDate: string | null, floorStartedOn: string, today: string): number {
  const anchor = previousCompletedDate ?? floorStartedOn;
  return Math.max(0, calendarDaysBetween(anchor, today) - 1);
}

export function floorFlame(completed: boolean, returned: boolean): FloorFlame {
  if (completed && returned) return "rekindled";
  return completed ? "lit" : "ready";
}

export function teamFloorFlame(completed: boolean, returned: boolean): TeamFloorFlame {
  return completed ? floorFlame(true, returned) : "low";
}

export function addCalendarDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function weekStartInSaoPaulo(date: string): string {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return addCalendarDays(date, -((day + 6) % 7));
}

export function saoPauloDateFromInstant(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
