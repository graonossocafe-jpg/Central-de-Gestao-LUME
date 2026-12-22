import { AI_SWITCHABLE, aiModelOptions } from "./models";
import { AI_PRICE_VERSION, aiCostParts, aiPriceFor, estimateAiCostUsd, type AiCostKind, type AiUsageCounters } from "./pricing";

export type AiCostPeriod = "7d" | "28d" | "month";

export type AiUsageRow = AiUsageCounters & {
  eventDate: string;
  purpose: string;
  provider: string;
  model: string;
  actorHash: string | null;
  ok: boolean;
  /** Rows older than decision 010 have none of these. */
  messageId?: string | null;
  conversationHash?: string | null;
  promptParts?: Record<string, number> | null;
  latencyMs?: number | null;
};

function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function aiCostRange(period: AiCostPeriod, today: string) {
  if (period === "month") {
    const startDate = `${today.slice(0, 7)}-01`;
    const days = Number(today.slice(8, 10));
    const [year, month] = today.split("-").map(Number) as [number, number];
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { startDate, endDate: today, days, projectionDays: daysInMonth };
  }
  const days = period === "7d" ? 7 : 28;
  return { startDate: addDays(today, 1 - days), endDate: today, days, projectionDays: 30 };
}

const usd = (value: number) => Math.round(value * 10_000) / 10_000;
/** One message costs fractions of a cent. */
const fineUsd = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

const CHAT = ["conversa", "rapido"];

function quantile(values: number[], q: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!);
}

const sumBy = <T>(rows: T[], value: (row: T) => number) => rows.reduce((sum, row) => sum + value(row), 0);
const costOf = (rows: AiUsageRow[]) => sumBy(rows, (row) => estimateAiCostUsd(row.model, row));

function groupBy<T>(rows: T[], key: (row: T) => string | null | undefined) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const value = key(row);
    if (value) groups.set(value, [...(groups.get(value) ?? []), row]);
  }
  return groups;
}

/** Where the money goes: by kind of token, by what the Lua reads, by message, and model against model. */
function costDetails(rows: AiUsageRow[]) {
  const kinds = new Map<AiCostKind, number>();
  for (const row of rows) {
    for (const [kind, cost] of Object.entries(aiCostParts(row.model, row)) as Array<[AiCostKind, number]>) {
      if (cost > 0) kinds.set(kind, (kinds.get(kind) ?? 0) + cost);
    }
  }

  const parts = new Map<string, number>();
  for (const row of rows) {
    for (const [part, size] of Object.entries(row.promptParts ?? {})) parts.set(part, (parts.get(part) ?? 0) + size);
  }
  const read = sumBy([...parts.values()], (size) => size);

  // A message costs everything done to answer it, the care check included.
  const messages = [...groupBy(rows, (row) => row.messageId).values()]
    .filter((group) => group.some((row) => CHAT.includes(row.purpose)));
  const messageUsd = sumBy(messages, costOf);
  const inConversation = messages.filter((group) => group[0]!.conversationHash);
  const conversations = new Set(inConversation.map((group) => group[0]!.conversationHash)).size;

  const comparison = [...groupBy(rows, (row) => `${row.purpose}|${row.model}`).values()].map((group) => {
    const { purpose, model } = group[0]!;
    // In the chat the fair unit is the message: a cheap model that needs more rounds may not be cheap.
    const units = CHAT.includes(purpose)
      ? [...groupBy(group, (row) => row.messageId).values()]
      : group.map((row) => [row]);
    const answered = units.filter((unit) => unit.some((row) => row.ok));
    const times = answered.filter((unit) => unit.every((row) => row.latencyMs != null)).map((unit) => sumBy(unit, (row) => row.latencyMs ?? 0));
    return {
      purpose,
      model,
      uses: units.length,
      failedCalls: group.filter((row) => !row.ok).length,
      totalUsd: usd(costOf(group)),
      averageUsd: answered.length ? fineUsd(sumBy(answered, costOf) / answered.length) : null,
      medianMs: quantile(times, 0.5),
      p90Ms: quantile(times, 0.9),
    };
  }).sort((a, b) => a.purpose.localeCompare(b.purpose) || b.totalUsd - a.totalUsd);

  return {
    byKind: [...kinds].map(([kind, cost]) => ({ kind, costUsd: usd(cost) })).sort((a, b) => b.costUsd - a.costUsd),
    readParts: read > 0
      ? [...parts].map(([part, size]) => ({ part, percent: Math.round((size / read) * 1000) / 10 })).sort((a, b) => b.percent - a.percent)
      : [],
    messages: messages.length,
    perMessageUsd: messages.length ? fineUsd(messageUsd / messages.length) : null,
    conversations,
    perConversationUsd: conversations ? fineUsd(sumBy(inConversation, costOf) / conversations) : null,
    comparison,
    // Same tokens, other price: a first idea before testing. The real model may write more or less.
    simulations: AI_SWITCHABLE.flatMap(({ purpose }) => {
      const used = rows.filter((row) => row.purpose === purpose);
      return used.length ? [{
        purpose,
        currentUsd: usd(costOf(used)),
        options: aiModelOptions(purpose).map(({ model }) => ({ model, costUsd: usd(sumBy(used, (row) => estimateAiCostUsd(model, row))) })),
      }] : [];
    }),
  };
}

