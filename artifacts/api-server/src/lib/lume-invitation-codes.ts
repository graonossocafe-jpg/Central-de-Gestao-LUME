import { createHash, randomInt } from "node:crypto";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const INVITATION_CODE_COOKIE = "lume_invitation_code";
export const INVITATION_CODE_DAYS = 7;

export function normalizeInvitationCode(value: string) {
  const normalized = value.toUpperCase().replace(/[\s-]/g, "");
  if (normalized.length !== 16 || [...normalized].some((char) => !CODE_ALPHABET.includes(char))) return null;
  return normalized;
}

export function hashInvitationCode(normalizedCode: string) {
  return createHash("sha256").update(normalizedCode).digest("hex");
}

export function createInvitationCode() {
  const raw = Array.from({ length: 16 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  return {
    raw,
    formatted: raw.match(/.{1,4}/g)!.join("-"),
    hash: hashInvitationCode(raw),
  };
}

export function invitationCodeStatus(row: {
  redeemedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
}) {
  if (row.redeemedAt) return "redeemed" as const;
  if (row.revokedAt) return "revoked" as const;
  if (row.expiresAt.getTime() <= Date.now()) return "expired" as const;
  return "pending" as const;
}
