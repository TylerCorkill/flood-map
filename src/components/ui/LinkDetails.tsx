import { useEffect, useRef } from "react";
import * as hh from "@/lib/hexhash";
import { decodeState, stateBits, type StateFields } from "@/lib/statehash";
import { slrLabel, stormInfo } from "@/lib/scenarios";
import { toSearch, type MapState } from "@/state/store";

const HEXHASH_URL = "https://github.com/TylerCorkill/hexhash";

const FIELD_LABELS: Record<string, string> = {
  version: "Format version",
  zoom: "Zoom",
  slr: "Sea level rise",
  storm: "Storm",
  compare: "Compare mode",
  cslr: "Compare: sea level rise",
  cstorm: "Compare: storm",
  layers: "Layers",
  opacity: "Opacity",
  basemap: "Basemap",
  themeMode: "Theme",
  units: "Units",
};

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** What each decoded field means, in words. */
function meaning(name: string, d: StateFields): string {
  switch (name) {
    case "version":
      return "0";
    case "zoom":
      return d.zoom.toFixed(2);
    case "slr":
    case "cslr": {
      const cm = name === "slr" ? d.slr : d.cslr;
      return `${slrLabel(cm, d.units)} (${cm} cm)`;
    }
    case "storm":
      return stormInfo(d.storm).label;
    case "cstorm":
      return stormInfo(d.cstorm).label;
    case "compare":
      return d.compare ? "On" : "Off";
    case "layers": {
      const on = [
        d.layers.fldhazd && "flood extent",
        d.layers.lowfld && "low-lying",
        d.layers.uncertainty && "uncertainty",
      ].filter(Boolean);
      return on.length ? cap(on.join(", ")) : "None";
    }
    case "opacity":
      return `${Math.round(d.opacity * 100)}%`;
    case "basemap":
      return cap(d.basemap);
    case "themeMode":
      return d.themeMode === "system" ? "System (viewer's choice)" : cap(d.themeMode);
    case "units":
      return d.units === "ft" ? "Feet" : "Meters";
    default:
      return "";
  }
}

const fmt = (n: number) => n.toFixed(5);

/** A HexHash, decoded to the center of its cell. */
function decodePoint(v: string): { lat: number; lon: number } | null {
  if (!hh.isValid(v)) return null;
  const [lat, lon] = hh.center(v);
  return { lat, lon };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-mono">{children}</dd>
    </div>
  );
}

function LocationBlock({ title, param, value }: { title: string; param: string; value: string }) {
  const pt = decodePoint(value);
  return (
    <section>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <dl className="divide-y divide-line rounded-lg border border-line px-3 text-xs">
        <Row label={`${param} (HexHash, ~30 cm cell)`}>{value}</Row>
        <Row label="Latitude">{pt ? fmt(pt.lat) : "—"}</Row>
        <Row label="Longitude">{pt ? fmt(pt.lon) : "—"}</Row>
      </dl>
    </section>
  );
}

type Props = { state: MapState; open: boolean; onClose: () => void };

/** Modal showing what the current link encodes: location(s) and each field of the `s` code. */
export function LinkDetails({ state, open, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    // The <dialog> is always rendered, so the ref is set before effects run.
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  const params = new URLSearchParams(toSearch(state));
  const code = params.get("s") ?? "";
  const decoded = decodeState(code);
  const bits = stateBits(code);
  const center = params.get("h") ?? "";
  const point = params.get("p");

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // Click on the backdrop (the dialog element itself, outside its content) closes it.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-labelledby="link-details-h"
      className="m-auto max-h-[min(90dvh,48rem)] w-[min(100vw-2rem,34rem)] overflow-hidden rounded-2xl border border-line bg-panel p-0 text-ink shadow-2xl backdrop:bg-black/50"
    >
      {open ? (
        <div className="flex max-h-[min(90dvh,48rem)] flex-col">
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <h2 id="link-details-h" className="text-base font-semibold">
                What this link holds
              </h2>
              <p className="mt-0.5 break-all font-mono text-[11px] text-muted">?{params.toString()}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-md p-1 text-muted hover:bg-panel-2 hover:text-ink"
            >
              <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
                <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </header>

          <div className="space-y-4 overflow-y-auto px-4 py-4">
            <LocationBlock title="Map center" param="h" value={center} />
            {point ? (
              <LocationBlock title="Selected point" param="p" value={point} />
            ) : (
              <p className="text-xs text-muted">No point selected, so the link has no <code className="font-mono">p</code>.</p>
            )}

            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                Settings code <span className="font-mono normal-case text-ink">s={code}</span>
              </h3>
              {decoded && bits ? (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-xs">
                    <thead className="bg-panel-2 text-left text-muted">
                      <tr>
                        <th scope="col" className="px-3 py-1.5 font-medium">Field</th>
                        <th scope="col" className="px-2 py-1.5 font-medium">Bits</th>
                        <th scope="col" className="px-3 py-1.5 font-medium">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {bits.map((b) => (
                        <tr key={b.name}>
                          <th scope="row" className="px-3 py-1 text-left font-normal text-muted">
                            {FIELD_LABELS[b.name]}
                          </th>
                          <td className="px-2 py-1 font-mono text-[11px] tracking-wider" title={`${b.bits} bits = ${b.raw}`}>
                            {b.binary}
                          </td>
                          <td className="px-3 py-1">{meaning(b.name, decoded)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-red-600">This code could not be decoded.</p>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                42 bits, read top to bottom, written as 7 base64url characters. Locations use{" "}
                <a href={HEXHASH_URL} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                  HexHash
                </a>
                , a hexagonal geohash.
              </p>
            </section>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
