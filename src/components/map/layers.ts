import type { Map as MLMap, StyleSpecification, TransformStyleFunction } from "maplibre-gl";
import type { Basemap, LayerToggles, Theme } from "@/state/store";
import { layerId, type ProductKey, type Units } from "@/lib/scenarios";
import { addTopo } from "./topo";

export const TILES_BASE = import.meta.env.PUBLIC_TILES_URL ?? "/tiles";

export function tileUrl(id: string) {
  const base = TILES_BASE.startsWith("http") ? TILES_BASE : `${window.location.origin}${TILES_BASE}`;
  return `${base}/${id}.pmtiles`;
}

const SATELLITE: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    imagery: {
      type: "raster",
      tiles: [
        "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
    },
    reference: {
      type: "raster",
      tiles: [
        "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    { id: "imagery", type: "raster", source: "imagery" },
    // Labels on top of hazard layers: hazard layers are inserted before this id.
    { id: "reference-labels", type: "raster", source: "reference" },
  ],
};

const POSITRON = "https://tiles.openfreemap.org/styles/positron";
const DARK = "https://tiles.openfreemap.org/styles/dark";

export const BASEMAPS: Record<Basemap, { label: string }> = {
  flat: { label: "Flat" },
  topo: { label: "Topographic" },
  satellite: { label: "Satellite" },
};

/** Flat and topo use the light or dark vector style; satellite ignores the theme. */
export function basemapStyle(bm: Basemap, theme: Theme): string | StyleSpecification {
  if (bm === "satellite") return SATELLITE;
  return theme === "dark" ? DARK : POSITRON;
}

/** Changes only when the rendered style must change (theme does not affect satellite). */
export function basemapKey(bm: Basemap, theme: Theme) {
  return bm === "satellite" ? bm : `${bm}-${theme}`;
}

/**
 * Always pass this to the Map constructor and setStyle: MapLibre reuses the last
 * transformStyle when none is given, which would leak topo layers into other basemaps.
 */
export function basemapTransform(bm: Basemap, theme: Theme, units: Units): TransformStyleFunction {
  return (_prev, next) => (bm === "topo" ? addTopo(next, theme, units) : next);
}

/** Visual spec per product. Colors tuned to read on light, dark and imagery basemaps. */
export const PRODUCT_STYLE: Record<ProductKey, { fill: string; line: string; fillOpacity: number; dash?: number[] }> = {
  maxinun: { fill: "#a78bfa", line: "#7c3aed", fillOpacity: 0.35 },
  mininun: { fill: "#a78bfa", line: "#5b21b6", fillOpacity: 0, dash: [2, 1.5] },
  lowfld: { fill: "#f59e0b", line: "#b45309", fillOpacity: 0.7 },
  fldhazd: { fill: "#1d74f5", line: "#0b4fb3", fillOpacity: 0.7 },
};

// Draw order bottom → top.
const ORDER: ProductKey[] = ["maxinun", "lowfld", "fldhazd", "mininun"];

const PREFIX = "hz-";

function firstLabelLayer(map: MLMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  if (map.getLayer("reference-labels")) return "reference-labels";
  return layers.find((l) => l.type === "symbol")?.id;
}

export type HazardSettings = {
  slr: number;
  storm: number;
  layers: LayerToggles;
  opacity: number;
};

function visibleProducts(t: LayerToggles): ProductKey[] {
  return ORDER.filter((p) =>
    p === "fldhazd" ? t.fldhazd : p === "lowfld" ? t.lowfld : t.uncertainty,
  );
}

/**
 * Idempotently make the map show exactly the requested hazard scenario.
 * Sources are keyed by scenario file, so switching scenario adds the new source and
 * removes stale ones; toggling/opacity only touches paint/visibility.
 */
export function syncHazardLayers(map: MLMap, s: HazardSettings) {
  if (!map.isStyleLoaded() && !map.getStyle()) return;
  const before = firstLabelLayer(map);
  const wanted = new Set<string>();

  for (const p of ORDER) {
    const id = layerId(p, s.slr, s.storm);
    const show = visibleProducts(s.layers).includes(p);
    const src = PREFIX + id;
    const fillId = `${src}-fill`;
    const lineId = `${src}-line`;
    wanted.add(src);
    if (!show) {
      // Keep the source to make re-enabling instant only if already present.
      for (const l of [fillId, lineId]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", "none");
      continue;
    }
    if (!map.getSource(src)) {
      map.addSource(src, { type: "vector", url: `pmtiles://${tileUrl(id)}` });
    }
    const st = PRODUCT_STYLE[p];
    if (!map.getLayer(fillId)) {
      map.addLayer(
        {
          id: fillId,
          type: "fill",
          source: src,
          "source-layer": "hazard",
          metadata: { product: p, scenario: id },
          paint: {
            "fill-color": st.fill,
            "fill-opacity": st.fillOpacity * s.opacity,
            "fill-opacity-transition": { duration: 300 },
          },
        },
        before,
      );
      map.addLayer(
        {
          id: lineId,
          type: "line",
          source: src,
          "source-layer": "hazard",
          minzoom: p === "mininun" ? 0 : 11,
          metadata: { product: p, scenario: id },
          paint: {
            "line-color": st.line,
            "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.4, 14, 1.2],
            "line-opacity": Math.min(1, s.opacity + 0.15),
            ...(st.dash ? { "line-dasharray": st.dash } : {}),
          },
        },
        before,
      );
    } else {
      map.setLayoutProperty(fillId, "visibility", "visible");
      map.setLayoutProperty(lineId, "visibility", "visible");
      map.setPaintProperty(fillId, "fill-opacity", st.fillOpacity * s.opacity);
      map.setPaintProperty(lineId, "line-opacity", Math.min(1, s.opacity + 0.15));
    }
  }

  // Remove layers/sources from other scenarios.
  const style = map.getStyle();
  for (const l of style.layers) {
    if (l.id.startsWith(PREFIX) && "source" in l && !wanted.has(l.source as string)) map.removeLayer(l.id);
  }
  for (const id of Object.keys(style.sources)) {
    if (id.startsWith(PREFIX) && !wanted.has(id)) map.removeSource(id);
  }
}

export function hazardFillLayerIds(map: MLMap): string[] {
  return (map.getStyle()?.layers ?? [])
    .filter((l) => l.id.startsWith(PREFIX) && l.id.endsWith("-fill"))
    .map((l) => l.id);
}
