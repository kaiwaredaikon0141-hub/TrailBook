# Third-Party Notices

This document records third-party components and services used by TrailBook. Their licenses and terms are separate from the TrailBook source code notice in [LICENSE](LICENSE).

## Leaflet

- Component: Leaflet
- Version: 1.9.4
- License: BSD 2-Clause License
- Distribution: Bundled locally under `src/vendor/leaflet/`
- License text: [src/vendor/leaflet/LICENSE](src/vendor/leaflet/LICENSE)

The bundled Leaflet license file must be retained with the vendor files.

## PMTiles JavaScript

- Component: PMTiles JavaScript
- Version: 4.5.0
- License: BSD 3-Clause License
- Distribution: Bundled locally under `src/vendor/pmtiles/`
- License text: [src/vendor/pmtiles/LICENSE](src/vendor/pmtiles/LICENSE)

The bundled PMTiles license file must be retained with the vendor files.

## protomaps-leaflet

- Component: protomaps-leaflet
- Version: 5.1.0
- License: BSD 3-Clause License
- Distribution: Bundled locally under `src/vendor/protomaps-leaflet/`
- License text: [src/vendor/protomaps-leaflet/LICENSE](src/vendor/protomaps-leaflet/LICENSE)

The bundled renderer uses its built-in map flavor and browser/system fonts.
It does not fetch a remote style, sprite, or font. Exact font appearance may
therefore vary by device. The bundled license file must be retained with the
vendor files.

## OpenStreetMap

- Purpose: Online background map tile source
- Tile endpoint: `https://tile.openstreetmap.org/{z}/{x}/{y}.png`
- On-screen attribution text: `© OpenStreetMap contributors`
- Copyright and attribution information: [OpenStreetMap Copyright](https://www.openstreetmap.org/copyright)

OpenStreetMap background tiles require an online connection. TrailBook does not
bulk-download, prefetch, or store OpenStreetMap tiles for offline use, and does
not implement a Google Drive synchronization service.

Displaying and navigating the map sends requests for the corresponding map tiles. These requests may reveal the approximate area being viewed to the tile service. TrailBook does not upload GPX files or GPX content as part of those requests.

## Japan municipality boundaries

- Source: [MLIT National Land Numerical Information — Administrative Areas (N03), 2026-01-01](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Source survey acknowledgment: 測量法に基づく国土地理院長承認（複製）R 7JHf 351 (from the N03 source; not a TrailBook approval).
- Boundary simplification and designated-city consolidation: [ricewin/simplify-japan-geojson, 58c561b](https://github.com/ricewin/simplify-japan-geojson/tree/58c561b557eab3a08ee7aa17b6837bcd789cdf43), CC BY 4.0.
- TrailBook further rounds coordinates, retains named areas with municipality codes, and packages per-prefecture files under `src/data/municipalities/n03-2026/` using `scripts/build-municipality-boundaries.py`.

These adapted boundaries are for approximate track visualization, not official
boundary determination. They are requested from TrailBook's own host only when
used. Distance calculations stay in the viewer.
