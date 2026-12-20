import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Router } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  lumeWelcomeTestResults as testResults,
  lumeParticipants as participants,
  lumeSettings as settings,
  lumeUsers as users,
  lumeWelcomeMentors as mentors,
  lumeWelcomeProfiles as profiles,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { ensureParticipantStarterBoard } from "../lib/lume-board-data";
import { audit } from "../lib/lume-data";
import { approveNow } from "../lib/lume-approval";
import { WELCOME_TEST_DEFAULTS, WELCOME_TEST_IMAGE_MAX_BYTES, WELCOME_TEST_IMAGE_TYPES } from "../lib/lume-welcome-config";
import { ObjectStorageService } from "../lib/objectStorage";
import { matchesFileSignature } from "../lib/file-signature";

const router = Router();
const storage = new ObjectStorageService();
/** Everyone arrives as Jornada de Ascensão; the team adjusts the plan when reviewing. Access is never granted here. */
const DEFAULT_PRODUCT_ID = "jornada";

function profileDto(row: typeof profiles.$inferSelect) {
  return {
    id: row.id,
    userId: row.userId,
    participantId: row.participantId,
    name: row.name,
    preferredName: row.preferredName,
    age: row.age,
    profession: row.profession,
    identityField: row.identityField,
    phone: row.phone,
    reportedProductId: row.reportedProductId,
    planUnsure: row.planUnsure,
    reviewedProductId: row.reviewedProductId,
    planReviewedAt: row.planReviewedAt,
    invitedByType: row.invitedByType,
    invitedByMentorId: row.invitedByMentorId,
    invitedByMentorName: row.invitedByMentorName,
    source: row.source,
    sourceDetails: row.sourceDetails,
    referrerName: row.referrerName,
    currentStep: row.currentStep,
    bigFiveCompletedAt: row.bigFiveCompletedAt,
    predominanceCompletedAt: row.predominanceCompletedAt,
    completedAt: row.completedAt,
    linkedAt: row.linkedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mentorDto(row: typeof mentors.$inferSelect) {
  return { id: row.id, name: row.name, photoUrl: row.photoUrl, active: row.active };
}

function resultDto(row: typeof testResults.$inferSelect | undefined) {
  if (!row?.ready || !row.objectPath || !row.uploadedAt || !row.contentType || !row.name || !row.size) return null;
  return {
    id: row.id,
    testKey: row.testKey,
    name: row.name,
    size: row.size,
    contentType: row.contentType,
    uploadedAt: row.uploadedAt.toISOString(),
    downloadUrl: `/api/lume/welcome/results/${encodeURIComponent(row.id)}`,
  };
}

async function getTestResults(scope: string, profileId: string) {
  const rows = await db.select().from(testResults).where(and(
    eq(testResults.scope, scope),
    eq(testResults.profileId, profileId),
    eq(testResults.ready, true),
  ));
  const byKey = new Map(rows.map((row) => [row.testKey, resultDto(row)]));
  return {
    bigFiveResult: byKey.get("big-five") ?? null,
    predominanceResult: byKey.get("predominance") ?? null,
  };
}

async function getSettings(scope: string) {
  const [row] = await db.select().from(settings).where(eq(settings.scope, scope)).limit(1);
  if (!row) throw new HttpError(500, "As configurações da jornada estão indisponíveis.");
  return row;
}

async function welcomeResponse(
  c: ReturnType<typeof context>,
  profile: typeof profiles.$inferSelect | null,
) {
  const [configuration, mentorRows, results] = await Promise.all([
    getSettings(c.scope),
    db.select().from(mentors)
      .where(and(eq(mentors.scope, c.scope), ...(c.role === "admin" ? [] : [eq(mentors.active, true)])))
      .orderBy(asc(mentors.name)),
    profile ? getTestResults(c.scope, profile.id) : Promise.resolve({ bigFiveResult: null, predominanceResult: null }),
  ]);
  return V.GetWelcomeResponse.parse({
    required: Boolean(profile && !profile.completedAt),
    profile: profile ? profileDto(profile) : null,
    bigFive: {
      url: configuration.bigFiveUrl || WELCOME_TEST_DEFAULTS.bigFive.url,
      instructions: configuration.bigFiveInstructions || configuration.externalTestInstructions || WELCOME_TEST_DEFAULTS.bigFive.instructions,
      exampleImageUrl: configuration.bigFiveExampleImageUrl,
      completedAt: profile?.bigFiveCompletedAt ?? null,
    },
    predominance: {
      url: configuration.predominanceUrl || WELCOME_TEST_DEFAULTS.predominance.url,
      instructions: configuration.predominanceInstructions || configuration.externalTestInstructions || WELCOME_TEST_DEFAULTS.predominance.instructions,
      exampleImageUrl: configuration.predominanceExampleImageUrl,
      completedAt: profile?.predominanceCompletedAt ?? null,
    },
    ...results,
    mentors: mentorRows.map(mentorDto),
  });
}

async function currentProfile(userId: string, scope: string) {
  const [row] = await db.select().from(profiles)
    .where(and(eq(profiles.scope, scope), eq(profiles.userId, userId))).limit(1);
  return row ?? null;
}

async function ensureWelcomeProfile(c: ReturnType<typeof context>) {
  if (c.demo || c.role !== "participant" || c.boardGuest) {
    throw new HttpError(403, "Este fluxo é destinado a uma conta de iluminado.");
  }
  let profile = await currentProfile(c.userId, c.scope);
  if (!profile && c.workspaceRole) {
    throw new HttpError(403, "Este fluxo não está ativo para uma conta de equipe.");
  }
  if (!profile && !c.participantId) {
    await db.insert(profiles).values({
      id: randomUUID(),
      scope: c.scope,
      userId: c.userId,
      participantId: null,
      name: c.name,
      reportedProductId: DEFAULT_PRODUCT_ID,
    }).onConflictDoNothing();
    profile = await currentProfile(c.userId, c.scope);
  }
  if (!profile) throw new HttpError(404, "O fluxo de boas-vindas não está ativo para esta conta.");
  return profile;
}

function validateHttpsUrl(value: string) {
  if (!value) return;
  try {
    if (new URL(value).protocol !== "https:") throw new Error();
  } catch {
    throw new HttpError(400, "Use um endereço HTTPS válido ou deixe o campo vazio.");
  }
}

router.get("/welcome", async (_req, res): Promise<void> => {
  const c = context(res);
  let profile: typeof profiles.$inferSelect | null = null;
  if (!c.demo && c.role === "participant" && !c.boardGuest) {
    profile = await currentProfile(c.userId, c.scope);
    if (!profile && c.welcomeEligible && !c.workspaceRole) {
      await db.insert(profiles).values({
        id: randomUUID(), scope: c.scope, userId: c.userId, participantId: c.participantId, name: c.name,
        reportedProductId: DEFAULT_PRODUCT_ID,
      }).onConflictDoNothing();
      profile = await currentProfile(c.userId, c.scope);
    }
  }
  res.json(await welcomeResponse(c, profile));
});

router.patch("/welcome", async (req, res): Promise<void> => {
  const c = context(res);
  const data = V.UpdateWelcomeBody.parse(req.body);
  if (!Object.keys(data).length) throw new HttpError(400, "Informe ao menos uma resposta para salvar.");
  const profile = await ensureWelcomeProfile(c);
  const update: Partial<typeof profiles.$inferInsert> = { ...data, updatedAt: new Date() };

  if (data.planUnsure === true) update.reportedProductId = null;
  if (data.reportedProductId) update.planUnsure = false;
  if (data.planUnsure !== undefined || data.reportedProductId !== undefined) {
    update.reviewedProductId = null;
    update.planReviewedAt = null;
    update.planReviewedBy = null;
  }
  const nextInvitedBy = data.invitedByType ?? profile.invitedByType;
  const nextMentorId = data.invitedByMentorId ?? profile.invitedByMentorId;
  if (nextInvitedBy !== "mentor") {
    update.invitedByMentorId = null;
    update.invitedByMentorName = null;
  } else if (nextMentorId) {
    const [mentor] = await db.select().from(mentors).where(and(
      eq(mentors.scope, c.scope),
      eq(mentors.id, nextMentorId),
    )).limit(1);
    if (!mentor) throw new HttpError(400, "Esse mentor não está no diretório da LUME.");
    update.invitedByMentorId = mentor.id;
    update.invitedByMentorName = mentor.name;
  }
  const [saved] = await db.update(profiles).set(update).where(and(
    eq(profiles.scope, c.scope),
    eq(profiles.userId, c.userId),
  )).returning();
  if (!saved) throw new HttpError(404, "Cadastro de boas-vindas não encontrado.");
  res.json(await welcomeResponse(c, saved));
});

router.post("/welcome/complete", async (_req, res): Promise<void> => {
  const c = context(res);
  const profile = await ensureWelcomeProfile(c);
  if (!profile.name.trim() || profile.age == null || !profile.profession.trim() ||
      !profile.identityField || !profile.phone.trim() ||
      !profile.invitedByType ||
      (profile.invitedByType === "mentor" && !profile.invitedByMentorId) ||
      !profile.source ||
      (profile.source === "other" && !profile.sourceDetails.trim())) {
    throw new HttpError(400, "Revise os campos obrigatórios antes de finalizar.");
  }
  const results = await getTestResults(c.scope, profile.id);
  if (!results.bigFiveResult || !results.predominanceResult ||
      !profile.bigFiveCompletedAt || !profile.predominanceCompletedAt) {
    throw new HttpError(400, "Envie as capturas finais do Mindset e do Diagnóstico de propósito antes de concluir.");
  }
  const now = new Date();
  const [saved] = await db.update(profiles).set({
    completedAt: profile.completedAt ?? now,
    // The plan question left the flow: whoever arrives without one is Jornada until the team reviews.
    ...(!profile.reportedProductId && !profile.planUnsure ? { reportedProductId: DEFAULT_PRODUCT_ID } : {}),
    currentStep: 8,
    updatedAt: now,
  }).where(and(eq(profiles.scope, c.scope), eq(profiles.userId, c.userId))).returning();
  res.json(await welcomeResponse(c, saved ?? profile));
});

router.post("/welcome/tests/:testKey/uploads", async (req, res): Promise<void> => {
  const c = context(res);
  const { testKey } = V.RequestWelcomeTestUploadParams.parse(req.params);
  const data = V.RequestWelcomeTestUploadBody.parse(req.body);
  const profile = await ensureWelcomeProfile(c);
  if (!WELCOME_TEST_IMAGE_TYPES.has(data.contentType) || data.size < 1 || data.size > WELCOME_TEST_IMAGE_MAX_BYTES) {
    throw new HttpError(400, "Envie uma imagem PNG, JPEG ou WebP de até 10 MB.");
  }
  const [existing] = await db.select().from(testResults).where(and(
    eq(testResults.scope, c.scope),
    eq(testResults.profileId, profile.id),
    eq(testResults.testKey, testKey),
  )).limit(1);
  if (existing && existing.userId !== c.userId) throw new HttpError(403, "Este resultado pertence a outra conta.");
  const uploadUrl = await storage.getObjectEntityUploadURL();
  const pendingObjectPath = storage.normalizeObjectEntityPath(uploadUrl);
  const name = data.name.replace(/[\r\n\0/\\]/g, "_").trim().slice(0, 180) || "resultado";
  const now = new Date();
  await db.insert(testResults).values({
    id: existing?.id ?? randomUUID(),
    scope: c.scope,
    profileId: profile.id,
    userId: c.userId,
    testKey,
    pendingName: name,
    pendingSize: data.size,
    pendingContentType: data.contentType,
    pendingObjectPath,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: [testResults.scope, testResults.profileId, testResults.testKey],
    set: {
      pendingName: name,
      pendingSize: data.size,
      pendingContentType: data.contentType,
      pendingObjectPath,
      updatedAt: now,
    },
  });
  if (existing?.pendingObjectPath) {
    await storage.getObjectEntityFile(existing.pendingObjectPath)
      .then((file) => file.delete({ ignoreNotFound: true }))
      .catch(() => undefined);
  }
  res.status(201).json(V.RequestWelcomeTestUploadResponse.parse({ uploadUrl }));
});

router.post("/welcome/tests/:testKey/upload/complete", async (req, res): Promise<void> => {
  const c = context(res);
  const { testKey } = V.CompleteWelcomeTestUploadParams.parse(req.params);
  const profile = await ensureWelcomeProfile(c);
  const { saved, previousObjectPath } = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(testResults).where(and(
      eq(testResults.scope, c.scope),
      eq(testResults.profileId, profile.id),
      eq(testResults.userId, c.userId),
      eq(testResults.testKey, testKey),
    )).for("update").limit(1);
    if (!row || row.userId !== c.userId) throw new HttpError(404, "Envio não encontrado.");
    if (!row.pendingObjectPath || !row.pendingSize || !row.pendingContentType || !row.pendingName) {
      if (row.ready) return { saved: row, previousObjectPath: null };
      throw new HttpError(409, "Envie a imagem antes de concluir o upload.");
    }
    const source = await storage.getObjectEntityFile(row.pendingObjectPath);
    const [metadata] = await source.getMetadata();
    if (Number(metadata.size) !== row.pendingSize || metadata.contentType !== row.pendingContentType) {
      throw new HttpError(400, "O tamanho ou tipo da imagem não corresponde ao informado.");
    }
    const pinned = source.bucket.file(source.name, { generation: metadata.generation });
    const [head] = await pinned.download({ start: 0, end: Math.min(row.pendingSize - 1, 511) });
    if (!matchesFileSignature(row.pendingContentType, head)) {
      throw new HttpError(400, "O conteúdo não corresponde a uma imagem PNG, JPEG ou WebP.");
    }
    const sealedName = `${source.name.slice(0, source.name.lastIndexOf("/"))}/sealed-${randomUUID()}`;
    const [sealed] = await pinned.copy(source.bucket.file(sealedName));
    await sealed.setMetadata({ cacheControl: "private, no-store", contentType: row.pendingContentType });
    const objectPath = storage.normalizeObjectEntityPath(`https://storage.googleapis.com/${source.bucket.name}/${sealedName}`);
    const now = new Date();
    const [updated] = await tx.update(testResults).set({
      name: row.pendingName,
      size: row.pendingSize,
      contentType: row.pendingContentType,
      objectPath,
      ready: true,
      uploadedAt: now,
      pendingName: null,
      pendingSize: null,
      pendingContentType: null,
      pendingObjectPath: null,
      updatedAt: now,
    }).where(and(eq(testResults.scope, c.scope), eq(testResults.id, row.id))).returning();
    const field = testKey === "big-five" ? "bigFiveCompletedAt" : "predominanceCompletedAt";
    await tx.update(profiles).set({ [field]: now, updatedAt: now }).where(and(
      eq(profiles.scope, c.scope),
      eq(profiles.id, row.profileId),
      eq(profiles.userId, c.userId),
    ));
    await source.delete({ ignoreNotFound: true }).catch(() => undefined);
    return { saved: updated!, previousObjectPath: row.objectPath };
  });
  if (previousObjectPath && previousObjectPath !== saved.objectPath) {
    await storage.getObjectEntityFile(previousObjectPath)
      .then((file) => file.delete({ ignoreNotFound: true }))
      .catch(() => undefined);
  }
  res.json(V.CompleteWelcomeTestUploadResponse.parse(resultDto(saved)));
});

