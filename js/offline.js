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
    return { tiles: tiles.length, bytes: bytes, measured: false };
  }

  // Download a few real pictures so the megabyte number is not only a guess.
  async function measure(bounds, minZ, maxZ, kinds) {
    const rough = estimate(bounds, minZ, maxZ, kinds);
    if (!rough.tiles || !navigator.onLine) return rough;
    const tiles = planTiles(bounds, minZ, maxZ, kinds);
    const step = Math.max(1, Math.floor(tiles.length / 4));
    const sample = [];
    for (let i = 0; i < tiles.length && sample.length < 4; i += step) sample.push(tiles[i]);
    let total = 0;
    let counted = 0;
    for (let i = 0; i < sample.length; i += 1) {
      try {
        const response = await fetch(sample[i].url, { mode: "cors", credentials: "omit" });
        if (!response.ok) continue;
        const size = await blobSize(response);
        if (size > 400) {
          total += size;
          counted += 1;
        }
      } catch (error) { /* keep the rough estimate */ }
    }
    if (!counted) return rough;
    return { tiles: rough.tiles, bytes: Math.round((total / counted) * rough.tiles), measured: true };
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

  function boundsObject(bounds) {
    return {
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    };
  }

  function boundsFromRecord(record) {
    return L.latLngBounds(
      [record.bounds.south, record.bounds.west],
      [record.bounds.north, record.bounds.east]
    );
  }

  function wasCancelled(signal, error) {
    return (signal && signal.aborted) || (error && (error.name === "AbortError" || error.message === "cancelled"));
  }

  // Downloads map pictures first, then the shapes. If it stops early, the
  // area stays in the list as incomplete and Retry continues where it left off.
  async function saveArea(options, progress) {
    const signal = options.signal;
    let previous = null;
    if (options.id) {
      const areas = await allAreas();
      previous = areas.find(function (area) { return area.id === options.id; }) || null;
    }

    const bounds = previous ? boundsFromRecord(previous) : options.bounds;
    const minZ = previous ? previous.minZ : Math.min(options.minZ, options.maxZ);
    const maxZ = previous ? previous.maxZ : Math.max(options.minZ, options.maxZ);
    const kinds = previous
      ? (previous.kinds || ["topo"])
      : (options.kinds && options.kinds.length ? options.kinds : ["topo"]);
    const include = previous ? (previous.include || {}) : (options.include || {});
    const name = (previous && previous.name) || options.name || "Saved map";
    const id = previous ? previous.id : ("area-" + Date.now().toString(36));
    const created = previous ? previous.created : new Date().toISOString();
    const tiles = planTiles(bounds, minZ, maxZ, kinds);

    if (!tiles.length) {
      throw new Error("That view has no tiles to save. Zoom in a little and try again.");
    }
    if (!previous && tiles.length > UTAH.maxTiles) {
      throw new Error(
        "That would be " + tiles.length.toLocaleString() + " tiles. The limit is "
        + UTAH.maxTiles.toLocaleString()
        + ". Zoom in, or use a shorter zoom range (for example 12 to 14)."
      );
    }

    const savedCache = await caches.open(TILE_SAVED);
    const browsedCache = await caches.open(TILE_BROWSED);
    const already = new Set();
    const oldUrls = previous ? (previous.tileUrls || []) : [];
    for (let i = 0; i < oldUrls.length; i += 1) {
      if (await savedCache.match(oldUrls[i])) already.add(oldUrls[i]);
    }

    const notes = (previous && previous.status === "incomplete") ? [] : ((previous && previous.notes) || []).slice();
    if (!previous) notes.length = 0;
    const tileUrls = oldUrls.filter(function (url) { return already.has(url); });
    let bytes = 0;
    oldUrls.forEach(function (url) {
      if (already.has(url)) bytes += UTAH.tileBytes[url.indexOf("USGSImageryOnly") >= 0 ? "imagery" : "topo"] || 32000;
    });
    let done = 0;
    let failed = 0;
    let cursor = 0;
    const savedLayers = Object.assign({
      land: false,
      streams: false,
      parcels: false,
      trails: false,
    }, previous && previous.savedLayers);
    let land = (previous && previous.land) || [];
    let streams = (previous && previous.streams) || [];
    let parcels = (previous && previous.parcels) || [];
    let trails = (previous && previous.trails) || [];
    let forestRoads = (previous && previous.forestRoads) || [];
    let trailheads = (previous && previous.trailheads) || [];
    let writing = Promise.resolve();

    function snapshot(status) {
      return {
        id: id,
        name: name,
        created: created,
        updated: new Date().toISOString(),
        status: status,
        bounds: boundsObject(bounds),
        minZ: minZ,
        maxZ: maxZ,
        kinds: kinds,
        include: include,
        tilePlanned: tiles.length,
        tileCount: tileUrls.length,
        tileFailed: failed,
        bytes: bytes,
        tileUrls: tileUrls.slice(),
        savedLayers: {
          land: savedLayers.land,
          streams: savedLayers.streams,
          parcels: savedLayers.parcels,
          trails: savedLayers.trails,
        },
        land: land,
        streams: streams,
        parcels: parcels,
        trails: trails,
        forestRoads: forestRoads,
        trailheads: trailheads,
        notes: notes.slice(),
      };
    }

    function checkpoint(status) {
      const copy = snapshot(status);
      writing = writing.then(function () { return putStore("areas", copy); });
      return writing;
    }

    function report(message) {
      if (!progress) return;
      progress({
        done: done,
        total: tiles.length,
        message: message,
        bytes: bytes,
      });
    }

    await checkpoint("incomplete");

    async function nextTile() {
      while (cursor < tiles.length) {
        if (signal && signal.aborted) throw new Error("cancelled");
        const index = cursor;
        cursor += 1;
        const tile = tiles[index];
        try {
          if (already.has(tile.url)) {
            done += 1;
            if (done % 12 === 0) report("Pictures " + done + " of " + tiles.length + " · " + formatBytes(bytes));
            continue;
          }
          let response = await savedCache.match(tile.url);
          if (!response) {
            const browsed = await browsedCache.match(tile.url);
            if (browsed) {
              await savedCache.put(tile.url, browsed.clone());
              response = browsed;
            }
          }
          if (!response) {
            const downloaded = await downloadTile(tile.url, signal);
            await savedCache.put(downloaded.request, downloaded.response.clone());
            response = downloaded.response;
          }
          bytes += await blobSize(response);
          tileUrls.push(tile.url);
          already.add(tile.url);
        } catch (error) {
          if (wasCancelled(signal, error)) throw new Error("cancelled");
          failed += 1;
        }
        done += 1;
        if (done === tiles.length || done % 8 === 0) {
          report("Pictures " + done + " of " + tiles.length + " · " + formatBytes(bytes));
          if (done % 40 === 0) await checkpoint("incomplete");
        }
      }
    }

    const workers = [];
    const pool = Math.min(6, tiles.length);
    for (let i = 0; i < pool; i += 1) workers.push(nextTile());
    try {
      await Promise.all(workers);
    } catch (error) {
      if (wasCancelled(signal, error) || (error && error.message === "cancelled")) {
        notes.push("Save stopped. Tap Retry to continue.");
        await checkpoint("incomplete");
        throw new Error("Save stopped. What finished is kept. Tap Retry on this area to continue.");
      }
      notes.push("The download stopped early. Tap Retry to continue.");
      await checkpoint("incomplete");
      throw new Error("The download stopped. Tap Retry on this area to continue.");
    }

    if (failed) {
      notes.push(failed + " pictures still need to download. Tap Retry to finish them.");
    }

    const detailZoom = Math.min(maxZ, Math.max(minZ, minZ + 2));
    const box = bounds;

    async function keepLayer(label, flag, loader) {
      if (!include[flag] || savedLayers[flag]) return;
      report("Saving " + label + "…");
      try {
        const loaded = await loader();
        savedLayers[flag] = true;
        return loaded;
      } catch (error) {
        if (wasCancelled(signal, error)) {
          notes.push("Save stopped. Tap Retry to continue.");
          await checkpoint("incomplete");
          throw new Error("Save stopped. What finished is kept. Tap Retry on this area to continue.");
        }
        notes.push(label + " did not save. Tap Retry to try again.");
        return null;
      }
    }

    if (include.land && !savedLayers.land) {
      const loaded = await keepLayer("land ownership", "land", async function () {
        const result = await ArcGIS.land(box, detailZoom, signal);
        land = result.features;
        if (result.incomplete) notes.push("Land ownership was only partly saved.");
        return true;
      });
      if (loaded) savedLayers.land = true;
    }

    if (include.streams && !savedLayers.streams) {
      const loaded = await keepLayer("streams", "streams", async function () {
        const result = await ArcGIS.streams(box, Math.max(detailZoom, UTAH.streamDetailZoom), signal);
        streams = result.features;
        if (result.incomplete) notes.push("Some small streams were left out.");
        return true;
      });
      if (loaded) savedLayers.streams = true;
    }

    if (include.parcels && !savedLayers.parcels) {
      const parcelTiles = planTiles(box, UTAH.parcelZoom, UTAH.parcelZoom, ["topo"]).length;
      if (maxZ < UTAH.parcelZoom) {
        notes.push("Property lines were not saved. Include zoom " + UTAH.parcelZoom + " or closer.");
        savedLayers.parcels = true;
      } else if (parcelTiles > 48) {
        notes.push("This area is too big for property lines. Save a smaller spot with property lines checked.");
        savedLayers.parcels = true;
      } else {
        const loaded = await keepLayer("property lines", "parcels", async function () {
          const result = await ArcGIS.parcels(box, signal);
          parcels = result.features;
          if (result.incomplete) notes.push("Some property lines were left out.");
          return true;
        });
        if (loaded) savedLayers.parcels = true;
      }
    }

    if (include.trails && !savedLayers.trails) {
      const loaded = await keepLayer("trails", "trails", async function () {
        const ugrc = await ArcGIS.trails(box, Math.max(detailZoom, UTAH.trailZoom), signal);
        const usfs = await ArcGIS.usfsTrails(box, Math.max(detailZoom, UTAH.trailZoom), signal);
        trails = ArcGIS.combineTrails(ugrc.features, usfs.features);
        const roads = await ArcGIS.forestRoads(box, Math.max(detailZoom, UTAH.forestRoadZoom), signal);
        forestRoads = roads.features;
        const heads = await ArcGIS.trailheads(signal);
        trailheads = heads.filter(function (feature) {
          const coords = feature.geometry && feature.geometry.coordinates;
          if (!coords) return false;
          return box.contains(L.latLng(coords[1], coords[0]));
        });
        if (ugrc.incomplete || usfs.incomplete || roads.incomplete) {
          notes.push("Some trails were left out. Save a smaller area if one is missing.");
        }
        return true;
      });
      if (loaded) savedLayers.trails = true;
    }

    const finished = failed === 0
      && (!include.land || savedLayers.land)
      && (!include.streams || savedLayers.streams)
      && (!include.parcels || savedLayers.parcels)
      && (!include.trails || savedLayers.trails);
    const status = finished ? "complete" : "incomplete";
    let record;
    try {
      record = snapshot(status);
      await checkpoint(status);
      await writing;
    } catch (error) {
      throw new Error("The phone ran out of room before the area could be stored. Tap Retry to continue.");
    }
    report(status === "complete" ? "Saved" : "Part of this area still needs to download");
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
    const trails = [];
    const forestRoads = [];
    const trailheads = [];
    areas.forEach(function (area) {
      if (!area.bounds || !intersects(bounds, area.bounds)) return;
      (area.land || []).forEach(function (feature) { land.push(feature); });
      (area.streams || []).forEach(function (feature) { streams.push(feature); });
      (area.parcels || []).forEach(function (feature) { parcels.push(feature); });
      (area.trails || []).forEach(function (feature) { trails.push(feature); });
      (area.forestRoads || []).forEach(function (feature) { forestRoads.push(feature); });
      (area.trailheads || []).forEach(function (feature) { trailheads.push(feature); });
    });
    return {
      land: land,
      streams: streams,
      parcels: parcels,
      trails: trails,
      forestRoads: forestRoads,
      trailheads: trailheads,
    };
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
    return Math.round(mb).toLocaleString() + " MB";
  }

  return {
    TILE_SAVED: TILE_SAVED,
    TILE_BROWSED: TILE_BROWSED,
    planTiles: planTiles,
    estimate: estimate,
    measure: measure,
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

