# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Astro 7 here may differ from what you know (e.g. `astro dev` and `astro preview` detach and run in the background; stop them with `npx astro dev stop` / `npx astro preview stop`). Check the types in `node_modules/astro/dist/types/public/` before using Astro APIs.

## Project

A coastal flood risk map for California. It uses the statewide USGS CoSMoS flood projections. Stack: Astro 7 (`output: "static"`) with `@astrojs/react`, React 19, Tailwind 4 (through `@tailwindcss/vite`), MapLibre GL 6, PMTiles and Zustand. There is no tile server: the browser reads static `.pmtiles` files with HTTP range requests.

## Commands

```bash
npm run dev          # astro dev (detaches; `npx astro dev stop` to stop)
npm run build        # static build → dist/
npm run preview      # serve dist/ (detaches; `npx astro preview stop`)
npm run lint         # eslint
npm run typecheck    # astro check
npm test             # vitest run: unit and component tests
npm run test:coverage  # same, with v8 coverage; fails below 100%
npm run test:e2e     # playwright: builds, then runs against astro preview
npx playwright test --project=desktop-chromium  # one project (also: desktop-firefox, mobile-webkit, mobile-chromium)
```

## Tests

Read `docs/testing-plan.md` for the full plan and decisions.

- **Coverage is 100%** (lines, branches, functions and statements) of `src/**/*.{ts,tsx}` and `scripts/**/*.mjs`, enforced in `vitest.config.ts` and CI. New or changed code needs tests in the same change. `/* v8 ignore */` is allowed only for code that can't run in a test environment, with a comment giving the reason, and it must be added to the list in `docs/testing-plan.md`. `.astro` files and `src/lib/hexhash.ts` (verbatim upstream copy) are outside the number; `.astro` files have Container API render tests.
- **Unit tests** sit next to the source as `*.test.ts` (node) or `*.test.tsx` (happy-dom, Testing Library). Store tests set the URL and call `vi.resetModules()` before importing the store.
- **Fake MapLibre**: `test/fakes/maplibre.ts` (usage in its header). Mock with `vi.mock("maplibre-gl", async () => (await import("…/test/fakes/maplibre")).maplibreMock())`. `test/mvt.ts` encodes small vector tiles for `tiles.ts` tests.
- **E2E** (`e2e/`): import `test`/`expect` from `e2e/fixtures.ts`, not `@playwright/test`. It serves every outside host (OpenFreeMap, ArcGIS, the Terrarium DEM, Photon) from `e2e/fixtures/` and fails the test on any other outside request, console error or failed local request. Wait for maps with the helpers in `e2e/map.ts`, which read the `idle` counter `MapCanvas` writes to its container (`dataset.idle`, and `__map` for the map). Probe expectations come from the real `public/tiles`, so rebuilding the data can change them. `@live` tests hit the real services and run only in the nightly workflow (`E2E_LIVE=1`). Set `E2E_PORT` to run several checkouts at once; `astro preview` is started with `--ignore-lock` so it stays in the foreground.
- **CI** (`.github/workflows/ci.yml`): `lint`, `typecheck`, `unit`, `build` and `e2e` on `desktop-chromium` and `mobile-webkit`, on every PR. `nightly.yml` runs all four projects plus the `@live` tests and opens an issue on failure.

Data pipeline (needs `brew install gdal tippecanoe pmtiles`). The app does not download data itself: put the 16 statewide `CA_*.zip` packages from Point Blue's download page (`DATA_URL` in `src/components/Brand.tsx`) into `data/raw` by hand, then:

```bash
npm run data:build     # data/build.sh 8: 128 shapefiles → public/tiles/*.pmtiles
```

`data/build.sh` can be resumed: it skips outputs that already exist. Delete a `.pmtiles` file to rebuild that layer. `data/raw` and `data/work` are gitignored. The generated `public/tiles` are committed.

## Architecture

**Scenario model** (`src/lib/scenarios.ts`) is the single source of truth. There are 8 SLR steps in cm (0–500) and 4 storms (0, 1, 20, 100), which gives 32 scenarios. There are 4 products: `fldhazd` (flood extent), `lowfld` (low-lying areas), and `maxinun`/`mininun` (uncertainty bounds). One tile file exists per product × scenario, 128 in all. File names come from `layerId()`: `{product}_slr{000}_w{000}`, zero-padded, and every PMTiles vector layer is named `hazard`. `build.sh` (the `outkey` mapping, e.g. `max_inun → maxinun`) and the frontend both depend on this naming.

