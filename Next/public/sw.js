const SAFE_NOTIFICATION_ID_RE = /^[A-Za-z0-9_-]+$/;

function resolveSameOriginUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = new URL(value, self.location.origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.origin !== self.location.origin) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: "Notification", body: event.data.text() };
  }
  const title = data.title || "Notification";
  const safeIcon = resolveSameOriginUrl(data.icon) || "/logo.png";
  const safeImage = resolveSameOriginUrl(data.image) || undefined;
  const safeLink = resolveSameOriginUrl(data.link) || undefined;
  const options = {
    body: data.body || undefined,
    icon: safeIcon,
    image: safeImage,
    tag: data.tag || data.notificationId || undefined,
    renotify: Boolean(data.renotify),
    actions: Array.isArray(data.actions) ? data.actions : undefined,
    data: {
      notificationId: data.notificationId,
      appId: data.appId,
      link: safeLink,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const actionId = event.action;

  if (actionId) {
    if (typeof data.notificationId !== "string" || !SAFE_NOTIFICATION_ID_RE.test(data.notificationId)) {
      return;
    }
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

  const safeLink = resolveSameOriginUrl(data.link);
  const targetUrl = safeLink || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.focus();
          if (safeLink && "navigate" in client) return client.navigate(targetUrl);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
