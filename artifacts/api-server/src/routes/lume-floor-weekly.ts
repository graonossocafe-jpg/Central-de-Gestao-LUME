import { Router } from "express";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  db,
  lumeEnrollments,
  lumeFloorCheckins,
  lumeFloorItems,
  lumeFloorProfiles,
  lumeFloorReturns,
  lumeFloorSuggestions,
  lumeFloorWeeklyCommitments,
  lumeParticipants,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { canSeePerson, context, HttpError, requireRole } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { id, mustPerson } from "../lib/lume-data";
import { addCalendarDays, calendarDaysBetween, saoPauloDateFromInstant, weekStartInSaoPaulo } from "../lib/lume-floor-logic";
import { canManageFloor, requireCurrentJourney } from "../lib/lume-floor-access";
import { persistFloorItems } from "../lib/lume-floor-persistence";
import { getLuaApiKey } from "../lib/lume-lua-provider";
import { requestFloorSuggestion, validateFloorSuggestion, type FloorSuggestionCandidate } from "../lib/lume-floor-suggestions";
import { requireBetaConsent } from "../lib/lume-consent";

const router = Router();

function commitmentDto(row: typeof lumeFloorWeeklyCommitments.$inferSelect) {
  return {
    id: row.id, participantId: row.participantId, weekStart: row.weekStart, text: row.text,
    version: row.version, authorName: row.authorName, updatedAt: row.updatedAt.toISOString(),
  };
}

function suggestionDto(row: typeof lumeFloorSuggestions.$inferSelect, currentProfileVersion?: number) {
  return {
    id: row.id,
    action: row.action,
    message: row.message,
    items: row.proposedItems,
    profileVersion: row.profileVersion,
    status: row.status === "pending" && currentProfileVersion !== undefined && row.profileVersion !== currentProfileVersion ? "stale" : row.status,
    response: row.response,
    createdAt: row.createdAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
  };
}

function suggestionValues(candidate: FloorSuggestionCandidate) {
  return {
    action: candidate.action,
    message: candidate.message,
    proposedItems: candidate.items,
  };
}

function requireParticipantOwns(c: ReturnType<typeof context>, participantId: string) {
  requireRole(c, "participant");
  if (c.participantId !== participantId) throw new HttpError(404, "Cadastro não encontrado ou sem acesso.");
}

router.put("/participants/:id/floor/weekly-commitment", async (req, res): Promise<void> => {
  const c = context(res);
  await requireBetaConsent(c);
  const { id: participantId } = V.SetParticipantWeeklyFloorCommitmentParams.parse(req.params);
  const data = V.SetParticipantWeeklyFloorCommitmentBody.parse(req.body);
  const text = data.text.trim();
  if (text.length < 2 || text.length > 160) throw new HttpError(400, "Escreva um compromisso curto, de até 160 caracteres.");
  await mustPerson(c, participantId);
  if (c.role !== "participant" || c.participantId !== participantId) {
    if (!canManageFloor(c, participantId)) throw new HttpError(403, "Somente a pessoa, a equipe ou a mentoria atribuída pode registrar este compromisso.");
  }
  await requireCurrentJourney(c, participantId);
  const today = businessDate();
  const weekStart = weekStartInSaoPaulo(today);
  const saved = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [existing] = await tx.select().from(lumeFloorWeeklyCommitments).where(and(
      eq(lumeFloorWeeklyCommitments.scope, c.scope),
      eq(lumeFloorWeeklyCommitments.participantId, participantId),
      eq(lumeFloorWeeklyCommitments.weekStart, weekStart),
    )).limit(1);
    if ((existing?.version ?? 0) !== data.version) throw new HttpError(409, "O compromisso foi atualizado em outra sessão. Recarregue e tente novamente.");
    const values = {
      text, authorId: c.userId, authorName: c.name, updatedAt: new Date(),
      version: (existing?.version ?? 0) + 1,
    };
    if (existing) {
      const [updated] = await tx.update(lumeFloorWeeklyCommitments).set(values)
        .where(and(eq(lumeFloorWeeklyCommitments.scope, c.scope), eq(lumeFloorWeeklyCommitments.id, existing.id)))
        .returning();
      return updated;
    }
    const [created] = await tx.insert(lumeFloorWeeklyCommitments).values({
      id: id(), scope: c.scope, participantId, weekStart, ...values,
    }).returning();
    return created;
  });
  res.json(V.SetParticipantWeeklyFloorCommitmentResponse.parse(commitmentDto(saved)));
});

