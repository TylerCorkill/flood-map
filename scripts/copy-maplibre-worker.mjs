// MapLibre 6 loads its web worker from a separate module file that bundlers don't emit.
// Copy it into public/ so the app can point setWorkerUrl() at a stable, same-origin URL.
import { copyFileSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

/**
 * Copy `dist/maplibre-gl-worker.mjs` from the maplibre-gl package into `outDir`.
 * Returns the package version. Both directories can be overridden (the tests use temp dirs).
 */
export function copyWorker({
  pkgDir = dirname(require.resolve("maplibre-gl/package.json")),
  outDir = join(root, "public", "vendor"),
} = {}) {
  const { version } = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  mkdirSync(outDir, { recursive: true });
  copyFileSync(join(pkgDir, "dist", "maplibre-gl-worker.mjs"), join(outDir, "maplibre-gl-worker.mjs"));
  return version;
}

// Run by postinstall as `node scripts/copy-maplibre-worker.mjs`; importing the module only defines copyWorker.
const entry = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  const version = copyWorker();
  console.log(`copied maplibre-gl-worker.mjs (v${version}) to public/vendor/`);
}
