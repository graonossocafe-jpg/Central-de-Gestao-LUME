/**
 * Mentorias coletivas na Hotmart (decisão 011).
 *
 * Toda terça às 8h a Lua confere a gravação da mentoria coletiva da segunda (19h30, sala fixa do
 * Meet) e prepara a aula da Hotmart: título "Mentoria LUME — tema — DD/MM/AAAA" e descrição curta.
 *
 * O que ela faz sozinha, só lendo:
 *  1. acha as reuniões daquela segunda na sala fixa pela API REST do Meet (escopo já usado na
 *     decisão 008) e as gravações de cada uma, com início, fim e o arquivo no Drive;
 *  2. escolhe UMA gravação completa, ou registra o impedimento (sem gravação, ainda processando,
 *     só trechos curtos, duas gravações longas, tema vazio). Nunca usa reunião de outro dia;
 *  3. com as credenciais da Hotmart, confere no módulo "Mentorias Ao Vivo" se a aula já existe,
 *     se está publicada e se tem vídeo (API oficial do Club, só leitura).
 *
 * O que ela NÃO faz: criar a aula nem enviar o vídeo. A API pública da Hotmart para a área de
 * membros só tem leitura (módulos, páginas, alunos e progresso). A publicação fica com uma pessoa,
 * com tudo pronto num cartão da caixa de entrada; depois, a conferência pela API confirma.
 *
 * Nada de nome de Iluminado, conversa ou transcrição passa por aqui: só horários, duração,
 * o id do arquivo no Drive e o tema que o mentor escreveu no evento.
 */
import { db, lumeInboxItems as inboxItems } from "@workspace/db";
import { findCalendarEvent, get as googleGet, googleFor, mentorsWithMeet, type Google } from "./lume-mentoria";
import { avisar } from "./notify";
import { logger } from "./logger";

const TZ = "America/Sao_Paulo";
const MEET_API = "https://meet.googleapis.com/v2";
const HOTMART_TOKEN_URL = "https://api-sec-vlc.hotmart.com/security/oauth/token";
const HOTMART_CLUB_API = "https://developers.hotmart.com/club/api/v1";
const HOTMART_TIMEOUT_MS = 15_000;

/** Terça às 8h em Brasília. */
export const HOTMART_WEEK_CRON = "TZ=America/Sao_Paulo 0 8 * * 2";
/** Uma gravação com menos que isso é trecho (a câmera caiu, alguém apertou gravar por engano). */
export const MIN_FULL_RECORDING_MINUTES = 20;
/** A gravação escolhida precisa cobrir boa parte da reunião em que foi feita. */
export const MIN_SESSION_COVERAGE = 0.6;
const NOTICE_TTL_SECONDS = 12 * 60 * 60;

const DEFAULTS = {
  productId: "7363140",
  moduleName: "Mentorias Ao Vivo",
};

// ---------------------------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------------------------

export function hotmartMentoriasEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.LUME_HOTMART_MENTORIAS?.trim() === "on";
}

const MEETING_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

export type HotmartConfig = {
  clientId: string;
  clientSecret: string;
  basic: string;
  subdomain: string;
  moduleId: string | null;
  moduleName: string;
  productId: string;
};

export function hotmartMentoriasConfig(env: NodeJS.ProcessEnv = process.env) {
  // A sala fica só nos Secrets: o repositório é público e o código do Meet abre a sala.
  const code = env.LUME_MENTORIA_COLETIVA_MEET?.trim().toLowerCase() ?? "";
  const clientId = env.HOTMART_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.HOTMART_CLIENT_SECRET?.trim() ?? "";
  const basic = env.HOTMART_BASIC?.trim() ?? "";
  const subdomain = env.HOTMART_CLUB_SUBDOMAIN?.trim() ?? "";
  const hotmart: HotmartConfig | null = clientId && clientSecret && basic && subdomain
    ? {
      clientId, clientSecret, basic, subdomain,
      moduleId: env.HOTMART_MENTORIAS_MODULE_ID?.trim() || null,
      moduleName: env.HOTMART_MENTORIAS_MODULE_NAME?.trim() || DEFAULTS.moduleName,
      productId: env.HOTMART_PRODUCT_ID?.trim() || DEFAULTS.productId,
    }
    : null;
  return { meetingCode: MEETING_CODE.test(code) ? code : null, hotmart };
}