router.get("/floor/weekly-summary", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational", "mentor");
  const today = businessDate();
  const weekStart = weekStartInSaoPaulo(today);
  const lastSevenStart = addCalendarDays(today, -6);
  const activeRows = await db.select({ participantId: lumeParticipants.id, name: lumeParticipants.name })
    .from(lumeParticipants)
    .innerJoin(lumeEnrollments, and(
      eq(lumeEnrollments.scope, c.scope),
      eq(lumeEnrollments.participantId, lumeParticipants.id),
      eq(lumeEnrollments.productId, "jornada"),
      lte(lumeEnrollments.ecosystemStart, today),
      gte(lumeEnrollments.ecosystemEnd, today),
    ))
    .where(eq(lumeParticipants.scope, c.scope));
  const visiblePeople = new Map<string, { participantId: string; name: string }>();
  for (const row of activeRows) {
    if (c.role === "mentor" && !canSeePerson(c, row.participantId)) continue;
    visiblePeople.set(row.participantId, { participantId: row.participantId, name: row.name });
  }
  const people = [...visiblePeople.values()];
  const participantIds = people.map((person) => person.participantId);

  const [checkinRows, returnRows, commitmentRows, suggestionRows, profileRows] = participantIds.length
    ? await Promise.all([
      db.select().from(lumeFloorCheckins).where(and(
        eq(lumeFloorCheckins.scope, c.scope),
        inArray(lumeFloorCheckins.participantId, participantIds),
        gte(lumeFloorCheckins.checkinDate, lastSevenStart),
        lte(lumeFloorCheckins.checkinDate, today),
      )),
      db.select({ participantId: lumeFloorReturns.participantId }).from(lumeFloorReturns)
        .innerJoin(lumeFloorCheckins, and(
          eq(lumeFloorCheckins.scope, lumeFloorReturns.scope),
          eq(lumeFloorCheckins.id, lumeFloorReturns.checkinId),
        ))
        .where(and(
          eq(lumeFloorReturns.scope, c.scope),
          inArray(lumeFloorReturns.participantId, participantIds),
          gte(lumeFloorCheckins.checkinDate, weekStart),
          lte(lumeFloorCheckins.checkinDate, today),
        )),
      db.select().from(lumeFloorWeeklyCommitments).where(and(
        eq(lumeFloorWeeklyCommitments.scope, c.scope),
        inArray(lumeFloorWeeklyCommitments.participantId, participantIds),
        eq(lumeFloorWeeklyCommitments.weekStart, weekStart),
      )),
      db.select().from(lumeFloorSuggestions).where(and(
        eq(lumeFloorSuggestions.scope, c.scope),
        inArray(lumeFloorSuggestions.participantId, participantIds),
        inArray(lumeFloorSuggestions.status, ["pending", "accepted", "declined", "stale"]),
      )).orderBy(desc(lumeFloorSuggestions.createdAt)),
      db.select().from(lumeFloorProfiles).where(and(
        eq(lumeFloorProfiles.scope, c.scope), inArray(lumeFloorProfiles.participantId, participantIds),
      )),
    ])
    : [[], [], [], [], []] as const;

  const commitments = new Map(commitmentRows.map((row) => [row.participantId, commitmentDto(row)]));
  const profileVersions = new Map(profileRows.map((row) => [row.participantId, row.version]));
  const latestSuggestions = new Map<string, typeof suggestionRows[number]>();
  for (const row of suggestionRows) {
    if (row.action !== "nenhuma" && !latestSuggestions.has(row.participantId)) latestSuggestions.set(row.participantId, row);
  }
  const summary = people.map((person) => {
    const checkins = checkinRows.filter((row) => row.participantId === person.participantId);
    const daysCompleted = new Set(checkins.filter((row) => row.completed).map((row) => row.checkinDate)).size;
    const returnsThisWeek = returnRows.filter((row) => row.participantId === person.participantId).length;
    const suggestion = latestSuggestions.get(person.participantId);
    return {
      ...person,
      daysCompleted,
      returnsThisWeek,
      difficultCount: checkins.filter((row) => row.state === "difficult").length,
      wantToTalkCount: checkins.filter((row) => row.state === "want_to_talk").length,
      commitment: commitments.get(person.participantId) ?? null,
      lastSuggestion: suggestion ? suggestionDto(suggestion, profileVersions.get(person.participantId)) : null,
    };
  }).sort((a, b) => {
    const rank = (item: typeof summary[number]) =>
      item.difficultCount + item.wantToTalkCount > 0 ? 0 : item.returnsThisWeek > 0 ? 1 : 2;
    return rank(a) - rank(b) || a.name.localeCompare(b.name, "pt-BR");
  });
  res.json(V.GetWeeklyFloorSummaryResponse.parse({ today, weekStart, lastSevenStart, participants: summary }));
});

