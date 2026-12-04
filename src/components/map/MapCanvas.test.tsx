import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import {
  FakeGeolocateControl,
  FakeMap,
  FakeNavigationControl,
  FakeScaleControl,
  maplibreFns,
  resetMaplibreFakes,
} from "../../../test/fakes/maplibre";
import { layerId } from "@/lib/scenarios";
import { protocol } from "@/lib/tiles";
import { useMapStore } from "@/state/store";
import { CONTOUR_SOURCE } from "./topo";
import MapCanvas from "./MapCanvas";

vi.mock("maplibre-gl", async () => (await import("../../../test/fakes/maplibre")).maplibreMock());
vi.mock("maplibre-contour", () => {
  class DemSource {
    sharedDemProtocolUrl = "dem-shared://{z}/{x}/{y}";
    setupMaplibre = vi.fn();
    contourProtocolUrl = vi.fn((o: { multiplier: number }) => `dem-contour://{z}/{x}/{y}?m=${o.multiplier}`);
  }
  return { default: { DemSource } };
});

const initial = useMapStore.getState();
const ALL_ON = { fldhazd: true, lowfld: true, uncertainty: true };

type Props = Parameters<typeof MapCanvas>[0];
function show(props: Partial<Props> = {}) {
  const all: Props = { slr: 100, storm: 1, ...props };
  const utils = render(<MapCanvas {...all} />);
  const map = FakeMap.instances.at(-1)!;
  const el = map.options.container as HTMLDivElement;
  return { ...utils, map, el, props: all, rerender: (p: Partial<Props>) => utils.rerender(<MapCanvas {...all} {...p} />) };
}

const hzSources = (map: FakeMap) => map.sourceIds().filter((id) => id.startsWith("hz-"));

/** The module-level protocol setup runs only once per page; capture it from the first map. */
let firstSetup: { worker: unknown[][]; protocols: unknown[][] };
beforeAll(() => {
  resetMaplibreFakes();
  render(<MapCanvas slr={0} storm={0} />).unmount();
  render(<MapCanvas slr={0} storm={0} />).unmount();
  firstSetup = { worker: [...maplibreFns.setWorkerUrl.mock.calls], protocols: [...maplibreFns.addProtocol.mock.calls] };
});

