import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { logger } from "./logger";
import { HttpError } from "./lume-context";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_REQUEST_TIMEOUT_MS = 15_000;

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  /** Space-separated scopes Google actually granted. */
  scope?: string;
};

export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
/** Read-only access to Meet records and transcripts (sensitive, not restricted). Asked only of mentors who turn it on. */
export const GOOGLE_MEET_SCOPE = "https://www.googleapis.com/auth/meetings.space.readonly";

export function hasGoogleMeetScope(grantedScopes: string | null | undefined) {
  return (grantedScopes ?? "").split(/\s+/).includes(GOOGLE_MEET_SCOPE);
}

export type GoogleCalendarEvent = {
  id?: string;
  status?: string;
  summary?: string;
  updated?: string;
  etag?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  attendees?: Array<{ email?: string; responseStatus?: string }>;
  extendedProperties?: { private?: Record<string, string> };
};

function clientCredentials() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new HttpError(503, "A conexão com o Google ainda precisa ser configurada.");
  return { clientId, clientSecret };
}

export function googleCalendarConfigured() {
  const hasRedirect = process.env.GOOGLE_OAUTH_REDIRECT_URI
    || (process.env.NODE_ENV !== "production" && process.env.REPLIT_DEV_DOMAIN);
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET && process.env.SESSION_SECRET && hasRedirect);
}

export function googleCalendarRedirectUri() {
  const configured = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" && parsed.pathname === "/api/lume/google-calendar/oauth/callback") return configured;
    } catch {
      // Replaced by the explicit configuration error below.
    }
    throw new HttpError(503, "O endereço de retorno OAuth precisa usar HTTPS e o caminho oficial do aplicativo.");
  }
  const devDomain = process.env.REPLIT_DEV_DOMAIN;
  if (process.env.NODE_ENV !== "production" && devDomain) {
    return `https://${devDomain}/api/lume/google-calendar/oauth/callback`;
  }
  throw new HttpError(503, "Configure o endereço de retorno seguro do Google para este ambiente.");
}

export function createGoogleAuthorizationUrl(state: string, redirectUri: string, options: { includeMeet?: boolean } = {}) {
  const { clientId } = clientCredentials();
  const url = new URL(GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: ["openid", "email", GOOGLE_CALENDAR_SCOPE, ...(options.includeMeet ? [GOOGLE_MEET_SCOPE] : [])].join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent select_account",
    state,
  }).toString();
  return url.toString();
}

export function hashOAuthState(state: string) {
  return createHash("sha256").update(state).digest("hex");
}

function encryptionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new HttpError(503, "A chave segura do serviço não está configurada.");
  return createHash("sha256").update(`lume-google-calendar:${secret}`).digest();
}

export function encryptGoogleRefreshToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptGoogleRefreshToken(value: string) {
  const [version, ivValue, tagValue, encryptedValue] = value.split(".");
  if (version !== "v1" || !ivValue || !tagValue || !encryptedValue) throw new Error("Invalid encrypted Google token.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedValue, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/**
 * A failure that says which Google service answered and with which code. Only codes: never the
 * message, the account or the address that was read.
 */
export class GoogleApiError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly service: "meet" | "agenda",
    /** What Google answered: an HTTP number, or "tempo" / "rede" when there was no answer. */
    public readonly googleCode: string,
    /** Worth trying again: Google was unstable, slow or asked for a pause. */
    public readonly passing: boolean,
  ) { super(status, message); }
}

const serviceOf = (host: string) => host === "meet.googleapis.com" ? "meet" as const : "agenda" as const;
const RATE_REASONS = ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED"];

/** Google says why it refused (API off, missing permission); the person needs to hear that, not a generic error. */
async function googleFailure(response: Response, host: string) {
  let reasons: string[] = [];
  try {
    const body = await response.json() as { error?: { status?: unknown; errors?: Array<{ reason?: unknown }>; details?: Array<{ reason?: unknown }> } };
    reasons = [...(body.error?.details ?? []), ...(body.error?.errors ?? [])].map((item) => item?.reason)
      .concat(body.error?.status)
      .filter((reason): reason is string => typeof reason === "string" && /^[A-Za-z_]{2,60}$/.test(reason));
  } catch {
    // Without a readable reason, the generic message below is used.
  }
  const { status } = response;
  // Only codes: never the message, the account or the address that was read.
  logger.warn({ googleHost: host, googleStatus: status, googleReasons: reasons.slice(0, 5) }, "Google refused an API call");
  const has = (...codes: string[]) => reasons.some((reason) => codes.includes(reason));
  const service = serviceOf(host);
  const isMeet = service === "meet";
  const fail = (httpStatus: number, message: string, passing = false) => new GoogleApiError(httpStatus, message, service, String(status), passing);
  if (status === 429 || ((status === 401 || status === 403) && has(...RATE_REASONS))) {
    return fail(502, "O Google pediu um tempo por excesso de consultas. Tente de novo em alguns minutos.", true);
  }
  if (status === 401 || status === 403) {
    const api = isMeet ? "Google Meet REST API" : "Google Calendar API";
    if (has("SERVICE_DISABLED", "accessNotConfigured")) {
      return fail(502, `A ${api} está desativada no Google Cloud. Ative essa API, espere uns minutos e tente de novo.`);
    }
    if (has("ACCESS_TOKEN_SCOPE_INSUFFICIENT", "insufficientPermissions")) {
      return fail(502, `Falta a permissão ${isMeet ? "do Meet" : "da Agenda"} na sua conta Google. Desconecte em Agenda, conecte de novo e marque todas as caixinhas.`);
    }
    const code = reasons[0] ? ` (código do Google: ${reasons[0]})` : "";
    return fail(502, `O Google recusou a consulta ${isMeet ? "ao Meet" : "à Agenda"}${code}. Reconecte sua conta e tente novamente.`);
  }
  if (status === 404 || status === 410) {
    return fail(404, isMeet ? "O Google Meet não encontrou esta reunião." : "O encontro não foi encontrado na Agenda Google.");
  }
  if (status === 409) return fail(409, "O evento já existe na Agenda Google.");
  const name = isMeet ? "O Google Meet" : "A Agenda Google";
  if (status >= 500) return fail(502, `${name} está fora do ar por um momento (código ${status}). Tente de novo em alguns minutos.`, true);
  return fail(502, `${name} não aceitou a consulta (código ${[status, reasons[0]].filter(Boolean).join(" ")}).`);
}

