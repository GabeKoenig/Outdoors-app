// Saving a map area for a trip with no cell service.
//
// Map pictures (tiles) go in the browser's Cache Storage.
// Land, streams, and property lines go in IndexedDB, because they are shapes,
// not pictures.
//
// The cache names below must match sw.js.
// A service worker can only do so much: the phone can still delete data,
// especially on iPhone. See the README.

window.Offline = (function () {
  const TILE_SAVED = "tiles-saved";
  const TILE_BROWSED = "tiles-browsed";
  const DB_NAME = "utah-outdoors";

  function openDb() {
    return new Promise(function (resolve, reject) {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = function () {
        const db = request.result;
        if (!db.objectStoreNames.contains("areas")) {
          db.createObjectStore("areas", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("reference")) {
          db.createObjectStore("reference");
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error || new Error("Storage was cancelled")); };
    });
  }

  async function putStore(storeName, value, key) {
    const db = await openDb();
    const tx = db.transaction(storeName, "readwrite");
    if (key === undefined) tx.objectStore(storeName).put(value);
    else tx.objectStore(storeName).put(value, key);
    await txDone(tx);
  }

  async function getStore(storeName, key) {
    const db = await openDb();
    const tx = db.transaction(storeName, "readonly");
    const request = tx.objectStore(storeName).get(key);
    const value = await new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
    await txDone(tx);
    return value;
  }

  async function allAreas() {
    const db = await openDb();
    const tx = db.transaction("areas", "readonly");
    const request = tx.objectStore("areas").getAll();
    const rows = await new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result || []); };
      request.onerror = function () { reject(request.error); };
    });
    await txDone(tx);
    rows.sort(function (a, b) { return (b.created || "").localeCompare(a.created || ""); });
    return rows;
  }

  async function deleteAreaRecord(id) {
    const db = await openDb();
    const tx = db.transaction("areas", "readwrite");
    tx.objectStore("areas").delete(id);
    await txDone(tx);
  }

  function remember(key, value) {
    return putStore("reference", value, key);
  }

  function recall(key) {
    return getStore("reference", key);
  }

  function tileUrl(kind, z, x, y) {
    const template = kind === "imagery" ? UTAH.services.imagery : UTAH.services.topo;
    return template.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  }

  function lngToX(lng, zoom) {
    return Math.floor(((lng + 180) / 360) * Math.pow(2, zoom));
  }

  function latToY(lat, zoom) {
    const clamped = Math.max(-85, Math.min(85, lat));
    const radians = clamped * Math.PI / 180;
    const n = Math.pow(2, zoom);
    return Math.floor((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * n);
  }

  function planTiles(bounds, minZ, maxZ, kinds) {
    const tiles = [];
    const west = bounds.getWest();
    const east = bounds.getEast();
    const south = bounds.getSouth();
    const north = bounds.getNorth();
    for (let zoom = minZ; zoom <= maxZ; zoom += 1) {
      const x1 = lngToX(west, zoom);
      const x2 = lngToX(east, zoom);
      const yNorth = latToY(north, zoom);
      const ySouth = latToY(south, zoom);
      const xStart = Math.min(x1, x2);
      const xEnd = Math.max(x1, x2);
      const yStart = Math.min(yNorth, ySouth);
      const yEnd = Math.max(yNorth, ySouth);
      for (let x = xStart; x <= xEnd; x += 1) {
        for (let y = yStart; y <= yEnd; y += 1) {
          kinds.forEach(function (kind) {
            tiles.push({
              kind: kind,
              z: zoom,
              x: x,
              y: y,
              url: tileUrl(kind, zoom, x, y),
            });
          });
        }
      }
    }
    return tiles;
  }

  function estimate(bounds, minZ, maxZ, kinds) {
    const tiles = planTiles(bounds, minZ, maxZ, kinds);
    let bytes = 0;
    tiles.forEach(function (tile) {
      bytes += UTAH.tileBytes[tile.kind] || 32000;
    });
    return { tiles: tiles.length, bytes: bytes };
  }

  function viewMiles(bounds) {
    const mid = bounds.getCenter().lat * Math.PI / 180;
    return {
      width: Math.abs(bounds.getEast() - bounds.getWest()) * 69 * Math.cos(mid),
      height: Math.abs(bounds.getNorth() - bounds.getSouth()) * 69,
    };
  }

  async function blobSize(response) {
    try {
      const blob = await response.clone().blob();
      return blob.size || 0;
    } catch (error) {
      return 0;
    }
  }

  async function downloadTile(url, signal) {
    const request = new Request(url, { mode: "cors", credentials: "omit" });
    const response = await fetch(request, { signal: signal });
    if (!response.ok) throw new Error("Tile " + response.status);
    return { request: request, response: response };
  }

  async function saveArea(options, progress) {
    const bounds = options.bounds;
    const minZ = Math.min(options.minZ, options.maxZ);
    const maxZ = Math.max(options.minZ, options.maxZ);
    const kinds = options.kinds && options.kinds.length ? options.kinds : ["topo"];
    const tiles = planTiles(bounds, minZ, maxZ, kinds);
    if (!tiles.length) {
      throw new Error("That view has no tiles to save. Zoom in a little and try again.");
    }
    if (tiles.length > UTAH.maxTiles) {
      throw new Error(
        "That would be " + tiles.length.toLocaleString() + " pictures. The limit is "
        + UTAH.maxTiles.toLocaleString()
        + ". Zoom in, or use a shorter zoom range (for example 12 to 14)."
      );
    }

    const signal = options.signal;
    const savedCache = await caches.open(TILE_SAVED);
    const browsedCache = await caches.open(TILE_BROWSED);
    const notes = [];
    const tileUrls = [];
    const freshUrls = [];
    let bytes = 0;
    let done = 0;
    let failed = 0;
    let cursor = 0;

    function report(message) {
      if (progress) {
        progress({
          done: done,
          total: tiles.length,
          message: message,
          bytes: bytes,
        });
      }
    }

    async function nextTile() {
      while (cursor < tiles.length) {
        if (signal && signal.aborted) throw new Error("cancelled");
        const index = cursor;
        cursor += 1;
        const tile = tiles[index];
        try {
          let response = await savedCache.match(tile.url);
          let fresh = false;
          if (!response) {
            const browsed = await browsedCache.match(tile.url);
            if (browsed) {
              await savedCache.put(tile.url, browsed.clone());
              response = browsed;
              fresh = true;
            }
          }
          if (!response) {
            const downloaded = await downloadTile(tile.url, signal);
            await savedCache.put(downloaded.request, downloaded.response.clone());
            response = downloaded.response;
            fresh = true;
          }
          bytes += await blobSize(response);
          tileUrls.push(tile.url);
          if (fresh) freshUrls.push(tile.url);
        } catch (error) {
          if (signal && signal.aborted) throw new Error("cancelled");
          failed += 1;
        }
        done += 1;
        if (done === tiles.length || done % 8 === 0) {
          report("Saving map pictures " + done + " of " + tiles.length);
        }
      }
    }

    const workers = [];
    const pool = Math.min(6, tiles.length);
    for (let i = 0; i < pool; i += 1) workers.push(nextTile());

    try {
      await Promise.all(workers);
    } catch (error) {
      await Promise.all(freshUrls.map(function (url) { return savedCache.delete(url); }));
      if (error && error.message === "cancelled") {
        throw new Error("Save cancelled. Nothing from this try was kept.");
      }
      throw error;
    }

    if (failed && failed === tiles.length) {
      throw new Error("None of the map pictures downloaded. Check your connection and try again.");
    }
    if (failed) {
      notes.push(failed + " map pictures did not download. The rest were saved.");
    }

    const detailZoom = Math.min(maxZ, minZ + 2);
    const box = L.latLngBounds(
      [bounds.getSouth(), bounds.getWest()],
      [bounds.getNorth(), bounds.getEast()]
    );
    let land = [];
    let streams = [];
    let parcels = [];

    function cancelled(error) {
      return (signal && signal.aborted) || (error && error.name === "AbortError") || (error && error.message === "cancelled");
    }

    async function forgetFresh() {
      await Promise.all(freshUrls.map(function (url) { return savedCache.delete(url); }));
    }

    if (options.include && options.include.land) {
      report("Saving land ownership…");
      try {
        const result = await ArcGIS.land(box, detailZoom, signal);
        land = result.features;
        if (result.incomplete) {
          notes.push("Land ownership was only partly saved. Use a smaller area if a piece looks missing.");
        }
      } catch (error) {
        if (cancelled(error)) {
          await forgetFresh();
          throw new Error("Save cancelled. Nothing from this try was kept.");
        }
        notes.push("Land ownership did not save.");
      }
    }

    if (options.include && options.include.streams) {
      report("Saving streams…");
      try {
        const result = await ArcGIS.streams(box, Math.max(detailZoom, UTAH.streamDetailZoom), signal);
        streams = result.features;
        if (result.incomplete) {
          notes.push("Some small streams were left out. Zoom in and save that spot again if you need every creek.");
        }
      } catch (error) {
        if (cancelled(error)) {
          await forgetFresh();
          throw new Error("Save cancelled. Nothing from this try was kept.");
        }
        notes.push("Streams did not save.");
      }
    }

    if (options.include && options.include.parcels) {
      const parcelTiles = planTiles(box, UTAH.parcelZoom, UTAH.parcelZoom, ["topo"]).length;
      if (maxZ < UTAH.parcelZoom) {
        notes.push("Property lines were not saved. Include zoom " + UTAH.parcelZoom + " or closer.");
      } else if (parcelTiles > 48) {
        notes.push("This area is too big for property lines. Zoom to the spot you care about and save again with property lines checked.");
      } else {
        report("Saving property lines…");
        try {
          const result = await ArcGIS.parcels(box, signal);
          parcels = result.features;
          if (result.incomplete) notes.push("Some property lines were left out. Zoom in closer and save that spot.");
        } catch (error) {
          if (cancelled(error)) {
            await forgetFresh();
            throw new Error("Save cancelled. Nothing from this try was kept.");
          }
          notes.push("Property lines did not save.");
        }
      }
    }

    const record = {
      id: "area-" + Date.now().toString(36),
      name: options.name || "Saved map",
      created: new Date().toISOString(),
      bounds: {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      },
      minZ: minZ,
      maxZ: maxZ,
      kinds: kinds,
      tileCount: tileUrls.length,
      tileFailed: failed,
      bytes: bytes,
      tileUrls: tileUrls,
      land: land,
      streams: streams,
      parcels: parcels,
      notes: notes,
    };

    try {
      await putStore("areas", record);
    } catch (error) {
      await Promise.all(freshUrls.map(function (url) { return savedCache.delete(url); }));
      throw new Error("The phone ran out of room before the area could be stored.");
    }

    report("Saved");
    return record;
  }

  async function deleteArea(id) {
    const areas = await allAreas();
    const target = areas.find(function (area) { return area.id === id; });
    if (!target) return;
    const keep = new Set();
    areas.forEach(function (area) {
      if (area.id === id) return;
      (area.tileUrls || []).forEach(function (url) { keep.add(url); });
    });
    const cache = await caches.open(TILE_SAVED);
    const urls = target.tileUrls || [];
    for (let i = 0; i < urls.length; i += 1) {
      if (!keep.has(urls[i])) await cache.delete(urls[i]);
    }
    await deleteAreaRecord(id);
  }

  function intersects(view, saved) {
    return !(
      view.getWest() > saved.east
      || view.getEast() < saved.west
      || view.getNorth() < saved.south
      || view.getSouth() > saved.north
    );
  }

  async function vectorsCovering(bounds) {
    const areas = await allAreas();
    const land = [];
    const streams = [];
    const parcels = [];
    areas.forEach(function (area) {
      if (!area.bounds || !intersects(bounds, area.bounds)) return;
      (area.land || []).forEach(function (feature) { land.push(feature); });
      (area.streams || []).forEach(function (feature) { streams.push(feature); });
      (area.parcels || []).forEach(function (feature) { parcels.push(feature); });
    });
    return { land: land, streams: streams, parcels: parcels };
  }

  async function storageInfo() {
    if (!navigator.storage || !navigator.storage.estimate) return null;
    const estimate = await navigator.storage.estimate();
    let persisted = false;
    if (navigator.storage.persisted) persisted = await navigator.storage.persisted();
    return {
      usage: estimate.usage || 0,
      quota: estimate.quota || 0,
      persisted: persisted,
    };
  }

  async function askToKeep() {
    if (!navigator.storage || !navigator.storage.persist) {
      return { supported: false, persisted: false };
    }
    if (navigator.storage.persisted && await navigator.storage.persisted()) {
      return { supported: true, persisted: true };
    }
    const persisted = await navigator.storage.persist();
    return { supported: true, persisted: persisted };
  }

  async function clearBrowsed() {
    await caches.delete(TILE_BROWSED);
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 MB";
    const mb = bytes / (1024 * 1024);
    if (mb < 10) return mb.toFixed(1) + " MB";
    return Math.round(mb) + " MB";
  }

  return {
    TILE_SAVED: TILE_SAVED,
    TILE_BROWSED: TILE_BROWSED,
    planTiles: planTiles,
    estimate: estimate,
    viewMiles: viewMiles,
    saveArea: saveArea,
    listAreas: allAreas,
    deleteArea: deleteArea,
    vectorsCovering: vectorsCovering,
    remember: remember,
    recall: recall,
    storageInfo: storageInfo,
    askToKeep: askToKeep,
    clearBrowsed: clearBrowsed,
    formatBytes: formatBytes,
  };
})();
