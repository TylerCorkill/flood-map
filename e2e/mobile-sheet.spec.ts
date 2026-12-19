import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openMap, pixelOf } from "./map";

test.skip(({ isMobile }) => !isMobile, "the bottom sheet is the mobile layout");

const sheet = (page: Page) => page.getByRole("complementary", { name: "Map controls" });
const height = async (page: Page) => (await sheet(page).boundingBox())!.height;

/**
 * Drag the sheet by its grab bar `dy` pixels (positive = down), then hold still before letting
 * go, so the release is not a flick and the sheet snaps to the nearest stop. (Grabbing the
 * title instead would drag its link natively in Chromium, which cancels the pointer.)
 */
async function dragHeader(page: Page, dy: number) {
  const box = (await sheet(page).locator('[aria-hidden="true"]').first().boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 20 });
  // A pause is the gesture here: the sheet reads the release speed from the last move.
  await page.waitForTimeout(100);
  await page.mouse.move(x, y + dy + 1);
  await page.mouse.up();
}

/** Wait for the sheet's height to stop changing (it animates max-height for 300 ms). */
async function settled(page: Page) {
  let last = -1;
  await expect
    .poll(async () => {
      const h = await height(page);
      const same = Math.abs(h - last) < 0.5;
      last = h;
      return same;
    })
    .toBe(true);
  return last;
}

test.describe("mobile sheet", () => {
  test("drags closed and open; collapsing hides the scenario stepper", async ({ page }) => {
    await openMap(page);
    const stepper = page.getByRole("group", { name: "Sea level rise", exact: true });
    const viewport = page.viewportSize()!.height;
    const open = await settled(page);
    await expect(stepper).toBeInViewport();

    // Down: collapsed to the title row, flush with the bottom edge.
    await dragHeader(page, viewport);
    const collapsed = await settled(page);
    expect(collapsed).toBeLessThan(open);
    expect(collapsed).toBeLessThan(120);
    await expect(stepper).not.toBeInViewport();
    await expect(sheet(page).getByText("Coastal Flood Risk Map")).toBeInViewport();

    // Up a little: back to open.
    await dragHeader(page, -(open - collapsed));
    expect(Math.abs((await settled(page)) - open)).toBeLessThan(2);
    await expect(stepper).toBeInViewport();

    // Up a lot: full height (92% of the viewport).
    await dragHeader(page, -viewport);
    expect(Math.abs((await settled(page)) - viewport * 0.92)).toBeLessThan(2);
  });

  test("tapping the map while collapsed opens the sheet with the probe", async ({ page }) => {
    await openMap(page);
    const open = await settled(page);
    await dragHeader(page, page.viewportSize()!.height);
    await settled(page);
    const at = await pixelOf(page, -122.33, 37.72);
    await page.mouse.click(at.x, at.y);
    expect(Math.abs((await settled(page)) - open)).toBeLessThan(2);
    await expect(page.getByRole("region", { name: "Flood outlook at this point" })).toBeAttached();
  });

  test("the search input is 16px, so iOS Safari doesn't zoom on focus", async ({ page }) => {
    await openMap(page);
    const input = page.getByRole("combobox", { name: "Search for an address or place in California" });
    await expect(input).toHaveCSS("font-size", "16px");
    // The storm picker is a native select; it needs 16px too.
    await expect(page.getByRole("combobox", { name: "Storm", exact: true })).toHaveCSS("font-size", "16px");
  });
});
