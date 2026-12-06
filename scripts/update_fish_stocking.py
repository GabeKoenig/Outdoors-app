#!/usr/bin/env python3
"""Download Utah DWR fish stocking reports and save them as data/fish-stocking.json.

The stocking page (dwrapps.utah.gov) does not send the headers a browser needs
to read it from our website, so a static site cannot load it directly. This
script runs on your computer or in the weekly GitHub Action and commits a
snapshot the website can open offline.

The report itself has no coordinates. Where the water name matches a DWR water
body, or a single named stream, this script stores a point so the map can show
it. Everything else stays in the searchable list only.

No extra Python packages are required.
"""

from __future__ import annotations

import html
import json
import re
import ssl
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "fish-stocking.json"

REPORT_URL = "https://dwrapps.utah.gov/fishstocking/report2.jsp"
WATERS_URL = (
    "https://services.arcgis.com/ZzrwjTRez6FJiOq4/arcgis/rest/services/"
    "UDWR_Fish_Stocking_Events_1979_2024_VIEW/FeatureServer/0/query"
)
STREAMS_URL = (
    "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/"
    "UtahStreamsNHD/FeatureServer/0/query"
)
COUNTIES_URL = (
    "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/"
    "Utah_County_Boundaries/FeatureServer/0/query"
)

UA = "UtahOutdoors/1.0 (personal map; stocking snapshot)"
ROW_RE = re.compile(
    r'<td class="watername"[^>]*>(.*?)</td>\s*'
    r'<td class="county"[^>]*>(.*?)</td>\s*'
    r'<td class="species"[^>]*>(.*?)</td>\s*'
    r'<td class="quantity"[^>]*>(.*?)</td>\s*'
    r'<td class="length"[^>]*>(.*?)</td>\s*'
    r'<td class="stockdate"[^>]*>(.*?)</td>',
    re.I | re.S,
)

# Short words DWR uses in water names, expanded so "AMERICAN FK CR"
# can match "American Fork Creek".
EXPANSIONS = (
    (re.compile(r"\bN FK\b"), "NORTH FORK"),
    (re.compile(r"\bS FK\b"), "SOUTH FORK"),
    (re.compile(r"\bE FK\b"), "EAST FORK"),
    (re.compile(r"\bW FK\b"), "WEST FORK"),
    (re.compile(r"\bFK\b"), "FORK"),
    (re.compile(r"\bCR\b"), "CREEK"),
    (re.compile(r"\bCYN\b"), "CANYON"),
    (re.compile(r"\bMTN\b"), "MOUNTAIN"),
    (re.compile(r"\bRES\b"), "RESERVOIR"),
    (re.compile(r"\bLK\b"), "LAKE"),
)


def fetch(url: str, data: dict | None = None, timeout: int = 90) -> bytes:
    if data is not None:
        url = url + "?" + urllib.parse.urlencode(data)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    # Public state and federal sites. Use the system certificate store.
    with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as res:
        return res.read()


def clean_cell(value: str) -> str:
    text = re.sub(r"<[^>]+>", "", value)
    text = html.unescape(text).replace("\xa0", " ")
    return re.sub(r"\s+", " ", text).strip()


