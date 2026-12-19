import { addCalendarDays } from "./lume-floor-logic";
import { HttpError } from "./lume-context";
import type { FloorItemInput } from "./lume-floor-persistence";

export const SELF_FLOOR_PILLARS = new Set(["morning_ritual", "agenda", "body"]);
const LEGACY_PILLARS = new Set([...SELF_FLOOR_PILLARS, "other"]);

export type ActiveFloorItem = { id: string; behavior: string; pillar: string; position: number };
export type SelfFloorSource =
  | "participant_initial"
  | "participant_adjust_week"
  | "participant_reduce"
  | "participant_increase";

export function adjustmentEndsOn(startedOn: string): string {
  return addCalendarDays(startedOn, 6);
}

export function isAdjustmentWeekOpen(startedOn: string | null | undefined, today: string): boolean {
  return !startedOn || today <= adjustmentEndsOn(startedOn);
}

export function classifySelfFloorChange(
  currentItems: ActiveFloorItem[],
  proposedItems: FloorItemInput[],
  startedOn: string | null | undefined,
  today: string,
): SelfFloorSource | null {
  if (proposedItems.length < 1 || proposedItems.length > 3) {
    throw new HttpError(400, "Seu piso precisa ter de 1 a 3 comportamentos.");
  }
  if (proposedItems.some((item) => item.text.trim().length < 2 || item.text.trim().length > 120)) {
    throw new HttpError(400, "Cada comportamento precisa ter entre 2 e 120 caracteres.");
  }
  if (new Set(proposedItems.flatMap((item) => item.id ? [item.id] : [])).size !== proposedItems.filter((item) => item.id).length) {
    throw new HttpError(400, "Um comportamento não pode aparecer duas vezes no mesmo piso.");
  }

  const currentById = new Map(currentItems.map((item) => [item.id, item]));
  for (const item of proposedItems) {
    if (!LEGACY_PILLARS.has(item.pillar)) throw new HttpError(400, "Escolha um dos pilares disponíveis para seu piso.");
    if (item.id && !currentById.has(item.id)) throw new HttpError(400, "Um comportamento informado não pertence ao seu piso atual.");
    if (!SELF_FLOOR_PILLARS.has(item.pillar) && !(item.id && currentById.get(item.id)?.pillar === item.pillar)) {
      throw new HttpError(400, "Novos comportamentos precisam usar o pilar Ritual da manhã, Agenda ou Corpo.");
    }
  }

  if (currentItems.length === 0) return "participant_initial";
  if (isAdjustmentWeekOpen(startedOn, today)) return "participant_adjust_week";

  const addedItems = proposedItems.filter((item) => !item.id);
  if (addedItems.length > 0) return "participant_increase";

  const orderedCurrent = [...currentItems].sort((a, b) => a.position - b.position);
  const unchangedContent = proposedItems.every((item, position) => {
    const previous = item.id ? currentById.get(item.id) : undefined;
    return previous && previous.behavior === item.text.trim() && previous.pillar === item.pillar;
  });
  const sameItemSet = proposedItems.length === currentItems.length
    && proposedItems.every((item) => Boolean(item.id && currentById.has(item.id)));
  const onlyReordered = sameItemSet && unchangedContent
    && proposedItems.some((item, position) => orderedCurrent[position]?.id !== item.id);
  if (onlyReordered) throw new HttpError(409, "A semana de ajuste terminou. Para reorganizar seu piso, converse com a Lua ou com sua mentoria.");

  const changed = proposedItems.some((item) => {
    const previous = item.id ? currentById.get(item.id) : undefined;
    return previous && (previous.behavior !== item.text.trim() || previous.pillar !== item.pillar);
  });
  const reduced = proposedItems.length < currentItems.length;
  if (!changed && !reduced) return null;
  return "participant_reduce";
}
