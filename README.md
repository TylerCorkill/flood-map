# California Coastal Flood Risk Map

[![CI](https://github.com/TylerCorkill/flood-map/actions/workflows/ci.yml/badge.svg)](https://github.com/TylerCorkill/flood-map/actions/workflows/ci.yml)

An interactive coastal flood risk map for California. It is built on the **statewide (merged counties) USGS CoSMoS flood projections** from [Point Blue's download page](https://data.pointblue.org/apps/ocof2_flood_map/download_data#!?z=6&lat=37.2695121765137&lon=-119.3063926696775&grp=23&asc=1&abl=42&slr=0&sto=0&hol&nou=false&csl=0&cst=0&cho&cno=false&opc=). The site's **Data** links go to the same page.

- **32 scenarios**: sea level rise of 0, 0.8, 1.6, 2.5, 3.3, 4.9, 6.6 and 16.4 ft, each with no storm, an annual storm, a 20-year storm or a 100-year storm.
- **Layers**: flood extent, flood-prone low-lying areas, and the uncertainty range (min/max flooding).
- **Point outlook**: click anywhere to see which of the 32 scenarios flood that spot, read straight from the vector tiles.
- **Compare**: a swipe view between two scenarios.
- **Other features**: address search with suggestions as you type ([Photon](https://photon.komoot.io), OpenStreetMap data), flat, topographic (hillshade and contours) and satellite basemaps, a light/dark mode that themes both the map and the controls, ft/m units, shareable URLs that give locations as a [HexHash](https://github.com/TylerCorkill/hexhash) (a hexagonal geohash; **Link details** shows the coordinates), and a mobile bottom-sheet layout.
- **Pages**: `/science` explains how the projections are made.

Stack: Astro 7 (static output) with React 19 for the map, Tailwind 4, MapLibre GL 6 with PMTiles, and Zustand. The build is plain static files in `dist/`, and there is no tile server: the browser reads only the tiles it needs from static `.pmtiles` files using HTTP range requests.

## Setup

```bash
npm install    # postinstall copies the MapLibre worker to public/vendor
npm run dev    # astro dev, runs in the background (astro dev stop / logs)
npm run build  # static site → dist/
npm run preview
```

## Testing

```bash
npm test                 # unit and component tests (Vitest)
npm run test:coverage    # with coverage; fails below 100% lines, branches, functions or statements
npx playwright install --with-deps   # once: the browsers for the end-to-end tests
npm run test:e2e         # Playwright: builds the site, serves it with astro preview, runs every project
npx playwright test --project=desktop-chromium   # one project: desktop-chromium, desktop-firefox, mobile-webkit, mobile-chromium
npm run test:e2e:ui      # Playwright's UI mode
```

The end-to-end tests run offline: outside map styles, imagery, elevation tiles and search results are served from `e2e/fixtures/`, and any other outside request fails the test. Tests tagged `@live` use the real services instead; run them with `E2E_LIVE=1 npx playwright test --project=desktop-chromium`. If port 4322 is busy, set `E2E_PORT`.

CI (GitHub Actions) runs lint, typecheck, the unit tests with coverage, the build, and the end-to-end tests on desktop Chromium and mobile WebKit for every pull request. A nightly run covers all four browser projects and the `@live` tests. [docs/testing-plan.md](docs/testing-plan.md) explains what is tested and why.

## Data

The 128 tile files are committed in `public/tiles`. To rebuild them, install the pipeline tools (`brew install gdal tippecanoe pmtiles`), download the 16 statewide `CA_*.zip` packages from Point Blue's download page into `data/raw`, and run `npm run data:build`, which turns the 128 shapefiles into `public/tiles/*.pmtiles`.

`data/build.sh [jobs]` can be resumed: it skips layers that already exist. Each layer is:

```
ogr2ogr (UTM 10N → WGS84, attributes dropped) → GeoJSONSeq → tippecanoe -Z4 -z14 → {product}_slr{xxx}_w{yyy}.pmtiles
```

Here `product` is one of `fldhazd` (flood extent), `lowfld` (low-lying), `maxinun` or `mininun` (uncertainty bounds).

## Deploying

`npm run build` writes a static site to `dist/`, including the tiles from `public/tiles`. Host it on any static host that supports range requests, such as S3, R2, Netlify, Cloudflare Pages or a CDN. To serve tiles from elsewhere, set `PUBLIC_TILES_URL` to their base URL at build time; it defaults to `/tiles`.

The site blocks search indexing with a `robots` meta tag, `robots.txt` and an `X-Robots-Tag` header. Astro sends that header only in dev and preview. In production, `public/_headers` sets it on Netlify and Cloudflare Pages; other hosts need the header added in their own config.

## URL parameters

A link has two parts: the map center and a fixed-length state code, e.g. `?h=XXXXXXXXX&s=XXXXXXX`.

| param | meaning |
|---|---|
| `h` | map center as a 9-character [HexHash](https://github.com/TylerCorkill/hexhash) (~30 cm cells) |
| `s` | every other setting (zoom, scenario, compare, layers, opacity, basemap, theme, units, location format), bit-packed into a 7-character code |
| `p` | the selected point, when there is one: a 9-character HexHash |

Links without a valid `s` are read the old way, one parameter per setting (`z`, `lat`/`lon`, `slr`, `sto`, `lyr`, …), and the address bar is then rewritten in the new form.

[docs/url-hashing.md](docs/url-hashing.md) describes the whole scheme: how HexHash works, the bit layout of `s` with a worked example, validation, old links, and how to add a setting.

## Credits

Flood projections come from the USGS Coastal Storm Modeling System (CoSMoS) and are distributed by Point Blue Conservation Science and USGS. Basemaps are from OpenFreeMap / OpenStreetMap and Esri; topographic hillshade and contours are derived from Mapzen Terrain Tiles (AWS Open Data). This is an independent, unofficial map.

## License

The code is released under the [MIT License](LICENSE). The flood tiles in `public/tiles` are derived from USGS CoSMoS data and are not covered by that license.