router.post("/participants/:id/floor/suggestion/evaluate", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.EvaluateParticipantFloorSuggestionParams.parse(req.params);
  requireParticipantOwns(c, participantId);
  await requireBetaConsent(c);
  if (c.demo) {
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({ suggestion: null, evaluated: false }));
    return;
  }
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const apiKey = getLuaApiKey();
  if (!apiKey) {
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({ suggestion: null, evaluated: false }));
    return;
  }
  const today = businessDate();
  const [profile] = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, c.scope), eq(lumeFloorProfiles.participantId, participantId),
  )).limit(1);
  const activeItems = await db.select().from(lumeFloorItems).where(and(
    eq(lumeFloorItems.scope, c.scope),
    eq(lumeFloorItems.participantId, participantId),
    eq(lumeFloorItems.active, true),
  )).orderBy(asc(lumeFloorItems.position));
  if (!profile || !activeItems.length) {
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({ suggestion: null, evaluated: false }));
    return;
  }
  let pending: typeof lumeFloorSuggestions.$inferSelect | undefined = (await db.select().from(lumeFloorSuggestions).where(and(
    eq(lumeFloorSuggestions.scope, c.scope),
    eq(lumeFloorSuggestions.participantId, participantId),
    eq(lumeFloorSuggestions.status, "pending"),
  )).orderBy(desc(lumeFloorSuggestions.createdAt)).limit(1))[0];
  if (pending && pending.profileVersion !== profile.version) {
    await db.update(lumeFloorSuggestions).set({ status: "stale" }).where(eq(lumeFloorSuggestions.id, pending.id));
    pending = undefined;
  }
  if (pending) {
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({ suggestion: suggestionDto(pending), evaluated: false }));
    return;
  }
  const [latestAnswer] = await db.select().from(lumeFloorSuggestions).where(and(
    eq(lumeFloorSuggestions.scope, c.scope),
    eq(lumeFloorSuggestions.participantId, participantId),
    inArray(lumeFloorSuggestions.status, ["accepted", "declined"]),
  )).orderBy(desc(lumeFloorSuggestions.answeredAt)).limit(1);
  const profileChangeDate = saoPauloDateFromInstant(profile.updatedAt);
  const answerDate = latestAnswer?.answeredAt ? saoPauloDateFromInstant(latestAnswer.answeredAt) : null;
  const newestEventDate = answerDate && answerDate > profileChangeDate ? answerDate : profileChangeDate;
  if (calendarDaysBetween(newestEventDate, today) < 3) {
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({ suggestion: null, evaluated: false }));
    return;
  }
  const [existingToday] = await db.select().from(lumeFloorSuggestions).where(and(
    eq(lumeFloorSuggestions.scope, c.scope),
    eq(lumeFloorSuggestions.participantId, participantId),
    eq(lumeFloorSuggestions.evaluatedOn, today),
  )).limit(1);
  if (existingToday) {
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({
      suggestion: existingToday.status === "pending" ? suggestionDto(existingToday) : null,
      evaluated: false,
    }));
    return;
  }
  const [reserved] = await db.insert(lumeFloorSuggestions).values({
    id: id(), scope: c.scope, participantId, evaluatedOn: today, profileVersion: profile.version,
    action: "nenhuma", message: "", proposedItems: [], status: "evaluating",
  }).onConflictDoNothing().returning();
  if (!reserved) {
    const [concurrent] = await db.select().from(lumeFloorSuggestions).where(and(
      eq(lumeFloorSuggestions.scope, c.scope), eq(lumeFloorSuggestions.participantId, participantId),
      eq(lumeFloorSuggestions.evaluatedOn, today),
    )).limit(1);
    res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({
      suggestion: concurrent?.status === "pending" ? suggestionDto(concurrent) : null,
      evaluated: false,
    }));
    return;
  }

  const [commitment] = await db.select().from(lumeFloorWeeklyCommitments).where(and(
    eq(lumeFloorWeeklyCommitments.scope, c.scope),
    eq(lumeFloorWeeklyCommitments.participantId, participantId),
    eq(lumeFloorWeeklyCommitments.weekStart, weekStartInSaoPaulo(today)),
  )).limit(1);
  const checkins = await db.select().from(lumeFloorCheckins).where(and(
    eq(lumeFloorCheckins.scope, c.scope), eq(lumeFloorCheckins.participantId, participantId),
    gte(lumeFloorCheckins.checkinDate, addCalendarDays(today, -13)),
    lte(lumeFloorCheckins.checkinDate, today),
  )).orderBy(asc(lumeFloorCheckins.checkinDate));
  const recentDifficult = checkins.some((row) =>
    row.checkinDate >= addCalendarDays(today, -6) && (row.state === "difficult" || row.state === "want_to_talk"));
  let candidate: FloorSuggestionCandidate;
  try {
    const aiResult = await requestFloorSuggestion(apiKey, {
      floorItems: activeItems.map((item) => ({ text: item.behavior, pillar: item.pillar })),
      checkins: checkins.map((row) => ({ date: row.checkinDate, completed: row.completed, state: row.state })),
      weeklyCommitment: commitment?.text ?? null,
    });
    candidate = validateFloorSuggestion(aiResult, recentDifficult);
  } catch {
    candidate = { action: "nenhuma", items: [], message: "Por agora, vamos manter o que já está combinado." };
  }
  const [latestProfile] = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, c.scope), eq(lumeFloorProfiles.participantId, participantId),
  )).limit(1);
  const stale = latestProfile?.version !== profile.version;
  const [saved] = await db.update(lumeFloorSuggestions).set({
    ...suggestionValues(candidate),
    status: stale ? "stale" : candidate.action === "nenhuma" ? "none" : "pending",
  }).where(and(
    eq(lumeFloorSuggestions.scope, c.scope), eq(lumeFloorSuggestions.id, reserved.id),
    eq(lumeFloorSuggestions.status, "evaluating"),
  )).returning();
  res.json(V.EvaluateParticipantFloorSuggestionResponse.parse({
    suggestion: saved?.status === "pending" ? suggestionDto(saved) : null,
    evaluated: true,
  }));
});