// ---------------------------------------------------------------------------------------------
// Datas (sempre no fuso de São Paulo)
// ---------------------------------------------------------------------------------------------

export function spDay(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

const DAY_MS = 24 * 60 * 60_000;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));

/** A segunda-feira mais recente ANTES de hoje (na terça, é ontem). */
export function previousMonday(now: Date) {
  const today = spDay(now);
  const noon = new Date(`${today}T12:00:00Z`);
  const weekday = noon.getUTCDay(); // 0 domingo … 1 segunda
  const back = weekday === 1 ? 7 : (weekday + 6) % 7;
  return spDay(new Date(noon.getTime() - back * DAY_MS));
}

export function isMonday(day: string) {
  return isDay(day) && new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
}

export function brDate(day: string) {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

/** Da tarde da segunda até a madrugada de terça: a mentoria das 19h30 e uma sala reaberta depois. */
export function mondayWindow(day: string) {
  const start = new Date(`${day}T12:00:00-03:00`);
  return { start, end: new Date(start.getTime() + 16 * 60 * 60_000) };
}

// ---------------------------------------------------------------------------------------------
// Tema, título e descrição
// ---------------------------------------------------------------------------------------------

const MEET_SUFFIX = /\s+-\s+\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}\s+GMT[+-]\d{2}:\d{2}(\s+-\s+.*)?$/i;

/** "Mentoria LUME - Foco!" → "Foco!". "Mentoria LUME -" → null (o mentor não escreveu o tema). */
export function themeFromTitle(raw: string | null | undefined) {
  if (!raw) return null;
  const theme = raw
    .replace(MEET_SUFFIX, "")
    .replace(/\s*\(recurring\)\s*$/i, "")
    .trim()
    .replace(/^mentoria(\s+lume)?(?=$|[\s\-–—:])/i, "")
    .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return theme.length >= 2 ? theme.slice(0, 120) : null;
}

export function lessonTitle(theme: string, day: string) {
  return `Mentoria LUME — ${theme} — ${brDate(day)}`;
}

/** Breve e sem dado pessoal: nada de nome de quem participou, nada do que foi conversado. */
export function lessonDescription(theme: string, day: string) {
  return `Gravação da mentoria coletiva ao vivo da LUME de ${brDate(day)}. Tema: ${theme}.`;
}

// ---------------------------------------------------------------------------------------------
// Arquivos do Meet no Drive (regras para quando a origem for uma listagem de arquivos)
// ---------------------------------------------------------------------------------------------

export type MeetFileKind = "gravacao" | "anotacoes" | "chat" | "transcricao" | "participacao" | "outro";

/** O Meet nomeia "… - Recording", "… - Recording 2", "… - Chat", "… - Anotações do Gemini"… */
export function classifyMeetFile(title: string, mimeType?: string | null): MeetFileKind {
  const tail = title.split(/\s+-\s+/).at(-1)?.trim().toLowerCase() ?? "";
  if (/gemini|notes by gemini|anota/.test(tail)) return "anotacoes";
  if (/^chat(\s+\d+)?$/.test(tail)) return "chat";
  if (/transcri/.test(tail)) return "transcricao";
  if (/participa|attendance/.test(tail)) return "participacao";
  if (/^(recording|grava[cç][aã]o)(\s+\d+)?$/.test(tail) && (!mimeType || mimeType.startsWith("video/"))) return "gravacao";
  return "outro";
}

// ---------------------------------------------------------------------------------------------
// Escolha da gravação
// ---------------------------------------------------------------------------------------------

export type MeetRecording = {
  name: string;
  state: string;
  startTime?: string | null;
  endTime?: string | null;
  driveFileId?: string | null;
};
export type MeetSession = { name: string; startTime: string; endTime?: string | null; recordings: MeetRecording[] };

export type Impediment =
  | "sala_nao_configurada"
  | "google_desconectado"
  | "erro_google"
  | "sem_reuniao"
  | "sem_gravacao"
  | "processando"
  | "incompleta"
  | "duas_gravacoes"
  | "tema_vazio";

