import { createHash } from "node:crypto";
import { addCalendarDays, calendarDaysBetween } from "./lume-floor-logic";

export const LUME_BETA_START_DATE = "2027-01-04";
export type BetaPeriodFilter = "7d" | "28d" | "since_beta";
export type BetaDateRange = { startDate: string; endDate: string; days: number };

export type BetaParticipantWindow = {
  participantId: string;
  participantHash: string;
  floorStartedOn: string;
  enrollments: Array<{ startDate: string; endDate: string }>;
};

export type BetaInput = {
  windows: BetaParticipantWindow[];
  checkins: Array<{ participantId: string; date: string; completed: boolean; state: string | null }>;
  returns: Array<{ participantId: string; date: string; daysAway: number }>;
  messages: Array<{ participantId: string; date: string; response: string | null }>;
  suggestions: Array<{ participantId: string; date: string; action: string; status: string }>;
  careIncidents: Array<{ participantId: string; date: string; createdAt: Date; claimedAt: Date | null }>;
  luaUsage: Array<{
    participantHash: string | null;
    date: string;
    kind: "conversation_started" | "task_proposal" | "latency";
    proposalKind: string | null;
    outcome: string;
    metricName?: string | null;
    durationMs?: number | null;
  }>;
  voiceCalls: Array<{ participantHash: string; date: string; durationSeconds: number }>;
};

export type BetaActionMetrics = {
  total: number;
  accepted: number;
  declined: number;
  acceptancePercent: number | null;
  declinePercent: number | null;
};
export type BetaPeriodMetrics = {
  activeParticipants: number;
  possibleDays: number;
  daysWithCheckin: number;
  checkinPercent: number | null;
  daysWithFloorCompleted: number;
  floorCompletedPercent: number | null;
  returns: number;
  averageReturnDays: number | null;
  friendMessages: number;
  friendMessagesResponded: number;
  friendMessageResponsePercent: number | null;
  friendResponseDone: number;
  friendResponseNotYet: number;
  friendResponseWantToTalk: number;
  floorSuggestions: number;
  floorSuggestionsAccepted: number;
  floorSuggestionsDeclined: number;
  floorSuggestionAcceptancePercent: number | null;
  floorSuggestionDeclinePercent: number | null;
  lighterSuggestions: BetaActionMetrics;
  nextStepSuggestions: BetaActionMetrics;
  wantToTalkRequests: number;
  difficultCheckins: number;
  totalSupportRequests: number;
  urgentCareAlerts: number;
  careClaimMedianMinutes: number | null;
  careClaimMaxMinutes: number | null;
  luaConversationsStarted: number;
  luaTaskProposalsConfirmed: number;
  luaTaskProposalsCancelled: number;
  luaLatency: {
    chatFirstText: { averageMs: number | null; p90Ms: number | null };
    voiceFirstSpeech: { averageMs: number | null; p90Ms: number | null };
    actionCompleted: { averageMs: number | null; p90Ms: number | null };
  };
  luaLatencyStages: Array<{ metricName: string; p50Ms: number; p90Ms: number; samples: number }>;
  voiceCalls: number;
  voiceMinutes: number;
};

export type BetaDashboardMetrics = {
  period: BetaPeriodFilter;
  betaStartDate: string;
  startDate: string;
  endDate: string;
  previousStartDate: string | null;
  previousEndDate: string | null;
  comparisonAvailable: boolean;
  current: BetaPeriodMetrics;
  previous: BetaPeriodMetrics | null;
};

export function betaActorHash(scope: string, userId: string): string {
  return createHash("sha256").update(`actor:${scope}:${userId}`).digest("hex");
}

export function betaParticipantHash(scope: string, participantId: string): string {
  return createHash("sha256").update(`participant:${scope}:${participantId}`).digest("hex");
}

export function betaDateRanges(
  period: BetaPeriodFilter,
  today: string,
  betaStart = LUME_BETA_START_DATE,
): { current: BetaDateRange; previous: BetaDateRange | null } {
  if (today < betaStart) {
    return { current: { startDate: today, endDate: today, days: 0 }, previous: null };
  }
  const elapsedDays = calendarDaysBetween(betaStart, today) + 1;
  const requestedDays = period === "7d" ? 7 : period === "28d" ? 28 : elapsedDays;
  const days = Math.min(requestedDays, elapsedDays);
  const startDate = period === "since_beta" ? betaStart : addCalendarDays(today, 1 - days);
  const current = { startDate, endDate: today, days };
  if (period === "since_beta" || days < requestedDays || startDate === betaStart) {
    return { current, previous: null };
  }
  const previousEnd = addCalendarDays(startDate, -1);
  const previousStart = addCalendarDays(previousEnd, 1 - days);
  if (previousStart < betaStart) return { current, previous: null };
  return { current, previous: { startDate: previousStart, endDate: previousEnd, days } };
}

