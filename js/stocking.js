// Reads the fish-stocking snapshot saved in data/fish-stocking.json.
// That file is refreshed by the GitHub Action in .github/workflows/fish-stocking.yml.
// The live DWR page cannot be read directly by the website (the browser blocks it).

window.Stocking = (function () {
  const state = {
    reports: [],
    groups: [],
    updated: null,
    about: "",
    loaded: false,
  };

  function groupReports(reports) {
    const groups = new Map();
    reports.forEach(function (report) {
      const key = (report.water || "") + "|" + (report.county || "");
      if (!groups.has(key)) {
        groups.set(key, {
          key: key,
          water: report.water,
          county: report.county,
          lat: null,
          lng: null,
          location: null,
          events: [],
        });
      }
      const group = groups.get(key);
      if (report.lat != null && report.lng != null && group.lat == null) {
        group.lat = report.lat;
        group.lng = report.lng;
        group.location = report.location;
      }
      group.events.push(report);
    });
    groups.forEach(function (group) {
      group.events.sort(function (a, b) {
        return (b.date || "").localeCompare(a.date || "");
      });
    });
    return Array.from(groups.values());
  }

  async function load() {
    const response = await fetch(UTAH.services.stocking, { cache: "no-cache" });
    if (!response.ok) throw new Error("Fish stocking file is missing");
    const data = await response.json();
    state.reports = data.reports || [];
    state.updated = data.updated || null;
    state.about = data.about || "";
    state.groups = groupReports(state.reports);
    state.loaded = true;
    return state;
  }

  function search(query) {
    const words = (query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const rows = state.reports.slice().sort(function (a, b) {
      return (b.date || "").localeCompare(a.date || "");
    });
    if (!words.length) return rows;
    return rows.filter(function (report) {
      const haystack = [report.water, report.county, report.species, report.date]
        .join(" ")
        .toLowerCase();
      return words.every(function (word) { return haystack.indexOf(word) !== -1; });
    });
  }

  return {
    state: state,
    load: load,
    search: search,
  };
})();
