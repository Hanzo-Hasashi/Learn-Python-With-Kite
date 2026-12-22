"use strict";

const CACHE_NAME = "kite-shell-v55";
const CACHE_PREFIX = "kite-shell-";
const PYODIDE_CACHE_NAME = "kite-pyodide-0.29.3";
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/assets/app.js?v=premium-62",
  "/assets/config.js?v=config-2",
  "/assets/kite-premium.css?v=premium-2",
  "/assets/pwa.js?v=pwa-7",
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
const PUBLIC_ASSETS = new Set([
  "/manifest.webmanifest",
  "/assets/app.js?v=premium-62",
  "/assets/config.js?v=config-2",
  "/assets/kite-premium.css?v=premium-2",
  "/assets/playground-shortcut.js?v=playground-shortcut-2",
  "/assets/playground-shortcut.css?v=playground-shortcut-3",
  "/assets/pwa.js?v=pwa-7",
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

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) { return cache.addAll(APP_SHELL); })
      .then(function () { return self.skipWaiting(); })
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
    url.pathname.indexOf("/api/") === 0 ||
    url.pathname.indexOf("/_vercel/") === 0
  ) return;

  if (url.pathname.indexOf("/pyodide/") === 0) {
    event.respondWith(
      caches.open(PYODIDE_CACHE_NAME).then(function (cache) {
        return cache.match(request).then(function (cached) {
          if (cached) return cached;
          return fetch(request).then(function (response) {
            if (!response.ok || response.type !== "basic") return response;
            return cache.put(request, response.clone()).then(function () {
              return response;
            }).catch(function (error) {
              console.warn("Kite could not cache a Python runtime asset.", error);
              return response;
            });
          });
        });
      })
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then(function (response) {
        if (response.ok || response.status < 500) return response;
        return caches.match(request).then(function (cached) {
          return cached || response;
        }).then(function (cached) {
          return cached || Response.error();
        });
      }).catch(function () {
        return caches.match(request).then(function (cached) {
          return cached || caches.match("/");
        }).then(function (cached) {
          return cached || Response.error();
        });
      })
    );
    return;
  }

  if (!PUBLIC_ASSETS.has(url.pathname + url.search)) return;
  event.respondWith(
    fetch(request).then(function (response) {
      if (!response.ok || response.type !== "basic") return response;
      return caches.open(CACHE_NAME).then(function (cache) {
        return cache.put(request, response.clone());
      }).then(function () {
        return response;
      }).catch(function (error) {
        console.warn("Kite could not cache a public asset for offline use.", error);
        return response;
      });
    }).catch(function () {
      return caches.match(request).then(function (cached) {
        return cached || Response.error();
      });
    })
  );
});
