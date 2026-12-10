import { randomUUID } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { and, eq, sql } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import { db, lumeParticipants, lumeTrialAccounts, lumeUsers } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { ensureParticipantStarterBoard } from "../lib/lume-board-data";

const TRIAL_LENGTH_MS = 15 * 24 * 60 * 60 * 1000;
const DUPLICATE_MESSAGE = "Não foi possível criar a conta. Se você já tem acesso, entre; caso contrário, confira os dados e tente novamente.";

type SignupDeps = {
  database?: typeof db;
  identityProvider?: typeof clerkClient;
  scope?: string;
  now?: () => Date;
};

export function normalizeWhatsApp(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  const normalized = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return `+${normalized}`;
}

function isDuplicateIdentityError(error: unknown) {
  const codes = (error as { errors?: Array<{ code?: string }> })?.errors?.map((entry) => entry.code) ?? [];
  return codes.some((code) => ["form_identifier_exists", "identifier_exists", "duplicate_record"].includes(code ?? ""));
}

export function createPublicSignupRouter(deps: SignupDeps = {}) {
  const router = Router();
  const database = deps.database ?? db;
  const identityProvider = deps.identityProvider ?? clerkClient;
  const scope = deps.scope ?? "live";
  const now = deps.now ?? (() => new Date());

  router.post(
    "/lume/public-signup",
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 5,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." },
    }),
    async (req, res, next): Promise<void> => {
      const raw = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const input = V.CreatePublicTrialSignupBody.safeParse({
        ...raw,
        name: typeof raw.name === "string" ? raw.name.trim() : raw.name,
        email: typeof raw.email === "string" ? raw.email.trim() : raw.email,
        whatsapp: typeof raw.whatsapp === "string" ? raw.whatsapp.trim() : raw.whatsapp,
      });
      if (!input.success) {
        res.status(400).json({ error: "Preencha nome, e-mail e WhatsApp corretamente." });
        return;
      }

      const name = input.data.name.trim().replace(/\s+/g, " ");
      const email = input.data.email.trim().toLowerCase();
      const whatsapp = normalizeWhatsApp(input.data.whatsapp);
      if (name.length < 2 || !whatsapp) {
        res.status(400).json({ error: "Preencha nome, e-mail e WhatsApp corretamente." });
        return;
      }

      try {
        const [existingAccount, existingPerson, existingTrial] = await Promise.all([
          database.select({ id: lumeUsers.id }).from(lumeUsers)
            .where(sql`lower(${lumeUsers.email}) = ${email}`).limit(1),
          database.select({ id: lumeParticipants.id }).from(lumeParticipants)
            .where(and(eq(lumeParticipants.scope, scope), sql`lower(${lumeParticipants.email}) = ${email}`)).limit(1),
          database.select({ userId: lumeTrialAccounts.userId }).from(lumeTrialAccounts)
            .where(and(eq(lumeTrialAccounts.scope, scope), eq(lumeTrialAccounts.email, email))).limit(1),
        ]);
        if (existingAccount.length || existingPerson.length || existingTrial.length) {
          res.status(409).json({ error: DUPLICATE_MESSAGE });
          return;
        }

        let identity: Awaited<ReturnType<typeof identityProvider.users.createUser>>;
        try {
          identity = await identityProvider.users.createUser({
            emailAddress: [email],
            emailAddressIdentificationStatus: ["reserved"],
            firstName: name,
            skipPasswordRequirement: true,
            publicMetadata: { role: "participant" },
            privateMetadata: { lumePublicTrialSignup: true },
          });
        } catch (error) {
          if (isDuplicateIdentityError(error)) {
            res.status(409).json({ error: DUPLICATE_MESSAGE });
            return;
          }
          req.log.error({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Clerk não criou a identidade do teste público");
          res.status(503).json({ error: "O cadastro está temporariamente indisponível. Tente novamente." });
          return;
        }

        const startedAt = now();
        const expiresAt = new Date(startedAt.getTime() + TRIAL_LENGTH_MS);
        const participantId = randomUUID();
        let sessionId: string;
        try {
          await database.transaction(async (tx) => {
            await tx.insert(lumeUsers).values({
              id: identity.id,
              name,
              email,
              welcomeEligible: false,
            });
            await tx.insert(lumeParticipants).values({
              id: participantId,
              scope,
              ownerId: identity.id,
              name,
              email,
              status: "active",
              membershipTenure: input.data.membershipTenure ?? null,
            });
            await ensureParticipantStarterBoard(tx, scope, identity.id);
            await tx.insert(lumeTrialAccounts).values({
              userId: identity.id,
              scope,
              email,
              whatsapp,
              startedAt,
              expiresAt,
            });
          });
          const session = await identityProvider.sessions.createSession({ userId: identity.id });
          sessionId = session.id;
        } catch (error) {
          await database.transaction(async (tx) => {
            await tx.delete(lumeTrialAccounts).where(eq(lumeTrialAccounts.userId, identity.id));
            await tx.delete(lumeParticipants).where(and(
              eq(lumeParticipants.scope, scope),
              eq(lumeParticipants.id, participantId),
              eq(lumeParticipants.ownerId, identity.id),
            ));
            await tx.delete(lumeUsers).where(eq(lumeUsers.id, identity.id));
          }).catch(() => undefined);
          await identityProvider.users.deleteUser(identity.id).catch(() => undefined);
          if (isDuplicateIdentityError(error)) {
            res.status(409).json({ error: DUPLICATE_MESSAGE });
            return;
          }
          req.log.error({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Não foi possível concluir o teste público");
          res.status(503).json({ error: "O cadastro está temporariamente indisponível. Tente novamente." });
          return;
        }

        res.setHeader("Cache-Control", "no-store");
        res.status(201).json(V.CreatePublicTrialSignupResponse.parse({
          sessionId,
          trialStartedAt: startedAt.toISOString(),
          trialExpiresAt: expiresAt.toISOString(),
        }));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export default createPublicSignupRouter();
