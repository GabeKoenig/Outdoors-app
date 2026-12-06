# Utah Outdoors

A personal map for hunting and fishing in Utah. It opens in the phone browser or on a computer. It is not an App Store app, and it does not need an Apple developer account or a paid map key.

The map starts centered on Utah County. You can pan anywhere in the state.

## Open the map

https://gabekoenig.github.io/Outdoors-app/

On an iPhone, open that link in Safari, tap Share, then **Add to Home Screen**. After that, open Utah Outdoors from the new icon, not from a bookmark. That is the version that keeps saved maps the longest.

If the link says the site is not published, do this once:

1. Open the repository on GitHub.
2. Click **Settings**, then **Pages**.
3. Under **Build and deployment**, set **Source** to **GitHub Actions** (not "Deploy from a branch").
4. Open the **Actions** tab. If a yellow bar says a deployment is waiting, click **Review deployments**, check **github-pages**, and approve it.

The site updates itself when new code is merged into `main`.

Do not double-click `index.html` on your computer. The map has to be opened from the website, or from a tiny local web server, or the browser will block the data.

## The buttons

- **Locate** turns on GPS and shows a blue dot. The header shows the accuracy, like `GPS ± 12 m`. Drag the map and the dot stays put. Tap **Recenter** to jump back to it. Tap **GPS on** to turn it off.
- **Layers** switches Topo and Satellite, turns layers on and off, and shows the color key. Trails, trailheads, and forest roads appear once you zoom in. Tap on or near a trail. The whole named trail lights up, and the popup shows its name, what it is for, and the total length. If several trails are under your finger, pick one from the short list.
- **Pin** saves a waypoint at the crosshair in the middle of the map. Drag the map until the crosshair is on the spot, then give it a name, a type, and an optional note. Edit or delete it from the list. Waypoints stay on this phone only.
- **Offline** downloads the area on the screen so you can use it with no cell service.
- **Fish** is the stocking list. Search by water, county, or species. **Show on map** jumps to waters that have a dot.

Tap the map to see who manages that ground and which hunt unit you are in. Tap a blue gauge dot for the current flow. Tap a green dot for recent stockings.

## Save a map before a trip

1. Pan and zoom until the screen shows the country you care about. A canyon or a unit is a good size. The whole state at high zoom is too big for a phone.
2. Tap **Offline**.
3. Set the zoom range. `12` to `14` is a useful start. Higher numbers are closer to the ground and much bigger downloads.
4. Leave Topo checked. Add Satellite if you want both.
5. Leave land, streams, and trails checked. Check property lines only when you are already zoomed in on a small spot.
6. Read the estimate. It shows the number of map tiles and the size in MB before anything downloads.
7. Tap **Save this area**. A progress line shows how many pictures are done and how many megabytes are stored. Leave the screen on until it finishes.
8. Tap **Keep saved maps on this phone** and accept the prompt if the browser shows one.

The saved-areas list shows the name, the date, the tile count, and the size. **Delete** removes one. If a download stops or some pictures fail, the area stays in the list as incomplete and **Retry** continues it. You do not start over.

After that, the topo (and satellite, if you saved it), land colors, streams, trails, trailheads, forest roads, GPS, and waypoints for that box work with no signal. Hunt units, gauges, and the fish list also work offline after the app has loaded them once on Wi-Fi.

There is a limit of 4,000 map tiles per save. If the estimate is over that, zoom in or shorten the zoom range. The panel also shows total storage used on this phone.

## What a phone will and will not keep

This is as far as a normal website is allowed to go. There is no special offline magic beyond that.

- Saved maps live in the browser's storage on that phone. They are not in a cloud account.
- The download stops if you lock the phone, switch apps, or leave the page. Stay on the page until it says the area is saved.
- **iPhone Safari can delete saved maps** after about a week if you do not open the site, and sooner if the phone is low on space. Adding the site to the Home Screen and opening it from that icon makes this much less likely, but Apple can still clear storage when the phone is full.
- Private browsing will not keep anything.
- A laptop often has no real GPS. It may guess from Wi-Fi, which fails when you are offline. Use the phone in the field.
- Map pictures you only looked at (and did not save) may open offline too, until you tap **Clear viewed tiles only**. That button does not delete areas you saved on purpose.
- Very large areas may not fit. The app shows the size before it downloads and stops if the phone runs out of room.

## Where the information comes from

Everything is a free public source. Nothing asks for a credit card or an API key.

