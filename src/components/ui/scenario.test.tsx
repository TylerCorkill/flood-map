/**
 * ScenarioControls (desktop) and ScenarioStepper (mobile) must change together, so one
 * table of behaviors runs against both through a small adapter per component.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as scenarios from "@/lib/scenarios";
import { SLR_STEPS, STORMS, slrLabel, type Units } from "@/lib/scenarios";
import { ScenarioControls } from "./ScenarioControls";
import { ScenarioStepper } from "./ScenarioStepper";

// inGuidance is wrapped so one test can pretend no step falls within the guidance range.
vi.mock("@/lib/scenarios", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/scenarios")>();
  return { ...real, inGuidance: vi.fn(real.inGuidance) };
});

type Patch = { slr?: number; storm?: number };
type Props = { slr: number; storm: number; units: Units; tag?: string; accent?: string };

type Adapter = {
  name: string;
  render(p: Props, onChange: (p: Patch) => void): void;
  /** The sea level rise value shown. */
  value(): string;
  /** Step SLR one notch; returns false if the control can't go that way. */
  step(dir: -1 | 1): boolean;
  /** Choose a storm by value. */
  pickStorm(value: number): void;
  /** The storm shown as selected. */
  storm(): string;
  /** The accessible name that carries the compare tag. */
  tagged(tag: string): HTMLElement;
};

const output = () => document.querySelector("output")!;

const controls: Adapter = {
  name: "ScenarioControls",
  render: ({ tag, ...p }, onChange) =>
    render(<ScenarioControls {...p} title={tag ? `Scenario ${tag}` : undefined} onChange={onChange} />),
  value: () => output().textContent!,
  step(dir) {
    const slider = screen.getByRole("slider", { name: "Sea level rise" }) as HTMLInputElement;
    const next = Number(slider.value) + dir;
    if (next < Number(slider.min) || next > Number(slider.max)) return false;
    fireEvent.change(slider, { target: { value: String(next) } });
    return true;
  },
  pickStorm: (value) =>
    fireEvent.click(screen.getByRole("radio", { name: STORMS.find((s) => s.value === value)!.short })),
  storm: () => screen.getByRole("radio", { checked: true }).textContent!,
  tagged: (tag) => screen.getByRole("heading", { name: `Scenario ${tag}` }),
};

const stepper: Adapter = {
  name: "ScenarioStepper",
  render: (p, onChange) => render(<ScenarioStepper {...p} onChange={onChange} />),
  value: () => output().textContent!.replace(", within the 2100 projection", ""),
  step(dir) {
    const btn = screen.getByRole("button", { name: dir < 0 ? "Less sea level rise" : "More sea level rise" });
    if ((btn as HTMLButtonElement).disabled) return false;
    fireEvent.click(btn);
    return true;
  },
  pickStorm: (value) =>
    fireEvent.change(screen.getByRole("combobox"), { target: { value: String(value) } }),
  storm: () => (screen.getByRole("combobox") as HTMLSelectElement).selectedOptions[0].textContent!,
  tagged: (tag) => screen.getByRole("group", { name: `${tag} · Sea level rise` }),
};

const stormName = (a: Adapter, value: number) => {
  const s = STORMS.find((x) => x.value === value)!;
  return a === controls ? s.short : s.label;
};

// mockReset puts back the real inGuidance passed to vi.fn.
beforeEach(() => {
  vi.mocked(scenarios.inGuidance).mockReset();
});

