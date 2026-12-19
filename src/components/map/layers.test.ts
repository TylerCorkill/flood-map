import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StyleSpecification } from "maplibre-gl";
import { FakeMap, fakeVectorStyle, maplibreMock, resetMaplibreFakes } from "../../../test/fakes/maplibre";
import { layerId, type ProductKey } from "@/lib/scenarios";
import type { Basemap, Theme } from "@/state/store";
import {
  BASEMAPS,
  PRODUCT_STYLE,
  basemapKey,
  basemapStyle,
  basemapTransform,
  hazardFillLayerIds,
  syncHazardLayers,
  tileUrl,
  type HazardSettings,
} from "./layers";
import { addTopo, ensureTopoProtocols } from "./topo";

vi.mock("maplibre-contour", () => {
  class DemSource {
    sharedDemProtocolUrl = "dem-shared://{z}/{x}/{y}";
    setupMaplibre = vi.fn();
    contourProtocolUrl = vi.fn((o: unknown) => `dem-contour://{z}/{x}/{y}?${JSON.stringify(o)}`);
  }
  return { default: { DemSource } };
});

const ORIGIN = "http://localhost:4321";

beforeEach(() => {
  resetMaplibreFakes();
  vi.stubGlobal("window", { location: { origin: ORIGIN } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ALL_ON = { fldhazd: true, lowfld: true, uncertainty: true };
const settings = (o: Partial<HazardSettings> = {}): HazardSettings => ({
  slr: 100,
  storm: 1,
  layers: ALL_ON,
  opacity: 0.75,
  ...o,
});

/** Draw order bottom → top, as layers.ts keeps it. */
const ORDER: ProductKey[] = ["maxinun", "lowfld", "fldhazd", "mininun"];
const src = (p: ProductKey, s = settings()) => `hz-${layerId(p, s.slr, s.storm)}`;
const hazardIds = (m: FakeMap) => m.layerIds().filter((id) => id.startsWith("hz-"));
const mutations = (m: FakeMap) =>
  m.calls.filter(([name]) => ["addSource", "addLayer", "removeLayer", "removeSource"].includes(name));

describe("tileUrl", () => {
  it("defaults to /tiles on the page origin", async () => {
    vi.stubEnv("PUBLIC_TILES_URL", undefined);
    vi.resetModules();
    const m = await import("./layers");
    expect(m.TILES_BASE).toBe("/tiles");
    expect(m.tileUrl("fldhazd_slr100_w001")).toBe(`${ORIGIN}/tiles/fldhazd_slr100_w001.pmtiles`);
  });

  it("prefixes a relative PUBLIC_TILES_URL with the page origin", async () => {
    vi.stubEnv("PUBLIC_TILES_URL", "/data/tiles");
    vi.resetModules();
    const m = await import("./layers");
    expect(m.tileUrl("x")).toBe(`${ORIGIN}/data/tiles/x.pmtiles`);
  });

  it("uses an absolute PUBLIC_TILES_URL as is", async () => {
    vi.stubEnv("PUBLIC_TILES_URL", "https://cdn.example.com/tiles");
    vi.resetModules();
    const m = await import("./layers");
    expect(m.tileUrl("x")).toBe("https://cdn.example.com/tiles/x.pmtiles");
  });

  it("is what the hazard sources point at", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    const id = layerId("fldhazd", 100, 1);
    expect(map.getSource(`hz-${id}`)?.url).toBe(`pmtiles://${tileUrl(id)}`);
  });
});

describe("basemaps", () => {
  const bms = Object.keys(BASEMAPS) as Basemap[];
  const themes: Theme[] = ["light", "dark"];

  it("lists the three basemaps with labels", () => {
    expect(bms).toEqual(["flat", "topo", "satellite"]);
    for (const b of bms) expect(BASEMAPS[b].label).toBeTruthy();
  });

  it("basemapStyle picks the light or dark vector style; satellite ignores the theme", () => {
    expect(basemapStyle("flat", "light")).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(basemapStyle("topo", "light")).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(basemapStyle("flat", "dark")).toBe("https://tiles.openfreemap.org/styles/dark");
    expect(basemapStyle("topo", "dark")).toBe("https://tiles.openfreemap.org/styles/dark");
    const sat = basemapStyle("satellite", "light") as StyleSpecification;
    expect(basemapStyle("satellite", "dark")).toBe(sat);
    expect(sat.layers.map((l) => l.id)).toEqual(["imagery", "reference-labels"]);
    expect(Object.keys(sat.sources)).toEqual(["imagery", "reference"]);
  });

  it("basemapKey changes only when the rendered style must", () => {
    expect(basemapKey("satellite", "light")).toBe("satellite");
    expect(basemapKey("satellite", "dark")).toBe("satellite");
    expect(basemapKey("flat", "light")).toBe("flat-light");
    expect(basemapKey("flat", "dark")).toBe("flat-dark");
    expect(basemapKey("topo", "light")).toBe("topo-light");
    expect(basemapKey("topo", "dark")).toBe("topo-dark");
  });

  describe("basemapTransform", () => {
    beforeAll(() => ensureTopoProtocols({ addProtocol: vi.fn() } as never));

    for (const bm of bms) {
      for (const theme of themes) {
        for (const units of ["m", "ft"] as const) {
          it(`${bm} / ${theme} / ${units}`, () => {
            const next = fakeVectorStyle();
            const out = basemapTransform(bm, theme, units)(undefined, next);
            if (bm === "topo") {
              expect(out).toEqual(addTopo(next, theme, units));
              expect(out.sources).toHaveProperty("topo-dem");
            } else {
              expect(out).toBe(next);
            }
          });
        }
      }
    }
  });
});

describe("syncHazardLayers", () => {
  it("does nothing before a style exists", () => {
    const map = new FakeMap({ styleLoaded: false });
    syncHazardLayers(map.asMap(), settings());
    expect(mutations(map)).toEqual([]);
  });

  it("runs when a style is set but still loading", () => {
    const map = new FakeMap({ style: fakeVectorStyle(), styleLoaded: false });
    syncHazardLayers(map.asMap(), settings());
    expect(hazardIds(map)).toHaveLength(8);
  });

  it("adds one source and a fill + line layer per product, below the first label layer, in draw order", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());

    expect(map.sourceIds().filter((id) => id.startsWith("hz-"))).toEqual(ORDER.map((p) => src(p)));
    for (const p of ORDER) {
      expect(map.getSource(src(p))).toMatchObject({ type: "vector" });
    }
    const expected = ORDER.flatMap((p) => [`${src(p)}-fill`, `${src(p)}-line`]);
    expect(hazardIds(map)).toEqual(expected);
    // Everything sits just below the first symbol layer, above the basemap's roads.
    const ids = map.layerIds();
    expect(ids.slice(ids.indexOf("road") + 1, ids.indexOf("water-name"))).toEqual(expected);
    for (const [, before] of map.callsOf("addLayer")) expect(before).toBe("water-name");
  });

  it("styles each product from PRODUCT_STYLE and the opacity", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings({ opacity: 0.5 }));
    for (const p of ORDER) {
      const st = PRODUCT_STYLE[p];
      const fill = map.getLayer(`${src(p)}-fill`);
      const line = map.getLayer(`${src(p)}-line`) as { paint: Record<string, unknown> };
      const scenario = layerId(p, 100, 1);
      expect(fill).toMatchObject({
        type: "fill",
        source: src(p),
        "source-layer": "hazard",
        metadata: { product: p, scenario },
        paint: { "fill-color": st.fill, "fill-opacity": st.fillOpacity * 0.5 },
      });
      expect(line).toMatchObject({
        type: "line",
        source: src(p),
        "source-layer": "hazard",
        minzoom: p === "mininun" ? 0 : 11,
        metadata: { product: p, scenario },
        paint: { "line-color": st.line, "line-opacity": 0.65 },
      });
      if (st.dash) expect(line.paint["line-dasharray"]).toEqual(st.dash);
      else expect(line.paint).not.toHaveProperty("line-dasharray");
    }
  });

  it("caps the outline opacity at 1", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings({ opacity: 0.95 }));
    expect(map.getPaintProperty(`${src("fldhazd")}-line`, "line-opacity")).toBe(1);
    syncHazardLayers(map.asMap(), settings({ opacity: 0.9 }));
    expect(map.getPaintProperty(`${src("fldhazd")}-line`, "line-opacity")).toBe(1);
  });

  it("is idempotent: a second run adds and removes nothing", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    const layersBefore = map.layerIds();
    const sourcesBefore = map.sourceIds();
    map.clearCalls();

    syncHazardLayers(map.asMap(), settings());
    expect(mutations(map)).toEqual([]);
    expect(map.layerIds()).toEqual(layersBefore);
    expect(map.sourceIds()).toEqual(sourcesBefore);
    // It only re-asserts visibility and opacity.
    expect(map.setLayoutProperty).toHaveBeenCalledWith(`${src("fldhazd")}-fill`, "visibility", "visible");
    expect(map.setPaintProperty).toHaveBeenCalledWith(`${src("fldhazd")}-fill`, "fill-opacity", 0.7 * 0.75);
  });

  it("goes below reference-labels on satellite", () => {
    const map = new FakeMap({ style: basemapStyle("satellite", "light") });
    syncHazardLayers(map.asMap(), settings());
    const ids = map.layerIds();
    expect(ids[0]).toBe("imagery");
    expect(ids.at(-1)).toBe("reference-labels");
    for (const [, before] of map.callsOf("addLayer")) expect(before).toBe("reference-labels");
  });

  it("prefers reference-labels over an earlier symbol layer", () => {
    const style = fakeVectorStyle();
    style.layers.push({ id: "reference-labels", type: "background" });
    const map = new FakeMap({ style });
    syncHazardLayers(map.asMap(), settings());
    for (const [, before] of map.callsOf("addLayer")) expect(before).toBe("reference-labels");
  });

  it("goes on top when the style has no label layer", () => {
    const map = new FakeMap({ style: fakeVectorStyle({ labels: false }) });
    syncHazardLayers(map.asMap(), settings());
    for (const [, before] of map.callsOf("addLayer")) expect(before).toBeUndefined();
    expect(map.layerIds().at(-1)).toBe(`${src("mininun")}-line`);
  });

  it("goes on top if the style has no layers list when labels are looked up", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    vi.mocked(map.getStyle).mockReturnValueOnce(undefined as never);
    syncHazardLayers(map.asMap(), settings());
    for (const [, before] of map.callsOf("addLayer")) expect(before).toBeUndefined();
  });

  it("on a scenario change adds the new sources and removes the stale ones (layers first)", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    const a = settings();
    const b = settings({ slr: 50, storm: 20 });
    syncHazardLayers(map.asMap(), a);
    map.clearCalls();

    syncHazardLayers(map.asMap(), b);
    expect(map.sourceIds().filter((id) => id.startsWith("hz-"))).toEqual(ORDER.map((p) => src(p, b)));
    expect(hazardIds(map)).toEqual(ORDER.flatMap((p) => [`${src(p, b)}-fill`, `${src(p, b)}-line`]));
    expect(map.callsOf("addSource").map(([id]) => id)).toEqual(ORDER.map((p) => src(p, b)));
    expect(map.callsOf("removeSource").map(([id]) => id).sort()).toEqual(ORDER.map((p) => src(p, a)).sort());
    expect(map.callsOf("removeLayer")).toHaveLength(8);
    const lastRemoveLayer = map.calls.map(([n]) => n).lastIndexOf("removeLayer");
    const firstRemoveSource = map.calls.map(([n]) => n).indexOf("removeSource");
    expect(lastRemoveLayer).toBeLessThan(firstRemoveSource);
    // New layers still go below the labels.
    expect(map.layerIds().at(-2)).toBe("water-name");
  });

  it("leaves non-hazard layers and sources alone, and hz- layers without a source", () => {
    const style = fakeVectorStyle();
    style.layers.unshift({ id: "hz-background", type: "background" });
    const map = new FakeMap({ style });
    syncHazardLayers(map.asMap(), settings());
    syncHazardLayers(map.asMap(), settings({ slr: 0, storm: 0 }));
    expect(map.layerIds()).toContain("hz-background");
    expect(map.layerIds()).toContain("road");
    expect(map.sourceIds()).toContain("openmaptiles");
  });

  it("toggling a product off only hides its layers and keeps the source", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    map.clearCalls();

    syncHazardLayers(map.asMap(), settings({ layers: { ...ALL_ON, fldhazd: false } }));
    expect(mutations(map)).toEqual([]);
    expect(map.getLayoutProperty(`${src("fldhazd")}-fill`, "visibility")).toBe("none");
    expect(map.getLayoutProperty(`${src("fldhazd")}-line`, "visibility")).toBe("none");
    expect(map.getLayoutProperty(`${src("lowfld")}-fill`, "visibility")).toBe("visible");
    expect(map.getSource(src("fldhazd"))).toBeDefined();

    syncHazardLayers(map.asMap(), settings({ layers: { ...ALL_ON, lowfld: false } }));
    expect(map.getLayoutProperty(`${src("fldhazd")}-fill`, "visibility")).toBe("visible");
    expect(map.getLayoutProperty(`${src("lowfld")}-line`, "visibility")).toBe("none");
  });

  it("the uncertainty toggle covers both maxinun and mininun", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    syncHazardLayers(map.asMap(), settings({ layers: { ...ALL_ON, uncertainty: false } }));
    for (const p of ["maxinun", "mininun"] as const) {
      expect(map.getLayoutProperty(`${src(p)}-fill`, "visibility")).toBe("none");
      expect(map.getLayoutProperty(`${src(p)}-line`, "visibility")).toBe("none");
    }
  });

  it("does not add a hidden product, and adds it when turned on", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    const off = { fldhazd: false, lowfld: false, uncertainty: false };
    syncHazardLayers(map.asMap(), settings({ layers: off }));
    expect(mutations(map)).toEqual([]);
    expect(map.setLayoutProperty).not.toHaveBeenCalled();

    syncHazardLayers(map.asMap(), settings({ layers: { ...off, lowfld: true } }));
    expect(hazardIds(map)).toEqual([`${src("lowfld")}-fill`, `${src("lowfld")}-line`]);
  });

  it("re-adds layers when the source survived but its layers did not", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    map.removeLayer(`${src("fldhazd")}-fill`);
    map.removeLayer(`${src("fldhazd")}-line`);
    map.clearCalls();
    syncHazardLayers(map.asMap(), settings());
    expect(map.callsOf("addSource")).toEqual([]);
    expect(map.callsOf("addLayer").map(([l]) => (l as { id: string }).id)).toEqual([
      `${src("fldhazd")}-fill`,
      `${src("fldhazd")}-line`,
    ]);
  });

  it("opacity changes only touch paint", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    map.clearCalls();
    syncHazardLayers(map.asMap(), settings({ opacity: 0.3 }));
    expect(mutations(map)).toEqual([]);
    for (const p of ORDER) {
      expect(map.getPaintProperty(`${src(p)}-fill`, "fill-opacity")).toBeCloseTo(PRODUCT_STYLE[p].fillOpacity * 0.3);
      expect(map.getPaintProperty(`${src(p)}-line`, "line-opacity")).toBeCloseTo(0.45);
    }
  });

  it("rebuilds after a basemap change wipes the style", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    syncHazardLayers(map.asMap(), settings());
    map.loadStyle(basemapStyle("satellite", "dark"));
    syncHazardLayers(map.asMap(), settings());
    expect(hazardIds(map)).toHaveLength(8);
    expect(map.layerIds().at(-1)).toBe("reference-labels");
  });
});

describe("hazardFillLayerIds", () => {
  it("lists the hz- fill layers only", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    expect(hazardFillLayerIds(map.asMap())).toEqual([]);
    syncHazardLayers(map.asMap(), settings());
    expect(hazardFillLayerIds(map.asMap())).toEqual(ORDER.map((p) => `${src(p)}-fill`));
  });

  it("is empty before a style exists", () => {
    expect(hazardFillLayerIds(new FakeMap().asMap())).toEqual([]);
  });
});

describe("fake map module", () => {
  it("exposes the maplibre-gl surface the app uses", () => {
    const mod = maplibreMock();
    expect(mod.default.Map).toBe(FakeMap);
    expect(new mod.Map({}).asMap()).toBeInstanceOf(FakeMap);
    expect(FakeMap.instances).toHaveLength(1);
  });
});
