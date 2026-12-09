type DeterminantTask = {
  dueDate: string | null;
  dueTime: string | null;
  plannedDate?: string | null;
  plannedTime?: string | null;
  agendaConfigured?: boolean;
  agendaDate?: string | null;
  agendaTime?: string | null;
  isDeterminant: boolean;
  completed: boolean;
  status: string;
};

const saoPauloDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function saoPauloToday(now = new Date()) {
  const parts = Object.fromEntries(
    saoPauloDateFormatter.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function taskAgendaDateTime(task: Pick<DeterminantTask, "dueDate" | "dueTime" | "plannedDate" | "plannedTime" | "agendaConfigured" | "agendaDate" | "agendaTime">) {
  if (task.agendaConfigured) return { date: task.agendaDate ?? null, time: task.agendaTime ?? null };
  return task.plannedDate
    ? { date: task.plannedDate, time: task.plannedTime ?? null }
    : { date: task.dueDate, time: task.dueTime };
}

export function sortActiveDeterminants<T extends DeterminantTask>(tasks: T[], today: string) {
  const agendaOf = (task: T) => taskAgendaDateTime(task);
  const urgency = (task: T) => {
    const { date } = agendaOf(task);
    if (!date) return 3;
    if (date < today) return 0;
    if (date === today) return 1;
    return 2;
  };

  return tasks
    .filter((task) => task.isDeterminant && !task.completed && task.status !== "not_done")
    .slice()
    .sort((a, b) => {
      const urgencyDifference = urgency(a) - urgency(b);
      if (urgencyDifference) return urgencyDifference;
      const agendaA = agendaOf(a);
      const agendaB = agendaOf(b);
      if (agendaA.date !== agendaB.date) return (agendaA.date ?? "").localeCompare(agendaB.date ?? "");
      return (agendaA.time ?? "").localeCompare(agendaB.time ?? "");
    });
}
