import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import { FakeMap, fakeVectorStyle } from "../../../test/fakes/maplibre";

type DemOptions = { url: string; encoding: string; maxzoom: number; worker: boolean };

const contour = vi.hoisted(() => ({ instances: [] as { opts: DemOptions; setupMaplibre: ReturnType<typeof vi.fn> }[] }));

vi.mock("maplibre-contour", () => {
  class DemSource {
    opts: DemOptions;
    sharedDemProtocolUrl = "dem-shared://{z}/{x}/{y}";
    setupMaplibre = vi.fn();
    contourProtocolUrl = vi.fn((o: { multiplier: number }) => `dem-contour://{z}/{x}/{y}?m=${o.multiplier}`);
    constructor(opts: DemOptions) {
      this.opts = opts;
      contour.instances.push(this);
    }
  }
  return { default: { DemSource } };
});

type Topo = typeof import("./topo");
const fakeMaplibre = () => ({ addProtocol: vi.fn() }) as never;

/** A fresh topo module, so its once-per-page DEM state starts empty. */
async function load(ensure = true): Promise<Topo> {
  vi.resetModules();
  const m = await import("./topo");
  if (ensure) m.ensureTopoProtocols(fakeMaplibre());
  return m;
}

beforeEach(() => {
  contour.instances.length = 0;
});

describe("ensureTopoProtocols", () => {
  it("creates the shared DEM source and registers its protocols once", async () => {
    const m = await load(false);
    const ml = fakeMaplibre();
    m.ensureTopoProtocols(ml);
    m.ensureTopoProtocols(ml);
    m.ensureTopoProtocols(fakeMaplibre());
    expect(contour.instances).toHaveLength(1);
    expect(contour.instances[0].opts).toEqual({
      url: "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png",
      encoding: "terrarium",
      maxzoom: 12,
      worker: true,
    });
    expect(contour.instances[0].setupMaplibre).toHaveBeenCalledTimes(1);
    expect(contour.instances[0].setupMaplibre).toHaveBeenCalledWith(ml);
  });

  it("must run before addTopo and setContourUnits", async () => {
    const m = await load(false);
    expect(() => m.addTopo(fakeVectorStyle(), "light", "m")).toThrow("ensureTopoProtocols must run first");
    const map = new FakeMap({ style: fakeVectorStyle() });
    map.addSource(m.CONTOUR_SOURCE, { type: "vector", tiles: [] });
    expect(() => m.setContourUnits(map.asMap(), "ft")).toThrow("ensureTopoProtocols must run first");
  });
});

