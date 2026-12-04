// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as hh from "@/lib/hexhash";
import { encodeState, type StateFields } from "@/lib/statehash";
import { SLR_STEPS, STORMS } from "@/lib/scenarios";
import type { MapState } from "./store";

type Store = typeof import("./store");
type MqlListener = (e: { matches: boolean }) => void;

const THEME_KEY = "coastal-hazard-theme";

/** Replace window.matchMedia with one whose dark-mode answer and listeners the test controls. */
function stubMatchMedia(dark: boolean) {
  const listeners: MqlListener[] = [];
  const mql = {
    matches: dark,
    addEventListener: vi.fn((_type: string, fn: MqlListener) => listeners.push(fn)),
  };
  const fn = vi.fn(() => mql);
  vi.stubGlobal("matchMedia", fn);
  window.matchMedia = fn as unknown as typeof window.matchMedia;
  return {
    mql,
    fn,
    /** Simulate an OS color-scheme change. */
    change(matches: boolean) {
      mql.matches = matches;
      for (const l of listeners) l({ matches });
    },
  };
}

/** Replace localStorage with one whose getItem and setItem both run `impl` (e.g. throw, as in private mode). */
function stubStorage(impl: () => string | null) {
  const storage = { getItem: vi.fn(impl), setItem: vi.fn(impl), removeItem: vi.fn(), clear: vi.fn() };
  vi.stubGlobal("localStorage", storage);
  return storage;
}

/** Point the page at `search`, then import a fresh store (it reads the URL at creation). */
async function load(search = ""): Promise<Store> {
  window.history.replaceState(null, "", `/${search ? `?${search}` : ""}`);
  vi.resetModules();
  return import("./store");
}

const realMatchMedia = window.matchMedia;

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  stubMatchMedia(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.matchMedia = realMatchMedia;
});

const FIELDS: StateFields = {
  zoom: 12.34,
  slr: 150,
  storm: 20,
  compare: true,
  cslr: 25,
  cstorm: 100,
  layers: { fldhazd: true, lowfld: false, uncertainty: true },
  opacity: 0.5,
  basemap: "satellite",
  themeMode: "dark",
  units: "ft",
};

const H = { lat: 36.6, lon: -121.9 };
const P = { lat: 34.01, lon: -118.5 };
const hashOf = (lat: number, lon: number) => hh.encode(lat, lon, hh.MAX_LEVEL);
const near = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  expect(a.lat).toBeCloseTo(b.lat, 4);
  expect(a.lon).toBeCloseTo(b.lon, 4);
};
const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

