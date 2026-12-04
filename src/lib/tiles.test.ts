import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PMTiles, type Header, type RangeResponse } from "pmtiles";
import { encodeMvt, square, type MvtLayer, type PolygonFeature } from "../../test/mvt";
import { SLR_STEPS, STORMS } from "./scenarios";

// tileUrl reads window.location for relative bases; give it a fixed absolute base instead.
vi.mock("@/components/map/layers", () => ({ tileUrl: (id: string) => `https://tiles.test/${id}.pmtiles` }));

const { pointCovered, probeLocation, protocol } = await import("./tiles");

type GetZxy = (this: PMTiles, z: number, x: number, y: number, signal?: AbortSignal) => Promise<RangeResponse | undefined>;

const response = (layers: MvtLayer[]): RangeResponse => ({ data: encodeMvt(layers) });
const hazard = (...features: PolygonFeature[]): RangeResponse => response([{ name: "hazard", features }]);
const idOf = (pm: PMTiles) => pm.source.getKey().replace("https://tiles.test/", "").replace(".pmtiles", "");

let maxZoom = 0;
let getZxy: ReturnType<typeof vi.fn<GetZxy>>;

beforeEach(() => {
  maxZoom = 0;
  vi.spyOn(PMTiles.prototype, "getHeader").mockImplementation(async () => ({ maxZoom }) as Header);
  getZxy = vi.fn<GetZxy>();
  vi.spyOn(PMTiles.prototype, "getZxy").mockImplementation(getZxy);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// At zoom 0, (lon 0, lat 0) is exactly the middle of tile 0/0/0: pixel (2048, 2048) of a 4096 extent.
// The tests move the polygons around that fixed point.
const covered = (...features: PolygonFeature[]) => {
  getZxy.mockResolvedValue(hazard(...features));
  return pointCovered("t", 0, 0);
};

describe("pointCovered: point in polygon", () => {
  it("is true inside a square", async () => {
    expect(await covered([square(1000, 1000, 3000, 3000)])).toBe(true);
  });

  it("is false outside every feature's bounding box, on each side", async () => {
    expect(await covered([square(0, 0, 1000, 4096)])).toBe(false); // left of the point
    expect(await covered([square(3000, 0, 4096, 4096)])).toBe(false); // right
    expect(await covered([square(0, 0, 4096, 1000)])).toBe(false); // above
    expect(await covered([square(0, 3000, 4096, 4096)])).toBe(false); // below
  });

  it("is false inside the bounding box but outside the polygon", async () => {
    // A triangle whose bounding box holds the point (x + y = 4096), but whose area (x + y < 4000) doesn't.
    const triangle: PolygonFeature = [
      [
        [0, 0],
        [4000, 0],
        [0, 4000],
      ],
    ];
    expect(await covered(triangle)).toBe(false);
  });

  it("is false in a hole, regardless of winding", async () => {
    const outer = square(0, 0, 4096, 4096);
    const hole = square(1000, 1000, 3000, 3000);
    expect(await covered([outer, hole])).toBe(false);
    expect(await covered([outer, [...hole].reverse()])).toBe(false);
    // Inside the outer ring but outside the hole.
    expect(await covered([outer, square(3000, 3000, 3500, 3500)])).toBe(true);
  });

  it("checks every polygon of a multipolygon", async () => {
    expect(await covered([square(0, 0, 500, 500), square(1500, 1500, 2500, 2500)])).toBe(true);
    expect(await covered([square(0, 0, 500, 500), square(3500, 3500, 4000, 4000)])).toBe(false);
  });

  it("checks every feature", async () => {
    expect(await covered([square(0, 0, 500, 500)], [square(2000, 2000, 2100, 2100)])).toBe(true);
  });

  it("treats edges as half-open: the left and top edges are inside, the right and bottom outside", async () => {
    expect(await covered([square(2048, 0, 4096, 4096)])).toBe(true); // on the left edge
    expect(await covered([square(0, 0, 2048, 4096)])).toBe(false); // on the right edge
    expect(await covered([square(0, 2048, 4096, 4096)])).toBe(true); // on the top edge
    expect(await covered([square(0, 0, 4096, 2048)])).toBe(false); // on the bottom edge
  });

  it("scales the point to the layer's extent", async () => {
    getZxy.mockResolvedValue(response([{ name: "hazard", extent: 512, features: [[square(200, 200, 300, 300)]] }]));
    expect(await pointCovered("t", 0, 0)).toBe(true);
  });
});

describe("pointCovered: reading the tile", () => {
  it("is false when the archive has no tile there", async () => {
    getZxy.mockResolvedValue(undefined);
    expect(await pointCovered("t", 0, 0)).toBe(false);
  });

  it("is false when the tile has no hazard layer", async () => {
    getZxy.mockResolvedValue(response([{ name: "other", features: [[square(0, 0, 4096, 4096)]] }]));
    expect(await pointCovered("t", 0, 0)).toBe(false);
  });

  it("reads the tile at the archive's max zoom, and passes the signal on", async () => {
    maxZoom = 14;
    getZxy.mockResolvedValue(undefined);
    const signal = new AbortController().signal;
    await pointCovered("t", -122.4194, 37.7749, signal); // San Francisco
    expect(getZxy).toHaveBeenCalledWith(14, 2620, 6332, signal);
  });

  it("propagates read errors", async () => {
    getZxy.mockRejectedValue(new Error("404"));
    await expect(pointCovered("t", 0, 0)).rejects.toThrow("404");
  });

  it("opens one archive per layer and registers it with the shared protocol", async () => {
    getZxy.mockResolvedValue(undefined);
    await pointCovered("cache-test", 0, 0);
    await pointCovered("cache-test", 0, 0);
    const pm = protocol.get("https://tiles.test/cache-test.pmtiles");
    expect(pm).toBeInstanceOf(PMTiles);
    expect(getZxy.mock.contexts).toEqual([pm, pm]);
  });

  it("reuses an archive the map already registered with the protocol", async () => {
    const existing = new PMTiles("https://tiles.test/from-map.pmtiles");
    protocol.add(existing);
    getZxy.mockResolvedValue(undefined);
    await pointCovered("from-map", 0, 0);
    expect(getZxy.mock.contexts).toEqual([existing]);
  });
});

describe("probeLocation", () => {
  const ALL = SLR_STEPS.flatMap((slr) => STORMS.map(({ value: storm }) => ({ slr, storm })));

  it("tests every scenario for flood extent and low-lying areas", async () => {
    const wet = hazard([square(0, 0, 4096, 4096)]);
    getZxy.mockImplementation(async function (this: PMTiles) {
      const id = idOf(this);
      if (id === "lowfld_slr000_w000") throw new Error("missing file");
      if (id.startsWith("fldhazd_slr500") || id === "lowfld_slr200_w100") return wet;
      return undefined;
    });
    const cells = await probeLocation(0, 0);
    expect(cells).toHaveLength(32);
    expect(cells.map(({ slr, storm }) => ({ slr, storm }))).toEqual(ALL);
    for (const c of cells) {
      expect(c.flood).toBe(c.slr === 500);
      expect(c.low).toBe(c.slr === 0 && c.storm === 0 ? null : c.slr === 200 && c.storm === 100);
    }
    const ids = getZxy.mock.contexts.map(idOf).sort();
    expect(ids).toHaveLength(64);
    expect(new Set(ids).size).toBe(64);
    expect(ids.every((id) => /^(fldhazd|lowfld)_/.test(id))).toBe(true);
  });

  it("gives null for layers that fail while the signal is not aborted", async () => {
    getZxy.mockRejectedValue(new Error("network"));
    const cells = await probeLocation(0, 0, new AbortController().signal);
    expect(cells.every((c) => c.flood === null && c.low === null)).toBe(true);
  });

  it("rejects when the signal aborts, and passes the signal to every request", async () => {
    const ctrl = new AbortController();
    getZxy.mockImplementation(
      (_z, _x, _y, signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const result = probeLocation(0, 0, ctrl.signal);
    await vi.waitFor(() => expect(getZxy).toHaveBeenCalledTimes(64));
    ctrl.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(getZxy.mock.calls.every((c) => c[3] === ctrl.signal)).toBe(true);
  });
});
