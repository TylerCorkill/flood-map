import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { onMap, openMap, pixelOf, urlParam, urlState, waitForMap } from "./map";
import { hashOf } from "../src/state/store";

/**
 * Expected probe results from the real tiles in public/tiles, one row per SLR step from the
 * top of the card (500 cm) down to 0, one letter per storm (none, annual, 20-yr, 100-yr):
 * f = flooded, l = low-lying, d = dry. Rebuilding the tiles from new data may change these.
 */
const FOSTER_CITY = {
  lat: 37.5585,
  lon: -122.2711,
  grid: ["ffff", "ffff", "ffff", "ffff", "ffff", "ffff", "lllf", "ddll"],
  summary: "A 100-year storm floods this spot starting at 0.25 m of sea level rise; everyday tides reach it at 0.50 m.",
};
const TWIN_PEAKS = {
  lat: 37.7544,
  lon: -122.4477,
  grid: Array(8).fill("dddd"),
  summary: "This spot doesn't flood in any modeled scenario up to 16.4 ft of sea level rise with a 100-year storm.",
};

const STATUS: Record<string, string> = { flooded: "f", "low-lying": "l", dry: "d", "no data": "n" };

const card = (page: Page) => page.getByRole("region", { name: "Flood outlook at this point" });

/** The card's 32 cells as rows of letters, once every scenario has been checked. */
async function grid(page: Page) {
  await expect(card(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  // page.evaluate, not locator.evaluateAll: the latter crashes Playwright's Firefox on this page.
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('section[aria-labelledby="probe-h"] td button')].map((b) => b.getAttribute("aria-label")!),
  );
  const letters = labels.map((l) => STATUS[l.split(": ")[1]]).join("");
  return letters.match(/.{4}/g);
}

/** Center the map on a point at zoom 15 and click it. */
async function clickPoint(page: Page, lat: number, lon: number) {
  await openMap(page, `?h=${hashOf(lat, lon)}&z=15`);
  const at = await pixelOf(page, lon, lat);
  await page.mouse.click(at.x, at.y);
}

test.describe("point probe", () => {
  test("a flooded point on the SF Bay shoreline gives the expected 32 results", async ({ page }) => {
    await clickPoint(page, FOSTER_CITY.lat, FOSTER_CITY.lon);
    await expect(card(page)).toBeVisible();
    expect(await grid(page)).toEqual(FOSTER_CITY.grid);
    await expect(card(page)).toContainText(FOSTER_CITY.summary);
    await expect(page.locator(".maplibregl-marker")).toHaveCount(1);
    // The clicked point is shared as p (the click lands within a pixel of it).
    await expect.poll(() => urlParam(page, "p")).toMatch(/^[A-Za-z0-9_-]{9}$/);
  });

  test("a dry inland point is dry in every scenario", async ({ page }) => {
    await clickPoint(page, TWIN_PEAKS.lat, TWIN_PEAKS.lon);
    expect(await grid(page)).toEqual(TWIN_PEAKS.grid);
    await expect(card(page)).toContainText(TWIN_PEAKS.summary);
  });

  test("clicking a cell switches the map to that scenario; closing removes the point", async ({ page }) => {
    await openMap(page, `?p=${hashOf(FOSTER_CITY.lat, FOSTER_CITY.lon)}`);
    await grid(page);
    const current = card(page).getByRole("button", { name: "1 m, Annual storm: flooded" });
    await expect(current).toHaveAttribute("aria-pressed", "true");

    const cell = card(page).getByRole("button", { name: "0.25 m, 100-year storm: flooded" });
    await cell.click();
    await expect(cell).toHaveAttribute("aria-pressed", "true");
    await expect(current).toHaveAttribute("aria-pressed", "false");
    await waitForMap(page, (map) => !!map.getLayer("hz-fldhazd_slr025_w100-fill"));
    await expect.poll(() => urlState(page)).toMatchObject({ slr: 25, storm: 100 });

    // ft labels in the card too.
    await page.getByRole("radio", { name: "ft", exact: true }).click();
    await expect(card(page).getByRole("rowheader").first()).toHaveText("16.4 ft");

    await card(page).getByRole("button", { name: "Close flood outlook" }).click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator(".maplibregl-marker")).toHaveCount(0);
    await expect.poll(() => urlParam(page, "p")).toBeNull();
  });
});

test.describe("search", () => {
  test("a mocked result moves the map and opens the probe", async ({ page, network }) => {
    await openMap(page);
    const input = page.getByRole("combobox", { name: "Search for an address or place in California" });
    await input.fill("Ferry Building");
    const list = page.getByRole("listbox", { name: "Search suggestions" });
    // Photon's Nevada hit is filtered out.
    await expect(list.getByRole("option")).toHaveCount(2);
    await expect(list.getByRole("option").first()).toContainText("Ferry Building");
    await expect(list.getByRole("option").first()).toContainText("San Francisco, 94111");
    await expect(input).toHaveAttribute("aria-expanded", "true");

    const query = new URL(network.mocked.find((u) => u.startsWith("https://photon.komoot.io/"))!).searchParams;
    expect(query.get("q")).toBe("Ferry Building");
    expect(query.get("bbox")).toBe("-124.6,32.4,-114.1,42.1");

    await list.getByRole("option").first().click();
    await expect(list).toHaveCount(0);
    await expect(input).toHaveValue("Ferry Building, 1 Ferry Building, San Francisco, 94111");

    await waitForMap(page, (map) => Math.abs(map.getZoom() - 15) < 0.01);
    const c = await onMap(page, (map) => map.getCenter());
    expect(c.lng).toBeCloseTo(-122.3933, 4);
    expect(c.lat).toBeCloseTo(37.7955, 4);
    await expect(card(page)).toContainText(hashOf(37.7955, -122.3933));
    await expect.poll(() => urlParam(page, "p")).toBe(hashOf(37.7955, -122.3933));
    await expect(card(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  });

  test("Enter picks the highlighted suggestion; Escape closes the list", async ({ page }) => {
    await openMap(page);
    const input = page.getByRole("combobox", { name: "Search for an address or place in California" });
    await input.fill("Ferry");
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(2);
    await input.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await input.press("ArrowDown"); // reopens
    await input.press("ArrowDown"); // second suggestion
    await expect(page.getByRole("option", { name: /Oakland Ferry Terminal/ })).toHaveAttribute("aria-selected", "true");
    await input.press("Enter");
    await expect.poll(() => urlParam(page, "p")).toBe(hashOf(37.8044, -122.2711));
    await expect(card(page)).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  });
});
