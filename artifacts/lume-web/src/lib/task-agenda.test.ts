import assert from "node:assert/strict";
import test from "node:test";
import type { Task } from "@workspace/api-client-react";
import { isTaskAgendaValid, taskAgendaLabel, taskAgendaValue } from "./task-agenda.ts";

function task(values: Partial<Task> = {}) {
  return {
    id: "task-test",
    title: "Tarefa fictícia",
    description: "",
    status: "week",
    completed: false,
    priority: "medium",
    isDeterminant: false,
    agendaConfigured: false,
    agendaDate: null,
    agendaTime: null,
    agendaFrequency: "none",
    agendaInterval: 1,
    agendaUnit: "days",
    agendaWeekdays: [],
    agendaStartDate: null,
    dueDate: null,
    dueTime: null,
    plannedDate: null,
    plannedTime: null,
    labels: [],
    assignees: [],
    ...values,
  } as Task;
}

test("legacy cards show the planned date and its own time before falling back to due", () => {
  assert.deepEqual(taskAgendaValue(task({
    plannedDate: "2026-12-10", plannedTime: "09:30", dueDate: "2026-12-12", dueTime: "12:00",
  })), {
    date: "2026-12-10", time: "09:30", frequency: "none", interval: 1, unit: "days", weekdays: [],
  });
  assert.deepEqual(taskAgendaValue(task({ dueDate: "2026-12-12", dueTime: "12:00" })).date, "2026-12-12");
});

test("configured agenda overrides both historical date fields", () => {
  const value = taskAgendaValue(task({
    agendaConfigured: true, agendaDate: "2026-12-08", agendaTime: "10:15", agendaFrequency: "daily",
    plannedDate: "2026-12-10", plannedTime: "09:30", dueDate: "2026-12-12", dueTime: "12:00",
  }));
  assert.equal(value.date, "2026-12-08");
  assert.equal(value.time, "10:15");
  assert.equal(taskAgendaLabel(task({
    agendaConfigured: true, agendaDate: "2026-12-08", agendaTime: "10:15", agendaFrequency: "daily",
  }), (date) => date), "Próxima ocorrência · 2026-12-08 às 10:15");
});

test("frequency requires an initial date and custom weeks require a weekday", () => {
  assert.equal(isTaskAgendaValid({ date: "", time: "", frequency: "daily", interval: 1, unit: "days", weekdays: [] }), false);
  assert.equal(isTaskAgendaValid({ date: "2026-12-08", time: "", frequency: "custom", interval: 2, unit: "weeks", weekdays: [] }), false);
  assert.equal(isTaskAgendaValid({ date: "2026-12-08", time: "", frequency: "custom", interval: 2, unit: "weeks", weekdays: [1, 3] }), true);
});