describe("fromSearch with an s code", () => {
  it("reads s, h and p", async () => {
    const { fromSearch } = await load();
    const st = fromSearch(qs({ h: hashOf(H.lat, H.lon), s: encodeState(FIELDS), p: hashOf(P.lat, P.lon) }));
    expect(st).toMatchObject({
      slr: 150,
      storm: 20,
      compare: true,
      cslr: 25,
      cstorm: 100,
      layers: FIELDS.layers,
      opacity: 0.5,
      basemap: "satellite",
      themeMode: "dark",
      theme: "dark",
      units: "ft",
    });
    expect(st.view.zoom).toBe(12.34);
    near(st.view, H);
    near(st.probe!, P);
  });

  it("explicit light theme in the code wins over a saved pick", async () => {
    const { fromSearch } = await load();
    window.localStorage.setItem(THEME_KEY, "dark");
    const st = fromSearch(qs({ s: encodeState({ ...FIELDS, themeMode: "light" }) }));
    expect(st.themeMode).toBe("light");
    expect(st.theme).toBe("light");
  });

  it('"system" in the code uses the saved pick, else the OS', async () => {
    const { fromSearch } = await load();
    const s = encodeState({ ...FIELDS, themeMode: "system" });

    window.localStorage.setItem(THEME_KEY, "dark");
    expect(fromSearch(qs({ s }))).toMatchObject({ themeMode: "dark", theme: "dark" });

    window.localStorage.setItem(THEME_KEY, "bogus");
    expect(fromSearch(qs({ s }))).toMatchObject({ themeMode: "system", theme: "light" });

    window.localStorage.removeItem(THEME_KEY);
    stubMatchMedia(true);
    expect(fromSearch(qs({ s }))).toMatchObject({ themeMode: "system", theme: "dark" });
  });

  it("falls back to lat/lon when h is missing, invalid or off the map", async () => {
    const { fromSearch, DEFAULT_VIEW } = await load();
    const s = encodeState(FIELDS);
    const legacy = { lat: "36.5", lon: "-121.5" };
    for (const h of [undefined, "not-a-hash!", hashOf(89, 0), hashOf(-89, 10)]) {
      const st = fromSearch(qs({ s, ...legacy, ...(h ? { h } : {}) }));
      expect(st.view).toEqual({ lat: 36.5, lon: -121.5, zoom: 12.34 });
    }
    // No center at all: the default view's center.
    expect(fromSearch(qs({ s })).view).toEqual({ lat: DEFAULT_VIEW.lat, lon: DEFAULT_VIEW.lon, zoom: 12.34 });
  });

  it("ignores out-of-range or junk lat/lon", async () => {
    const { fromSearch, DEFAULT_VIEW } = await load();
    const s = encodeState(FIELDS);
    for (const [lat, lon] of [
      ["85", "180"],
      ["-85", "-180"],
      ["abc", "Infinity"],
    ]) {
      const st = fromSearch(qs({ s, lat, lon }));
      expect(st.view).toEqual({ lat: DEFAULT_VIEW.lat, lon: DEFAULT_VIEW.lon, zoom: 12.34 });
    }
  });

  it("reads empty numeric params as 0 (current behavior: Number(\"\") is 0)", async () => {
    const { fromSearch } = await load();
    expect(fromSearch(qs({ s: encodeState(FIELDS), lat: "", lon: "" })).view).toEqual({ lat: 0, lon: 0, zoom: 12.34 });
    expect(fromSearch(qs({ slr: "", z: "" }))).toMatchObject({ slr: 0, view: { zoom: 0 } });
  });

  it("drops p when it is missing, invalid or off the map", async () => {
    const { fromSearch } = await load();
    const s = encodeState(FIELDS);
    expect(fromSearch(qs({ s })).probe).toBeNull();
    expect(fromSearch(qs({ s, p: "" })).probe).toBeNull();
    expect(fromSearch(qs({ s, p: "!!!" })).probe).toBeNull();
    expect(fromSearch(qs({ s, p: hashOf(89, 0) })).probe).toBeNull();
    expect(fromSearch(qs({ s, p: hashOf(-89, 0) })).probe).toBeNull();
  });
});