function inRange(date: string, range: BetaDateRange) {
  return range.days > 0 && date >= range.startDate && date <= range.endDate;
}

function percent(numerator: number, denominator: number, suppressed: boolean): number | null {
  if (suppressed || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function rounded(value: number, digits = 1) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function metricRange(input: BetaInput, range: BetaDateRange): BetaPeriodMetrics {
  const possibleKeys = new Set<string>();
  const activeOnEnd = new Set<string>();

  if (range.days > 0) {
    for (const window of input.windows) {
      if (window.floorStartedOn <= range.endDate && window.enrollments.some((e) =>
        e.startDate <= range.endDate && e.endDate >= range.endDate)) {
        activeOnEnd.add(window.participantId);
      }
      for (const enrollment of window.enrollments) {
        let day = [
          range.startDate,
          window.floorStartedOn,
          enrollment.startDate,
        ].sort().at(-1)!;
        const lastDay = [
          range.endDate,
          enrollment.endDate,
        ].sort()[0]!;
        while (day <= lastDay) {
          possibleKeys.add(`${window.participantId}:${day}`);
          day = addCalendarDays(day, 1);
        }
      }
    }
  }

  const checkins = input.checkins.filter((row) => inRange(row.date, range) && possibleKeys.has(`${row.participantId}:${row.date}`));
  const checkinDays = new Set(checkins.map((row) => `${row.participantId}:${row.date}`));
  const completedDays = new Set(checkins.filter((row) => row.completed).map((row) => `${row.participantId}:${row.date}`));
  const returns = input.returns.filter((row) => inRange(row.date, range) && possibleKeys.has(`${row.participantId}:${row.date}`));
  const messages = input.messages.filter((row) => inRange(row.date, range) && possibleKeys.has(`${row.participantId}:${row.date}`));
  const answeredMessages = messages.filter((row) => row.response !== null);
  const suggestions = input.suggestions.filter((row) =>
    inRange(row.date, range) && possibleKeys.has(`${row.participantId}:${row.date}`)
    && ["mais_leve", "proximo_passo"].includes(row.action)
    && ["pending", "accepted", "declined", "stale"].includes(row.status));
  const acceptedSuggestions = suggestions.filter((row) => row.status === "accepted");
  const declinedSuggestions = suggestions.filter((row) => row.status === "declined");
  const privacySuppressed = activeOnEnd.size < 3;
  const actionMetrics = (action: "mais_leve" | "proximo_passo"): BetaActionMetrics => {
    const rows = suggestions.filter((row) => row.action === action);
    const accepted = rows.filter((row) => row.status === "accepted").length;
    const declined = rows.filter((row) => row.status === "declined").length;
    const answered = accepted + declined;
    return {
      total: rows.length,
      accepted,
      declined,
      acceptancePercent: percent(accepted, answered, privacySuppressed),
      declinePercent: percent(declined, answered, privacySuppressed),
    };
  };

  const difficultCheckins = new Set(checkins
    .filter((row) => row.state === "difficult")
    .map((row) => `${row.participantId}:${row.date}`)).size;
  const wantToTalkRequests = new Set([
    ...checkins.filter((row) => row.state === "want_to_talk").map((row) => `${row.participantId}:${row.date}`),
    ...messages.filter((row) => row.response === "want_to_talk").map((row) => `${row.participantId}:${row.date}`),
  ]).size;
  const incidents = input.careIncidents.filter((row) =>
    inRange(row.date, range) && possibleKeys.has(`${row.participantId}:${row.date}`));
  const claimDurations = incidents.flatMap((row) => row.claimedAt
    ? [Math.max(0, (row.claimedAt.getTime() - row.createdAt.getTime()) / 60_000)]
    : []).sort((a, b) => a - b);
  const median = claimDurations.length
    ? claimDurations.length % 2
      ? claimDurations[Math.floor(claimDurations.length / 2)]!
      : (claimDurations[claimDurations.length / 2 - 1]! + claimDurations[claimDurations.length / 2]!) / 2
    : null;
  const participantIdsByHash = new Map(input.windows.map((window) => [window.participantHash, window.participantId]));
  const usage = input.luaUsage.filter((row) =>
    inRange(row.date, range) && row.participantHash !== null
    && participantIdsByHash.has(row.participantHash)
    && possibleKeys.has(`${participantIdsByHash.get(row.participantHash)}:${row.date}`));
  const latencySummary = (metricName: "chat_first_text" | "voice_first_speech" | "action_completed") => {
    const samples = usage.flatMap((row) =>
      row.kind === "latency" && row.metricName === metricName && typeof row.durationMs === "number" && row.durationMs >= 0
        ? [row.durationMs]
        : []).sort((a, b) => a - b);
    if (privacySuppressed || !samples.length) return { averageMs: null, p90Ms: null };
    return {
      averageMs: Math.round(samples.reduce((sum, value) => sum + value, 0) / samples.length),
      p90Ms: Math.round(samples[Math.ceil(samples.length * 0.9) - 1]!),
    };
  };
  // Stage samples use `text_`, `voice_`, or `dictation_` metric names in lume_beta_lua_usage.
  // The dashboard reports nearest-median p50, nearest-rank p90 and sample count for the selected period.
  const latencyStages = (() => {
    if (privacySuppressed) return [];
    const grouped = new Map<string, number[]>();
    for (const row of usage) {
      if (row.kind !== "latency" || !row.metricName?.match(/^(text|voice|dictation)_/u) ||
          typeof row.durationMs !== "number" || row.durationMs < 0) continue;
      const samples = grouped.get(row.metricName) ?? [];
      samples.push(row.durationMs);
      grouped.set(row.metricName, samples);
    }
    return [...grouped.entries()].map(([metricName, values]) => {
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      const p50 = values.length % 2
        ? values[middle]!
        : (values[middle - 1]! + values[middle]!) / 2;
      return {
        metricName,
        p50Ms: Math.round(p50),
        p90Ms: Math.round(values[Math.ceil(values.length * 0.9) - 1]!),
        samples: values.length,
      };
    }).sort((a, b) => a.metricName.localeCompare(b.metricName));
  })();
  const voiceCalls = input.voiceCalls.filter((row) =>
    inRange(row.date, range) && participantIdsByHash.has(row.participantHash)
    && possibleKeys.has(`${participantIdsByHash.get(row.participantHash)}:${row.date}`));
  const denominatorResponses = acceptedSuggestions.length + declinedSuggestions.length;
  return {
    activeParticipants: activeOnEnd.size,
    possibleDays: possibleKeys.size,
    daysWithCheckin: checkinDays.size,
    checkinPercent: percent(checkinDays.size, possibleKeys.size, privacySuppressed),
    daysWithFloorCompleted: completedDays.size,
    floorCompletedPercent: percent(completedDays.size, possibleKeys.size, privacySuppressed),
    returns: returns.length,
    averageReturnDays: returns.length ? rounded(returns.reduce((sum, row) => sum + row.daysAway, 0) / returns.length) : null,
    friendMessages: messages.length,
    friendMessagesResponded: answeredMessages.length,
    friendMessageResponsePercent: percent(answeredMessages.length, messages.length, privacySuppressed),
    friendResponseDone: messages.filter((row) => row.response === "done").length,
    friendResponseNotYet: messages.filter((row) => row.response === "not_yet").length,
    friendResponseWantToTalk: messages.filter((row) => row.response === "want_to_talk").length,
    floorSuggestions: suggestions.length,
    floorSuggestionsAccepted: acceptedSuggestions.length,
    floorSuggestionsDeclined: declinedSuggestions.length,
    floorSuggestionAcceptancePercent: percent(acceptedSuggestions.length, denominatorResponses, privacySuppressed),
    floorSuggestionDeclinePercent: percent(declinedSuggestions.length, denominatorResponses, privacySuppressed),
    lighterSuggestions: actionMetrics("mais_leve"),
    nextStepSuggestions: actionMetrics("proximo_passo"),
    wantToTalkRequests,
    difficultCheckins,
    totalSupportRequests: wantToTalkRequests + difficultCheckins,
    urgentCareAlerts: incidents.length,
    careClaimMedianMinutes: median === null ? null : rounded(median),
    careClaimMaxMinutes: claimDurations.length ? rounded(claimDurations.at(-1)!) : null,
    luaConversationsStarted: usage.filter((row) => row.kind === "conversation_started").length,
    luaTaskProposalsConfirmed: usage.filter((row) => row.kind === "task_proposal" && row.outcome === "confirmed").length,
    luaTaskProposalsCancelled: usage.filter((row) => row.kind === "task_proposal" && row.outcome === "cancelled").length,
    luaLatency: {
      chatFirstText: latencySummary("chat_first_text"),
      voiceFirstSpeech: latencySummary("voice_first_speech"),
      actionCompleted: latencySummary("action_completed"),
    },
    luaLatencyStages: latencyStages,
    voiceCalls: voiceCalls.length,
    voiceMinutes: rounded(voiceCalls.reduce((total, row) => total + row.durationSeconds, 0) / 60),
  };
}

export function aggregateBetaDashboard(
  input: BetaInput,
  period: BetaPeriodFilter,
  today: string,
  betaStart = LUME_BETA_START_DATE,
): BetaDashboardMetrics {
  const ranges = betaDateRanges(period, today, betaStart);
  const current = metricRange(input, ranges.current);
  const previous = ranges.previous ? metricRange(input, ranges.previous) : null;
  return {
    period,
    betaStartDate: betaStart,
    startDate: ranges.current.startDate,
    endDate: ranges.current.endDate,
    previousStartDate: ranges.previous?.startDate ?? null,
    previousEndDate: ranges.previous?.endDate ?? null,
    comparisonAvailable: Boolean(ranges.previous),
    current,
    previous,
  };
}
