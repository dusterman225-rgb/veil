// Veil's service worker. It does two jobs: show phone alerts, and clear anything the old Veil left in this browser.
// It does NOT cache pages or answer requests, so the app always loads fresh from the network.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (k) { return Promise.all(k.map(function (x) { return caches.delete(x); })); }).then(function () { return self.clients.claim(); }));
});
// The alert wording is fixed by the server ("New message" or "Incoming video call"). Nothing about the message is ever included.
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  var t = String(d.t || 'Veil').slice(0, 60), call = /call/i.test(t);
  // If Veil is open and on screen right now, the person already sees the message (or the call ringing), so no alert is shown.
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if (list[i].visibilityState === 'visible' && list[i].focused) return; }
    return self.registration.showNotification(t, { body: String(d.b || '').slice(0, 120), tag: call ? 'veil-call' : 'veil-msg', renotify: true, requireInteraction: call, icon: 'icon.svg', badge: 'icon.svg' });
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
    return self.clients.openWindow('./');
  }));
});