describe("fromSearch with legacy params", () => {
  it("junk or empty input gives the defaults", async () => {
    const { fromSearch, DEFAULT_VIEW } = await load();
    const defaults = {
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
      view: DEFAULT_VIEW,
      probe: null,
    };
    expect(fromSearch("")).toEqual(defaults);
    expect(fromSearch("?")).toEqual(defaults);
    expect(fromSearch("garbage&&=&%%")).toEqual(defaults);
    expect(fromSearch(qs({ s: "short" }))).toEqual(defaults);
    expect(fromSearch(qs({ s: "!!!!!!!" }))).toEqual(defaults);
    expect(fromSearch(qs({ s: "" }))).toEqual(defaults);
    expect(
      fromSearch(
        qs({
          s: "x",
          z: "nope",
          slr: "33",
          sto: "7",
          lyr: "",
          cmp: "yes",
          csl: "-1",
          cst: "abc",
          bm: "moon",
          th: "blue",
          u: "yards",
          op: "2",
          lat: "x",
          lon: "y",
          h: "?",
          p: "?",
        }),
      ),
    ).toEqual(defaults);
  });

  it("an invalid s falls back to the legacy params", async () => {
    const { fromSearch } = await load();
    expect(fromSearch(qs({ s: "zzzzzzz", slr: "50" })).slr).toBe(50);
    expect(fromSearch(qs({ s: "_______", slr: "50" })).slr).toBe(50);
  });

  it("z: zoom within 0..22", async () => {
    const { fromSearch } = await load();
    const z = (v: string) => fromSearch(qs({ z: v })).view.zoom;
    expect(z("0")).toBe(0);
    expect(z("22")).toBe(22);
    expect(z("13.5")).toBe(13.5);
    expect(z("-1")).toBe(9.2);
    expect(z("23")).toBe(9.2);
    expect(z("x")).toBe(9.2);
  });

  it("slr and csl: only the SLR steps", async () => {
    const { fromSearch } = await load();
    for (const v of SLR_STEPS) {
      expect(fromSearch(qs({ slr: String(v) })).slr).toBe(v);
      expect(fromSearch(qs({ csl: String(v) })).cslr).toBe(v);
    }
    expect(fromSearch(qs({ slr: "60" })).slr).toBe(100);
    expect(fromSearch(qs({ csl: "60" })).cslr).toBe(0);
    expect(fromSearch(qs({ csl: "NaN" })).cslr).toBe(0);
  });

  it("sto and cst: only the storm values", async () => {
    const { fromSearch } = await load();
    for (const { value } of STORMS) {
      expect(fromSearch(qs({ sto: String(value) })).storm).toBe(value);
      expect(fromSearch(qs({ cst: String(value) })).cstorm).toBe(value);
    }
    expect(fromSearch(qs({ sto: "50" })).storm).toBe(1);
    expect(fromSearch(qs({ cst: "50" })).cstorm).toBe(0);
  });

  it("cmp: compare only when 1", async () => {
    const { fromSearch } = await load();
    expect(fromSearch(qs({ cmp: "1" })).compare).toBe(true);
    expect(fromSearch(qs({ cmp: "0" })).compare).toBe(false);
    expect(fromSearch(qs({ cmp: "true" })).compare).toBe(false);
  });

  it("lyr: a comma list of ext, low, unc", async () => {
    const { fromSearch } = await load();
    const lyr = (v: string) => fromSearch(qs({ lyr: v })).layers;
    expect(lyr("ext,low,unc")).toEqual({ fldhazd: true, lowfld: true, uncertainty: true });
    expect(lyr("ext")).toEqual({ fldhazd: true, lowfld: false, uncertainty: false });
    expect(lyr("low,unc")).toEqual({ fldhazd: false, lowfld: true, uncertainty: true });
    expect(lyr("none")).toEqual({ fldhazd: false, lowfld: false, uncertainty: false });
  });

  it("op: opacity within 0.1..1", async () => {
    const { fromSearch } = await load();
    const op = (v: string) => fromSearch(qs({ op: v })).opacity;
    expect(op("0.1")).toBe(0.1);
    expect(op("1")).toBe(1);
    expect(op("0.4")).toBe(0.4);
    expect(op("0.05")).toBe(0.75);
    expect(op("1.1")).toBe(0.75);
  });

  it("bm: flat, satellite, topo; dark means the dark flat map", async () => {
    const { fromSearch } = await load();
    expect(fromSearch(qs({ bm: "flat" }))).toMatchObject({ basemap: "flat", themeMode: "system" });
    expect(fromSearch(qs({ bm: "satellite" })).basemap).toBe("satellite");
    expect(fromSearch(qs({ bm: "topo" })).basemap).toBe("topo");
    expect(fromSearch(qs({ bm: "moon" })).basemap).toBe("topo");
    expect(fromSearch(qs({ bm: "dark" }))).toMatchObject({ basemap: "flat", themeMode: "dark", theme: "dark" });
    // An explicit th wins over bm=dark.
    expect(fromSearch(qs({ bm: "dark", th: "light" }))).toMatchObject({ basemap: "flat", themeMode: "light" });
  });

  it("th: light or dark, then the saved pick, then the OS", async () => {
    const { fromSearch } = await load();
    expect(fromSearch(qs({ th: "dark" }))).toMatchObject({ themeMode: "dark", theme: "dark" });
    expect(fromSearch(qs({ th: "light" }))).toMatchObject({ themeMode: "light", theme: "light" });
    window.localStorage.setItem(THEME_KEY, "light");
    expect(fromSearch(qs({ th: "blue" }))).toMatchObject({ themeMode: "light", theme: "light" });
    window.localStorage.removeItem(THEME_KEY);
    stubMatchMedia(true);
    expect(fromSearch(qs({ th: "blue" }))).toMatchObject({ themeMode: "system", theme: "dark" });
  });

  it("u: ft, else m", async () => {
    const { fromSearch } = await load();
    expect(fromSearch(qs({ u: "ft" })).units).toBe("ft");
    expect(fromSearch(qs({ u: "m" })).units).toBe("m");
    expect(fromSearch(qs({ u: "in" })).units).toBe("m");
  });

  it("center from h, else lat/lon; p for the point", async () => {
    const { fromSearch } = await load();
    near(fromSearch(qs({ h: hashOf(H.lat, H.lon), lat: "1", lon: "2" })).view, H);
    expect(fromSearch(qs({ lat: "36.5", lon: "-121.5", z: "11" })).view).toEqual({ lat: 36.5, lon: -121.5, zoom: 11 });
    near(fromSearch(qs({ p: hashOf(P.lat, P.lon) })).probe!, P);
  });

  it("treats a localStorage that throws as no saved pick", async () => {
    const { fromSearch } = await load();
    const storage = stubStorage(() => {
      throw new Error("blocked");
    });
    expect(fromSearch("").themeMode).toBe("system");
    expect(fromSearch(qs({ s: encodeState({ ...FIELDS, themeMode: "system" }) })).themeMode).toBe("system");
    expect(storage.getItem).toHaveBeenCalledTimes(2);
  });

  it("without matchMedia, system resolves to light", async () => {
    const { fromSearch } = await load();
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    expect(fromSearch("").theme).toBe("light");
  });
});

