export type MembershipTenure = "new" | "one_to_three_months" | "over_three_months";
export type WelcomeMeetingStatus = "available" | "scheduled" | "used" | null;

type EnrollmentSummary = {
  id: string;
  productId: string;
  ecosystemStart: string;
  ecosystemEnd: string;
};

type MeetingSummary = { type: string; status: string };

export function eligibleJourneyEnrollment<T extends EnrollmentSummary>(rows: T[], today: string): T | null {
  const eligible = rows
    .filter((row) => row.productId === "jornada" && row.ecosystemEnd >= today)
    .sort((a, b) => {
      const aCurrent = a.ecosystemStart <= today;
      const bCurrent = b.ecosystemStart <= today;
      if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
      return aCurrent
        ? b.ecosystemStart.localeCompare(a.ecosystemStart)
        : a.ecosystemStart.localeCompare(b.ecosystemStart);
    });
  return eligible[0] ?? null;
}

export function welcomeMeetingStatus(
  tenure: string | null | undefined,
  confirmedJourney: EnrollmentSummary | null,
  rows: MeetingSummary[],
): WelcomeMeetingStatus {
  const welcomeRows = rows.filter((row) => row.type === "welcome_individual");
  if (welcomeRows.some((row) => row.status === "completed")) return "used";
  if (welcomeRows.some((row) => row.status === "scheduled" || row.status === "rescheduled")) return "scheduled";
  if (tenure === "new" && confirmedJourney) return "available";
  return null;
}