def norm(value: str) -> str:
    text = html.unescape(value or "").upper().replace("'", "").replace("’", "")
    text = re.sub(r"[^A-Z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def expand(value: str) -> str:
    text = norm(value)
    for pattern, replacement in EXPANSIONS:
        text = pattern.sub(replacement, text)
    return re.sub(r"\s+", " ", text).strip()


def title_case(value: str) -> str:
    return " ".join(part.capitalize() for part in value.split())


def parse_date(value: str) -> str:
    parts = value.strip().split("/")
    if len(parts) != 3:
        return value.strip()
    month, day, year = parts
    return f"{int(year):04d}-{int(month):02d}-{int(day):02d}"


def parse_quantity(value: str) -> int | None:
    digits = re.sub(r"[^0-9]", "", value)
    return int(digits) if digits else None


def report_rows(year: int) -> list[dict]:
    query = urllib.parse.urlencode(
        {
            "y": str(year),
            "sort": "stockdate",
            "sortorder": "DESC",
            "sortspecific": "ALL",
            "whichSpecific": "",
        }
    )
    try:
        raw = fetch(REPORT_URL + "?" + query).decode("latin-1", errors="replace")
    except Exception as exc:  # noqa: BLE001 - keep the other year if one year fails
        print(f"Could not download {year}: {exc}", file=sys.stderr)
        return []
    rows = []
    for match in ROW_RE.finditer(raw):
        water, county, species, quantity, length, stocked = (clean_cell(p) for p in match.groups())
        if not water:
            continue
        rows.append(
            {
                "water": water,
                "county": county,
                "species": species.title() if species.isupper() else species,
                "quantity": parse_quantity(quantity),
                "length": length,
                "date": parse_date(stocked),
                "year": year,
            }
        )
    print(f"{year}: {len(rows)} stocking rows")
    return rows


def arcgis_features(url: str, params: dict) -> list[dict]:
    features = []
    offset = 0
    while True:
        page = dict(params)
        page["resultOffset"] = offset
        page["resultRecordCount"] = 2000
        payload = json.loads(fetch(url, page))
        if payload.get("error"):
            raise RuntimeError(payload["error"])
        batch = payload.get("features") or []
        features.extend(batch)
        if not payload.get("exceededTransferLimit") or not batch:
            break
        offset += len(batch)
        if offset > 200000:
            break
    return features


def in_utah(lat: float, lng: float) -> bool:
    return 36.5 <= lat <= 42.5 and -114.6 <= lng <= -108.7


def point_in_ring(lng: float, lat: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def load_counties() -> list[tuple[str, list]]:
    features = arcgis_features(
        COUNTIES_URL,
        {
            "f": "json",
            "where": "1=1",
            "outFields": "NAME",
            "returnGeometry": "true",
            "outSR": "4326",
            "geometryPrecision": "3",
            "maxAllowableOffset": "0.02",
        },
    )
    counties = []
    for feature in features:
        name = ((feature.get("attributes") or {}).get("NAME") or "").upper()
        rings = (feature.get("geometry") or {}).get("rings") or []
        if name and rings:
            counties.append((name, rings))
    print(f"County boundaries: {len(counties)}")
    return counties


def county_at(lat: float, lng: float, counties: list[tuple[str, list]]) -> str | None:
    for name, rings in counties:
        if rings and point_in_ring(lng, lat, rings[0]):
            hole = False
            for ring in rings[1:]:
                if point_in_ring(lng, lat, ring):
                    hole = True
                    break
            if not hole:
                return name
    return None


def drop_mismatched_locations(rows: list[dict], counties: list[tuple[str, list]]) -> int:
    """Clear a pin when it does not fall in the county named on the report."""
    dropped = 0
    for row in rows:
        if row.get("lat") is None or row.get("lng") is None:
            continue
        found = county_at(row["lat"], row["lng"], counties)
        expected = (row.get("county") or "").upper()
        if found != expected:
            row["lat"] = None
            row["lng"] = None
            row["location"] = None
            dropped += 1
    return dropped


def load_waters() -> dict[str, tuple[float, float]]:
    """Map a normalized water name to one lat/lng. Skip ambiguous names."""
    features = arcgis_features(
        WATERS_URL,
        {
            "f": "json",
            "where": "Lat_Y IS NOT NULL AND Long_X IS NOT NULL",
            "outFields": "WaterName,Lat_Y,Long_X",
            "returnGeometry": "false",
        },
    )
    buckets: dict[str, list[tuple[float, float]]] = {}
    for feature in features:
        attrs = feature.get("attributes") or {}
        name = attrs.get("WaterName") or ""
        try:
            lat = float(attrs["Lat_Y"])
            lng = float(attrs["Long_X"])
        except (TypeError, ValueError, KeyError):
            continue
        if not in_utah(lat, lng):
            continue
        for key in {norm(name), expand(name)}:
            if key:
                buckets.setdefault(key, []).append((lat, lng))

    unique = {}
    for key, points in buckets.items():
        lats = [p[0] for p in points]
        lngs = [p[1] for p in points]
        if max(lats) - min(lats) > 0.05 or max(lngs) - min(lngs) > 0.05:
            continue
        unique[key] = (sum(lats) / len(lats), sum(lngs) / len(lngs))
    print(f"Water locations: {len(features)} records, {len(unique)} usable names")
    return unique


def line_points(geometry: dict) -> list[tuple[float, float]]:
    points = []
    for path in geometry.get("paths") or []:
        for x, y in path:
            if in_utah(y, x):
                points.append((y, x))
    return points


def stream_point(name: str) -> tuple[float, float] | None:
    """Find a rough point for a stream name. None if the name is ambiguous."""
    expanded = expand(name)
    words = expanded.split()
    # Ponds, lakes, and reservoirs are not pinned to a random river that
    # happens to share part of the name.
    if any(word in words for word in ("POND", "RESERVOIR", "LAKE")):
        return None
    if not any(word in words for word in ("CREEK", "RIVER", "FORK", "CANYON")):
        return None
    candidates = [title_case(expanded)]
    for suffix in (" Creek", " River", " Fork", " Canyon"):
        if candidates[0].endswith(suffix):
            shorter = candidates[0][: -len(suffix)].strip()
            if shorter:
                candidates.append(shorter)
    for candidate in candidates:
        safe = candidate.replace("'", "''")
        where = f"GNIS_Name='{safe}'"
        try:
            payload = json.loads(
                fetch(
                    STREAMS_URL,
                    {
                        "f": "json",
                        "where": where,
                        "outFields": "GNIS_Name",
                        "returnGeometry": "true",
                        "outSR": "4326",
                        "geometryPrecision": "3",
                        "maxAllowableOffset": "0.02",
                        "resultRecordCount": "20",
                    },
                    timeout=12,
                )
            )
        except Exception as exc:  # noqa: BLE001
            print(f"Stream lookup failed for {candidate}: {exc}", file=sys.stderr)
            continue
        points = []
        for feature in payload.get("features") or []:
            points.extend(line_points(feature.get("geometry") or {}))
        if not points:
            continue
        lats = [p[0] for p in points]
        lngs = [p[1] for p in points]
        # A name that covers unrelated parts of the state is not pinned.
        if max(lats) - min(lats) > 0.7 or max(lngs) - min(lngs) > 0.7:
            continue
        return (sum(lats) / len(lats), sum(lngs) / len(lngs))
    return None


def filter_existing() -> int:
    """Recheck pins already saved in data/fish-stocking.json. Does not re-download reports."""
    if not OUT.exists():
        print("No stocking file to check.", file=sys.stderr)
        return 1
    payload = json.loads(OUT.read_text(encoding="utf-8"))
    counties = load_counties()
    dropped = drop_mismatched_locations(payload.get("reports") or [], counties)
    OUT.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    located = sum(1 for row in payload["reports"] if row.get("lat") is not None)
    print(f"Dropped {dropped} mismatched pins. Rows with a location left: {located}")
    return 0


def main() -> int:
    if "--filter-only" in sys.argv:
        return filter_existing()
    today = datetime.now(timezone.utc)
    years = [today.year, today.year - 1]
    rows = []
    for year in years:
        rows.extend(report_rows(year))
    if not rows:
        print("No stocking rows downloaded. Leaving the old file in place.", file=sys.stderr)
        return 1

    seen = set()
    unique_rows = []
    for row in rows:
        key = (row["water"], row["county"], row["species"], row["quantity"], row["length"], row["date"])
        if key in seen:
            continue
        seen.add(key)
        unique_rows.append(row)

    waters = load_waters()
    counties = load_counties()
    stream_cache: dict[str, tuple[float, float] | None] = {}
    located_water = 0
    located_stream = 0
    unmatched_names = []

    for row in unique_rows:
        key = norm(row["water"])
        expanded = expand(row["water"])
        point = waters.get(key) or waters.get(expanded)
        if point:
            row["lat"] = round(point[0], 5)
            row["lng"] = round(point[1], 5)
            row["location"] = "water"
            located_water += 1
            continue
        if key not in stream_cache:
            # Be polite to the public map service.
            time.sleep(0.05)
            stream_cache[key] = stream_point(row["water"])
        point = stream_cache[key]
        if point:
            row["lat"] = round(point[0], 5)
            row["lng"] = round(point[1], 5)
            row["location"] = "stream"
            located_stream += 1
        else:
            row["lat"] = None
            row["lng"] = None
            row["location"] = None
            unmatched_names.append(row["water"])

    dropped = drop_mismatched_locations(unique_rows, counties)
    print(f"Dropped {dropped} pins that were outside the reported county")

    payload = {
        "about": (
            "Utah DWR fish stocking reports. The report has no coordinates. "
            "lat/lng is filled in when the water name matches a DWR water body "
            "(location=water) or a named stream (location=stream, approximate). "
            "Rows with location null are list-only."
        ),
        "updated": today.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "years": years,
        "sources": {
            "reports": "https://dwrapps.utah.gov/fishstocking/",
            "waters": WATERS_URL,
            "streams": STREAMS_URL,
        },
        "reports": unique_rows,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    names = {row["water"] for row in unique_rows}
    located_names = {row["water"] for row in unique_rows if row.get("lat") is not None}
    print(
        f"Wrote {OUT.relative_to(ROOT)} rows={len(unique_rows)} "
        f"waters={len(names)} located_waters={len(located_names)} "
        f"row_matches water={located_water} stream={located_stream} "
        f"unmatched_names={len(set(unmatched_names))}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
