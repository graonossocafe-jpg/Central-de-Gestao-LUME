import assert from "node:assert/strict";
import test from "node:test";
import { nextAgendaOccurrence } from "../lib/lume-task-recurrence";

const base = { interval: 1, unit: "days" as const, weekdays: [] };

test("fixed agenda frequencies use calendar intervals", () => {
  assert.equal(nextAgendaOccurrence("2026-12-08", "2026-12-08", { ...base, frequency: "daily" }), "2026-12-09");
  assert.equal(nextAgendaOccurrence("2026-12-08", "2026-12-08", { ...base, frequency: "weekly" }), "2026-12-15");
  assert.equal(nextAgendaOccurrence("2026-12-08", "2026-12-08", { ...base, frequency: "fortnightly" }), "2026-12-23");
  assert.equal(nextAgendaOccurrence("2026-01-31", "2026-01-31", { ...base, frequency: "monthly" }), "2026-02-28");
  assert.equal(nextAgendaOccurrence("2028-01-31", "2028-01-31", { ...base, frequency: "monthly" }), "2028-02-29");
  assert.equal(nextAgendaOccurrence("2026-12-08", "2026-12-08", { ...base, frequency: "none" }), null);
});

test("monthly recurrence returns to its original day after short months", () => {
  const recurrence = { ...base, frequency: "monthly" as const };
  assert.equal(nextAgendaOccurrence("2026-02-28", "2026-01-31", recurrence), "2026-03-31");
  assert.equal(nextAgendaOccurrence("2026-04-30", "2026-01-31", recurrence), "2026-05-31");
});

test("custom recurrence supports day, week with weekdays, and month intervals", () => {
  assert.equal(nextAgendaOccurrence("2026-12-08", "2026-12-08", {
    frequency: "custom", interval: 3, unit: "days", weekdays: [],
  }), "2026-12-11");
  assert.equal(nextAgendaOccurrence("2026-12-02", "2026-12-02", {
    frequency: "custom", interval: 2, unit: "weeks", weekdays: [1, 3],
  }), "2026-12-14");
  assert.equal(nextAgendaOccurrence("2026-01-31", "2026-01-31", {
    frequency: "custom", interval: 2, unit: "months", weekdays: [],
  }), "2026-03-31");
  assert.throws(() => nextAgendaOccurrence("2026-12-02", "2026-12-02", {
    frequency: "custom", interval: 2, unit: "weeks", weekdays: [],
  }), /Escolha pelo menos um dia/);
});
