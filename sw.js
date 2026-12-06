// Service worker. This is what lets the map open with no cell signal.
// It saves the app files and any map tiles the page asks it to keep.
// It cannot stop an iPhone from deleting that storage later. Read the README.

const VERSION = "v3";
const SHELL = "shell-" + VERSION;
const TILE_SAVED = "tiles-saved";
const TILE_BROWSED = "tiles-browsed";

// Paths are relative to this file, so the same worker works on your computer
// and on GitHub Pages (where the site lives in a subfolder).
const SHELL_FILES = [
  "./",
  "./index.html",
  "./css/styles.css",
  "./js/config.js",
  "./js/arcgis.js",
  "./js/waypoints.js",
  "./js/stocking.js",
  "./js/offline.js",
  "./js/app.js",
  "./manifest.json",
  "./data/fish-stocking.json",
  "./vendor/leaflet/leaflet.css",
  "./vendor/leaflet/leaflet.js",
  "./vendor/leaflet/images/marker-icon.png",
  "./vendor/leaflet/images/marker-icon-2x.png",
  "./vendor/leaflet/images/marker-shadow.png",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(SHELL).then(function (cache) {
      return cache.addAll(SHELL_FILES);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        // Never delete saved trip maps just because the app files changed.
        if (key === TILE_SAVED || key === TILE_BROWSED) return null;
        if (key === SHELL) return null;
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isTile(url) {
  return url.hostname === "basemap.nationalmap.gov";
}

function isReferenceData(url) {
  return url.hostname === "waterservices.usgs.gov" || url.pathname.indexOf("/WMUs/") !== -1;
}

async function matchAny(names, request) {
  for (let i = 0; i < names.length; i += 1) {
    const cache = await caches.open(names[i]);
    const hit = await cache.match(request, { ignoreVary: true });
    if (hit) return hit;
  }
  return null;
}

// Map tiles are requested by an image tag. Fetching them in CORS mode keeps
// the saved copy as a normal response, instead of an "opaque" one that some
// browsers charge a huge amount of storage for.
async function fetchCors(request) {
  if (request.mode === "cors") return fetch(request);
  return fetch(new Request(request.url, { mode: "cors", credentials: "omit" }));
}

async function handleTile(request) {
  const cached = await matchAny([TILE_SAVED, TILE_BROWSED], request);
  if (cached) return cached;
  const response = await fetchCors(request);
  if (response && response.ok) {
    const cache = await caches.open(TILE_BROWSED);
    const stored = new Request(request.url, { mode: "cors", credentials: "omit" });
    await cache.put(stored, response.clone());
  }
  return response;
}

async function handleShell(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(request, { ignoreVary: true });
    if (hit) return hit;
    if (request.mode === "navigate") {
      return (await cache.match("./index.html")) || (await cache.match("./"));
    }
    throw error;
  }
}

async function handleReference(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(request, { ignoreVary: true });
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (isTile(url)) {
    event.respondWith(handleTile(request));
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(handleShell(request));
    return;
  }

  if (isReferenceData(url)) {
    event.respondWith(handleReference(request));
  }
});