export function aggregateAiCosts(rows: AiUsageRow[], period: AiCostPeriod, today: string, alertUsd: number | null) {
  const range = aiCostRange(period, today);
  const inRange = rows.filter((row) => row.eventDate >= range.startDate && row.eventDate <= range.endDate);
  const byPurpose = new Map<string, { purpose: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number }>();
  const byModel = new Map<string, { provider: string; model: string; calls: number; costUsd: number }>();
  const byDay = new Map<string, { date: string; calls: number; costUsd: number }>();
  const personDays = new Map<string, number>();
  const people = new Set<string>();
  const unknownModels = new Set<string>();
  let total = 0;
  let failed = 0;

  for (const row of inRange) {
    const cost = estimateAiCostUsd(row.model, row);
    total += cost;
    if (!row.ok) failed += 1;
    if (!aiPriceFor(row.model).known) unknownModels.add(row.model);

    const purpose = byPurpose.get(row.purpose) ?? { purpose: row.purpose, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    purpose.calls += 1;
    purpose.inputTokens += row.inputTokens;
    purpose.outputTokens += row.outputTokens;
    purpose.costUsd += cost;
    byPurpose.set(row.purpose, purpose);

    const modelKey = `${row.provider}:${row.model}`;
    const model = byModel.get(modelKey) ?? { provider: row.provider, model: row.model, calls: 0, costUsd: 0 };
    model.calls += 1;
    model.costUsd += cost;
    byModel.set(modelKey, model);

    const day = byDay.get(row.eventDate) ?? { date: row.eventDate, calls: 0, costUsd: 0 };
    day.calls += 1;
    day.costUsd += cost;
    byDay.set(row.eventDate, day);

    if (row.actorHash) {
      people.add(row.actorHash);
      const key = `${row.actorHash}:${row.eventDate}`;
      personDays.set(key, (personDays.get(key) ?? 0) + cost);
    }
  }

  const personDayCosts = [...personDays.values()];
  const projectedMonthUsd = range.days > 0 ? (total / range.days) * range.projectionDays : 0;
  return {
    period,
    startDate: range.startDate,
    endDate: range.endDate,
    days: range.days,
    priceVersion: AI_PRICE_VERSION,
    pricesAreEstimates: true,
    totalUsd: usd(total),
    calls: inRange.length,
    failedCalls: failed,
    people: people.size,
    perPersonPerDayUsd: personDayCosts.length
      ? usd(personDayCosts.reduce((sum, value) => sum + value, 0) / personDayCosts.length)
      : null,
    maxPersonDayUsd: personDayCosts.length ? usd(Math.max(...personDayCosts)) : null,
    projectedMonthUsd: usd(projectedMonthUsd),
    alertUsd,
    alertTriggered: alertUsd != null && projectedMonthUsd >= alertUsd,
    unknownPriceModels: [...unknownModels].sort(),
    byPurpose: [...byPurpose.values()].map((item) => ({ ...item, costUsd: usd(item.costUsd) }))
      .sort((a, b) => b.costUsd - a.costUsd),
    byModel: [...byModel.values()].map((item) => ({ ...item, costUsd: usd(item.costUsd) }))
      .sort((a, b) => b.costUsd - a.costUsd),
    byDay: [...byDay.values()].map((item) => ({ ...item, costUsd: usd(item.costUsd) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    ...costDetails(inRange),
  };
}

export function aiCostAlertUsd(env: NodeJS.ProcessEnv = process.env): number | null {
  const value = Number(env.LUME_AI_COST_ALERT_USD);
  return Number.isFinite(value) && value > 0 ? value : null;
}
