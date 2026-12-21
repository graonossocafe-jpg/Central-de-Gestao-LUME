import { Router } from "express";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { requireBetaConsent } from "../lib/lume-consent";
import { answerApproach, listApproaches, setProactiveSettings } from "../lib/proactive";
import { removeSubscription, saveSubscription } from "../lib/notify";

/**
 * Proatividade v1: as abordagens da Lua (check-in combinado, compromisso chegando, retomada sem culpa),
 * as chaves por tipo e os avisos no navegador. Tudo sempre da própria conta.
 */
const router = Router();
const roles = ["admin", "mentor", "professional", "operational", "participant"] as const;

router.get("/lua/approaches", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  res.json(V.ListLuaApproachesResponse.parse(await listApproaches(c)));
});

router.put("/lua/approaches/settings", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  const input = V.SetLuaApproachSettingsBody.parse(req.body);
  const settings = await setProactiveSettings(c, input);
  res.json(V.SetLuaApproachSettingsResponse.parse({ checkin: settings.checkin, agenda: settings.agenda, retomada: settings.retomada }));
});

router.post("/lua/approaches/:id/answer", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  const { action } = V.AnswerLuaApproachBody.parse(req.body);
  res.json(V.AnswerLuaApproachResponse.parse(await answerApproach(c, String(req.params.id), action)));
});

router.post("/lua/notify/subscriptions", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "Não disponível na demonstração.");
  await requireBetaConsent(c);
  const input = V.SaveLuaPushSubscriptionBody.parse(req.body);
  await saveSubscription(c.scope, c.userId, input);
  res.status(204).end();
});

router.post("/lua/notify/unsubscribe", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  const { endpoint } = V.RemoveLuaPushSubscriptionBody.parse(req.body);
  await removeSubscription(c.scope, c.userId, endpoint);
  res.status(204).end();
});

export default router;
