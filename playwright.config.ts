import { defineConfig, devices } from "@playwright/test";

// E2E_PORT lets parallel checkouts (git worktrees) each run their own preview server.
const PORT = Number(process.env.E2E_PORT ?? 4322);
const CI = !!process.env.CI;
// MapLibre needs WebGL. With no GPU (CI runners), headless Chromium needs SwiftShader. On macOS,
// Chromium's new headless mode (channel "chromium") uses the GPU instead; SwiftShader there
// takes 10-15 s to start each map.
const CHROMIUM =
  process.platform === "darwin"
    ? { channel: "chromium" }
    : { launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 2 : undefined,
  // Software WebGL (SwiftShader) on CI renders slowly; give map-heavy tests room.
  timeout: CI ? 60_000 : 30_000,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, ...CHROMIUM },
    },
    { name: "desktop-firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "mobile-webkit", use: { ...devices["iPhone 15"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"], ...CHROMIUM } },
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
