import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { protocol } from "@/lib/tiles";
import { basemapKey, basemapStyle, basemapTransform, syncHazardLayers, type HazardSettings } from "./layers";
import { ensureTopoProtocols, setContourUnits } from "./topo";
import { useMapStore } from "@/state/store";

let protocolAdded = false;
function ensureProtocol() {
  if (protocolAdded) return;
  // Worker module is copied to public/vendor by scripts/copy-maplibre-worker.mjs (postinstall).
  maplibregl.setWorkerUrl(`/vendor/maplibre-gl-worker.mjs?v=${maplibregl.getVersion()}`);
  maplibregl.addProtocol("pmtiles", protocol.tile);
  ensureTopoProtocols(maplibregl);
  protocolAdded = true;
}

type Props = {
  slr: number;
  storm: number;
  /** Primary map writes its view to the store (for URL sharing). */
  primary?: boolean;
  onReady?: (map: MLMap) => void;
  onClickPoint?: (lngLat: { lng: number; lat: number }) => void;
  className?: string;
  style?: React.CSSProperties;
};

export default function MapCanvas({ slr, storm, primary, onReady, onClickPoint, className, style }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const basemap = useMapStore((s) => s.basemap);
  const theme = useMapStore((s) => s.theme);
  const layers = useMapStore((s) => s.layers);
  const opacity = useMapStore((s) => s.opacity);
  const units = useMapStore((s) => s.units);

  const settings: HazardSettings = { slr, storm, layers, opacity };
  const settingsRef = useRef(settings);
  const clickRef = useRef(onClickPoint);
  useEffect(() => {
    settingsRef.current = settings;
    clickRef.current = onClickPoint;
  });

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    ensureProtocol();
    const { view, basemap: bm, theme: th, units: u } = useMapStore.getState();
    const map = new maplibregl.Map({
      container: container.current,
      style: basemapStyle(bm, th),
      transformStyle: basemapTransform(bm, th, u),
      center: [view.lon, view.lat],
      zoom: view.zoom,
      minZoom: 4,
      maxZoom: 18,
      maxBounds: [
        [-135, 28],
        [-109, 46],
      ],
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    if (primary) {
      map.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-right");
      map.addControl(
        new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, fitBoundsOptions: { maxZoom: 14 } }),
        "bottom-right",
      );
    }
    map.on("style.load", () => syncHazardLayers(map, settingsRef.current));
    map.on("click", (e) => clickRef.current?.({ lng: e.lngLat.lng, lat: e.lngLat.lat }));
    if (primary) {
      map.on("moveend", () => {
        const c = map.getCenter();
        useMapStore.getState().set({ view: { lon: c.lng, lat: c.lat, zoom: map.getZoom() } });
      });
    }
    mapRef.current = map;
    onReady?.(map);
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- map is created once; later props flow through refs/effects
  }, []);

  // Basemap or theme swaps reload the style; hazard layers are re-added on style.load.
  const styleKey = basemapKey(basemap, theme);
  const lastStyleKey = useRef(styleKey);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lastStyleKey.current === styleKey) return;
    lastStyleKey.current = styleKey;
    map.setStyle(basemapStyle(basemap, theme), {
      diff: false,
      transformStyle: basemapTransform(basemap, theme, useMapStore.getState().units),
    });
    // styleKey captures every basemap/theme change that needs a new style.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey]);

  // Topo contours follow the ft/m setting; no-op on other basemaps.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    setContourUnits(map, units);
  }, [units]);

  // Scenario / layer / opacity changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    syncHazardLayers(map, { slr, storm, layers, opacity });
  }, [slr, storm, layers, opacity]);

  return (
    <div className={className} style={style}>
      {/* maplibre adds .maplibregl-map { position: relative }, so size with h/w rather than inset. */}
      <div ref={container} className="h-full w-full" />
    </div>
  );
}
