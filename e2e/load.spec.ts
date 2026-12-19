import { expect, test } from "./fixtures";
import { hazardFills, onMap, waitForMap } from "./map";

test.describe("load", () => {
  test("the default view loads offline with the default scenario from /tiles/", async ({ page, network }) => {
    const hazard = page.waitForRequest((r) => new URL(r.url()).pathname === "/tiles/fldhazd_slr100_w001.pmtiles");
    await page.goto("/");
    await hazard;
    await waitForMap(page, (map) => map.getStyle().layers.some((l) => l.id === "topo-hillshade"));

    // Default state: topo basemap, 1 m (100 cm) SLR with an annual storm, all three layer groups.
    expect(await hazardFills(page)).toEqual([
      "hz-maxinun_slr100_w001-fill",
      "hz-lowfld_slr100_w001-fill",
      "hz-fldhazd_slr100_w001-fill",
      "hz-mininun_slr100_w001-fill",
    ]);
    const view = await onMap(page, (map) => ({ ...map.getCenter(), zoom: map.getZoom() }));
    expect(view.lng).toBeCloseTo(-122.33, 2);
    expect(view.lat).toBeCloseTo(37.72, 2);
    expect(view.zoom).toBeCloseTo(9.2, 1);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.getByRole("radio", { name: "Topographic" })).toHaveAttribute("aria-checked", "true");

    // The style and the DEM came from the fixtures (the DEM is fetched from a worker).
    expect(network.mocked.some((u) => u.endsWith("/styles/positron"))).toBe(true);
    expect(network.mocked.some((u) => u.includes("/terrarium/"))).toBe(true);
  });
});
