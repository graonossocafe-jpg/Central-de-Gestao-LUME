import type {
  GameImportParticipantOption,
  GameImportPreviewRow,
  GameImportSummary,
} from "@workspace/api-zod";
import type {
  LumeGameImportDecision,
  LumeGameImportMapping,
  LumeGameStagedRow,
  lumeGameImportRows,
  lumeGameEntries,
  lumeEnrollments,
  lumeParticipants,
} from "@workspace/db";

type Participant = typeof lumeParticipants.$inferSelect;
type GameEntry = typeof lumeGameEntries.$inferSelect;
type ImportRecord = typeof lumeGameImportRows.$inferSelect;
type Enrollment = typeof lumeEnrollments.$inferSelect;

export function publicGameParticipants(
  participants: Array<Pick<Participant, "id" | "name" | "productId">>,
  enrollments: Array<Pick<Enrollment, "participantId" | "productId" | "ecosystemStart" | "ecosystemEnd" | "createdAt">>,
  today: string,
) {
  const current = enrollments
    .filter((enrollment) => enrollment.ecosystemStart <= today && enrollment.ecosystemEnd >= today)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const activeProduct = new Map<string, string>();
  for (const enrollment of current) {
    if (!activeProduct.has(enrollment.participantId)) activeProduct.set(enrollment.participantId, enrollment.productId);
  }
  return participants.flatMap((participant) => {
    const productId = activeProduct.get(participant.id);
    return productId ? [{ id: participant.id, name: participant.name, productId }] : [];
  });
}

export function gameEntryIsInPeriod(
  entry: Pick<GameEntry, "entryType" | "effectiveDate" | "openingYear" | "roundKey">,
  period: "round" | "monthly" | "yearly" | "perpetual",
  reference: string,
) {
  if (period === "perpetual") return true;
  if (period === "round") return entry.roundKey === reference;
  if (period === "yearly" && entry.entryType === "opening_balance") {
    return String(entry.openingYear ?? 2026) === reference;
  }
  if (!entry.effectiveDate || entry.entryType === "opening_balance") return false;
  // Aggregated historical totals keep the old system's technical date, but
  // belong only to their explicit round, not to that calendar month's score.
  if (period === "monthly" && entry.entryType === "official_aggregate" && entry.roundKey) return false;
  return period === "yearly"
    ? entry.effectiveDate.slice(0, 4) === reference
    : entry.effectiveDate.slice(0, 7) === reference;
}

export function normalizeGameText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ");
}

export function normalizeGameActivity(value: string) {
  const normalized = normalizeGameText(value);
  return normalized === "treino ou esporte" ? "treino" : normalized;
}

export function isIsoCalendarDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function asUtcDate(value: string | null): Date | null {
  return value && isIsoCalendarDate(value) ? new Date(`${value}T00:00:00.000Z`) : null;
}

export function gameEventKey(row: LumeGameStagedRow, identityKey: string, oncePerRoundActivities: string[]) {
  if (row.entryType === "opening_balance") {
    return row.openingYear ? `opening:${identityKey}:${row.openingYear}` : null;
  }
  const activity = normalizeGameActivity(row.activity);
  if (row.entryType === "official_aggregate") {
    return isIsoCalendarDate(row.date) ? `aggregate:${identityKey}:${row.date}:${activity}` : null;
  }
  if (oncePerRoundActivities.some((item) => normalizeGameActivity(item) === activity)) {
    return row.roundKey ? `round:${identityKey}:${activity}:${normalizeGameText(row.roundKey)}` : null;
  }
  if (!isIsoCalendarDate(row.date)) return null;
  return `activity:${identityKey}:${row.date}:${activity}`;
}

type ReconcileOptions = {
  rows: LumeGameStagedRow[];
  participants: Participant[];
  entries: GameEntry[];
  importRecords: ImportRecord[];
  mappings: LumeGameImportMapping[];
  decisions: LumeGameImportDecision[];
  oncePerRoundActivities: string[];
};

