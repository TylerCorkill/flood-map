import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FakeMap, FakeMarker, resetMaplibreFakes } from "../../test/fakes/maplibre";
import { useMapStore, type MapState } from "@/state/store";
import FloodMap from "./FloodMap";

vi.mock("maplibre-gl", async () => (await import("../../test/fakes/maplibre")).maplibreMock());
vi.mock("maplibre-contour", () => {
  class DemSource {
    sharedDemProtocolUrl = "dem-shared://{z}/{x}/{y}";
    setupMaplibre = vi.fn();
    contourProtocolUrl = vi.fn(() => "dem-contour://{z}/{x}/{y}");
  }
  return { default: { DemSource } };
});
// The probe card's tile reads never settle here; ProbeCard has its own tests.
vi.mock("@/lib/tiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tiles")>()),
  probeLocation: vi.fn(() => new Promise(() => {})),
}));

// The real MapCanvas, except that a test can hold back the primary map's onReady, to check
// what FloodMap does before map A exists.
const ctl = vi.hoisted(() => ({ holdPrimaryReady: false }));
vi.mock("@/components/map/MapCanvas", async (importOriginal) => {
  const Real = (await importOriginal<typeof import("@/components/map/MapCanvas")>()).default;
  return {
    default: (p: Parameters<typeof Real>[0]) =>
      createElement(Real, { ...p, onReady: ctl.holdPrimaryReady && p.primary ? undefined : p.onReady }),
  };
});

const initial = useMapStore.getState();
let desktop = false;
let innerHeight = 1000;

function setup(state: Partial<MapState> = {}) {
  useMapStore.setState({ ...state });
  const utils = render(<FloodMap />);
  const aside = screen.getByRole("complementary", { name: "Map controls" });
  const header = aside.firstElementChild as HTMLElement;
  return { ...utils, aside, header };
}

const mapA = () => FakeMap.instances.find((m) => m.controls.length === 3)!;
const mapB = () => FakeMap.instances.filter((m) => m.controls.length === 1 && !m.removed).at(-1)!;
const sheetH = (aside: HTMLElement) => aside.style.getPropertyValue("--sheet-h");
const store = () => useMapStore.getState();
const searchBox = () => screen.getByRole("combobox", { name: /Search for an address/ });
/** A span whose whole text is `text` (the compare labels mix <b> and text). */
const label = (text: string) => screen.getByText((_, el) => el?.tagName === "SPAN" && el.textContent === text);

/** A pointer event with a chosen timeStamp, dispatched on `target`. */
function pointer(target: EventTarget, type: string, o: { y?: number; x?: number; t?: number; id?: number; button?: number }) {
  const ev = new PointerEvent(type, {
    bubbles: true,
    clientX: o.x ?? 0,
    clientY: o.y ?? 0,
    pointerId: o.id ?? 1,
    button: o.button ?? 0,
  });
  // Not 0: React replaces a falsy timeStamp with Date.now().
  Object.defineProperty(ev, "timeStamp", { value: o.t ?? 1 });
  act(() => {
    target.dispatchEvent(ev);
  });
}

/** Drag the sheet header from y0 through ys (each step 100 ms apart unless t given). */
function drag(header: HTMLElement, y0: number, steps: { y: number; t: number }[], up?: { y: number; t: number }) {
  pointer(header, "pointerdown", { y: y0, t: 1 });
  for (const s of steps) pointer(window, "pointermove", { y: s.y, t: s.t });
  const last = up ?? steps.at(-1)!;
  pointer(window, "pointerup", { y: last.y, t: last.t });
}

