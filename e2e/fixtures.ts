/**
 * Shared Playwright fixtures. Import `test` and `expect` from here, not from @playwright/test.
 *
 * Every test runs offline: requests to the outside services the app uses are answered from
 * e2e/fixtures/, any other outside request is aborted, and the test fails if one was made.
 * A test also fails on any console error, uncaught page error, failed local request or local
 * 4xx/5xx response.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Route } from "@playwright/test";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

const STYLE_POSITRON = fixture("style-positron.json");
const STYLE_DARK = fixture("style-dark.json");
const RASTER_PNG = fixture("raster.png");
const DEM_PNG = fixture("dem.png");
const PHOTON = fixture("photon.json");

const CORS = { "access-control-allow-origin": "*" };

type Mock = { test: (u: URL) => boolean; body: Buffer; contentType: string };

/** Every outside host the app talks to, and what it gets back. Keep in sync with src/. */
const MOCKS: Mock[] = [
  // OpenFreeMap vector styles (src/components/map/layers.ts). The fixture styles use an inline
  // GeoJSON source, so the real styles' tile, sprite and TileJSON URLs are never requested.
  {
    test: (u) => u.hostname === "tiles.openfreemap.org" && u.pathname === "/styles/positron",
    body: STYLE_POSITRON,
    contentType: "application/json",
  },
  {
    test: (u) => u.hostname === "tiles.openfreemap.org" && u.pathname === "/styles/dark",
    body: STYLE_DARK,
    contentType: "application/json",
  },
  // Glyphs for the fixture style's place label and the topo contour labels. An empty glyph
  // set is a valid PBF: labels are laid out with no visible glyphs.
  {
    test: (u) => u.hostname === "tiles.openfreemap.org" && u.pathname.startsWith("/fonts/"),
    body: Buffer.alloc(0),
    contentType: "application/x-protobuf",
  },
  // Esri World Imagery and reference labels (the satellite basemap).
  {
    test: (u) => u.hostname === "services.arcgisonline.com",
    body: RASTER_PNG,
    contentType: "image/png",
  },
  // Terrarium DEM for hillshade and contours (src/components/map/topo.ts); a 0–255 m ramp.
  {
    test: (u) => u.hostname === "elevation-tiles-prod.s3.amazonaws.com" && u.pathname.startsWith("/terrarium/"),
    body: DEM_PNG,
    contentType: "image/png",
  },
  // Photon address search (src/components/ui/Search.tsx).
  {
    test: (u) => u.hostname === "photon.komoot.io" && u.pathname === "/api/",
    body: PHOTON,
    contentType: "application/json",
  },
];

const isLocal = (u: URL) => u.hostname === "localhost" || u.hostname === "127.0.0.1";
const isExternal = (u: URL) => (u.protocol === "http:" || u.protocol === "https:") && !isLocal(u);

/** A request cancelled by the page (map tiles dropped on pan, a superseded search) is not a failure. */
const ABORTED = /abort|cancel/i;

type Network = {
  /** URLs answered from fixtures, in order. */
  mocked: string[];
};

export const test = base.extend<{ network: Network }>({
  network: [
    async ({ context, page }, use) => {
      const net: Network = { mocked: [] };
      const blocked: string[] = [];
      const problems: string[] = [];

      await context.route(isExternal, async (route: Route) => {
        const url = new URL(route.request().url());
        const mock = MOCKS.find((m) => m.test(url));
        if (!mock) {
          blocked.push(url.href);
          return route.abort("blockedbyclient");
        }
        net.mocked.push(url.href);
        return route.fulfill({ status: 200, body: mock.body, contentType: mock.contentType, headers: CORS });
      });

      page.on("console", async (m) => {
        if (m.type() !== "error") return;
        // WebKit prints a logged Error object as just "Error"; add its message and stack.
        const detail = await Promise.all(
          m.args().map((a) => a.evaluate((v) => (v instanceof Error ? `${v.name}: ${v.message} ${v.stack ?? ""}` : "")).catch(() => "")),
        );
        problems.push(`console: ${m.text()} ${detail.filter(Boolean).join(" ")}`.trim());
      });
      page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
      page.on("requestfailed", (r) => {
        const u = new URL(r.url());
        const err = r.failure()?.errorText ?? "";
        if (isLocal(u) && !ABORTED.test(err)) problems.push(`requestfailed: ${r.url()} ${err}`);
      });
      page.on("response", (r) => {
        if (r.status() >= 400 && isLocal(new URL(r.url()))) problems.push(`HTTP ${r.status()}: ${r.url()}`);
      });

      await use(net);

      expect(blocked, "requests to outside hosts with no fixture (add one to MOCKS in e2e/fixtures.ts)").toEqual([]);
      expect(problems, "console errors, page errors and failed requests").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
