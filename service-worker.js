const CACHE_PREFIX = `clean-notes:${self.registration.scope}:`;
const CACHE_NAME = `${CACHE_PREFIX}v11`;
const SHELL = [
  "./index.html", "./styles.css", "./db.js", "./canvas.js", "./app.js", "./starter.js",
  "./attachments.js", "./pdf.js", "./zip.js",
  "./manifest.json", "./service-worker.js", "./icon.svg", "./icon-192.png", "./icon-512.png",
];

const entry = new URL("./index.html", self.registration.scope).href;
const scope = new URL("./", self.registration.scope);
const assets = new Set(SHELL.map(path => new URL(path, scope).href));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL.map(path => new Request(path, { cache: "reload" })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  url.search = "";
  if (request.mode === "navigate" && (url.href === scope.href || url.href === entry)) {
    event.respondWith(caches.open(CACHE_NAME).then(cache => cache.match(entry)).then(response => response || fetch(request)));
  } else if (assets.has(url.href)) {
    event.respondWith(caches.open(CACHE_NAME).then(cache => cache.match(url.href)).then(response => response || fetch(request)));
  }
});
