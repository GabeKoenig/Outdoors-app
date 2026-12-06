// Talks to the public ArcGIS map services and turns their answers into
// GeoJSON, which Leaflet can draw. No API key.

window.ArcGIS = (function () {
  function envelope(bounds) {
    return [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ].join(",");
  }

  // Roughly a few screen pixels, in degrees. Keeps county-wide views light
  // and gets finer when you zoom in. 0.001 degrees is about 100 meters.
  function simplifyForZoom(zoom) {
    const degreesPerPixel = 360 / (256 * Math.pow(2, zoom));
    return Math.min(0.008, Math.max(0.0002, degreesPerPixel * 4));
  }

  function withTimeout(signal, ms) {
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, ms);
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", function () { controller.abort(); });
    }
    return {
      signal: controller.signal,
      done: function () { clearTimeout(timer); },
    };
  }

  async function esriQuery(endpoint, params, signal) {
    const url = new URL(endpoint);
    Object.keys(params).forEach(function (key) {
      const value = params[key];
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    });
    const timed = withTimeout(signal, 25000);
    try {
      const response = await fetch(url.toString(), { signal: timed.signal });
      if (!response.ok) throw new Error("Map service returned " + response.status);
      const data = await response.json();
      if (data.error) {
        const message = (data.error.message || "Map service error").trim();
        throw new Error(message || "Map service error");
      }
      return data;
    } finally {
      timed.done();
    }
  }

  // ArcGIS will only return 2,000 shapes at a time. Walk the pages.
  async function queryPages(endpoint, params, signal, maxPages) {
    const features = [];
    let offset = 0;
    const limit = maxPages || 6;
    for (let page = 0; page < limit; page += 1) {
      const data = await esriQuery(endpoint, Object.assign({}, params, {
        resultOffset: offset,
        resultRecordCount: 2000,
      }), signal);
      const batch = data.features || [];
      features.push.apply(features, batch);
      if (!data.exceededTransferLimit || batch.length === 0) {
        return { features: features, incomplete: false };
      }
      offset += batch.length;
    }
    return { features: features, incomplete: true };
  }

  function closeRing(ring) {
    if (!ring.length) return ring;
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);
    return ring;
  }

  // Esri stores outer rings clockwise. This matches that rule.
  function ringIsClockwise(ring) {
    let sum = 0;
    for (let i = 1; i < ring.length; i += 1) {
      const prev = ring[i - 1];
      const cur = ring[i];
      sum += (cur[0] - prev[0]) * (cur[1] + prev[1]);
    }
    return sum > 0;
  }

  function pointInRing(point, ring) {
    const x = point[0];
    const y = point[1];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const crosses = (yi > y) !== (yj > y)
        && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi;
      if (crosses) inside = !inside;
    }
    return inside;
  }

  function esriPolygon(rings) {
    const outers = [];
    const holes = [];
    rings.forEach(function (raw) {
      if (!raw || raw.length < 4) return;
      const ring = closeRing(raw.slice());
      if (ringIsClockwise(ring)) outers.push([ring]);
      else holes.push(ring);
    });
    holes.forEach(function (hole) {
      let placed = false;
      for (let i = outers.length - 1; i >= 0; i -= 1) {
        if (pointInRing(hole[0], outers[i][0])) {
          outers[i].push(hole);
          placed = true;
          break;
        }
      }
      if (!placed) outers.push([hole.slice().reverse()]);
    });
    if (!outers.length) return null;
    if (outers.length === 1) return { type: "Polygon", coordinates: outers[0] };
    return { type: "MultiPolygon", coordinates: outers };
  }

  function esriGeometry(geometry) {
    if (!geometry) return null;
    if (geometry.x !== undefined && geometry.y !== undefined) {
      return { type: "Point", coordinates: [geometry.x, geometry.y] };
    }
    if (geometry.paths) {
      if (geometry.paths.length === 1) {
        return { type: "LineString", coordinates: geometry.paths[0] };
      }
      return { type: "MultiLineString", coordinates: geometry.paths };
    }
    if (geometry.rings) return esriPolygon(geometry.rings);
    return null;
  }

  function toFeatures(esriFeatures) {
    const features = [];
    esriFeatures.forEach(function (feature) {
      const geometry = esriGeometry(feature.geometry);
      if (!geometry) return;
      features.push({
        type: "Feature",
        properties: feature.attributes || {},
        geometry: geometry,
      });
    });
    return features;
  }

  async function land(bounds, zoom, signal) {
    const result = await queryPages(UTAH.services.land, {
      f: "json",
      where: "1=1",
      geometry: envelope(bounds),
      geometryType: "esriGeometryEnvelope",
      inSR: 4326,
      outSR: 4326,
      spatialRel: "esriSpatialRelIntersects",
      outFields: "st_sym,land_mngr,pub_acc,gis_acres",
      returnGeometry: true,
      geometryPrecision: 4,
      maxAllowableOffset: simplifyForZoom(zoom),
    }, signal, 6);
    return {
      features: toFeatures(result.features),
      incomplete: result.incomplete,
    };
  }

  async function streams(bounds, zoom, signal) {
    const detailed = zoom >= UTAH.streamDetailZoom;
    const endpoint = detailed ? UTAH.services.streamsNhd : UTAH.services.streamsMajor;
    const where = detailed
      ? "FType_Text='Stream/River' OR FType_Text='Artificial Path'"
      : "1=1";
    const result = await queryPages(endpoint, {
      f: "json",
      where: where,
      geometry: envelope(bounds),
      geometryType: "esriGeometryEnvelope",
      inSR: 4326,
      outSR: 4326,
      spatialRel: "esriSpatialRelIntersects",
      outFields: "GNIS_Name",
      returnGeometry: true,
      geometryPrecision: 4,
      maxAllowableOffset: simplifyForZoom(zoom),
    }, signal, 4);
    return {
      features: toFeatures(result.features),
      incomplete: result.incomplete,
      detailed: detailed,
    };
  }

  async function parcels(bounds, signal) {
    const result = await queryPages(UTAH.services.parcels, {
      f: "json",
      where: "1=1",
      geometry: envelope(bounds),
      geometryType: "esriGeometryEnvelope",
      inSR: 4326,
      outSR: 4326,
      spatialRel: "esriSpatialRelIntersects",
      // OWN_TYPE is a category (Private, State, Federal), not a person's name.
      // Owner names and addresses are not requested.
      outFields: "OWN_TYPE",
      returnGeometry: true,
      geometryPrecision: 5,
      maxAllowableOffset: 0.00008,
    }, signal, 2);
    return {
      features: toFeatures(result.features),
      incomplete: result.incomplete,
    };
  }

  async function huntUnits(signal) {
    const result = await queryPages(UTAH.services.hunts, {
      f: "json",
      where: "1=1",
      outFields: "Boundary_Name,Unit_ID",
      returnGeometry: true,
      outSR: 4326,
      geometryPrecision: 4,
      // About 100–200 meters. Fine for seeing the unit. The proclamation
      // is still the legal boundary.
      maxAllowableOffset: 0.0015,
    }, signal, 2);
    return toFeatures(result.features);
  }

  async function gauges(signal) {
    const timed = withTimeout(signal, 25000);
    try {
      const response = await fetch(UTAH.services.gauges, { signal: timed.signal });
      if (!response.ok) throw new Error("USGS returned " + response.status);
      const data = await response.json();
      const series = (data.value && data.value.timeSeries) || [];
      const bySite = new Map();
      series.forEach(function (item) {
        const info = item.sourceInfo || {};
        const code = info.siteCode && info.siteCode[0];
        const geo = info.geoLocation && info.geoLocation.geogLocation;
        if (!code || !geo) return;
        const values = item.values && item.values[0] && item.values[0].value;
        const latest = values && values.length ? values[values.length - 1] : null;
        const unit = item.variable && item.variable.unit && item.variable.unit.unitCode;
        const reading = {
          id: code.value,
          name: info.siteName || code.value,
          lat: geo.latitude,
          lng: geo.longitude,
          cfs: latest ? latest.value : null,
          time: latest ? latest.dateTime : null,
          unit: unit || "cfs",
        };
        const previous = bySite.get(reading.id);
        if (!previous || (reading.time && reading.time > previous.time)) {
          bySite.set(reading.id, reading);
        }
      });
      return Array.from(bySite.values());
    } finally {
      timed.done();
    }
  }

  function ringArea(ring) {
    let area = 0;
    for (let i = 0; i < ring.length - 1; i += 1) {
      area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return Math.abs(area / 2);
  }

  function featureArea(feature) {
    const geometry = feature.geometry;
    if (!geometry) return Infinity;
    const polygons = geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
    let area = 0;
    polygons.forEach(function (polygon) {
      if (polygon[0]) area += ringArea(polygon[0]);
    });
    return area || Infinity;
  }

  function contains(feature, latlng) {
    const geometry = feature.geometry;
    if (!geometry) return false;
    const point = [latlng.lng, latlng.lat];
    const polygons = geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
    return polygons.some(function (polygon) {
      if (!polygon[0] || !pointInRing(point, polygon[0])) return false;
      for (let hole = 1; hole < polygon.length; hole += 1) {
        if (pointInRing(point, polygon[hole])) return false;
      }
      return true;
    });
  }

  // Smallest polygon wins, so a private inholding beats the forest around it.
  function smallestHit(features, latlng) {
    let best = null;
    let bestArea = Infinity;
    features.forEach(function (feature) {
      if (!contains(feature, latlng)) return;
      const area = featureArea(feature);
      if (area < bestArea) {
        best = feature;
        bestArea = area;
      }
    });
    return best;
  }

  function lineQuery(endpoint, bounds, zoom, where, outFields, signal, pages) {
    return queryPages(endpoint, {
      f: "json",
      where: where,
      geometry: envelope(bounds),
      geometryType: "esriGeometryEnvelope",
      inSR: 4326,
      outSR: 4326,
      spatialRel: "esriSpatialRelIntersects",
      outFields: outFields,
      returnGeometry: true,
      geometryPrecision: 5,
      maxAllowableOffset: simplifyForZoom(zoom),
    }, signal, pages || 4);
  }

  // Existing trails and paths. Sidewalks are left out so town blocks stay readable.
  async function trails(bounds, zoom, signal) {
    const result = await lineQuery(
      UTAH.services.trails,
      bounds,
      zoom,
      "Status='EXISTING' AND (Class IS NULL OR Class<>'Sidewalk')",
      "PrimaryName,DesignatedUses,Class,CartoCode,HorseAllowed,MotorizedAllowed,HikeDifficulty,BikeDifficulty,OwnerSteward,Shape__Length",
      signal,
      4
    );
    const features = toFeatures(result.features);
    features.forEach(function (feature) { feature.properties._source = "ugrc"; });
    return { features: features, incomplete: result.incomplete };
  }

  async function usfsTrails(bounds, zoom, signal) {
    const result = await lineQuery(
      UTAH.services.usfsTrails,
      bounds,
      zoom,
      "1=1",
      "trail_name,trail_no,trail_type,gis_miles,hiker_pedestrian_managed,bicycle_managed,pack_saddle_managed,motorcycle_managed",
      signal,
      3
    );
    const features = toFeatures(result.features);
    features.forEach(function (feature) { feature.properties._source = "usfs"; });
    return { features: features, incomplete: result.incomplete };
  }

  async function forestRoads(bounds, zoom, signal) {
    const result = await lineQuery(
      UTAH.services.usfsRoads,
      bounds,
      zoom,
      "route_status LIKE 'EX%'",
      "name,id,route_status,oper_maint_level,seg_length",
      signal,
      3
    );
    const features = toFeatures(result.features);
    features.forEach(function (feature) { feature.properties._source = "road"; });
    return { features: features, incomplete: result.incomplete };
  }

  function sqlString(value) {
    return "'" + String(value == null ? "" : value).replace(/'/g, "''") + "'";
  }

  // Every piece of one named trail or road, not only the bit in the current view.
  async function linesWhere(endpoint, where, outFields, zoom, signal) {
    const result = await queryPages(endpoint, {
      f: "json",
      where: where,
      outFields: outFields,
      returnGeometry: true,
      outSR: 4326,
      geometryPrecision: 5,
      maxAllowableOffset: simplifyForZoom(zoom),
    }, signal, 8);
    return toFeatures(result.features);
  }

  function normTrailName(value) {
    return String(value || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }

  // Keep a Forest Service line only when the statewide layer does not already
  // have that trail name, so the same path is not drawn twice.
  function combineTrails(ugrcFeatures, usfsFeatures) {
    const names = {};
    (ugrcFeatures || []).forEach(function (feature) {
      const name = normTrailName(feature.properties && feature.properties.PrimaryName);
      if (name) names[name] = true;
    });
    const extra = (usfsFeatures || []).filter(function (feature) {
      const name = normTrailName(feature.properties && feature.properties.trail_name);
      return name && !names[name];
    });
    return (ugrcFeatures || []).concat(extra);
  }

  async function trailheads(signal) {
    const result = await queryPages(UTAH.services.trailheads, {
      f: "json",
      where: "1=1",
      outFields: "PrimaryName,Features,PrimaryMaintenance,InfoURL",
      returnGeometry: true,
      outSR: 4326,
    }, signal, 2);
    const features = toFeatures(result.features);
    features.forEach(function (feature) { feature.properties._source = "trailhead"; });
    return features;
  }

  return {
    land: land,
    streams: streams,
    parcels: parcels,
    huntUnits: huntUnits,
    gauges: gauges,
    trails: trails,
    usfsTrails: usfsTrails,
    forestRoads: forestRoads,
    trailheads: trailheads,
    combineTrails: combineTrails,
    linesWhere: linesWhere,
    sqlString: sqlString,
    normTrailName: normTrailName,
    smallestHit: smallestHit,
    envelope: envelope,
    simplifyForZoom: simplifyForZoom,
  };
})();
