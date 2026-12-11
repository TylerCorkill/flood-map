/**
 * A fake MapLibre GL for unit and component tests. No WebGL, no network, no workers.
 *
 * Pure helpers (src/components/map/layers.ts, topo.ts): build a map and pass it on.
 *
 *   const map = new FakeMap({ style: fakeVectorStyle() });
 *   syncHazardLayers(map.asMap(), settings);
 *   expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: "hz-…-fill" }), "place-label");
 *   map.layerIds(); // current layer order, bottom → top
 *
 * Components (MapCanvas.tsx, FloodMap.tsx): mock the module, then reach the maps the
 * component created through `FakeMap.instances`.
 *
 *   vi.mock("maplibre-gl", async () => (await import("../../../test/fakes/maplibre")).maplibreMock());
 *   beforeEach(() => resetMaplibreFakes());
 *   const [map] = FakeMap.instances;
 *   map.loadStyle();                           // swap in the style and fire "style.load"
 *   map.fire("click", { lngLat: { lng: -122, lat: 37 } });
 *   map.jumpTo({ center: [-122, 37], zoom: 10 }); // fires move + moveend
 *
 * Every public method is a `vi.fn` spy (assert with `toHaveBeenCalledWith`), and every call
 * is also logged in order in `map.calls` as `[method, ...args]`.
 *
 * The fake keeps a live style ({ sources, layers }) that the mutators really change, so ordering
 * (`addLayer`'s `beforeId`) and removal can be checked. Like MapLibre it throws on duplicate ids,
 * on an unknown `beforeId`, on removing a missing layer or source, and on removing a source
 * that a layer still uses. `getStyle()` returns a copy, as MapLibre's serialized style is.
 *
 * Style loading: a style object passed to the constructor or `setStyle` is used as is; a URL
 * (string) gives `fakeVectorStyle()`. `transformStyle` is recorded but not applied unless
 * `applyTransform: true` is passed in the constructor options (topo's transform needs
 * `ensureTopoProtocols` first). The constructor and `setStyle` do NOT fire "style.load";
 * call `map.loadStyle()` to do that, as MapLibre would after fetching the style.
 */
import { vi } from "vitest";
import type { LayerSpecification, Map as MLMap, SourceSpecification, StyleSpecification } from "maplibre-gl";

type Handler = (e: Record<string, unknown>) => void;
type LngLatLike = [number, number] | { lng: number; lat: number } | { lon: number; lat: number };
export type FakeLngLat = { lng: number; lat: number; toArray(): [number, number] };
type CameraOptions = { center?: LngLatLike; zoom?: number; bearing?: number; pitch?: number };
type FakeStyle = StyleSpecification;
export type FakeSource = Record<string, unknown> & {
  id: string;
  setTiles: ReturnType<typeof vi.fn>;
  setUrl: ReturnType<typeof vi.fn>;
  setData: ReturnType<typeof vi.fn>;
};

export type FakeMapOptions = Record<string, unknown> & {
  style?: string | StyleSpecification;
  center?: LngLatLike;
  zoom?: number;
  bearing?: number;
  pitch?: number;
  transformStyle?: (prev: StyleSpecification | undefined, next: StyleSpecification) => StyleSpecification;
  /** Fake-only: run `transformStyle` when a style is set. Off by default. */
  applyTransform?: boolean;
  /** Fake-only: what `isStyleLoaded()` returns at first. Default true. */
  styleLoaded?: boolean;
};

const lngLat = (lng: number, lat: number): FakeLngLat => ({ lng, lat, toArray: () => [lng, lat] });

function toLngLat(c: LngLatLike): FakeLngLat {
  if (Array.isArray(c)) return lngLat(c[0], c[1]);
  return lngLat("lng" in c ? c.lng : c.lon, c.lat);
}

