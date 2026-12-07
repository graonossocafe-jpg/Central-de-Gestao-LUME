import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  lumeGameEntries,
  lumeGameImportBatches,
  lumeGameImportRows,
  pool,
} from "@workspace/db";
import type {
  LumeGameImportDecision,
  LumeGameStagedRow,
} from "@workspace/db";
import {
  getVerifiedGame2026Rows,
  normalizeGameActivity,
  normalizeGameParticipant,
  validateVerifiedGame2026Dataset,
} from "../lib/lume-game-verified-2026";
import { gameEventKey } from "../lib/lume-game-reconciliation";

const SCOPE = "live";
const BATCH_ID = "lume-game-migration-2026-rounds-v2";
const MIGRATION_ACTOR = "system:lume-game-migration-2026-v2";
const PRIOR_MIGRATION_PREFIX = "game-migration-2026-v1:";
const ALLOWED_PRIOR_ORIGINS = new Set(["official_public_ranking", "whatsapp_selected_by_user"]);

function stableHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function stableId(prefix: string, value: string) {
  return `${prefix}-${stableHash(value).slice(0, 32)}`;
}

function pointsTotal(entries: Array<{ points: number; status: string }>) {
  return entries.reduce((sum, entry) => sum + (entry.status === "validated" ? entry.points : 0), 0);
}

function isPriorMigration(entry: typeof lumeGameEntries.$inferSelect) {
  return entry.sourceKey.startsWith(PRIOR_MIGRATION_PREFIX) && ALLOWED_PRIOR_ORIGINS.has(entry.origin);
}

function eventKeyForRow(row: LumeGameStagedRow, name: string) {
  return gameEventKey(row, `legacy:${normalizeGameParticipant(name)}`, []);
}

type ApplyResult = {
  entryId: string;
  outcome: "applied" | "adjusted" | "duplicate";
  note: string;
  previousPoints: number | null;
};

