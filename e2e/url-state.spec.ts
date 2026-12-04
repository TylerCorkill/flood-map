import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hazardFills, onMap, openMap, urlParam, urlState, waitForMap } from "./map";
import { encodeState, type StateFields } from "../src/lib/statehash";
import { hashOf } from "../src/state/store";
import * as hh from "../src/lib/hexhash";

const CENTER = { lat: 37.8, lon: -122.4 };
const POINT = { lat: 37.5585, lon: -122.2711 }; // Foster City shoreline

const SHARED: StateFields = {
  zoom: 12.5,
  slr: 200,
  storm: 20,
  compare: true,
  cslr: 50,
  cstorm: 100,
  layers: { fldhazd: true, lowfld: false, uncertainty: true },
  opacity: 0.5,
  basemap: "flat",
  themeMode: "dark",
  units: "ft",
};

async function expectView(page: Page, lat: number, lon: number, zoom: number) {
  const v = await onMap(page, (map) => ({ ...map.getCenter(), zoom: map.getZoom() }));
  expect(v.lat).toBeCloseTo(lat, 4);
  expect(v.lng).toBeCloseTo(lon, 4);
  expect(v.zoom).toBeCloseTo(zoom, 2);
}

test.describe("URL state", () => {
  test("a link with s, h and p restores every setting, the view and the probe", async ({ page, isMobile }) => {
    const search = `?h=${hashOf(CENTER.lat, CENTER.lon)}&s=${encodeState(SHARED)}&p=${hashOf(POINT.lat, POINT.lon)}`;
    await openMap(page, search);
    await waitForMap(page, (map) => map.getStyle().name === "fixture-dark");
    await waitForMap(page, (map) => map.getStyle().name === "fixture-dark", undefined, 1);

    await expectView(page, CENTER.lat, CENTER.lon, 12.5);
    // A: 200 cm, 20-year storm, no low-lying layer. B: 50 cm, 100-year storm.
    expect(await hazardFills(page, 0)).toEqual([
      "hz-maxinun_slr200_w020-fill",
      "hz-fldhazd_slr200_w020-fill",
      "hz-mininun_slr200_w020-fill",
    ]);
    expect(await hazardFills(page, 1)).toEqual([
      "hz-maxinun_slr050_w100-fill",
      "hz-fldhazd_slr050_w100-fill",
      "hz-mininun_slr050_w100-fill",
    ]);
    // Flat basemap: no topo layers.
    expect(await onMap(page, (map) => !!map.getLayer("topo-hillshade"))).toBe(false);

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "ft", exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Flat" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("switch", { name: "Compare two scenarios" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("checkbox", { name: /Flood extent/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /Low-lying areas/ })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: /Uncertainty range/ })).toBeChecked();
    await expect(page.getByLabel("Opacity")).toHaveValue("0.5");

    if (isMobile) {
      const a = page.getByRole("group", { name: "A · Sea level rise", exact: true });
      const b = page.getByRole("group", { name: "B · Sea level rise", exact: true });
      await expect(a.locator("output")).toHaveText(/^6\.6 ft/);
      await expect(b.locator("output")).toHaveText("1.6 ft");
      await expect(page.getByRole("combobox", { name: "A · Storm" })).toHaveValue("20");
      await expect(page.getByRole("combobox", { name: "B · Storm" })).toHaveValue("100");
    } else {
      const a = page.getByRole("region", { name: "Scenario A (left)" });
      const b = page.getByRole("region", { name: "Scenario B (right)" });
      await expect(a.getByRole("slider", { name: "Sea level rise" })).toHaveValue("6"); // index of 200 cm
      await expect(a.getByRole("radio", { name: "20-yr" })).toHaveAttribute("aria-checked", "true");
      await expect(b.getByRole("slider", { name: "Sea level rise" })).toHaveValue("2"); // index of 50 cm
      await expect(b.getByRole("radio", { name: "100-yr" })).toHaveAttribute("aria-checked", "true");
    }

    // The probe card for p, and its marker on both maps.
    const card = page.getByRole("region", { name: "Flood outlook at this point" });
    await expect(card).toContainText(hashOf(POINT.lat, POINT.lon));
    await expect(page.locator(".maplibregl-marker")).toHaveCount(2);

    // The app writes back the same link (h and p are already full precision).
    await expect.poll(() => urlParam(page, "s")).toBe(encodeState(SHARED));
    expect(urlParam(page, "h")).toBe(hashOf(CENTER.lat, CENTER.lon));
    expect(urlParam(page, "p")).toBe(hashOf(POINT.lat, POINT.lon));
  });

  test("changing a setting updates the URL after the debounce", async ({ page, isMobile }) => {
    await openMap(page);
    // Nothing is written until something changes.
    expect(urlParam(page, "s")).toBeNull();
    if (isMobile) {
      await page.getByRole("combobox", { name: "Storm" }).selectOption("100");
    } else {
      await page.getByRole("radio", { name: "100-yr" }).click();
    }
    await expect.poll(() => urlState(page)?.storm).toBe(100);
    await page.getByRole("radio", { name: "ft", exact: true }).click();
    await expect.poll(() => urlState(page)?.units).toBe("ft");

    // Moving the map rewrites h and the zoom in s.
    await onMap(page, (map) => map.jumpTo({ center: [-122.25, 37.85], zoom: 11 }));
    await expect.poll(() => urlParam(page, "h")).toBe(hashOf(37.85, -122.25));
    expect(urlState(page)?.zoom).toBe(11);
    expect(urlParam(page, "p")).toBeNull();
  });

  test("a legacy link opens the right state and is rewritten to the new form", async ({ page }) => {
    await openMap(page, "?lat=37.8&lon=-122.4&z=11&slr=150&sto=100&lyr=ext,unc&bm=satellite&th=dark&u=ft&op=0.6&cmp=1&csl=25&cst=20");
    await waitForMap(page, (map) => !!map.getLayer("imagery"));
    await expectView(page, 37.8, -122.4, 11);
    expect(await hazardFills(page, 0)).toEqual([
      "hz-maxinun_slr150_w100-fill",
      "hz-fldhazd_slr150_w100-fill",
      "hz-mininun_slr150_w100-fill",
    ]);
    await waitForMap(page, (map) => map.getStyle().layers.some((l) => l.id.startsWith("hz-")), undefined, 1);
    expect(await hazardFills(page, 1)).toEqual([
      "hz-maxinun_slr025_w020-fill",
      "hz-fldhazd_slr025_w020-fill",
      "hz-mininun_slr025_w020-fill",
    ]);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // The next store change (here the map's moveend) writes the link in the new form.
    await onMap(page, (map) => map.jumpTo({ center: map.getCenter() }));
    await expect.poll(() => urlState(page)).toEqual({
      zoom: 11,
      slr: 150,
      storm: 100,
      compare: true,
      cslr: 25,
      cstorm: 20,
      layers: { fldhazd: true, lowfld: false, uncertainty: true },
      opacity: 0.6,
      basemap: "satellite",
      themeMode: "dark",
      units: "ft",
    });
    const [lat, lon] = hh.center(urlParam(page, "h")!);
    expect(lat).toBeCloseTo(37.8, 5);
    expect(lon).toBeCloseTo(-122.4, 5);
    expect(urlParam(page, "lat")).toBeNull();
    expect(urlParam(page, "slr")).toBeNull();
  });

  test("a bad s code falls back to the older params with no errors", async ({ page }) => {
    // "!" is not in the alphabet; the legacy slr param is used instead.
    await openMap(page, "?s=!!!!!!!&slr=50&sto=0");
    await waitForMap(page, (map) => !!map.getLayer("hz-fldhazd_slr050_w000-fill"));
    await onMap(page, (map) => map.jumpTo({ center: map.getCenter() }));
    await expect.poll(() => urlState(page)?.slr).toBe(50);
    expect(urlState(page)?.storm).toBe(0);
  });

  test("a well-formed s code from an unknown version falls back to the defaults", async ({ page }) => {
    // The first character holds the 4 version bits; "_" is version 15.
    await openMap(page, "?s=_AAAAAA&h=!!");
    await waitForMap(page, (map) => !!map.getLayer("hz-fldhazd_slr100_w001-fill"));
    const v = await onMap(page, (map) => map.getCenter());
    expect(v.lng).toBeCloseTo(-122.33, 2);
    expect(v.lat).toBeCloseTo(37.72, 2);
  });
});
