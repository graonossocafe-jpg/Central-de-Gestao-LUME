import { randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { and, eq, lt } from "drizzle-orm";
import { db, lumeGoogleCalendarConnections as connections, lumeGoogleCalendarOAuthStates as oauthStates } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { meetingRowDto } from "../lib/lume-data";
import {
  createGoogleAuthorizationUrl,
  encryptGoogleRefreshToken,
  exchangeGoogleAuthorizationCode,
  getGoogleAccount,
  googleCalendarRedirectUri,
  hashOAuthState,
  hasGoogleMeetScope,
} from "../lib/google-calendar-provider";
import { disconnectGoogleCalendar, googleCalendarStatus, syncGoogleCalendarForUser, syncMeetingToGoogle } from "../lib/lume-google-calendar-sync";

const router = Router();
const staffRoles = ["admin", "mentor", "operational"] as const;
function requireRealAccount(c: ReturnType<typeof context>) {
  if (c.demo) throw new HttpError(403, "O modo de demonstração não conecta contas Google reais.");
}

router.get("/google-calendar/status", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...staffRoles);
  res.json(V.GetGoogleCalendarStatusResponse.parse(await googleCalendarStatus(c)));
});

router.post("/google-calendar/connect", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...staffRoles);
  requireRealAccount(c);
  res.json(V.StartGoogleCalendarOAuthResponse.parse({ authorizationUrl: await startGoogleOAuth(c, false) }));
});

/** Same Google connection, plus read-only access to Meet transcripts. Mentors and admins only. */
router.post("/mentoria/meet/connect", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor");
  requireRealAccount(c);
  res.json(V.StartMentoriaMeetOAuthResponse.parse({ authorizationUrl: await startGoogleOAuth(c, true) }));
});

async function startGoogleOAuth(c: ReturnType<typeof context>, includeMeet: boolean) {
  const redirectUri = googleCalendarRedirectUri();
  const state = randomBytes(32).toString("base64url");
  await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
  await db.insert(oauthStates).values({
    stateHash: hashOAuthState(state),
    scope: c.scope,
    userId: c.userId,
    redirectUri,
    includeMeet,
    expiresAt: new Date(Date.now() + 10 * 60_000),
  });
  return createGoogleAuthorizationUrl(state, redirectUri, { includeMeet });
}

router.get("/google-calendar/oauth/callback", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...staffRoles);
  requireRealAccount(c);
  const query = V.GoogleCalendarOAuthCallbackQueryParams.parse(req.query);
  const state = query.state;
  const code = query.code ?? "";
  const providerError = query.error ?? "";
  const stateHash = hashOAuthState(state);
  const [savedState] = await db.select().from(oauthStates).where(and(
    eq(oauthStates.stateHash, stateHash),
    eq(oauthStates.scope, c.scope),
    eq(oauthStates.userId, c.userId),
  ));
  if (!savedState || savedState.expiresAt <= new Date()) {
    throw new HttpError(400, "A autorização expirou. Inicie a conexão novamente.");
  }
  await db.delete(oauthStates).where(eq(oauthStates.stateHash, stateHash));
  const back = savedState.includeMeet ? "/app/iluminados?googleMeet=" : "/app/agenda?googleCalendar=";
  if (providerError || !code) {
    res.redirect(`${back}cancelled`);
    return;
  }

  try {
    const token = await exchangeGoogleAuthorizationCode(code, savedState.redirectUri);
    if (!token.access_token) throw new HttpError(502, "O Google não retornou uma autorização válida.");
    const account = await getGoogleAccount(token.access_token);
    const [existing] = await db.select().from(connections).where(and(
      eq(connections.scope, c.scope),
      eq(connections.userId, c.userId),
    ));
    const refreshToken = token.refresh_token
      ? encryptGoogleRefreshToken(token.refresh_token)
      : existing?.refreshTokenCiphertext;
    if (!refreshToken) throw new HttpError(502, "O Google não retornou uma chave de renovação. Tente conectar novamente.");
    await db.insert(connections).values({
      id: existing?.id ?? randomUUID(),
      scope: c.scope,
      userId: c.userId,
      googleSubject: account.subject,
      email: account.email,
      refreshTokenCiphertext: refreshToken,
      calendarId: existing?.calendarId ?? "primary",
      grantedScopes: token.scope ?? existing?.grantedScopes ?? "",
      connectedAt: existing?.connectedAt ?? new Date(),
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [connections.scope, connections.userId],
      set: {
        googleSubject: account.subject,
        email: account.email,
        refreshTokenCiphertext: refreshToken,
        // Google answers with every scope granted so far (include_granted_scopes), so this is the full picture.
        grantedScopes: token.scope ?? existing?.grantedScopes ?? "",
        updatedAt: new Date(),
      },
    });
    if (savedState.includeMeet && !hasGoogleMeetScope(token.scope)) {
      res.redirect(`${back}missing_scope`);
      return;
    }
    res.redirect(`${back}connected`);
  } catch (error) {
    req.log.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Google Calendar OAuth callback failed");
    res.redirect(`${back}error`);
  }
});

router.post("/google-calendar/sync", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...staffRoles);
  requireRealAccount(c);
  res.json(V.SyncGoogleCalendarResponse.parse(await syncGoogleCalendarForUser(c)));
});

router.post("/google-calendar/disconnect", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...staffRoles);
  requireRealAccount(c);
  await disconnectGoogleCalendar(c.scope, c.userId);
  res.sendStatus(204);
});

router.post("/meetings/:id/google-calendar", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...staffRoles);
  requireRealAccount(c);
  const { id: meetingId } = V.SyncMeetingToGoogleCalendarParams.parse(req.params);
  const meeting = await meetingRowDto(c, meetingId);
  const state = await syncMeetingToGoogle(c.scope, meeting.id, c.userId);
  if (state === "not_linked") throw new HttpError(409, "Conecte sua conta Google antes de adicionar este encontro.");
  res.json(V.SyncMeetingToGoogleCalendarResponse.parse(await meetingRowDto(c, meeting.id)));
});

export default router;