/** An OpenFreeMap-like vector style: background, water, land cover, buildings, roads, then labels. */
export function fakeVectorStyle(opts: { labels?: boolean } = {}): StyleSpecification {
  const { labels = true } = opts;
  const layers: LayerSpecification[] = [
    { id: "background", type: "background", paint: { "background-color": "#fff" } },
    { id: "landcover", type: "fill", source: "openmaptiles", "source-layer": "landcover" },
    { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water" },
    { id: "building", type: "fill", source: "openmaptiles", "source-layer": "building" },
    { id: "road", type: "line", source: "openmaptiles", "source-layer": "transportation" },
  ];
  if (labels) {
    layers.push(
      { id: "water-name", type: "symbol", source: "openmaptiles", "source-layer": "water_name" },
      { id: "place-label", type: "symbol", source: "openmaptiles", "source-layer": "place" },
    );
  }
  return {
    version: 8,
    glyphs: "https://example.test/fonts/{fontstack}/{range}.pbf",
    sources: { openmaptiles: { type: "vector", url: "https://example.test/planet" } },
    layers,
  };
}

const clone = <T>(v: T): T => structuredClone(v);

const SPIED = [
  "addSource",
  "removeSource",
  "getSource",
  "addLayer",
  "removeLayer",
  "getLayer",
  "moveLayer",
  "setPaintProperty",
  "getPaintProperty",
  "setLayoutProperty",
  "getLayoutProperty",
  "setFilter",
  "getStyle",
  "setStyle",
  "isStyleLoaded",
  "loaded",
  "on",
  "off",
  "once",
  "getCenter",
  "getZoom",
  "getBearing",
  "getPitch",
  "jumpTo",
  "flyTo",
  "easeTo",
  "fitBounds",
  "addControl",
  "removeControl",
  "hasControl",
  "remove",
  "resize",
  "project",
  "unproject",
  "getContainer",
  "getCanvas",
  "queryRenderedFeatures",
  "triggerRepaint",
  "refreshTiles",
] as const;

export class FakeMap {
  /** Every map constructed since the last `resetMaplibreFakes()`, in order. */
  static instances: FakeMap[] = [];

  readonly options: FakeMapOptions;
  /** Every call to a public method, in order: [method, ...args]. */
  readonly calls: [string, ...unknown[]][] = [];
  /** The live style; `undefined` mimics a map whose style has not been set. */
  style: FakeStyle | undefined;
  styleLoaded: boolean;
  center: FakeLngLat;
  zoom: number;
  bearing: number;
  pitch: number;
  removed = false;
  readonly controls: { control: unknown; position?: string }[] = [];
  readonly markers: FakeMarker[] = [];
  readonly touchZoomRotate = { disableRotation: vi.fn(), enableRotation: vi.fn() };
  readonly dragRotate = { disable: vi.fn(), enable: vi.fn() };
  readonly scrollZoom = { disable: vi.fn(), enable: vi.fn() };
  private readonly handlers = new Map<string, { fn: Handler; layer?: string; once: boolean }[]>();
  private readonly sourceObjects = new Map<string, FakeSource>();
  private readonly canvas: unknown;

  constructor(options: FakeMapOptions = {}) {
    this.options = options;
    this.styleLoaded = options.styleLoaded ?? true;
    this.center = toLngLat(options.center ?? [0, 0]);
    this.zoom = options.zoom ?? 0;
    this.bearing = options.bearing ?? 0;
    this.pitch = options.pitch ?? 0;
    this.canvas =
      typeof document !== "undefined" ? document.createElement("canvas") : { style: {}, addEventListener() {} };
    this.style = options.style === undefined ? undefined : this.resolveStyle(options.style, options.transformStyle);
    for (const name of SPIED) {
      const original = (this as unknown as Record<string, (...a: unknown[]) => unknown>)[name].bind(this);
      (this as unknown as Record<string, unknown>)[name] = vi.fn((...args: unknown[]) => {
        this.calls.push([name, ...args]);
        return original(...args);
      });
    }
    FakeMap.instances.push(this);
  }

  /** This fake typed as a MapLibre map, for passing to app code. */
  asMap(): MLMap {
    return this as unknown as MLMap;
  }

  /** Calls to one method, in order (just the args). */
  callsOf(name: string): unknown[][] {
    return this.calls.filter(([m]) => m === name).map(([, ...args]) => args);
  }

  /** Clear the call log and every spy's history (the style is kept). */
  clearCalls() {
    this.calls.length = 0;
    for (const name of SPIED) (this as unknown as Record<string, ReturnType<typeof vi.fn>>)[name].mockClear();
  }

  /** Current layer ids, bottom → top. */
  layerIds(): string[] {
    return this.style?.layers.map((l) => l.id) ?? [];
  }

  /** Current source ids. */
  sourceIds(): string[] {
    return Object.keys(this.style?.sources ?? {});
  }

  private resolveStyle(style: string | StyleSpecification, transform?: FakeMapOptions["transformStyle"]): FakeStyle {
    const next = typeof style === "string" ? fakeVectorStyle() : clone(style);
    return this.options.applyTransform && transform ? transform(this.style, next) : next;
  }

  /** Fake-only: finish loading a style (optionally a new one) and fire "style.load". */
  loadStyle(style?: string | StyleSpecification) {
    if (style !== undefined) this.style = this.resolveStyle(style, this.options.transformStyle);
    if (!this.style) this.style = fakeVectorStyle();
    this.styleLoaded = true;
    this.fire("style.load");
    this.fire("load");
  }

  // ---- Events ----

  /** Fake-only: call the handlers for `type` (layer-scoped ones too) with `{ type, target, ...payload }`. */
  fire(type: string, payload: Record<string, unknown> = {}) {
    const list = this.handlers.get(type) ?? [];
    for (const h of [...list]) {
      if (h.once) this.handlers.set(type, (this.handlers.get(type) ?? []).filter((x) => x !== h));
      h.fn({ type, target: this, ...payload });
    }
    return this;
  }

  /** Number of handlers registered for `type`. */
  listenerCount(type: string) {
    return this.handlers.get(type)?.length ?? 0;
  }

  private addHandler(type: string, a: string | Handler, b: Handler | undefined, once: boolean) {
    const fn = typeof a === "function" ? a : b!;
    const layer = typeof a === "string" ? a : undefined;
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), { fn, layer, once }]);
  }

  on(type: string, a: string | Handler, b?: Handler) {
    this.addHandler(type, a, b, false);
    return this;
  }

  once(type: string, a?: string | Handler, b?: Handler) {
    if (a === undefined) return new Promise((resolve) => this.addHandler(type, resolve as Handler, undefined, true));
    this.addHandler(type, a, b, true);
    return this;
  }

  off(type: string, a: string | Handler, b?: Handler) {
    const fn = typeof a === "function" ? a : b;
    this.handlers.set(type, (this.handlers.get(type) ?? []).filter((h) => h.fn !== fn));
    return this;
  }

  // ---- Style ----

  getStyle(): StyleSpecification {
    // MapLibre returns a serialized copy; `undefined` before a style is set.
    return (this.style ? { ...this.style, sources: { ...this.style.sources }, layers: [...this.style.layers] } : undefined) as StyleSpecification;
  }

  setStyle(style: string | StyleSpecification, opts: { diff?: boolean; transformStyle?: FakeMapOptions["transformStyle"] } = {}) {
    this.style = this.resolveStyle(style, opts.transformStyle);
    this.sourceObjects.clear();
    this.styleLoaded = false;
    return this;
  }

  isStyleLoaded() {
    return this.styleLoaded;
  }

  loaded() {
    return this.styleLoaded;
  }

  private requireStyle(): FakeStyle {
    if (!this.style) throw new Error("FakeMap: no style");
    return this.style;
  }

  private findLayer(id: string) {
    return this.style?.layers.find((l) => l.id === id);
  }

  addSource(id: string, spec: SourceSpecification) {
    const style = this.requireStyle();
    if (style.sources[id]) throw new Error(`FakeMap: source "${id}" already exists`);
    style.sources[id] = clone(spec);
    return this;
  }

  removeSource(id: string) {
    const style = this.requireStyle();
    if (!style.sources[id]) throw new Error(`FakeMap: no source "${id}"`);
    const user = style.layers.find((l) => "source" in l && l.source === id);
    if (user) throw new Error(`FakeMap: source "${id}" is used by layer "${user.id}"`);
    delete style.sources[id];
    this.sourceObjects.delete(id);
    return this;
  }

  getSource(id: string): FakeSource | undefined {
    const spec = this.style?.sources[id];
    if (!spec) return undefined;
    let obj = this.sourceObjects.get(id);
    if (!obj) {
      obj = { ...spec, id, setTiles: vi.fn(), setUrl: vi.fn(), setData: vi.fn() };
      obj.setTiles.mockImplementation((tiles: string[]) => {
        (spec as { tiles?: string[] }).tiles = tiles;
        return obj;
      });
      this.sourceObjects.set(id, obj);
    }
    return obj;
  }

  addLayer(layer: LayerSpecification, beforeId?: string) {
    const style = this.requireStyle();
    if (this.findLayer(layer.id)) throw new Error(`FakeMap: layer "${layer.id}" already exists`);
    if ("source" in layer && typeof layer.source === "string" && !style.sources[layer.source]) {
      throw new Error(`FakeMap: layer "${layer.id}" uses missing source "${layer.source}"`);
    }
    const copy = clone(layer);
    if (beforeId === undefined) {
      style.layers.push(copy);
    } else {
      const i = style.layers.findIndex((l) => l.id === beforeId);
      if (i === -1) throw new Error(`FakeMap: beforeId "${beforeId}" not found`);
      style.layers.splice(i, 0, copy);
    }
    return this;
  }

  removeLayer(id: string) {
    const style = this.requireStyle();
    const i = style.layers.findIndex((l) => l.id === id);
    if (i === -1) throw new Error(`FakeMap: no layer "${id}"`);
    style.layers.splice(i, 1);
    return this;
  }

  getLayer(id: string) {
    return this.findLayer(id);
  }

  moveLayer(id: string, beforeId?: string) {
    const layer = this.findLayer(id);
    if (!layer) throw new Error(`FakeMap: no layer "${id}"`);
    this.removeLayer(id);
    this.addLayer(layer, beforeId);
    return this;
  }

  private layerOrThrow(id: string) {
    const layer = this.findLayer(id);
    if (!layer) throw new Error(`FakeMap: no layer "${id}"`);
    return layer as LayerSpecification & { paint?: Record<string, unknown>; layout?: Record<string, unknown> };
  }

  setPaintProperty(id: string, name: string, value: unknown) {
    const layer = this.layerOrThrow(id);
    layer.paint = { ...layer.paint, [name]: value };
    return this;
  }

  getPaintProperty(id: string, name: string) {
    return this.layerOrThrow(id).paint?.[name];
  }

  setLayoutProperty(id: string, name: string, value: unknown) {
    const layer = this.layerOrThrow(id);
    layer.layout = { ...layer.layout, [name]: value };
    return this;
  }

  getLayoutProperty(id: string, name: string) {
    return this.layerOrThrow(id).layout?.[name];
  }

  setFilter(id: string, filter: unknown) {
    (this.layerOrThrow(id) as { filter?: unknown }).filter = filter;
    return this;
  }

  // ---- Camera ----

  getCenter() {
    return this.center;
  }

  getZoom() {
    return this.zoom;
  }

  getBearing() {
    return this.bearing;
  }

  getPitch() {
    return this.pitch;
  }

  /** Moves at once and fires movestart, move and moveend, as MapLibre does. */
  jumpTo(o: CameraOptions) {
    if (o.center) this.center = toLngLat(o.center);
    if (o.zoom !== undefined) this.zoom = o.zoom;
    if (o.bearing !== undefined) this.bearing = o.bearing;
    if (o.pitch !== undefined) this.pitch = o.pitch;
    this.fire("movestart");
    this.fire("move");
    this.fire("moveend");
    return this;
  }

  /** Animations finish at once (same events as jumpTo). */
  flyTo(o: CameraOptions) {
    return this.jumpTo(o);
  }

  easeTo(o: CameraOptions) {
    return this.jumpTo(o);
  }

  /** Centers on the box; zoom becomes `maxZoom` if given, else is unchanged. */
  fitBounds(b: [number, number, number, number] | [[number, number], [number, number]], o: { maxZoom?: number } = {}) {
    const [w, s, e, n] = b.length === 4 ? b : [b[0][0], b[0][1], b[1][0], b[1][1]];
    return this.jumpTo({ center: [(w + e) / 2, (s + n) / 2], zoom: o.maxZoom });
  }

  /** Identity projection: x = lng, y = lat. */
  project(c: LngLatLike) {
    const p = toLngLat(c);
    return { x: p.lng, y: p.lat };
  }

  unproject(p: [number, number] | { x: number; y: number }) {
    return Array.isArray(p) ? lngLat(p[0], p[1]) : lngLat(p.x, p.y);
  }

  // ---- Controls and lifecycle ----

  addControl(control: unknown, position?: string) {
    this.controls.push({ control, position });
    return this;
  }

  removeControl(control: unknown) {
    const i = this.controls.findIndex((c) => c.control === control);
    if (i !== -1) this.controls.splice(i, 1);
    return this;
  }

  hasControl(control: unknown) {
    return this.controls.some((c) => c.control === control);
  }

  remove() {
    this.removed = true;
    this.fire("remove");
  }

  resize() {
    this.fire("resize");
    return this;
  }

  getContainer() {
    return this.options.container;
  }

  getCanvas() {
    return this.canvas;
  }

  queryRenderedFeatures() {
    return [];
  }

  triggerRepaint() {}

  /** Records the call; there are no tiles to reload. */
  refreshTiles() {}
}

