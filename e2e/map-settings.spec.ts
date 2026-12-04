import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hazardFills, idleCount, onMap, openMap, urlState, waitForIdleAfter, waitForMap } from "./map";
import { hashOf } from "../src/state/store";

const S = "slr100_w001"; // the default scenario
const visibility = (page: Page, id: string) =>
  onMap(page, (map, l) => map.getLayoutProperty(l, "visibility") ?? "visible", id);

const ALL_FILLS = [`hz-maxinun_${S}-fill`, `hz-lowfld_${S}-fill`, `hz-fldhazd_${S}-fill`, `hz-mininun_${S}-fill`];

test.describe("layers", () => {
  test("each layer toggle shows and hides its hazard layers", async ({ page }) => {
    await openMap(page);
    const rows = [
      { name: /Flood extent/, layers: [`hz-fldhazd_${S}-fill`, `hz-fldhazd_${S}-line`], bit: "fldhazd" },
      { name: /Low-lying areas/, layers: [`hz-lowfld_${S}-fill`, `hz-lowfld_${S}-line`], bit: "lowfld" },
      {
        name: /Uncertainty range/,
        layers: [`hz-maxinun_${S}-fill`, `hz-mininun_${S}-fill`, `hz-mininun_${S}-line`],
        bit: "uncertainty",
      },
    ] as const;
    for (const row of rows) {
      const box = page.getByRole("checkbox", { name: row.name });
      await expect(box).toBeChecked();
      await box.click();
      await expect(box).not.toBeChecked();
      for (const id of row.layers) await expect.poll(() => visibility(page, id)).toBe("none");
      await expect.poll(() => urlState(page)?.layers[row.bit]).toBe(false);
      await box.click();
      for (const id of row.layers) await expect.poll(() => visibility(page, id)).toBe("visible");
      await expect.poll(() => urlState(page)?.layers[row.bit]).toBe(true);
    }
  });

  test("the opacity slider scales every hazard layer", async ({ page }) => {
    await openMap(page);
    const slider = page.getByLabel("Opacity");
    await expect(slider).toHaveValue("0.75");
    await slider.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    await expect(slider).toHaveValue("0.5");
    await expect(page.getByText("50%", { exact: true })).toBeVisible();
    // fldhazd's fill opacity is 0.7 × the slider.
    await expect
      .poll(() => onMap(page, (map) => map.getPaintProperty("hz-fldhazd_slr100_w001-fill", "fill-opacity")))
      .toBeCloseTo(0.35, 5);
    await expect
      .poll(() => onMap(page, (map) => map.getPaintProperty("hz-lowfld_slr100_w001-line", "line-opacity")))
      .toBeCloseTo(0.65, 5);
    await expect.poll(() => urlState(page)?.opacity).toBe(0.5);
  });
});

test.describe("basemaps", () => {
  test("flat, satellite and topo load, and the hazard layers come back after each switch", async ({ page, network }) => {
    await openMap(page);
    await waitForMap(page, (map) => !!map.getLayer("topo-hillshade"));

    const steps = [
      {
        name: "Flat",
        ready: (map: import("maplibre-gl").Map) => map.getStyle().name === "fixture-positron" && !map.getLayer("topo-hillshade"),
      },
      { name: "Satellite", ready: (map: import("maplibre-gl").Map) => !!map.getLayer("imagery") },
      { name: "Topographic", ready: (map: import("maplibre-gl").Map) => !!map.getLayer("topo-hillshade") && !!map.getLayer("topo-contours") },
    ];
    for (const step of steps) {
      const since = await idleCount(page);
      await page.getByRole("radio", { name: step.name }).click();
      await expect(page.getByRole("radio", { name: step.name })).toHaveAttribute("aria-checked", "true");
      await waitForIdleAfter(page, since);
      await waitForMap(page, step.ready);
      expect(await hazardFills(page)).toEqual(ALL_FILLS);
      // Hazard layers sit under the labels: the fixture style's place labels, or Esri's reference layer.
      const order = await onMap(page, (map) => map.getStyle().layers.map((l) => l.id));
      const label = order.includes("reference-labels") ? "reference-labels" : "place-label";
      expect(order.indexOf(`hz-mininun_${"slr100_w001"}-line`)).toBeLessThan(order.indexOf(label));
    }
    expect(network.mocked.some((u) => u.startsWith("https://services.arcgisonline.com/"))).toBe(true);
    await expect.poll(() => urlState(page)?.basemap).toBe("topo");
  });
});

test.describe("theme", () => {
  test("Light/Dark changes the UI and the map style, and survives a reload", async ({ page }) => {
    await openMap(page);
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = await bg();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await bg()).not.toBe(light);
    await waitForMap(page, (map) => map.getStyle().name === "fixture-dark");
    expect(await hazardFills(page)).toEqual(ALL_FILLS);

    // A fresh visit with no link remembers the choice (localStorage).
    await openMap(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await waitForMap(page, (map) => map.getStyle().name === "fixture-dark");

    await page.getByRole("radio", { name: "Light" }).click();
    await waitForMap(page, (map) => map.getStyle().name === "fixture-positron");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("with no saved choice the map follows the OS color scheme", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openMap(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await waitForMap(page, (map) => map.getStyle().name === "fixture-dark");
  });
});

test.describe("units", () => {
  test("ft/m changes the labels and the contour labels", async ({ page, isMobile }) => {
    // Zoom 13 on the topo basemap, where contours and their labels are drawn.
    await openMap(page, `?h=${hashOf(37.75, -122.45)}&z=13`);
    await waitForMap(page, (map) => !!map.getLayer("topo-contour-labels"));
    const label = isMobile
      ? page.getByRole("group", { name: "Sea level rise", exact: true }).locator("output")
      : page.getByRole("region", { name: "Scenario", exact: true }).locator("output");
    await expect(label).toHaveText(/^1 m/);

    // The fixture DEM is a 0–255 m ramp, so contour elevations top out at 255 in meters.
    const contours = () =>
      onMap(page, (map) => {
        const els = map.querySourceFeatures("topo-contours", { sourceLayer: "contours" }).map((f) => Number(f.properties.ele));
        return { max: Math.max(...els), text: JSON.stringify(map.getLayoutProperty("topo-contour-labels", "text-field")) };
      });
    await expect.poll(async () => (await contours()).max).toBeGreaterThan(0);
    let c = await contours();
    expect(c.max).toBeLessThanOrEqual(255);
    expect(c.text).toContain('" m"');

    await page.getByRole("radio", { name: "ft", exact: true }).click();
    await expect(label).toHaveText(/^3\.3 ft/);
    await expect.poll(async () => (await contours()).max).toBeGreaterThan(255);
    await waitForMap(page);
    c = await contours();
    expect(c.max).toBeLessThanOrEqual(Math.ceil(255 * 3.28084));
    expect(c.text).toContain('" ft"');
    await expect.poll(() => urlState(page)?.units).toBe("ft");

    if (!isMobile) {
      // The slider ticks switch too (1 m = 3.3 ft).
      const ticks = page.getByRole("region", { name: "Scenario", exact: true }).locator("button[tabindex='-1']");
      await expect(ticks).toHaveText(["0", "0.8", "1.6", "2.5", "3.3", "4.9", "6.6", "16.4"]);
    }
  });
});
