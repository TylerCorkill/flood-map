# Testing and CI plan

Goal: 100% line coverage of the app's code, a Playwright end-to-end suite that tests the built site in real browsers, and GitHub Actions running all of it on every PR.

Status (2026-12-04): done. Every step below has landed: unit and component tests at 100% lines, branches, functions and statements, the Playwright suite, CI on every PR, a nightly run and Dependabot. The rest of this file is the plan as written, updated where the work turned out differently.

## 1. Tooling

| Purpose | Tool | Notes |
| --- | --- | --- |
| Unit and component tests | **Vitest** | Uses the Vite setup Astro already has (`getViteConfig` from `astro/config`), so `import.meta.env` and the `@tailwindcss/vite` plugin behave the same as in the app. |
| Coverage | **@vitest/coverage-v8** | Line, branch, function and statement thresholds. The build fails if lines drop below 100%. |
| DOM for React tests | **happy-dom** (or jsdom), **@testing-library/react**, **@testing-library/user-event** | Only for `*.test.tsx`. Pure `lib/` tests run in the `node` environment. |
| `.astro` components | **Astro Container API** (`astro/container`) | Renders `SiteHeader`, `SiteFooter`, `Base`, `science.astro` and `index.astro` to HTML strings inside Vitest. |
| End-to-end | **@playwright/test** | Runs against `astro build` and `astro preview`, the same static output that is deployed. |

New `package.json` scripts:

```jsonc
"test":          "vitest run",
"test:watch":    "vitest",
"test:coverage": "vitest run --coverage",
"test:e2e":      "playwright test",
"test:e2e:ui":   "playwright test --ui"
```

## 2. What "100% line coverage" covers

`coverage.include`: `src/**/*.{ts,tsx}` and `scripts/**/*.mjs`.

`coverage.exclude`, with a reason for each file:

- `src/env.d.ts`: types only, with no runtime lines.
- `src/styles/global.css`: CSS is not executable code. The e2e visual checks cover it.
- `src/lib/hexhash.ts`: a verbatim copy of `TylerCorkill/hexhash`, so it can't carry `v8 ignore` comments. `hexhash.test.ts` still runs and reaches 99.35% lines and 96.42% branches; what's left is defensive throws and branches that the fixed icosahedron data never takes (the digit-set size check, the face-reorder branch, the zero-vector, chart-gap and edge-vector throws, and the multi-ring outline sort).
- `src/lib/links.ts` stays included. It is one constant, and any test that imports it covers it.

`.astro` files: v8 does not report reliable line coverage for compiled Astro components, so they are tested with Container API render tests (unit) and Playwright (e2e), but they are not part of the 100% number. The plan should say this openly instead of claiming coverage that is not measured.

Rules:

- The thresholds are set to `lines: 100` once phase 3 lands. Until then they are raised as each phase merges, and they never go down.
- `/* v8 ignore */` is allowed only for code that cannot run in a test environment. Each one needs a comment that says why, and they are listed in this file. Coverage should come from tests, not from ignoring lines.
- Coverage that comes only from e2e tests does not count toward the number. Unit coverage alone must reach 100%.

### v8 ignore exceptions

None. Phase 3 reached 100% lines, branches, functions and statements without any `/* v8 ignore */`, and `vitest.config.ts` now enforces 100 for all four. Add each future exception here with its file, line and the reason the code cannot run in a test environment.

A few unreachable guards were replaced instead of ignored, with no change in behavior: refs to elements that are always rendered are read with `!` instead of an `if (!ref) return` (`FloodMap.tsx` layout effect, `MapCanvas.tsx` effects, `LinkDetails.tsx`), the debounce cleanup in `Search.tsx` clears the timer it set, and `Search.tsx`'s submit uses `Math.max(active, 0)`.

The `.astro` render tests (`src/components/astro.test.ts`, node project) use `experimental_AstroContainer` with `loadRenderers([getContainerRenderer()])` from `astro:container` and `@astrojs/react/container-renderer`; the React renderer is only needed for `index.astro`'s `client:only` island. They parse the HTML with happy-dom's `DOMParser`.

## 3. Unit test plan, by module

Ordered from cheapest to most work. The test files sit next to the source as `*.test.ts(x)`.

