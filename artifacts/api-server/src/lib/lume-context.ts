import { randomUUID } from "node:crypto";
import { getAuth, clerkClient } from "@clerk/express";
import type { Request, Response, NextFunction } from "express";
import { db, lumeAccessCodes, lumeBoardGuestUsers, lumeBoardInvitations, lumeBoardMemberships, lumeParticipants, lumeUsers, lumeAssignments, lumeWorkspaceAuthorities, lumeWelcomeProfiles, lumeTrialAccounts } from "@workspace/db";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { ensureWorkspace } from "./lume-seed";
import { runWithAiActor } from "./ai/usage";
import { ensureParticipantStarterBoard } from "./lume-board-data";
import { grantInitialAdmin } from "./initial-admin";
import { INITIAL_ADMIN_MARKER, LUME_ROLES, type LumeRole, type RoleClient } from "./lume-role-writes";

export type Role = LumeRole;
export type Context = {
  scope: string;
  userId: string;
  name: string;
  role: Role;
  demo: boolean;
  participantId: string | null;
  assignedIds: string[];
  email?: string;
  boardRoomIds?: string[];
  boardIds?: string[];
  boardGuest?: boolean;
  workspaceRole?: "owner" | "admin" | "member" | null;
  welcomeEligible?: boolean;
  trialStartedAt?: Date | null;
  trialExpiresAt?: Date | null;
  trialExpired?: boolean;
};

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
export const context = (res: Response) => res.locals.lume as Context;
export function requireRole(c: Context, ...roles: Role[]) {
  if (!roles.includes(c.role)) throw new HttpError(403, "Você não tem permissão para esta operação.");
}
export function canSeePerson(c: Context, id: string) {
  return c.role === "admin" || c.role === "operational" || c.participantId === id || (c.role === "mentor" && c.assignedIds.includes(id));
}
export function canSeeShared(c: Context, id: string | null) {
  return id != null && canSeePerson(c, id) && c.role !== "professional";
}

/** Shared by the real context and isolated HTTP integration tests. The caller
 * supplies the userId from Clerk getAuth, never a header/body identity.
 */
export async function resolveLumeIdentity(userId: string, options?: { client: RoleClient; initialAdminEmail: string | undefined }) {
  const client = options ? options.client : clerkClient;
  const configuredEmail = options ? options.initialAdminEmail : process.env.LUME_INITIAL_ADMIN_EMAIL;
  // Every request reads current provider state, never cached token role claims.
  // A processed identity cannot bootstrap again, so normal reads need no DB
  // write lock. Only an unprocessed candidate enters the locked grant path.
  const current = await client.users.getUser(userId);
  const user = current.privateMetadata[INITIAL_ADMIN_MARKER] === true
    ? current
    : await grantInitialAdmin(client, current, configuredEmail ?? "");
  const metadataRole = user.publicMetadata?.role as Role;
  const role: Role = LUME_ROLES.includes(metadataRole) ? metadataRole : "participant";
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Iluminado";
  const primaryEmail = user.emailAddresses.find(e => e.id === user.primaryEmailAddressId);
  const publicTrialSignup = user.privateMetadata?.lumePublicTrialSignup === true;
  if (!primaryEmail || (primaryEmail.verification?.status !== "verified" && !publicTrialSignup)) {
    throw new HttpError(403, "Confirme seu e-mail antes de continuar.");
  }
  return {
    role, name, email: primaryEmail.emailAddress.toLowerCase(),
    initialAdminGranted: user.privateMetadata[INITIAL_ADMIN_MARKER] === true,
    publicTrialSignup,
  };
}

export function requireActiveTrial(req: Request, res: Response, next: NextFunction) {
  const c = context(res);
  if (c.trialExpired && !(req.method === "GET" && req.path === "/me")) {
    next(new HttpError(403, "Seu teste grátis terminou."));
    return;
  }
  next();
}