/** Fake `maplibregl.Marker`: records its position and the map it was added to. */
export class FakeMarker {
  static instances: FakeMarker[] = [];
  readonly options: Record<string, unknown>;
  lngLat: FakeLngLat | undefined;
  map: FakeMap | undefined;
  removed = false;

  constructor(options: Record<string, unknown> = {}) {
    this.options = options;
    FakeMarker.instances.push(this);
  }

  setLngLat(c: LngLatLike) {
    this.lngLat = toLngLat(c);
    return this;
  }

  getLngLat() {
    return this.lngLat;
  }

  addTo(map: FakeMap) {
    this.map = map;
    this.removed = false;
    map.markers.push(this);
    return this;
  }

  remove() {
    this.removed = true;
    if (this.map) this.map.markers.splice(this.map.markers.indexOf(this), 1);
    this.map = undefined;
    return this;
  }

  getElement() {
    return this.options.element;
  }
}

/** Base for the fake controls: keeps the constructor options. */
class FakeControl {
  readonly options: Record<string, unknown>;
  constructor(options: Record<string, unknown> = {}) {
    this.options = options;
  }
  onAdd() {
    return typeof document !== "undefined" ? document.createElement("div") : {};
  }
  onRemove() {}
}

export class FakeNavigationControl extends FakeControl {}
export class FakeScaleControl extends FakeControl {}
export class FakeGeolocateControl extends FakeControl {}
export class FakeAttributionControl extends FakeControl {}

/** Module-level functions, shared so tests can assert on them. Reset by `resetMaplibreFakes()`. */
export const maplibreFns = {
  setWorkerUrl: vi.fn(),
  getWorkerUrl: vi.fn(() => ""),
  getVersion: vi.fn(() => "0.0.0-fake"),
  addProtocol: vi.fn(),
  removeProtocol: vi.fn(),
};

/** Forget every map and marker and clear the module-level spies. */
export function resetMaplibreFakes() {
  FakeMap.instances.length = 0;
  FakeMarker.instances.length = 0;
  for (const fn of Object.values(maplibreFns)) fn.mockClear();
}

/** Factory for `vi.mock("maplibre-gl", …)`: named exports plus `default`, like the real package. */
export function maplibreMock() {
  const mod = {
    Map: FakeMap,
    Marker: FakeMarker,
    NavigationControl: FakeNavigationControl,
    ScaleControl: FakeScaleControl,
    GeolocateControl: FakeGeolocateControl,
    AttributionControl: FakeAttributionControl,
    ...maplibreFns,
  };
  return { ...mod, default: mod };
}
