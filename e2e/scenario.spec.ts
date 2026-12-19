import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { hazardFills, openMap, urlState, waitForMap } from "./map";

/** Wait until map `index` shows the flood extent of one scenario (file id without the product). */
const showsScenario = (page: Page, scenario: string, index = 0) =>
  waitForMap(page, (map, s) => !!map.getLayer(`hz-fldhazd_${s}-fill`) && !!map.getSource(`hz-fldhazd_${s}`), scenario, index);

const tileRequest = (page: Page, file: string) => page.waitForRequest((r) => new URL(r.url()).pathname === `/tiles/${file}.pmtiles`);

test.describe("scenario controls (desktop)", () => {
  test.skip(({ isMobile }) => isMobile, "desktop layout only; mobile uses the stepper");

  test("the slider and storm buttons change the hazard source and the URL", async ({ page }) => {
    await openMap(page);
    const slider = page.getByRole("slider", { name: "Sea level rise" });
    await expect(slider).toHaveValue("4"); // 100 cm

    let req = tileRequest(page, "fldhazd_slr150_w001");
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await req;
    await showsScenario(page, "slr150_w001");
    await expect(page.getByRole("region", { name: "Scenario", exact: true }).locator("output")).toHaveText("1.50 m");
    await expect.poll(() => urlState(page)?.slr).toBe(150);
    // Stale sources are removed: only the new scenario is on the map.
    expect(await hazardFills(page)).toEqual([
      "hz-maxinun_slr150_w001-fill",
      "hz-lowfld_slr150_w001-fill",
      "hz-fldhazd_slr150_w001-fill",
      "hz-mininun_slr150_w001-fill",
    ]);

    await page.keyboard.press("End");
    await showsScenario(page, "slr500_w001");
    await expect.poll(() => urlState(page)?.slr).toBe(500);

    req = tileRequest(page, "fldhazd_slr500_w100");
    const storm = page.getByRole("radio", { name: "100-yr" });
    await storm.click();
    await req;
    await expect(storm).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText("1% chance in any given year")).toBeVisible();
    await showsScenario(page, "slr500_w100");
    await expect.poll(() => urlState(page)?.storm).toBe(100);

    await page.getByRole("radio", { name: "None" }).click();
    await slider.focus();
    await page.keyboard.press("Home");
    await showsScenario(page, "slr000_w000");
    await expect.poll(() => urlState(page)).toMatchObject({ slr: 0, storm: 0 });
  });
});

test.describe("scenario stepper (mobile)", () => {
  test.skip(({ isMobile }) => !isMobile, "mobile layout only; desktop uses the slider");

  test("the −/+ buttons stop at the ends and the storm picker works", async ({ page }) => {
    await openMap(page);
    const group = page.getByRole("group", { name: "Sea level rise", exact: true });
    const less = group.getByRole("button", { name: "Less sea level rise" });
    const more = group.getByRole("button", { name: "More sea level rise" });
    const value = group.locator("output");
    await expect(value).toHaveText(/^1 m/);

    for (const label of ["1.50 m", "2 m", "5 m"]) {
      await more.click();
      await expect(value).toHaveText(new RegExp(`^${label.replace(".", "\\.")}`));
    }
    await expect(more).toBeDisabled();
    await expect(less).toBeEnabled();
    await showsScenario(page, "slr500_w001");
    await expect.poll(() => urlState(page)?.slr).toBe(500);

    for (const label of ["2 m", "1.50 m", "1 m", "0.75 m", "0.50 m", "0.25 m", "0 m"]) {
      await less.click();
      await expect(value).toHaveText(new RegExp(`^${label.replace(".", "\\.")}`));
    }
    await expect(less).toBeDisabled();
    await expect(more).toBeEnabled();

    const picker = page.getByRole("combobox", { name: "Storm", exact: true });
    await picker.selectOption("20");
    await expect(page.locator("label").filter({ has: picker })).toContainText("20-yr");
    await showsScenario(page, "slr000_w020");
    await expect.poll(() => urlState(page)).toMatchObject({ slr: 0, storm: 20 });
  });

  test("compare mode adds a line for B, which drives map B", async ({ page }) => {
    await openMap(page);
    await expect(page.getByRole("group", { name: /^B · / })).toHaveCount(0);
    await page.getByRole("switch", { name: "Compare two scenarios" }).click();

    const a = page.getByRole("group", { name: "A · Sea level rise", exact: true });
    const b = page.getByRole("group", { name: "B · Sea level rise", exact: true });
    await expect(a).toBeVisible();
    await expect(b).toBeVisible();
    await expect(b.locator("output")).toHaveText("0 m");
    await expect(b.getByRole("button", { name: "Less sea level rise" })).toBeDisabled();

    await b.getByRole("button", { name: "More sea level rise" }).click();
    await page.getByRole("combobox", { name: "B · Storm" }).selectOption("100");
    await showsScenario(page, "slr025_w100", 1);
    // A is unchanged.
    await showsScenario(page, "slr100_w001", 0);
    await expect.poll(() => urlState(page)).toMatchObject({ compare: true, slr: 100, storm: 1, cslr: 25, cstorm: 100 });
  });
});
