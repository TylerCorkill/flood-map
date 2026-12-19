import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  GUIDANCE_2100_FT,
  PRODUCTS,
  SLR_STEPS,
  STORMS,
  cmToFt,
  inGuidance,
  layerId,
  pad3,
  slrLabel,
  stormInfo,
  type ProductKey,
} from "./scenarios";

const PRODUCT_KEYS = Object.keys(PRODUCTS) as ProductKey[];

function allLayerIds() {
  const ids: string[] = [];
  for (const p of PRODUCT_KEYS) for (const slr of SLR_STEPS) for (const { value } of STORMS) ids.push(layerId(p, slr, value));
  return ids;
}

describe("cmToFt", () => {
  it.each([
    [0, 0],
    [25, 0.8], // 0.8202…
    [50, 1.6], // 1.6404…
    [75, 2.5], // 2.4606… rounds up
    [100, 3.3], // 3.2808…
    [150, 4.9], // 4.9212…
    [200, 6.6], // 6.5616…
    [500, 16.4], // 16.404…
    [30.48, 1], // exactly one foot
  ])("%f cm → %f ft", (cm, ft) => {
    expect(cmToFt(cm)).toBe(ft);
  });
});

describe("slrLabel", () => {
  it("formats feet with one decimal", () => {
    expect(slrLabel(100, "ft")).toBe("3.3 ft");
    expect(slrLabel(0, "ft")).toBe("0 ft");
  });
  it("formats whole meters without decimals", () => {
    expect(slrLabel(0, "m")).toBe("0 m");
    expect(slrLabel(100, "m")).toBe("1 m");
    expect(slrLabel(500, "m")).toBe("5 m");
  });
  it("formats fractional meters with two decimals", () => {
    expect(slrLabel(25, "m")).toBe("0.25 m");
    expect(slrLabel(150, "m")).toBe("1.50 m");
  });
});

describe("stormInfo", () => {
  it.each(STORMS.map((s) => [s.value, s]))("finds storm %i", (value, s) => {
    expect(stormInfo(value)).toBe(s);
  });
  it("falls back to no storm for unknown values", () => {
    expect(stormInfo(7)).toBe(STORMS[0]);
    expect(stormInfo(-1)).toBe(STORMS[0]);
  });
});

describe("pad3", () => {
  it.each([
    [0, "000"],
    [1, "001"],
    [25, "025"],
    [100, "100"],
    [500, "500"],
    [1234, "1234"],
  ])("%i → %s", (n, s) => {
    expect(pad3(n)).toBe(s);
  });
});

describe("layerId", () => {
  it("zero-pads SLR and storm", () => {
    expect(layerId("fldhazd", 25, 1)).toBe("fldhazd_slr025_w001");
  });

  it("gives 128 distinct ids, one per product × scenario", () => {
    const ids = allLayerIds();
    expect(ids).toHaveLength(128);
    expect(new Set(ids).size).toBe(128);
    for (const id of ids) expect(id).toMatch(/^(fldhazd|lowfld|maxinun|mininun)_slr\d{3}_w\d{3}$/);
  });

  it.each(
    PRODUCT_KEYS.flatMap((p) => SLR_STEPS.flatMap((slr) => STORMS.map(({ value }) => [p, slr, value] as const))),
  )("%s slr %i storm %i", (p, slr, storm) => {
    expect(layerId(p, slr, storm)).toBe(`${p}_slr${String(slr).padStart(3, "0")}_w${String(storm).padStart(3, "0")}`);
  });

  it("matches the 128 files in public/tiles", () => {
    const dir = fileURLToPath(new URL("../../public/tiles", import.meta.url));
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".pmtiles"))
      .map((f) => f.slice(0, -".pmtiles".length))
      .sort();
    expect(files).toEqual(allLayerIds().sort());
  });
});

describe("inGuidance", () => {
  it("uses the 2024 OPC range", () => {
    expect(GUIDANCE_2100_FT).toEqual([3, 6.6]);
  });
  it.each([
    [75, false], // 2.5 ft: below
    [91.44, true], // 3.0 ft: lower edge
    [89, false], // 2.92 ft → 2.9: just below
    [91, true], // 2.985 ft → 3.0: rounding brings it in
    [100, true], // 3.3 ft
    [150, true],
    [200, true], // 6.6 ft: upper edge
    [202, true], // 6.627… → 6.6
    [203, false], // 6.66… → 6.7, above
    [500, false],
    [0, false],
  ])("%f cm → %s", (cm, expected) => {
    expect(inGuidance(cm)).toBe(expected);
  });
});
