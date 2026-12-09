import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "@workspace/api-client-react";
import { saoPauloToday, sortActiveDeterminants } from "../../../../lib/api-client-react/src/task-utils.ts";

const makeTask = (overrides: Partial<Task>): Task => ({
  id: "task",
  boardId: "board",
  sectionId: "section",
  title: "Tarefa de teste",
  description: "",
  position: 0,
  participantId: "person",
  participantName: "Pessoa fictícia",
  status: "week",
  completed: false,
  priority: "medium",
  isDeterminant: true,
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
  customFieldValues: {},
  assignee: "",
  assigneeIds: [],
  assignees: [],
  labels: [],
  area: "Teste",
  visibility: "shared",
  origin: "manual",
  version: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  deliveryState: null,
  sentByName: null,
  ...overrides,
});

test("sorts active determinants by overdue, today, future, then no agenda date", () => {
  const tasks = [
    makeTask({ id: "none", dueDate: null }),
    makeTask({ id: "future", dueDate: "2026-12-08" }),
    makeTask({ id: "today-late", dueDate: "2026-12-06", dueTime: "17:00" }),
    makeTask({ id: "overdue", dueDate: "2026-12-05" }),
    makeTask({ id: "today-early", dueDate: "2026-12-06", dueTime: "09:00" }),
    makeTask({ id: "done", status: "done", completed: true }),
    makeTask({ id: "reopened", status: "done", completed: false }),
    makeTask({ id: "not-done-stage", status: "not_done" }),
    makeTask({ id: "not-determinant", isDeterminant: false }),
  ];

  assert.deepEqual(
    sortActiveDeterminants(tasks, "2026-12-06").map(({ id }) => id),
    ["overdue", "today-early", "today-late", "future", "none", "reopened"],
  );
});

test("uses the configured Agenda, otherwise planned date before legacy due date", () => {
  const tasks = [
    makeTask({ id: "due-only", dueDate: "2026-12-02" }),
    makeTask({ id: "planned-wins", dueDate: "2026-12-01", plannedDate: "2026-12-06", plannedTime: "08:00" }),
    makeTask({ id: "agenda-wins", agendaConfigured: true, agendaDate: "2026-12-05", agendaTime: "09:00", dueDate: "2026-12-01", plannedDate: "2026-12-04" }),
  ];
  assert.deepEqual(sortActiveDeterminants(tasks, "2026-12-06").map(({ id }) => id), ["due-only", "agenda-wins", "planned-wins"]);
});

test("uses the Sao Paulo calendar date for deadline grouping", () => {
  assert.equal(saoPauloToday(new Date("2026-12-07T01:00:00.000Z")), "2026-12-06");
});