describe.each([controls, stepper])("$name", (a) => {
  describe.each(["ft", "m"] as const)("units %s", (units) => {
    it.each(SLR_STEPS.map((slr) => [slr]))("shows %i cm in the chosen unit", (slr) => {
      a.render({ slr, storm: 0, units }, vi.fn());
      expect(a.value()).toBe(slrLabel(slr, units));
    });
  });

  it.each(SLR_STEPS.slice(1).map((slr, i) => [slr, SLR_STEPS[i]]))("steps down from %i to %i cm", (slr, prev) => {
    const onChange = vi.fn();
    a.render({ slr, storm: 0, units: "m" }, onChange);
    expect(a.step(-1)).toBe(true);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ slr: prev });
  });

  it.each(SLR_STEPS.slice(0, -1).map((slr, i) => [slr, SLR_STEPS[i + 1]]))("steps up from %i to %i cm", (slr, next) => {
    const onChange = vi.fn();
    a.render({ slr, storm: 0, units: "m" }, onChange);
    expect(a.step(1)).toBe(true);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ slr: next });
  });

  it("can't go below 0 cm", () => {
    const onChange = vi.fn();
    a.render({ slr: 0, storm: 0, units: "m" }, onChange);
    expect(a.step(-1)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("can't go above 500 cm", () => {
    const onChange = vi.fn();
    a.render({ slr: 500, storm: 0, units: "m" }, onChange);
    expect(a.step(1)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("treats an SLR value off the steps as 0 cm", () => {
    const onChange = vi.fn();
    a.render({ slr: 30, storm: 0, units: "m" }, onChange);
    expect(a.step(-1)).toBe(false);
    expect(a.step(1)).toBe(true);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ slr: 25 });
  });

  it.each(STORMS.map((s) => [s.value]))("shows storm %i as selected", (storm) => {
    a.render({ slr: 0, storm, units: "m" }, vi.fn());
    expect(a.storm()).toBe(stormName(a, storm));
  });

  it.each(STORMS.map((s) => [s.value]))("picks storm %i", (storm) => {
    const onChange = vi.fn();
    // Start on a different storm so the native picker sees a change.
    a.render({ slr: 50, storm: storm === 0 ? 100 : 0, units: "m" }, onChange);
    a.pickStorm(storm);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ storm });
  });

  it("labels the controls with the compare tag", () => {
    a.render({ slr: 0, storm: 0, units: "m", tag: "B" }, vi.fn());
    expect(a.tagged("B")).toBeInTheDocument();
  });

  it("colors the value with the accent", () => {
    a.render({ slr: 0, storm: 0, units: "m", accent: "var(--compare)" }, vi.fn());
    expect(output().style.color).toBe("var(--compare)");
  });
});

describe("ScenarioControls only", () => {
  it("has a hidden heading without a title", () => {
    render(<ScenarioControls slr={0} storm={0} units="m" onChange={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Scenario" })).toHaveClass("sr-only");
  });

  it.each([
    ["ft", ["0", "0.8", "1.6", "2.5", "3.3", "4.9", "6.6", "16.4"]],
    ["m", ["0", "0.25", "0.5", "0.75", "1", "1.5", "2", "5"]],
  ] as const)("tick labels in %s jump to a step", (units, labels) => {
    const onChange = vi.fn();
    const { container } = render(<ScenarioControls slr={100} storm={0} units={units} onChange={onChange} />);
    const ticks = [...container.querySelectorAll<HTMLButtonElement>("button[tabindex='-1']")];
    expect(ticks.map((t) => t.textContent)).toEqual(labels);
    expect(ticks[4]).toHaveClass("font-semibold");
    fireEvent.click(ticks[7]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ slr: 500 });
  });

  it("describes the slider value and the selected storm", () => {
    render(<ScenarioControls slr={150} storm={20} units="ft" onChange={vi.fn()} />);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "4.9 ft of sea level rise");
    expect(screen.getByText(STORMS[2].detail, { selector: "p" })).toBeInTheDocument();
  });

  it("draws the guidance band only when some step is in the guidance range", () => {
    const { container, unmount } = render(<ScenarioControls slr={0} storm={0} units="m" onChange={vi.fn()} />);
    expect(container.querySelector("[style*='--guide'][aria-hidden='true'].absolute")).not.toBeNull();
    unmount();
    vi.mocked(scenarios.inGuidance).mockReturnValue(false);
    const again = render(<ScenarioControls slr={0} storm={0} units="m" onChange={vi.fn()} />);
    expect(again.container.querySelector("[style*='--guide'][aria-hidden='true'].absolute")).toBeNull();
  });
});

describe("ScenarioStepper only", () => {
  it("marks steps within the 2100 guidance", () => {
    const { rerender } = render(<ScenarioStepper slr={150} storm={0} units="ft" onChange={vi.fn()} />);
    expect(within(output()).getByText(", within the 2100 projection")).toBeInTheDocument();
    rerender(<ScenarioStepper slr={500} storm={0} units="ft" onChange={vi.fn()} />);
    expect(within(output()).queryByText(", within the 2100 projection")).toBeNull();
  });

  it("shows the storm's short name over the picker", () => {
    render(<ScenarioStepper slr={0} storm={20} units="m" onChange={vi.fn()} />);
    expect(screen.getByText("20-yr")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Storm" })).toHaveValue("20");
  });
});
