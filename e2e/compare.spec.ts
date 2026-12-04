import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { onMap, openMap, urlParam, urlState, waitForMap } from "./map";
import { hashOf } from "../src/state/store";

const camera = (page: Page, index: number) =>
  onMap(page, (map) => ({ ...map.getCenter(), zoom: map.getZoom() }), undefined, index);

async function openCompare(page: Page) {
  await openMap(page);
  await page.getByRole("switch", { name: "Compare two scenarios" }).click();
  await waitForMap(page, (map) => !!map.getLayer("hz-fldhazd_slr000_w000-fill"), undefined, 1);
}

test.describe("compare", () => {
  test("map B shows scenario B behind a swipe handle that can be dragged", async ({ page }) => {
    await openCompare(page);
    const b = page.locator(".maplibregl-map").nth(1).locator("..");
    await expect(b).toHaveCSS("clip-path", "inset(0px 0px 0px 50%)");
    // The scenario labels follow the handle.
    await expect(page.getByText(/· 0 m SLR · no storm/)).toBeVisible();

    const handle = page.getByRole("button", { name: "Drag to compare scenarios" });
    const box = (await handle.boundingBox())!;
    const width = page.viewportSize()!.width;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(width * 0.25, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    // The mouse moves in whole pixels, so the split is only about 25%.
    const split = async () => Number(/inset\(0px 0px 0px ([\d.]+)%\)/.exec(await b.evaluate((el) => el.style.clipPath))?.[1]);
    await expect.poll(split).toBeCloseTo(25, 0);
    const dragged = await split();

    // Keyboard: arrows move the handle 2% at a time.
    await handle.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(split).toBeCloseTo(dragged + 2, 5);

    // Turning compare off removes map B.
    await page.getByRole("switch", { name: "Compare two scenarios" }).click();
    await expect(page.locator(".maplibregl-map")).toHaveCount(1);
    await expect.poll(() => urlState(page)?.compare).toBe(false);
  });

  test("both maps keep the same camera, and only map A writes the URL", async ({ page }) => {
    await openCompare(page);
    expect(await camera(page, 1)).toEqual(await camera(page, 0));

    // Move B: A follows, and A's moveend writes the URL.
    await onMap(page, (map) => map.jumpTo({ center: [-122.2, 37.6], zoom: 10.5 }), undefined, 1);
    expect(await camera(page, 0)).toEqual(await camera(page, 1));
    await expect.poll(() => urlParam(page, "h")).toBe(hashOf(37.6, -122.2));
    expect(urlState(page)?.zoom).toBe(10.5);

    // Move A: B follows.
    await onMap(page, (map) => map.jumpTo({ center: [-122.4, 37.8], zoom: 11 }), undefined, 0);
    expect(await camera(page, 1)).toEqual(await camera(page, 0));
    await expect.poll(() => urlParam(page, "h")).toBe(hashOf(37.8, -122.4));

    // Mute A's events, so A follows B's move without telling anyone. If B wrote the URL, its
    // own moveend would put its center in h.
    await page.evaluate(() => {
      const [a, b] = [...document.querySelectorAll<HTMLElement>(".maplibregl-map")].map((el) => el.__map!);
      const fire = a.fire;
      a.fire = () => a;
      b.jumpTo({ center: [-122.1, 37.5] });
      a.fire = fire;
    });
    expect((await camera(page, 1)).lng).toBeCloseTo(-122.1, 6);
    // Any other change writes the URL; h must still hold A's last reported center.
    await page.getByRole("radio", { name: "ft", exact: true }).click();
    await expect.poll(() => urlState(page)?.units).toBe("ft");
    expect(urlParam(page, "h")).toBe(hashOf(37.8, -122.4));
  });

  test("a drag on map B pans both maps", async ({ page, isMobile }) => {
    test.skip(isMobile, "mouse drag on the map; touch panning is MapLibre's own");
    await openCompare(page);
    const before = await camera(page, 0);
    const box = (await page.locator(".maplibregl-map").nth(1).boundingBox())!;
    // Right of the handle is map B.
    const x = box.x + box.width * 0.8;
    const y = box.y + box.height * 0.5;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 150, y + 80, { steps: 10 });
    await page.mouse.up();
    await waitForMap(page, () => true, undefined, 1);
    const [a, b] = [await camera(page, 0), await camera(page, 1)];
    expect(a).toEqual(b);
    expect(a.lng).toBeGreaterThan(before.lng);
    await expect.poll(() => urlParam(page, "h")).toBe(hashOf(a.lat, a.lng));
  });
});
