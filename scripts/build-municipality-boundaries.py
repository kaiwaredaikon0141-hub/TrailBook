"""Rebuild the optional N03 2026 municipality overlay data (Python 3, no dependencies)."""

import concurrent.futures
import gzip
import json
import re
import sys
from pathlib import Path
from urllib.request import Request, urlopen

REVISION = "58c561b557eab3a08ee7aa17b6837bcd789cdf43"
SOURCE = f"https://raw.githubusercontent.com/ricewin/simplify-japan-geojson/{REVISION}/GeoJson"
TARGET = Path(__file__).resolve().parents[1] / "src/data/municipalities/n03-2026"


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def ring_coordinates(ring):
    result = []
    for lon, lat in ring:
        rounded = [round(lon, 5), round(lat, 5)]
        if not result or result[-1] != rounded:
            result.append(rounded)
    return result if len(result) >= 4 else None


def prefecture(number):
    key = f"{number:02d}"
    request = Request(f"{SOURCE}/{key}.json", headers={"User-Agent": "TrailBook-boundary-build"})
    with urlopen(request, timeout=45) as response:
        data = json.load(response)
    municipalities = {}
    bounds = [180, 90, -180, -90]
    for entry in data["features"]:
        properties = entry["properties"]
        code = properties.get("N03_007")
        name = properties.get("N03_004")
        if not code or not re.fullmatch(key + r"\d{3}", code) or not name:
            # No municipality code means this is an unassigned/administrative-only area.
            continue
        geometry = entry["geometry"]
        if geometry is None:
            continue
        polygons = geometry["coordinates"]
        if geometry["type"] == "Polygon":
            polygons = [polygons]
        elif geometry["type"] != "MultiPolygon":
            raise ValueError(f"Unexpected geometry in {code}")
        target = municipalities.setdefault(code, {
            "type": "Feature",
            "properties": {"code": code, "prefecture": properties["N03_001"], "name": name},
            "geometry": {"type": "MultiPolygon", "coordinates": []},
        })
        for polygon in polygons:
            rings = [ring_coordinates(ring) for ring in polygon]
            if not rings or not rings[0]:
                continue
            for lon, lat in rings[0]:
                bounds = [min(bounds[0], lon), min(bounds[1], lat),
                          max(bounds[2], lon), max(bounds[3], lat)]
            target["geometry"]["coordinates"].append([ring for ring in rings if ring])
    features = [feature for feature in municipalities.values() if feature["geometry"]["coordinates"]]
    if not features or not bounds[0] < bounds[2] or not bounds[1] < bounds[3]:
        raise ValueError(f"No usable data for prefecture {key}")
    archive = gzip.compress(encode({"type": "FeatureCollection", "features": features}), mtime=0)
    return {"id": key, "bounds": bounds}, archive, len(features)


def main():
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(prefecture, range(1, 48)))
    total = sum(count for _, _, count in results)
    if total < 1700:
        raise ValueError(f"Expected nationwide coverage; got only {total} municipalities")
    TARGET.mkdir(parents=True, exist_ok=True)
    for item, archive, _ in results:
        (TARGET / f"{item['id']}.json.gz").write_bytes(archive)
    (TARGET / "index.json").write_bytes(encode({
        "referenceDate": "2026-01-01", "prefectures": [item for item, _, _ in results]
    }) + b"\n")
    print(f"{total} municipalities / 47 prefectures / {sum(len(b) for _, b, _ in results):,} bytes")


if __name__ == "__main__":
    sys.exit(main())
