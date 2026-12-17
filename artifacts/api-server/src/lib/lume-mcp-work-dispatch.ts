import type { Request, Response } from "express";
import type { Context } from "./lume-context";
import { HttpError } from "./lume-context";
import { lumeWorkRouter } from "../routes/lume-work";

type WorkMethod = "POST" | "PATCH";

/**
 * Reuses the existing task API handlers from the MCP transport. This keeps
 * task validation, access checks, recurrence behavior, versions, and audit
 * writes in one implementation rather than duplicating them for MCP.
 */
export function dispatchMcpTaskMutation(
  req: Request,
  res: Response,
  lumeContext: Context,
  method: WorkMethod,
  path: string,
  body: unknown,
): Promise<{ status: number; body: unknown }> {
  const requestState = {
    url: req.url,
    method: req.method,
    body: req.body,
    params: req.params,
    baseUrl: req.baseUrl,
  };
  const previousContext = res.locals.lume;
  const previousStatus = res.statusCode;
  const originalJson = res.json;
  let settled = false;

  return new Promise((resolve, reject) => {
    const restore = () => {
      req.url = requestState.url;
      req.method = requestState.method;
      req.body = requestState.body;
      req.params = requestState.params;
      req.baseUrl = requestState.baseUrl;
      res.locals.lume = previousContext;
      res.statusCode = previousStatus;
      res.json = originalJson;
    };
    const finishError = (error: unknown) => {
      if (settled) return;
      settled = true;
      restore();
      reject(error);
    };

    res.locals.lume = lumeContext;
    req.url = path;
    req.method = method;
    req.body = body;
    req.params = {};
    req.baseUrl = "";
    (res as unknown as { json: (value: unknown) => Response }).json = (value) => {
      if (settled) return res;
      settled = true;
      const status = res.statusCode;
      restore();
      resolve({ status, body: value });
      return res;
    };

    (lumeWorkRouter as unknown as {
      handle: (request: Request, response: Response, next: (error?: unknown) => void) => void;
    }).handle(req, res, (error?: unknown) => {
      if (error) finishError(error);
      else finishError(new HttpError(404, "A operação de tarefa não está disponível."));
    });
  });
}
