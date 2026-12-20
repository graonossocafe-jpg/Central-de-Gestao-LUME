import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  db,
  lumeEnrollments,
  lumeParticipants,
  lumeTrialAccounts,
  lumeUsers,
  lumeWelcomeProfiles,
} from "@workspace/db";
import { addCalendarMonths, businessDate } from "./lume-catalog";
import { type Context, HttpError, requireRole } from "./lume-context";
import { ensureParticipantStarterBoard } from "./lume-board-data";
import { audit, catalogFor } from "./lume-data";
import { syncCircleSessionSchedulingTasks } from "./lume-scheduling-tasks";

export type ApprovalResult = { participantId: string; productName: string; enrollmentCreated: boolean; ecosystemEnd: string };

/**
 * One tap from administration: the account becomes an active Iluminado with a current enrollment.
 * Tests, captures and onboarding steps are not required; whatever was already filled stays as it is.
 */
export async function approveNow(c: Context, target: { profileId: string } | { participantId: string }): Promise<ApprovalResult> {
  requireRole(c, "admin");
  const catalog = await catalogFor(c);
  const today = businessDate();
  return db.transaction(async (tx) => {
    let profile: typeof lumeWelcomeProfiles.$inferSelect | undefined;
    let person: typeof lumeParticipants.$inferSelect | undefined;
    if ("profileId" in target) {
      [profile] = await tx.select().from(lumeWelcomeProfiles).where(and(
        eq(lumeWelcomeProfiles.scope, c.scope), eq(lumeWelcomeProfiles.id, target.profileId),
      )).for("update").limit(1);
      if (!profile) throw new HttpError(404, "Cadastro de boas-vindas não encontrado.");
      if (profile.participantId) {
        [person] = await tx.select().from(lumeParticipants).where(and(
          eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, profile.participantId),
        )).for("update").limit(1);
      }
      if (!person) {
        [person] = await tx.select().from(lumeParticipants).where(and(
          eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.ownerId, profile.userId),
        )).for("update").limit(1);
      }
      if (!person) {
        const [account] = await tx.select().from(lumeUsers).where(eq(lumeUsers.id, profile.userId)).limit(1);
        const email = account?.email?.trim().toLowerCase() ?? "";
        if (email) {
          // A record the team already created for this e-mail, still without an account, is the one to use.
          [person] = await tx.select().from(lumeParticipants).where(and(
            eq(lumeParticipants.scope, c.scope),
            sql`lower(${lumeParticipants.email}) = ${email}`,
            isNull(lumeParticipants.ownerId),
          )).for("update").limit(1);
        }
        if (!person) {
          const name = profile.preferredName.trim() || profile.name.trim() || account?.name?.trim() || "Iluminado";
          [person] = await tx.insert(lumeParticipants).values({
            id: randomUUID(), scope: c.scope, ownerId: profile.userId, name,
            email: email || `${profile.userId}@sem-email.invalid`,
            productId: profile.reviewedProductId ?? profile.reportedProductId ?? "jornada",
          }).returning();
        }
      }
    } else {
      [person] = await tx.select().from(lumeParticipants).where(and(
        eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, target.participantId),
      )).for("update").limit(1);
      if (!person) throw new HttpError(404, "Iluminado não encontrado.");
      [profile] = await tx.select().from(lumeWelcomeProfiles).where(and(
        eq(lumeWelcomeProfiles.scope, c.scope),
        person.ownerId
          ? eq(lumeWelcomeProfiles.userId, person.ownerId)
          : eq(lumeWelcomeProfiles.participantId, person.id),
      )).for("update").limit(1);
    }
    if (!person) throw new HttpError(404, "Iluminado não encontrado.");

    const ownerId = person.ownerId ?? profile?.userId ?? null;
    if (profile && person.ownerId && person.ownerId !== profile.userId) {
      throw new HttpError(409, "Este registro já pertence a outra conta.");
    }
    if (ownerId) await ensureParticipantStarterBoard(tx, c.scope, ownerId);

    const productKey = profile?.reviewedProductId ?? profile?.reportedProductId ?? person.productId ?? "jornada";
    const product = catalog.find((item) => item.id === productKey) ?? catalog.find((item) => item.id === "jornada")!;
    const enrollmentsSoFar = await tx.select().from(lumeEnrollments).where(and(
      eq(lumeEnrollments.scope, c.scope), eq(lumeEnrollments.participantId, person.id),
    ));
    const current = enrollmentsSoFar.find((row) => row.ecosystemStart <= today && row.ecosystemEnd >= today);
    let ecosystemEnd = current?.ecosystemEnd ?? "";
    let productName = current?.productName ?? product.name;
    if (!current) {
      ecosystemEnd = addCalendarMonths(today, product.ecosystemMonths);
      const programEnd = product.individualSessions ? addCalendarMonths(today, 12) : null;
      productName = product.name;
      const [created] = await tx.insert(lumeEnrollments).values({
        id: randomUUID(), scope: c.scope, participantId: person.id,
        productId: product.id, productName: product.name, productVersion: product.version, snapshot: product,
        mode: enrollmentsSoFar.length ? "exception" : "initial",
        ecosystemStart: today, ecosystemEnd,
        programStart: programEnd ? today : null, programEnd,
        sessionsTotal: product.individualSessions, extraOnboarding: product.extraOnboarding,
        contractReference: "Aprovação direta", reason: "Aprovado pela administração sem exigir etapas de entrada.",
        requestId: randomUUID(), authorId: c.userId,
      }).returning();
      if (!created) throw new HttpError(500, "Não foi possível registrar a matrícula.");
    }

    await tx.update(lumeParticipants).set({
      status: "active",
      ownerId: ownerId ?? person.ownerId,
      productId: product.id,
      version: sql`${lumeParticipants.version} + 1`,
    }).where(and(eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, person.id)));

    if (profile) {
      const now = new Date();
      await tx.update(lumeWelcomeProfiles).set({
        participantId: person.id,
        linkedAt: profile.linkedAt ?? now,
        linkedBy: profile.linkedBy ?? c.userId,
        reviewedProductId: profile.reviewedProductId ?? product.id,
        planReviewedAt: profile.planReviewedAt ?? now,
        planReviewedBy: profile.planReviewedBy ?? c.userId,
        updatedAt: now,
      }).where(and(eq(lumeWelcomeProfiles.scope, c.scope), eq(lumeWelcomeProfiles.id, profile.id)));
    }

    // An approved person is no longer on the free trial: the access follows the enrollment.
    if (ownerId) {
      await tx.update(lumeTrialAccounts).set({ expiresAt: new Date(`${ecosystemEnd}T23:59:59-03:00`) })
        .where(eq(lumeTrialAccounts.userId, ownerId));
    }

    if (!current) await syncCircleSessionSchedulingTasks(tx, c, person.id);
    await audit(tx, c, {
      title: "Aprovado pela administração",
      kind: "approval",
      participantId: person.id,
      visibility: "private",
      description: current
        ? `Acesso ativado com a matrícula vigente (${productName}).`
        : `${productName} · ${today} a ${ecosystemEnd}. Aprovação direta, sem exigir testes ou etapas de entrada.`,
    });
    return { participantId: person.id, productName, enrollmentCreated: !current, ecosystemEnd };
  });
}
