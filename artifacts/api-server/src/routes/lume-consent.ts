import { Router } from "express";
import * as V from "@workspace/api-zod";
import { context } from "../lib/lume-context";
import { acceptBetaConsent, betaConsentStatusFor } from "../lib/lume-consent";

const router = Router();

router.get("/consent/me", async (_req, res): Promise<void> => {
  const c = context(res);
  res.json(V.GetMyBetaConsentResponse.parse(await betaConsentStatusFor(c)));
});

router.post("/consent/me/accept", async (_req, res): Promise<void> => {
  const c = context(res);
  res.json(V.AcceptMyBetaConsentResponse.parse(await acceptBetaConsent(c)));
});

export default router;