**State and URL** (`src/state/store.ts`): one Zustand store holds every piece of shareable map state. `fromSearch`/`toSearch` map it to URL params. The map center is always written as `h`, a 9-character HexHash; `fromSearch` still reads `lat`/`lon` from older links when there is no valid `h`. The selected point (`probe` in the store, set by a map click or a search result) is written as `p`, a HexHash, only while one is selected. There is no lat/lon option; coordinates are shown only in the Link details modal (`src/components/ui/LinkDetails.tsx`). Every other setting (zoom included) is bit-packed into `s`, a fixed 7-character code (`src/lib/statehash.ts`, 42 bits, versioned). If `s` is missing or invalid, `fromSearch` falls back to `fromLegacy`, which reads the older per-setting params (`z`, `slr`, `sto`, `lyr`, `cmp`, `csl`, `cst`, `bm`, `th`, `u`, `op`). `src/lib/hexhash.ts` is copied verbatim from https://github.com/TylerCorkill/hexhash; keep the two in sync. `docs/url-hashing.md` documents the whole link format; update it with any change to it. The store reads `window.location` at creation and uses debounced `history.replaceState` on every change. If you add shareable state, add a field to `FIELDS` in `statehash.ts` (adding bits makes the code longer, so bump `VERSION` and keep decoding older versions), then update `docs/url-hashing.md` and the README's URL table. Add a fixture code for the new `VERSION` to `src/lib/statehash.test.ts` (old fixtures must keep decoding) and an e2e case in `e2e/url-state.spec.ts` that opens a link with the new setting.

**Client-only map**: `src/pages/index.astro` renders `FloodMap` with `client:only="react"` (MapLibre needs the browser, and the store reads `window.location` at creation). `FloodMap` handles layout, the compare swipe, the probe marker and the side panel/bottom sheet. The scenario has two sets of controls: on desktop (`md` and up) `ScenarioControls` (slider and storm buttons) sits in the panel body; below `md` it is hidden and `ScenarioStepper` (one line of −/+ steppers and a native storm picker, a second line for B in compare mode) sits in the sheet header below the divider (it doesn't scroll; the collapsed sheet ends at the divider, so it hides then). Change them together. Each `MapCanvas` wraps one MapLibre map. Compare mode stacks a second `MapCanvas`, clipped with CSS `clip-path`, and `linkMaps` keeps the two cameras in sync. Only the `primary` map writes its view back to the store.

**Hazard layers** (`src/components/map/layers.ts`): `syncHazardLayers` is idempotent. It runs on `style.load`, so it runs again after a basemap change, and on every settings change. Sources and layers are prefixed `hz-` and keyed by scenario file. Changing the scenario adds the new sources and removes stale ones, while toggles and opacity only change paint and visibility. Hazard layers are inserted below the first label layer (`reference-labels` on satellite). `PUBLIC_TILES_URL` (read through `import.meta.env`) sets the tile base URL; the default is `/tiles`.

**Point probe** (`src/lib/tiles.ts`): `probeLocation` checks all 32 scenarios × {`fldhazd`, `lowfld`} by fetching the single max-zoom tile at the point. It decodes the tile with `@mapbox/vector-tile` and runs its own even-odd point-in-polygon test. It does not use MapLibre's rendered features. It shares the one `pmtiles` `Protocol` instance with map rendering, so header and directory caches are reused. `null` means the layer could not be read, as opposed to `false` (dry).

**MapLibre worker**: MapLibre 6 loads its worker from a separate module that the bundler does not emit. The `postinstall` script `scripts/copy-maplibre-worker.mjs` copies it to `public/vendor/`, and `MapCanvas` calls `setWorkerUrl` with that path. If the map fails to load after a dependency change, run `npm install` again.

**Pages and layout**: `src/layouts/Base.astro` holds the `<head>` (title, description, noindex meta, theme colors), the Geist fonts (Fontsource) and `src/styles/global.css`. `/science` (`src/pages/science.astro`), `SiteHeader.astro` and `SiteFooter.astro` are Astro components and ship no JavaScript. React (`.tsx`) is only for the interactive map and its controls; a React component cannot contain an `.astro` one. The brand (inline logo SVG and site name) is written twice, in `SiteHeader.astro` and in the map panel in `FloodMap.tsx` (without the subtitle), so change both together. The logo stays inline SVG because it is colored with `var(--accent)`/`var(--accent-ink)`, which change with the Light/Dark toggle. `DATA_URL` lives in `src/lib/links.ts`. Use plain `<a>` for links. Astro 7 treats whitespace like JSX: a line break between text and a tag or `{expression}` is dropped, so write `{" "}` where a space must survive (e.g. `the{" "}` before a link on the next line). Crawler blocking is the `robots` meta in `Base.astro`, `public/robots.txt`, and the `X-Robots-Tag` header (`server.headers` in `astro.config.mjs` for dev/preview, `public/_headers` for production hosts that read it). There is no data page: every "Data" link goes to the external `DATA_URL`.
