import { defineConfig, devices } from "@playwright/test";

const PORT = 4322;
const CI = !!process.env.CI;
// Headless Chromium needs SwiftShader for MapLibre's WebGL context.
const SWIFTSHADER = { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 2 : undefined,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, launchOptions: SWIFTSHADER },
    },
    { name: "desktop-firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "mobile-webkit", use: { ...devices["iPhone 15"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"], launchOptions: SWIFTSHADER } },
  ],
  // `astro preview` serves range requests (PMTiles) and the X-Robots-Tag header from
  // astro.config.mjs. It detaches into the background when it detects a coding agent;
  // `--ignore-lock` keeps it in the foreground, which Playwright needs.
  webServer: {
    command: `npm run build && npx astro preview --port ${PORT} --ignore-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !CI,
    timeout: 300_000,
  },
});
