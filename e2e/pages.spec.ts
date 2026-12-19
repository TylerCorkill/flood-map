import { expect, test } from "./fixtures";
import { DATA_URL } from "../src/lib/links";

const NO_INDEX = "noindex, nofollow, noarchive, nosnippet, noimageindex";

test.describe("/science", () => {
  test("renders with no JavaScript, and its data links go to DATA_URL", async ({ page }) => {
    const res = await page.goto("/science");
    expect(res?.status()).toBe(200);
    expect(await res!.text()).not.toMatch(/<script\b/i);
    await expect(page.locator("script")).toHaveCount(0);
    await expect(page).toHaveTitle(/Science/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Science", exact: true })).toHaveAttribute("aria-current", "page");

    // The header's Data link and the body's download link.
    await expect(page.getByRole("link", { name: "Data", exact: true })).toHaveAttribute("href", DATA_URL);
    await expect(page.getByRole("link", { name: "Point Blue’s download page" })).toHaveAttribute("href", DATA_URL);
    // No other link points at Point Blue.
    const pointBlue = await page.evaluate(() =>
      [...document.querySelectorAll("a")].map((a) => a.href).filter((h) => h.includes("pointblue")),
    );
    expect(pointBlue.length).toBeGreaterThanOrEqual(2);
    expect(new Set(pointBlue)).toEqual(new Set([DATA_URL]));
  });

  test("the map links back home", async ({ page }) => {
    await page.goto("/science");
    await page.getByRole("link", { name: "Flood risk map", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(page.locator(".maplibregl-map")).toBeVisible();
  });

  test("the map page's data link goes to DATA_URL too", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Point Blue’s download page" })).toHaveAttribute("href", DATA_URL);
  });
});

test.describe("crawler blocking", () => {
  for (const path of ["/", "/science"]) {
    test(`${path} has the robots meta tags and the X-Robots-Tag header`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.headers()["x-robots-tag"]).toBe(NO_INDEX);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow, nocache");
      await expect(page.locator('meta[name="googlebot"]')).toHaveAttribute("content", "noindex, nofollow, noimageindex");
    });
  }

  test("robots.txt disallows everything, and every response carries X-Robots-Tag", async ({ request }) => {
    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    expect(await robots.text()).toMatch(/User-Agent: \*\s+Disallow: \/\s*$/);
    expect(robots.headers()["x-robots-tag"]).toBe(NO_INDEX);

    const tile = await request.get("/tiles/fldhazd_slr100_w001.pmtiles", { headers: { Range: "bytes=0-126" } });
    expect(tile.status()).toBe(206);
    expect(tile.headers()["x-robots-tag"]).toBe(NO_INDEX);
  });
});
