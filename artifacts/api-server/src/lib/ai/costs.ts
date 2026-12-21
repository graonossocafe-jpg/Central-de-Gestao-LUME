import { AI_PRICE_VERSION, aiPriceFor, estimateAiCostUsd, type AiUsageCounters } from "./pricing";

export type AiCostPeriod = "7d" | "28d" | "month";

export type AiUsageRow = AiUsageCounters & {
  eventDate: string;
  purpose: string;
  provider: string;
  model: string;
  actorHash: string | null;
  ok: boolean;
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
  };
}

export function aiCostAlertUsd(env: NodeJS.ProcessEnv = process.env): number | null {
  const value = Number(env.LUME_AI_COST_ALERT_USD);
  return Number.isFinite(value) && value > 0 ? value : null;
}
