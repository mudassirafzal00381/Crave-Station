// Part of the service worker: shows the message and opens the dashboard.
/* global self, clients */
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { /* an empty message still has to be shown */ }
  event.waitUntil(self.registration.showNotification(String(d.title || 'Crave Station'), {
    body: String(d.body || 'There is a new alert'), icon: '/icon.png', badge: '/icon.png', tag: String(d.tag || 'alert'), data: { url: '/owner' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).pathname.startsWith('/owner'));
    return open ? open.focus() : clients.openWindow('/owner');
  }));
});
