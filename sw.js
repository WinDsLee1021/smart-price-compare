/**
 * PriceRadar 比價雷達 — Service Worker v19
 * 支援：
 * 1. PWA 加入主畫面與完整核心靜態資源預快取（網路優先＋安全離線降級）
 * 2. 標準背景 Web Push 推播接收（關閉網頁仍可收到雲端 Cron 降價通知）
 * 3. 點擊推播通知安全驗證協議與同源比對後導向低價賣場
 */

const CACHE_NAME = "priceradar-v19";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.json?v=20261226-19",
  "./styles.css?v=20261225-18",
  "./data.js?v=20261225-18",
  "./app.js?v=20261225-18",
  "./assets/favicon-32.png?v=20261226-19",
  "./assets/icon-192.png?v=20261226-19",
  "./assets/icon-512.png?v=20261226-19",
  "./assets/apple-touch-icon.png?v=20261226-19"
];

function resolveSafeHttpUrl(rawUrl, fallbackPath = "./") {
  const scopeBase = (self.registration && self.registration.scope) || self.location.href;
  try {
    const parsed = new URL(rawUrl || fallbackPath, scopeBase);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed;
    }
  } catch {}
  return new URL(fallbackPath, scopeBase);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (event.request.cache === "only-if-cached" && event.request.mode !== "same-origin") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.includes("/api/")) {
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === "navigate") {
          const fallbackDoc = await caches.match("./index.html");
          if (fallbackDoc) return fallbackDoc;
        }
        return new Response("Offline", {
          status: 503,
          statusText: "Service Unavailable",
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      })
  );
});

// 接收來自 Cloudflare Workers 的加密背景 Web Push 通知
self.addEventListener("push", (event) => {
  let data = {
    title: "🔔 PriceRadar 到價提醒",
    body: "您追蹤的商品出現最新低價或特價，點擊查看！",
    url: "./",
    icon: "./assets/icon-192.png",
    tag: "priceradar-alert"
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    } catch {
      data.body = event.data.text() || data.body;
    }
  }

  const safeIcon = resolveSafeHttpUrl(data.icon, "./assets/icon-192.png").href;
  const safeBadge = resolveSafeHttpUrl("./assets/favicon-32.png", "./assets/favicon-32.png").href;
  const safeTargetUrl = resolveSafeHttpUrl(data.url, "./").href;

  event.waitUntil(
    self.registration.showNotification(String(data.title || "🔔 PriceRadar 到價提醒"), {
      body: String(data.body || ""),
      icon: safeIcon,
      badge: safeBadge,
      tag: String(data.tag || "priceradar-alert"),
      renotify: true,
      data: { url: safeTargetUrl }
    })
  );
});

// 點擊通知安全驗證協議與同源後導向低價賣場（或開啟比價網站）
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || "./";
  const targetParsed = resolveSafeHttpUrl(rawUrl, "./");

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windowClients) => {
      if (targetParsed.origin !== self.location.origin) {
        return clients.openWindow(targetParsed.href);
      }
      for (const client of windowClients) {
        if ("focus" in client) {
          if (client.url !== targetParsed.href && "navigate" in client) {
            try {
              await client.navigate(targetParsed.href);
            } catch {}
          }
          return client.focus();
        }
      }
      return clients.openWindow(targetParsed.href);
    })
  );
});