describe("toSearch", () => {
  const state = (o: Partial<MapState> = {}): MapState => ({
    slr: 150,
    storm: 20,
    compare: true,
    cslr: 25,
    cstorm: 100,
    layers: { fldhazd: true, lowfld: false, uncertainty: true },
    opacity: 0.5,
    basemap: "satellite",
    themeMode: "dark",
    theme: "dark",
    units: "ft",
    view: { ...H, zoom: 12.34 },
    probe: null,
    ...o,
  });

  it("writes h and s, and p only while a point is selected", async () => {
    const { toSearch, hashOf: storeHash } = await load();
    const without = new URLSearchParams(toSearch(state()));
    expect([...without.keys()]).toEqual(["h", "s"]);
    expect(without.get("h")).toBe(storeHash(H.lat, H.lon));
    expect(without.get("h")).toHaveLength(9);
    expect(without.get("s")).toBe(encodeState(FIELDS));

    const withP = new URLSearchParams(toSearch(state({ probe: P })));
    expect([...withP.keys()]).toEqual(["h", "s", "p"]);
    expect(withP.get("p")).toBe(hashOf(P.lat, P.lon));
  });

  it("round trips through fromSearch", async () => {
    const { toSearch, fromSearch } = await load();
    for (const x of [
      state(),
      state({ probe: P }),
      state({ themeMode: "light", theme: "light", basemap: "flat", units: "m", compare: false }),
      state({ layers: { fldhazd: false, lowfld: true, uncertainty: false }, opacity: 1, slr: 0, storm: 0 }),
    ]) {
      const back = fromSearch(toSearch(x));
      const { view, probe, ...rest } = back;
      const { view: v0, probe: p0, ...rest0 } = x;
      expect(rest).toEqual(rest0);
      expect(view.zoom).toBe(v0.zoom);
      near(view, v0);
      if (p0) near(probe!, p0);
      else expect(probe).toBeNull();
      // And it is stable: encoding the decoded state gives the same link.
      expect(toSearch(back)).toBe(toSearch(x));
    }
  });
});

describe("useMapStore", () => {
  it("starts from the page URL", async () => {
    const { useMapStore } = await load(qs({ h: hashOf(H.lat, H.lon), s: encodeState(FIELDS), p: hashOf(P.lat, P.lon) }));
    const st = useMapStore.getState();
    expect(st).toMatchObject({ slr: 150, storm: 20, basemap: "satellite", theme: "dark", units: "ft" });
    near(st.probe!, P);
  });

  it("set patches state; a themeMode resolves the theme", async () => {
    const { useMapStore } = await load();
    const { set } = useMapStore.getState();
    set({ slr: 200, units: "ft" });
    expect(useMapStore.getState()).toMatchObject({ slr: 200, units: "ft", theme: "light" });
    set({ themeMode: "dark" });
    expect(useMapStore.getState()).toMatchObject({ themeMode: "dark", theme: "dark" });
    stubMatchMedia(true);
    set({ themeMode: "light" });
    expect(useMapStore.getState().theme).toBe("light");
    set({ themeMode: "system" });
    expect(useMapStore.getState()).toMatchObject({ themeMode: "system", theme: "dark" });
  });

  it("toggleLayer flips one layer", async () => {
    const { useMapStore } = await load();
    const { toggleLayer } = useMapStore.getState();
    toggleLayer("lowfld");
    expect(useMapStore.getState().layers).toEqual({ fldhazd: true, lowfld: false, uncertainty: true });
    toggleLayer("uncertainty");
    toggleLayer("fldhazd");
    expect(useMapStore.getState().layers).toEqual({ fldhazd: false, lowfld: false, uncertainty: false });
    toggleLayer("lowfld");
    expect(useMapStore.getState().layers.lowfld).toBe(true);
  });

  it("uses the defaults outside the browser and has no side effects", async () => {
    vi.stubGlobal("window", undefined);
    vi.resetModules();
    const { useMapStore, DEFAULT_VIEW } = await import("./store");
    const st = useMapStore.getState();
    expect(st).toMatchObject({ slr: 100, storm: 1, basemap: "topo", themeMode: "system", theme: "light" });
    expect(st.view).toEqual(DEFAULT_VIEW);
    expect(document.documentElement.dataset.theme).toBeUndefined();
    // With no window, "system" resolves to light.
    st.set({ themeMode: "system" });
    expect(useMapStore.getState().theme).toBe("light");
  });
});

