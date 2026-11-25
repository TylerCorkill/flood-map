import { useCallback, useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap } from "maplibre-gl";
import MapCanvas from "@/components/map/MapCanvas";
import { DATA_URL } from "@/lib/links";
import { ScenarioControls } from "@/components/ui/ScenarioControls";
import { BasemapControls, LayerControls } from "@/components/ui/LayerControls";
import { Search } from "@/components/ui/Search";
import { ProbeCard } from "@/components/ui/ProbeCard";
import { useMapStore } from "@/state/store";
import { slrLabel, stormInfo } from "@/lib/scenarios";

const COMPARE_ACCENT = "#9333ea";

/** Keep two maps' cameras locked together. */
function linkMaps(a: MLMap, b: MLMap) {
  let lock = false;
  const follow = (src: MLMap, dst: MLMap) => () => {
    if (lock) return;
    lock = true;
    dst.jumpTo({ center: src.getCenter(), zoom: src.getZoom(), bearing: src.getBearing(), pitch: src.getPitch() });
    lock = false;
  };
  const fa = follow(a, b);
  const fb = follow(b, a);
  a.on("move", fa);
  b.on("move", fb);
  fa();
  return () => {
    a.off("move", fa);
    b.off("move", fb);
  };
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-panel-2"
    >
      {label}
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? "bg-accent" : "bg-line"}`}>
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}

export default function FloodMap() {
  const s = useMapStore();
  const [probe, setProbe] = useState<{ lon: number; lat: number } | null>(null);
  const [split, setSplit] = useState(50);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  // Bumped whenever a map instance is (re)created so effects that attach to maps re-run.
  const [mapGen, setMapGen] = useState(0);
  const mapA = useRef<MLMap | null>(null);
  const mapB = useRef<MLMap | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const unlink = useRef<(() => void) | null>(null);

  const onClickPoint = useCallback((p: { lng: number; lat: number }) => {
    setProbe({ lon: p.lng, lat: p.lat });
    setSheetOpen(true);
  }, []);

  // Probe marker(s)
  useEffect(() => {
    markers.current.forEach((m) => m.remove());
    markers.current = [];
    if (!probe) return;
    for (const m of [mapA.current, s.compare ? mapB.current : null]) {
      if (!m) continue;
      const el = document.createElement("div");
      el.className = "h-4 w-4 rounded-full border-[3px] border-white bg-[var(--ink)] shadow-[0_0_0_2px_rgba(0,0,0,.25)]";
      markers.current.push(new maplibregl.Marker({ element: el }).setLngLat([probe.lon, probe.lat]).addTo(m));
    }
  }, [probe, s.compare, mapGen]);

  const onReadyA = useCallback((m: MLMap) => {
    mapA.current = m;
    setMapGen((g) => g + 1);
  }, []);

  const onReadyB = useCallback((m: MLMap) => {
    unlink.current?.();
    mapB.current = m;
    if (mapA.current) unlink.current = linkMaps(mapA.current, m);
    setMapGen((g) => g + 1);
  }, []);

  useEffect(() => {
    if (!s.compare) {
      unlink.current?.();
      unlink.current = null;
      mapB.current = null;
    }
  }, [s.compare]);

  // Swipe handle drag
  const dragging = useRef(false);
  const onPointerMove = useCallback((e: PointerEvent) => {
    if (!dragging.current) return;
    setSplit(Math.min(95, Math.max(5, (e.clientX / window.innerWidth) * 100)));
  }, []);
  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", up);
    };
  }, [onPointerMove]);

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable */
    }
  }

  const scenarioText = (slr: number, storm: number) =>
    `${slrLabel(slr, s.units)} SLR · ${storm === 0 ? "no storm" : stormInfo(storm).label.toLowerCase()}`;

  return (
    <div className="fixed inset-0 overflow-hidden">
      <MapCanvas
        slr={s.slr}
        storm={s.storm}
        primary
        onReady={onReadyA}
        onClickPoint={onClickPoint}
        className="absolute inset-0"
      />
      {s.compare ? (
        <>
          <MapCanvas
            slr={s.cslr}
            storm={s.cstorm}
            onReady={onReadyB}
            onClickPoint={onClickPoint}
            className="absolute inset-0"
            style={{ clipPath: `inset(0 0 0 ${split}%)` }}
          />
          <div
            className="pointer-events-none absolute top-3 z-10 -translate-x-full pr-3 max-md:hidden"
            style={{ left: `${split}%` }}
          >
            <span className="block whitespace-nowrap rounded-full bg-panel/90 px-3 py-1 text-xs font-medium shadow-sm ring-1 ring-line backdrop-blur">
              <b className="text-accent">A</b> · {scenarioText(s.slr, s.storm)}
            </span>
          </div>
          <div className="pointer-events-none absolute top-3 z-10 pl-3" style={{ left: `${split}%` }}>
            <span className="block whitespace-nowrap rounded-full bg-panel/90 px-3 py-1 text-xs font-medium shadow-sm ring-1 ring-line backdrop-blur">
              <b style={{ color: COMPARE_ACCENT }}>B</b> · {scenarioText(s.cslr, s.cstorm)}
            </span>
          </div>
          <div
            className="absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.2)]"
            style={{ left: `${split}%` }}
          >
            <button
              type="button"
              aria-label="Drag to compare scenarios"
              onPointerDown={(e) => {
                dragging.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") setSplit((v) => Math.max(5, v - 2));
                if (e.key === "ArrowRight") setSplit((v) => Math.min(95, v + 2));
              }}
              className="absolute top-1/2 left-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center rounded-full bg-white text-slate-700 shadow-lg ring-1 ring-black/10"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                <path d="m9 7-5 5 5 5M15 7l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </>
      ) : null}

      {/* Control panel: floating sidebar on desktop, bottom sheet on mobile */}
      <aside
        aria-label="Map controls"
        className={`absolute z-20 flex flex-col overflow-hidden border-line bg-panel/95 shadow-xl backdrop-blur
          inset-x-0 bottom-0 rounded-t-2xl border-t
          md:inset-x-auto md:top-3 md:bottom-3 md:left-3 md:max-h-none md:w-[372px] md:rounded-2xl md:border
          transition-[max-height] duration-300 ${sheetOpen ? "max-h-[70dvh]" : "max-h-[61px]"}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          {/* Same brand markup as SiteHeader.astro, without the subtitle; change both together. */}
          <a href="/" className="flex items-center gap-2.5 rounded-md outline-offset-4">
            <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden="true">
              <rect width="32" height="32" rx="8" fill="var(--accent)" />
              <path
                d="M4 19c3 0 3-2.5 6-2.5s3 2.5 6 2.5 3-2.5 6-2.5 3 2.5 6 2.5"
                fill="none"
                stroke="var(--accent-ink)"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M4 24.5c3 0 3-2.5 6-2.5s3 2.5 6 2.5 3-2.5 6-2.5 3 2.5 6 2.5"
                fill="none"
                stroke="var(--accent-ink)"
                strokeOpacity=".55"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="22" cy="10" r="3.2" fill="var(--accent-ink)" />
            </svg>
            <span className="leading-tight">
              <span className="block text-[15px] font-semibold tracking-tight">Coastal Flood Risk Map</span>
            </span>
          </a>
          <nav aria-label="Main" className="flex items-center gap-0.5 text-sm">
            <a href="/science" className="rounded-md px-2 py-1 text-muted hover:bg-panel-2 hover:text-ink">
              Science
            </a>
            <a href={DATA_URL} target="_blank" rel="noopener noreferrer" className="rounded-md px-2 py-1 text-muted hover:bg-panel-2 hover:text-ink">
              Data
            </a>
            <button
              type="button"
              className="ml-1 rounded-md p-1 text-muted hover:bg-panel-2 md:hidden"
              aria-expanded={sheetOpen}
              aria-controls="panel-body"
              onClick={() => setSheetOpen((v) => !v)}
            >
              <span className="sr-only">{sheetOpen ? "Collapse panel" : "Expand panel"}</span>
              <svg viewBox="0 0 20 20" className={`h-5 w-5 transition ${sheetOpen ? "" : "rotate-180"}`} aria-hidden="true">
                <path d="m5 8 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </nav>
        </div>

        <div id="panel-body" className="flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pt-4 pb-6">
          <BasemapControls />

          <Search
            onPick={({ lon, lat, bbox }) => {
              const m = mapA.current;
              if (!m) return;
              if (bbox && bbox[2] - bbox[0] > 0.002) m.fitBounds(bbox, { maxZoom: 15, padding: 40, duration: 1200 });
              else m.flyTo({ center: [lon, lat], zoom: 15, duration: 1200 });
              setProbe({ lon, lat });
            }}
          />

          <ScenarioControls
            title={s.compare ? "Scenario A (left)" : undefined}
            slr={s.slr}
            storm={s.storm}
            units={s.units}
            onChange={(p) => s.set(p)}
          />

          <div className="-mx-2 space-y-4">
            <Toggle checked={s.compare} onChange={(v) => s.set({ compare: v })} label="Compare two scenarios" />
            {s.compare ? (
              <div className="mx-2 rounded-xl border border-line p-3">
                <ScenarioControls
                  title="Scenario B (right)"
                  slr={s.cslr}
                  storm={s.cstorm}
                  units={s.units}
                  accent={COMPARE_ACCENT}
                  onChange={(p) => s.set({ cslr: p.slr ?? s.cslr, cstorm: p.storm ?? s.cstorm })}
                />
              </div>
            ) : null}
          </div>

          {probe ? (
            <ProbeCard
              lon={probe.lon}
              lat={probe.lat}
              units={s.units}
              current={{ slr: s.slr, storm: s.storm }}
              onPick={(slr, storm) => s.set({ slr, storm })}
              onClose={() => setProbe(null)}
            />
          ) : (
            <p className="flex items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2.5 text-xs text-muted">
              <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" aria-hidden="true">
                <path d="M10 18s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10Z" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <circle cx="10" cy="8" r="2" fill="currentColor" />
              </svg>
              Click or tap the map to see when that spot floods across all 32 scenarios.
            </p>
          )}

          <LayerControls />

          <div className="space-y-2 border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
            <button
              type="button"
              onClick={share}
              className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-panel-2"
            >
              <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true">
                <path d="M8 12 12 8M7 9.5 5.2 11.3a2.8 2.8 0 0 0 4 4L11 13.5M13 10.5l1.8-1.8a2.8 2.8 0 0 0-4-4L9 6.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              <span aria-live="polite">{copied ? "Link copied" : "Copy link to this view"}</span>
            </button>
            <p>
              Statewide USGS CoSMoS flood projections (Dec 2025 merge), excluding the Channel Islands. Depth, duration,
              waves and currents are published by county; see{" "}
              <a href={DATA_URL} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                Point Blue&rsquo;s download page
              </a>
              .
            </p>
            <p>Independent, unofficial map. Not for site-specific engineering.</p>
          </div>
        </div>
      </aside>
    </div>
  );
}