### Phase 1: pure logic (`src/lib`, `scripts`)

| Module | What to test |
| --- | --- |
| `lib/scenarios.ts` | `cmToFt` rounding, `slrLabel` in ft and m, `stormInfo` fallback for unknown values, `pad3`, `layerId` for all 128 product × scenario combinations, `inGuidance` at the edges of the range. **Plus a test that every `layerId` has a matching file in `public/tiles`** (128 files), which catches drift from `data/build.sh`. |
| `lib/hexhash.ts` | Round trips with `encode`/`center` at every level, `isValid` with bad characters and lengths, `parent`/`ancestors`/`children`, `neighbors`/`disk`, pentagons and `rootInfo`, `boundary`, `areaKm2`/`cellCount`, and edge cases at the poles and the antimeridian. Because this file is copied verbatim from `TylerCorkill/hexhash`, put the tests in the upstream repo first and copy them here, so both stay in sync. |
| `lib/statehash.ts` | `encodeState`/`decodeState` round trips for every value of every field (a table-driven or property test with `fast-check`), `STATE_LENGTH` is always 7, invalid codes return `null`, `stateBits` output, and **decoding of every earlier `VERSION`** (keep one fixture string per version). |
| `lib/tiles.ts` | Point-in-polygon: inside, outside, on an edge, polygons with holes, multipolygons. `pointCovered` and `probeLocation`: mock `protocol`/`PMTiles.getZxy` to return small MVT buffers that a test helper encodes with `pbf`. Check `true`/`false`, a failed read giving `null`, and that `AbortSignal` cancels the requests. |
| `scripts/copy-maplibre-worker.mjs` | Run it against a temporary directory and check the worker file is copied, plus the error path when the source file is missing. |

### Phase 2: state and map logic

| Module | What to test |
| --- | --- |
| `state/store.ts` | `fromSearch`: a valid `s`+`h`+`p`; an invalid `s` falling back to `fromLegacy` (each legacy param: `z`, `slr`, `sto`, `lyr`, `cmp`, `csl`, `cst`, `bm`, `th`, `u`, `op`); old `lat`/`lon` links when there is no valid `h`; garbage input giving the defaults. `toSearch`: `p` only while a point is selected, and a `fromSearch(toSearch(x))` round trip. Store side effects: set `location` and reset modules (`vi.resetModules`) before importing; use fake timers for the debounced `replaceState`; check theme persistence in `localStorage` and the `prefers-color-scheme` listener (stub `matchMedia`). |
| `components/map/layers.ts` | Use a **fake MapLibre `Map`** (a small class that records `addSource`, `addLayer`, `removeLayer`, `setPaintProperty`, `setLayoutProperty`, `getStyle`). Check that `syncHazardLayers` is idempotent (running it twice makes no extra calls), that a scenario change adds new `hz-` sources and removes stale ones, that toggles and opacity only change paint and visibility, and that layers go below `reference-labels` or the first label layer. Also `tileUrl` with relative and absolute `PUBLIC_TILES_URL`, `basemapStyle`, `basemapKey`, `basemapTransform` and `hazardFillLayerIds`. |
| `components/map/topo.ts` | `addTopo` output for each theme and unit, `setContourUnits` on the fake map, and `ensureTopoProtocols` registering only once (mock `maplibre-contour`). |

The fake map goes in `test/fakes/maplibre.ts` and is reused in phase 3.

### Phase 3: React components

`maplibre-gl` is mocked with the same fake map, so components render in happy-dom without WebGL.

