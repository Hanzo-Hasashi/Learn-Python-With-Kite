"use strict";

const CACHE_NAME = "kite-shell-v26";
const CACHE_PREFIX = "kite-shell-";
const NETWORK_TIMEOUT_MS = 3000;
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/assets/app.js?v=quiz-notifications-36",
  "/assets/config.js?v=config-1",
  "/assets/pwa.js?v=pwa-6",
  "/assets/pwa.css?v=pwa-3",
  "/assets/icons/kite.svg",
  "/assets/icons/kite-192.png",
  "/assets/icons/kite-512.png",
  "/assets/icons/kite-512-maskable.png",
  "/assets/icons/apple-touch-icon.png",
  "/assets/achievements/first-lesson.svg",
  "/assets/achievements/quiz-master.svg",
  "/assets/achievements/coding-star.svg",
  "/assets/achievements/python-pro.svg",
  "/assets/achievements/12-day-streak.svg",
  "/assets/achievements/bug-hunter.svg",
  "/assets/achievements/top-10.svg",
  "/assets/achievements/certified.svg"
];
const REQUIRED_SHELL = new Set([
  "/",
  "/assets/app.js?v=quiz-notifications-36"
]);
const PUBLIC_ASSETS = new Set([
  "/manifest.webmanifest",
  "/assets/app.js?v=quiz-notifications-36",
  "/assets/config.js?v=config-1",
  "/assets/playground-shortcut.js?v=playground-shortcut-2",
  "/assets/playground-shortcut.css?v=playground-shortcut-3",
  "/assets/pwa.js?v=pwa-6",
  "/assets/pwa.css?v=pwa-3",
  "/assets/python_logo.webp",
  "/assets/icons/kite.svg",
  "/assets/icons/kite-192.png",
  "/assets/icons/kite-512.png",
  "/assets/icons/kite-512-maskable.png",
  "/assets/icons/apple-touch-icon.png",
  "/assets/achievements/first-lesson.svg",
  "/assets/achievements/quiz-master.svg",
  "/assets/achievements/coding-star.svg",
  "/assets/achievements/python-pro.svg",
  "/assets/achievements/12-day-streak.svg",
  "/assets/achievements/bug-hunter.svg",
  "/assets/achievements/top-10.svg",
  "/assets/achievements/certified.svg"
]);
const PYODIDE_ASSETS = new Set([
  "/pyodide/pyodide.asm.js",
  "/pyodide/pyodide.asm.wasm",
  "/pyodide/pyodide.js",
  "/pyodide/pyodide-lock.json",
  "/pyodide/python_stdlib.zip"
]);

function fetchWithTimeout(request) {
  const controller = new AbortController();
  const timeout = setTimeout(function () {
    controller.abort();
  }, NETWORK_TIMEOUT_MS);
  return fetch(request, { signal: controller.signal }).finally(function () {
    clearTimeout(timeout);
  });
}

function cacheShellResource(cache, path) {
  const request = new Request(new URL(path, self.location.origin), { cache: "reload" });
  return fetchWithTimeout(request).then(function (response) {
    if (!response.ok || response.type !== "basic") {
      return { path: path, cached: false };
    }
    return cache.put(request, response.clone()).then(function () {
      return { path: path, cached: true };
    });
  }).catch(function (error) {
    console.warn("Kite skipped an app-shell resource during precaching.", path, error);
    return { path: path, cached: false };
  });
}

function cachedNavigation(request) {
  return caches.match(request).then(function (cached) {
    return cached || caches.match("/");
  }).then(function (cached) {
    return cached || Response.error();
  });
}

function cacheNetworkResponse(request, cache) {
  return fetchWithTimeout(request).then(function (response) {
    if (!response.ok || response.type !== "basic") return response;
    return cache.put(request, response.clone()).then(function () {
      return response;
    }).catch(function (error) {
      console.warn("Kite could not cache a public asset for offline use.", error);
      return response;
    });
  });
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) {
        return Promise.all(APP_SHELL.map(function (path) {
          return cacheShellResource(cache, path);
        }));
      })
      .then(function (results) {
        const missingRequired = results.filter(function (result) {
          return REQUIRED_SHELL.has(result.path) && !result.cached;
        });
        if (missingRequired.length > 0) {
          return caches.delete(CACHE_NAME).then(function () {
            throw new Error("Kite could not precache the required app shell.");
          });
        }
        return self.skipWaiting();
      })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (names) {
        return Promise.all(names.map(function (name) {
          if (name.indexOf(CACHE_PREFIX) === 0 && name !== CACHE_NAME) {
            return caches.delete(name);
          }
          return Promise.resolve(false);
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization")) return;

  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname === "/api" ||
    url.pathname.indexOf("/api/") === 0
  ) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetchWithTimeout(request).then(function (response) {
        if (response.status < 500) return response;
        return cachedNavigation(request);
      }).catch(function () {
        return cachedNavigation(request);
      })
    );
    return;
  }

  if (!PUBLIC_ASSETS.has(url.pathname + url.search) && !PYODIDE_ASSETS.has(url.pathname)) return;
  const update = caches.open(CACHE_NAME).then(function (cache) {
    return cacheNetworkResponse(request, cache);
  }).catch(function (error) {
    console.warn("Kite could not refresh a cached public asset.", error);
    return null;
  });

  event.waitUntil(update.then(function () {}));
  event.respondWith(
    caches.match(request).then(function (cached) {
      return cached || update;
    }).then(function (response) {
      return response || Response.error();
    })
  );
});
