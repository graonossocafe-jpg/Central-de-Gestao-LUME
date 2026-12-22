import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import webpush from "web-push";
import { db, lumePushSubscriptions } from "@workspace/db";
import { HttpError } from "../lume-context";
import { logger } from "../logger";

/**
 * Avisos fora do app (decisão 003): Web Push, padrão aberto e grátis.
 * Interface: avisar(pessoa, aviso curto). Trocar de canal muda só este arquivo.
 *
 * O texto do aviso é sempre genérico: ele aparece na tela bloqueada, então nunca leva
 * o conteúdo do combinado, da tarefa ou da reunião. O detalhe só aparece dentro da Central.
 */
export function notifyConfig(env: NodeJS.ProcessEnv = process.env) {
  const publicKey = env.LUME_VAPID_PUBLIC_KEY?.trim() || null;
  const privateKey = env.LUME_VAPID_PRIVATE_KEY?.trim() || null;
  const subject = env.LUME_VAPID_SUBJECT?.trim() || "https://lume-lua.com";
  return { enabled: Boolean(publicKey && privateKey), publicKey, privateKey, subject };
}

/** Only the push services of the real browsers: the server never posts to an address someone made up. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isAllowedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string }; device?: string | null };

export async function saveSubscription(scope: string, userId: string, input: PushSubscriptionInput) {
  if (!isAllowedPushEndpoint(input.endpoint)) throw new HttpError(400, "Este navegador não pode receber avisos da Central.");
  // The same browser moving to another account belongs to the new account only.
  await db.insert(lumePushSubscriptions).values({
    id: randomUUID(), scope, userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth,
    device: input.device?.slice(0, 80) ?? null,
  }).onConflictDoUpdate({
    target: lumePushSubscriptions.endpoint,
    set: { scope, userId, p256dh: input.keys.p256dh, auth: input.keys.auth, device: input.device?.slice(0, 80) ?? null, failures: 0 },
  });
}

export async function removeSubscription(scope: string, userId: string, endpoint: string) {
  await db.delete(lumePushSubscriptions).where(and(
    eq(lumePushSubscriptions.scope, scope), eq(lumePushSubscriptions.userId, userId), eq(lumePushSubscriptions.endpoint, endpoint),
  ));
}

export async function countSubscriptions(scope: string, userId: string) {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(lumePushSubscriptions)
    .where(and(eq(lumePushSubscriptions.scope, scope), eq(lumePushSubscriptions.userId, userId)));
  return row?.count ?? 0;
}

/** `ttlSeconds`: how long the push service keeps trying a phone that is off. One hour unless told otherwise. */
export type Notice = { title: string; body: string; url: string; tag: string; ttlSeconds?: number };
type Sender = (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;

let senderForTests: Sender | null = null;
export function setPushSenderForTests(sender: Sender | null) {
  senderForTests = sender;
}

/** Sends a short notice to every browser the person allowed. Never throws: a failed notice only means "see it in the app". */
export async function avisar(scope: string, userId: string, { ttlSeconds, ...notice }: Notice) {
  const config = notifyConfig();
  if (!senderForTests && !config.enabled) return { sent: 0, skipped: "nao_configurado" as const };
  const rows = await db.select().from(lumePushSubscriptions)
    .where(and(eq(lumePushSubscriptions.scope, scope), eq(lumePushSubscriptions.userId, userId)));
  const send: Sender = senderForTests ?? ((subscription, payload) => webpush.sendNotification(subscription, payload, {
    TTL: ttlSeconds ?? 60 * 60,
    urgency: "normal",
    topic: notice.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
    vapidDetails: { subject: config.subject, publicKey: config.publicKey!, privateKey: config.privateKey! },
  }));
  let sent = 0;
  for (const row of rows) {
    if (!isAllowedPushEndpoint(row.endpoint)) continue;
    try {
      await send({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, JSON.stringify(notice));
      sent += 1;
      await db.update(lumePushSubscriptions).set({ lastSuccessAt: new Date(), failures: 0 }).where(eq(lumePushSubscriptions.id, row.id));
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410 || row.failures >= 4) {
        // The browser dropped this subscription (or it keeps failing): stop trying.
        await db.delete(lumePushSubscriptions).where(eq(lumePushSubscriptions.id, row.id));
      } else {
        await db.update(lumePushSubscriptions).set({ failures: row.failures + 1 }).where(eq(lumePushSubscriptions.id, row.id));
      }
      logger.warn({ status: status ?? null }, "Aviso no navegador não entregue");
    }
  }
  return { sent, skipped: null };
}
