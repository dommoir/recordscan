// RecordScan. Copyright (c) 2026 Dom Moir. All rights reserved. See LICENSE.
// Written by Dom Moir. Copying, resale or redistribution is not permitted.

// RecordScan background worker. Its one job is to show a sale alert when the server sends one,
// even when the app is closed. It does not cache pages. It does keep a one-line note of the last alert it received,
// so the app can say whether an alert reached this device.
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

var seq = 0;

// Written before the alert is shown, so even if showing fails there is a record that it arrived.
// Neither of these may ever stop the alert being shown, so each one catches everything.
function remember(d) {
  try {
    return self.caches.open("rs-push").then(function (c) {
      return c.put("/last-push", new Response(JSON.stringify({ at: Date.now(), title: d.title || "", tag: d.tag || "" }), { headers: { "content-type": "application/json" } }));
    }).catch(function () {});
  } catch (err) { return Promise.resolve(); }
}
// ...and passed to any open window, so the app can show it at once
function tell(d) {
  try {
    return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (all) {
      all.forEach(function (c) { try { c.postMessage({ type: "push", at: Date.now(), title: d.title || "", tag: d.tag || "" }); } catch (err) {} });
    }).catch(function () {});
  } catch (err) { return Promise.resolve(); }
}

self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  if (!d || typeof d !== "object") d = {};
  e.waitUntil((async function () {
    var note = Promise.all([remember(d), tell(d)]);
    if (typeof d.count === "number" && self.navigator && self.navigator.setAppBadge) {
      try { await (d.count > 0 ? self.navigator.setAppBadge(d.count) : self.navigator.clearAppBadge()); } catch (err) {}
    }
    // A phone insists every push shows something, so always show it. Each one gets its own tag: a repeated tag
    // would replace the notification already on the screen, quietly and without a new banner.
    try {
      await self.registration.showNotification(d.title || "RecordScan", {
        body: d.body || "",
        tag: (d.tag || "recordscan") + "-" + Date.now() + "-" + (seq++),
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        data: { url: d.url || "/" },
      });
    } finally {
      // Even if showing it fails, the note that it arrived is finished before the worker is allowed to stop
      await note;
    }
  })());
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil((async function () {
    var all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (var i = 0; i < all.length; i++) {
      if ("focus" in all[i]) {
        await all[i].focus();
        try { if (all[i].navigate) await all[i].navigate(url); } catch (err) {}
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
