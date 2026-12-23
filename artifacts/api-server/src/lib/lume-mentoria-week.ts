/**
 * Terça às 8h (decisão 008): a Lua busca as mentorias da semana, lê uma por vez e, às 8h em ponto,
 * manda UM aviso para o mentor. Sem nada para revisar, não manda nada.
 *
 * Cada leitura é uma etapa própria do agendador: se uma falhar, as outras seguem. O que passa pelo
 * Inngest são só ids e contagens, nunca nome, combinado ou trecho da conversa.
 */
import { discoverMentoria, expireMentoria, mentorsWithMeet, pendingMentoria, processMentoriaTranscript, retryableMentoria } from "./lume-mentoria";
import { avisar } from "./notify";
import { logger } from "./logger";

/** Terça às 7h30: meia hora para ler tudo antes do aviso das 8h. */
export const MENTORIA_WEEK_CRON = "TZ=America/Sao_Paulo 30 7 * * 2";
const NOTICE_HOUR = "08:00:00-03:00";
/** The notice waits for a phone that is off or without signal, instead of being lost. */
const NOTICE_TTL_SECONDS = 12 * 60 * 60;

/** The part of an Inngest step this uses, so the tests can run it without Inngest. */
export type WeekStep = {
  run<T>(id: string, work: () => Promise<T>): Promise<unknown>;
  sleep(id: string, time: string): Promise<void>;
  sleepUntil(id: string, time: Date): Promise<void>;
};

export function noticeTime(now: Date) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return new Date(`${day}T${NOTICE_HOUR}`);
}

/** Generic on purpose: it shows on the lock screen, so no name and no agreement. */
export function weekNotice(pending: { ready: number; toConfirm: number; failed: number }, googleOk: boolean, missing = false) {
  if (!googleOk) return "A conexão com o Google caiu, e a Lua não conseguiu buscar as mentorias. Abra para conectar de novo.";
  if (pending.ready && pending.toConfirm) return "As mentorias da semana estão prontas para você revisar. Em alguma, falta você dizer quem estava.";
  if (pending.ready) return "As mentorias da semana estão prontas para você revisar.";
  if (pending.toConfirm) return "Falta você dizer quem estava na mentoria para a Lua preparar os combinados.";
  if (pending.failed) return "A Lua não conseguiu ler uma mentoria. Abra para tentar de novo.";
  if (missing) return "O Google não entregou uma das reuniões da semana. Abra para buscar de novo.";
  return null;
}

async function find(scope: string, mentorUserId: string) {
  try {
    const { toRead, failed } = await discoverMentoria(scope, mentorUserId);
    return { ok: true, missing: failed > 0, toRead: [...toRead, ...await retryableMentoria(scope, mentorUserId)] };
  } catch (error) {
    logger.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Weekly mentoria search failed for one mentor");
    return { ok: false, missing: false, toRead: [] as string[] };
  }
}

export async function runMentoriaWeek(step: WeekStep, scope: string) {
  const start = await step.run("comecar", async () => ({ at: noticeTime(new Date()).toISOString(), mentors: await mentorsWithMeet(scope) })) as { at: string; mentors: string[] };
  const results: Array<{ mentor: string; ok: boolean; missing: boolean }> = [];
  for (const [index, mentor] of start.mentors.entries()) {
    let found = await step.run(`buscar-${index}`, () => find(scope, mentor)) as Awaited<ReturnType<typeof find>>;
    if (!found.ok || found.missing) {
      await step.sleep(`esperar-${index}`, "5m");
      const again = await step.run(`buscar-de-novo-${index}`, () => find(scope, mentor)) as Awaited<ReturnType<typeof find>>;
      // What the first search found is still waiting to be read.
      found = { ok: found.ok || again.ok, missing: again.ok ? again.missing : found.missing, toRead: [...found.toRead, ...again.toRead] };
    }
    for (const rowId of found.toRead) {
      await step.run(`ler-${rowId}`, async () => { await processMentoriaTranscript(scope, rowId); return null; });
    }
    results.push({ mentor, ok: found.ok, missing: found.missing });
  }
  await step.sleepUntil("oito-horas", new Date(start.at));
  for (const [index, { mentor, ok, missing }] of results.entries()) {
    await step.run(`avisar-${index}`, async () => {
      // A reading that got stuck becomes an error here, so the notice mentions it instead of staying silent.
      await expireMentoria(scope);
      const body = weekNotice(await pendingMentoria(scope, mentor), ok, missing);
      if (body) await avisar(scope, mentor, { title: "Mentorias da semana", body, url: "/app/iluminados", tag: "mentoria", ttlSeconds: NOTICE_TTL_SECONDS });
      return Boolean(body);
    });
  }
}
