// All of the outside services, colors, and limits live in this one file.
// If a map address ever changes, this is the place to update it.
// Nothing in here needs an API key or a credit card.

window.UTAH = {
  // Opens on Utah County. The data itself covers the whole state.
  start: { lat: 40.23, lng: -111.66, zoom: 10 },
  maxBounds: [
    [36.6, -114.7],
    [42.3, -108.7],
  ],

  // Property lines are only useful (and only small enough) when zoomed in.
  parcelZoom: 16,
  // Named rivers at a county view. Small creeks once you zoom in.
  streamDetailZoom: 12,
  // Trails are noisy at a county-wide view. Forest roads even more so.
  trailZoom: 11,
  forestRoadZoom: 12,
  // Finger-sized buffer around a tap, in screen pixels, at every zoom.
  trailTapPixels: 36,

  // Hard stop so a "save the whole state" tap cannot fill the phone.
  maxTiles: 4000,

  // Used before we have measured a real tile. Updated from a sample in the app.
  tileBytes: { topo: 28000, imagery: 36000 },

  services: {
    topo: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
    imagery: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
    land: "https://gis.trustlands.utah.gov/mapping/rest/services/Land_Ownership_Agency_Web_Mercator/FeatureServer/0/query",
    parcels: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahStatewideParcels/FeatureServer/0/query",
    streamsMajor: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahMajor_Streams/FeatureServer/0/query",
    streamsNhd: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahStreamsNHD/FeatureServer/0/query",
    hunts: "https://services.arcgis.com/ZzrwjTRez6FJiOq4/arcgis/rest/services/WMUs/FeatureServer/0/query",
    gauges: "https://waterservices.usgs.gov/nwis/iv/?format=json&stateCd=ut&parameterCd=00060&siteStatus=active",
    stocking: "data/fish-stocking.json",
    // Statewide trails compiled by UGRC. Many Forest Service trails are in here.
    trails: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/TrailsAndPathways/FeatureServer/0/query",
    trailheads: "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahTrailheads/FeatureServer/0/query",
    // National Forest System trails and roads. Public, no key.
    usfsTrails: "https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TrailNFSPublish_01/MapServer/0/query",
    usfsRoads: "https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_RoadBasic_01/MapServer/0/query",
  },

  // st_sym codes come from the SITLA / UGRC land ownership service.
  // Colors are grouped the way a hunter reads a land-status map.
  land: {
    BLM: { group: "BLM", name: "Bureau of Land Management", color: "#e0b400" },
    USFS: { group: "Forest Service", name: "U.S. Forest Service", color: "#2f8f3a" },
    TLA: { group: "State Trust", name: "State Trust Lands (SITLA)", color: "#2f7fbf" },
    STP: { group: "State", name: "State Park", color: "#1f8a7a" },
    WMA: { group: "State", name: "State wildlife management area", color: "#1f8a7a" },
    STOTH: { group: "State", name: "Other state land", color: "#1f8a7a" },
    FFSL: { group: "State", name: "State sovereign land", color: "#1f8a7a" },
    NPS: { group: "NPS", name: "National Park Service", color: "#6b4c9a" },
    NM: { group: "NPS", name: "National monument", color: "#6b4c9a" },
    NRA: { group: "NPS", name: "National recreation area", color: "#6b4c9a" },
    NRGA: { group: "NPS", name: "National recreation / geologic area", color: "#6b4c9a" },
    NWR: { group: "NPS", name: "National wildlife refuge", color: "#6b4c9a" },
    NWPS: { group: "Wilderness", name: "Wilderness area", color: "#1d5c45" },
    BIA: { group: "Tribal", name: "Tribal land", color: "#d4654a" },
    PVT: { group: "Private", name: "Private", color: "#d9d3c7" },
    BOR: { group: "Other", name: "Bureau of Reclamation", color: "#8d6e63" },
    DOD: { group: "Other", name: "Department of Defense", color: "#8d6e63" },
    OF: { group: "Other", name: "Other federal", color: "#8d6e63" },
    LU: { group: "Other", name: "Land utilization project", color: "#8d6e63" },
  },

  // One swatch per group, in the order the legend shows them.
  legend: [
    { group: "BLM", color: "#e0b400", label: "BLM" },
    { group: "Forest Service", color: "#2f8f3a", label: "Forest Service" },
    { group: "State Trust", color: "#2f7fbf", label: "State Trust Lands (SITLA)" },
    { group: "State", color: "#1f8a7a", label: "State (parks, wildlife, other)" },
    { group: "NPS", color: "#6b4c9a", label: "National Park Service" },
    { group: "Wilderness", color: "#1d5c45", label: "Wilderness" },
    { group: "Tribal", color: "#d4654a", label: "Tribal" },
    { group: "Private", color: "#d9d3c7", label: "Private" },
    { group: "Other", color: "#8d6e63", label: "Other public" },
  ],
};

UTAH.landStyle = function landStyle(sym) {
  const info = UTAH.land[sym] || { group: "Other", name: sym || "Unknown", color: "#8d8d8d" };
  const privateLand = sym === "PVT";
  return {
    info: info,
    // Private is only a light wash so the topo still shows in town.
    style: {
      color: privateLand ? "#6e675c" : info.color,
      weight: privateLand ? 0.6 : 0.4,
      fillColor: info.color,
      fillOpacity: privateLand ? 0.28 : 0.45,
    },
  };
};
