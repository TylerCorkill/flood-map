import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SLR_STEPS, STORMS } from "@/lib/scenarios";
import { hashOf } from "@/state/store";
import type { ProbeCell } from "@/lib/tiles";
import { probeLocation } from "@/lib/tiles";
import { ProbeCard } from "./ProbeCard";

vi.mock("@/lib/tiles", () => ({ probeLocation: vi.fn() }));
const probe = vi.mocked(probeLocation);

/** All 32 cells, with flood/low from `f(slr, storm)`. */
function grid(f: (slr: number, storm: number) => Partial<ProbeCell>): ProbeCell[] {
  return SLR_STEPS.flatMap((slr) =>
    STORMS.map((s) => ({ slr, storm: s.value, flood: false, low: false, ...f(slr, s.value) })),
  );
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

const LON = -122.4;
const LAT = 37.8;

function show(cells: ProbeCell[] | Error | string, extra: Partial<Parameters<typeof ProbeCard>[0]> = {}) {
  probe.mockImplementation(() => (Array.isArray(cells) ? Promise.resolve(cells) : Promise.reject(cells)));
  const props = { lon: LON, lat: LAT, units: "ft" as const, current: { slr: 100, storm: 1 }, onPick: vi.fn(), onClose: vi.fn(), ...extra };
  return { ...render(<ProbeCard {...props} />), props };
}

const summary = () => screen.getByText((_, el) => el?.tagName === "P" && el.classList.contains("min-h-10"));
const cell = (name: string) => screen.getByRole("button", { name });

// Braces matter: a function returned from beforeEach runs as its teardown.
beforeEach(() => {
  probe.mockReset();
});

describe("ProbeCard", () => {
  it("shows the point's HexHash and checks it with an abort signal", async () => {
    show(grid(() => ({})));
    expect(screen.getByText(hashOf(LAT, LON))).toHaveAttribute("title", "37.80000, -122.40000");
    expect(probe).toHaveBeenCalledWith(LON, LAT, expect.any(AbortSignal));
    await screen.findByText(/doesn't flood in any modeled scenario/);
  });

  it("is busy with gray cells until the results arrive", async () => {
    const d = deferred<ProbeCell[]>();
    probe.mockReturnValue(d.promise);
    render(<ProbeCard lon={LON} lat={LAT} units="m" current={{ slr: 0, storm: 0 }} onPick={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("region")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Checking all 32 scenarios…")).toBeInTheDocument();
    expect(cell("0 m, No storm: loading")).toHaveClass("animate-pulse");
    expect(cell("0 m, No storm: loading").style.background).toBe("var(--line)");
    await act(async () => d.resolve(grid(() => ({}))));
    expect(screen.getByRole("region")).toHaveAttribute("aria-busy", "false");
    expect(cell("0 m, No storm: dry")).not.toHaveClass("animate-pulse");
  });

  // happy-dom drops color-mix() and gradient backgrounds, so only the plain ones are checked.
  it.each([
    ["flooded", { flood: true }, "var(--flood)"],
    ["low-lying", { low: true }, "var(--low)"],
    ["dry", {}, undefined],
    ["no data", { flood: null, low: null }, undefined],
  ] as const)("draws a %s cell", async (status, c, background) => {
    show(grid((slr, storm) => (slr === 150 && storm === 20 ? c : {})));
    const el = await screen.findByRole("button", { name: `4.9 ft, 20-year storm: ${status}` });
    if (background) expect(el.style.background).toBe(background);
  });

  it("labels rows in ft or m", async () => {
    const { rerender, props } = show(grid(() => ({})));
    await screen.findByText(/doesn't flood/);
    expect(screen.getAllByRole("rowheader").map((r) => r.textContent)).toEqual([
      "16.4 ft", "6.6 ft", "4.9 ft", "3.3 ft", "2.5 ft", "1.6 ft", "0.8 ft", "0 ft",
    ]);
    rerender(<ProbeCard {...props} units="m" />);
    expect(screen.getAllByRole("rowheader").map((r) => r.textContent)).toEqual([
      "5 m", "2 m", "1.5 m", "1 m", "0.75 m", "0.5 m", "0.25 m", "0 m",
    ]);
  });

  it("marks the current scenario and picks a cell", async () => {
    const { props } = show(grid(() => ({})), { current: { slr: 100, storm: 1 } });
    await screen.findByText(/doesn't flood/);
    expect(screen.getAllByRole("button", { pressed: true })).toEqual([cell("3.3 ft, Annual storm: dry")]);
    fireEvent.click(cell("16.4 ft, 100-year storm: dry"));
    expect(props.onPick).toHaveBeenCalledExactlyOnceWith(500, 100);
  });

  it("closes", async () => {
    const { props } = show(grid(() => ({})));
    fireEvent.click(screen.getByRole("button", { name: "Close flood outlook" }));
    expect(props.onClose).toHaveBeenCalledOnce();
    await screen.findByText(/doesn't flood/);
  });

  describe("summary", () => {
    it.each<[string, (slr: number, storm: number) => Partial<ProbeCell>, string]>([
      [
        "dry everywhere",
        () => ({}),
        "This spot doesn't flood in any modeled scenario up to 16.4 ft of sea level rise with a 100-year storm.",
      ],
      [
        "dry with some missing data",
        (slr) => (slr === 500 ? { flood: null, low: null } : {}),
        "This spot doesn't flood in any modeled scenario up to 16.4 ft of sea level rise with a 100-year storm. (4 of 32 scenarios had no data.)",
      ],
      [
        "only low-lying",
        (slr) => ({ low: slr >= 200 }),
        "This spot isn't connected to flooding in any modeled scenario, but it sits in a low-lying area below projected water levels.",
      ],
      [
        "flooded everywhere today",
        () => ({ flood: true }),
        "A 100-year storm already floods this spot today; it is already flooded under everyday conditions.",
      ],
      [
        "100-year storm later, daily tides later",
        (slr, storm) => ({ flood: (storm === 100 && slr >= 50) || (storm === 0 && slr >= 150) }),
        "A 100-year storm floods this spot starting at 1.6 ft of sea level rise; everyday tides reach it at 4.9 ft.",
      ],
      [
        "100-year storm only",
        (slr, storm) => ({ flood: storm === 100 && slr >= 200 }),
        "A 100-year storm floods this spot starting at 6.6 ft of sea level rise; everyday tides don't reach it in any modeled scenario.",
      ],
      [
        "daily flooding without 100-year data",
        (slr, storm) => (storm === 100 ? { flood: null } : { flood: storm === 0 && slr >= 500 }),
        "everyday tides reach it at 16.4 ft. (8 of 32 scenarios had no data.)",
      ],
    ])("%s", async (_, f, text) => {
      show(grid(f));
      await screen.findByText(text);
      expect(summary().textContent).toBe(text);
    });
  });

  describe("errors", () => {
    it("shows the error message", async () => {
      show(new Error("Tile read failed"));
      expect(await screen.findByText("Tile read failed")).toHaveClass("text-red-600");
      expect(screen.getByRole("region")).toHaveAttribute("aria-busy", "false");
    });

    it("falls back to a generic message for non-Error rejections", async () => {
      show("boom");
      expect(await screen.findByText("Could not load data")).toBeInTheDocument();
    });

    it("ignores a rejection after the request was aborted", async () => {
      const d = deferred<ProbeCell[]>();
      probe.mockReturnValue(d.promise);
      const { unmount } = render(
        <ProbeCard lon={LON} lat={LAT} units="m" current={{ slr: 0, storm: 0 }} onPick={vi.fn()} onClose={vi.fn()} />,
      );
      const signal = probe.mock.calls[0][2]!;
      unmount();
      expect(signal.aborted).toBe(true);
      await act(async () => d.reject(new DOMException("Aborted", "AbortError")));
    });
  });

  it("starts over for a new point, aborting the old request", async () => {
    const first = deferred<ProbeCell[]>();
    const second = deferred<ProbeCell[]>();
    probe.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const props = { units: "ft" as const, current: { slr: 0, storm: 0 }, onPick: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<ProbeCard lon={LON} lat={LAT} {...props} />);
    await act(async () => first.resolve(grid(() => ({ flood: true }))));
    expect(summary().textContent).toMatch(/already floods/);

    rerender(<ProbeCard lon={-121} lat={36} {...props} />);
    expect(probe.mock.calls[0][2]!.aborted).toBe(true);
    // The old point's results are not shown for the new one.
    expect(screen.getByText("Checking all 32 scenarios…")).toBeInTheDocument();
    expect(screen.getByRole("region")).toHaveAttribute("aria-busy", "true");
    await act(async () => second.resolve(grid(() => ({}))));
    expect(summary().textContent).toMatch(/doesn't flood/);
  });
});
