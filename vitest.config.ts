/// <reference types="vitest/config" />
import { getViteConfig } from "astro/config";

// Built from Astro's own Vite config, so `import.meta.env`, the `@/` alias and
// the Vite plugins behave as they do in the app.
export default getViteConfig({
  test: {
    // Pure logic runs in node; React component tests (*.test.tsx) run in happy-dom.
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: ["src/**/*.test.ts", "scripts/**/*.test.{ts,mjs}", "test/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "happy-dom",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["test/setup-dom.ts"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}", "scripts/**/*.mjs"],
      exclude: [
        "src/env.d.ts",
        "**/*.test.{ts,tsx,mjs}",
        // A verbatim copy of TylerCorkill/hexhash: its tests run here, but its last
        // uncovered lines are defensive throws on fixed data that can't be reached
        // without editing the file. See docs/testing-plan.md.
        "src/lib/hexhash.ts",
      ],
      reporter: ["text", "html", "json-summary", "lcov"],
      // 100% of unit coverage, with no `v8 ignore`. Never lowered. See docs/testing-plan.md.
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
});
