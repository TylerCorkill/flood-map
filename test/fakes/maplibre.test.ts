import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMap, FakeMarker, fakeVectorStyle, maplibreFns, maplibreMock, resetMaplibreFakes } from "./maplibre";

beforeEach(() => resetMaplibreFakes());

describe("FakeMap", () => {
  it("records instances, options and calls", () => {
    const map = new FakeMap({ style: "https://example.test/style", center: [-122, 37], zoom: 9 });
    expect(FakeMap.instances).toEqual([map]);
    expect(map.getCenter()).toMatchObject({ lng: -122, lat: 37 });
    expect(map.getZoom()).toBe(9);
    expect(map.layerIds()).toEqual(fakeVectorStyle().layers.map((l) => l.id));
    expect(map.getCenter).toHaveBeenCalledTimes(1);
    expect(map.calls).toEqual([["getCenter"], ["getZoom"]]);
    resetMaplibreFakes();
    expect(FakeMap.instances).toEqual([]);
  });

  it("inserts layers before beforeId and enforces MapLibre's rules", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    map.addSource("s", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "a", type: "fill", source: "s" }, "water-name");
    expect(map.layerIds().slice(-3)).toEqual(["a", "water-name", "place-label"]);
    expect(() => map.addLayer({ id: "a", type: "fill", source: "s" })).toThrow(/already exists/);
    expect(() => map.addLayer({ id: "b", type: "fill", source: "s" }, "nope")).toThrow(/beforeId/);
    expect(() => map.addLayer({ id: "c", type: "fill", source: "missing" })).toThrow(/missing source/);
    expect(() => map.addSource("s", { type: "vector" })).toThrow(/already exists/);
    expect(() => map.removeSource("s")).toThrow(/used by layer/);
    map.moveLayer("a");
    expect(map.layerIds().at(-1)).toBe("a");
    map.setPaintProperty("a", "fill-color", "red");
    map.setLayoutProperty("a", "visibility", "none");
    expect(map.getPaintProperty("a", "fill-color")).toBe("red");
    expect(map.getLayoutProperty("a", "visibility")).toBe("none");
    map.removeLayer("a");
    map.removeSource("s");
    expect(() => map.removeLayer("a")).toThrow(/no layer/);
    expect(() => map.setPaintProperty("a", "x", 1)).toThrow(/no layer/);
    expect(map.getSource("s")).toBeUndefined();
  });

  it("getStyle returns a copy", () => {
    const map = new FakeMap({ style: fakeVectorStyle() });
    map.getStyle().layers.length = 0;
    expect(map.layerIds().length).toBeGreaterThan(0);
    expect(new FakeMap().getStyle()).toBeUndefined();
  });

  it("fires events with on/once/off and loadStyle", () => {
    const map = new FakeMap({ style: "x" });
    const on = vi.fn();
    const once = vi.fn();
    map.on("style.load", on);
    map.once("style.load", once);
    map.setStyle({ version: 8, sources: {}, layers: [] });
    expect(map.isStyleLoaded()).toBe(false);
    map.loadStyle();
    map.loadStyle();
    expect(on).toHaveBeenCalledTimes(2);
    expect(once).toHaveBeenCalledTimes(1);
    expect(on.mock.calls[0][0]).toMatchObject({ type: "style.load", target: map });
    map.off("style.load", on);
    map.fire("style.load");
    expect(on).toHaveBeenCalledTimes(2);
    expect(map.isStyleLoaded()).toBe(true);
  });

  it("applies transformStyle only when asked", () => {
    const transformStyle = vi.fn((_prev: unknown, next: { layers: unknown[] }) => ({ ...next, layers: [] }));
    const plain = new FakeMap({ style: "x", transformStyle: transformStyle as never });
    expect(plain.layerIds()).not.toEqual([]);
    const applied = new FakeMap({ style: "x", transformStyle: transformStyle as never, applyTransform: true });
    expect(applied.layerIds()).toEqual([]);
    applied.setStyle("y", { transformStyle: transformStyle as never });
    expect(transformStyle).toHaveBeenCalledTimes(2);
  });

  it("moves the camera and fires move events", () => {
    const map = new FakeMap({ center: { lon: 1, lat: 2 } });
    const moveend = vi.fn();
    map.on("moveend", moveend);
    map.jumpTo({ center: { lng: 3, lat: 4 }, zoom: 5, bearing: 6, pitch: 7 });
    expect([map.getCenter().toArray(), map.getZoom(), map.getBearing(), map.getPitch()]).toEqual([[3, 4], 5, 6, 7]);
    map.fitBounds([0, 0, 10, 20], { maxZoom: 15 });
    expect(map.getCenter().toArray()).toEqual([5, 10]);
    expect(map.getZoom()).toBe(15);
    map.flyTo({ center: [8, 9] });
    expect(moveend).toHaveBeenCalledTimes(3);
    expect(map.unproject(map.project([8, 9]) as { x: number; y: number }).toArray()).toEqual([8, 9]);
  });

  it("tracks controls, markers and removal", () => {
    const ml = maplibreMock();
    const map = new ml.Map({});
    const nav = new ml.NavigationControl({ showCompass: false });
    map.addControl(nav, "bottom-right");
    expect(map.controls).toEqual([{ control: nav, position: "bottom-right" }]);
    expect(map.hasControl(nav)).toBe(true);
    map.touchZoomRotate.disableRotation();
    const marker = new ml.Marker({ element: "el" }).setLngLat([1, 2]).addTo(map);
    expect(FakeMarker.instances).toEqual([marker]);
    expect(map.markers).toEqual([marker]);
    marker.remove();
    expect(map.markers).toEqual([]);
    map.remove();
    expect(map.removed).toBe(true);
    ml.setWorkerUrl("/w.mjs");
    expect(maplibreFns.setWorkerUrl).toHaveBeenCalledWith("/w.mjs");
    expect(ml.default.getVersion()).toBe("0.0.0-fake");
  });
});
