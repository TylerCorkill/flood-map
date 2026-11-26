import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap } from "maplibre-gl";
import MapCanvas from "@/components/map/MapCanvas";
import { DATA_URL } from "@/lib/links";
import { ScenarioControls } from "@/components/ui/ScenarioControls";
import { ScenarioStepper } from "@/components/ui/ScenarioStepper";
import { BasemapControls, LayerControls } from "@/components/ui/LayerControls";
import { Search } from "@/components/ui/Search";
import { ProbeCard } from "@/components/ui/ProbeCard";
import { LinkDetails } from "@/components/ui/LinkDetails";
import { useMapStore, type Point } from "@/state/store";
import { slrLabel, stormInfo } from "@/lib/scenarios";

const COMPARE_ACCENT = "#9333ea";

/**
 * Mobile bottom-sheet snap points. `collapsed` shows the title/search rows down to the
 * divider, which sits flush with the screen's bottom edge; `open` (the initial state) ends just
 * below the map settings under the one-line scenario controls (on desktop, below the storm
 * controls), measured at runtime; `full` is 92dvh.
 */
type Snap = "collapsed" | "open" | "full";
const SNAP_ORDER: Snap[] = ["collapsed", "open", "full"];
const SNAP_VH: Record<Exclude<Snap, "collapsed">, number> = { open: 70, full: 92 }; // `open` is the fallback before measuring
const OPEN_GAP = 16; // px of panel shown below the storm controls in the `open` state
const DIVIDER_PX = 1; // the line between the title/search rows and the mobile scenario controls
const DRAG_THRESHOLD = 6; // px before a press on the header becomes a drag
const FLICK_VELOCITY = 0.5; // px/ms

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
  const probe = s.probe;
  const setProbe = useCallback((probe: Point | null) => useMapStore.getState().set({ probe }), []);
  const [split, setSplit] = useState(50);
  const [snap, setSnap] = useState<Snap>("open");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchBtnRef = useRef<HTMLButtonElement>(null);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const [headerHeight, setHeaderHeight] = useState(73);
  const [openHeight, setOpenHeight] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Bumped whenever a map instance is (re)created so effects that attach to maps re-run.
  const [mapGen, setMapGen] = useState(0);
  const mapA = useRef<MLMap | null>(null);
  const mapB = useRef<MLMap | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const unlink = useRef<(() => void) | null>(null);

  const onClickPoint = useCallback((p: { lng: number; lat: number }) => {
    setProbe({ lon: p.lng, lat: p.lat });
    setSnap((v) => (v === "collapsed" ? "open" : v));
  }, [setProbe]);

  // Bottom-sheet drag (mobile only): press on the sheet's header, drag past a small
  // threshold to resize, release to snap. Taps below the threshold stay clicks.
  const asideRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const headerTopRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scenarioRef = useRef<HTMLDivElement>(null);
  const basemapRef = useRef<HTMLDivElement>(null);
  const didDrag = useRef(false);

  // Measure the collapsed height (the sheet's top down to and including the divider under
  // the title/search rows, so the divider sits flush with the screen's bottom edge) and the
  // distance from the sheet's top to the bottom of the primary scenario controls (open
  // height). On mobile those controls are hidden (the one-line ScenarioStepper below the
  // divider replaces them), so measure to the map settings instead. Re-measured on any resize.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const top = headerTopRef.current;
    const body = bodyRef.current;
    const scenario = scenarioRef.current;
    const basemap = basemapRef.current;
    const aside = asideRef.current;
    if (!header || !top || !body || !scenario || !basemap || !aside) return;
    const measure = () => {
      const asideTop = aside.getBoundingClientRect().top;
      setHeaderHeight(Math.round(top.getBoundingClientRect().bottom - asideTop + DIVIDER_PX));
      const end = scenario.offsetParent ? scenario : basemap;
      const bottom = end.getBoundingClientRect().bottom - asideTop + body.scrollTop;
      setOpenHeight(Math.round(bottom + OPEN_GAP));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(header);
    ro.observe(top);
    ro.observe(scenario);
    ro.observe(basemap);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const vhPx = (vh: number) => (window.innerHeight * vh) / 100;
  const snapPx = (k: Snap) =>
    k === "collapsed"
      ? headerHeight
      : k === "open"
        ? Math.min(openHeight ?? vhPx(SNAP_VH.open), vhPx(SNAP_VH.full))
        : vhPx(SNAP_VH.full);
  const clampSheet = (h: number) => Math.min(snapPx("full"), Math.max(snapPx("collapsed"), h));

  // Move/up listen on window (like the compare swipe handle) so a mouse drag keeps
  // tracking after the pointer leaves the header; touch pointers are captured anyway.
  function onSheetPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || window.matchMedia("(min-width: 768px)").matches || !asideRef.current) return;
    didDrag.current = false;
    const d = {
      id: e.pointerId,
      startY: e.clientY,
      startH: asideRef.current.offsetHeight,
      active: false,
      lastY: e.clientY,
      lastT: e.timeStamp,
      v: 0,
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== d.id) return;
      const dy = ev.clientY - d.startY;
      if (!d.active) {
        if (Math.abs(dy) < DRAG_THRESHOLD) return;
        d.active = true;
        didDrag.current = true;
      }
      const dt = ev.timeStamp - d.lastT;
      if (dt > 0) d.v = (ev.clientY - d.lastY) / dt;
      d.lastY = ev.clientY;
      d.lastT = ev.timeStamp;
      setDragHeight(clampSheet(d.startH - dy));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== d.id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!d.active) return;
      const h = clampSheet(d.startH - (ev.clientY - d.startY));
      let next: Snap;
      if (Math.abs(d.v) > FLICK_VELOCITY) {
        // Flick: go to the next snap point in the flick direction (up = negative velocity).
        const goingUp = d.v < 0;
        const ahead = SNAP_ORDER.filter((k) => (goingUp ? snapPx(k) > h + 1 : snapPx(k) < h - 1));
        next = ahead.length ? ahead[goingUp ? 0 : ahead.length - 1] : goingUp ? "full" : "collapsed";
      } else {
        next = SNAP_ORDER.reduce((a, b) => (Math.abs(snapPx(b) - h) < Math.abs(snapPx(a) - h) ? b : a));
      }
      setSnap(next);
      setDragHeight(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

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
        ref={asideRef}
        aria-label="Map controls"
        style={
          {
            "--sheet-h":
              dragHeight != null
                ? `${dragHeight}px`
                : snap === "collapsed"
                  ? `${headerHeight}px`
                  : snap === "open" && openHeight != null
                    ? `min(${openHeight}px, ${SNAP_VH.full}dvh)`
                    : `${SNAP_VH[snap]}dvh`,
          } as CSSProperties
        }
        className={`absolute z-20 flex max-h-(--sheet-h) flex-col overflow-hidden border-line bg-panel/95 shadow-xl backdrop-blur
          inset-x-0 bottom-0 rounded-t-2xl border-t
          md:inset-x-auto md:top-3 md:bottom-3 md:left-3 md:max-h-none md:w-[372px] md:rounded-2xl md:border
          ${dragHeight != null ? "" : "transition-[max-height] duration-300"}`}
      >
        {/* Sheet header: on mobile, drag it to resize the sheet. */}
        <div
          ref={headerRef}
          className="shrink-0 border-line max-md:cursor-grab md:border-b max-md:touch-none max-md:select-none"
          onPointerDown={onSheetPointerDown}
          onClickCapture={(e) => {
            if (!didDrag.current) return;
            didDrag.current = false;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {/* Everything above the divider: the collapsed sheet shows exactly this. */}
          <div ref={headerTopRef}>
            <div aria-hidden="true" className="flex justify-center pt-2 md:hidden">
              <span className="h-1 w-10 rounded-full bg-line" />
            </div>
            <div className="flex items-center justify-between gap-2 px-4 pt-2 pb-3 md:pt-3">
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
                <button
                  ref={searchBtnRef}
                  type="button"
                  aria-label="Search an address or place"
                  aria-expanded={searchOpen}
                  aria-controls="place-search-row"
                  onClick={() => {
                    // The results list would be clipped by a collapsed sheet.
                    if (!searchOpen) setSnap((v) => (v === "collapsed" ? "open" : v));
                    setSearchOpen((v) => !v);
                  }}
                  className={`rounded-md p-1.5 hover:bg-panel-2 hover:text-ink ${searchOpen ? "bg-panel-2 text-ink" : "text-muted"}`}
                >
                  <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
                    <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
                    <path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </button>
              </nav>
            </div>
            {searchOpen ? (
              // Not part of the drag zone: pressing in the field selects text, it doesn't move the sheet.
              <div
                id="place-search-row"
                className="px-4 pb-3 max-md:cursor-auto max-md:touch-auto max-md:select-text"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Search
                  autoFocus
                  onClose={() => {
                    setSearchOpen(false);
                    searchBtnRef.current?.focus();
                  }}
                  onPick={({ lon, lat, bbox }) => {
                    const m = mapA.current;
                    if (!m) return;
                    if (bbox && bbox[2] - bbox[0] > 0.002) m.fitBounds(bbox, { maxZoom: 15, padding: 40, duration: 1200 });
                    else m.flyTo({ center: [lon, lat], zoom: 15, duration: 1200 });
                    setProbe({ lon, lat });
                    setSearchOpen(false);
                  }}
                />
              </div>
            ) : null}
          </div>
          {/* Mobile only: one-line scenario controls below the divider. Part of the header, so
              they don't scroll with the body and can be dragged; hidden when collapsed. */}
          <div className="space-y-2 border-t border-line px-4 pt-4 md:hidden">
            <ScenarioStepper
              tag={s.compare ? "A" : undefined}
              slr={s.slr}
              storm={s.storm}
              units={s.units}
              onChange={(p) => s.set(p)}
            />
            {s.compare ? (
              <ScenarioStepper
                tag="B"
                slr={s.cslr}
                storm={s.cstorm}
                units={s.units}
                accent={COMPARE_ACCENT}
                onChange={(p) => s.set({ cslr: p.slr ?? s.cslr, cstorm: p.storm ?? s.cstorm })}
              />
            ) : null}
          </div>
        </div>

        <div ref={bodyRef} id="panel-body" className="flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pt-2 pb-6 md:pt-4">
          {/* Tighter gap below the first section on mobile (overrides the parent's space-y-6). */}
          <div ref={basemapRef} className="max-md:mb-3">
            <BasemapControls />
          </div>

          {/* Desktop only; mobile uses the ScenarioStepper in the header. */}
          <div ref={scenarioRef} className="max-md:hidden">
            <ScenarioControls
              title={s.compare ? "Scenario A (left)" : undefined}
              slr={s.slr}
              storm={s.storm}
              units={s.units}
              onChange={(p) => s.set(p)}
            />
          </div>

          <div className="-mx-2 space-y-4">
            <Toggle checked={s.compare} onChange={(v) => s.set({ compare: v })} label="Compare two scenarios" />
            {s.compare ? (
              <div className="mx-2 rounded-xl border border-line p-3 max-md:hidden">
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
            <div className="flex flex-wrap gap-2">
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
              <button
                type="button"
                onClick={() => setDetailsOpen(true)}
                aria-haspopup="dialog"
                className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-panel-2"
              >
                <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" aria-hidden="true">
                  <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
                  <path d="M10 9v5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  <circle cx="10" cy="6.3" r="1" fill="currentColor" />
                </svg>
                Link details
              </button>
            </div>
            <LinkDetails state={s} open={detailsOpen} onClose={() => setDetailsOpen(false)} />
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