/** No answer at all: Google took too long or the connection fell. */
function googleSilence(error: unknown, host: string) {
  const slow = error instanceof Error && error.name === "TimeoutError";
  const service = serviceOf(host);
  logger.warn({ googleHost: host, errorName: error instanceof Error ? error.name : "UnknownError" }, "Google did not answer an API call");
  const name = service === "meet" ? "O Google Meet" : "A Agenda Google";
  return new GoogleApiError(502, slow ? `${name} demorou demais para responder. Tente de novo em alguns minutos.` : `${name} não respondeu. Tente de novo em alguns minutos.`,
    service, slow ? "tempo" : "rede", true);
}

export async function exchangeGoogleAuthorizationCode(code: string, redirectUri: string): Promise<TokenResponse> {
  const { clientId, clientSecret } = clientCredentials();
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) throw new HttpError(502, "O Google não concluiu a autorização. Confira a configuração OAuth e tente novamente.");
  return response.json() as Promise<TokenResponse>;
}

export async function getGoogleAccount(accessToken: string) {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new HttpError(502, "Não foi possível confirmar a conta Google autorizada.");
  const data = await response.json() as { sub?: string; email?: string; email_verified?: boolean };
  if (!data.sub || !data.email || !data.email_verified) throw new HttpError(502, "O Google não confirmou o e-mail desta conta.");
  return { subject: data.sub, email: data.email.toLowerCase() };
}

export async function refreshGoogleAccessToken(encryptedRefreshToken: string) {
  const { clientId, clientSecret } = clientCredentials();
  const refreshToken = decryptGoogleRefreshToken(encryptedRefreshToken);
  const ask = () => fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  let response = await ask();
  if (response.status === 429 || response.status >= 500) {
    await pause(retryDelay(1));
    response = await ask();
  }
  if (!response.ok) {
    logger.warn({ googleStatus: response.status }, "Google did not renew an authorization");
    // Only a refusal means the authorization is gone; an unstable Google comes back by itself.
    if (response.status === 429 || response.status >= 500) {
      throw new HttpError(502, `O Google não respondeu ao confirmar a sua conexão (código ${response.status}). Tente de novo em alguns minutos.`);
    }
    throw new HttpError(502, "A autorização do Google expirou. Reconecte sua conta.");
  }
  const data = await response.json() as TokenResponse;
  if (!data.access_token) throw new HttpError(502, "O Google não retornou uma autorização válida.");
  return data.access_token;
}

export async function googleCalendarRequest<T>(
  encryptedRefreshToken: string,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  return googleApiRequest<T>(encryptedRefreshToken, `https://www.googleapis.com${path}`, options);
}

const GOOGLE_API_HOSTS = new Set(["www.googleapis.com", "meet.googleapis.com"]);
const MAX_READ_ATTEMPTS = 3;
let retryBaseMs = 600;
/** Tests do not wait for real pauses. */
export function setGoogleRetryDelayForTests(ms: number | null) { retryBaseMs = ms ?? 600; }

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/** Each wait is three times the previous one, with a little chance so many calls do not return together. */
const retryDelay = (attempt: number) => retryBaseMs * 3 ** (attempt - 1) * (1 + Math.random() / 3);

/**
 * Calls a Google API on behalf of a connected account. Only Google's own API hosts are allowed.
 * A read that met an unstable Google is tried again; a write never is, so nothing is done twice.
 */
export async function googleApiRequest<T>(
  encryptedRefreshToken: string,
  url: string,
  options: { method?: string; body?: unknown; accessToken?: string; attempts?: number } = {},
): Promise<T> {
  const target = new URL(url);
  if (target.protocol !== "https:" || !GOOGLE_API_HOSTS.has(target.hostname)) throw new Error("Google API host not allowed.");
  const accessToken = options.accessToken ?? await refreshGoogleAccessToken(encryptedRefreshToken);
  const method = options.method ?? "GET";
  const attempts = method === "GET" ? options.attempts ?? MAX_READ_ATTEMPTS : 1;
  for (let attempt = 1; ; attempt += 1) {
    let failure: GoogleApiError;
    try {
      const response = await fetch(target, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(options.body ? { "Content-Type": "application/json" } : {}),
        },
        signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      });
      if (response.ok) return response.status === 204 ? undefined as T : await response.json() as T;
      failure = await googleFailure(response, target.hostname);
    } catch (error) {
      failure = googleSilence(error, target.hostname);
    }
    // Waiting 15 seconds more than once would keep the person waiting for nothing.
    if (!failure.passing || failure.googleCode === "tempo" || attempt >= attempts) throw failure;
    await pause(retryDelay(attempt));
  }
}

export async function revokeGoogleRefreshToken(encryptedRefreshToken: string) {
  const refreshToken = decryptGoogleRefreshToken(encryptedRefreshToken);
  const response = await fetch(GOOGLE_REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    body: new URLSearchParams({ token: refreshToken }),
  });
  if (!response.ok && response.status !== 400) {
    throw new HttpError(502, "O Google não confirmou a revogação. A conexão local não foi removida.");
  }
}
