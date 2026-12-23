import { Router } from "express";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import {
  approveMentoria,
  dismissMentoria,
  listMentoria,
  mentoriaStatus,
  processWithParticipant,
  runMentoriaNow,
} from "../lib/lume-mentoria";

/** Combinados da mentoria (decisão 008): only mentors and admins, never in the demo. */
const router = Router();

router.get("/mentoria/status", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  res.json(V.GetMentoriaStatusResponse.parse(await mentoriaStatus(c)));
});

router.post("/mentoria/buscar", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  res.json(V.RunMentoriaNowResponse.parse(await runMentoriaNow(c)));
});

router.get("/mentoria/transcricoes", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  const query = V.ListMentoriaTranscriptsQueryParams.parse(req.query);
  res.json(V.ListMentoriaTranscriptsResponse.parse(await listMentoria(c, query.participantId)));
});

router.post("/mentoria/transcricoes/:id/processar", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  const { id } = V.ProcessMentoriaTranscriptParams.parse(req.params);
  const body = V.ProcessMentoriaTranscriptBody.parse(req.body ?? {});
  await processWithParticipant(c, id, body.participantId, body.speakers, body.onlyMe);
  res.sendStatus(204);
});

router.post("/mentoria/transcricoes/:id/aprovar", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  const { id } = V.ApproveMentoriaProposalsParams.parse(req.params);
  const body = V.ApproveMentoriaProposalsBody.parse(req.body);
  if (new Set(body.items.map((item) => item.id)).size !== body.items.length) throw new HttpError(400, "Combinado repetido na aprovação.");
  const items = body.items.map((item) => ({ ...item, dueDate: item.dueDate ?? null }));
  res.json(V.ApproveMentoriaProposalsResponse.parse(await approveMentoria(c, id, items)));
});

router.post("/mentoria/transcricoes/:id/descartar", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  const { id } = V.DismissMentoriaTranscriptParams.parse(req.params);
  await dismissMentoria(c, id);
  res.sendStatus(204);
});

export default router;
