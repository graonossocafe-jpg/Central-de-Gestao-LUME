type DeterminantTask = {
  dueDate: string | null;
  dueTime: string | null;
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

export function sortActiveDeterminants<T extends DeterminantTask>(tasks: T[], today: string) {
  const urgency = (task: T) => {
    if (!task.dueDate) return 3;
    if (task.dueDate < today) return 0;
    if (task.dueDate === today) return 1;
    return 2;
  };

  return tasks
    .filter((task) => task.isDeterminant && !task.completed && task.status !== "not_done")
    .slice()
    .sort((a, b) => {
      const urgencyDifference = urgency(a) - urgency(b);
      if (urgencyDifference) return urgencyDifference;
      if (a.dueDate !== b.dueDate) return (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
      return (a.dueTime ?? "").localeCompare(b.dueTime ?? "");
    });
}
