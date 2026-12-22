import test from "node:test";
import assert from "node:assert/strict";
import {
  createGoogleAuthorizationUrl,
  decryptGoogleRefreshToken,
  encryptGoogleRefreshToken,
  googleApiRequest,
  hashOAuthState,
} from "../lib/google-calendar-provider";

test("Google refresh tokens are encrypted and round-trip without plaintext storage", () => {
  const previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "test-session-secret";
  try {
    const token = "refresh-token-for-test";
    const encrypted = encryptGoogleRefreshToken(token);
    assert.match(encrypted, /^v1\./);
    assert.equal(encrypted.includes(token), false);
    assert.equal(decryptGoogleRefreshToken(encrypted), token);
    assert.throws(() => decryptGoogleRefreshToken(`${encrypted.slice(0, -2)}aa`));
  } finally {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
  }
});

test("Google authorization requests carry offline access, minimal calendar scope, and CSRF state", () => {
  const previousId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const previousSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
  try {
    const state = "opaque-csrf-state";
    const url = new URL(createGoogleAuthorizationUrl(state, "https://example.test/callback"));
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(url.searchParams.get("state"), state);
    assert.equal(url.searchParams.get("access_type"), "offline");
    assert.equal(url.searchParams.get("redirect_uri"), "https://example.test/callback");
    assert.ok(url.searchParams.get("scope")?.includes("calendar.events"));
    assert.equal(hashOAuthState(state).length, 64);
  } finally {
    if (previousId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    else process.env.GOOGLE_OAUTH_CLIENT_ID = previousId;
    if (previousSecret === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    else process.env.GOOGLE_OAUTH_CLIENT_SECRET = previousSecret;
  }
});

test("uma recusa do Google diz o que falta, sem repetir dados da resposta", async () => {
  const realFetch = globalThis.fetch;
  const refusal = async (url: string, status: number, body: unknown) => {
    globalThis.fetch = (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;
    try {
      await googleApiRequest("unused", url, { accessToken: "test-only" });
      return "sem erro";
    } catch (error) {
      return (error as Error).message;
    }
  };
  const calendar = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  const meet = "https://meet.googleapis.com/v2/conferenceRecords";
  try {
    assert.match(await refusal(calendar, 403, { error: { status: "PERMISSION_DENIED", errors: [{ reason: "accessNotConfigured" }] } }), /Google Calendar API está desativada/);
    assert.match(await refusal(meet, 403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }), /Google Meet REST API está desativada/);
    assert.match(await refusal(calendar, 403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } }), /permissão da Agenda.*caixinhas/);
    assert.match(await refusal(calendar, 403, { error: { errors: [{ reason: "rateLimitExceeded" }] } }), /Tente de novo em alguns minutos/);
    const unknown = await refusal(meet, 403, { error: { status: "PERMISSION_DENIED", message: "segredo pessoa@example.invalid" } });
    assert.match(unknown, /ao Meet \(código do Google: PERMISSION_DENIED\)/);
    assert.equal(unknown.includes("segredo"), false);
    assert.match(await refusal(meet, 401, "<html>"), /Reconecte sua conta/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
