import { get, post, remove } from './api';

/** Something worth telling the team. `path` is where it leads in the app, `tag` what it is about. */
export interface Notice { kind: string; title: string; text: string; path: string; tag: string }

/** 'always': notifications also arrive while the app is closed. 'open': this browser only shows them while the app is open in it. */
export type Reach = 'always' | 'open';

const ON_IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const device = ON_IPHONE ? 'iphone' : /Android/.test(navigator.userAgent) ? 'android' : 'computer';

/** Started from the home screen, not in a tab of the browser. */
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Why this device cannot show notifications, or null if it can. */
export function obstacle(): string | null {
  if (!window.isSecureContext) return 'Notifications need a secure address, one that starts with https. You get it when you put the app online.';
  if (ON_IPHONE && !isInstalled()) return 'On an iPhone or iPad, first put the app on your home screen and open it from there.';
  if (!('Notification' in window && 'serviceWorker' in navigator)) return 'This browser cannot show notifications. Try Chrome, Edge, Firefox or Safari.';
  if (Notification.permission === 'denied') return 'Your browser blocks notifications from this app. Allow them for this page in its settings.';
  return null;
}

const bytesOf = (base64url: string) => Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const isSame = (a: ArrayBuffer | null, b: Uint8Array) => a?.byteLength === b.length && new Uint8Array(a).every((byte, i) => byte === b[i]);
const worker = async () => (await navigator.serviceWorker?.getRegistration('/admin').catch(() => undefined)) ?? null;

/**
 * Signs this browser up for notifications. Safe to repeat, and worth it at every start: the browser may
 * have a new address, and the server may have forgotten the old one.
 */
export async function signUp(): Promise<Reach> {
  await navigator.serviceWorker.register('/sw.js', { scope: '/admin' });
  const { pushManager } = await navigator.serviceWorker.ready;
  if (!pushManager) return 'open';
  const key = bytesOf((await get<{ key: string }>('/push')).key);
  let subscription = await pushManager.getSubscription();
  if (subscription && !isSame(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  // Some browsers and company networks do without the service that wakes up closed apps. The browser may go
  // on trying for minutes. If it gets there in the end, the next start of the app finds out.
  const trying = pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => null);
  subscription ??= await Promise.race([trying, new Promise<null>((done) => setTimeout(done, 15_000, null))]);
  if (!subscription) return 'open';
  await post('/push', subscription.toJSON());
  return 'always';
}

export async function signOff() {
  const subscription = await (await worker())?.pushManager?.getSubscription();
  await subscription?.unsubscribe();
  await remove('/push');
}

/** Shows a notification from the open app. */
export const showHere = async (notice: Notice & { always?: boolean }) => (await worker())?.active?.postMessage(notice);

/** Tapping a notification while the app is open leads to that part of it. */
export function onTap(go: (path: string) => void) {
  const listen = ({ data }: MessageEvent) => data?.goTo && go(data.goTo);
  navigator.serviceWorker?.addEventListener('message', listen);
  return () => navigator.serviceWorker?.removeEventListener('message', listen);
}

// ---- Putting the app on the device

interface InstallOffer extends Event { prompt: () => Promise<{ outcome: string }> }
let offer: InstallOffer | null = null;
const watchers = new Set<() => void>();
const setOffer = (next: InstallOffer | null) => {
  offer = next;
  watchers.forEach((tell) => tell());
};
// The browser says once, early on, that the app can be installed. The button for it comes later.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  setOffer(event as InstallOffer);
});
window.addEventListener('appinstalled', () => setOffer(null));

export const installOffer = {
  now: () => offer,
  watch: (tell: () => void) => {
    watchers.add(tell);
    return () => void watchers.delete(tell);
  },
  async take() {
    // Each offer works once.
    const answer = await offer?.prompt();
    setOffer(null);
    return answer?.outcome === 'accepted';
  },
};
