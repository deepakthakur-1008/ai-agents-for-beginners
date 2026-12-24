/*
 * Shows notifications while the app is closed or in the background, and opens the right page when
 * someone taps one. It keeps nothing and leaves every request of the app alone.
 */
const SAFARI = /AppleWebKit/.test(navigator.userAgent) && !/Chrom(e|ium)/.test(navigator.userAgent);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** The open windows of the app, the one that was used last first. */
async function windows() {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.filter((window) => /^\/admin(\/|$)/.test(new URL(window.url).pathname));
}

async function show({ title, text, path, tag, quiet = false, always = false, unread }) {
  if (unread !== undefined) await self.navigator.setAppBadge?.(unread).catch(() => {});
  // Whoever has the app in front of them sees and hears it there. Safari wants a notification every time.
  if (!always && !SAFARI && (await windows()).some((window) => window.visibilityState === 'visible')) return;
  await self.registration.showNotification(title, { body: text, tag, renotify: !quiet, silent: quiet, icon: '/icon-192.png', badge: '/badge.png', data: { path } });
}

async function open(path) {
  const [window] = await windows();
  if (!window) return self.clients.openWindow(`/admin${path}`);
  window.postMessage({ goTo: path });
  return window.focus();
}

/** The browser gave this device a new address. Without telling the server, nothing would arrive any more. */
async function renew({ oldSubscription, newSubscription }) {
  const fresh = newSubscription ?? (await self.registration.pushManager.subscribe(oldSubscription.options));
  await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fresh) });
}

self.addEventListener('push', (event) => event.waitUntil(show(event.data.json())));
// The app asks for this itself in browsers that take no notifications for closed apps.
self.addEventListener('message', (event) => event.waitUntil(show(event.data)));
self.addEventListener('pushsubscriptionchange', (event) => event.waitUntil(renew(event)));
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data.path));
});
