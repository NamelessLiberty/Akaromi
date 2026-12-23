self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: "Notification", body: event.data.text() };
  }
  const title = data.title || "Notification";
  const options = {
    body: data.body || undefined,
    icon: data.icon || "/logo.png",
    image: data.image || undefined,
    tag: data.tag || data.notificationId || undefined,
    renotify: Boolean(data.renotify),
    actions: Array.isArray(data.actions) ? data.actions : undefined,
    data: {
      notificationId: data.notificationId,
      appId: data.appId,
      link: data.link,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const actionId = event.action;

  if (actionId && data.notificationId) {
    event.waitUntil(
      fetch("/elysia/eleuthia/notifications/" + encodeURIComponent(data.notificationId) + "/action", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actionId, payload: { fromPush: true } }),
      }).catch(() => {})
    );
    return;
  }

  const targetUrl = data.link || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.focus();
          if (data.link && "navigate" in client) return client.navigate(targetUrl);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
