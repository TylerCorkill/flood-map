import mlcontour from "maplibre-contour";
import type {
  ExpressionSpecification,
  LayerSpecification,
  Map as MLMap,
  StyleSpecification,
  VectorTileSource,
} from "maplibre-gl";
import type { Units } from "@/lib/scenarios";

/**
 * Topographic overlay: hillshade plus contour lines, both derived in the browser from the
 * public Terrarium DEM (AWS Open Data "Terrain Tiles"). Contours are generated client-side by
 * maplibre-contour, so there is still no tile server.
 */
const DEM_URL = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png";
const DEM_MAXZOOM = 12;
const DEM_ATTRIBUTION =
  '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank">Terrain: Mapzen, USGS 3DEP, SRTM</a>';

export type TopoTheme = "light" | "dark";

let dem: InstanceType<typeof mlcontour.DemSource> | null = null;

/** Register the shared DEM and contour protocols once per page. */
export function ensureTopoProtocols(maplibre: Parameters<InstanceType<typeof mlcontour.DemSource>["setupMaplibre"]>[0]) {
  if (dem) return;
  dem = new mlcontour.DemSource({ url: DEM_URL, encoding: "terrarium", maxzoom: DEM_MAXZOOM, worker: true });
  dem.setupMaplibre(maplibre);
}

const FT_PER_M = 3.28084;

// [minor, major] interval by zoom, in display units.
const THRESHOLDS: Record<Units, Record<number, number[]>> = {
  ft: { 10: [500, 2500], 11: [200, 1000], 12: [100, 500], 13: [50, 250], 14: [20, 100], 15: [10, 50] },
  m: { 10: [200, 1000], 11: [50, 250], 12: [25, 100], 13: [20, 100], 14: [10, 50], 15: [5, 25] },
};

function contourTiles(units: Units): string[] {
  if (!dem) throw new Error("ensureTopoProtocols must run first");
  return [
    dem.contourProtocolUrl({
      multiplier: units === "ft" ? FT_PER_M : 1,
      thresholds: THRESHOLDS[units],
      contourLayer: "contours",
      elevationKey: "ele",
      levelKey: "level",
      overzoom: 1,
    }),
  ];
}

function labelText(units: Units): ExpressionSpecification {
  return ["concat", ["number-format", ["get", "ele"], {}], units === "ft" ? " ft" : " m"];
}

const PALETTE: Record<TopoTheme, {
  shadow: string;
  highlight: string;
  accent: string;
  exaggeration: number;
  contour: string;
  label: string;
  halo: string;
}> = {
  light: {
    shadow: "#473b2e",
    highlight: "#ffffff",
    accent: "#6b5a48",
    exaggeration: 0.35,
    contour: "#9c7a54",
    label: "#7d5f3e",
    halo: "rgba(255,255,255,0.85)",
  },
  dark: {
    shadow: "#000000",
    highlight: "#6b7685",
    accent: "#2a2f36",
    exaggeration: 0.45,
    contour: "#8796a8",
    label: "#a9b6c6",
    halo: "rgba(20,22,26,0.85)",
  },
};

export const CONTOUR_SOURCE = "topo-contours";
const CONTOUR_LABELS = "topo-contour-labels";

function topoLayers(theme: TopoTheme, units: Units) {
  const c = PALETTE[theme];
  const aboveSea: ExpressionSpecification = [">", ["get", "ele"], 0];
  const hillshade: LayerSpecification = {
    id: "topo-hillshade",
    type: "hillshade",
    source: "topo-dem",
    paint: {
      "hillshade-shadow-color": c.shadow,
      "hillshade-highlight-color": c.highlight,
      "hillshade-accent-color": c.accent,
      "hillshade-exaggeration": c.exaggeration,
    },
  };
  const contours: LayerSpecification[] = [
    {
      id: "topo-contours",
      type: "line",
      source: CONTOUR_SOURCE,
      "source-layer": "contours",
      minzoom: 10,
      filter: aboveSea,
      layout: { "line-join": "round" },
      paint: {
        "line-color": c.contour,
        "line-opacity": ["match", ["get", "level"], 1, 0.7, 0.35],
        "line-width": ["match", ["get", "level"], 1, 1, 0.5],
      },
    },
    {
      id: CONTOUR_LABELS,
      type: "symbol",
      source: CONTOUR_SOURCE,
      "source-layer": "contours",
      minzoom: 12,
      filter: ["all", aboveSea, [">", ["get", "level"], 0]],
      layout: {
        "symbol-placement": "line",
        "text-field": labelText(units),
        "text-font": ["Noto Sans Regular"],
        "text-size": 10,
        "text-max-angle": 30,
        "symbol-spacing": 400,
      },
      paint: { "text-color": c.label, "text-halo-color": c.halo, "text-halo-width": 1.2 },
    },
  ];
  return { hillshade, contours };
}

function insertBefore(layers: LayerSpecification[], add: LayerSpecification[], match: (l: LayerSpecification) => boolean) {
  const i = layers.findIndex(match);
  layers.splice(i === -1 ? layers.length : i, 0, ...add);
}

/** Add hillshade and contours to a fetched OpenFreeMap style. */
export function addTopo(style: StyleSpecification, theme: TopoTheme, units: Units): StyleSpecification {
  if (!dem) throw new Error("ensureTopoProtocols must run first");
  const { hillshade, contours } = topoLayers(theme, units);
  const layers = [...style.layers];
  const srcLayer = (l: LayerSpecification) => ("source-layer" in l ? l["source-layer"] : undefined);
  // Hillshade under water so the opaque water fill hides seafloor relief.
  insertBefore(layers, [hillshade], (l) => srcLayer(l) === "water");
  // Contours above land cover, below buildings and roads.
  insertBefore(layers, contours, (l) => srcLayer(l) === "building" || srcLayer(l) === "transportation");
  return {
    ...style,
    sources: {
      ...style.sources,
      "topo-dem": {
        type: "raster-dem",
        tiles: [dem.sharedDemProtocolUrl],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: DEM_MAXZOOM,
        attribution: DEM_ATTRIBUTION,
      },
      [CONTOUR_SOURCE]: { type: "vector", tiles: contourTiles(units), maxzoom: 15 },
    },
    layers,
  };
}

/** Switch contour intervals and labels between feet and meters without reloading the style. */
export function setContourUnits(map: MLMap, units: Units) {
  const src = map.getSource<VectorTileSource>(CONTOUR_SOURCE);
  if (!src) return;
  src.setTiles(contourTiles(units));
  // setTiles alone leaves the tiles on screen with elevations in the old units (labels read
  // "240 ft" for 240 m). Reload them once the map settles: refreshing while setTiles' own
  // reload is in flight makes MapLibre's worker log "Should not be trying to reload a tile…".
  map.once("idle", () => map.refreshTiles(CONTOUR_SOURCE));
  if (map.getLayer(CONTOUR_LABELS)) map.setLayoutProperty(CONTOUR_LABELS, "text-field", labelText(units));
}
