import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openMap } from "./map";
import { hashOf } from "../src/state/store";

/** Serious and critical axe violations, one line per node, so a failure says where. */
async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    // The map canvas is drawn by WebGL; axe can't read it and MapLibre labels it itself.
    .exclude(".maplibregl-canvas")
    .analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}): ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1] ?? ""}`));
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`accessibility, ${theme} theme`, () => {
    test.use({ colorScheme: theme });

    test("the map page, with the probe card and compare mode open", async ({ page, browserName }) => {
      // Playwright's Firefox crashes the page on element evaluation once the probe card has
      // loaded (locator.evaluateAll does the same; see probe.spec.ts). The other browsers cover it.
      test.skip(browserName === "firefox", "Playwright Firefox crashes evaluating elements after a probe");
      await openMap(page, `?p=${hashOf(37.5585, -122.2711)}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.getByRole("switch", { name: "Compare two scenarios" }).click();
      const card = page.getByRole("region", { name: "Flood outlook at this point" });
      await expect(card).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
      expect(await seriousViolations(page)).toEqual([]);
    });

    test("the map page's Link details dialog", async ({ page }) => {
      await openMap(page);
      await page.getByRole("button", { name: "Link details" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });

    test("the search suggestions", async ({ page }) => {
      await openMap(page);
      await page.getByRole("combobox", { name: "Search for an address or place in California" }).fill("Ferry");
      await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(2);
      expect(await seriousViolations(page)).toEqual([]);
    });

    test("/science", async ({ page }) => {
      await page.goto("/science");
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
}
