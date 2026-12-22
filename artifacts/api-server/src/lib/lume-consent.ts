import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, lumeConsents, lumeSettings } from "@workspace/db";
import { HttpError, type Context } from "./lume-context";

export const DEFAULT_BETA_TERM_VERSION = "beta-2027-01b";
/** Terms that promised the Lua would not keep health: whoever accepted them is asked again (decision 014). */
const REPLACED_TERM_VERSIONS = ["beta-2027-01"];
export const DEFAULT_BETA_END_DATE = "31/01/2027";

export function currentBetaTermVersion(): string {
  const configured = process.env.LUME_BETA_TERM_VERSION?.trim();
  return configured && !REPLACED_TERM_VERSIONS.includes(configured) ? configured : DEFAULT_BETA_TERM_VERSION;
}

export function betaConsentRequiredFor(c: Context): boolean {
  return !c.demo && c.role === "participant";
}

export async function findActiveBetaConsent(c: Context, version = currentBetaTermVersion()) {
  const [row] = await db.select().from(lumeConsents).where(and(
    eq(lumeConsents.scope, c.scope),
    eq(lumeConsents.termVersion, version),
    isNull(lumeConsents.revokedAt),
    eq(lumeConsents.userId, c.userId),
  )).orderBy(desc(lumeConsents.acceptedAt)).limit(1);
  return row ?? null;
}

export async function hasAcceptedBetaConsent(c: Context, version = currentBetaTermVersion()): Promise<boolean> {
  if (!betaConsentRequiredFor(c)) return true;
  return Boolean(await findActiveBetaConsent(c, version));
}

export async function requireBetaConsent(c: Context): Promise<void> {
  if (!betaConsentRequiredFor(c)) return;
  const accepted = await findActiveBetaConsent(c);
  if (!accepted) {
    throw new HttpError(403, "Aceite o termo do beta para continuar usando a Central.", "consent_required");
  }
}

export async function loadBetaTermSettings(scope: string) {
  const [row] = await db.select({
    betaContactEmail: lumeSettings.betaContactEmail,
    betaDataController: lumeSettings.betaDataController,
    betaEndDate: lumeSettings.betaEndDate,
  }).from(lumeSettings).where(eq(lumeSettings.scope, scope)).limit(1);
  return {
    contactEmail: row?.betaContactEmail?.trim() ?? "",
    dataController: row?.betaDataController?.trim() ?? "",
    betaEndDate: row?.betaEndDate?.trim() || DEFAULT_BETA_END_DATE,
  };
}

export async function betaConsentStatusFor(c: Context) {
  const termVersion = currentBetaTermVersion();
  const required = betaConsentRequiredFor(c);
  const [termSettings, record] = await Promise.all([
    loadBetaTermSettings(c.scope),
    required ? findActiveBetaConsent(c, termVersion) : Promise.resolve(null),
  ]);
  return {
    required,
    accepted: !required || Boolean(record),
    termVersion,
    acceptedAt: record?.acceptedAt.toISOString() ?? null,
    ...termSettings,
  };
}

export async function acceptBetaConsent(c: Context) {
  const termVersion = currentBetaTermVersion();
  if (betaConsentRequiredFor(c)) {
    const existing = await findActiveBetaConsent(c, termVersion);
    if (!existing) {
      await db.insert(lumeConsents).values({
        id: randomUUID(),
        scope: c.scope,
        userId: c.userId,
        participantId: c.participantId,
        termVersion,
        acceptedAt: new Date(),
      }).onConflictDoNothing();
    }
  }
  return betaConsentStatusFor(c);
}
