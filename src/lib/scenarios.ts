// Scenario definitions for the statewide CoSMoS flood products.
// SLR steps are the "core scenarios in common among all regions/versions" (README_CoSMoS_CA_shps.txt).

export const SLR_STEPS = [0, 25, 50, 75, 100, 150, 200, 500] as const;
export type Slr = (typeof SLR_STEPS)[number];

export const STORMS = [
  { value: 0, short: "None", label: "No storm", detail: "Daily conditions: tides and typical waves" },
  { value: 1, short: "Annual", label: "Annual storm", detail: "A storm expected about once a year" },
  { value: 20, short: "20-yr", label: "20-year storm", detail: "5% chance in any given year" },
  { value: 100, short: "100-yr", label: "100-year storm", detail: "1% chance in any given year" },
] as const;
export type Storm = (typeof STORMS)[number]["value"];

export type Units = "ft" | "m";

export const cmToFt = (cm: number) => Math.round(cm * 0.032808399 * 10) / 10;

export function slrLabel(cm: number, units: Units) {
  if (units === "ft") return `${cmToFt(cm)} ft`;
  return `${(cm / 100).toFixed(cm % 100 === 0 ? 0 : 2)} m`;
}

export const stormInfo = (s: number) => STORMS.find((x) => x.value === s) ?? STORMS[0];

export const pad3 = (n: number) => String(n).padStart(3, "0");

export type ProductKey = "fldhazd" | "lowfld" | "maxinun" | "mininun";

export const PRODUCTS: Record<
  ProductKey,
  { label: string; description: string }
> = {
  fldhazd: {
    label: "Flood extent",
    description:
      "Areas projected to flood that are hydrologically connected to the ocean or bay.",
  },
  lowfld: {
    label: "Low-lying areas",
    description:
      "Flood-prone areas below the projected water level but with no surface connection to the ocean. They could flood through culverts, storm drains or groundwater.",
  },
  maxinun: {
    label: "Uncertainty: maximum",
    description:
      "Upper bound of flooding when model and elevation-data uncertainty is included.",
  },
  mininun: {
    label: "Uncertainty: minimum",
    description: "Lower bound of flooding when model and elevation-data uncertainty is included.",
  },
};

export const layerId = (p: ProductKey, slr: number, storm: number) =>
  `${p}_slr${pad3(slr)}_w${pad3(storm)}`;

// California SLR Guidance 2024 (OPC): 3 to 6.6 ft projected by 2100 across scenarios.
export const GUIDANCE_2100_FT: [number, number] = [3, 6.6];

/** True when an SLR step falls within the 2100 guidance range (rounded to step resolution). */
export function inGuidance(cm: number) {
  const ft = cmToFt(cm);
  return ft >= GUIDANCE_2100_FT[0] && ft <= GUIDANCE_2100_FT[1] + 0.05;
}