| Component | What to test |
| --- | --- |
| `ui/ScenarioControls`, `ui/ScenarioStepper` | Slider and stepper limits (no step below 0 or above 500), storm buttons and the native picker, `onChange` payloads, the unit labels, the compare `tag`. Because the two must change together, run **one shared test table against both**. |
| `ui/LayerControls`, `BasemapControls` | Each toggle and the opacity slider update the store; switching basemaps. |
| `ui/Search` | Mock `fetch`: debouncing, the Photon URL and params, choosing a result sets `probe` and the view, an aborted request when typing again, the error state and the empty state. |
| `ui/ProbeCard` | Rendering the 32-cell grid with `true`/`false`/`null`, `onPick` and `onClose`, ft and m. |
| `ui/LinkDetails` | Open and closed, the coordinates shown, the decoded `s` bits, the HexHash link. |
| `map/MapCanvas` | The worker URL set with `setWorkerUrl`, `onReady` and `onClickPoint`, that only the `primary` map writes the view to the store, `syncHazardLayers` called again on `style.load`, cleanup on unmount. |
| `FloodMap` | Compare mode on and off, the swipe handle limits (5 to 95%), dragging the bottom sheet (stub `matchMedia` for below `md`), copying the link (mock `navigator.clipboard` and fake timers for the "Copied" reset), the probe marker, the resize listener being added and removed. |

## 4. End-to-end tests (Playwright)

### Server

`playwright.config.ts` `webServer`: `npm run build && npx astro preview --port 4322 --ignore-lock`, with `reuseExistingServer: !process.env.CI`.

`astro preview` runs in the foreground unless `--background` is passed, but it also detaches by itself when it detects a coding agent (Claude Code, for example). `--ignore-lock` turns that off, so the server always stays in the foreground, as Playwright needs. It also serves the HTTP range requests PMTiles needs and the `X-Robots-Tag` header.

The build copies `public/tiles` (631 MB) into `dist/`, so the e2e tests use the real tiles. This is fine locally and on CI runners.

### Network isolation

External services are made deterministic with `page.route`, which serves fixtures from `e2e/fixtures/`:

- `tiles.openfreemap.org` (styles and glyphs), `services.arcgisonline.com` (satellite) and the Terrarium DEM on S3: small fixture styles and tiles.
- `photon.komoot.io` (address search): a saved JSON response.
- Every other external request is **aborted and fails the test**, so a new dependency can't slip in unnoticed.

A separate `@live` tag runs a few smoke tests against the real services in a nightly job only, never on PRs. They live in `e2e/live.spec.ts` and import from `@playwright/test`, not `e2e/fixtures.ts`, so nothing is mocked. `playwright.config.ts` leaves them out (`grepInvert: /@live/`) unless `E2E_LIVE=1`, which runs only them: `E2E_LIVE=1 npx playwright test --project=desktop-chromium`.

### WebGL

MapLibre needs WebGL. Headless Chromium uses SwiftShader; add `launchOptions.args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]` if the canvas fails to start. Tests wait for the map to be ready through a test hook (for example `window.__floodMapReady = true` set in `MapCanvas` on `idle`) instead of fixed waits.

### Projects

- `desktop-chromium` (1280×800)
- `desktop-firefox`
- `mobile-webkit` (iPhone 15), which covers the bottom sheet and `ScenarioStepper`
- `mobile-chromium` (Pixel 7)

PRs run `desktop-chromium` and `mobile-webkit`; the nightly job runs all four.

### Scenarios

1. **Load**: the default view loads with no console errors and no failed requests; the hazard layer for the default scenario is requested from `/tiles/`.
2. **URL state**: open a link with `s`, `h` and `p` and check the controls, the view and the probe card; change settings and check the URL updates (after the debounce); a legacy link (`lat`, `lon`, `slr`, `sto`, …) opens the right state; a bad `s` falls back with no errors.
3. **Scenario controls (desktop)**: the slider and storm buttons change the hazard source (`fldhazd_slrXXX_wYYY.pmtiles`) and the URL.
4. **Scenario stepper (mobile)**: the −/+ buttons stop at the ends; the storm picker works; in compare mode a second line for B appears; collapsing the sheet hides them.
5. **Compare**: turn on compare, drag the swipe handle, check that both maps keep the same camera and that only A writes the URL.
6. **Layers and basemaps**: each toggle and opacity change; flat, topo and satellite load, and the hazard layers come back after each basemap change.
7. **Theme**: the Light/Dark toggle changes the UI and the map style, and the choice survives a reload (`localStorage`).
8. **Units**: ft/m changes the labels and the contour labels.
9. **Point probe**: click a known flooded point (for example on the SF Bay shoreline) and a known dry inland point, then check the 32-cell results against expected fixtures. Clicking a cell switches to that scenario.
10. **Search**: type an address, pick the (mocked) result, and check that the map moves and the probe opens.
11. **Copy link and Link details**: grant `clipboard-read`/`clipboard-write`, copy, and compare the clipboard with the URL; the modal shows the coordinates.
12. **Mobile sheet**: drag the sheet open and closed; iOS Safari does not zoom on focus (the input font size is 16px).
13. **`/science`**: it renders, its links point at `DATA_URL`, and it loads no JavaScript.
14. **Crawler blocking**: the `robots` meta tag on every page, the `X-Robots-Tag` header from the preview server, and `public/robots.txt`.
15. **Accessibility**: `@axe-core/playwright` on `/` and `/science` in both themes, with no serious or critical issues.

