import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyFloorDraft,
  floorDailyMessage,
  floorDailyMessages,
  floorDraftFrom,
  floorReturnMessage,
  floorReturnMessages,
  mergeFloorDraft,
} from "./floor-cycle.ts";
import type { ParticipantFloorToday } from "./generated/api.schemas.ts";

const today = (flame: ParticipantFloorToday["flame"]): ParticipantFloorToday => ({
  participantId: "participant-fixture",
  date: "2026-12-18",
  floorItems: [
    { id: "a", text: "Abrir a agenda", pillar: "agenda", position: 0 },
    { id: "b", text: "Tomar água", pillar: "body", position: 1 },
  ],
  state: null,
  completedItemIds: [],
  completed: false,
  flame,
  teamFlame: null,
  returnDays: null,
  version: 0,
  canManage: false,
  canCheckIn: true,
});

test("a web and Expo share the same daily and return messages", () => {
  assert.equal(floorDailyMessages.length, 7);
  assert.equal(floorReturnMessages.length, 3);
  assert.equal(floorDailyMessage("2026-12-18"), floorDailyMessages[4]);
  assert.equal(floorDailyMessage("2026-12-18T00:00:00.000Z"), floorDailyMessages[4]);
  assert.equal(floorReturnMessage("2026-12-18"), floorReturnMessages[0]);
  assert.equal(floorReturnMessage("2026-12-18T00:00:00.000Z"), floorReturnMessages[0]);
  assert.match(floorReturnMessage("2026-12-18"), /Você voltou/);
});

test("optimistic floor drafts preserve return celebration and merge rapid updates", () => {
  const initial = today("ready");
  const first = mergeFloorDraft(floorDraftFrom(initial), { completedItemIds: ["a"] });
  const final = mergeFloorDraft(first, { completedItemIds: ["a", "b"], state: "well" });
  const optimistic = applyFloorDraft(initial, final);
  assert.equal(optimistic.completed, true);
  assert.deepEqual(optimistic.completedItemIds, ["a", "b"]);
  assert.equal(optimistic.state, "well");
  assert.equal(optimistic.flame, "lit");
  assert.equal(applyFloorDraft(today("rekindled"), final).flame, "rekindled");
});
