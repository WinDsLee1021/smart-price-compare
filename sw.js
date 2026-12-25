/**
 * PriceRadar 比價雷達 — Service Worker v14
 * 支援：
 * 1. PWA 加入主畫面與網路優先快取
 * 2. 標準背景 Web Push 推播接收（關閉網頁仍可收到雲端 Cron 降價通知）
 * 3. 點擊推播通知直接開啟對應低價賣場連結
 */

const CACHE_NAME = "priceradar-v14";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/apple-touch-icon.png"
];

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
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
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

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon || "./assets/icon-192.png",
      badge: "./assets/favicon-32.png",
      tag: data.tag || "priceradar-alert",
      renotify: true,
      data: { url: data.url || "./" }
    })
  );
});

// 點擊通知直接導向低價賣場（或開啟比價網站）
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "./";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      if (targetUrl.startsWith("http") && !targetUrl.startsWith(self.location.origin)) {
        return clients.openWindow(targetUrl);
      }
      for (const client of windowClients) {
        if ("focus" in client) return client.focus();
      }
      return clients.openWindow(targetUrl);
    })
  );
});
