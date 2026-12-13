// Messages on the phone (web push) for voids, refunds, large discounts and cash
// shortages. Optional: works only after the owner has set the keys on the
// server (docs/OWNER-DASHBOARD.md).
import { fetchPushKey, removePushSubscription, savePushSubscription } from '../data/owner';

/** install: an iPhone allows messages only for an app on the home screen. */
export type PushState = 'unsupported' | 'install' | 'not_set_up' | 'blocked' | 'off' | 'on';

export const isStandalone = () =>
  (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || (navigator as { standalone?: boolean }).standalone === true;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const registration = async () => (await navigator.serviceWorker.getRegistration()) ?? null;

export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '='));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return isIos() && !isStandalone() ? 'install' : 'unsupported';
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (await reg.pushManager.getSubscription()) return 'on';
  return (await fetchPushKey()) ? 'off' : 'not_set_up';
}

export async function enablePush(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'blocked' : 'off';
  const [reg, key] = [await registration(), await fetchPushKey()];
  if (!reg || !key) return 'not_set_up';
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  try {
    await savePushSubscription(sub.toJSON());
  } catch (e) {
    await sub.unsubscribe().catch(() => undefined);
    throw e;
  }
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await removePushSubscription(sub.endpoint);
    await sub.unsubscribe();
  }
  return 'off';
}
