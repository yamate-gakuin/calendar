// オフラインでも開けるようにする Service Worker
// VERSION は build_data.py が中身に合わせて自動で書き換える（変わると古いキャッシュを捨てる）
const VERSION = "54adc8ff2b";
const CACHE = `nyushi-${VERSION}`;
const FILES = ["./", "index.html", "common.css", "app.js", "qr.js", "pwa.js", "universities.json",
  "univ.html", "univ.js", "details.json", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("nyushi-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 通信できるときは最新を取りに行き、できないときはキャッシュを使う
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html")))
  );
});
