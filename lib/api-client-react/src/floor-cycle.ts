import type { ParticipantFloorToday, ParticipantFloorTodayInput, ParticipantFloorTodayState } from "./generated/api.schemas";

export type FloorCheckinDraft = {
  state: ParticipantFloorTodayState;
  completedItemIds: string[];
};

export const floorDailyMessages = [
  "Não precisa fazer tudo. Um passo que cabe já conta.",
  "Que bom que você chegou. Vamos no ritmo de hoje.",
  "Seu dia não precisa ser perfeito para ter um começo.",
  "Pode escolher só o que faz sentido agora.",
  "Voltar já é um jeito de cuidar de você.",
  "Um pequeno passo também muda a direção.",
  "Hoje, o suficiente pode ser exatamente suficiente.",
] as const;

export const floorReturnMessages = [
  "Você voltou. Isso diz muito sobre quem você está se tornando.",
  "Que bom te ver por aqui de novo. Vamos no seu ritmo.",
  "Seu retorno merece espaço. Um passo de cada vez.",
] as const;

export function floorDailyMessage(date: string): string {
  const day = Number(date.slice(0, 10).slice(-2));
  return floorDailyMessages[(Number.isFinite(day) ? day : 1) % floorDailyMessages.length];
}

export function floorReturnMessage(date: string): string {
  const day = Number(date.slice(0, 10).slice(-2));
  return floorReturnMessages[(Number.isFinite(day) ? day : 1) % floorReturnMessages.length];
}

export function floorDraftFrom(today: ParticipantFloorToday): FloorCheckinDraft {
  return { state: today.state, completedItemIds: [...today.completedItemIds] };
}

export function mergeFloorDraft(draft: FloorCheckinDraft, patch: ParticipantFloorTodayInput): FloorCheckinDraft {
  return {
    state: patch.state === undefined ? draft.state : patch.state,
    completedItemIds: patch.completedItemIds === undefined ? draft.completedItemIds : [...patch.completedItemIds],
  };
}

export function applyFloorDraft(today: ParticipantFloorToday, draft: FloorCheckinDraft): ParticipantFloorToday {
  const completed = today.floorItems.length > 0 && today.floorItems.every((item) => draft.completedItemIds.includes(item.id));
  return {
    ...today,
    state: draft.state,
    completedItemIds: [...draft.completedItemIds],
    completed,
    flame: completed ? (today.flame === "rekindled" ? "rekindled" : "lit") : "ready",
  };
}

export function floorDraftMatches(today: ParticipantFloorToday, draft: FloorCheckinDraft): boolean {
  return today.state === draft.state
    && today.completedItemIds.length === draft.completedItemIds.length
    && today.completedItemIds.every((id) => draft.completedItemIds.includes(id));
}