describe("store side effects", () => {
  it("applies the theme to <html data-theme> at start and on change", async () => {
    const { useMapStore } = await load(qs({ th: "dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    useMapStore.getState().set({ themeMode: "light" });
    expect(document.documentElement.dataset.theme).toBe("light");
    // A change that leaves the theme alone does not touch it.
    document.documentElement.dataset.theme = "marker";
    useMapStore.getState().set({ slr: 0 });
    expect(document.documentElement.dataset.theme).toBe("marker");
  });

  it("saves an explicit light/dark pick, not system", async () => {
    const { useMapStore } = await load();
    const { set } = useMapStore.getState();
    set({ themeMode: "dark" });
    expect(window.localStorage.getItem(THEME_KEY)).toBe("dark");
    set({ themeMode: "light" });
    expect(window.localStorage.getItem(THEME_KEY)).toBe("light");
    set({ themeMode: "system" });
    expect(window.localStorage.getItem(THEME_KEY)).toBe("light");
    // Same mode again: nothing to save.
    const storage = stubStorage(() => null);
    set({ themeMode: "system" });
    set({ slr: 25 });
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("survives storage that throws on save", async () => {
    const { useMapStore } = await load();
    const storage = stubStorage(() => {
      throw new Error("QuotaExceeded");
    });
    expect(() => useMapStore.getState().set({ themeMode: "dark" })).not.toThrow();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(useMapStore.getState().theme).toBe("dark");
  });

  it("follows OS color-scheme changes only in system mode", async () => {
    const mm = stubMatchMedia(false);
    const { useMapStore } = await load();
    expect(mm.fn).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
    expect(mm.mql.addEventListener).toHaveBeenCalledWith("change", expect.any(Function));

    mm.change(true);
    expect(useMapStore.getState()).toMatchObject({ themeMode: "system", theme: "dark" });
    expect(document.documentElement.dataset.theme).toBe("dark");
    mm.change(false);
    expect(useMapStore.getState().theme).toBe("light");

    useMapStore.getState().set({ themeMode: "light" });
    mm.change(true);
    expect(useMapStore.getState()).toMatchObject({ themeMode: "light", theme: "light" });
  });

  it("loads without matchMedia", async () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    const { useMapStore } = await load();
    expect(useMapStore.getState().theme).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("writes the URL with replaceState, debounced by 250 ms", async () => {
    const { useMapStore, toSearch } = await load();
    vi.useFakeTimers();
    const replace = vi.spyOn(window.history, "replaceState");
    const { set } = useMapStore.getState();

    set({ slr: 50 });
    vi.advanceTimersByTime(200);
    set({ storm: 20 });
    vi.advanceTimersByTime(200);
    expect(replace).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(replace).toHaveBeenCalledTimes(1);
    const expected = toSearch(useMapStore.getState());
    expect(replace).toHaveBeenCalledWith(window.history.state, "", `/?${expected}`);
    expect(window.location.search).toBe(`?${expected}`);
  });

  it("skips replaceState when the URL already matches", async () => {
    const { useMapStore } = await load();
    vi.useFakeTimers();
    useMapStore.getState().set({ probe: P });
    vi.advanceTimersByTime(250);
    const replace = vi.spyOn(window.history, "replaceState");
    // A new state object with the same shareable values gives the same query string.
    useMapStore.getState().set({ probe: { ...useMapStore.getState().probe! } });
    vi.advanceTimersByTime(250);
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps the page path", async () => {
    window.history.replaceState(null, "", "/sub/page");
    vi.resetModules();
    const { useMapStore, toSearch } = await import("./store");
    vi.useFakeTimers();
    useMapStore.getState().set({ units: "ft" });
    vi.advanceTimersByTime(250);
    expect(window.location.pathname).toBe("/sub/page");
    expect(window.location.search).toBe(`?${toSearch(useMapStore.getState())}`);
  });
});