describe("addTopo", () => {
  const ids = (s: StyleSpecification) => s.layers.map((l) => l.id);

  for (const theme of ["light", "dark"] as const) {
    for (const units of ["m", "ft"] as const) {
      it(`${theme} / ${units}`, async () => {
        const m = await load();
        const input = fakeVectorStyle();
        const before = structuredClone(input);
        const out = m.addTopo(input, theme, units);

        // Input is not mutated.
        expect(input).toEqual(before);
        // Hillshade under water; contours above land cover, below buildings and roads.
        expect(ids(out)).toEqual([
          "background",
          "landcover",
          "topo-hillshade",
          "water",
          "topo-contours",
          "topo-contour-labels",
          "building",
          "road",
          "water-name",
          "place-label",
        ]);
        expect(out.glyphs).toBe(input.glyphs);
        expect(out.sources.openmaptiles).toEqual(input.sources.openmaptiles);
        expect(out.sources["topo-dem"]).toMatchObject({
          type: "raster-dem",
          tiles: ["dem-shared://{z}/{x}/{y}"],
          encoding: "terrarium",
          tileSize: 256,
          maxzoom: 12,
        });
        const multiplier = units === "ft" ? 3.28084 : 1;
        expect(out.sources[m.CONTOUR_SOURCE]).toEqual({
          type: "vector",
          tiles: [`dem-contour://{z}/{x}/{y}?m=${multiplier}`],
          maxzoom: 15,
        });
        const dem = contour.instances[0];
        const opts = (dem as unknown as { contourProtocolUrl: ReturnType<typeof vi.fn> }).contourProtocolUrl.mock
          .calls[0][0];
        expect(opts).toMatchObject({ multiplier, contourLayer: "contours", elevationKey: "ele", levelKey: "level" });
        expect(Object.keys(opts.thresholds)).toEqual(["10", "11", "12", "13", "14", "15"]);
        expect(opts.thresholds[10]).toEqual(units === "ft" ? [500, 2500] : [200, 1000]);

        const get = (id: string) => out.layers.find((l) => l.id === id) as LayerSpecification & {
          paint: Record<string, unknown>;
          layout?: Record<string, unknown>;
        };
        const hill = get("topo-hillshade");
        expect(hill).toMatchObject({ type: "hillshade", source: "topo-dem" });
        expect(hill.paint["hillshade-exaggeration"]).toBe(theme === "dark" ? 0.45 : 0.35);
        expect(hill.paint["hillshade-shadow-color"]).toBe(theme === "dark" ? "#000000" : "#473b2e");
        expect(get("topo-contours").paint["line-color"]).toBe(theme === "dark" ? "#8796a8" : "#9c7a54");
        const labels = get("topo-contour-labels");
        expect(labels.paint["text-color"]).toBe(theme === "dark" ? "#a9b6c6" : "#7d5f3e");
        expect(labels.layout?.["text-field"]).toEqual([
          "concat",
          ["number-format", ["get", "ele"], {}],
          units === "ft" ? " ft" : " m",
        ]);
      });
    }
  }

  it("appends the layers when the style has no water, building or road layers", async () => {
    const m = await load();
    const style: StyleSpecification = {
      version: 8,
      sources: {},
      layers: [{ id: "background", type: "background" }],
    };
    expect(ids(m.addTopo(style, "light", "m"))).toEqual([
      "background",
      "topo-hillshade",
      "topo-contours",
      "topo-contour-labels",
    ]);
  });
});

describe("setContourUnits", () => {
  it("does nothing without the contour source (other basemaps)", async () => {
    const m = await load(false);
    const map = new FakeMap({ style: fakeVectorStyle() });
    expect(() => m.setContourUnits(map.asMap(), "ft")).not.toThrow();
    expect(map.setLayoutProperty).not.toHaveBeenCalled();
  });

  it("swaps the contour tiles and label units in place", async () => {
    const m = await load();
    const map = new FakeMap({ style: m.addTopo(fakeVectorStyle(), "light", "m") });
    map.clearCalls();
    m.setContourUnits(map.asMap(), "ft");
    const source = map.getSource(m.CONTOUR_SOURCE)!;
    expect(source.setTiles).toHaveBeenCalledWith(["dem-contour://{z}/{x}/{y}?m=3.28084"]);
    expect(map.setLayoutProperty).toHaveBeenCalledWith("topo-contour-labels", "text-field", [
      "concat",
      ["number-format", ["get", "ele"], {}],
      " ft",
    ]);
    expect(map.callsOf("addSource")).toEqual([]);
    expect(map.callsOf("setStyle")).toEqual([]);
    // The old-unit tiles are reloaded once the map settles, not straight away.
    expect(map.refreshTiles).not.toHaveBeenCalled();
    map.fire("idle");
    expect(map.refreshTiles).toHaveBeenCalledExactlyOnceWith(m.CONTOUR_SOURCE);
    map.fire("idle");
    expect(map.refreshTiles).toHaveBeenCalledTimes(1);

    m.setContourUnits(map.asMap(), "m");
    expect(source.setTiles).toHaveBeenLastCalledWith(["dem-contour://{z}/{x}/{y}?m=1"]);
    expect(map.getLayoutProperty("topo-contour-labels", "text-field")).toEqual([
      "concat",
      ["number-format", ["get", "ele"], {}],
      " m",
    ]);
  });

  it("only swaps tiles when the label layer is missing", async () => {
    const m = await load();
    const map = new FakeMap({ style: fakeVectorStyle() });
    map.addSource(m.CONTOUR_SOURCE, { type: "vector", tiles: [] });
    m.setContourUnits(map.asMap(), "ft");
    expect(map.getSource(m.CONTOUR_SOURCE)!.setTiles).toHaveBeenCalledTimes(1);
    expect(map.setLayoutProperty).not.toHaveBeenCalled();
  });
});
