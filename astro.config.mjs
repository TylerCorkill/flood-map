// @ts-check
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

// Keep every response (pages, tiles, metadata files) out of search indexes.
// Astro only sends these in `astro dev` / `astro preview`; production hosts read public/_headers.
const NO_INDEX = { "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet, noimageindex" };

export default defineConfig({
  output: "static",
  integrations: [react()],
  server: { headers: NO_INDEX },
  vite: {
    plugins: [tailwindcss()],
  },
});
