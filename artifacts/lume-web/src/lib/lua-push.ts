import { removeLuaPushSubscription, saveLuaPushSubscription } from '@workspace/api-client-react';

/**
 * Avisos da Lua no navegador (Web Push). A permissão só é pedida num toque da pessoa:
 * no iPhone, se ela negar, o aparelho não pergunta de novo.
 */
export type PushSupport = 'ok' | 'sem_suporte' | 'iphone_tela_inicial' | 'bloqueado';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'sem_suporte';
  // On the iPhone, notices only exist for the Central added to the Home Screen (iOS 16.4+).
  if (isIos() && !isStandalone()) return 'iphone_tela_inicial';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'sem_suporte';
  if (Notification.permission === 'denied') return 'bloqueado';
  return 'ok';
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const base = import.meta.env.BASE_URL;
  void navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => undefined);
}

function keyBytes(base64: string) {
  const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

async function registration() {
  registerServiceWorker();
  return navigator.serviceWorker.ready;
}

export async function currentPushSubscription() {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return null;
  const ready = await registration();
  return ready.pushManager.getSubscription();
}

function deviceLabel() {
  const agent = navigator.userAgent;
  const system = /android/i.test(agent) ? 'Android' : isIos() ? 'iPhone' : /mac/i.test(agent) ? 'Mac' : /windows/i.test(agent) ? 'Windows' : 'Navegador';
  const browser = /edg\//i.test(agent) ? 'Edge' : /chrome|crios/i.test(agent) ? 'Chrome' : /firefox|fxios/i.test(agent) ? 'Firefox' : /safari/i.test(agent) ? 'Safari' : '';
  return `${system}${browser ? ` · ${browser}` : ''}`;
}

/** Called from a tap: asks permission, subscribes this browser and tells the Central. */
export async function enablePush(publicKey: string) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return false;
  const ready = await registration();
  const subscription = await ready.pushManager.getSubscription()
    ?? await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
  await saveLuaPushSubscription({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, device: deviceLabel() });
  return true;
}

export async function disablePush() {
  const subscription = await currentPushSubscription();
  if (!subscription) return;
  await removeLuaPushSubscription({ endpoint: subscription.endpoint }).catch(() => undefined);
  await subscription.unsubscribe().catch(() => undefined);
}