export const IMPEDIMENT_LABEL: Record<Impediment, string> = {
  sala_nao_configurada: "a sala do Meet da mentoria coletiva não está configurada",
  google_desconectado: "a conta Google com o Meet não está conectada à Central",
  erro_google: "o Google recusou a consulta",
  sem_reuniao: "não houve reunião na sala da mentoria coletiva",
  sem_gravacao: "a reunião não foi gravada",
  processando: "a gravação ainda está sendo processada pelo Google",
  incompleta: "só há trechos curtos ou incompletos da gravação",
  duas_gravacoes: "há duas gravações longas; decidir se viram uma ou duas aulas",
  tema_vazio: "o evento não tem tema escrito",
};

export type ChosenRecording = { name: string; driveFileId: string; startTime: string; endTime: string; minutes: number };

export type Decision =
  | { status: "pronta"; day: string; theme: string; lessonTitle: string; description: string; recording: ChosenRecording; notes: string[] }
  | { status: "impedida"; day: string; reason: Impediment; detail: string; notes: string[]; recording?: ChosenRecording };

const minutesBetween = (start?: string | null, end?: string | null) => {
  const a = Date.parse(start ?? ""), b = Date.parse(end ?? "");
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? Math.round((b - a) / 60_000) : null;
};

export function decideRecording(input: { day: string; sessions: MeetSession[]; eventSummary: string | null }): Decision {
  const { day } = input;
  const notes: string[] = [];
  const window = mondayWindow(day);
  // Só reuniões daquela segunda: um vídeo antigo nunca entra no lugar do que faltou.
  const sessions = input.sessions.filter((session) => {
    const at = Date.parse(session.startTime);
    return Number.isFinite(at) && at >= window.start.getTime() && at < window.end.getTime();
  });
  const block = (reason: Impediment, detail: string, recording?: ChosenRecording): Decision =>
    ({ status: "impedida", day, reason, detail, notes, ...(recording ? { recording } : {}) });

  if (!sessions.length) return block("sem_reuniao", `Nenhuma reunião na sala da mentoria em ${brDate(day)}.`);
  const all = sessions.flatMap((session) => session.recordings.map((recording) => ({ session, recording })));
  if (!all.length) return block("sem_gravacao", `${sessions.length === 1 ? "A reunião" : `As ${sessions.length} reuniões`} de ${brDate(day)} não ${sessions.length === 1 ? "tem" : "têm"} gravação.`);

  const pending = all.filter(({ recording }) => recording.state !== "FILE_GENERATED" || !recording.endTime);
  if (pending.length) return block("processando", `${pending.length} gravação(ões) ainda sem arquivo pronto no Drive.`);

  const measured = all.map(({ session, recording }) => ({
    session, recording, minutes: minutesBetween(recording.startTime, recording.endTime) ?? 0,
  }));
  const full = measured.filter(({ recording, minutes }) => minutes >= MIN_FULL_RECORDING_MINUTES && recording.driveFileId);
  for (const short of measured.filter((item) => !full.includes(item))) {
    notes.push(`Trecho de ${short.minutes} min ignorado.`);
  }
  if (!full.length) {
    const longest = Math.max(...measured.map((item) => item.minutes));
    return block("incompleta", `A gravação mais longa tem ${longest} min; o mínimo é ${MIN_FULL_RECORDING_MINUTES}.`);
  }
  if (full.length > 1) {
    return block("duas_gravacoes", `Gravações longas de ${full.map((item) => `${item.minutes} min`).join(" e ")}.`);
  }
  const [{ session, recording, minutes }] = full as [typeof full[number]];
  const chosen: ChosenRecording = {
    name: recording.name, driveFileId: recording.driveFileId as string,
    startTime: recording.startTime as string, endTime: recording.endTime as string, minutes,
  };
  const sessionMinutes = minutesBetween(session.startTime, session.endTime);
  if (sessionMinutes && sessionMinutes >= 30 && minutes / sessionMinutes < MIN_SESSION_COVERAGE) {
    return block("incompleta", `A gravação cobre ${minutes} de ${sessionMinutes} min da reunião.`, chosen);
  }
  const theme = themeFromTitle(input.eventSummary);
  if (!theme) return block("tema_vazio", "Escreva o tema no evento do Google Agenda (\"Mentoria LUME - tema\") ou informe na revisão.", chosen);
  return {
    status: "pronta", day, theme, lessonTitle: lessonTitle(theme, day), description: lessonDescription(theme, day), recording: chosen, notes,
  };
}

