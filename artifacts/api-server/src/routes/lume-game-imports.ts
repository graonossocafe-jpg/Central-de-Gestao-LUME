import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  lumeGameAdjustments,
  lumeGameEntries,
  lumeGameImportBatches,
  lumeGameImportRows,
  lumeParticipants,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import type {
  LumeGameImportDecision,
  LumeGameImportMapping,
  LumeGameStagedRow,
} from "@workspace/db";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { gameEventKey, normalizeGameText, reconcileGameImport } from "../lib/lume-game-reconciliation";
import { gameRoundKeyForDate } from "../lib/lume-game-rounds";

const router = Router();
const MANAGERS = ["admin", "operational"] as const;
const MAX_ROWS_PER_BATCH = 3000;

function isoDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function stableKey(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function parseStagedRows(input: ReturnType<typeof V.CreateGameImportPreviewBody.parse>): { rows: LumeGameStagedRow[]; files: Array<{ source: "official" | "whatsapp"; fileName: string; rowCount: number }> } {
  const files = input.files.map((file) => ({
    source: file.source,
    fileName: file.fileName.trim(),
    rowCount: file.rows.length,
  }));
  const rows: LumeGameStagedRow[] = [];
  const keys = new Set<string>();
  for (const file of input.files) {
    for (const row of file.rows) {
      if (row.source !== file.source) throw new HttpError(400, "A origem de uma linha não corresponde ao arquivo selecionado.");
      if (row.key.length > 160 || keys.has(row.key)) throw new HttpError(400, "A prévia contém identificadores de linha repetidos ou inválidos.");
      keys.add(row.key);
      rows.push({
        key: row.key,
        source: file.source,
        sourceFile: file.fileName.trim(),
        rowNumber: row.rowNumber,
        date: isoDate(row.date),
        participantName: row.participantName.trim(),
        activity: row.activity.trim(),
        points: row.points ?? null,
        reference: row.reference?.trim() || null,
        mention: row.mention?.trim() || null,
        roundKey: row.roundKey?.trim() || (
          row.entryType === "activity" && isoDate(row.date)
            ? gameRoundKeyForDate(isoDate(row.date)!)
            : null
        ),
        entryType: row.entryType,
        openingYear: row.openingYear ?? null,
      });
    }
  }
  if (!rows.length || rows.length > MAX_ROWS_PER_BATCH) {
    throw new HttpError(400, `A conciliação deve conter de 1 a ${MAX_ROWS_PER_BATCH} linhas no total.`);
  }
  return { rows, files };
}

async function readReconciliationContext(scope: string) {
  const [participants, entries, importRecords] = await Promise.all([
    db.select().from(lumeParticipants).where(eq(lumeParticipants.scope, scope)),
    db.select().from(lumeGameEntries).where(and(eq(lumeGameEntries.scope, scope), eq(lumeGameEntries.status, "validated"))),
    db.select().from(lumeGameImportRows).where(and(
      eq(lumeGameImportRows.scope, scope),
      inArray(lumeGameImportRows.outcome, ["applied", "adjusted", "duplicate"]),
    )),
  ]);
  return { participants, entries, importRecords };
}

function summarySnapshot(value: unknown) {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

async function previewDto(batch: typeof lumeGameImportBatches.$inferSelect, scope: string, useSavedSnapshot = true) {
  const saved = summarySnapshot(batch.summary);
  const savedRows = Array.isArray(saved.previewRows) ? saved.previewRows : null;
  const savedSummary = saved.previewSummary && typeof saved.previewSummary === "object" ? saved.previewSummary : null;
  const { participants, entries, importRecords } = await readReconciliationContext(scope);
  const calculated = useSavedSnapshot && batch.status === "confirmed" && savedRows && savedSummary
    ? { rows: savedRows, summary: savedSummary }
    : reconcileGameImport({
      rows: batch.stagedRows,
      participants,
      entries,
      importRecords,
      mappings: batch.participantMappings,
      decisions: batch.rowDecisions,
      oncePerRoundActivities: batch.oncePerRoundActivities,
    });
  return {
    id: batch.id,
    status: batch.status,
    version: batch.version,
    files: batch.sourceFiles,
    participants: participants.map((person) => ({
      id: person.id,
      name: person.name,
      productId: person.productId,
      status: person.status,
    })),
    rows: calculated.rows,
    summary: calculated.summary,
    participantMappings: batch.participantMappings,
    rowDecisions: batch.rowDecisions,
    oncePerRoundActivities: batch.oncePerRoundActivities,
    createdAt: batch.createdAt,
    confirmedAt: batch.confirmedAt,
  };
}

router.get("/game/imports", async (_req, res) => {
  const c = context(res);
  requireRole(c, ...MANAGERS);
  const batches = await db.select().from(lumeGameImportBatches)
    .where(eq(lumeGameImportBatches.scope, c.scope))
    .orderBy(desc(lumeGameImportBatches.createdAt))
    .limit(100);
  res.json(V.ListGameImportsResponse.parse(batches.map((batch) => {
    const summary = summarySnapshot(batch.summary);
    const confirmation = summary.confirmation && typeof summary.confirmation === "object"
      ? summary.confirmation as Record<string, unknown> : {};
    return {
      id: batch.id,
      status: batch.status,
      createdAt: batch.createdAt,
      createdByName: batch.createdByName,
      totalRows: Number(confirmation.totalRows ?? batch.stagedRows.length),
      appliedRows: Number(confirmation.appliedRows ?? 0),
      pendingRows: Number(confirmation.pendingRows ?? 0),
      pointsApplied: Number(confirmation.pointsApplied ?? 0),
    };
  })));
});

router.post("/game/imports/preview", async (req, res) => {
  const c = context(res);
  requireRole(c, ...MANAGERS);
  const input = V.CreateGameImportPreviewBody.parse(req.body);
  const { rows, files } = parseStagedRows(input);
  const id = randomUUID();
  const { participants, entries, importRecords } = await readReconciliationContext(c.scope);
  const classified = reconcileGameImport({
    rows, participants, entries, importRecords, mappings: [], decisions: [], oncePerRoundActivities: [],
  });
  const [batch] = await db.insert(lumeGameImportBatches).values({
    id,
    scope: c.scope,
    status: "preview",
    createdBy: c.userId,
    createdByName: c.name,
    sourceFiles: files,
    stagedRows: rows,
    participantMappings: [],
    rowDecisions: [],
    oncePerRoundActivities: [],
    summary: { previewRows: classified.rows, previewSummary: classified.summary },
    version: 1,
  }).returning();
  if (!batch) throw new HttpError(500, "Não foi possível salvar a prévia.");
  res.status(201).json(V.CreateGameImportPreviewResponse.parse({
    id: batch.id,
    status: batch.status,
    version: batch.version,
    files,
    participants: participants.map((person) => ({
      id: person.id,
      name: person.name,
      productId: person.productId,
      status: person.status,
    })),
    rows: classified.rows,
    summary: classified.summary,
    participantMappings: [],
    rowDecisions: [],
    oncePerRoundActivities: [],
    createdAt: batch.createdAt,
    confirmedAt: batch.confirmedAt,
  }));
});

router.get("/game/imports/:id", async (req, res) => {
  const c = context(res);
  requireRole(c, ...MANAGERS);
  const { id } = V.GetGameImportPreviewParams.parse(req.params);
  const [batch] = await db.select().from(lumeGameImportBatches)
    .where(and(eq(lumeGameImportBatches.scope, c.scope), eq(lumeGameImportBatches.id, id))).limit(1);
  if (!batch) throw new HttpError(404, "A prévia não foi encontrada neste espaço.");
  res.json(V.GetGameImportPreviewResponse.parse(await previewDto(batch, c.scope)));
});

router.patch("/game/imports/:id/preview", async (req, res) => {
  const c = context(res);
  requireRole(c, ...MANAGERS);
  const { id } = V.UpdateGameImportPreviewParams.parse(req.params);
  const input = V.UpdateGameImportPreviewBody.parse(req.body);
  const [batch] = await db.select().from(lumeGameImportBatches)
    .where(and(eq(lumeGameImportBatches.scope, c.scope), eq(lumeGameImportBatches.id, id))).limit(1);
  if (!batch) throw new HttpError(404, "A prévia não foi encontrada neste espaço.");
  if (batch.status !== "preview") throw new HttpError(409, "Esta conciliação já foi confirmada e não pode ser editada.");
  if (batch.version !== input.version) throw new HttpError(409, "A prévia mudou. Recarregue antes de continuar.");

  const rowKeys = new Set(batch.stagedRows.map((row) => row.key));
  const mappingByRow = new Map<string, string>();
  for (const mapping of input.participantMappings ?? []) {
    if (!rowKeys.has(mapping.rowKey)) throw new HttpError(400, "O vínculo aponta para uma linha que não pertence a esta prévia.");
    mappingByRow.set(mapping.rowKey, mapping.participantId);
  }
  const mappingIds = [...new Set(mappingByRow.values())];
  const participants = mappingIds.length
    ? await db.select().from(lumeParticipants).where(and(eq(lumeParticipants.scope, c.scope), inArray(lumeParticipants.id, mappingIds)))
    : [];
  if (participants.length !== mappingIds.length) throw new HttpError(400, "Selecione somente participantes deste espaço.");

  const decisionsByRow = new Map<string, LumeGameImportDecision>();
  for (const decision of input.rowDecisions ?? []) {
    if (!rowKeys.has(decision.rowKey)) throw new HttpError(400, "A decisão aponta para uma linha que não pertence a esta prévia.");
    if (decisionsByRow.has(decision.rowKey)) throw new HttpError(400, "Há mais de uma decisão para a mesma linha.");
    const row = batch.stagedRows.find((staged) => staged.key === decision.rowKey)!;
    if (decision.action === "correct_existing" && (!decision.existingEntryId || !decision.reason?.trim() ||
      decision.acceptedPoints === null || decision.acceptedPoints === undefined || decision.acceptedPoints < 0)) {
      throw new HttpError(400, "Uma correção exige lançamento relacionado, motivo e pontos não negativos.");
    }
    if (decision.action === "correct_existing" &&
      (row.entryType === "activity" ? !isoDate(decision.acceptedDate) : Boolean(decision.acceptedDate))) {
      throw new HttpError(400, "A correção exige data válida para atividade; saldo de abertura não recebe data.");
    }
    if (decision.acceptedDate && !isoDate(decision.acceptedDate)) throw new HttpError(400, "Use uma data válida na correção.");
    decisionsByRow.set(decision.rowKey, {
      ...decision,
      acceptedDate: isoDate(decision.acceptedDate),
    });
  }
  const once = [...new Set(input.oncePerRoundActivities ?? [])];
  const allowedActivities = new Set(batch.stagedRows.map((row) => normalizeGameText(row.activity)));
  if (once.some((activity) => !allowedActivities.has(normalizeGameText(activity)))) {
    throw new HttpError(400, "A regra por rodada aponta para uma atividade ausente da prévia.");
  }

  const mappings: LumeGameImportMapping[] = [...mappingByRow].map(([rowKey, participantId]) => ({ rowKey, participantId }));
  const decisions = [...decisionsByRow.values()];
  const { participants: allParticipants, entries, importRecords } = await readReconciliationContext(c.scope);
  const classified = reconcileGameImport({
    rows: batch.stagedRows,
    participants: allParticipants,
    entries,
    importRecords,
    mappings,
    decisions,
    oncePerRoundActivities: once,
  });
  for (const decision of decisions) {
    if (decision.action !== "correct_existing") continue;
    const row = classified.rows.find((item) => item.key === decision.rowKey)!;
    if (row.status !== "conflict" || !row.existingOptions?.some((option) => option.id === decision.existingEntryId)) {
      throw new HttpError(400, "Escolha um lançamento relacionado à divergência desta linha.");
    }
  }
  const [updated] = await db.update(lumeGameImportBatches).set({
    participantMappings: mappings,
    rowDecisions: decisions,
    oncePerRoundActivities: once,
    summary: { previewRows: classified.rows, previewSummary: classified.summary },
    version: sql`${lumeGameImportBatches.version} + 1`,
  }).where(and(
    eq(lumeGameImportBatches.scope, c.scope),
    eq(lumeGameImportBatches.id, id),
    eq(lumeGameImportBatches.version, input.version),
    eq(lumeGameImportBatches.status, "preview"),
  )).returning();
  if (!updated) throw new HttpError(409, "A prévia mudou. Recarregue antes de continuar.");
  res.json(V.UpdateGameImportPreviewResponse.parse(await previewDto(updated, c.scope, false)));
});

router.post("/game/imports/:id/confirm", async (req, res) => {
  const c = context(res);
  requireRole(c, ...MANAGERS);
  const { id } = V.ConfirmGameImportParams.parse(req.params);
  const input = V.ConfirmGameImportBody.parse(req.body);
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
    const [batch] = await tx.select().from(lumeGameImportBatches)
      .where(and(eq(lumeGameImportBatches.scope, c.scope), eq(lumeGameImportBatches.id, id))).limit(1);
    if (!batch) throw new HttpError(404, "A prévia não foi encontrada neste espaço.");
    const saved = summarySnapshot(batch.summary);
    const priorConfirmation = saved.confirmation && typeof saved.confirmation === "object"
      ? saved.confirmation as Record<string, unknown> : null;
    if (batch.status === "confirmed" && priorConfirmation) {
      return {
        batchId: batch.id, status: "confirmed" as const,
        appliedRows: Number(priorConfirmation.appliedRows ?? 0),
        duplicates: Number(priorConfirmation.duplicates ?? 0),
        pendingRows: Number(priorConfirmation.pendingRows ?? 0),
        pointsApplied: Number(priorConfirmation.pointsApplied ?? 0),
        confirmedAt: batch.confirmedAt ?? new Date(),
      };
    }
    if (batch.status !== "preview") throw new HttpError(409, "Esta conciliação não pode ser confirmada.");
    if (batch.version !== input.version) throw new HttpError(409, "A prévia mudou. Recarregue e revise antes de confirmar.");

    const [participants, existingEntries, importRecords] = await Promise.all([
      tx.select().from(lumeParticipants).where(eq(lumeParticipants.scope, c.scope)),
      tx.select().from(lumeGameEntries).where(and(eq(lumeGameEntries.scope, c.scope), eq(lumeGameEntries.status, "validated"))),
      tx.select().from(lumeGameImportRows).where(and(
        eq(lumeGameImportRows.scope, c.scope),
        inArray(lumeGameImportRows.outcome, ["applied", "adjusted", "duplicate"]),
      )),
    ]);
    const fresh = reconcileGameImport({
      rows: batch.stagedRows,
      participants,
      entries: existingEntries,
      importRecords,
      mappings: batch.participantMappings,
      decisions: batch.rowDecisions,
      oncePerRoundActivities: batch.oncePerRoundActivities,
    });
    const mappingsByRow = new Map(batch.participantMappings.map((mapping) => [mapping.rowKey, mapping.participantId]));
    const decisionsByRow = new Map(batch.rowDecisions.map((decision) => [decision.rowKey, decision]));
    const participantById = new Map(participants.map((person) => [person.id, person]));
    const entryById = new Map(existingEntries.map((entry) => [entry.id, entry]));
    const appliedEventKeys = new Set<string>();
    const acceptedReferences = new Set<string>();
    const eventEntryIds = new Map<string, string>();
    const rowOutcomes = new Map<string, { outcome: string; note: string; relatedEntryId: string | null; acceptedDate: string | null; acceptedPoints: number | null }>();
    let appliedRows = 0;
    let duplicates = 0;
    let pendingRows = 0;
    let pointsApplied = 0;
    const rowsSorted = [...batch.stagedRows].sort((a, b) =>
      (a.source === "official" ? 0 : 1) - (b.source === "official" ? 0 : 1) || a.rowNumber - b.rowNumber,
    );

    for (const row of rowsSorted) {
      const previewRow = fresh.rows.find((item) => item.key === row.key)!;
      const participantId = mappingsByRow.get(row.key) ?? null;
      const decision = decisionsByRow.get(row.key);
      const participant = participantId ? participantById.get(participantId) : undefined;
      const legacyName = decision?.action === "accept_legacy"
        ? decision.leaderboardName?.trim() || row.participantName.trim()
        : "";
      const leaderboardName = participant
        ? decision?.leaderboardName?.trim() || participant.name
        : legacyName || null;
      const identityKey = participant ? participant.id : legacyName ? `legacy:${normalizeGameText(legacyName)}` : null;
      const acceptedDate = decision?.action === "correct_existing"
        ? isoDate(decision.acceptedDate)
        : row.entryType === "opening_balance" ? null : isoDate(row.date);
      const acceptedPoints = decision?.action === "correct_existing" || decision?.action === "accept_new"
        ? decision.acceptedPoints ?? row.points
        : row.points;
      const eventKey = identityKey && acceptedPoints !== null && acceptedPoints !== undefined
        ? gameEventKey({ ...row, date: acceptedDate }, identityKey, batch.oncePerRoundActivities)
        : null;
      const referenceKey = identityKey && row.reference
        ? `${identityKey}:${normalizeGameText(row.reference)}`
        : null;
      let outcome = "pending";
      let note = previewRow.note;
      let relatedEntryId: string | null = previewRow.existingEntryId ?? null;
      let acceptedDateForAudit: string | null = null;
      let acceptedPointsForAudit: number | null = null;

      const alreadyAppliedId = eventKey ? eventEntryIds.get(eventKey) : undefined;
      if (decision?.action === "ignore_duplicate" || previewRow.status === "duplicate" || alreadyAppliedId) {
        outcome = "duplicate";
        duplicates += 1;
        relatedEntryId = relatedEntryId ?? alreadyAppliedId ?? null;
        note = decision?.reason?.trim() || previewRow.note || "Ignorado; nenhum ponto foi reaplicado.";
      } else if (!identityKey || acceptedPoints === null || acceptedPoints === undefined ||
        previewRow.status === "unlinked" || previewRow.status === "invalid" || previewRow.status === "pending" ||
        (previewRow.status === "conflict" && decision?.action === "accept_new" &&
          (previewRow.existingEntryId || (previewRow.existingOptions?.length ?? 0) > 0)) ||
        (previewRow.status === "conflict" && decision?.action !== "correct_existing" && decision?.action !== "accept_new")) {
        outcome = "pending";
        pendingRows += 1;
      } else if (decision?.action === "correct_existing") {
        const original = decision.existingEntryId ? entryById.get(decision.existingEntryId) : undefined;
        const sameOriginalIdentity = participant
          ? original?.participantId === participant.id
          : original?.participantId === null &&
            normalizeGameText(original.leaderboardName ?? "") === normalizeGameText(leaderboardName ?? "");
        const validOriginal = original && original.scope === c.scope && original.status === "validated" &&
          sameOriginalIdentity && original.entryType !== "adjustment" &&
          original.entryType === row.entryType;
        const validCorrection = validOriginal && decision.reason?.trim() &&
          Number.isInteger(acceptedPoints) && acceptedPoints >= 0 &&
          (row.entryType === "opening_balance"
            ? !decision.acceptedDate && original?.openingYear === row.openingYear
            : Boolean(acceptedDate && eventKey));
        if (!validCorrection || !original || appliedEventKeys.has(eventKey ?? "")) {
          outcome = "pending";
          pendingRows += 1;
          note = "A correção não pôde ser aplicada; confira o lançamento e a data antes de confirmar.";
        } else {
          const replacementId = randomUUID();
          const reversalId = randomUUID();
          const adjustmentId = randomUUID();
          const sourceBase = `${c.scope}:${batch.id}:${row.key}:correction`;
          await tx.update(lumeGameEntries).set({ eventKey: null }).where(and(
            eq(lumeGameEntries.scope, c.scope),
            eq(lumeGameEntries.id, original.id),
          ));
          await tx.insert(lumeGameEntries).values({
            id: reversalId,
            scope: c.scope,
            participantId: original.participantId,
            leaderboardName: original.leaderboardName,
            action: `Estorno de ${original.action}`,
            ruleVersion: original.ruleVersion,
            points: -original.points,
            effectiveDate: original.effectiveDate,
            status: "validated",
            origin: "reconciliation",
            sourceKey: `game:${stableKey(`${sourceBase}:reversal`)}`,
            entryType: original.entryType === "opening_balance" ? "opening_balance" : "adjustment",
            openingYear: original.openingYear,
            createdBy: c.userId,
          });
          await tx.insert(lumeGameEntries).values({
            id: replacementId,
            scope: c.scope,
            participantId: participant?.id ?? null,
            leaderboardName,
            action: row.activity,
            ruleVersion: original.ruleVersion,
            points: acceptedPoints,
            effectiveDate: acceptedDate,
            status: "validated",
            origin: row.source,
            sourceKey: `game:${stableKey(`${sourceBase}:replacement`)}`,
            entryType: row.entryType,
            openingYear: row.openingYear,
            eventKey,
            roundKey: row.roundKey,
            createdBy: c.userId,
          });
          await tx.insert(lumeGameAdjustments).values({
            id: adjustmentId,
            scope: c.scope,
            batchId: batch.id,
            originalEntryId: original.id,
            reversalEntryId: reversalId,
            replacementEntryId: replacementId,
            previousDate: original.effectiveDate,
            previousPoints: original.points,
            newDate: acceptedDate,
            newPoints: acceptedPoints,
            reason: decision.reason!.trim(),
            createdBy: c.userId,
          });
          appliedEventKeys.add(eventKey ?? "");
          if (eventKey) eventEntryIds.set(eventKey, replacementId);
          pointsApplied += acceptedPoints - original.points;
          appliedRows += 1;
          outcome = "adjusted";
          relatedEntryId = replacementId;
          note = "Correção confirmada com o lançamento original e o ajuste preservados.";
          acceptedDateForAudit = acceptedDate;
          acceptedPointsForAudit = acceptedPoints;
        }
      } else {
        const isAcceptedNew = decision?.action === "accept_new" || decision?.action === "accept_legacy" || input.acceptNew;
        const priorEvent = eventKey ? eventEntryIds.get(eventKey) : undefined;
        const repeatedReference = referenceKey ? acceptedReferences.has(referenceKey) : false;
        if (!isAcceptedNew || !eventKey || appliedEventKeys.has(eventKey) || priorEvent || repeatedReference) {
          if (priorEvent || (eventKey && appliedEventKeys.has(eventKey))) {
            outcome = "duplicate";
            duplicates += 1;
            relatedEntryId = priorEvent ?? relatedEntryId;
            note = "Duplicata de outra linha já confirmada nesta prévia.";
          } else {
            outcome = "pending";
            pendingRows += 1;
          }
        } else {
          const id = randomUUID();
          await tx.insert(lumeGameEntries).values({
            id,
            scope: c.scope,
            participantId: participant?.id ?? null,
            leaderboardName,
            action: row.activity,
            ruleVersion: 0,
            points: acceptedPoints,
            effectiveDate: acceptedDate,
            status: "validated",
            origin: row.source,
            sourceKey: `game:${stableKey(`${c.scope}:${batch.id}:${row.key}`)}`,
            entryType: row.entryType,
            openingYear: row.openingYear,
            eventKey,
            roundKey: row.roundKey,
            createdBy: c.userId,
          });
          appliedEventKeys.add(eventKey);
          eventEntryIds.set(eventKey, id);
          if (referenceKey) acceptedReferences.add(referenceKey);
          pointsApplied += acceptedPoints;
          appliedRows += 1;
          outcome = "applied";
          relatedEntryId = id;
          note = "Lançamento validado e aplicado.";
          acceptedDateForAudit = acceptedDate;
          acceptedPointsForAudit = acceptedPoints;
        }
      }
      rowOutcomes.set(row.key, {
        outcome, note, relatedEntryId, acceptedDate: acceptedDateForAudit, acceptedPoints: acceptedPointsForAudit,
      });
    }

    for (const row of batch.stagedRows) {
      const saved = rowOutcomes.get(row.key)!;
      await tx.insert(lumeGameImportRows).values({
        id: randomUUID(),
        scope: c.scope,
        batchId: batch.id,
        rowKey: row.key,
        source: row.source,
        sourceFile: row.sourceFile,
        rowNumber: row.rowNumber,
        rawDate: row.date,
        participantName: row.participantName,
        participantId: mappingsByRow.get(row.key) ?? null,
        activity: row.activity,
        points: row.points,
        acceptedDate: saved.acceptedDate,
        acceptedPoints: saved.acceptedPoints,
        reference: row.reference,
        mention: row.mention,
        roundKey: row.roundKey,
        entryType: row.entryType,
        outcome: saved.outcome,
        note: saved.note,
        relatedEntryId: saved.relatedEntryId,
      });
    }

    const confirmedAt = new Date();
    const confirmation = {
      totalRows: batch.stagedRows.length,
      appliedRows,
      duplicates,
      pendingRows,
      pointsApplied,
    };
    const snapshotRows = fresh.rows.map((row) => {
      const outcome = rowOutcomes.get(row.key);
      return outcome ? { ...row, note: outcome.note } : row;
    });
    const [updated] = await tx.update(lumeGameImportBatches).set({
      status: "confirmed",
      confirmedAt,
      version: sql`${lumeGameImportBatches.version} + 1`,
      summary: {
        ...saved,
        previewRows: snapshotRows,
        previewSummary: fresh.summary,
        confirmation,
      },
    }).where(and(
      eq(lumeGameImportBatches.scope, c.scope),
      eq(lumeGameImportBatches.id, batch.id),
      eq(lumeGameImportBatches.version, batch.version),
      eq(lumeGameImportBatches.status, "preview"),
    )).returning();
    if (!updated) throw new HttpError(409, "A prévia mudou. Recarregue antes de confirmar.");
    return { batchId: batch.id, status: "confirmed" as const, ...confirmation, confirmedAt };
  });
  res.json(V.ConfirmGameImportResponse.parse(result));
});

export default router;
