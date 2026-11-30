/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
/// <reference types="@sveltejs/kit" />

// Installable app, live data: only the build's hashed files (/_app/immutable/, which never change in
// place) are served from cache, so the app opens instantly. Pages and /api always go to the network,
// untouched, so login redirects (e.g. Cloudflare Access) and fresh numbers work as without a worker.
import { version } from "$service-worker";

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `paisa-app-${version}`;

sw.addEventListener("install", () => sw.skipWaiting());

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim())
  );
});

sw.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== sw.location.origin ||
    !url.pathname.startsWith("/_app/immutable/")
  ) {
    return;
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok && res.type === "basic") cache.put(event.request, res.clone());
      return res;
    })
  );
});