export function reconcileGameImport(options: ReconcileOptions): {
  rows: GameImportPreviewRow[];
  summary: GameImportSummary;
} {
  const { rows, participants, entries, importRecords, mappings, decisions, oncePerRoundActivities } = options;
  const mappingByRow = new Map(mappings.map((mapping) => [mapping.rowKey, mapping.participantId]));
  const decisionByRow = new Map(decisions.map((decision) => [decision.rowKey, decision]));
  const participantById = new Map(participants.map((person) => [person.id, person]));
  const rowsByComparisonKey = new Map<string, number[]>();
  const rowsByEventKey = new Map<string, number[]>();
  const result: GameImportPreviewRow[] = rows.map((row, index) => {
    const participantId = mappingByRow.get(row.key) ?? null;
    const exactOptions = participants.filter((person) => normalizeGameText(person.name) === normalizeGameText(row.participantName));
    const mappedPerson = participantId ? participantById.get(participantId) : undefined;
    const decision = decisionByRow.get(row.key);
    const legacyName = decision?.action === "accept_legacy"
      ? decision.leaderboardName?.trim() || row.participantName.trim()
      : "";
    const identityKey = mappedPerson ? mappedPerson.id : legacyName ? `legacy:${normalizeGameText(legacyName)}` : null;
    const leaderboardName = mappedPerson
      ? decision?.leaderboardName?.trim() || mappedPerson.name
      : legacyName || null;
    const normalizedActivity = normalizeGameActivity(row.activity);
    const roundLimited = oncePerRoundActivities.some((activity) => normalizeGameActivity(activity) === normalizedActivity);
    let status: GameImportPreviewRow["status"] = "new";
    let note = "";

    if (decision?.action === "pending") {
      status = "pending";
      note = decision.reason?.trim() || "Mantido pendente para conferência.";
    } else if (!row.participantName.trim()) {
      status = "unlinked";
      note = "Informe o participante e confirme o vínculo com um cadastro existente.";
    } else if (!mappedPerson && !legacyName) {
      status = "unlinked";
      note = exactOptions.length > 1
        ? "Há cadastros homônimos; escolha o participante correto para esta linha."
        : exactOptions.length === 1
          ? "Confirme se o nome corresponde ao cadastro sugerido."
          : "Este nome ainda não está vinculado a um cadastro.";
    } else if (!row.activity.trim()) {
      status = "invalid";
      note = "A atividade está vazia.";
    } else if (row.points === null || !Number.isInteger(row.points) || row.points < 0) {
      status = "pending";
      note = "Pontos ausentes ou inválidos; confira a origem antes de aplicar.";
    } else if (row.entryType === "opening_balance" && (!row.openingYear || !Number.isInteger(row.openingYear))) {
      status = "pending";
      note = "Informe o ano do saldo de abertura antes de aplicar.";
    } else if (row.entryType !== "opening_balance" && !isIsoCalendarDate(row.date)) {
      status = "pending";
      note = row.date ? "Data inválida; confira a origem antes de aplicar." : "Lançamento sem data de competência permanece pendente.";
    } else if (roundLimited && !row.roundKey?.trim()) {
      status = "pending";
      note = "A regra de uma vez por rodada exige a coluna Rodada.";
    }

    const eventKey = identityKey && status !== "unlinked" && status !== "invalid" && status !== "pending"
      ? gameEventKey(row, identityKey, oncePerRoundActivities)
      : null;
    const comparisonKey = identityKey
      ? row.entryType === "opening_balance"
        ? `opening:${identityKey}:${row.openingYear}`
        : row.reference?.trim()
          ? `reference:${identityKey}:${normalizeGameText(row.reference)}`
          : eventKey
      : null;
    if (comparisonKey && status === "new") {
      const group = rowsByComparisonKey.get(comparisonKey) ?? [];
      group.push(index);
      rowsByComparisonKey.set(comparisonKey, group);
      if (eventKey) {
        const eventGroup = rowsByEventKey.get(eventKey) ?? [];
        eventGroup.push(index);
        rowsByEventKey.set(eventKey, eventGroup);
      }
    }

    const mappedOption: GameImportParticipantOption | null = mappedPerson ? {
      id: mappedPerson.id,
      name: mappedPerson.name,
      productId: mappedPerson.productId,
      status: mappedPerson.status,
    } : null;
    const firstExact = exactOptions.length === 1 ? exactOptions[0] : null;
    const view: GameImportPreviewRow = {
      key: row.key,
      source: row.source,
      sourceFile: row.sourceFile,
      rowNumber: row.rowNumber,
      date: asUtcDate(row.date),
      participantName: row.participantName,
      participantId: mappedOption?.id ?? null,
      suggestedParticipantId: firstExact?.id ?? null,
      leaderboardName,
      activity: row.activity,
      points: row.points,
      reference: row.reference,
      mention: row.mention,
      roundKey: row.roundKey,
      entryType: row.entryType,
      openingYear: row.openingYear,
      status,
      note,
      participantOptions: exactOptions.map((person) => ({
        id: person.id,
        name: person.name,
        productId: person.productId,
        status: person.status,
      })),
      existingEntryId: decision?.existingEntryId ?? null,
      existingDate: null,
      existingPoints: null,
      existingOptions: [],
      approvedPoints: decision?.acceptedPoints ?? null,
      approvedDate: decision?.acceptedDate ? asUtcDate(decision.acceptedDate) : null,
      decision: decision?.action ?? "pending",
    };
    if (decision?.action === "ignore_duplicate") {
      view.status = "duplicate";
      view.note = decision.reason?.trim() || "Ignorado pela Gestão; nenhum ponto será reaplicado.";
    } else if (decision?.action === "accept_new" && view.status === "new") {
      view.note = "Novo lançamento validado para inclusão.";
    } else if (decision?.action === "accept_legacy" && view.status === "new") {
      view.note = `O placar manterá o nome legado “${leaderboardName}”, sem vínculo com conta.`;
    } else if (decision?.action === "correct_existing") {
      view.status = "conflict";
      view.note = decision.reason?.trim() || "Correção documentada para o lançamento relacionado.";
    }
    return view;
  });

  const parents = rows.map((_, index) => index);
  const findRoot = (index: number): number => parents[index] === index ? index : (parents[index] = findRoot(parents[index]!));
  const join = (a: number, b: number) => {
    const rootA = findRoot(a), rootB = findRoot(b);
    if (rootA !== rootB) parents[rootB] = rootA;
  };
  for (const indexes of [...rowsByComparisonKey.values(), ...rowsByEventKey.values()]) {
    for (let index = 1; index < indexes.length; index += 1) join(indexes[0]!, indexes[index]!);
  }
  const mergedGroups = new Map<number, number[]>();
  for (const index of [...rowsByComparisonKey.values(), ...rowsByEventKey.values()].flat()) {
    const root = findRoot(index);
    const group = mergedGroups.get(root) ?? [];
    if (!group.includes(index)) group.push(index);
    mergedGroups.set(root, group);
  }

  for (const indexes of mergedGroups.values()) {
    const matching = indexes.map((index) => ({ index, row: rows[index]! }));
    const same = matching.every(({ row }) => {
      const first = matching[0]!.row;
      return normalizeGameActivity(row.activity) === normalizeGameActivity(first.activity) &&
        row.date === first.date && row.points === first.points && row.entryType === first.entryType &&
        row.openingYear === first.openingYear &&
        normalizeGameText(row.roundKey ?? "") === normalizeGameText(first.roundKey ?? "");
    });
    const firstView = result[indexes[0]!]!;
    const personId = firstView.participantId;
    const identityName = firstView.leaderboardName ?? matching[0]!.row.participantName;
    const identityKey = personId ?? `legacy:${normalizeGameText(identityName)}`;
    const lookupKey = gameEventKey(matching[0]!.row, identityKey, oncePerRoundActivities);
    const lookupKeys = new Set([
      lookupKey,
      personId && matching[0]!.row.entryType === "opening_balance" ? `opening:${personId}` : null,
    ].filter((key): key is string => Boolean(key)));
    const referencedEntryIds = new Set(matching
      .filter(({ row }) => row.reference?.trim())
      .flatMap(({ row }) => importRecords
        .filter((record) => record.participantId === personId &&
          (personId !== null || normalizeGameText(record.participantName) === normalizeGameText(row.participantName)) &&
          normalizeGameText(record.reference ?? "") === normalizeGameText(row.reference ?? "") &&
          record.relatedEntryId)
        .map((record) => record.relatedEntryId!)));
    const historicalReferenceMatch = matching.some(({ row }) => row.reference?.trim() && importRecords.some((record) =>
      record.participantId === personId &&
      (personId !== null || normalizeGameText(record.participantName) === normalizeGameText(row.participantName)) &&
      normalizeGameText(record.reference ?? "") === normalizeGameText(row.reference ?? "") &&
      normalizeGameActivity(record.activity) === normalizeGameActivity(row.activity) &&
      ((record.rawDate === row.date && record.points === row.points) ||
        (record.acceptedDate === row.date && record.acceptedPoints === row.points)),
    ));
    const storedMatches = entries.filter((entry) => {
      const sameIdentity = personId
        ? entry.participantId === personId
        : entry.participantId === null && normalizeGameText(entry.leaderboardName ?? "") === normalizeGameText(identityName);
      if (!sameIdentity || entry.status !== "validated") return false;
      if (entry.entryType === "adjustment") return false;
      if (referencedEntryIds.has(entry.id) || (entry.eventKey && lookupKeys.has(entry.eventKey))) return true;
      return !entry.eventKey &&
        entry.entryType === matching[0]!.row.entryType &&
        normalizeGameActivity(entry.action) === normalizeGameActivity(matching[0]!.row.activity) &&
        entry.effectiveDate === (matching[0]!.row.entryType === "opening_balance" ? null : matching[0]!.row.date) &&
        (matching[0]!.row.entryType !== "opening_balance" || entry.openingYear === matching[0]!.row.openingYear);
    });
    const existingOptions = storedMatches.map((entry) => ({
      id: entry.id,
      date: asUtcDate(entry.effectiveDate),
      points: entry.points,
      activity: entry.action,
      origin: entry.origin,
    }));
    const importedDisagree = !same;
    const existingDisagree = storedMatches.length > 0 && (
      storedMatches.length > 1 ||
      storedMatches.some((entry) => entry.points !== matching[0]!.row.points ||
        normalizeGameActivity(entry.action) !== normalizeGameActivity(matching[0]!.row.activity) ||
        entry.effectiveDate !== (matching[0]!.row.entryType === "opening_balance" ? null : matching[0]!.row.date) ||
        (matching[0]!.row.entryType === "opening_balance" && entry.openingYear !== matching[0]!.row.openingYear))
    );
    if (importedDisagree || existingDisagree) {
      for (const index of indexes) {
        const view = result[index]!;
        view.status = "conflict";
        view.note = importedDisagree
          ? "As origens divergem em atividade, data ou pontos. Confira antes de decidir."
          : "Há lançamento relacionado com data ou pontos diferentes. O ajuste exige conferência.";
        view.existingOptions = existingOptions;
        if (storedMatches.length === 1) {
          view.existingEntryId = storedMatches[0]!.id;
          view.existingDate = asUtcDate(storedMatches[0]!.effectiveDate);
          view.existingPoints = storedMatches[0]!.points;
        }
      }
      continue;
    }
    if (storedMatches.length && historicalReferenceMatch) {
      for (const index of indexes) {
        const view = result[index]!;
        view.status = "duplicate";
        view.note = "Esta referência já foi importada e validada.";
        view.existingOptions = existingOptions;
        if (storedMatches.length === 1) {
          view.existingEntryId = storedMatches[0]!.id;
          view.existingDate = asUtcDate(storedMatches[0]!.effectiveDate);
          view.existingPoints = storedMatches[0]!.points;
        }
      }
      continue;
    }
    if (storedMatches.length) {
      for (const index of indexes) {
        const view = result[index]!;
        view.status = "duplicate";
        view.note = "Este participante, atividade e período já constam no ledger validado.";
        view.existingOptions = existingOptions;
        if (storedMatches.length === 1) {
          view.existingEntryId = storedMatches[0]!.id;
          view.existingDate = asUtcDate(storedMatches[0]!.effectiveDate);
          view.existingPoints = storedMatches[0]!.points;
        }
      }
      continue;
    }
    if (indexes.length > 1) {
      const preferred = [...indexes].sort((a, b) => (rows[a]!.source === "official" ? 0 : 1) - (rows[b]!.source === "official" ? 0 : 1))[0]!;
      for (const index of indexes) {
        const view = result[index]!;
        if (index === preferred) {
          view.status = "new";
          view.note = "Uma ocorrência será considerada; origens coincidentes não somam pontos duas vezes.";
        } else {
          view.status = "duplicate";
          view.note = "Duplicata da mesma atividade nas origens carregadas.";
        }
      }
    }
  }

  const normalizedRows = result.map((view) => {
    const decision = decisionByRow.get(view.key);
    if (decision?.action === "pending") return { ...view, status: "pending" as const };
    if (decision?.action === "ignore_duplicate") return { ...view, status: "duplicate" as const };
    if (decision?.action === "accept_new" && view.status === "conflict" &&
      !view.existingEntryId && !(view.existingOptions?.length)) {
      return { ...view, status: "new" as const, note: "Divergência revisada; esta linha foi validada como novo lançamento." };
    }
    return view;
  });
  const totals = new Map<string, { participantId: string | null; participantName: string; newRows: number; points: number; pendingRows: number }>();
  for (const row of normalizedRows) {
    const decision = decisionByRow.get(row.key);
    const key = row.participantId ?? `name:${normalizeGameText(row.leaderboardName ?? row.participantName)}`;
    const total = totals.get(key) ?? {
      participantId: row.participantId ?? null,
      participantName: row.leaderboardName ?? row.participantName,
      newRows: 0,
      points: 0,
      pendingRows: 0,
    };
    if (row.status === "new") {
      const decision = decisionByRow.get(row.key);
      if (decision?.action !== "pending") {
        total.newRows += 1;
        total.points += decision?.action === "correct_existing" && decision.acceptedPoints !== null && decision.acceptedPoints !== undefined
          ? decision.acceptedPoints - (row.existingPoints ?? 0)
          : decision?.action === "accept_new" && decision.acceptedPoints !== null && decision.acceptedPoints !== undefined
            ? decision.acceptedPoints
            : row.points ?? 0;
      }
    } else if (["pending", "invalid", "unlinked", "conflict"].includes(row.status)) {
      total.pendingRows += 1;
      if (decision?.action === "correct_existing" && decision.acceptedPoints !== null && decision.acceptedPoints !== undefined) {
        total.points += decision.acceptedPoints - (row.existingPoints ?? 0);
      }
    }
    totals.set(key, total);
  }
  const summary: GameImportSummary = {
    totalRows: normalizedRows.length,
    newRows: normalizedRows.filter((row) => row.status === "new").length,
    duplicates: normalizedRows.filter((row) => row.status === "duplicate").length,
    conflicts: normalizedRows.filter((row) => row.status === "conflict").length,
    unlinked: normalizedRows.filter((row) => row.status === "unlinked").length,
    pending: normalizedRows.filter((row) => row.status === "pending").length,
    invalid: normalizedRows.filter((row) => row.status === "invalid").length,
    pointsToApply: [...totals.values()].reduce((sum, value) => sum + value.points, 0),
    byParticipant: [...totals.values()].sort((a, b) => a.participantName.localeCompare(b.participantName, "pt-BR")),
  };
  return { rows: normalizedRows, summary };
}
