import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { ALPHABET } from "./hexhash";
import { SLR_STEPS, STORMS } from "./scenarios";
import { STATE_LENGTH, decodeState, encodeState, stateBits, type FieldBits, type StateFields } from "./statehash";

const DEFAULTS: StateFields = {
  zoom: 9.2,
  slr: 100,
  storm: 1,
  compare: false,
  cslr: 0,
  cstorm: 0,
  layers: { fldhazd: true, lowfld: true, uncertainty: true },
  opacity: 0.75,
  basemap: "topo",
  themeMode: "system",
  units: "m",
};

const BASEMAPS = ["topo", "flat", "satellite"] as const;
const THEMES = ["system", "light", "dark"] as const;

/** Re-pack raw field values (as `stateBits` lists them) into a code, with no range checks. */
function pack(fields: { bits: number; raw: number }[]): string {
  let n = 0;
  for (const { bits, raw } of fields) n = n * 2 ** bits + raw;
  let out = "";
  for (let i = 0; i < STATE_LENGTH; i++) {
    out = ALPHABET[n % 64] + out;
    n = Math.floor(n / 64);
  }
  return out;
}

/** A valid code with one raw field replaced. */
function withRaw(name: FieldBits["name"], raw: number, base = encodeState(DEFAULTS)): string {
  const bits = stateBits(base)!;
  return pack(bits.map((f) => (f.name === name ? { ...f, raw } : f)));
}

const stateArb: fc.Arbitrary<StateFields> = fc.record({
  zoom: fc.integer({ min: 0, max: 2200 }).map((z) => z / 100),
  slr: fc.constantFrom(...SLR_STEPS),
  storm: fc.constantFrom(...STORMS.map((s) => s.value)),
  compare: fc.boolean(),
  cslr: fc.constantFrom(...SLR_STEPS),
  cstorm: fc.constantFrom(...STORMS.map((s) => s.value)),
  layers: fc.record({ fldhazd: fc.boolean(), lowfld: fc.boolean(), uncertainty: fc.boolean() }),
  opacity: fc.integer({ min: 10, max: 100 }).map((o) => o / 100),
  basemap: fc.constantFrom(...BASEMAPS),
  themeMode: fc.constantFrom(...THEMES),
  units: fc.constantFrom("ft" as const, "m" as const),
});

describe("encodeState / decodeState", () => {
  it("round-trips any valid state as a 7-character code", () => {
    fc.assert(
      fc.property(stateArb, (s) => {
        const code = encodeState(s);
        expect(code).toHaveLength(STATE_LENGTH);
        expect(STATE_LENGTH).toBe(7);
        for (const ch of code) expect(ALPHABET).toContain(ch);
        expect(decodeState(code)).toEqual(s);
      }),
      { numRuns: 2000 },
    );
  });

  // Every value of every field, the others at their defaults.
  const cases: [string, Partial<StateFields>][] = [
    ...[0, 0.01, 9.2, 13.5, 21.99, 22].map((zoom) => [`zoom ${zoom}`, { zoom }] as [string, Partial<StateFields>]),
    ...SLR_STEPS.map((slr) => [`slr ${slr}`, { slr }] as [string, Partial<StateFields>]),
    ...STORMS.map(({ value }) => [`storm ${value}`, { storm: value }] as [string, Partial<StateFields>]),
    ["compare on", { compare: true }],
    ["compare off", { compare: false }],
    ...SLR_STEPS.map((cslr) => [`cslr ${cslr}`, { cslr }] as [string, Partial<StateFields>]),
    ...STORMS.map(({ value }) => [`cstorm ${value}`, { cstorm: value }] as [string, Partial<StateFields>]),
    ...Array.from({ length: 8 }, (_, i) => {
      const layers = { fldhazd: (i & 4) > 0, lowfld: (i & 2) > 0, uncertainty: (i & 1) > 0 };
      return [`layers ${i}`, { layers }] as [string, Partial<StateFields>];
    }),
    ...Array.from({ length: 91 }, (_, i) => (i + 10) / 100).map(
      (opacity) => [`opacity ${opacity}`, { opacity }] as [string, Partial<StateFields>],
    ),
    ...BASEMAPS.map((basemap) => [`basemap ${basemap}`, { basemap }] as [string, Partial<StateFields>]),
    ...THEMES.map((themeMode) => [`theme ${themeMode}`, { themeMode }] as [string, Partial<StateFields>]),
    ["units ft", { units: "ft" }],
    ["units m", { units: "m" }],
  ];
  it.each(cases)("round-trips %s", (_, patch) => {
    const s = { ...DEFAULTS, ...patch };
    const code = encodeState(s);
    expect(code).toHaveLength(STATE_LENGTH);
    expect(decodeState(code)).toEqual(s);
  });

  it("rounds zoom and opacity to 0.01", () => {
    expect(decodeState(encodeState({ ...DEFAULTS, zoom: 13.456, opacity: 0.333 }))).toMatchObject({
      zoom: 13.46,
      opacity: 0.33,
    });
  });

  it("clamps zoom and opacity into range", () => {
    expect(decodeState(encodeState({ ...DEFAULTS, zoom: 30, opacity: 2 }))).toMatchObject({ zoom: 22, opacity: 1 });
    expect(decodeState(encodeState({ ...DEFAULTS, zoom: -3, opacity: 0 }))).toMatchObject({ zoom: 0, opacity: 0.1 });
  });

  it("stores unknown list values as the first entry", () => {
    const s = encodeState({
      ...DEFAULTS,
      slr: 33,
      storm: 7,
      cslr: 999,
      cstorm: 50,
      basemap: "nope" as StateFields["basemap"],
      themeMode: "nope" as StateFields["themeMode"],
    });
    expect(decodeState(s)).toMatchObject({ slr: 0, storm: 0, cslr: 0, cstorm: 0, basemap: "topo", themeMode: "system" });
  });
});