// ---------------------------------------------------------------------------------------------
// Hotmart Club: API oficial, só leitura
//   POST https://api-sec-vlc.hotmart.com/security/oauth/token (client_credentials, Basic)
//   GET  https://developers.hotmart.com/club/api/v1/modules?subdomain=…
//   GET  https://developers.hotmart.com/club/api/v1/modules/{module_id}/pages?subdomain=…
// ---------------------------------------------------------------------------------------------

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
export type ClubModule = { module_id?: string; name?: string; is_extra?: boolean };
export type ClubPage = { page_id?: string; name?: string; type?: string; is_published?: boolean; has_media?: boolean };

export class HotmartError extends Error {
  constructor(readonly status: number, readonly step: string) {
    super(`Hotmart recusou ${step} (${status}).`);
  }
}

async function hotmartJson<T>(fetcher: Fetcher, url: string, init: RequestInit, step: string): Promise<T> {
  const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(HOTMART_TIMEOUT_MS) });
  if (!response.ok) throw new HotmartError(response.status, step);
  return await response.json() as T;
}

export async function hotmartToken(config: HotmartConfig, fetcher: Fetcher = fetch) {
  const query = new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId, client_secret: config.clientSecret });
  const basic = /^basic\s/i.test(config.basic) ? config.basic : `Basic ${config.basic}`;
  const result = await hotmartJson<{ access_token?: string }>(fetcher, `${HOTMART_TOKEN_URL}?${query}`, {
    method: "POST", headers: { Authorization: basic, "Content-Type": "application/json" },
  }, "a autenticação");
  if (!result.access_token) throw new HotmartError(200, "a autenticação");
  return result.access_token;
}

const clubHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

export async function listClubModules(token: string, subdomain: string, fetcher: Fetcher = fetch) {
  const lists = await Promise.all([false, true].map((extra) =>
    hotmartJson<ClubModule[] | null>(fetcher, `${HOTMART_CLUB_API}/modules?${new URLSearchParams({ subdomain, is_extra: String(extra) })}`,
      { headers: clubHeaders(token) }, "a lista de módulos")));
  const byId = new Map<string, ClubModule>();
  for (const item of lists.flatMap((list) => list ?? [])) if (item.module_id) byId.set(item.module_id, item);
  return [...byId.values()];
}

export async function listClubPages(token: string, subdomain: string, moduleId: string, fetcher: Fetcher = fetch) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(moduleId)) throw new Error("Unexpected Hotmart module id.");
  return await hotmartJson<ClubPage[] | null>(fetcher, `${HOTMART_CLUB_API}/modules/${moduleId}/pages?${new URLSearchParams({ subdomain })}`,
    { headers: clubHeaders(token) }, "a lista de aulas") ?? [];
}

export function normalizeTitle(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[\s\-–—:|]+/g, " ").trim();
}

/** A aula daquela segunda: mesmo título, ou uma aula de mentoria com a mesma data no nome. */
export function findLesson(pages: ClubPage[], title: string, day: string) {
  const wanted = normalizeTitle(title);
  const exact = pages.find((page) => page.name && normalizeTitle(page.name) === wanted);
  if (exact) return exact;
  const dates = [brDate(day), brDate(day).slice(0, 5)];
  return pages.find((page) => {
    const name = normalizeTitle(page.name ?? "");
    return name.includes("mentoria") && dates.some((date) => (page.name ?? "").includes(date));
  }) ?? null;
}

export type LessonState = "nao_existe" | "publicada_com_video" | "existe_sem_video" | "existe_nao_publicada";

export function lessonState(page: ClubPage | null): LessonState {
  if (!page) return "nao_existe";
  if (page.is_published === false) return "existe_nao_publicada";
  if (page.has_media !== true) return "existe_sem_video";
  return "publicada_com_video";
}

export type HotmartCheck =
  | { checked: false; reason: string }
  | { checked: true; moduleName: string; state: LessonState; pageName: string | null };

