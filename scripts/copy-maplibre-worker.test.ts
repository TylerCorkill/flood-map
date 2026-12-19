import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SCRIPT = fileURLToPath(new URL("./copy-maplibre-worker.mjs", import.meta.url));
const VENDOR = fileURLToPath(new URL("../public/vendor", import.meta.url));
const REAL_PKG = dirname(createRequire(import.meta.url).resolve("maplibre-gl/package.json"));

/** Import a fresh copy of the script, so its top-level CLI check runs again with the current argv. */
async function load() {
  vi.resetModules();
  return (await import("./copy-maplibre-worker.mjs")) as typeof import("./copy-maplibre-worker.mjs");
}

let tmp: string;
const argv = process.argv;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "copy-worker-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  process.argv = argv;
  vi.restoreAllMocks();
});

/** A fake maplibre-gl package in the temp dir. */
function fakePackage(withWorker: boolean) {
  const pkgDir = join(tmp, "maplibre-gl");
  mkdirSync(join(pkgDir, "dist"), { recursive: true });
  writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ version: "9.9.9" }));
  if (withWorker) writeFileSync(join(pkgDir, "dist", "maplibre-gl-worker.mjs"), "// worker\n");
  return pkgDir;
}

describe("copyWorker", () => {
  it("copies the worker into the output dir, creating it, and returns the version", async () => {
    const { copyWorker } = await load();
    const outDir = join(tmp, "out", "vendor");
    expect(copyWorker({ pkgDir: fakePackage(true), outDir })).toBe("9.9.9");
    expect(readFileSync(join(outDir, "maplibre-gl-worker.mjs"), "utf8")).toBe("// worker\n");
  });

  it("defaults to the installed maplibre-gl", async () => {
    const { copyWorker } = await load();
    const outDir = join(tmp, "vendor");
    const { version } = JSON.parse(readFileSync(join(REAL_PKG, "package.json"), "utf8"));
    expect(copyWorker({ outDir })).toBe(version);
    expect(readFileSync(join(outDir, "maplibre-gl-worker.mjs"))).toEqual(
      readFileSync(join(REAL_PKG, "dist", "maplibre-gl-worker.mjs")),
    );
  });

  it("throws when the worker file is missing", async () => {
    const { copyWorker } = await load();
    expect(() => copyWorker({ pkgDir: fakePackage(false), outDir: join(tmp, "out") })).toThrow(/ENOENT/);
  });

  it("throws when the package is missing", async () => {
    const { copyWorker } = await load();
    expect(() => copyWorker({ pkgDir: join(tmp, "nope"), outDir: join(tmp, "out") })).toThrow(/ENOENT/);
  });
});

describe("run as a script", () => {
  it("copies into public/vendor and logs the version when run directly", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    process.argv = [argv[0], SCRIPT];
    await load();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^copied maplibre-gl-worker\.mjs \(v[\d.]+\) to public\/vendor\/$/));
    expect(readFileSync(join(VENDOR, "maplibre-gl-worker.mjs"))).toEqual(
      readFileSync(join(REAL_PKG, "dist", "maplibre-gl-worker.mjs")),
    );
  });

  it("does nothing on import, including when there is no script path (node -e)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await load(); // argv[1] is the test runner
    process.argv = [argv[0]];
    await load();
    expect(log).not.toHaveBeenCalled();
  });
});
