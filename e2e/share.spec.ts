import { expect, test } from "./fixtures";
import { openMap, urlParam } from "./map";
import { hashOf } from "../src/state/store";
import * as hh from "../src/lib/hexhash";

const POINT = { lat: 37.5585, lon: -122.2711 };

test.describe("share", () => {
  test("Copy link puts the current URL on the clipboard", async ({ page, context, browserName }) => {
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    } else {
      // Firefox and WebKit can't grant clipboard-read to a test, so record what the page writes.
      await page.addInitScript(() => {
        const w = window as unknown as { __copied?: string };
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (t: string) => void (w.__copied = t) },
        });
      });
    }
    await openMap(page, `?p=${hashOf(POINT.lat, POINT.lon)}`);
    // Make sure the URL holds the whole state (it is written after the first change).
    await page.getByRole("radio", { name: "ft", exact: true }).click();
    await expect.poll(() => urlParam(page, "s")).not.toBeNull();

    const button = page.getByRole("button", { name: "Copy link to this view" });
    await button.click();
    await expect(page.getByText("Link copied")).toBeVisible();
    const copied =
      browserName === "chromium"
        ? await page.evaluate(() => navigator.clipboard.readText())
        : await page.evaluate(() => (window as unknown as { __copied?: string }).__copied);
    expect(copied).toBe(page.url());
    // The label resets.
    await expect(page.getByText("Copy link to this view")).toBeVisible();
  });

  test("Link details shows the coordinates and every field of the code", async ({ page }) => {
    const center = { lat: 37.8, lon: -122.4 };
    await openMap(page, `?h=${hashOf(center.lat, center.lon)}&p=${hashOf(POINT.lat, POINT.lon)}`);
    await page.getByRole("button", { name: "Link details" }).click();

    const dialog = page.getByRole("dialog", { name: "What this link holds" });
    await expect(dialog).toBeVisible();

    const [hLat, hLon] = hh.center(hashOf(center.lat, center.lon));
    const [pLat, pLon] = hh.center(hashOf(POINT.lat, POINT.lon));
    const block = (title: string) => dialog.locator("section").filter({ has: page.getByRole("heading", { name: title }) });
    const row = (title: string, label: string) => block(title).locator("div").filter({ has: page.locator("dt", { hasText: label }) }).locator("dd");
    await expect(row("Map center", "Latitude")).toHaveText(hLat.toFixed(5));
    await expect(row("Map center", "Longitude")).toHaveText(hLon.toFixed(5));
    await expect(row("Map center", "h (HexHash")).toHaveText(hashOf(center.lat, center.lon));
    await expect(row("Selected point", "Latitude")).toHaveText(pLat.toFixed(5));
    await expect(row("Selected point", "Longitude")).toHaveText(pLon.toFixed(5));

    // The settings table decodes the defaults.
    const table = dialog.getByRole("table");
    await expect(table.getByRole("row")).toHaveCount(13); // header + 12 fields
    await expect(table.getByRole("row", { name: /Sea level rise/ }).first()).toContainText("1 m (100 cm)");
    await expect(table.getByRole("row", { name: /^Storm/ })).toContainText("Annual storm");
    await expect(table.getByRole("row", { name: /Basemap/ })).toContainText("Topo");

    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();

    // Escape closes it too; with no point there is no p block.
    await page.getByRole("button", { name: "Close flood outlook" }).click();
    await page.getByRole("button", { name: "Link details" }).click();
    await expect(dialog).toContainText("No point selected");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