describe("fixtures for every VERSION", () => {
  // Only VERSION 0 has existed. Each new VERSION must add a fixture here, and every
  // fixture must keep decoding to the same settings.
  // Note: f294b72 shipped a different 42-bit layout (3-bit version, plus a `coords` bit) also
  // labelled version 0; 1c2da3e changed the layout without bumping VERSION, so codes from that
  // layout (e.g. its default `BzEQPBA`) no longer decode to their original settings.
  it("version 0: the defaults are A5iIHgg (docs/url-hashing.md)", () => {
    expect(encodeState(DEFAULTS)).toBe("A5iIHgg");
    expect(decodeState("A5iIHgg")).toEqual(DEFAULTS);
  });

  it("version 0: the worked example BUbcFZV (docs/url-hashing.md)", () => {
    const example: StateFields = {
      zoom: 13.5,
      slr: 200,
      storm: 100,
      compare: true,
      cslr: 0,
      cstorm: 0,
      layers: { fldhazd: true, lowfld: false, uncertainty: true },
      opacity: 0.6,
      basemap: "satellite",
      themeMode: "dark",
      units: "ft",
    };
    expect(decodeState("BUbcFZV")).toEqual(example);
    expect(encodeState(example)).toBe("BUbcFZV");
  });
});

describe("decodeState rejects invalid codes", () => {
  it.each([
    ["empty", ""],
    ["too short", "A5iIHg"],
    ["too long", "A5iIHggg"],
    ["bad character", "A5iIHg!"],
    ["bad character first", "=5iIHgg"],
  ])("%s", (_, code) => {
    expect(decodeState(code)).toBeNull();
    expect(stateBits(code)).toBeNull();
  });

  it.each([
    ["unknown version", "version", 1],
    ["highest version", "version", 15],
    ["zoom above 22", "zoom", 2201],
    ["zoom at max bits", "zoom", 4095],
    ["opacity above 1", "opacity", 91],
    ["basemap 3", "basemap", 3],
    ["theme 3", "themeMode", 3],
  ] as const)("%s", (_, name, raw) => {
    const code = withRaw(name, raw);
    expect(code).toHaveLength(STATE_LENGTH);
    expect(stateBits(code)).not.toBeNull();
    expect(decodeState(code)).toBeNull();
  });

  it("accepts the edges of each range", () => {
    expect(decodeState(withRaw("zoom", 2200))).toMatchObject({ zoom: 22 });
    expect(decodeState(withRaw("opacity", 90))).toMatchObject({ opacity: 1 });
    expect(decodeState(withRaw("basemap", 2))).toMatchObject({ basemap: "satellite" });
    expect(decodeState(withRaw("themeMode", 2))).toMatchObject({ themeMode: "dark" });
  });
});

describe("stateBits", () => {
  it("breaks the worked example into its fields", () => {
    expect(stateBits("BUbcFZV")).toEqual([
      { name: "version", bits: 4, raw: 0, binary: "0000" },
      { name: "zoom", bits: 12, raw: 1350, binary: "010101000110" },
      { name: "slr", bits: 3, raw: 6, binary: "110" },
      { name: "storm", bits: 2, raw: 3, binary: "11" },
      { name: "compare", bits: 1, raw: 1, binary: "1" },
      { name: "cslr", bits: 3, raw: 0, binary: "000" },
      { name: "cstorm", bits: 2, raw: 0, binary: "00" },
      { name: "layers", bits: 3, raw: 5, binary: "101" },
      { name: "opacity", bits: 7, raw: 50, binary: "0110010" },
      { name: "basemap", bits: 2, raw: 2, binary: "10" },
      { name: "themeMode", bits: 2, raw: 2, binary: "10" },
      { name: "units", bits: 1, raw: 1, binary: "1" },
    ]);
  });

  it("fills exactly 42 bits", () => {
    const bits = stateBits("A5iIHgg")!;
    expect(bits.reduce((t, f) => t + f.bits, 0)).toBe(6 * STATE_LENGTH);
    expect(bits.map((f) => f.binary).join("")).toHaveLength(42);
  });

  it("returns raw values even when decodeState would reject them", () => {
    const bits = stateBits(withRaw("basemap", 3))!;
    expect(bits.find((f) => f.name === "basemap")).toMatchObject({ raw: 3, binary: "11" });
  });
});