async function main() {
  if (process.env.NODE_ENV !== "development" || process.env.LUME_GAME_MIGRATION_TARGET !== "development") {
    throw new Error("Esta carga exige NODE_ENV=development e LUME_GAME_MIGRATION_TARGET=development.");
  }
  const expected = validateVerifiedGame2026Dataset();
  const preparedRows = getVerifiedGame2026Rows();
  const stagedRows: LumeGameStagedRow[] = preparedRows.map((row) => ({
    key: row.key,
    source: row.source,
    sourceFile: row.sourceFile,
    rowNumber: row.rowNumber,
    date: row.date,
    openingYear: row.openingYear,
    participantName: row.participantName,
    activity: row.activity,
    points: row.points,
    reference: row.reference,
    mention: row.mention,
    roundKey: row.roundKey,
    entryType: row.entryType,
  }));
  const decisions: LumeGameImportDecision[] = preparedRows.map((row) => ({
    rowKey: row.key,
    action: "accept_legacy",
    leaderboardName: row.leaderboardName,
  }));

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${BATCH_ID}))`);
    const [existingBatch] = await tx.select().from(lumeGameImportBatches)
      .where(and(eq(lumeGameImportBatches.scope, SCOPE), eq(lumeGameImportBatches.id, BATCH_ID)))
      .limit(1);
    if (existingBatch?.status === "confirmed") {
      const saved = existingBatch.summary && typeof existingBatch.summary === "object"
        ? existingBatch.summary as Record<string, unknown>
        : {};
      return {
        idempotentReplay: true,
        batchId: BATCH_ID,
        expected,
        confirmation: saved.confirmation ?? null,
        message: "A migração já estava confirmada; nenhum ponto foi alterado.",
      };
    }
    if (existingBatch) throw new Error("Existe uma prévia incompleta com o identificador desta migração; revise antes de continuar.");

    const allBefore = await tx.select().from(lumeGameEntries).where(eq(lumeGameEntries.scope, SCOPE));
    const priorMigrationRows = allBefore.filter(isPriorMigration);
    if (!priorMigrationRows.length) throw new Error("A carga anterior autorizada não foi encontrada no escopo live de desenvolvimento.");
    const previousPoints = pointsTotal(allBefore);
    const preservedOtherPoints = pointsTotal(allBefore.filter((entry) => !isPriorMigration(entry)));
    const priorWhatsappEntries = priorMigrationRows.filter((entry) => entry.origin === "whatsapp_selected_by_user" && entry.entryType === "activity");
    if (priorWhatsappEntries.length !== 14) {
      throw new Error(`A carga anterior contém ${priorWhatsappEntries.length} atividades selecionadas, não as 14 referências esperadas; nada foi alterado.`);
    }
    const usedEntryIds = new Set<string>();
    const outcomes = new Map<string, ApplyResult>();
    const currentById = new Map(allBefore.map((entry) => [entry.id, entry]));
    const currentEntries = [...allBefore];

    const replaceCached = (updated: typeof lumeGameEntries.$inferSelect) => {
      currentById.set(updated.id, updated);
      const index = currentEntries.findIndex((entry) => entry.id === updated.id);
      if (index >= 0) currentEntries[index] = updated;
      else currentEntries.push(updated);
    };

    const updateEntry = async (
      original: typeof lumeGameEntries.$inferSelect,
      row: (typeof preparedRows)[number],
      options: {
        action?: string;
        points?: number;
        entryType?: typeof lumeGameEntries.$inferSelect.entryType;
        roundKey?: string | null;
        leaderboardName?: string;
      },
    ): Promise<ApplyResult> => {
      const identityName = options.leaderboardName ?? row.leaderboardName;
      const nextDate = row.entryType === "opening_balance" ? null : row.date;
      const nextEventKey = eventKeyForRow({ ...row, date: nextDate }, identityName);
      const next = {
        leaderboardName: identityName,
        action: options.action ?? row.activity,
        points: options.points ?? row.points!,
        entryType: options.entryType ?? row.entryType,
        effectiveDate: nextDate,
        openingYear: row.entryType === "opening_balance" ? row.openingYear : null,
        roundKey: options.roundKey === undefined ? row.roundKey : options.roundKey,
        eventKey: nextEventKey,
      };
      const changed = original.leaderboardName !== next.leaderboardName ||
        original.action !== next.action ||
        original.points !== next.points ||
        original.entryType !== next.entryType ||
        original.effectiveDate !== next.effectiveDate ||
        original.openingYear !== next.openingYear ||
        original.roundKey !== next.roundKey ||
        original.eventKey !== next.eventKey;
      if (changed) {
        const collision = currentEntries.find((entry) =>
          entry.id !== original.id && entry.scope === SCOPE && entry.eventKey === next.eventKey && entry.status === "validated");
        if (collision) {
          throw new Error(`Conflito de referência para ${identityName}, ${row.date ?? "abertura"} e ${row.activity}.`);
        }
        const [updated] = await tx.update(lumeGameEntries).set(next)
          .where(and(eq(lumeGameEntries.scope, SCOPE), eq(lumeGameEntries.id, original.id)))
          .returning();
        if (!updated) throw new Error(`Não foi possível reconciliar a entrada ${original.id}.`);
        replaceCached(updated);
        return { entryId: original.id, outcome: "adjusted", note: "Reconciliado com a referência autorizada, preservando o registro original.", previousPoints: original.points };
      }
      return { entryId: original.id, outcome: "duplicate", note: "A entrada já correspondia à referência validada.", previousPoints: original.points };
    };

    const insertEntry = async (row: (typeof preparedRows)[number]): Promise<ApplyResult> => {
      const identityName = row.leaderboardName;
      const key = eventKeyForRow(row, identityName);
      const existing = currentEntries.find((entry) => entry.scope === SCOPE && entry.eventKey === key && entry.status === "validated");
      if (existing) {
        const exact = existing.participantId === null &&
          normalizeGameParticipant(existing.leaderboardName ?? "") === normalizeGameParticipant(identityName) &&
          normalizeGameActivity(existing.action) === normalizeGameActivity(row.activity) &&
          existing.effectiveDate === row.date &&
          existing.points === row.points &&
          existing.entryType === row.entryType &&
          (existing.entryType === "opening_balance" ? existing.openingYear === row.openingYear : true);
        if (!exact) throw new Error(`A referência de ${identityName}, ${row.date ?? "abertura"} e ${row.activity} já existe com dados diferentes.`);
        return { entryId: existing.id, outcome: "duplicate", note: "A mesma referência já está validada; nenhum ponto foi duplicado.", previousPoints: existing.points };
      }
      const entryId = stableId("game-v2", row.key);
      const sourceKey = `lume-game-2026-v2:${row.source}:${stableHash(row.key)}`;
      const [created] = await tx.insert(lumeGameEntries).values({
        id: entryId,
        scope: SCOPE,
        participantId: null,
        leaderboardName: identityName,
        action: row.activity,
        ruleVersion: 0,
        points: row.points!,
        effectiveDate: row.entryType === "opening_balance" ? null : row.date,
        openingYear: row.entryType === "opening_balance" ? row.openingYear : null,
        status: "validated",
        origin: row.origin,
        sourceKey,
        entryType: row.entryType,
        eventKey: key,
        roundKey: row.roundKey,
        createdBy: MIGRATION_ACTOR,
      }).returning();
      if (!created) throw new Error(`Não foi possível inserir ${identityName}, ${row.activity}.`);
      replaceCached(created);
      return { entryId, outcome: "applied", note: "Lançamento validado e rastreável.", previousPoints: null };
    };

    const findPrior = (predicate: (entry: typeof lumeGameEntries.$inferSelect) => boolean) => {
      const matches = priorMigrationRows.filter((entry) => !usedEntryIds.has(entry.id) && predicate(entry));
      if (matches.length > 1) throw new Error("Há mais de uma entrada anterior compatível; a migração foi interrompida para evitar fundir identidades.");
      return matches[0];
    };

    for (const row of preparedRows) {
      const nameKey = normalizeGameParticipant(row.leaderboardName);
      let prior: typeof lumeGameEntries.$inferSelect | undefined;
      let options: {
        action?: string;
        points?: number;
        entryType?: typeof lumeGameEntries.$inferSelect.entryType;
        roundKey?: string | null;
        leaderboardName?: string;
      } = {};
      if (row.entryType === "opening_balance") {
        prior = findPrior((entry) => entry.entryType === "opening_balance" &&
          entry.openingYear === 2026 && normalizeGameParticipant(entry.leaderboardName ?? "") === nameKey);
      } else if (row.roundKey === "2026-10-04__2026-11-04" &&
        row.activity.startsWith("Agregado da rodada 04/10/2026 a 04/11/2026 · Ritual da manhã")) {
        prior = findPrior((entry) => entry.entryType === "official_aggregate" &&
          entry.effectiveDate === "2026-11-30" &&
          normalizeGameParticipant(entry.leaderboardName ?? "") === nameKey &&
          entry.action === "Total oficial agregado 2026-11");
      } else if (row.activity === "Feedback") {
        prior = findPrior((entry) => entry.effectiveDate === "2026-10-31" &&
          entry.points === 150 &&
          normalizeGameParticipant(entry.leaderboardName ?? "") === nameKey &&
          entry.action === "Total oficial agregado 2026-10");
      } else if (row.source === "whatsapp") {
        const aliases = nameKey === "junior" ? ["junior borges"] : nameKey === "patrick" ? ["patrick mariano"] : [];
        prior = findPrior((entry) => entry.entryType === "activity" &&
          entry.status === "validated" &&
          entry.effectiveDate === row.date &&
          normalizeGameActivity(entry.action) === normalizeGameActivity(row.activity) &&
          (normalizeGameParticipant(entry.leaderboardName ?? "") === nameKey ||
            aliases.includes(normalizeGameParticipant(entry.leaderboardName ?? ""))) &&
          (entry.origin === "whatsapp_selected_by_user" || entry.origin === "whatsapp_validated_round_2026"));
        if (prior) options = { leaderboardName: row.leaderboardName, roundKey: row.roundKey };
      }

      const applied = prior
        ? await updateEntry(prior, row, options)
        : await insertEntry(row);
      if (prior) usedEntryIds.add(prior.id);
      outcomes.set(row.key, applied);
    }

    const missingPriorRows = priorMigrationRows.filter((entry) => !usedEntryIds.has(entry.id));
    const unmatchedWhatsappRows = missingPriorRows.filter((entry) =>
      entry.origin === "whatsapp_selected_by_user" && entry.entryType === "activity" && entry.points !== 0);
    if (unmatchedWhatsappRows.length) {
      throw new Error(`${unmatchedWhatsappRows.length} atividade(s) da carga anterior não foram conciliadas com segurança; nenhum crédito foi removido.`);
    }
    const unexpectedUnmatched = missingPriorRows.filter((entry) =>
      entry.status === "validated" && entry.points !== 0 &&
      entry.entryType !== "activity" &&
      !entry.action.startsWith("Total oficial agregado 2026-10"));
    if (unexpectedUnmatched.length) {
      throw new Error(`Apareceram ${unexpectedUnmatched.length} créditos anteriores não cobertos pelo recorte; nada foi removido e a confirmação foi interrompida para revisão.`);
    }

    const afterEntries = await tx.select().from(lumeGameEntries).where(eq(lumeGameEntries.scope, SCOPE));
    const currentPoints = pointsTotal(afterEntries);
    const pointsApplied = currentPoints - previousPoints;
    if (currentPoints !== expected.overall + preservedOtherPoints) {
      throw new Error(`O total final esperado é ${expected.overall + preservedOtherPoints}; o ledger contém ${currentPoints}.`);
    }
    const roundTotals = new Map<string, { points: number; names: Set<string> }>();
    for (const entry of afterEntries.filter((candidate) => candidate.status === "validated" && candidate.roundKey)) {
      const total = roundTotals.get(entry.roundKey!) ?? { points: 0, names: new Set<string>() };
      total.points += entry.points;
      if (entry.points > 0) total.names.add(normalizeGameParticipant(entry.leaderboardName ?? ""));
      roundTotals.set(entry.roundKey!, total);
    }
    const previousRound = roundTotals.get("2026-10-04__2026-11-04");
    const partialRound = roundTotals.get("2026-11-04__2026-12-04");
    if (previousRound?.points !== expected.previousRound ||
        partialRound?.points !== expected.newRound ||
        partialRound.names.size !== 18) {
      throw new Error("Os saldos da rodada ou o número de participantes divergiram da referência; a transação foi revertida.");
    }
    const importRecordRows = preparedRows.map((row) => {
      const outcome = outcomes.get(row.key)!;
      return {
        id: stableId("game-v2-row", row.key),
        scope: SCOPE,
        batchId: BATCH_ID,
        rowKey: row.key,
        source: row.source,
        sourceFile: row.sourceFile,
        rowNumber: row.rowNumber,
        rawDate: row.date,
        participantName: row.participantName,
        participantId: null,
        activity: row.activity,
        points: row.points,
        acceptedDate: row.date,
        acceptedPoints: row.points,
        reference: row.reference,
        mention: row.mention,
        roundKey: row.roundKey,
        entryType: row.entryType,
        outcome: outcome.outcome,
        note: outcome.note,
        relatedEntryId: outcome.entryId,
      };
    });
    const appliedRows = importRecordRows.filter((row) => row.outcome === "applied" || row.outcome === "adjusted").length;
    const duplicates = importRecordRows.filter((row) => row.outcome === "duplicate").length;
    const pendingRows = 0;
    const confirmation = {
      totalRows: importRecordRows.length,
      appliedRows,
      duplicates,
      pendingRows,
      pointsApplied,
      preservedOtherPoints,
      previousRoundPoints: previousRound.points,
      partialRoundPoints: partialRound.points,
      partialRoundParticipants: partialRound.names.size,
    };
    const officialRows = stagedRows.filter((row) => row.source === "official");
    const whatsappRows = stagedRows.filter((row) => row.source === "whatsapp");
    const now = new Date();
    await tx.insert(lumeGameImportBatches).values({
      id: BATCH_ID,
      scope: SCOPE,
      status: "confirmed",
      createdBy: MIGRATION_ACTOR,
      createdByName: "Migração LUME Game",
      sourceFiles: [
        { source: "official", fileName: "Placar oficial · abertura, agregados e feedbacks", rowCount: officialRows.length },
        { source: "whatsapp", fileName: "Lote validado · rodada 04/11/2026 a 04/12/2026", rowCount: whatsappRows.length },
      ],
      stagedRows,
      participantMappings: [],
      rowDecisions: decisions,
      oncePerRoundActivities: [],
      summary: { confirmation },
      version: 2,
      createdAt: now,
      confirmedAt: now,
    });
    await tx.insert(lumeGameImportRows).values(importRecordRows);
    return {
      idempotentReplay: false,
      batchId: BATCH_ID,
      expected,
      confirmation,
      previousPoints,
      currentPoints,
      pendingOutsideRecut: 14700,
      unmatchedPriorZeroRows: missingPriorRows.filter((entry) => entry.points === 0).length,
    };
  });

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