| What you see | Source | How it behaved |
| --- | --- | --- |
| Topo and satellite | [USGS National Map](https://basemap.nationalmap.gov/arcgis/rest/services) (`USGSTopo` and `USGSImageryOnly`) | Works. No key. Pictures are public domain. Satellite is aerial photography and is not updated every day. The sharpest saved zoom is 16. Closer than that, the picture is stretched. |
| Land ownership colors | [Utah Trust Lands / SITLA land ownership](https://gis.trustlands.utah.gov/mapping/rest/services/Land_Ownership_Agency_Web_Mercator/FeatureServer), published with UGRC | Works. Colors are the managing agency (BLM, Forest Service, SITLA, state, Park Service, tribal, private, and a few others). A tap shows the agency, not a person's name. |
| Property lines | [UGRC statewide parcels](https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahStatewideParcels/FeatureServer) | Works, but only when you are zoomed in (about the level of a neighborhood). The lines are boundaries. The tap may say Private, State, or Federal. Owner names and addresses are not requested and are not shown. |
| Hunt units | [Utah DWR wildlife management units](https://services.arcgis.com/ZzrwjTRez6FJiOq4/arcgis/rest/services/WMUs/FeatureServer) | Works. These are the deer unit boundaries (Nebo, Wasatch Mtns, and so on). A tap shows the unit name and number. The lines are simplified by roughly a couple hundred yards so the phone can draw them. The DWR proclamation is the legal description. |
| Streams | [UGRC / NHD streams](https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahStreamsNHD/FeatureServer) and the major-streams layer | Works. Big rivers show first. Smaller creeks show when you zoom in. |
| Trails and trailheads | [UGRC Trails and Pathways](https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/TrailsAndPathways/FeatureServer) and [Utah trailheads](https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/UtahTrailheads/FeatureServer) | Works when you zoom in. A tap shows the name, the use (hike, bike, horse, motorized), and the length of that piece. The statewide layer is not finished, so some trails are missing. Sidewalks are hidden. |
| National Forest trails and roads | [USFS National Forest System trails](https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TrailNFSPublish_01/MapServer) and [forest roads](https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_RoadBasic_01/MapServer) | Works. A forest trail is added when the statewide layer does not already have that name. Forest roads are the thin dashed lines and show the road number. |
| Streamflow | [USGS Water Services](https://waterservices.usgs.gov/nwis/iv/) | Works in the browser. A tap shows cubic feet per second, the time of the reading, and a link to the USGS page. Readings are delayed a little and some gauges go quiet in winter. |
| Fish stocking | [Utah DWR stocking report](https://dwrapps.utah.gov/fishstocking/) | The report itself has no coordinates, and the browser is not allowed to read that site directly (it does not send the permission header a web page needs). A weekly GitHub Action downloads it and saves `data/fish-stocking.json`. Dots are added when the water name matches a DWR water body, or a named stream in the same county. If it cannot be matched, it stays in the list only. A stream dot is approximate. |

Esri's satellite service was not used. The USGS satellite layer is public domain and does not need an account.

UGRC's open data is shared under [CC BY-SA](https://opendata.gis.utah.gov). USGS map and water data are public domain. Give those agencies credit if you share a picture of the map.

## Fish stocking updates

The file already in the project is a snapshot, so the list works even before the weekly job runs.

The job is `.github/workflows/fish-stocking.yml`. It runs Monday mornings and whenever you press **Run workflow** on the Actions tab. It downloads the current year and the previous year, then publishes the site again.

If that job fails with a message about permissions, open the repository **Settings → Actions → General → Workflow permissions**, choose **Read and write permissions**, and save. Personal repositories sometimes start out read-only, which blocks the job from saving the new file.

The script is `scripts/update_fish_stocking.py`. It uses only the Python that comes with the computer. No extra packages.

## How the files fit together

You do not need to install a build tool. The website is the files themselves.

- `index.html` is the page: the buttons and the panels.
- `css/styles.css` is the layout. Buttons are large on purpose so they are easy to tap.
- `js/config.js` is every outside address and the land colors. If a map address changes, start here.
- `js/arcgis.js` asks the public map services for shapes.
- `js/app.js` draws the map and handles taps, GPS, and the panels.
- `js/waypoints.js` stores pins in this browser.
- `js/offline.js` downloads an area, keeps the saved-areas list, and lets a failed download resume.
- `js/stocking.js` reads the stocking snapshot.
- `sw.js` is the service worker. It is what lets the page open with no signal.
- `data/fish-stocking.json` is the stocking snapshot.
- `vendor/leaflet` is the free map library (BSD license, see `vendor/leaflet/LICENSE`).
- `.github/workflows/pages.yml` publishes the site.
- `.github/workflows/fish-stocking.yml` refreshes the stocking file.

## This is not the law

Land colors and property lines are not a survey. They can be wrong or out of date. Private land needs the owner's permission. Hunt seasons, weapon rules, and the legal unit description come from the Utah DWR guidebook, not from this map. Streamflow and stocking notes are handy, not a promise the fish are there.
