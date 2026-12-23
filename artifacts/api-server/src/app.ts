import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import cookieParser from "cookie-parser";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { ZodError } from "zod";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import { HttpError } from "./lib/lume-context";
import router from "./routes";
import mcpRouter from "./routes/lume-mcp";
import mcpOauthProtocolRouter, { mcpOauthDiscoveryRouter } from "./routes/lume-mcp-oauth-protocol";
import { logger } from "./lib/logger";
import { serve as serveInngest } from "inngest/express";
import { inngest, schedulerConfigured } from "./lib/scheduler";
import { schedulerFunctions } from "./lib/scheduler/functions";
import { safeStackFrames } from "./lib/error-stack";

const app: Express = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use((req, res, next) => {
  const host = getClerkProxyHost(req);
  return cors({
    credentials: true,
    origin: (origin, done) => {
      if (!origin) { done(null, true); return; }
      try { done(null, new URL(origin).host === host); }
      catch { done(null, false); }
    },
  })(req, res, next);
});
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: true }));
if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is required");
app.use(cookieParser(process.env.SESSION_SECRET));
app.use(clerkMiddleware((req) => ({
  publishableKey: publishableKeyFromHost(getClerkProxyHost(req) ?? "", process.env.CLERK_PUBLISHABLE_KEY),
})));
// Cookie-authenticated mutations require same-origin or a native request.
app.use((req, res, next) => {
  const origin = req.get("origin");
  const host = getClerkProxyHost(req);
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && host) {
    try {
      if (new URL(origin).host !== host && !req.get("authorization")?.startsWith("Bearer ")) {
        res.status(403).json({ error: "Origem não autorizada." }); return;
      }
    } catch { res.status(403).json({ error: "Origem inválida." }); return; }
  }
  next();
});

// Well-known MCP/OAuth documents must be served before the web SPA fallback.
app.use(mcpOauthDiscoveryRouter);
app.use("/api/mcp/oauth", mcpOauthProtocolRouter);
app.use("/api/mcp", mcpRouter);
// Agendador da Lua (decisão 001): o Inngest chama este endereço, assinado pela INNGEST_SIGNING_KEY.
if (schedulerConfigured().enabled) {
  app.use("/api/inngest", serveInngest({ client: inngest, functions: schedulerFunctions }));
}
app.use("/api", router);
app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof HttpError) { res.status(error.status).json(error.code ? { error: error.message, code: error.code } : { error: error.message }); return; }
  if (error instanceof ZodError) { res.status(400).json({ error: "Confira os campos preenchidos.", fields: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }); return; }
  if ((error as { code?: string })?.code === "23505") { res.status(409).json({ error: "Já existe um registro com estes dados. Recarregue para conferir." }); return; }
  req.log.error({
    errorName: error instanceof Error ? error.name : "UnknownError",
    stack: safeStackFrames(error),
  }, "Falha ao processar solicitação");
  res.status(500).json({ error: "Não foi possível concluir. Seus dados anteriores foram preservados." });
});

export default app;