router.post("/participants/:id/floor/suggestions/:suggestionId/response", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId, suggestionId } = V.RespondToParticipantFloorSuggestionParams.parse(req.params);
  const data = V.RespondToParticipantFloorSuggestionBody.parse(req.body);
  requireParticipantOwns(c, participantId);
  await requireBetaConsent(c);
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [suggestion] = await tx.select().from(lumeFloorSuggestions).where(and(
      eq(lumeFloorSuggestions.scope, c.scope), eq(lumeFloorSuggestions.participantId, participantId),
      eq(lumeFloorSuggestions.id, suggestionId),
    )).limit(1);
    if (!suggestion) throw new HttpError(404, "Esta sugestão não está disponível.");
    if (suggestion.status === data.decision && suggestion.response === data.decision) return suggestion;
    if (suggestion.status !== "pending") throw new HttpError(409, "Esta sugestão já foi respondida ou deixou de estar atual.");
    const [profile] = await tx.select().from(lumeFloorProfiles).where(and(
      eq(lumeFloorProfiles.scope, c.scope), eq(lumeFloorProfiles.participantId, participantId),
    )).limit(1);
    if ((profile?.version ?? 0) !== suggestion.profileVersion) {
      await tx.update(lumeFloorSuggestions).set({ status: "stale" }).where(eq(lumeFloorSuggestions.id, suggestion.id));
      return null;
    }
    if (data.decision === "accepted") {
      const proposed = suggestion.proposedItems as Array<{ text: string; pillar: string }>;
      await persistFloorItems(tx, c, participantId, suggestion.profileVersion, proposed, "lua_accepted");
    }
    const [updated] = await tx.update(lumeFloorSuggestions).set({
      status: data.decision, response: data.decision, answeredBy: c.userId, answeredByName: c.name, answeredAt: new Date(),
    }).where(and(
      eq(lumeFloorSuggestions.scope, c.scope), eq(lumeFloorSuggestions.id, suggestion.id),
      eq(lumeFloorSuggestions.status, "pending"),
    )).returning();
    if (!updated) throw new HttpError(409, "Esta sugestão acabou de ser respondida. Atualize a tela.");
    return updated;
  });
  if (!result) throw new HttpError(409, "O piso mudou depois desta proposta. A equipe e a tela já podem mostrar os dados atuais.");
  res.json(V.RespondToParticipantFloorSuggestionResponse.parse(suggestionDto(result)));
});

export default router;
