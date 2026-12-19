import { Router } from "express";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { completeLuaImageUpload, createLuaImageUpload, deleteLuaImageUploads } from "../lib/lume-lua-images";
import { requireBetaConsent } from "../lib/lume-consent";

const router = Router();
const roles = ["admin", "mentor", "professional", "operational", "participant"] as const;

router.post("/lua/images", async (req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "A demonstração não envia imagens.");
  await requireBetaConsent(c);
  const input = V.RequestLuaImageUploadBody.parse(req.body);
  res.status(201).json(V.RequestLuaImageUploadResponse.parse(await createLuaImageUpload(c, input)));
});

router.post("/lua/images/:id/complete", async (req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "A demonstração não envia imagens.");
  await requireBetaConsent(c);
  const { id } = V.CompleteLuaImageUploadParams.parse(req.params);
  res.json(V.CompleteLuaImageUploadResponse.parse(await completeLuaImageUpload(c, id)));
});

router.delete("/lua/images/:id", async (req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "A demonstração não envia imagens.");
  await requireBetaConsent(c);
  const { id } = V.DeleteLuaImageUploadParams.parse(req.params);
  await deleteLuaImageUploads(c, [id]);
  res.status(204).end();
});

export default router;
