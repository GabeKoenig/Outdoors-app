// The map screen. Other files do the storage and the downloads.
// This file wires the buttons, the layers, and what happens when you tap.

(function () {
  const OWN_TYPE = { Private: "Private", Federal: "Federal", State: "State" };
  let map;
  let topoLayer;
  let imageryLayer;
  let landLayer;
  let parcelLayer;
  let streamLayer;
  let trailCasing;
  let trailLayer;
  let roadLayer;
  let headLayer;
  let highlightCasing;
  let highlightLayer;
  let huntLayer;
  let labelLayer;
  let stockingLayer;
  let gaugeLayer;
  let waypointLayer;
  let gpsMarker;
  let gpsCircle;
  let crosshair;

  let landFeatures = [];
  let parcelFeatures = [];
  let streamFeatures = [];
  let trailFeatures = [];
  let roadFeatures = [];
  let headFeatures = [];
  let huntFeatures = [];
  let gaugeList = [];
  let stockingMarkers = new Map();

  let layersOn = {
    land: true,
    parcels: true,
    hunts: true,
    streams: true,
    trails: true,
    trailheads: true,
    forestRoads: true,
    gauges: true,
    stocking: true,
    waypoints: true,
  };

  let landStamp = null;
  let streamStamp = null;
  let parcelStamp = null;
  let viewTimer = null;
  let work = 0;
  let hintText = "";

  let watchId = null;
  let followGps = false;
  let lastFix = null;
  let gpsText = "";

  let editingId = null;
  let placing = false;
  let saveController = null;
  let installEvent = null;
  let openingTrailPopup = false;
  let trailChoice = 0;
  const trailChoices = [];

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function beginWork() {
    work += 1;
    document.body.classList.add("loading");
    renderStatus();
  }

  function endWork() {
    work = Math.max(0, work - 1);
    if (!work) document.body.classList.remove("loading");
    renderStatus();
  }

  function renderStatus() {
    const bits = [];
    if (!navigator.onLine) bits.push("Offline");
    else if (work) bits.push("Loading");
    else bits.push("Online");
    if (gpsText) bits.push(gpsText);
    document.getElementById("status").textContent = bits.join(" · ");
  }

  function setHint(text) {
    hintText = text || "";
    const hint = document.getElementById("hint");
    hint.hidden = !hintText;
    hint.textContent = hintText;
  }

  function formatDay(iso) {
    if (!iso || iso.length < 10) return iso || "";
    const parts = iso.slice(0, 10).split("-");
    const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function formatWhen(iso) {
    if (!iso) return "time not reported";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleString();
  }

  function formatAcres(value) {
    const number = Number(value);
    if (!number || number < 1) return "";
    return "About " + Math.round(number).toLocaleString() + " acres";
  }

  function landInfo(feature) {
    if (!feature) return null;
    const sym = feature.properties.st_sym;
    const known = UTAH.land[sym];
    return known || { group: "Other", name: sym || "Unknown", color: "#8d8d8d" };
  }

  function openPanel(name) {
    const panel = document.getElementById("panel");
    if (panel.dataset.open === name && !panel.hidden) {
      closePanel();
      return;
    }
    panel.hidden = false;
    panel.dataset.open = name;
    const titles = {
      layers: "Layers",
      waypoints: "Waypoints",
      offline: "Offline maps",
      fish: "Fish stocking",
    };
    document.getElementById("panel-title").textContent = titles[name] || "Utah Outdoors";
    document.querySelectorAll(".panel-page").forEach(function (page) {
      page.hidden = page.id !== "panel-" + name;
    });
    document.querySelectorAll(".toolbar button").forEach(function (button) {
      button.classList.toggle("on", button.dataset.panel === name);
    });
    if (name === "waypoints") startPlacing();
    else stopPlacing();
    if (name === "offline") prepareOfflinePanel();
    if (name === "fish") renderFish();
    if (name === "layers") renderLegend();
  }

  function closePanel() {
    const panel = document.getElementById("panel");
    panel.hidden = true;
    panel.dataset.open = "";
    document.querySelectorAll(".toolbar button").forEach(function (button) {
      button.classList.remove("on");
    });
    stopPlacing();
  }

  function renderLegend() {
    const list = document.getElementById("legend");
    if (list.childElementCount) return;
    function add(color, label, kind) {
      const item = document.createElement("li");
      const swatch = document.createElement("i");
      swatch.className = "swatch" + (kind ? " " + kind : "");
      swatch.style.background = color;
      item.appendChild(swatch);
      item.appendChild(document.createTextNode(label));
      list.appendChild(item);
    }
    UTAH.legend.forEach(function (entry) {
      add(entry.color, entry.label);
    });
    add("#c2410c", "Hunt unit boundary", "line");
    add("#1a6fb5", "Stream or river", "line");
    add("#7c3f12", "Hiking trail", "line");
    add("#1f6b45", "Hike and bike trail", "line");
    add("#c2410c", "Motorized trail", "line");
    add("#4b5563", "Forest road", "line");
    add("#7c3f12", "Trailhead", "dot");
    add("#7ec8e3", "Streamflow gauge", "dot");
    add("#0f766e", "Fish stocking", "dot");
    add("#2b2722", "Property line", "line");
  }

  function paddedBounds() {
    return map.getBounds().pad(0.4);
  }

  function sameView(stamp, bounds, zoom) {
    if (!stamp) return false;
    if (stamp.zoom !== zoom) return false;
    return stamp.bounds.contains(bounds);
  }

  async function refreshLand() {
    if (!layersOn.land) {
      landFeatures = [];
      landLayer.clearLayers();
      landStamp = null;
      return;
    }
    const bounds = map.getBounds();
    const zoom = map.getZoom();
    if (navigator.onLine && sameView(landStamp, bounds, zoom)) return;
    const token = refreshLand.token = (refreshLand.token || 0) + 1;
    beginWork();
    try {
      if (!navigator.onLine) {
        const saved = await Offline.vectorsCovering(bounds);
        if (token !== refreshLand.token) return;
        landFeatures = saved.land;
        landStamp = null;
      } else {
        const box = paddedBounds();
        const result = await ArcGIS.land(box, zoom);
        if (token !== refreshLand.token) return;
        landFeatures = result.features;
        landStamp = { bounds: box, zoom: zoom, incomplete: result.incomplete };
      }
      drawFeatures(landLayer, landFeatures);
      updateHint();
    } catch (error) {
      if (token !== refreshLand.token) return;
      const saved = await Offline.vectorsCovering(bounds);
      landFeatures = saved.land;
      landStamp = null;
      drawFeatures(landLayer, landFeatures);
      if (!landFeatures.length) setHint("Land ownership did not load. Check your connection.");
    } finally {
      endWork();
    }
  }

  async function refreshStreams() {
    if (!layersOn.streams) {
      streamFeatures = [];
      streamLayer.clearLayers();
      streamStamp = null;
      return;
    }
    const bounds = map.getBounds();
    const zoom = map.getZoom();
    if (zoom < 9) {
      streamFeatures = [];
      streamLayer.clearLayers();
      streamStamp = null;
      updateHint();
      return;
    }
    if (navigator.onLine && sameView(streamStamp, bounds, zoom)) return;
    const token = refreshStreams.token = (refreshStreams.token || 0) + 1;
    beginWork();
    try {
      if (!navigator.onLine) {
        const saved = await Offline.vectorsCovering(bounds);
        if (token !== refreshStreams.token) return;
        streamFeatures = saved.streams;
        streamStamp = null;
      } else {
        const box = paddedBounds();
        const result = await ArcGIS.streams(box, zoom);
        if (token !== refreshStreams.token) return;
        streamFeatures = result.features;
        streamStamp = { bounds: box, zoom: zoom, incomplete: result.incomplete };
      }
      drawFeatures(streamLayer, streamFeatures);
      updateHint();
    } catch (error) {
      if (token !== refreshStreams.token) return;
      const saved = await Offline.vectorsCovering(bounds);
      streamFeatures = saved.streams;
      drawFeatures(streamLayer, streamFeatures);
    } finally {
      endWork();
    }
  }

  async function refreshParcels() {
    if (!layersOn.parcels || map.getZoom() < UTAH.parcelZoom) {
      parcelFeatures = [];
      parcelLayer.clearLayers();
      parcelStamp = null;
      updateHint();
      return;
    }
    const bounds = map.getBounds();
    const zoom = map.getZoom();
    if (navigator.onLine && sameView(parcelStamp, bounds, zoom)) return;
    const token = refreshParcels.token = (refreshParcels.token || 0) + 1;
    beginWork();
    try {
      if (!navigator.onLine) {
        const saved = await Offline.vectorsCovering(bounds);
        if (token !== refreshParcels.token) return;
        parcelFeatures = saved.parcels;
        parcelStamp = null;
      } else {
        const box = paddedBounds();
        const result = await ArcGIS.parcels(box);
        if (token !== refreshParcels.token) return;
        parcelFeatures = result.features;
        parcelStamp = { bounds: box, zoom: zoom, incomplete: result.incomplete };
      }
      drawFeatures(parcelLayer, parcelFeatures);
      updateHint();
    } catch (error) {
      if (token !== refreshParcels.token) return;
      const saved = await Offline.vectorsCovering(bounds);
      parcelFeatures = saved.parcels;
      drawFeatures(parcelLayer, parcelFeatures);
    } finally {
      endWork();
    }
  }

  function drawFeatures(layer, features) {
    layer.clearLayers();
    if (!features.length) return;
    layer.addData({ type: "FeatureCollection", features: features });
  }

  function updateHint() {
    if (layersOn.trails && map.getZoom() < UTAH.trailZoom) {
      setHint("Zoom in to see trails.");
      return;
    }
    if (layersOn.parcels && map.getZoom() >= 15 && map.getZoom() < UTAH.parcelZoom) {
      setHint("Zoom in to see property lines.");
      return;
    }
    if (layersOn.streams && map.getZoom() < 9) {
      setHint("Zoom in to see streams.");
      return;
    }
    if (landStamp && landStamp.incomplete) {
      setHint("Zoom in to fill in the rest of the land ownership.");
      return;
    }
    if (parcelStamp && parcelStamp.incomplete) {
      setHint("Zoom in a bit more to see every property line here.");
      return;
    }
    setHint("");
  }

  async function refreshHunts() {
    if (!layersOn.hunts) {
      huntFeatures = [];
      huntLayer.clearLayers();
      labelLayer.clearLayers();
      return;
    }
    beginWork();
    try {
      if (navigator.onLine) {
        huntFeatures = await ArcGIS.huntUnits();
        try { await Offline.remember("hunts", huntFeatures); } catch (error) { /* storage is optional */ }
      } else {
        huntFeatures = (await Offline.recall("hunts")) || [];
      }
    } catch (error) {
      huntFeatures = (await Offline.recall("hunts")) || [];
      if (!huntFeatures.length) setHint("Hunt units did not load.");
    } finally {
      endWork();
    }
    drawFeatures(huntLayer, huntFeatures);
    refreshHuntLabels();
  }

  function featureCenter(feature) {
    let ring = null;
    const geometry = feature.geometry;
    if (!geometry) return null;
    if (geometry.type === "Polygon") ring = geometry.coordinates[0];
    if (geometry.type === "MultiPolygon") {
      geometry.coordinates.forEach(function (polygon) {
        if (polygon[0] && (!ring || polygon[0].length > ring.length)) ring = polygon[0];
      });
    }
    if (!ring || !ring.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    ring.forEach(function (point) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
    });
    return [(minY + maxY) / 2, (minX + maxX) / 2];
  }

  function refreshHuntLabels() {
    labelLayer.clearLayers();
    if (!layersOn.hunts || map.getZoom() < 10) return;
    huntFeatures.forEach(function (feature) {
      const center = featureCenter(feature);
      const name = feature.properties.Boundary_Name;
      if (!center || !name) return;
      const icon = L.divIcon({
        className: "unit-label",
        html: esc(name),
        iconSize: [150, 36],
        iconAnchor: [75, 18],
      });
      L.marker(center, { icon: icon, interactive: false, keyboard: false }).addTo(labelLayer);
    });
  }

  async function refreshGauges() {
    gaugeLayer.clearLayers();
    if (!layersOn.gauges) return;
    beginWork();
    try {
      if (navigator.onLine) {
        gaugeList = await ArcGIS.gauges();
        try { await Offline.remember("gauges", gaugeList); } catch (error) { /* ignore */ }
      } else {
        gaugeList = (await Offline.recall("gauges")) || [];
      }
    } catch (error) {
      gaugeList = (await Offline.recall("gauges")) || [];
    } finally {
      endWork();
    }
    gaugeList.forEach(function (gauge) {
      if (gauge.lat == null || gauge.lng == null) return;
      const marker = L.circleMarker([gauge.lat, gauge.lng], {
        radius: 7,
        color: "#083044",
        weight: 2,
        fillColor: "#7ec8e3",
        fillOpacity: 0.95,
      });
      marker.bindPopup(gaugePopup(gauge), { maxWidth: 280 });
      marker.addTo(gaugeLayer);
    });
  }

  function gaugePopup(gauge) {
    const raw = Number(gauge.cfs);
    const missing = !Number.isFinite(raw) || raw <= -999;
    const unit = gauge.unit === "ft3/s" ? "cfs" : (gauge.unit || "cfs");
    const flow = missing ? "No current reading" : Math.round(raw).toLocaleString() + " " + esc(unit);
    const link = "https://waterdata.usgs.gov/monitoring-location/" + encodeURIComponent(gauge.id) + "/";
    return "<strong>" + esc(gauge.name) + "</strong><br>"
      + flow + "<br>Measured " + esc(formatWhen(gauge.time))
      + "<br><a href=\"" + link + "\" target=\"_blank\" rel=\"noopener\">Open the USGS page</a>";
  }

  async function refreshStocking() {
    stockingLayer.clearLayers();
    stockingMarkers = new Map();
    if (!layersOn.stocking) return;
    beginWork();
    try {
      if (!Stocking.state.loaded) await Stocking.load();
    } catch (error) {
      setHint("Fish stocking list did not load.");
      endWork();
      return;
    }
    endWork();
    if (!layersOn.stocking) return;
    Stocking.state.groups.forEach(function (group) {
      if (group.lat == null || group.lng == null) return;
      const marker = L.circleMarker([group.lat, group.lng], {
        radius: 6,
        color: "#083c38",
        weight: 2,
        fillColor: "#0f766e",
        fillOpacity: 0.95,
      });
      marker.bindPopup(stockingPopup(group), { maxWidth: 300 });
      marker.addTo(stockingLayer);
      stockingMarkers.set(group.key, marker);
    });
    if (document.getElementById("panel").dataset.open === "fish") renderFish();
  }

  function stockingPopup(group) {
    const lines = group.events.slice(0, 6).map(function (event) {
      const count = event.quantity == null ? "?" : Number(event.quantity).toLocaleString();
      return esc(formatDay(event.date)) + " · " + esc(event.species) + " · " + count + " · " + esc(event.length);
    }).join("<br>");
    const more = group.events.length > 6
      ? "<br>And " + (group.events.length - 6) + " more in the Fish list."
      : "";
    const approx = group.location === "stream"
      ? "<br>Approximate spot from the stream name."
      : "";
    return "<strong>" + esc(group.water) + "</strong><br>"
      + esc(group.county) + " County" + approx + "<br>" + lines + more;
  }

  function drawWaypoints() {
    waypointLayer.clearLayers();
    if (!layersOn.waypoints) return;
    let saved = [];
    try {
      saved = Waypoints.list();
    } catch (error) {
      return;
    }
    saved.forEach(function (waypoint) {
      const info = Waypoints.typeInfo(waypoint.type);
      const marker = L.circleMarker([waypoint.lat, waypoint.lng], {
        radius: 8,
        color: "#1c1915",
        weight: 2,
        fillColor: info.color,
        fillOpacity: 0.95,
      });
      marker.bindPopup(waypointPopup(waypoint));
      marker.addTo(waypointLayer);
    });
  }

  function waypointPopup(waypoint) {
    const info = Waypoints.typeInfo(waypoint.type);
    const note = waypoint.note ? "<br>" + esc(waypoint.note) : "";
    return "<strong>" + esc(waypoint.name) + "</strong><br>"
      + esc(info.label) + note
      + "<br><button type=\"button\" class=\"wp-edit\" data-id=\"" + esc(waypoint.id) + "\">Edit</button>";
  }

  function milesText(meters) {
    const number = Number(meters);
    if (!number || number < 1) return "";
    const miles = number / 1609.344;
    if (miles < 0.1) return "Under 0.1 mi";
    return miles.toFixed(1) + " mi";
  }

  function trailStyle(feature) {
    const props = feature.properties || {};
    if (props._source === "road") {
      return { color: "#4b5563", weight: 2.5, opacity: 0.9, dashArray: "7 5" };
    }
    const motor = props.MotorizedAllowed === "Yes" || !!props.motorcycle_managed;
    const code = props.CartoCode || "";
    if (code.indexOf("Road-concurrent") !== -1) {
      return { color: "#57534e", weight: 2.5, opacity: 0.85, dashArray: "5 4" };
    }
    if (motor) {
      return { color: "#c2410c", weight: 3.5, opacity: 0.95, dashArray: "2 7" };
    }
    if (code.indexOf("Hiking Only") === 0) {
      return { color: "#7c3f12", weight: 3.5, opacity: 0.95 };
    }
    return { color: "#1f6b45", weight: 3.5, opacity: 0.95 };
  }

  function trailPopup(feature, totalMiles, segmentCount) {
    const props = feature.properties || {};
    if (props._source === "road") {
      return "<strong>" + esc(props.name || "Forest road") + "</strong>"
        + "<br>Forest road"
        + (props.id ? "<br>Number " + esc(props.id) : "")
        + (props.route_status ? "<br>" + esc(props.route_status) : "")
        + (props.oper_maint_level ? "<br>Maintenance " + esc(props.oper_maint_level) : "")
        + lengthHtml(feature, totalMiles, segmentCount)
        + "<br>U.S. Forest Service";
    }
    if (props._source === "trailhead") {
      const link = props.InfoURL && String(props.InfoURL).indexOf("http") === 0
        ? "<br><a href=\"" + esc(props.InfoURL) + "\" target=\"_blank\" rel=\"noopener\">More information</a>"
        : "";
      return "<strong>" + esc(props.PrimaryName || "Trailhead") + "</strong>"
        + "<br>Trailhead"
        + (props.Features ? "<br>" + esc(props.Features) : "")
        + (props.PrimaryMaintenance ? "<br>Maintained by " + esc(props.PrimaryMaintenance) : "")
        + link;
    }
    if (props._source === "usfs") {
      const uses = [];
      if (props.hiker_pedestrian_managed) uses.push("Hike");
      if (props.bicycle_managed) uses.push("Bike");
      if (props.pack_saddle_managed) uses.push("Horse");
      if (props.motorcycle_managed) uses.push("Motorcycle");
      return "<strong>" + esc(props.trail_name || "Forest trail") + "</strong>"
        + "<br>" + esc(props.trail_type || "Trail")
        + (props.trail_no ? " " + esc(props.trail_no) : "")
        + (uses.length ? "<br>" + esc(uses.join(", ")) : "")
        + lengthHtml(feature, totalMiles, segmentCount)
        + "<br>National Forest System trail";
    }
    const bits = [];
    if (props.CartoCode) bits.push(props.CartoCode);
    else if (props.DesignatedUses) bits.push(props.DesignatedUses);
    if (props.HikeDifficulty) bits.push("Hike: " + props.HikeDifficulty);
    if (props.BikeDifficulty) bits.push("Bike: " + props.BikeDifficulty);
    if (props.HorseAllowed === "Yes") bits.push("Horses allowed");
    if (props.MotorizedAllowed === "Yes") bits.push("Motorized allowed");
    return "<strong>" + esc(props.PrimaryName || "Trail") + "</strong>"
      + "<br>" + esc(props.Class || "Trail")
      + (bits.length ? "<br>" + esc(bits.join(" · ")) : "")
      + lengthHtml(feature, totalMiles, segmentCount)
      + (props.OwnerSteward ? "<br>" + esc(props.OwnerSteward) : "");
  }

  function formatMiles(miles) {
    if (!miles || miles < 0.1) return "Under 0.1 mi";
    return miles.toFixed(1) + " mi";
  }

  function lengthHtml(feature, total, count) {
    if (total) {
      const label = count > 1 ? " for this whole trail" : "";
      return "<br>" + esc(formatMiles(total) + label);
    }
    const props = feature.properties || {};
    if (props._source === "road" && props.seg_length) {
      return "<br>" + esc(Number(props.seg_length).toFixed(1) + " mi (this piece)");
    }
    if (props._source === "usfs" && props.gis_miles) {
      return "<br>" + esc(Number(props.gis_miles).toFixed(1) + " mi");
    }
    const piece = milesText(props.Shape__Length);
    return piece ? "<br>" + esc(piece + " (this piece)") : "";
  }

  function drawTrails(features) {
    trailCasing.clearLayers();
    trailLayer.clearLayers();
    if (!features.length) return;
    const collection = { type: "FeatureCollection", features: features };
    trailCasing.addData(collection);
    trailLayer.addData(collection);
  }

  async function refreshTrails() {
    if (!layersOn.trails) {
      trailFeatures = [];
      refreshTrails.stamp = null;
      drawTrails([]);
      clearHighlight();
      return;
    }
    const bounds = map.getBounds();
    const zoom = map.getZoom();
    if (zoom < UTAH.trailZoom) {
      trailFeatures = [];
      drawTrails([]);
      updateHint();
      return;
    }
    if (navigator.onLine && sameView(refreshTrails.stamp, bounds, zoom)) return;
    const token = refreshTrails.token = (refreshTrails.token || 0) + 1;
    beginWork();
    try {
      let features;
      if (!navigator.onLine) {
        const saved = await Offline.vectorsCovering(bounds);
        features = saved.trails;
      } else {
        const box = paddedBounds();
        const ugrc = await ArcGIS.trails(box, zoom);
        const usfs = await ArcGIS.usfsTrails(box, zoom);
        if (token !== refreshTrails.token) return;
        features = ArcGIS.combineTrails(ugrc.features, usfs.features);
        refreshTrails.stamp = { bounds: box, zoom: zoom, incomplete: ugrc.incomplete || usfs.incomplete };
      }
      if (token !== refreshTrails.token) return;
      trailFeatures = features;
      drawTrails(features);
      updateHint();
    } catch (error) {
      if (token !== refreshTrails.token) return;
      const saved = await Offline.vectorsCovering(bounds);
      trailFeatures = saved.trails;
      drawTrails(trailFeatures);
    } finally {
      endWork();
    }
  }

  async function refreshRoads() {
    if (!layersOn.forestRoads) {
      roadFeatures = [];
      refreshRoads.stamp = null;
      roadLayer.clearLayers();
      return;
    }
    const bounds = map.getBounds();
    const zoom = map.getZoom();
    if (zoom < UTAH.forestRoadZoom) {
      roadFeatures = [];
      roadLayer.clearLayers();
      return;
    }
    if (navigator.onLine && sameView(refreshRoads.stamp, bounds, zoom)) return;
    const token = refreshRoads.token = (refreshRoads.token || 0) + 1;
    beginWork();
    try {
      if (!navigator.onLine) {
        const saved = await Offline.vectorsCovering(bounds);
        if (token !== refreshRoads.token) return;
        roadFeatures = saved.forestRoads;
      } else {
        const box = paddedBounds();
        const result = await ArcGIS.forestRoads(box, zoom);
        if (token !== refreshRoads.token) return;
        roadFeatures = result.features;
        refreshRoads.stamp = { bounds: box, zoom: zoom };
      }
      roadLayer.clearLayers();
      if (roadFeatures.length) roadLayer.addData({ type: "FeatureCollection", features: roadFeatures });
    } catch (error) {
      if (token !== refreshRoads.token) return;
      const saved = await Offline.vectorsCovering(bounds);
      roadFeatures = saved.forestRoads;
      roadLayer.clearLayers();
      if (roadFeatures.length) roadLayer.addData({ type: "FeatureCollection", features: roadFeatures });
    } finally {
      endWork();
    }
  }

  async function refreshTrailheads() {
    if (!layersOn.trailheads || map.getZoom() < 9) {
      headLayer.clearLayers();
      return;
    }
    if (navigator.onLine && headFeatures.length && headLayer.getLayers().length) return;
    const token = refreshTrailheads.token = (refreshTrailheads.token || 0) + 1;
    beginWork();
    try {
      if (!headFeatures.length || !navigator.onLine) {
        if (navigator.onLine) {
          headFeatures = await ArcGIS.trailheads();
          try { await Offline.remember("trailheads", headFeatures); } catch (error) { /* optional */ }
        } else {
          const remembered = await Offline.recall("trailheads");
          if (remembered && remembered.length) headFeatures = remembered;
          else {
            const saved = await Offline.vectorsCovering(map.getBounds());
            headFeatures = saved.trailheads;
          }
        }
      }
      if (token !== refreshTrailheads.token) return;
      headLayer.clearLayers();
      if (headFeatures.length) headLayer.addData({ type: "FeatureCollection", features: headFeatures });
    } catch (error) {
      if (token !== refreshTrailheads.token) return;
      const remembered = await Offline.recall("trailheads");
      headFeatures = remembered || [];
      headLayer.clearLayers();
      if (headFeatures.length) headLayer.addData({ type: "FeatureCollection", features: headFeatures });
    } finally {
      endWork();
    }
  }

  function refreshView() {
    refreshLand();
    refreshStreams();
    refreshParcels();
    refreshTrails();
    refreshRoads();
    refreshTrailheads();
    updateHint();
    if (placing) updateWaypointCoords();
    if (!document.getElementById("panel-offline").hidden) updateOfflineEstimate();
  }

  function scheduleView() {
    clearTimeout(viewTimer);
    viewTimer = setTimeout(refreshView, 350);
  }

  function setBase(kind) {
    if (kind === "imagery") {
      if (map.hasLayer(topoLayer)) map.removeLayer(topoLayer);
      if (!map.hasLayer(imageryLayer)) imageryLayer.addTo(map);
    } else {
      if (map.hasLayer(imageryLayer)) map.removeLayer(imageryLayer);
      if (!map.hasLayer(topoLayer)) topoLayer.addTo(map);
    }
    const radio = document.querySelector('input[name="base"][value="' + (kind === "imagery" ? "imagery" : "topo") + '"]');
    if (radio) radio.checked = true;
  }

  function pointSegmentDistance(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) return Math.hypot(point.x - start.x, point.y - start.y);
    let t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
  }

  function closestTrailPixels(latlng, feature) {
    const geometry = feature.geometry;
    if (!geometry) return Infinity;
    const lines = geometry.type === "LineString"
      ? [geometry.coordinates]
      : geometry.type === "MultiLineString"
        ? geometry.coordinates
        : [];
    const point = map.latLngToLayerPoint(latlng);
    let best = Infinity;
    lines.forEach(function (line) {
      for (let i = 1; i < line.length; i += 1) {
        const start = map.latLngToLayerPoint([line[i - 1][1], line[i - 1][0]]);
        const end = map.latLngToLayerPoint([line[i][1], line[i][0]]);
        best = Math.min(best, pointSegmentDistance(point, start, end));
      }
    });
    return best;
  }

  function trailKey(feature) {
    const props = feature.properties || {};
    if (props._source === "road" && (props.id || props.name)) return "road:" + (props.id || props.name);
    if (props._source === "usfs" && (props.trail_no || props.trail_name)) {
      return "usfs:" + (props.trail_no || "") + ":" + ArcGIS.normTrailName(props.trail_name);
    }
    const name = ArcGIS.normTrailName(props.PrimaryName);
    if (name) return "ugrc:" + name;
    if (!props._hitKey) props._hitKey = "piece-" + (props.OBJECTID || props.objectid || props.Shape__Length || "x");
    return props._hitKey;
  }

  function trailLabel(feature) {
    const props = feature.properties || {};
    if (props._source === "road") return "Forest road " + (props.name || props.id || "");
    if (props._source === "usfs") return props.trail_name || props.trail_no || "Forest trail";
    return props.PrimaryName || "Trail";
  }

  function loadedSegments(key) {
    const found = [];
    function take(list) {
      (list || []).forEach(function (feature) {
        if (trailKey(feature) === key) found.push(feature);
      });
    }
    if (layersOn.trails) take(trailFeatures);
    if (layersOn.forestRoads) take(roadFeatures);
    return found;
  }

  function haversineMeters(start, end) {
    const radius = 6371000;
    const lat1 = start[1] * Math.PI / 180;
    const lat2 = end[1] * Math.PI / 180;
    const dLat = lat2 - lat1;
    const dLng = (end[0] - start[0]) * Math.PI / 180;
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function featureMiles(feature) {
    const geometry = feature.geometry;
    if (!geometry) return 0;
    const lines = geometry.type === "LineString"
      ? [geometry.coordinates]
      : geometry.type === "MultiLineString"
        ? geometry.coordinates
        : [];
    let meters = 0;
    lines.forEach(function (line) {
      for (let i = 1; i < line.length; i += 1) meters += haversineMeters(line[i - 1], line[i]);
    });
    return meters / 1609.344;
  }

  function totalFeatureMiles(features) {
    let miles = 0;
    features.forEach(function (feature) { miles += featureMiles(feature); });
    return miles;
  }

  function trailsNear(latlng) {
    const hits = [];
    function consider(feature) {
      const distance = closestTrailPixels(latlng, feature);
      if (distance <= UTAH.trailTapPixels) hits.push({ feature: feature, distance: distance });
    }
    if (layersOn.trails && map.getZoom() >= UTAH.trailZoom) trailFeatures.forEach(consider);
    if (layersOn.forestRoads && map.getZoom() >= UTAH.forestRoadZoom) roadFeatures.forEach(consider);
    hits.sort(function (a, b) { return a.distance - b.distance; });
    const groups = [];
    const seen = {};
    hits.forEach(function (hit) {
      const key = trailKey(hit.feature);
      if (seen[key] == null) {
        seen[key] = groups.length;
        groups.push({
          key: key,
          feature: hit.feature,
          distance: hit.distance,
          label: trailLabel(hit.feature),
        });
      }
    });
    return groups;
  }

  function showHighlight(features) {
    highlightCasing.clearLayers();
    highlightLayer.clearLayers();
    if (!features || !features.length) return;
    const collection = { type: "FeatureCollection", features: features };
    highlightCasing.addData(collection);
    highlightLayer.addData(collection);
  }

  function clearHighlight() {
    trailChoice += 1;
    showHighlight([]);
  }

  function popupOptions() {
    return {
      maxWidth: 300,
      autoPanPaddingTopLeft: L.point(48, 108),
      autoPanPaddingBottomRight: L.point(16, 110),
    };
  }

  function openTrailPopup(latlng, html) {
    openingTrailPopup = true;
    L.popup(popupOptions()).setLatLng(latlng).setContent(html).openOn(map);
    openingTrailPopup = false;
  }

  async function wholeTrail(group) {
    const props = group.feature.properties || {};
    const zoom = Math.max(map.getZoom(), 14);
    try {
      if (props._source === "road" && props.id) {
        const features = await ArcGIS.linesWhere(
          UTAH.services.usfsRoads,
          "id=" + ArcGIS.sqlString(props.id),
          "name,id,route_status,oper_maint_level,seg_length",
          zoom
        );
        features.forEach(function (feature) { feature.properties._source = "road"; });
        return features;
      }
      if (props._source === "usfs" && (props.trail_no || props.trail_name)) {
        const where = props.trail_no
          ? "trail_no=" + ArcGIS.sqlString(props.trail_no)
          : "trail_name=" + ArcGIS.sqlString(props.trail_name);
        const features = await ArcGIS.linesWhere(
          UTAH.services.usfsTrails,
          where,
          "trail_name,trail_no,trail_type,gis_miles,hiker_pedestrian_managed,bicycle_managed,pack_saddle_managed,motorcycle_managed",
          zoom
        );
        features.forEach(function (feature) { feature.properties._source = "usfs"; });
        return features;
      }
      if (props.PrimaryName) {
        const features = await ArcGIS.linesWhere(
          UTAH.services.trails,
          "PrimaryName=" + ArcGIS.sqlString(props.PrimaryName),
          "PrimaryName,DesignatedUses,Class,CartoCode,HorseAllowed,MotorizedAllowed,HikeDifficulty,BikeDifficulty,OwnerSteward,Shape__Length",
          zoom
        );
        features.forEach(function (feature) { feature.properties._source = "ugrc"; });
        return features;
      }
    } catch (error) {
      return null;
    }
    return null;
  }

  async function chooseTrail(group, latlng) {
    const token = trailChoice = trailChoice + 1;
    const local = loadedSegments(group.key);
    let features = local.length ? local : [group.feature];
    showHighlight(features);
    openTrailPopup(latlng, trailPopup(group.feature, totalFeatureMiles(features), features.length));
    if (!navigator.onLine) return;
    const full = await wholeTrail(group);
    if (token !== trailChoice || !full || full.length <= features.length) return;
    features = full;
    showHighlight(features);
    openTrailPopup(latlng, trailPopup(group.feature, totalFeatureMiles(features), features.length));
  }

  function previewTrail(group) {
    trailChoice += 1;
    const local = loadedSegments(group.key);
    showHighlight(local.length ? local : [group.feature]);
  }

  function pickListHtml(groups, title) {
    trailChoices.length = 0;
    groups.forEach(function (group) { trailChoices.push(group); });
    const buttons = groups.map(function (group, index) {
      return "<button type=\"button\" class=\"trail-pick\" data-pick=\"" + index + "\">"
        + esc(group.label) + "</button>";
    }).join("");
    return "<strong>" + esc(title) + "</strong><div class=\"trail-picks\">" + buttons + "</div>";
  }

  function onMapClick(event) {
    if (placing) return;
    const groups = trailsNear(event.latlng);
    if (groups.length === 1) {
      chooseTrail(groups[0], event.latlng);
      return;
    }
    if (groups.length > 1) {
      trailChoice += 1;
      const shown = groups.slice(0, 6);
      const title = groups.length > shown.length
        ? shown.length + " closest of " + groups.length + " trails"
        : groups.length + " trails here";
      showHighlight([]);
      openTrailPopup(event.latlng, pickListHtml(shown, title));
      return;
    }
    clearHighlight();
    const land = layersOn.land ? ArcGIS.smallestHit(landFeatures, event.latlng) : null;
    const hunt = layersOn.hunts ? ArcGIS.smallestHit(huntFeatures, event.latlng) : null;
    const parcel = layersOn.parcels ? ArcGIS.smallestHit(parcelFeatures, event.latlng) : null;
    if (!land && !hunt && !parcel) return;
    L.popup(popupOptions()).setLatLng(event.latlng).setContent(placeHtml(land, hunt, parcel)).openOn(map);
  }

  function placeHtml(land, hunt, parcel) {
    const parts = [];
    if (land) {
      const info = landInfo(land);
      const acres = formatAcres(land.properties.gis_acres);
      parts.push("<strong>" + esc(info.name) + "</strong><br>" + esc(info.group) + (acres ? "<br>" + esc(acres) : ""));
    }
    if (hunt) {
      const name = hunt.properties.Boundary_Name || "Hunt unit";
      const id = hunt.properties.Unit_ID ? " (unit " + hunt.properties.Unit_ID + ")" : "";
      parts.push("<strong>Hunt unit</strong><br>" + esc(name + id));
    }
    if (parcel) {
      const kind = OWN_TYPE[parcel.properties.OWN_TYPE];
      parts.push("<strong>Property line</strong><br>" + (kind ? esc(kind) + " land. " : "") + "Not a survey, and not an owner name.");
    }
    return parts.join("<hr>");
  }

  function updateLocateButton() {
    const button = document.getElementById("btn-locate");
    if (watchId == null) button.textContent = "Locate";
    else if (followGps) button.textContent = "GPS on";
    else button.textContent = "Recenter";
    button.classList.toggle("on", watchId != null);
  }

  function showFix(position) {
    const latlng = [position.coords.latitude, position.coords.longitude];
    const accuracy = position.coords.accuracy;
    const previous = lastFix;
    lastFix = latlng;
    if (!gpsMarker) {
      gpsMarker = L.circleMarker(latlng, {
        radius: 8,
        color: "#ffffff",
        weight: 3,
        fillColor: "#1a56c4",
        fillOpacity: 1,
      }).addTo(map);
      gpsCircle = L.circle(latlng, {
        radius: accuracy || 1,
        color: "#1a56c4",
        weight: 1,
        fillColor: "#1a56c4",
        fillOpacity: 0.15,
      }).addTo(map);
    } else {
      gpsMarker.setLatLng(latlng);
      gpsCircle.setLatLng(latlng);
      gpsCircle.setRadius(accuracy || 1);
    }
    const meters = accuracy == null || Number.isNaN(accuracy) ? "?" : Math.round(accuracy) + " m";
    gpsText = "GPS ± " + meters;
    renderStatus();
    if (!followGps) return;
    const moved = !previous || map.distance(previous, latlng) > 20;
    if (!moved && map.getZoom() >= 14) return;
    const zoom = map.getZoom() < 14 ? 15 : map.getZoom();
    map.setView(latlng, zoom);
  }

  function locate() {
    if (!navigator.geolocation) {
      gpsText = "This browser has no GPS";
      renderStatus();
      return;
    }
    if (watchId != null && followGps) {
      stopGps();
      return;
    }
    followGps = true;
    placing = false;
    if (lastFix) map.setView(lastFix, Math.max(map.getZoom(), 15));
    if (watchId == null) {
      gpsText = "Looking for GPS…";
      renderStatus();
      watchId = navigator.geolocation.watchPosition(showFix, function (error) {
        gpsText = error.code === 1 ? "Location permission is off" : "No GPS fix yet";
        renderStatus();
      }, { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 });
    }
    updateLocateButton();
  }

  function stopGps() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    followGps = false;
    gpsText = "";
    if (gpsMarker) {
      map.removeLayer(gpsMarker);
      gpsMarker = null;
    }
    if (gpsCircle) {
      map.removeLayer(gpsCircle);
      gpsCircle = null;
    }
    updateLocateButton();
    renderStatus();
  }

  function fillWaypointTypes() {
    const select = document.getElementById("wp-type");
    Waypoints.TYPES.forEach(function (type) {
      const option = document.createElement("option");
      option.value = type.id;
      option.textContent = type.label;
      select.appendChild(option);
    });
  }

  function startPlacing() {
    placing = true;
    followGps = false;
    updateLocateButton();
    if (!crosshair) {
      crosshair = document.createElement("div");
      crosshair.id = "crosshair";
      map.getContainer().appendChild(crosshair);
    }
    crosshair.hidden = false;
    updateWaypointCoords();
    renderWaypointList();
  }

  function stopPlacing() {
    placing = false;
    if (crosshair) crosshair.hidden = true;
  }

  function updateWaypointCoords() {
    if (!placing) return;
    const center = map.getCenter();
    document.getElementById("wp-coords").textContent =
      center.lat.toFixed(5) + ", " + center.lng.toFixed(5);
  }

  function resetWaypointForm() {
    editingId = null;
    document.getElementById("wp-name").value = "";
    document.getElementById("wp-note").value = "";
    document.getElementById("wp-type").value = "camp";
    document.getElementById("wp-delete").hidden = true;
    document.getElementById("wp-error").hidden = true;
    document.getElementById("wp-save").textContent = "Save waypoint";
  }

  function loadWaypointForm(waypoint) {
    editingId = waypoint.id;
    document.getElementById("wp-name").value = waypoint.name || "";
    document.getElementById("wp-note").value = waypoint.note || "";
    document.getElementById("wp-type").value = waypoint.type || "other";
    document.getElementById("wp-delete").hidden = false;
    document.getElementById("wp-save").textContent = "Save changes";
    map.setView([waypoint.lat, waypoint.lng], Math.max(map.getZoom(), 14));
  }

  function renderWaypointList() {
    const list = document.getElementById("wp-list");
    clearNode(list);
    let saved = [];
    try {
      saved = Waypoints.list();
    } catch (error) {
      const problem = document.createElement("p");
      problem.className = "error";
      problem.textContent = "This browser will not store waypoints. Private mode does that.";
      list.appendChild(problem);
      return;
    }
    if (!saved.length) {
      const empty = document.createElement("p");
      empty.className = "help";
      empty.textContent = "No waypoints yet.";
      list.appendChild(empty);
      return;
    }
    saved.forEach(function (waypoint) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "card";
      const title = document.createElement("strong");
      title.textContent = waypoint.name;
      const meta = document.createElement("span");
      meta.textContent = Waypoints.typeInfo(waypoint.type).label
        + (waypoint.note ? " · " + waypoint.note : "");
      button.appendChild(title);
      button.appendChild(meta);
      button.addEventListener("click", function () {
        loadWaypointForm(waypoint);
      });
      list.appendChild(button);
    });
  }

  function saveWaypoint() {
    const error = document.getElementById("wp-error");
    const center = map.getCenter();
    try {
      Waypoints.save({
        id: editingId,
        name: document.getElementById("wp-name").value,
        note: document.getElementById("wp-note").value,
        type: document.getElementById("wp-type").value,
        lat: center.lat,
        lng: center.lng,
      });
    } catch (saveError) {
      error.hidden = false;
      error.textContent = "Could not save. This browser may be blocking storage.";
      return;
    }
    error.hidden = true;
    resetWaypointForm();
    drawWaypoints();
    renderWaypointList();
  }

  function deleteWaypoint() {
    if (!editingId) return;
    if (!window.confirm("Delete this waypoint?")) return;
    Waypoints.remove(editingId);
    resetWaypointForm();
    drawWaypoints();
    renderWaypointList();
  }

  function prepareOfflinePanel() {
    const zoom = Math.round(map.getZoom());
    document.getElementById("off-min").value = String(Math.max(8, Math.min(16, zoom)));
    document.getElementById("off-max").value = String(Math.max(8, Math.min(16, zoom + 2)));
    updateOfflineEstimate();
    renderSavedAreas();
    refreshStorageLine();
  }

  function offlineChoices() {
    const minZ = clampZoom(document.getElementById("off-min").value);
    const maxZ = clampZoom(document.getElementById("off-max").value);
    const kinds = [];
    if (document.getElementById("off-topo").checked) kinds.push("topo");
    if (document.getElementById("off-imagery").checked) kinds.push("imagery");
    return { minZ: Math.min(minZ, maxZ), maxZ: Math.max(minZ, maxZ), kinds: kinds };
  }

  function clampZoom(value) {
    const number = Number(value);
    if (!number) return 12;
    return Math.max(8, Math.min(16, Math.round(number)));
  }

  function updateOfflineEstimate() {
    if (!map) return;
    const bounds = map.getBounds();
    const miles = Offline.viewMiles(bounds);
    const size = document.getElementById("off-size");
    size.textContent = "This view is about " + Math.max(1, Math.round(miles.width))
      + " by " + Math.max(1, Math.round(miles.height)) + " miles.";
    const choice = offlineChoices();
    const estimate = document.getElementById("off-estimate");
    if (!choice.kinds.length) {
      estimate.textContent = "Pick topo, satellite, or both before downloading.";
      return;
    }
    const plan = Offline.estimate(bounds, choice.minZ, choice.maxZ, choice.kinds);
    const token = updateOfflineEstimate.token = (updateOfflineEstimate.token || 0) + 1;
    estimate.textContent = "Estimate before download: " + plan.tiles.toLocaleString()
      + " tiles · about " + Offline.formatBytes(plan.bytes)
      + (plan.tiles > UTAH.maxTiles ? ". That is over the " + UTAH.maxTiles.toLocaleString() + " tile limit." : ".");
    Offline.measure(bounds, choice.minZ, choice.maxZ, choice.kinds).then(function (measured) {
      if (token !== updateOfflineEstimate.token) return;
      if (!document.getElementById("off-estimate")) return;
      estimate.textContent = "Estimate before download: " + measured.tiles.toLocaleString()
        + " tiles · " + Offline.formatBytes(measured.bytes)
        + (measured.measured ? " (checked a few pictures)." : " (approximate).")
        + (measured.tiles > UTAH.maxTiles ? " Over the " + UTAH.maxTiles.toLocaleString() + " tile limit." : "");
    });
  }

  async function refreshStorageLine() {
    const node = document.getElementById("off-storage");
    const info = await Offline.storageInfo();
    if (!info || !info.quota) {
      node.textContent = "This browser does not report how much room is left.";
      return;
    }
    node.textContent = "Storage used: " + Offline.formatBytes(info.usage)
      + " of about " + Offline.formatBytes(info.quota)
      + ". This phone agreed to keep saved maps: " + (info.persisted ? "yes" : "not yet") + ".";
  }

  async function renderSavedAreas() {
    const list = document.getElementById("off-list");
    clearNode(list);
    const areas = await Offline.listAreas();
    if (!areas.length) {
      const empty = document.createElement("p");
      empty.className = "help";
      empty.textContent = "No saved areas yet.";
      list.appendChild(empty);
      return;
    }
    areas.forEach(function (area) {
      const card = document.createElement("div");
      card.className = "card";
      const title = document.createElement("strong");
      title.textContent = area.name;
      const meta = document.createElement("span");
      const when = formatDay(area.created) || "Saved";
      const planned = area.tilePlanned ? " of " + area.tilePlanned.toLocaleString() : "";
      meta.textContent = when + " · " + (area.tileCount || 0).toLocaleString() + planned
        + " tiles · " + Offline.formatBytes(area.bytes);
      card.appendChild(title);
      card.appendChild(meta);
      if (area.status === "incomplete") {
        const state = document.createElement("small");
        state.textContent = "Incomplete. Retry finishes the pictures that failed.";
        card.appendChild(state);
      }
      (area.notes || []).forEach(function (note) {
        const line = document.createElement("small");
        line.textContent = note;
        card.appendChild(line);
      });
      const actions = document.createElement("div");
      actions.className = "row-actions";
      const show = document.createElement("button");
      show.type = "button";
      show.textContent = "Show";
      show.addEventListener("click", function () {
        const box = L.latLngBounds(
          [area.bounds.south, area.bounds.west],
          [area.bounds.north, area.bounds.east]
        );
        map.fitBounds(box);
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", async function () {
        if (!window.confirm("Delete the saved map “" + area.name + "”?")) return;
        await Offline.deleteArea(area.id);
        renderSavedAreas();
        refreshStorageLine();
        if (!navigator.onLine) refreshView();
      });
      actions.appendChild(show);
      if (area.status === "incomplete") {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry";
        retry.addEventListener("click", function () { saveOfflineArea(area.id); });
        actions.appendChild(retry);
      }
      actions.appendChild(remove);
      card.appendChild(actions);
      list.appendChild(card);
    });
  }

  async function saveOfflineArea(resumeId) {
    const message = document.getElementById("off-message");
    if (saveController) {
      message.textContent = "A download is already running.";
      return;
    }
    const choice = offlineChoices();
    if (!resumeId && !choice.kinds.length) {
      message.textContent = "Pick at least one base map.";
      return;
    }
    if (!resumeId) {
      const plan = Offline.estimate(map.getBounds(), choice.minZ, choice.maxZ, choice.kinds);
      if (plan.tiles > UTAH.maxTiles) {
        message.textContent = "That area is too big to download in one go.";
        return;
      }
    }
    message.textContent = resumeId ? "Continuing the download…" : "";
    document.getElementById("off-save").disabled = true;
    document.getElementById("off-cancel").hidden = false;
    document.getElementById("off-progress").hidden = false;
    document.getElementById("off-bar").style.width = "0%";
    saveController = new AbortController();
    let wakeLock = null;
    try {
      if (navigator.wakeLock && navigator.wakeLock.request) {
        wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch (error) { /* the screen may still sleep */ }
    try {
      await Offline.askToKeep();
    } catch (error) { /* the save can still continue */ }
    const name = document.getElementById("off-name").value.trim()
      || ("Saved map " + new Date().toLocaleDateString());
    try {
      const record = await Offline.saveArea({
        id: resumeId || null,
        name: name,
        bounds: map.getBounds(),
        minZ: choice.minZ,
        maxZ: choice.maxZ,
        kinds: choice.kinds,
        include: {
          land: document.getElementById("off-land").checked,
          streams: document.getElementById("off-streams").checked,
          parcels: document.getElementById("off-parcels").checked,
          trails: document.getElementById("off-trails").checked,
        },
        signal: saveController.signal,
      }, function (progress) {
        const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
        document.getElementById("off-bar").style.width = Math.min(100, pct) + "%";
        document.getElementById("off-progress-text").textContent = progress.message;
      });
      document.getElementById("off-bar").style.width = "100%";
      if (record.status === "incomplete") {
        message.textContent = "“" + record.name + "” is only partly saved. Tap Retry on that area.";
      } else {
        message.textContent = "Saved “" + record.name + "”.";
      }
    } catch (error) {
      message.textContent = error.message || "The save did not finish. Tap Retry on the area if it is in the list.";
    } finally {
      document.getElementById("off-save").disabled = false;
      document.getElementById("off-cancel").hidden = true;
      saveController = null;
      if (wakeLock) wakeLock.release();
      renderSavedAreas();
      refreshStorageLine();
    }
  }

  function renderFish() {
    const about = document.getElementById("fish-about");
    if (!Stocking.state.loaded) {
      about.textContent = "Fish stocking has not loaded yet.";
      return;
    }
    const updated = Stocking.state.updated ? formatWhen(Stocking.state.updated) : "unknown";
    about.textContent = "Snapshot from Utah DWR, updated " + updated
      + ". Waters with a dot were matched to a public location. The rest are list only. "
      + "A stream dot is approximate.";
    const query = document.getElementById("fish-search").value;
    const rows = Stocking.search(query);
    document.getElementById("fish-count").textContent = rows.length.toLocaleString() + " stockings";
    const list = document.getElementById("fish-list");
    clearNode(list);
    const shown = rows.slice(0, 60);
    if (rows.length > shown.length) {
      const more = document.createElement("p");
      more.className = "help";
      more.textContent = "Showing 60 of " + rows.length.toLocaleString() + ". Keep typing to narrow the list.";
      list.appendChild(more);
    }
    shown.forEach(function (report) {
      const card = document.createElement("div");
      card.className = "card";
      const title = document.createElement("strong");
      title.textContent = report.water;
      const meta = document.createElement("span");
      const count = report.quantity == null ? "?" : Number(report.quantity).toLocaleString();
      meta.textContent = report.county + " · " + report.species + " · " + count
        + " · " + (report.length || "") + " · " + formatDay(report.date);
      card.appendChild(title);
      card.appendChild(meta);
      const key = (report.water || "") + "|" + (report.county || "");
      const marker = stockingMarkers.get(key);
      if (marker) {
        const actions = document.createElement("div");
        actions.className = "row-actions";
        const show = document.createElement("button");
        show.type = "button";
        show.textContent = report.location === "stream" ? "Show approximate spot" : "Show on map";
        show.addEventListener("click", function () {
          const latlng = marker.getLatLng();
          map.setView(latlng, Math.max(map.getZoom(), 13));
          marker.openPopup();
          if (window.innerWidth < 800) closePanel();
        });
        actions.appendChild(show);
        card.appendChild(actions);
      }
      list.appendChild(card);
    });
  }

  function registerWorker() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("sw.js").catch(function () {
      // The map still works online if the worker cannot install.
    });
  }

  function wire() {
    document.getElementById("btn-locate").addEventListener("click", locate);
    document.getElementById("btn-layers").addEventListener("click", function () { openPanel("layers"); });
    document.getElementById("btn-waypoints").addEventListener("click", function () { openPanel("waypoints"); });
    document.getElementById("btn-offline").addEventListener("click", function () { openPanel("offline"); });
    document.getElementById("btn-fish").addEventListener("click", function () { openPanel("fish"); });
    document.getElementById("panel-close").addEventListener("click", closePanel);

    document.querySelectorAll('input[name="base"]').forEach(function (input) {
      input.addEventListener("change", function () {
        if (input.checked) setBase(input.value);
      });
    });

    [
      ["layer-land", "land", refreshLand],
      ["layer-parcels", "parcels", refreshParcels],
      ["layer-hunts", "hunts", refreshHunts],
      ["layer-streams", "streams", refreshStreams],
      ["layer-trails", "trails", refreshTrails],
      ["layer-trailheads", "trailheads", refreshTrailheads],
      ["layer-roads", "forestRoads", refreshRoads],
      ["layer-gauges", "gauges", refreshGauges],
      ["layer-stocking", "stocking", refreshStocking],
      ["layer-waypoints", "waypoints", drawWaypoints],
    ].forEach(function (item) {
      document.getElementById(item[0]).addEventListener("change", function (event) {
        layersOn[item[1]] = event.target.checked;
        item[2]();
        updateHint();
      });
    });

    document.getElementById("wp-save").addEventListener("click", saveWaypoint);
    document.getElementById("wp-new").addEventListener("click", resetWaypointForm);
    document.getElementById("wp-delete").addEventListener("click", deleteWaypoint);
    document.getElementById("off-save").addEventListener("click", saveOfflineArea);
    document.getElementById("off-cancel").addEventListener("click", function () {
      if (saveController) saveController.abort();
    });
    ["off-min", "off-max", "off-topo", "off-imagery"].forEach(function (id) {
      document.getElementById(id).addEventListener("input", updateOfflineEstimate);
      document.getElementById(id).addEventListener("change", updateOfflineEstimate);
    });
    document.getElementById("off-keep").addEventListener("click", async function () {
      const result = await Offline.askToKeep();
      const message = document.getElementById("off-message");
      if (!result.supported) message.textContent = "This browser cannot promise to keep saved maps.";
      else if (result.persisted) message.textContent = "This browser says it will try to keep saved maps.";
      else message.textContent = "This browser did not promise to keep them. On iPhone, add the site to your Home Screen.";
      refreshStorageLine();
    });
    document.getElementById("off-clear").addEventListener("click", async function () {
      if (!window.confirm("Clear map pictures from places you only looked at? Saved areas stay.")) return;
      await Offline.clearBrowsed();
      document.getElementById("off-message").textContent = "Viewed tiles cleared. Saved areas are still there.";
      refreshStorageLine();
    });
    document.getElementById("off-install").addEventListener("click", async function () {
      if (!installEvent) return;
      installEvent.prompt();
      await installEvent.userChoice;
      installEvent = null;
      document.getElementById("off-install").hidden = true;
    });
    document.getElementById("fish-search").addEventListener("input", renderFish);

    map.on("click", onMapClick);
    map.on("popupopen", function (event) {
      const root = event.popup.getElement();
      if (!root) return;
      const buttons = root.querySelectorAll(".trail-pick");
      for (let i = 0; i < buttons.length; i += 1) {
        (function (button) {
          const index = Number(button.getAttribute("data-pick"));
          const group = trailChoices[index];
          if (!group) return;
          button.addEventListener("mouseenter", function () { previewTrail(group); });
          button.addEventListener("focus", function () { previewTrail(group); });
          button.addEventListener("touchstart", function () { previewTrail(group); }, { passive: true });
          button.addEventListener("click", function (clickEvent) {
            L.DomEvent.stop(clickEvent);
            chooseTrail(group, event.popup.getLatLng());
          });
        })(buttons[i]);
      }
    });
    map.on("popupclose", function () {
      if (openingTrailPopup) return;
      clearHighlight();
    });
    map.on("popupopen", function (event) {
      const button = event.popup.getElement() && event.popup.getElement().querySelector(".wp-edit");
      if (!button) return;
      button.addEventListener("click", function () {
        const waypoint = Waypoints.list().find(function (item) { return item.id === button.getAttribute("data-id"); });
        if (!waypoint) return;
        openPanel("waypoints");
        loadWaypointForm(waypoint);
      });
    });
    map.on("dragstart", function () {
      if (followGps) {
        followGps = false;
        updateLocateButton();
      }
    });
    map.on("moveend", scheduleView);
    map.on("zoomend", function () {
      refreshHuntLabels();
      updateHint();
    });

    window.addEventListener("online", function () {
      renderStatus();
      landStamp = null;
      streamStamp = null;
      parcelStamp = null;
      refreshTrails.stamp = null;
      refreshRoads.stamp = null;
      refreshView();
      refreshHunts();
      refreshGauges();
      refreshStocking();
    });
    window.addEventListener("offline", function () {
      renderStatus();
      landStamp = null;
      streamStamp = null;
      parcelStamp = null;
      refreshTrails.stamp = null;
      refreshRoads.stamp = null;
      refreshView();
    });
    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      installEvent = event;
      document.getElementById("off-install").hidden = false;
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closePanel();
    });
  }

  function init() {
    map = L.map("map", {
      maxBounds: L.latLngBounds(UTAH.maxBounds),
      maxBoundsViscosity: 0.7,
      minZoom: 6,
      maxZoom: 18,
      zoomControl: true,
      attributionControl: true,
    }).setView([UTAH.start.lat, UTAH.start.lng], UTAH.start.zoom);

    const baseOptions = {
      maxZoom: 18,
      maxNativeZoom: 16,
      attribution: "USGS, UGRC, SITLA, USFS, Utah DWR",
      crossOrigin: true,
    };
    topoLayer = L.tileLayer(UTAH.services.topo, baseOptions);
    imageryLayer = L.tileLayer(UTAH.services.imagery, baseOptions);
    topoLayer.addTo(map);

    map.createPane("land");
    map.createPane("parcels");
    map.createPane("streams");
    map.createPane("roads");
    map.createPane("trails");
    map.createPane("hunts");
    map.createPane("highlight");
    map.getPane("land").style.zIndex = 410;
    map.getPane("parcels").style.zIndex = 420;
    map.getPane("streams").style.zIndex = 430;
    map.getPane("roads").style.zIndex = 440;
    map.getPane("trails").style.zIndex = 450;
    map.getPane("hunts").style.zIndex = 460;
    map.getPane("highlight").style.zIndex = 670;

    const canvas = L.canvas({ padding: 0.4 });
    landLayer = L.geoJSON(null, {
      pane: "land",
      renderer: canvas,
      interactive: false,
      style: function (feature) { return UTAH.landStyle(feature.properties.st_sym).style; },
    }).addTo(map);
    parcelLayer = L.geoJSON(null, {
      pane: "parcels",
      renderer: canvas,
      interactive: false,
      style: { color: "#2b2722", weight: 1.1, fillOpacity: 0, opacity: 0.85 },
    }).addTo(map);
    streamLayer = L.geoJSON(null, {
      pane: "streams",
      renderer: canvas,
      interactive: false,
      style: { color: "#1a6fb5", weight: 2, opacity: 0.9 },
    }).addTo(map);
    roadLayer = L.geoJSON(null, {
      pane: "roads",
      interactive: false,
      style: function (feature) { return trailStyle(feature); },
    }).addTo(map);
    // A light line under the trail keeps it visible on both topo and satellite.
    // Taps are handled from the map click with a wide pixel buffer, not by these thin strokes.
    trailCasing = L.geoJSON(null, {
      pane: "trails",
      interactive: false,
      style: { color: "#fffaf0", weight: 7, opacity: 0.9 },
    }).addTo(map);
    trailLayer = L.geoJSON(null, {
      pane: "trails",
      interactive: false,
      style: function (feature) { return trailStyle(feature); },
    }).addTo(map);
    headLayer = L.geoJSON(null, {
      pointToLayer: function (feature, latlng) {
        return L.circleMarker(latlng, {
          radius: 6,
          color: "#fffaf0",
          weight: 2,
          fillColor: "#7c3f12",
          fillOpacity: 1,
        });
      },
      onEachFeature: function (feature, layer) {
        layer.bindPopup(trailPopup(feature), {
          maxWidth: 280,
          autoPanPaddingTopLeft: L.point(16, 64),
          autoPanPaddingBottomRight: L.point(16, 96),
        });
      },
    }).addTo(map);
    highlightCasing = L.geoJSON(null, {
      pane: "highlight",
      interactive: false,
      style: { color: "#111111", weight: 16, opacity: 0.95, lineCap: "round", lineJoin: "round" },
    }).addTo(map);
    highlightLayer = L.geoJSON(null, {
      pane: "highlight",
      interactive: false,
      style: { color: "#ffe500", weight: 8, opacity: 1, lineCap: "round", lineJoin: "round" },
    }).addTo(map);
    huntLayer = L.geoJSON(null, {
      pane: "hunts",
      interactive: false,
      style: { color: "#c2410c", weight: 2.4, fillColor: "#c2410c", fillOpacity: 0.04 },
    }).addTo(map);
    labelLayer = L.layerGroup().addTo(map);
    stockingLayer = L.layerGroup().addTo(map);
    gaugeLayer = L.layerGroup().addTo(map);
    waypointLayer = L.layerGroup().addTo(map);

    L.control.scale({ imperial: true, metric: false, position: "bottomleft" }).addTo(map);

    fillWaypointTypes();
    renderLegend();
    wire();
    renderStatus();
    drawWaypoints();
    refreshView();
    refreshHunts();
    refreshGauges();
    refreshStocking();
    registerWorker();

    // Lets a browser check confirm the layers. Safe to ignore.
    window.utahApp = {
      map: map,
      trailsNear: trailsNear,
      counts: function () {
        return {
          land: landFeatures.length,
          streams: streamFeatures.length,
          hunts: huntFeatures.length,
          gauges: gaugeList.length,
          parcels: parcelFeatures.length,
          trails: trailFeatures.length,
          trailheads: headLayer.getLayers().length,
          forestRoads: roadFeatures.length,
          highlight: highlightLayer.getLayers().length,
          stocking: stockingMarkers.size,
          waypoints: Waypoints.list().length,
        };
      },
    };
  }

  document.addEventListener("DOMContentLoaded", function () {
    try {
      init();
    } catch (error) {
      document.getElementById("status").textContent = "The map could not start. Reload the page.";
      console.error(error);
    }
  });
})();