Visual snapshot tests are left out at first because WebGL output differs between machines. They can be added later for the panel and controls only, with the map canvas masked.

## 5. CI (GitHub Actions)

`.github/workflows/ci.yml`, triggered on `pull_request` and on `push` to `main`, with `concurrency` cancelling older runs on the same branch. Add `.nvmrc` with `26` and use `node-version-file: .nvmrc` and `cache: npm`.

```
jobs:
  lint        npm ci → npm run lint
  typecheck   npm ci → npm run typecheck
  unit        npm ci → npm run test:coverage
              upload coverage/ as an artifact, add a summary to the job page; fail below the thresholds
  build       npm ci → npm run build; upload dist/ (minus tiles) as an artifact
  e2e         needs: build
              matrix: Playwright projects (sharded if slow)
              cache ~/.cache/ms-playwright keyed on the Playwright version
              npx playwright install --with-deps <browser>
              npm run test:e2e -- --project=<project>
              upload playwright-report/ and traces on failure
```

Notes:

- `npm ci` runs `postinstall`, which copies the MapLibre worker, so the build works on CI.
- Checking out 631 MB of tiles is slow but fine. Use `actions/checkout` with `fetch-depth: 1`. The e2e job builds again instead of downloading `dist/` with the tiles in it.
- The data pipeline (`data:build`) does **not** run in CI: it needs the raw Point Blue downloads and GDAL. The `layerId`↔`public/tiles` test in phase 1 is what guards the tile names.
- `.github/workflows/nightly.yml` (11:00 UTC, and by hand with `workflow_dispatch`): every e2e project plus the `@live` tests against the real services. If a job fails, the `report` job opens an issue titled "Nightly e2e failed" (label `ci`) linking the run, or comments on the open one. `ci.yml` and `nightly.yml` share the e2e steps through the composite action `.github/actions/e2e`.
- `.github/dependabot.yml`: npm updates nightly (3am Pacific) and GitHub Actions updates weekly, grouped (npm minor and patch in one PR, each major on its own), so dependency changes go through the same CI.
- After the first green run, mark `lint`, `typecheck`, `unit`, `build` and `e2e` as required checks in the branch protection rules for `main`. Done through the GitHub API; the e2e checks are `e2e (desktop-chromium)` and `e2e (mobile-webkit)`.

## 6. Order of work (all done, in one combined PR, #25)

1. **Tooling and CI skeleton**: Vitest, the coverage config with low thresholds, Playwright with one smoke test, `ci.yml` with every job, `.nvmrc`. CI is green from the start.
2. **Phase 1 unit tests** (`lib/`, `scripts/`). Raise the thresholds.
3. **Phase 2 unit tests** (store, layers, topo, the fake map).
4. **Phase 3 component tests**. Set every threshold to 100.
5. **The full e2e suite**, the fixtures and network isolation, the accessibility checks.
6. **Nightly workflow, Dependabot, branch protection (set through the GitHub API after the first green run).**
7. **Docs**: add the test commands to `CLAUDE.md` and the README (and remove "The project has no test suite"), and record any `v8 ignore` exceptions in this file.

## 7. Decisions (were open questions)

- `.astro` components do **not** count toward coverage. They are covered by Container API and e2e tests.
- PRs run **two** browser projects (`desktop-chromium`, `mobile-webkit`); the nightly job runs all four.
- The 100% target applies to **lines and branches** (and functions and statements). `/* v8 ignore */` is still allowed only for code that can't run in a test environment, listed below with reasons.
- No preview deploys: there is no host to add one for.
