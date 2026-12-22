const CACHE_PREFIX = "gradeplan-shell-";
const CACHE_NAME = `${CACHE_PREFIX}v3`;
const SHELL = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./smart-import.js",
  "./smart-import-runtime.js",
  "./xlsx-worker.js",
  "./manifest.webmanifest",
  "./icons/add-circle.svg",
  "./icons/download.svg",
  "./icons/upload.svg",
  "./icons/gradeplan.svg",
  "./icons/gradeplan-192.png",
  "./icons/gradeplan-512.png",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;

  const isShellAsset = SHELL.some(asset => new URL(asset, scope).pathname === url.pathname);
  const isSelfHostedVendorAsset = url.pathname.startsWith(`${scope.pathname}vendor/`);
  if (!isShellAsset && !isSelfHostedVendorAsset) return;

  event.respondWith(caches.open(CACHE_NAME).then(async cache => {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic") await cache.put(request, response.clone());
      return response;
    } catch (error) {
      if (request.mode === "navigate") return cache.match(new URL("./index.html", scope).pathname);
      throw error;
    }
  }));
});