beforeEach(() => {
  resetMaplibreFakes();
  ctl.holdPrimaryReady = false;
  desktop = false;
  innerHeight = 1000;
  useMapStore.setState({ ...initial, compare: false, probe: null, slr: 100, storm: 1, cslr: 0, cstorm: 0, units: "ft" }, true);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({ matches: q.includes("min-width: 768px") ? desktop : false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
  vi.spyOn(window, "innerHeight", "get").mockImplementation(() => innerHeight);
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(700);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("FloodMap", () => {
  it("renders the primary map, the panel and the hint", () => {
    setup();
    expect(FakeMap.instances).toHaveLength(1);
    expect(mapA().controls).toHaveLength(3);
    expect(screen.getByText(/Click or tap the map/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Point Blue’s download page" })).toHaveAttribute("target", "_blank");
    expect(screen.queryByRole("button", { name: "Drag to compare scenarios" })).toBeNull();
  });

  describe("scenario controls", () => {
    it("the desktop controls and the mobile stepper both set scenario A", () => {
      setup();
      fireEvent.click(screen.getByRole("radio", { name: "100-yr" }));
      expect(store().storm).toBe(100);
      fireEvent.click(screen.getByRole("button", { name: "More sea level rise" }));
      expect(store().slr).toBe(150);
      expect(screen.queryByRole("heading", { name: "Scenario A (left)" })).toBeNull();
    });

    it("compare mode adds scenario B controls in both places", () => {
      setup({ compare: true, cslr: 50, cstorm: 20 });
      expect(screen.getByRole("heading", { name: "Scenario A (left)" })).toBeInTheDocument();
      const b = screen.getByRole("heading", { name: "Scenario B (right)" }).closest("section")!;
      fireEvent.click(within(b).getByRole("radio", { name: "None" }));
      expect(store()).toMatchObject({ cslr: 50, cstorm: 0, storm: 1 });
      fireEvent.change(within(b).getByRole("slider"), { target: { value: "7" } });
      expect(store()).toMatchObject({ cslr: 500, cstorm: 0, slr: 100 });

      const stepB = screen.getByRole("group", { name: "B · Sea level rise" });
      fireEvent.click(within(stepB).getByRole("button", { name: "Less sea level rise" }));
      expect(store()).toMatchObject({ cslr: 200, cstorm: 0 });
      fireEvent.change(screen.getByRole("combobox", { name: "B · Storm" }), { target: { value: "100" } });
      expect(store()).toMatchObject({ cslr: 200, cstorm: 100 });
      expect(screen.getByRole("group", { name: "A · Sea level rise" })).toBeInTheDocument();
    });
  });

  describe("compare", () => {
    it("the switch adds a second, linked map with labels and a swipe handle", () => {
      setup();
      const toggle = screen.getByRole("switch", { name: "Compare two scenarios" });
      expect(toggle).toHaveAttribute("aria-checked", "false");
      fireEvent.click(toggle);
      expect(store().compare).toBe(true);
      expect(toggle).toHaveAttribute("aria-checked", "true");
      expect(FakeMap.instances).toHaveLength(2);
      expect(label("A · 3.3 ft SLR · annual storm")).toBeInTheDocument();
      expect(label("B · 0 ft SLR · no storm")).toBeInTheDocument();

      const a = mapA();
      const b = mapB();
      // B starts at A's camera and both follow each other.
      expect(b.getCenter().toArray()).toEqual(a.getCenter().toArray());
      a.jumpTo({ center: [-120, 36], zoom: 8 });
      expect(b.getCenter().toArray()).toEqual([-120, 36]);
      expect(b.getZoom()).toBe(8);
      b.jumpTo({ center: [-119, 35], zoom: 9 });
      expect(a.getCenter().toArray()).toEqual([-119, 35]);
      expect(a.getZoom()).toBe(9);
      // Only A writes the view.
      expect(store().view).toEqual({ lon: -119, lat: 35, zoom: 9 });

      fireEvent.click(toggle);
      expect(store().compare).toBe(false);
      expect(b.removed).toBe(true);
      expect(screen.queryByRole("button", { name: "Drag to compare scenarios" })).toBeNull();
      // Unlinked: moving A no longer touches the removed B.
      const bJumps = b.callsOf("jumpTo").length;
      a.jumpTo({ center: [-118, 34] });
      expect(b.callsOf("jumpTo").length).toBe(bJumps);
    });

    it("turning compare on twice relinks the new map", () => {
      setup();
      const toggle = screen.getByRole("switch", { name: "Compare two scenarios" });
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      const b = mapB();
      mapA().jumpTo({ center: [-117, 33] });
      expect(b.getCenter().toArray()).toEqual([-117, 33]);
    });

    it("the swipe handle follows the pointer between 5% and 95%", () => {
      setup({ compare: true });
      const handle = screen.getByRole("button", { name: "Drag to compare scenarios" });
      const clip = () => (mapB().options.container as HTMLElement).parentElement!.style.clipPath;
      const left = () => (handle.parentElement as HTMLElement).style.left;
      expect(left()).toBe("50%");
      // Moves before a press are ignored.
      pointer(window, "pointermove", { x: 300 });
      expect(left()).toBe("50%");
      const capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
      fireEvent.pointerDown(handle, { pointerId: 7 });
      expect(capture).toHaveBeenCalledWith(7);
      pointer(window, "pointermove", { x: 300 });
      expect(left()).toBe("30%");
      expect(clip()).toBe("inset(0 0 0 30%)");
      pointer(window, "pointermove", { x: 10 });
      expect(left()).toBe("5%");
      pointer(window, "pointermove", { x: 990 });
      expect(left()).toBe("95%");
      pointer(window, "pointerup", {});
      pointer(window, "pointermove", { x: 500 });
      expect(left()).toBe("95%");
    });

    it("the swipe handle moves 2% per arrow key, within 5% to 95%", () => {
      setup({ compare: true });
      const handle = screen.getByRole("button", { name: "Drag to compare scenarios" });
      const left = () => (handle.parentElement as HTMLElement).style.left;
      fireEvent.keyDown(handle, { key: "ArrowLeft" });
      expect(left()).toBe("48%");
      fireEvent.keyDown(handle, { key: "ArrowRight" });
      fireEvent.keyDown(handle, { key: "ArrowRight" });
      expect(left()).toBe("52%");
      fireEvent.keyDown(handle, { key: "Enter" });
      expect(left()).toBe("52%");
      for (let i = 0; i < 30; i++) fireEvent.keyDown(handle, { key: "ArrowRight" });
      expect(left()).toBe("95%");
      for (let i = 0; i < 60; i++) fireEvent.keyDown(handle, { key: "ArrowLeft" });
      expect(left()).toBe("5%");
    });

    it("map B is not linked when map A isn't ready yet", () => {
      ctl.holdPrimaryReady = true;
      setup({ compare: true });
      const [a, b] = FakeMap.instances;
      a.jumpTo({ center: [-116, 32] });
      expect(b.getCenter().toArray()).not.toEqual([-116, 32]);
    });
  });

  describe("probe", () => {
    it("a map click selects the point, shows the card and drops a marker", () => {
      setup();
      act(() => {
        mapA().fire("click", { lngLat: { lng: -122.3, lat: 37.7 } });
      });
      expect(store().probe).toEqual({ lon: -122.3, lat: 37.7 });
      expect(screen.getByRole("heading", { name: "Flood outlook at this point" })).toBeInTheDocument();
      expect(FakeMarker.instances).toHaveLength(1);
      const [m] = FakeMarker.instances;
      expect(m.map).toBe(mapA());
      expect(m.lngLat?.toArray()).toEqual([-122.3, 37.7]);
      expect((m.options.element as HTMLElement).className).toContain("rounded-full");
    });

    it("in compare mode both maps get a marker; markers go when the point is closed", () => {
      setup({ compare: true, probe: { lon: -122, lat: 37 } });
      const live = () => FakeMarker.instances.filter((m) => !m.removed);
      expect(live().map((m) => m.map)).toEqual([mapA(), mapB()]);
      fireEvent.click(screen.getByRole("switch", { name: "Compare two scenarios" }));
      expect(live().map((m) => m.map)).toEqual([mapA()]);
      fireEvent.click(screen.getByRole("button", { name: "Close flood outlook" }));
      expect(store().probe).toBeNull();
      expect(live()).toEqual([]);
      expect(screen.getByText(/Click or tap the map/)).toBeInTheDocument();
    });

    it("picking a cell in the card sets scenario A", () => {
      setup({ probe: { lon: -122, lat: 37 } });
      fireEvent.click(screen.getByRole("button", { name: /^16\.4 ft, 20-year storm/ }));
      expect(store()).toMatchObject({ slr: 500, storm: 20 });
    });

    it("no marker before map A is ready", () => {
      ctl.holdPrimaryReady = true;
      setup({ probe: { lon: -122, lat: 37 } });
      expect(FakeMarker.instances).toEqual([]);
    });
  });

  describe("search", () => {
    function stubPhoton(extent?: [number, number, number, number]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          json: async () => ({
            features: [
              { properties: { name: "Alameda", countrycode: "US", state: "California", extent }, geometry: { coordinates: [-122.26, 37.77] } },
            ],
          }),
        })),
      );
    }
    async function pick() {
      const input = searchBox();
      fireEvent.change(input, { target: { value: "Ala" } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(store().probe).not.toBeNull());
    }

    it("an area result fits its box and selects its point", async () => {
      stubPhoton([-122.34, 37.8, -122.22, 37.75]);
      setup();
      await pick();
      expect(mapA().fitBounds).toHaveBeenCalledWith([-122.34, 37.75, -122.22, 37.8], { maxZoom: 15, padding: 40, duration: 1200 });
      expect(mapA().flyTo).not.toHaveBeenCalled();
      expect(store().probe).toEqual({ lon: -122.26, lat: 37.77 });
    });

    it.each([
      ["a point result", undefined],
      ["a tiny area", [-122.261, 37.771, -122.26, 37.77] as [number, number, number, number]],
    ])("%s flies to zoom 15", async (_, extent) => {
      stubPhoton(extent);
      setup();
      await pick();
      expect(mapA().flyTo).toHaveBeenCalledWith({ center: [-122.26, 37.77], zoom: 15, duration: 1200 });
      expect(mapA().fitBounds).not.toHaveBeenCalled();
    });

    it("does nothing before map A is ready", async () => {
      ctl.holdPrimaryReady = true;
      stubPhoton();
      setup();
      const input = searchBox();
      fireEvent.change(input, { target: { value: "Ala" } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(input).toHaveValue("Alameda"));
      expect(store().probe).toBeNull();
    });
  });

  describe("bottom sheet", () => {
    it("starts open at 70dvh until measured", () => {
      const { aside } = setup();
      expect(sheetH(aside)).toBe("70dvh");
      expect(aside.className).toContain("transition-[max-height]");
    });

    function measure(aside: HTMLElement, o: { top: number; headerBottom: number; scenarioBottom: number; basemapBottom: number; scenarioShown: boolean }) {
      const header = aside.firstElementChild as HTMLElement;
      const top = header.firstElementChild as HTMLElement;
      const body = aside.querySelector<HTMLElement>("#panel-body")!;
      const basemap = body.children[0] as HTMLElement;
      const scenario = body.children[1] as HTMLElement;
      const rect = (el: HTMLElement, r: Partial<DOMRect>) => vi.spyOn(el, "getBoundingClientRect").mockReturnValue(r as DOMRect);
      rect(aside, { top: o.top });
      rect(top, { bottom: o.headerBottom });
      rect(scenario, { bottom: o.scenarioBottom });
      rect(basemap, { bottom: o.basemapBottom });
      Object.defineProperty(scenario, "offsetParent", { configurable: true, get: () => (o.scenarioShown ? body : null) });
      body.scrollTop = 0;
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
    }

    it("measures the open height to the scenario controls when they show (desktop)", () => {
      const { aside } = setup();
      measure(aside, { top: 100, headerBottom: 172, scenarioBottom: 600, basemapBottom: 300, scenarioShown: true });
      expect(sheetH(aside)).toBe("min(516px, 92dvh)");
    });

    it("measures to the map settings when the scenario controls are hidden (mobile)", () => {
      const { aside } = setup();
      measure(aside, { top: 100, headerBottom: 172, scenarioBottom: 600, basemapBottom: 300, scenarioShown: false });
      expect(sheetH(aside)).toBe("min(216px, 92dvh)");
    });

    it("re-measures on ResizeObserver callbacks and stops listening on unmount", () => {
      const observed: Element[] = [];
      let cb: () => void = () => {};
      const disconnect = vi.fn();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(fn: () => void) {
            cb = fn;
          }
          observe(el: Element) {
            observed.push(el);
          }
          disconnect = disconnect;
        },
      );
      const add = vi.spyOn(window, "addEventListener");
      const remove = vi.spyOn(window, "removeEventListener");
      const { aside, unmount } = setup();
      expect(observed).toHaveLength(4);
      const measureFn = add.mock.calls.find(([t]) => t === "resize")![1];
      vi.spyOn(aside, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);
      act(() => cb());
      expect(sheetH(aside)).toBe("min(16px, 92dvh)");
      unmount();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(remove).toHaveBeenCalledWith("resize", measureFn);
    });

    it("a slow drag resizes the sheet live, then snaps to the nearest point", () => {
      const { aside, header } = setup();
      pointer(header, "pointerdown", { y: 300, t: 1 });
      // Under the 6 px threshold: still a tap.
      pointer(window, "pointermove", { y: 303, t: 100 });
      expect(sheetH(aside)).toBe("70dvh");
      // Another pointer is ignored.
      pointer(window, "pointermove", { y: 600, t: 150, id: 2 });
      pointer(window, "pointerup", { y: 600, t: 150, id: 2 });
      expect(sheetH(aside)).toBe("70dvh");
      pointer(window, "pointermove", { y: 450, t: 1000 });
      expect(sheetH(aside)).toBe("550px");
      expect(aside.className).not.toContain("transition-[max-height]");
      // Two moves with the same timestamp don't divide by zero.
      pointer(window, "pointermove", { y: 455, t: 1000 });
      expect(sheetH(aside)).toBe("545px");
      pointer(window, "pointerup", { y: 455, t: 2000 });
      expect(sheetH(aside)).toBe("70dvh");
      expect(aside.className).toContain("transition-[max-height]");
    });

    it("clamps the live height between collapsed and full", () => {
      const { aside, header } = setup();
      pointer(header, "pointerdown", { y: 300, t: 1 });
      pointer(window, "pointermove", { y: -2000, t: 10000 });
      expect(sheetH(aside)).toBe("920px");
      pointer(window, "pointermove", { y: 2000, t: 20000 });
      expect(sheetH(aside)).toBe("73px");
      pointer(window, "pointerup", { y: 2000, t: 30000 });
      expect(sheetH(aside)).toBe("73px");
    });

    it("snaps to full or collapsed when released near them", () => {
      const { aside, header } = setup();
      drag(header, 300, [{ y: 100, t: 5000 }]);
      expect(sheetH(aside)).toBe("92dvh");
      drag(header, 300, [{ y: 900, t: 5000 }]);
      expect(sheetH(aside)).toBe("73px");
    });

    it("a flick goes to the next snap point in its direction", () => {
      const { aside, header } = setup();
      // Down from open (700) to 500, fast: collapsed.
      drag(header, 300, [{ y: 500, t: 100 }]);
      expect(sheetH(aside)).toBe("73px");
      // Up from a 300 px sheet to 500, fast: open (700) is the next point above.
      Object.defineProperty(aside, "offsetHeight", { configurable: true, get: () => 300 });
      drag(header, 300, [{ y: 100, t: 100 }]);
      expect(sheetH(aside)).toBe("70dvh");
    });

    it("a flick past the last snap point stays there", () => {
      const { aside, header } = setup();
      drag(header, 300, [{ y: -1000, t: 100 }]);
      expect(sheetH(aside)).toBe("92dvh");
      drag(header, 300, [{ y: 2000, t: 100 }]);
      expect(sheetH(aside)).toBe("73px");
    });

    it("a drag swallows the click that ends it; a tap doesn't", () => {
      const { header } = setup();
      const more = screen.getByRole("button", { name: "More sea level rise" });
      drag(header, 300, [{ y: 400, t: 5000 }]);
      fireEvent.click(more);
      expect(store().slr).toBe(100);
      fireEvent.click(more);
      expect(store().slr).toBe(150);
      // A tap (no move past the threshold) leaves clicks alone.
      drag(header, 300, [{ y: 302, t: 100 }]);
      fireEvent.click(more);
      expect(store().slr).toBe(200);
    });

    it("ignores other mouse buttons and desktop widths", () => {
      const { aside, header } = setup();
      pointer(header, "pointerdown", { y: 300, button: 2 });
      pointer(window, "pointermove", { y: 600, t: 5000 });
      expect(sheetH(aside)).toBe("70dvh");
      desktop = true;
      pointer(header, "pointerdown", { y: 300 });
      pointer(window, "pointermove", { y: 600, t: 5000 });
      expect(sheetH(aside)).toBe("70dvh");
    });

    it("selecting a point opens a collapsed sheet, but leaves full alone", async () => {
      const { aside, header } = setup();
      drag(header, 300, [{ y: 2000, t: 100 }]);
      expect(sheetH(aside)).toBe("73px");
      act(() => {
        mapA().fire("click", { lngLat: { lng: -122, lat: 37 } });
      });
      expect(sheetH(aside)).toBe("70dvh");
      drag(header, 300, [{ y: -1000, t: 100 }]);
      act(() => {
        mapA().fire("click", { lngLat: { lng: -121, lat: 37 } });
      });
      expect(sheetH(aside)).toBe("92dvh");

      // The same for a search pick.
      drag(header, 300, [{ y: 2000, t: 100 }]);
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          json: async () => ({ features: [{ properties: { name: "X", countrycode: "US", state: "California" }, geometry: { coordinates: [-120, 36] } }] }),
        })),
      );
      const input = searchBox();
      fireEvent.change(input, { target: { value: "XXX" } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(sheetH(aside)).toBe("70dvh"));
      drag(header, 300, [{ y: -1000, t: 100 }]);
      fireEvent.change(input, { target: { value: "XXXX" } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(store().probe).toEqual({ lon: -120, lat: 36 }));
      expect(sheetH(aside)).toBe("92dvh");
    });

    it("uses the measured open height when snapping", () => {
      innerHeight = 2000;
      const { aside, header } = setup();
      const body = aside.querySelector<HTMLElement>("#panel-body")!;
      vi.spyOn(aside, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);
      vi.spyOn(body.children[0] as HTMLElement, "getBoundingClientRect").mockReturnValue({ bottom: 584 } as DOMRect);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      // collapsed 1, open 600, full 1840; a slow release at 650 snaps to open.
      drag(header, 300, [{ y: 350, t: 5000 }]);
      expect(sheetH(aside)).toBe("min(600px, 92dvh)");
    });
  });

  describe("share", () => {
    it("copies the link and says so for 1.8 s", async () => {
      vi.useFakeTimers();
      const writeText = vi.fn(async () => {});
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      setup();
      const button = screen.getByRole("button", { name: "Copy link to this view" });
      await act(async () => {
        fireEvent.click(button);
      });
      expect(writeText).toHaveBeenCalledWith(window.location.href);
      expect(button).toHaveTextContent("Link copied");
      act(() => vi.advanceTimersByTime(1799));
      expect(button).toHaveTextContent("Link copied");
      act(() => vi.advanceTimersByTime(1));
      expect(button).toHaveTextContent("Copy link to this view");
    });

    it("stays quiet when the clipboard is unavailable", async () => {
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) } });
      setup();
      const button = screen.getByRole("button", { name: "Copy link to this view" });
      await act(async () => {
        fireEvent.click(button);
      });
      expect(button).toHaveTextContent("Copy link to this view");
    });
  });

  it("opens and closes the link details", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Link details" }));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(dialog.open).toBe(false);
  });
});