export async function checkHotmart(config: HotmartConfig, title: string, day: string, fetcher: Fetcher = fetch): Promise<HotmartCheck> {
  try {
    const token = await hotmartToken(config, fetcher);
    let moduleId = config.moduleId;
    let moduleName = config.moduleName;
    if (!moduleId) {
      const wanted = normalizeTitle(config.moduleName);
      const found = (await listClubModules(token, config.subdomain, fetcher)).find((item) => item.name && normalizeTitle(item.name) === wanted);
      if (!found?.module_id) return { checked: false, reason: `módulo "${config.moduleName}" não encontrado no Club` };
      moduleId = found.module_id;
      moduleName = found.name ?? moduleName;
    }
    const page = findLesson(await listClubPages(token, config.subdomain, moduleId, fetcher), title, day);
    return { checked: true, moduleName, state: lessonState(page), pageName: page?.name ?? null };
  } catch (error) {
    // Só o código da recusa vai para o registro; o token e as credenciais nunca.
    const reason = error instanceof HotmartError ? error.message : "a Hotmart não respondeu";
    logger.warn({ status: error instanceof HotmartError ? error.status : null }, "Hotmart Club check failed");
    return { checked: false, reason };
  }
}

// ---------------------------------------------------------------------------------------------
// Google Meet: reuniões da sala fixa e gravações (só leitura)
// ---------------------------------------------------------------------------------------------

type RawRecord = { name?: string; startTime?: string; endTime?: string };
type RawRecording = { name?: string; state?: string; startTime?: string; endTime?: string; driveDestination?: { file?: string } };
const RECORD_NAME = /^conferenceRecords\/[A-Za-z0-9_-]{1,200}$/;

export async function listCollectiveSessions(google: Google, meetingCode: string, day: string): Promise<MeetSession[]> {
  if (!MEETING_CODE.test(meetingCode)) throw new Error("Unexpected meeting code.");
  const { start, end } = mondayWindow(day);
  const filter = `space.meeting_code = "${meetingCode}" AND start_time >= "${start.toISOString()}" AND start_time <= "${end.toISOString()}"`;
  const result = await googleGet<{ conferenceRecords?: RawRecord[] }>(google, `${MEET_API}/conferenceRecords?${new URLSearchParams({ filter, pageSize: "25" })}`);
  const sessions: MeetSession[] = [];
  for (const record of result.conferenceRecords ?? []) {
    if (!record.name || !RECORD_NAME.test(record.name) || !record.startTime) continue;
    const listed = await googleGet<{ recordings?: RawRecording[] }>(google, `${MEET_API}/${record.name}/recordings`);
    sessions.push({
      name: record.name,
      startTime: record.startTime,
      endTime: record.endTime ?? null,
      recordings: (listed.recordings ?? []).filter((item) => item.name).map((item) => ({
        name: item.name as string,
        state: item.state ?? "STATE_UNSPECIFIED",
        startTime: item.startTime ?? null,
        endTime: item.endTime ?? null,
        driveFileId: item.driveDestination?.file ?? null,
      })),
    });
  }
  return sessions.sort((a, b) => a.startTime.localeCompare(b.startTime));
}

// ---------------------------------------------------------------------------------------------
// A rodada: preparar, conferir na Hotmart e deixar tudo pronto para a pessoa publicar
// ---------------------------------------------------------------------------------------------

export type HotmartAction = "nenhuma" | "publicar" | "ja_publicada" | "completar_aula";

export type MentoriaHotmartReport = {
  day: string;
  mentorUserId: string | null;
  decision: Decision;
  hotmart: HotmartCheck;
  action: HotmartAction;
};

export function actionFor(decision: Decision, hotmart: HotmartCheck): HotmartAction {
  if (decision.status !== "pronta") return "nenhuma";
  if (!hotmart.checked) return "publicar";
  if (hotmart.state === "publicada_com_video") return "ja_publicada";
  if (hotmart.state === "nao_existe") return "publicar";
  return "completar_aula";
}

type Deps = { fetcher?: Fetcher; env?: NodeJS.ProcessEnv };

