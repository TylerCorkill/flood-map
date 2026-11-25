import { create } from "zustand";
import { SLR_STEPS, STORMS, type Units } from "@/lib/scenarios";
import * as hh from "@/lib/hexhash";

export type Basemap = "flat" | "topo" | "satellite";
/** Picks the light or dark flat/topo style and themes the UI. */
export type Theme = "light" | "dark";
/** "system" until the user picks light or dark; resolves to a Theme. */
export type ThemeMode = "system" | Theme;
/** How locations are shown and shared: HexHash (default) or latitude/longitude. */
export type Coords = "hash" | "latlon";

const THEME_KEY = "coastal-hazard-theme";

/** The light/dark choice the user made on an earlier visit, if any. */
function storedTheme(): Theme | null {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

export type LayerToggles = {
  fldhazd: boolean;
  lowfld: boolean;
  uncertainty: boolean;
};

export type View = { lon: number; lat: number; zoom: number };

export type MapState = {
  slr: number;
  storm: number;
  compare: boolean;
  cslr: number;
  cstorm: number;
  layers: LayerToggles;
  opacity: number; // 0..1, applies to all hazard layers
  basemap: Basemap;
  themeMode: ThemeMode;
  /** Resolved from themeMode; read this to style the map and UI. */
  theme: Theme;
  units: Units;
  coords: Coords;
  view: View;
};

type Actions = {
  set: (patch: Partial<MapState>) => void;
  toggleLayer: (k: keyof LayerToggles) => void;
};

export const DEFAULT_VIEW: View = { lon: -122.33, lat: 37.72, zoom: 9.2 };

const DEFAULTS: MapState = {
  slr: 100,
  storm: 1,
  compare: false,
  cslr: 0,
  cstorm: 0,
  layers: { fldhazd: true, lowfld: true, uncertainty: true },
  opacity: 0.75,
  basemap: "topo",
  themeMode: "system",
  theme: "light",
  units: "m",
  coords: "hash",
  view: DEFAULT_VIEW,
};

const SLR_SET = new Set<number>(SLR_STEPS);
const STORM_SET = new Set<number>(STORMS.map((s) => s.value));

function systemPrefersDark() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

const resolveTheme = (m: ThemeMode): Theme => (m === "system" ? (systemPrefersDark() ? "dark" : "light") : m);

function num(v: string | null, ok: (n: number) => boolean, fallback: number) {
  if (v === null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) && ok(n) ? n : fallback;
}

/** HexHash of a point at full precision (9 chars, ~30 cm). */
export const hashOf = (lat: number, lon: number) => hh.encode(lat, lon, hh.MAX_LEVEL);

/** Map center from `h` (a HexHash), else from `lat`/`lon` (legacy links and `loc=ll`). */
function centerFrom(p: URLSearchParams): Pick<View, "lat" | "lon"> {
  const h = p.get("h");
  if (h && hh.isValid(h)) {
    const [lat, lon] = hh.center(h);
    if (lat > -85 && lat < 85) return { lat, lon };
  }
  return {
    lon: num(p.get("lon"), (n) => n > -180 && n < 180, DEFAULTS.view.lon),
    lat: num(p.get("lat"), (n) => n > -85 && n < 85, DEFAULTS.view.lat),
  };
}

/** Parse shareable URL params. Keys mirror the legacy hazard map where they overlap (slr, sto, csl, cst, z, lat, lon). */
export function fromSearch(search: string): MapState {
  const p = new URLSearchParams(search);
  const lyr = p.get("lyr");
  const set = lyr ? new Set(lyr.split(",")) : null;
  const bm = p.get("bm");
  const th = p.get("th");
  // `th` param, then the user's saved choice, then the OS. `bm=dark` is the older way to ask for the dark flat map.
  const themeMode: ThemeMode =
    th === "dark" || th === "light" ? th : bm === "dark" ? "dark" : (storedTheme() ?? "system");
  return {
    slr: num(p.get("slr"), (n) => SLR_SET.has(n), DEFAULTS.slr),
    storm: num(p.get("sto"), (n) => STORM_SET.has(n), DEFAULTS.storm),
    compare: p.get("cmp") === "1",
    cslr: num(p.get("csl"), (n) => SLR_SET.has(n), DEFAULTS.cslr),
    cstorm: num(p.get("cst"), (n) => STORM_SET.has(n), DEFAULTS.cstorm),
    layers: set
      ? { fldhazd: set.has("ext"), lowfld: set.has("low"), uncertainty: set.has("unc") }
      : DEFAULTS.layers,
    opacity: num(p.get("op"), (n) => n >= 0.1 && n <= 1, DEFAULTS.opacity),
    basemap: bm === "flat" || bm === "satellite" ? bm : bm === "dark" ? "flat" : "topo",
    themeMode,
    theme: resolveTheme(themeMode),
    units: p.get("u") === "ft" ? "ft" : "m",
    coords: p.get("loc") === "ll" ? "latlon" : "hash",
    view: {
      ...centerFrom(p),
      zoom: num(p.get("z"), (n) => n >= 0 && n <= 22, DEFAULTS.view.zoom),
    },
  };
}

export function toSearch(s: MapState): string {
  const p = new URLSearchParams();
  p.set("z", s.view.zoom.toFixed(2));
  if (s.coords === "hash") {
    p.set("h", hashOf(s.view.lat, s.view.lon));
  } else {
    p.set("lat", s.view.lat.toFixed(5));
    p.set("lon", s.view.lon.toFixed(5));
    p.set("loc", "ll");
  }
  p.set("slr", String(s.slr));
  p.set("sto", String(s.storm));
  const lyr = [
    s.layers.fldhazd && "ext",
    s.layers.lowfld && "low",
    s.layers.uncertainty && "unc",
  ].filter(Boolean);
  p.set("lyr", lyr.join(","));
  if (s.opacity !== DEFAULTS.opacity) p.set("op", s.opacity.toFixed(2));
  if (s.basemap !== DEFAULTS.basemap) p.set("bm", s.basemap);
  if (s.themeMode !== "system") p.set("th", s.themeMode);
  if (s.units !== "m") p.set("u", s.units);
  if (s.compare) {
    p.set("cmp", "1");
    p.set("csl", String(s.cslr));
    p.set("cst", String(s.cstorm));
  }
  return p.toString();
}

export const useMapStore = create<MapState & Actions>()((set) => ({
  ...(typeof window !== "undefined" ? fromSearch(window.location.search) : DEFAULTS),
  set: (patch) => set(patch.themeMode ? { ...patch, theme: resolveTheme(patch.themeMode) } : patch),
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
}));

// Keep the address bar in sync so every view is shareable.
if (typeof window !== "undefined") {
  // globals.css keys the UI palette off <html data-theme>.
  const applyTheme = (t: Theme) => {
    document.documentElement.dataset.theme = t;
  };
  applyTheme(useMapStore.getState().theme);
  // In "system" mode, follow OS color-scheme changes while the page is open.
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
    const { themeMode, set } = useMapStore.getState();
    if (themeMode === "system") set({ theme: e.matches ? "dark" : "light" });
  });
  useMapStore.subscribe((s, prev) => {
    if (s.theme !== prev.theme) applyTheme(s.theme);
    // Remember an explicit light/dark pick for later visits.
    if (s.themeMode !== prev.themeMode && s.themeMode !== "system") {
      try {
        window.localStorage.setItem(THEME_KEY, s.themeMode);
      } catch {
        // Storage can be blocked (private mode); the pick just won't persist.
      }
    }
  });
  let t: ReturnType<typeof setTimeout> | undefined;
  useMapStore.subscribe((s) => {
    clearTimeout(t);
    t = setTimeout(() => {
      const qs = toSearch(s);
      if (window.location.search.slice(1) !== qs) {
        window.history.replaceState(window.history.state, "", `${window.location.pathname}?${qs}`);
      }
    }, 250);
  });
}
