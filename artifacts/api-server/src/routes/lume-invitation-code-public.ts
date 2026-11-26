import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, lumeAccessCodes } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { HttpError } from "../lib/lume-context";
import { hashInvitationCode, INVITATION_CODE_COOKIE, normalizeInvitationCode } from "../lib/lume-invitation-codes";

const router = Router();

router.post(
  "/lume/invitation-codes/prepare",
  rateLimit({
    windowMs: 15 * 60_000,
    limit: 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." },
  }),
  async (req, res, next) => {
    try {
      const { code } = V.PrepareInvitationCodeBody.parse(req.body);
      const normalized = normalizeInvitationCode(code);
      if (!normalized) throw new HttpError(404, "Código inválido, expirado ou já utilizado.");
      const codeHash = hashInvitationCode(normalized);
      const [row] = await db.select({ id: lumeAccessCodes.id }).from(lumeAccessCodes).where(and(
        eq(lumeAccessCodes.scope, "live"),
        eq(lumeAccessCodes.codeHash, codeHash),
        isNull(lumeAccessCodes.redeemedAt),
        isNull(lumeAccessCodes.revokedAt),
        gt(lumeAccessCodes.expiresAt, new Date()),
      )).limit(1);
      if (!row) throw new HttpError(404, "Código inválido, expirado ou já utilizado.");
      res.cookie(INVITATION_CODE_COOKIE, codeHash, {
        signed: true,
        httpOnly: true,
        sameSite: "lax",
        secure: req.secure,
        maxAge: 7 * 86400000,
        path: "/",
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(V.PrepareInvitationCodeResponse.parse({ prepared: true }));
    } catch (error) {
      next(error);
    }
  },
);

export default router;