export async function prepareMentoriaHotmart(scope: string, day: string, deps: Deps = {}): Promise<MentoriaHotmartReport> {
  const env = deps.env ?? process.env;
  const config = hotmartMentoriasConfig(env);
  const notChecked: HotmartCheck = { checked: false, reason: config.hotmart ? "não conferida: não há gravação pronta" : "credenciais da Hotmart não configuradas" };
  const blocked = (reason: Impediment, detail: string, mentorUserId: string | null = null): MentoriaHotmartReport =>
    ({ day, mentorUserId, decision: { status: "impedida", day, reason, detail, notes: [] }, hotmart: notChecked, action: "nenhuma" });

  if (!isMonday(day)) throw new Error("A mentoria coletiva é na segunda: informe uma segunda-feira (AAAA-MM-DD).");
  const meetingCode = config.meetingCode;
  if (!meetingCode) return blocked("sala_nao_configurada", "Defina LUME_MENTORIA_COLETIVA_MEET nos Secrets com o código da sala (abc-defg-hij).");
  const mentors = await mentorsWithMeet(scope);
  if (!mentors.length) return blocked("google_desconectado", "Conecte as transcrições do Meet na página Iluminados, com a conta que organiza a mentoria.");

  let fallback: MentoriaHotmartReport | null = null;
  for (const mentorUserId of mentors) {
    let decision: Decision;
    try {
      const access = await googleFor(scope, mentorUserId);
      if (!access) continue;
      const sessions = await listCollectiveSessions(access.google, meetingCode, day);
      if (!sessions.length) {
        fallback ??= blocked("sem_reuniao", `Nenhuma reunião na sala da mentoria em ${brDate(day)}.`, mentorUserId);
        continue;
      }
      const event = await findCalendarEvent(access.google, access.calendarId, meetingCode, new Date(sessions[0]!.startTime)).catch(() => null);
      decision = decideRecording({ day, sessions, eventSummary: event?.summary ?? null });
    } catch (error) {
      logger.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Collective mentoria lookup failed for one mentor");
      fallback ??= blocked("erro_google", "O Google recusou a consulta às reuniões; tente de novo ou reconecte o Meet.", mentorUserId);
      continue;
    }
    const hotmart = decision.status === "pronta" && config.hotmart
      ? await checkHotmart(config.hotmart, decision.lessonTitle, day, deps.fetcher)
      : notChecked;
    return { day, mentorUserId, decision, hotmart, action: actionFor(decision, hotmart) };
  }
  return fallback ?? blocked("google_desconectado", "Nenhuma conta conectada conseguiu consultar o Meet.");
}

/** O cartão fica só na caixa de entrada de quem organiza a mentoria. */
export function inboxCardTitle(report: MentoriaHotmartReport) {
  const { decision } = report;
  if (decision.status === "pronta") {
    const link = `drive.google.com/file/d/${decision.recording.driveFileId}`;
    const verb = report.action === "completar_aula" ? "completar na Hotmart (aula sem vídeo ou não publicada)" : "subir na Hotmart";
    return `${verb}: "${decision.lessonTitle}" · ${link}`.slice(0, 200);
  }
  return `Hotmart: mentoria de ${brDate(report.day)} não publicada, ${IMPEDIMENT_LABEL[decision.reason]}`.slice(0, 200);
}

/** Genérico de propósito: aparece na tela bloqueada. */
export function noticeBody(report: MentoriaHotmartReport) {
  if (report.action === "publicar" || report.action === "completar_aula") return "A gravação da mentoria coletiva está pronta para subir na Hotmart.";
  if (report.decision.status === "impedida") return "A mentoria coletiva não foi para a Hotmart. Abra para ver o motivo.";
  return null;
}

/** Terça às 8h. Uma vez por segunda: o cartão tem id fixo, então repetir a rodada não duplica nada. */
export async function runHotmartWeek(scope: string, now = new Date(), deps: Deps = {}) {
  const day = previousMonday(now);
  const report = await prepareMentoriaHotmart(scope, day, deps);
  logger.info({
    day, status: report.decision.status, reason: report.decision.status === "impedida" ? report.decision.reason : null,
    action: report.action, hotmartChecked: report.hotmart.checked,
  }, "Collective mentoria Hotmart check");
  if (!report.mentorUserId || report.action === "ja_publicada") return { day, action: report.action, created: false };
  const [created] = await db.insert(inboxItems).values({
    id: `hotmart-mentoria-${day}`,
    scope,
    ownerId: report.mentorUserId,
    title: inboxCardTitle(report),
  }).onConflictDoNothing().returning({ id: inboxItems.id });
  const body = noticeBody(report);
  if (created && body) {
    await avisar(scope, report.mentorUserId, { title: "Mentoria na Hotmart", body, url: "/app", tag: "hotmart", ttlSeconds: NOTICE_TTL_SECONDS });
  }
  return { day, action: report.action, created: Boolean(created) };
}