router.get("/welcome/results/:id", async (req, res): Promise<void> => {
  const c = context(res);
  const { id } = V.DownloadWelcomeTestResultParams.parse(req.params);
  const [row] = await db.select().from(testResults).where(and(
    eq(testResults.scope, c.scope),
    eq(testResults.id, id),
    eq(testResults.ready, true),
  )).limit(1);
  if (!row || (c.role !== "admin" && row.userId !== c.userId)) throw new HttpError(404, "Resultado não encontrado.");
  const object = await storage.getObjectEntityFile(row.objectPath!);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Type", row.contentType);
  res.setHeader("Content-Length", row.size);
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(row.name).replace(/'/g, "%27")}`);
  await pipeline(object.createReadStream(), res);
});

router.post("/welcome/tests/:testKey/complete", async (req, res): Promise<void> => {
  const c = context(res);
  const { testKey } = V.CompleteWelcomeTestParams.parse(req.params);
  const profile = await ensureWelcomeProfile(c);
  const results = await getTestResults(c.scope, profile.id);
  if (!(testKey === "big-five" ? results.bigFiveResult : results.predominanceResult)) {
    throw new HttpError(409, "Envie a captura final deste teste antes de marcá-lo como concluído.");
  }
  const configuration = await getSettings(c.scope);
  const url = testKey === "big-five"
    ? configuration.bigFiveUrl || WELCOME_TEST_DEFAULTS.bigFive.url
    : configuration.predominanceUrl || WELCOME_TEST_DEFAULTS.predominance.url;
  validateHttpsUrl(url);
  const field = testKey === "big-five" ? "bigFiveCompletedAt" : "predominanceCompletedAt";
  const [saved] = await db.update(profiles).set({
    [field]: new Date(),
    updatedAt: new Date(),
  }).where(and(eq(profiles.scope, c.scope), eq(profiles.userId, c.userId))).returning();
  res.json(await welcomeResponse(c, saved ?? profile));
});

router.get("/welcome/submissions", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin");
  const rows = await db.select().from(profiles).where(eq(profiles.scope, c.scope)).orderBy(desc(profiles.createdAt));
  if (!rows.length) {
    res.json(V.ListWelcomeSubmissionsResponse.parse([]));
    return;
  }
  const userIds = rows.map((row) => row.userId);
  const [accounts, people] = await Promise.all([
    db.select().from(users).where(inArray(users.id, userIds)),
    db.select().from(participants).where(eq(participants.scope, c.scope)),
  ]);
  const resultRows = await db.select().from(testResults).where(and(
    eq(testResults.scope, c.scope),
    inArray(testResults.profileId, rows.map((row) => row.id)),
    eq(testResults.ready, true),
  ));
  const resultsByProfile = new Map<string, { bigFiveResult: ReturnType<typeof resultDto>; predominanceResult: ReturnType<typeof resultDto> }>();
  for (const row of resultRows) {
    const current = resultsByProfile.get(row.profileId) ?? { bigFiveResult: null, predominanceResult: null };
    if (row.testKey === "big-five") current.bigFiveResult = resultDto(row);
    if (row.testKey === "predominance") current.predominanceResult = resultDto(row);
    resultsByProfile.set(row.profileId, current);
  }
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const submissions = rows.map((row) => {
    const account = accountById.get(row.userId);
    const email = account?.email ?? "";
    const match = row.participantId
      ? row.participantId
      : people.find((person) => person.email.toLocaleLowerCase("en-US") === email.toLocaleLowerCase("en-US"))?.id ?? null;
    return {
      profile: profileDto(row),
      email,
      accountName: account?.name ?? row.name,
      suggestedParticipantId: match,
      ...(resultsByProfile.get(row.id) ?? { bigFiveResult: null, predominanceResult: null }),
    };
  });
  res.json(V.ListWelcomeSubmissionsResponse.parse(submissions));
});

