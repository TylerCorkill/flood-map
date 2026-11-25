// Fixed-length code for every shareable map setting except the location.
// The fields are bit-packed into one 42-bit integer and written as 7 base64url characters,
// in the same alphabet as the HexHash. This is reversible: the app decodes it to restore the map.
// Full description, with a worked example: docs/url-hashing.md.
import { ALPHABET } from "@/lib/hexhash";
import { SLR_STEPS, STORMS } from "@/lib/scenarios";
import type { Basemap, LayerToggles, ThemeMode } from "@/state/store";
import type { Units } from "@/lib/scenarios";

export type StateFields = {
  zoom: number;
  slr: number;
  storm: number;
  compare: boolean;
  cslr: number;
  cstorm: number;
  layers: LayerToggles;
  opacity: number;
  basemap: Basemap;
  themeMode: ThemeMode;
  units: Units;
};

export const STATE_LENGTH = 7;
const VERSION = 0;

const STORM_VALUES: readonly number[] = STORMS.map((s) => s.value);
const SLR_VALUES: readonly number[] = SLR_STEPS;
const BASEMAPS: readonly Basemap[] = ["topo", "flat", "satellite"];
const THEMES: readonly ThemeMode[] = ["system", "light", "dark"];
const MAX_ZOOM = 2200; // zoom × 100
const MAX_OPACITY = 90; // opacity × 100 − 10

/** Field widths in bits, most significant first. Must sum to 6 × STATE_LENGTH. */
const FIELDS = [
  ["version", 4],
  ["zoom", 12],
  ["slr", 3],
  ["storm", 2],
  ["compare", 1],
  ["cslr", 3],
  ["cstorm", 2],
  ["layers", 3],
  ["opacity", 7],
  ["basemap", 2],
  ["themeMode", 2],
  ["units", 1],
] as const;
type FieldName = (typeof FIELDS)[number][0];

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const idx = <T>(list: readonly T[], v: T) => Math.max(0, list.indexOf(v));

/** Encode settings as exactly STATE_LENGTH characters. */
export function encodeState(s: StateFields): string {
  const values: Record<FieldName, number> = {
    version: VERSION,
    zoom: clamp(Math.round(s.zoom * 100), 0, MAX_ZOOM),
    slr: idx(SLR_VALUES, s.slr),
    storm: idx(STORM_VALUES, s.storm),
    compare: s.compare ? 1 : 0,
    cslr: idx(SLR_VALUES, s.cslr),
    cstorm: idx(STORM_VALUES, s.cstorm),
    layers: (s.layers.fldhazd ? 4 : 0) + (s.layers.lowfld ? 2 : 0) + (s.layers.uncertainty ? 1 : 0),
    opacity: clamp(Math.round(s.opacity * 100) - 10, 0, MAX_OPACITY),
    basemap: idx(BASEMAPS, s.basemap),
    themeMode: idx(THEMES, s.themeMode),
    units: s.units === "ft" ? 1 : 0,
  };
  // Numbers, not `<<`: 42 bits overflow JS's 32-bit bitwise ops but are exact in a double.
  let n = 0;
  for (const [name, bits] of FIELDS) n = n * 2 ** bits + values[name];
  let out = "";
  for (let i = 0; i < STATE_LENGTH; i++) {
    out = ALPHABET[n % 64] + out;
    n = Math.floor(n / 64);
  }
  return out;
}

/** Split a code into its raw field values, with no range checks; `null` if it is not 7 alphabet characters. */
function unpack(code: string): Record<FieldName, number> | null {
  if (code.length !== STATE_LENGTH) return null;
  let n = 0;
  for (const ch of code) {
    const d = ALPHABET.indexOf(ch);
    if (d < 0) return null;
    n = n * 64 + d;
  }
  const v = {} as Record<FieldName, number>;
  for (let i = FIELDS.length - 1; i >= 0; i--) {
    const [name, bits] = FIELDS[i];
    const size = 2 ** bits;
    v[name] = n % size;
    n = Math.floor(n / size);
  }
  return v;
}

export type FieldBits = { name: FieldName; bits: number; raw: number; binary: string };

/** Each field's raw value and bits, most significant first, for showing how a code breaks down. */
export function stateBits(code: string): FieldBits[] | null {
  const v = unpack(code);
  if (!v) return null;
  return FIELDS.map(([name, bits]) => ({ name, bits, raw: v[name], binary: v[name].toString(2).padStart(bits, "0") }));
}

/** Decode a state code; `null` if it is malformed, from an unknown version, or out of range. */
export function decodeState(code: string): StateFields | null {
  const v = unpack(code);
  if (!v) return null;
  if (
    v.version !== VERSION ||
    v.zoom > MAX_ZOOM ||
    v.opacity > MAX_OPACITY ||
    v.basemap >= BASEMAPS.length ||
    v.themeMode >= THEMES.length ||
    v.slr >= SLR_VALUES.length ||
    v.cslr >= SLR_VALUES.length
  ) {
    return null;
  }
  return {
    zoom: v.zoom / 100,
    slr: SLR_VALUES[v.slr],
    storm: STORM_VALUES[v.storm],
    compare: v.compare === 1,
    cslr: SLR_VALUES[v.cslr],
    cstorm: STORM_VALUES[v.cstorm],
    layers: { fldhazd: (v.layers & 4) > 0, lowfld: (v.layers & 2) > 0, uncertainty: (v.layers & 1) > 0 },
    opacity: (v.opacity + 10) / 100,
    basemap: BASEMAPS[v.basemap],
    themeMode: THEMES[v.themeMode],
    units: v.units === 1 ? "ft" : "m",
  };
}
