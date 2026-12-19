import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useMapStore } from "@/state/store";
import { BasemapControls, LayerControls } from "./LayerControls";

const initial = useMapStore.getState();
beforeEach(() => useMapStore.setState(initial, true));

describe("LayerControls", () => {
  it.each([
    ["Flood extent", "fldhazd"],
    ["Low-lying areas", "lowfld"],
    ["Uncertainty range", "uncertainty"],
  ] as const)("the %s checkbox toggles layers.%s", (label, key) => {
    useMapStore.setState({ layers: { fldhazd: true, lowfld: true, uncertainty: true } });
    render(<LayerControls />);
    const box = screen.getByRole("checkbox", { name: new RegExp(label) });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(useMapStore.getState().layers[key]).toBe(false);
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(useMapStore.getState().layers[key]).toBe(true);
  });

  it("the opacity slider sets the store and shows a percentage", () => {
    useMapStore.setState({ opacity: 0.75 });
    render(<LayerControls />);
    expect(screen.getByText("75%")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: "Opacity" }), { target: { value: "0.4" } });
    expect(useMapStore.getState().opacity).toBe(0.4);
    expect(screen.getByText("40%")).toBeInTheDocument();
  });
});

describe("BasemapControls", () => {
  const group = (name: string) => screen.getByRole("radiogroup", { name });
  const checked = (name: string) => within(group(name)).getByRole("radio", { checked: true }).textContent;

  it.each(["flat", "satellite", "topo"] as const)("switches the basemap to %s", (basemap) => {
    useMapStore.setState({ basemap: basemap === "topo" ? "flat" : "topo" });
    render(<BasemapControls />);
    const label = { flat: "Flat", topo: "Topographic", satellite: "Satellite" }[basemap];
    fireEvent.click(within(group("Basemap")).getByRole("radio", { name: label }));
    expect(useMapStore.getState().basemap).toBe(basemap);
    expect(checked("Basemap")).toBe(label);
  });

  it.each(["light", "dark"] as const)("picks the %s color mode", (mode) => {
    useMapStore.setState({ themeMode: "system", theme: mode === "dark" ? "light" : "dark" });
    render(<BasemapControls />);
    fireEvent.click(within(group("Color mode")).getByRole("radio", { name: new RegExp(mode, "i") }));
    expect(useMapStore.getState()).toMatchObject({ themeMode: mode, theme: mode });
    expect(checked("Color mode")?.toLowerCase()).toBe(mode);
  });

  it.each(["ft", "m"] as const)("switches units to %s", (units) => {
    useMapStore.setState({ units: units === "ft" ? "m" : "ft" });
    render(<BasemapControls />);
    fireEvent.click(within(group("Units")).getByRole("radio", { name: units }));
    expect(useMapStore.getState().units).toBe(units);
    expect(checked("Units")).toBe(units);
  });
});