router.patch("/welcome/submissions/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin");
  const { id } = V.LinkWelcomeSubmissionParams.parse(req.params);
  const { participantId } = V.LinkWelcomeSubmissionBody.parse(req.body);
  const submission = await db.transaction(async (tx) => {
    const [profile] = await tx.select().from(profiles).where(and(
      eq(profiles.scope, c.scope), eq(profiles.id, id),
    )).for("update").limit(1);
    if (!profile) throw new HttpError(404, "Cadastro de boas-vindas não encontrado.");
    const [person] = await tx.select().from(participants).where(and(
      eq(participants.scope, c.scope), eq(participants.id, participantId),
    )).for("update").limit(1);
    if (!person) throw new HttpError(404, "O cadastro de iluminado escolhido não existe.");
    if (profile.participantId && profile.participantId !== person.id) {
      throw new HttpError(409, "Esta conta já está vinculada a outro registro.");
    }
    if (person.ownerId && person.ownerId !== profile.userId) {
      throw new HttpError(409, "Este registro já pertence a outra conta.");
    }
    const otherOwned = await tx.select({ id: participants.id }).from(participants).where(and(
      eq(participants.scope, c.scope),
      eq(participants.ownerId, profile.userId),
    )).limit(1);
    if (otherOwned[0] && otherOwned[0].id !== person.id) {
      throw new HttpError(409, "Esta conta já tem outro registro vinculado.");
    }
    if (!person.ownerId) {
      await tx.update(participants).set({ ownerId: profile.userId, version: sql`${participants.version} + 1` })
        .where(and(eq(participants.scope, c.scope), eq(participants.id, person.id)));
      await ensureParticipantStarterBoard(tx, c.scope, profile.userId);
    }
    const [saved] = await tx.update(profiles).set({
      participantId: person.id,
      linkedAt: profile.linkedAt ?? new Date(),
      linkedBy: c.userId,
      updatedAt: new Date(),
    }).where(and(eq(profiles.scope, c.scope), eq(profiles.id, profile.id))).returning();
    return saved!;
  });
  const [account] = await db.select().from(users).where(eq(users.id, submission.userId)).limit(1);
  const [bigFiveRow, predominanceRow] = await Promise.all([
    db.select().from(testResults).where(and(eq(testResults.scope, c.scope), eq(testResults.profileId, submission.id), eq(testResults.testKey, "big-five"), eq(testResults.ready, true))).limit(1),
    db.select().from(testResults).where(and(eq(testResults.scope, c.scope), eq(testResults.profileId, submission.id), eq(testResults.testKey, "predominance"), eq(testResults.ready, true))).limit(1),
  ]);
  res.json(V.LinkWelcomeSubmissionResponse.parse({
    profile: profileDto(submission),
    email: account?.email ?? "",
    accountName: account?.name ?? submission.name,
    suggestedParticipantId: submission.participantId,
    bigFiveResult: resultDto(bigFiveRow[0]),
    predominanceResult: resultDto(predominanceRow[0]),
  }));
});

