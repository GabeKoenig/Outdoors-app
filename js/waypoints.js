// Waypoints live in this browser only (localStorage). They are not uploaded
// anywhere. Clearing the browser's data for this site deletes them.
// localStorage works with or without cell service.

window.Waypoints = (function () {
  const KEY = "utah-outdoors.waypoints.v1";

  const TYPES = [
    { id: "camp", label: "Camp", color: "#c8922a" },
    { id: "trail", label: "Trailhead", color: "#2f8f3a" },
    { id: "parking", label: "Parking", color: "#3d5a80" },
    { id: "harvest", label: "Harvest", color: "#8f2d2d" },
    { id: "fish", label: "Fishing", color: "#1a6fb5" },
    { id: "water", label: "Water", color: "#3db2ff" },
    { id: "lookout", label: "Lookout", color: "#6b4c9a" },
    { id: "other", label: "Other", color: "#5c5346" },
  ];

  function typeInfo(id) {
    return TYPES.find(function (item) { return item.id === id; }) || TYPES[TYPES.length - 1];
  }

  function read() {
    try {
      const raw = localStorage.getItem(KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }

  function write(list) {
    localStorage.setItem(KEY, JSON.stringify(list));
  }

  function list() {
    return read().sort(function (a, b) {
      return (b.updated || b.created || "").localeCompare(a.updated || a.created || "");
    });
  }

  function save(waypoint) {
    const all = read();
    const now = new Date().toISOString();
    if (!waypoint.id) {
      waypoint.id = "wp-" + Date.now().toString(36);
      waypoint.created = now;
    }
    waypoint.updated = now;
    waypoint.name = (waypoint.name || "Waypoint").trim().slice(0, 80);
    waypoint.note = (waypoint.note || "").trim().slice(0, 500);
    waypoint.type = typeInfo(waypoint.type).id;
    waypoint.lat = Number(waypoint.lat);
    waypoint.lng = Number(waypoint.lng);
    const index = all.findIndex(function (item) { return item.id === waypoint.id; });
    if (index >= 0) all[index] = waypoint;
    else all.push(waypoint);
    write(all);
    return waypoint;
  }

  function remove(id) {
    write(read().filter(function (item) { return item.id !== id; }));
  }

  return {
    TYPES: TYPES,
    typeInfo: typeInfo,
    list: list,
    save: save,
    remove: remove,
  };
})();