beforeEach(() => {
  resetMaplibreFakes();
  useMapStore.setState(
    { ...initial, basemap: "flat", theme: "light", themeMode: "light", units: "m", layers: ALL_ON, opacity: 0.75, view: { lon: -122, lat: 37.5, zoom: 10 } },
    true,
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MapCanvas", () => {
  it("points MapLibre at the copied worker and registers the protocols once", () => {
    expect(firstSetup.worker).toEqual([["/vendor/maplibre-gl-worker.mjs?v=0.0.0-fake"]]);
    expect(firstSetup.protocols[0]).toEqual(["pmtiles", protocol.tile]);
    // The topo DEM and contour protocols come from maplibre-contour's setupMaplibre, not addProtocol.
    expect(firstSetup.protocols).toHaveLength(1);
  });

  it("creates the map from the store's view, basemap and theme", () => {
    const { map, el } = show();
    expect(map.options).toMatchObject({
      container: el,
      style: "https://tiles.openfreemap.org/styles/positron",
      center: [-122, 37.5],
      zoom: 10,
      minZoom: 4,
      maxZoom: 18,
      dragRotate: false,
    });
    expect(map.options.transformStyle).toBeTypeOf("function");
    expect(map.touchZoomRotate.disableRotation).toHaveBeenCalledOnce();
  });

  it("the primary map gets scale and locate controls; the other only zoom", () => {
    const a = show({ primary: true }).map;
    const b = show().map;
    const kinds = (m: FakeMap) => m.controls.map((c) => [c.control?.constructor, c.position]);
    expect(kinds(a)).toEqual([
      [FakeNavigationControl, "bottom-right"],
      [FakeScaleControl, "bottom-right"],
      [FakeGeolocateControl, "bottom-right"],
    ]);
    expect(kinds(b)).toEqual([[FakeNavigationControl, "bottom-right"]]);
  });

  it("hands the map to onReady and hangs it off its container for the e2e tests", () => {
    const onReady = vi.fn();
    const { map, el } = show({ onReady });
    expect(onReady).toHaveBeenCalledExactlyOnceWith(map);
    expect(el.__map).toBe(map);
    expect(el.dataset.idle).toBeUndefined();
    map.fire("idle");
    map.fire("idle");
    expect(el.dataset.idle).toBe("2");
  });

  it("reports clicks to the latest onClickPoint", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { map, rerender } = show({ onClickPoint: first });
    map.fire("click", { lngLat: { lng: -121.5, lat: 36.9 } });
    expect(first).toHaveBeenCalledExactlyOnceWith({ lng: -121.5, lat: 36.9 });
    rerender({ onClickPoint: second });
    map.fire("click", { lngLat: { lng: -120, lat: 35 } });
    expect(second).toHaveBeenCalledExactlyOnceWith({ lng: -120, lat: 35 });
    expect(first).toHaveBeenCalledOnce();
  });

  it("ignores clicks without onClickPoint", () => {
    const { map } = show();
    expect(() => map.fire("click", { lngLat: { lng: 0, lat: 0 } })).not.toThrow();
  });

  it("only the primary map writes its view to the store", () => {
    const a = show({ primary: true }).map;
    const b = show().map;
    b.jumpTo({ center: [-118, 34], zoom: 7 });
    expect(useMapStore.getState().view).toEqual({ lon: -122, lat: 37.5, zoom: 10 });
    a.jumpTo({ center: [-119.5, 35.25], zoom: 8.5 });
    expect(useMapStore.getState().view).toEqual({ lon: -119.5, lat: 35.25, zoom: 8.5 });
  });

  it("adds the scenario's hazard layers, and again after every style load", () => {
    const { map } = show({ slr: 50, storm: 20 });
    const expected = ["fldhazd", "lowfld", "maxinun", "mininun"].map((p) => `hz-${layerId(p as "fldhazd", 50, 20)}`).sort();
    expect(hzSources(map).sort()).toEqual(expected);
    // A new style (basemap swap) drops them; style.load puts them back.
    map.setStyle("https://example.test/other");
    expect(hzSources(map)).toEqual([]);
    map.loadStyle();
    expect(hzSources(map).sort()).toEqual(expected);
  });

  it("uses the latest settings on style.load", () => {
    const { map, rerender } = show({ slr: 50, storm: 20 });
    map.styleLoaded = false;
    rerender({ slr: 200, storm: 100 });
    map.setStyle("https://example.test/other");
    map.loadStyle();
    expect(hzSources(map)).toContain(`hz-${layerId("fldhazd", 200, 100)}`);
    expect(hzSources(map)).not.toContain(`hz-${layerId("fldhazd", 50, 20)}`);
  });

  describe("scenario and layer changes", () => {
    it("apply at once when the style is loaded", () => {
      const { map, rerender } = show({ slr: 50, storm: 20 });
      rerender({ slr: 75, storm: 0 });
      expect(hzSources(map)).toContain(`hz-${layerId("fldhazd", 75, 0)}`);
      act(() => useMapStore.setState({ opacity: 0.5 }));
      expect(map.getPaintProperty(`hz-${layerId("fldhazd", 75, 0)}-fill`, "fill-opacity")).toBeCloseTo(0.7 * 0.5);
      act(() => useMapStore.setState({ layers: { ...ALL_ON, lowfld: false } }));
      expect(map.getLayoutProperty(`hz-${layerId("lowfld", 75, 0)}-fill`, "visibility")).toBe("none");
    });

    it("wait for the next idle while the style is still loading", () => {
      const { map, rerender } = show({ slr: 50, storm: 20 });
      map.styleLoaded = false;
      rerender({ slr: 500, storm: 100 });
      expect(hzSources(map)).not.toContain(`hz-${layerId("fldhazd", 500, 100)}`);
      map.styleLoaded = true;
      map.fire("idle");
      expect(hzSources(map)).toContain(`hz-${layerId("fldhazd", 500, 100)}`);
      expect(hzSources(map)).not.toContain(`hz-${layerId("fldhazd", 50, 20)}`);
    });
  });

  describe("basemap and theme", () => {
    it("reload the style when the rendered style changes", () => {
      const { map } = show();
      act(() => useMapStore.setState({ theme: "dark" }));
      expect(map.setStyle).toHaveBeenLastCalledWith("https://tiles.openfreemap.org/styles/dark", {
        diff: false,
        transformStyle: expect.any(Function),
      });
      act(() => useMapStore.setState({ basemap: "satellite" }));
      expect(map.setStyle).toHaveBeenCalledTimes(2);
      expect(map.callsOf("setStyle").at(-1)![0]).toMatchObject({ layers: [{ id: "imagery" }, { id: "reference-labels" }] });
    });

    it("leave the style alone when nothing visible changes (satellite ignores the theme)", () => {
      useMapStore.setState({ basemap: "satellite" });
      const { map } = show();
      act(() => useMapStore.setState({ theme: "dark" }));
      act(() => useMapStore.setState({ opacity: 0.5 }));
      expect(map.setStyle).not.toHaveBeenCalled();
    });

    it("pass the current units to the topo transform", () => {
      useMapStore.setState({ basemap: "topo" });
      const { map } = show();
      act(() => useMapStore.setState({ units: "ft" }));
      act(() => useMapStore.setState({ theme: "dark" }));
      const transform = (map.callsOf("setStyle").at(-1)![1] as { transformStyle: unknown }).transformStyle as (p: unknown, n: unknown) => { sources: Record<string, { tiles?: string[] }> };
      const next = transform(undefined, { version: 8, sources: {}, layers: [] });
      expect(next.sources[CONTOUR_SOURCE].tiles).toEqual(["dem-contour://{z}/{x}/{y}?m=3.28084"]);
    });
  });

  describe("units", () => {
    const withContours = (map: FakeMap) => {
      map.addSource(CONTOUR_SOURCE, { type: "vector", tiles: [] });
      return map.getSource(CONTOUR_SOURCE)!;
    };

    it("switch the contour tiles at once when the style is loaded", () => {
      const { map } = show();
      const src = withContours(map);
      act(() => useMapStore.setState({ units: "ft" }));
      expect(src.setTiles).toHaveBeenCalledExactlyOnceWith(["dem-contour://{z}/{x}/{y}?m=3.28084"]);
    });

    it("switch them on the next idle while the style is loading", () => {
      const { map } = show();
      const src = withContours(map);
      map.styleLoaded = false;
      act(() => useMapStore.setState({ units: "ft" }));
      expect(src.setTiles).not.toHaveBeenCalled();
      map.fire("idle");
      expect(src.setTiles).toHaveBeenCalledExactlyOnceWith(["dem-contour://{z}/{x}/{y}?m=3.28084"]);
    });
  });

  it("removes the map on unmount", () => {
    const { map, unmount } = show({ primary: true });
    unmount();
    expect(map.removed).toBe(true);
    expect(map.remove).toHaveBeenCalledOnce();
  });

  it("passes className and style to its wrapper", () => {
    const { container } = render(<MapCanvas slr={0} storm={0} className="absolute inset-0" style={{ clipPath: "inset(0 0 0 50%)" }} />);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper).toHaveClass("absolute", "inset-0");
    expect(wrapper.style.clipPath).toBe("inset(0 0 0 50%)");
  });
});