router.patch("/welcome/submissions/:id/plan", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin");
  const { id } = V.ReviewWelcomePlanParams.parse(req.params);
  const { reviewedProductId } = V.ReviewWelcomePlanBody.parse(req.body);
  const saved = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(profiles).where(and(
      eq(profiles.scope, c.scope), eq(profiles.id, id),
    )).for("update").limit(1);
    if (!before) throw new HttpError(404, "Cadastro de boas-vindas não encontrado.");
    const now = new Date();
    const [updated] = await tx.update(profiles).set({
      reviewedProductId,
      planReviewedAt: now,
      planReviewedBy: c.userId,
      updatedAt: now,
    }).where(and(eq(profiles.scope, c.scope), eq(profiles.id, id))).returning();
    await audit(tx, c, {
      title: "Plano informado revisado",
      kind: "welcome_plan_review",
      description: "Conferência administrativa registrada; nenhuma matrícula ou acesso foi alterado.",
      participantId: before.participantId,
      visibility: "private",
      previous: { reviewedProductId: before.reviewedProductId, planReviewedAt: before.planReviewedAt },
    });
    return updated!;
  });
  res.json(V.ReviewWelcomePlanResponse.parse(profileDto(saved)));
});

router.post("/welcome/submissions/:id/approve", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin");
  const { id } = V.ApproveWelcomeSubmissionParams.parse(req.params);
  res.json(V.ApproveWelcomeSubmissionResponse.parse(await approveNow(c, { profileId: id })));
});

