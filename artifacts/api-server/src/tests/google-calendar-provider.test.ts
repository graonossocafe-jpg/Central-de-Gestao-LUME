import test from "node:test";
import assert from "node:assert/strict";
import {
  createGoogleAuthorizationUrl,
  decryptGoogleRefreshToken,
  encryptGoogleRefreshToken,
  googleApiRequest,
  GoogleApiError,
  setGoogleRetryDelayForTests,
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

test("Google instável: a leitura insiste, a escrita não, e a mensagem diz quem falhou e o código", async () => {
  const realFetch = globalThis.fetch;
  const meet = "https://meet.googleapis.com/v2/conferenceRecords";
  const calendar = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  let calls = 0;
  const answers = (...list: Array<number | Error>) => {
    calls = 0;
    globalThis.fetch = (async () => {
      const next = list[Math.min(calls, list.length - 1)]!;
      calls += 1;
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next === 200 ? { ok: true } : { error: { status: "INVALID_ARGUMENT", message: "segredo pessoa@example.invalid" } }), { status: next });
    }) as typeof fetch;
  };
  const failure = async (url: string, options: { method?: string } = {}) => {
    try { await googleApiRequest("unused", url, { accessToken: "test-only", ...options }); } catch (error) { return error as GoogleApiError; }
    throw new Error("deveria falhar");
  };
  setGoogleRetryDelayForTests(0);
  try {
    answers(503, 429, 200);
    assert.deepEqual(await googleApiRequest("unused", meet, { accessToken: "test-only" }), { ok: true });
    assert.equal(calls, 3);

    answers(503);
    const down = await failure(meet);
    assert.equal(calls, 3, "desiste depois de três tentativas");
    assert.match(down.message, /Google Meet está fora do ar.*503/);
    assert.deepEqual([down.service, down.googleCode, down.passing], ["meet", "503", true]);

    answers(400);
    const refused = await failure(calendar);
    assert.equal(calls, 1, "um pedido recusado não melhora tentando de novo");
    assert.match(refused.message, /A Agenda Google não aceitou a consulta \(código 400 INVALID_ARGUMENT\)/);
    assert.equal(refused.message.includes("segredo"), false);

    answers(503);
    await failure(calendar, { method: "POST" });
    assert.equal(calls, 1, "uma escrita nunca é repetida");

    answers(new TypeError("fetch failed"), 200);
    assert.deepEqual(await googleApiRequest("unused", meet, { accessToken: "test-only" }), { ok: true });
    answers(new DOMException("slow", "TimeoutError"));
    assert.match((await failure(meet)).message, /demorou demais/);
    assert.equal(calls, 1, "não espera 15 segundos três vezes");
    answers(404);
    const missing = await failure(meet);
    assert.equal(missing.status, 404);
    assert.doesNotMatch(missing.message, /Agenda/);
  } finally {
    globalThis.fetch = realFetch;
    setGoogleRetryDelayForTests(null);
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
  setGoogleRetryDelayForTests(0);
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
    setGoogleRetryDelayForTests(null);
  }
});