export async function lumeContext(req: Request, res: Response, next: NextFunction) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.get("x-lume-demo") === "true") {
      let id = req.signedCookies?.lume_demo;
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) {
        id = randomUUID();
        res.cookie("lume_demo", id, { signed: true, httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: 7 * 86400000, path: "/" });
      }
      const scope = `demo:${id}`;
      await ensureWorkspace(scope, true);
      res.locals.lume = { scope, userId: `demo-user:${id}`, name: "Gean", role: "admin", demo: true, participantId: null, assignedIds: [], boardRoomIds: [], boardIds: [], boardGuest: false, workspaceRole: null } satisfies Context;
    } else {
      const { userId } = getAuth(req);
      if (!userId) throw new HttpError(401, "Entre na sua conta para continuar.");
      const { role: providerRole, name, email, initialAdminGranted, publicTrialSignup } = await resolveLumeIdentity(userId);
      const [trialAccount] = await db.select().from(lumeTrialAccounts).where(and(
        eq(lumeTrialAccounts.scope, "live"),
        eq(lumeTrialAccounts.userId, userId),
      )).limit(1);
      if (publicTrialSignup && !trialAccount) {
        throw new HttpError(403, "Esta sessão de teste não está ativa.");
      }
      const [knownUser] = await db.select({ id: lumeUsers.id, welcomeEligible: lumeUsers.welcomeEligible }).from(lumeUsers).where(eq(lumeUsers.id, userId)).limit(1);
      await db.insert(lumeUsers).values({
        id: userId, name, email, welcomeEligible: !knownUser && providerRole === "participant",
      }).onConflictDoUpdate({ target: lumeUsers.id, set: { name, email } });
      const configuredOwnerEmail = process.env.LUME_INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
      if (initialAdminGranted && providerRole === "admin" && configuredOwnerEmail && email === configuredOwnerEmail) {
        await db.insert(lumeWorkspaceAuthorities).values({
          id: randomUUID(), scope: "live", userId, role: "owner", grantedBy: userId,
        }).onConflictDoNothing();
      }
      const [authority] = await db.select().from(lumeWorkspaceAuthorities).where(and(
        eq(lumeWorkspaceAuthorities.scope, "live"),
        eq(lumeWorkspaceAuthorities.userId, userId),
        isNull(lumeWorkspaceAuthorities.revokedAt),
      )).limit(1);
      // App-wide administrator access is granted only by a persisted workspace
      // authority. A stale Clerk role alone cannot survive a revoked grant.
      const role: Role = authority ? "admin" : providerRole === "admin" ? "participant" : providerRole;
      await ensureWorkspace("live", false, role !== "participant");
      const [pendingInvitation] = await db.select({ id: lumeBoardInvitations.id }).from(lumeBoardInvitations).where(and(
        eq(lumeBoardInvitations.scope, "live"),
        eq(lumeBoardInvitations.email, email),
        isNull(lumeBoardInvitations.acceptedAt),
        isNull(lumeBoardInvitations.revokedAt),
        gt(lumeBoardInvitations.expiresAt, new Date()),
      )).limit(1);
      const preparedCodeHash = req.signedCookies?.lume_invitation_code;
      const [pendingCode] = typeof preparedCodeHash === "string" ? await db.select({ id: lumeAccessCodes.id }).from(lumeAccessCodes).where(and(
        eq(lumeAccessCodes.scope, "live"),
        eq(lumeAccessCodes.codeHash, preparedCodeHash),
        isNull(lumeAccessCodes.redeemedAt),
        isNull(lumeAccessCodes.revokedAt),
        gt(lumeAccessCodes.expiresAt, new Date()),
      )).limit(1) : [];
      const memberships = await db.select().from(lumeBoardMemberships).where(and(
        eq(lumeBoardMemberships.scope, "live"),
        eq(lumeBoardMemberships.userId, userId),
      ));
      const [guestUser] = await db.select({ id: lumeBoardGuestUsers.id }).from(lumeBoardGuestUsers).where(and(
        eq(lumeBoardGuestUsers.scope, "live"),
        eq(lumeBoardGuestUsers.userId, userId),
      )).limit(1);
      let person: typeof lumeParticipants.$inferSelect | undefined = (await db.select().from(lumeParticipants)
        .where(and(eq(lumeParticipants.scope, "live"), eq(lumeParticipants.ownerId, userId))))[0];
       const boardGuest = Boolean(guestUser) || (!person && (
         Boolean(pendingInvitation || pendingCode) || memberships.some((membership) => membership.memberType === "guest")
       ));
      if (!person && role === "participant" && !boardGuest) {
        // Do not attach an existing profile by email alone. The onboarding review
        // lets administration link the account explicitly without blocking signup.
        const [existing] = await db.select().from(lumeParticipants).where(and(eq(lumeParticipants.scope, "live"), sql`lower(${lumeParticipants.email}) = ${email}`));
        if (!existing) {
          person = await db.transaction(async (tx) => {
            await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`participant-profile:${userId}`}))`);
            const [alreadyOwned] = await tx.select().from(lumeParticipants).where(and(
              eq(lumeParticipants.scope, "live"),
              eq(lumeParticipants.ownerId, userId),
            )).limit(1);
            if (alreadyOwned) return alreadyOwned;
            const [emailMatch] = await tx.select({ id: lumeParticipants.id }).from(lumeParticipants)
              .where(and(eq(lumeParticipants.scope, "live"), sql`lower(${lumeParticipants.email}) = ${email}`))
              .limit(1);
            if (emailMatch) return undefined;
            const [created] = await tx.insert(lumeParticipants).values({
              id: randomUUID(), scope: "live", ownerId: userId, name, email,
            }).onConflictDoNothing().returning();
            if (!created) return undefined;
            await ensureParticipantStarterBoard(tx, "live", userId);
            return created;
          });
        }
      }
      const hasWorkspaceMembership = Boolean(boardGuest || memberships.length || authority);
      let welcomeEligible = Boolean(knownUser?.welcomeEligible || (!knownUser && providerRole === "participant") ||
        (role === "participant" && !boardGuest && !person));
      const [existingWelcomeProfile] = await db.select({ id: lumeWelcomeProfiles.id }).from(lumeWelcomeProfiles)
        .where(and(eq(lumeWelcomeProfiles.scope, "live"), eq(lumeWelcomeProfiles.userId, userId))).limit(1);
      if (hasWorkspaceMembership && !existingWelcomeProfile) {
        welcomeEligible = false;
        await db.update(lumeUsers).set({ welcomeEligible: false }).where(eq(lumeUsers.id, userId));
      }
      if (welcomeEligible && role === "participant" && !hasWorkspaceMembership) {
        await db.insert(lumeWelcomeProfiles).values({
          id: randomUUID(), scope: "live", userId, participantId: person?.id ?? null, name,
        }).onConflictDoNothing();
      }
      const assignments = await db.select().from(lumeAssignments).where(and(eq(lumeAssignments.scope, "live"), eq(lumeAssignments.userId, userId), isNull(lumeAssignments.revokedAt)));
      res.locals.lume = {
        scope: "live", userId, name, email, role, demo: false, participantId: person?.id ?? null,
        assignedIds: assignments.filter((a) => a.kind === "mentor").map((a) => a.participantId),
        boardRoomIds: memberships.flatMap((membership) => membership.roomId ? [membership.roomId] : []),
        boardIds: memberships.flatMap((membership) => membership.boardId ? [membership.boardId] : []),
        boardGuest,
        welcomeEligible,
        trialStartedAt: trialAccount?.startedAt ?? null,
        trialExpiresAt: trialAccount?.expiresAt ?? null,
        trialExpired: Boolean(trialAccount && trialAccount.expiresAt.getTime() <= Date.now()),
        workspaceRole: (authority?.role as "owner" | "admin" | undefined) ??
          (boardGuest || memberships.length ? "member" : null),
      } satisfies Context;
    }
    const actor = res.locals.lume as Context;
    // AI calls made while serving this request are counted for this account (hashed).
    runWithAiActor({ scope: actor.scope, userId: actor.userId }, () => next());
  } catch (error) { next(error); }
}