router.get("/welcome/mentors", async (_req, res): Promise<void> => {
  const c = context(res);
  const rows = await db.select().from(mentors)
    .where(and(eq(mentors.scope, c.scope), ...(c.role === "admin" ? [] : [eq(mentors.active, true)])))
    .orderBy(asc(mentors.name));
  res.json(V.ListWelcomeMentorsResponse.parse(rows.map(mentorDto)));
});

router.post("/welcome/mentors", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin");
  const data = V.CreateWelcomeMentorBody.parse(req.body);
  const name = data.name.trim();
  const photoUrl = data.photoUrl?.trim() ?? "";
  validateHttpsUrl(photoUrl);
  const [duplicate] = await db.select({ id: mentors.id }).from(mentors).where(and(
    eq(mentors.scope, c.scope),
    sql`lower(${mentors.name}) = lower(${name})`,
  )).limit(1);
  if (duplicate) throw new HttpError(409, "Esse mentor já está no diretório.");
  const [row] = await db.insert(mentors).values({
    id: randomUUID(), scope: c.scope, name, photoUrl, active: true, updatedBy: c.userId,
  }).returning();
  res.status(201).json(V.CreateWelcomeMentorResponse.parse(mentorDto(row!)));
});

router.patch("/welcome/mentors/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin");
  const { id } = V.UpdateWelcomeMentorParams.parse(req.params);
  const data = V.UpdateWelcomeMentorBody.parse(req.body);
  if (!Object.keys(data).length) throw new HttpError(400, "Informe uma alteração.");
  const name = data.name?.trim();
  const photoUrl = data.photoUrl?.trim();
  if (photoUrl !== undefined) validateHttpsUrl(photoUrl);
  if (name) {
    const [duplicate] = await db.select({ id: mentors.id }).from(mentors).where(and(
      eq(mentors.scope, c.scope),
      sql`lower(${mentors.name}) = lower(${name})`,
      sql`${mentors.id} <> ${id}`,
    )).limit(1);
    if (duplicate) throw new HttpError(409, "Esse mentor já está no diretório.");
  }
  const [row] = await db.update(mentors).set({
    ...(name !== undefined ? { name } : {}),
    ...(photoUrl !== undefined ? { photoUrl } : {}),
    ...(data.active !== undefined ? { active: data.active } : {}),
    updatedBy: c.userId,
    updatedAt: new Date(),
  }).where(and(eq(mentors.scope, c.scope), eq(mentors.id, id))).returning();
  if (!row) throw new HttpError(404, "Mentor não encontrado.");
  res.json(V.UpdateWelcomeMentorResponse.parse(mentorDto(row)));
});

export default router;
