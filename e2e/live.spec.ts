/**
 * `@live` smoke tests: the app against the real outside services (OpenFreeMap, Esri, the
 * Terrarium DEM and Photon), not the fixtures. They run only in the nightly workflow
 * (E2E_LIVE=1, see playwright.config.ts), never on PRs.
 *
 * They import from @playwright/test, not ./fixtures, so nothing is mocked or blocked. Keep them
 * few, tolerant of changes in the real data, and light on the services: one search query, no loops.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { Map as MLMap } from "maplibre-gl";
import { hazardFills, onMap, openMap, waitForMap } from "./map";

const LIVE = { tag: "@live" };

/** Hosts that answered with a 2xx at least once, and every non-2xx from an outside host. */
function watchNetwork(context: BrowserContext, page: Page) {
  const ok = new Set<string>();
  const bad: string[] = [];
  const errors: string[] = [];
  // context, not page: the DEM is fetched from a worker.
  context.on("response", (r) => {
    const u = new URL(r.url());
    if (u.hostname === "localhost") return;
    if (r.ok()) ok.add(u.hostname);
    else bad.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return { ok, bad, errors };
}

/** Hazard fills drawn at the current view (the default view covers the SF Bay shoreline). */
const drawnHazard = (page: Page) =>
  onMap(page, (map) => {
    const layers = map.getStyle().layers.filter((l) => /^hz-fldhazd_.*-fill$/.test(l.id)).map((l) => l.id);
    return map.queryRenderedFeatures({ layers }).length;
  });

test.describe("live services", () => {
  test("each basemap loads from the real services with the hazard layer on top", LIVE, async ({ page, context }, info) => {
    test.setTimeout(120_000);
    const net = watchNetwork(context, page);

    // The default basemap is topo: the OpenFreeMap style plus the Terrarium DEM.
    await openMap(page);
    const steps: { name: string; hosts: string[]; ready: (map: MLMap) => boolean }[] = [
      {
        name: "Topographic",
        hosts: ["tiles.openfreemap.org", "elevation-tiles-prod.s3.amazonaws.com"],
        ready: (map) => !!map.getLayer("topo-hillshade") && !!map.getLayer("topo-contours"),
      },
      {
        name: "Satellite",
        hosts: ["services.arcgisonline.com"],
        ready: (map) => !!map.getLayer("imagery"),
      },
      {
        name: "Flat",
        hosts: ["tiles.openfreemap.org"],
        // A real OpenFreeMap style: vector tiles, no topo layers.
        ready: (map) =>
          !map.getLayer("topo-hillshade") && Object.values(map.getStyle().sources).some((s) => s.type === "vector" && !!s.url),
      },
    ];
    for (const step of steps) {
      const radio = page.getByRole("radio", { name: step.name });
      if ((await radio.getAttribute("aria-checked")) !== "true") await radio.click();
      await expect(radio).toHaveAttribute("aria-checked", "true");
      await waitForMap(page, step.ready);
      for (const host of step.hosts) expect(net.ok, `a successful response from ${host}`).toContain(host);
      expect(await hazardFills(page)).toHaveLength(4);
      await expect.poll(() => drawnHazard(page), { message: `flood extent drawn on ${step.name}` }).toBeGreaterThan(0);
    }

    expect(net.errors, "uncaught page errors").toEqual([]);
    // Outside services sometimes miss a tile; note it, but don't fail the run on it.
    if (net.bad.length) info.annotations.push({ type: "non-2xx responses", description: net.bad.slice(0, 20).join("\n") });
  });

  test("a real address search returns California results and moves the map", LIVE, async ({ page, context }) => {
    test.setTimeout(60_000);
    const net = watchNetwork(context, page);
    await openMap(page);

    const input = page.getByRole("combobox", { name: "Search for an address or place in California" });
    // fill() sets the whole query at once: the debounce sends one request to Photon.
    await input.fill("Ferry Building San Francisco");
    const options = page.getByRole("listbox", { name: "Search suggestions" }).getByRole("option");
    await expect(options.first()).toBeVisible({ timeout: 15_000 });
    await expect(options.first()).toContainText("San Francisco");
    expect(net.ok).toContain("photon.komoot.io");

    await options.first().click();
    // The Ferry Building is at about (-122.3934, 37.7955); allow for OSM edits.
    await waitForMap(page, (map) => {
      const c = map.getCenter();
      return Math.abs(c.lng + 122.3934) < 0.02 && Math.abs(c.lat - 37.7955) < 0.02;
    });
    expect(net.errors, "uncaught page errors").toEqual([]);
  });
});
