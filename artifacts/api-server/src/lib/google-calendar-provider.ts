import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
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

async function parseGoogleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(502, "O Google recusou a conexão. Reconecte sua conta e tente novamente.");
    }
    if (response.status === 404 || response.status === 410) throw new HttpError(404, "O encontro não foi encontrado na Agenda Google.");
    if (response.status === 409) throw new HttpError(409, "O evento já existe na Agenda Google.");
    throw new HttpError(502, "Não foi possível sincronizar com o Google Agenda.");
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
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
  const response = await fetch(GOOGLE_TOKEN_URL, {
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
  if (!response.ok) throw new HttpError(502, "A autorização do Google expirou. Reconecte sua conta.");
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

/** Calls a Google API on behalf of a connected account. Only Google's own API hosts are allowed. */
export async function googleApiRequest<T>(
  encryptedRefreshToken: string,
  url: string,
  options: { method?: string; body?: unknown; accessToken?: string } = {},
): Promise<T> {
  const target = new URL(url);
  if (target.protocol !== "https:" || !GOOGLE_API_HOSTS.has(target.hostname)) throw new Error("Google API host not allowed.");
  const accessToken = options.accessToken ?? await refreshGoogleAccessToken(encryptedRefreshToken);
  const response = await fetch(target, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  return parseGoogleResponse<T>(response);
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
