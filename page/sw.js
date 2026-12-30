// Chrome wakes this file when an alert arrives, even while the page is closed
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("Sathi", {
    body: "A habit is waiting for you. Tap to open Sathi.",
    tag: "reminder",
    renotify: true,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("./"));
});
