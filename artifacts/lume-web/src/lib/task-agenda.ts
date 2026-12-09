import type { Task } from "@workspace/api-client-react";

export type AgendaFrequency = "none" | "daily" | "weekly" | "fortnightly" | "monthly" | "custom";
export type AgendaUnit = "days" | "weeks" | "months";

export type TaskAgendaValue = {
  date: string;
  time: string;
  frequency: AgendaFrequency;
  interval: number;
  unit: AgendaUnit;
  weekdays: number[];
};

export const AGENDA_FREQUENCY_LABELS: Record<AgendaFrequency, string> = {
  none: "Não repetir",
  daily: "Diariamente",
  weekly: "Semanalmente",
  fortnightly: "Quinzenalmente",
  monthly: "Mensalmente",
  custom: "Personalizado",
};

export function taskAgendaValue(task: Task): TaskAgendaValue {
  const legacy = task.agendaConfigured
    ? { date: task.agendaDate, time: task.agendaTime }
    : task.plannedDate
      ? { date: task.plannedDate, time: task.plannedTime }
      : { date: task.dueDate, time: task.dueTime };
  return {
    date: legacy.date?.slice(0, 10) || "",
    time: legacy.time || "",
    frequency: task.agendaFrequency || "none",
    interval: task.agendaInterval || 1,
    unit: task.agendaUnit || "days",
    weekdays: task.agendaWeekdays || [],
  };
}

export function taskAgendaLabel(task: Task, dateFormatter: (date: string) => string) {
  const agenda = taskAgendaValue(task);
  if (!agenda.date) return null;
  const label = agenda.frequency === "none" ? "Agenda" : "Próxima ocorrência";
  return `${label} · ${dateFormatter(agenda.date)}${agenda.time ? ` às ${agenda.time}` : ""}`;
}

export function isTaskAgendaValid(agenda: TaskAgendaValue) {
  return (agenda.frequency === "none" || Boolean(agenda.date)) &&
    (agenda.frequency !== "custom" || agenda.interval >= 1) &&
    (agenda.frequency !== "custom" || agenda.unit !== "weeks" || agenda.weekdays.length > 0);
}
