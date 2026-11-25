import { useEffect, useState } from "react";
import { probeLocation, type ProbeCell } from "@/lib/tiles";
import { SLR_STEPS, STORMS, cmToFt, slrLabel, stormInfo, type Units } from "@/lib/scenarios";
import { hashOf, type Coords } from "@/state/store";

type Props = {
  lon: number;
  lat: number;
  units: Units;
  coords: Coords;
  current: { slr: number; storm: number };
  onPick: (slr: number, storm: number) => void;
  onClose: () => void;
};

function summarize(cells: ProbeCell[], units: Units) {
  const firstFor = (storm: number) =>
    cells.filter((c) => c.storm === storm && c.flood).sort((a, b) => a.slr - b.slr)[0];
  const daily = firstFor(0);
  const storm100 = firstFor(100);
  const anyLow = cells.some((c) => c.low && !c.flood);
  const missing = cells.filter((c) => c.flood === null).length;
  const note = missing ? ` (${missing} of ${cells.length} scenarios had no data.)` : "";
  if (!storm100 && !daily) {
    return anyLow
      ? "This spot isn't connected to flooding in any modeled scenario, but it sits in a low-lying area below projected water levels."
      : "This spot doesn't flood in any modeled scenario up to 16.4 ft of sea level rise with a 100-year storm." + note;
  }
  const parts: string[] = [];
  if (storm100) {
    parts.push(
      storm100.slr === 0
        ? "A 100-year storm already floods this spot today"
        : `A 100-year storm floods this spot starting at ${slrLabel(storm100.slr, units)} of sea level rise`,
    );
  }
  if (daily) {
    parts.push(
      daily.slr === 0
        ? "it is already flooded under everyday conditions"
        : `everyday tides reach it at ${slrLabel(daily.slr, units)}`,
    );
  } else {
    parts.push("everyday tides don't reach it in any modeled scenario");
  }
  return parts.join("; ") + "." + note;
}

export function ProbeCard({ lon, lat, units, coords, current, onPick, onClose }: Props) {
  const key = `${lon.toFixed(6)},${lat.toFixed(6)}`;
  const [state, setState] = useState<{ key: string; cells?: ProbeCell[]; error?: string }>({ key });
  const loading = state.key !== key || (!state.cells && !state.error);

  useEffect(() => {
    const ac = new AbortController();
    probeLocation(lon, lat, ac.signal)
      .then((cells) => setState({ key, cells }))
      .catch((e) => {
        if (!ac.signal.aborted) setState({ key, error: e instanceof Error ? e.message : "Could not load data" });
      });
    return () => ac.abort();
  }, [lon, lat, key]);

  const cells = state.key === key ? state.cells : undefined;
  const at = (slr: number, storm: number) => cells?.find((c) => c.slr === slr && c.storm === storm);

  return (
    <section aria-labelledby="probe-h" aria-busy={loading} className="rounded-xl border border-line bg-panel-2/60 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="probe-h" className="text-sm font-semibold">
            Flood outlook at this point
          </h3>
          {coords === "hash" ? (
            <p className="font-mono text-[11px] text-muted" title={`${lat.toFixed(5)}, ${lon.toFixed(5)}`}>
              {hashOf(lat, lon)}
            </p>
          ) : (
            <p className="font-mono text-[11px] text-muted">
              {lat.toFixed(5)}, {lon.toFixed(5)}
            </p>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Close flood outlook" className="rounded-md p-1 text-muted hover:bg-panel hover:text-ink">
          <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
            <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <p className="mt-2 min-h-10 text-sm leading-snug">
        {state.error ? (
          <span className="text-red-600">{state.error}</span>
        ) : cells ? (
          summarize(cells, units)
        ) : (
          <span className="text-muted">Checking all 32 scenarios…</span>
        )}
      </p>

      <table className="mt-3 w-full table-fixed border-separate border-spacing-[3px] text-[11px]">
        <caption className="sr-only">
          Flooding at this location for each sea level rise and storm scenario. Select a cell to show that scenario.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="w-14 text-left font-medium text-muted">
              SLR
            </th>
            {STORMS.map((s) => (
              <th key={s.value} scope="col" className="font-medium text-muted">
                {s.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...SLR_STEPS].reverse().map((slr) => (
            <tr key={slr}>
              <th scope="row" className="text-left font-mono font-normal tabular-nums text-muted">
                {units === "ft" ? `${cmToFt(slr)} ft` : `${slr / 100} m`}
              </th>
              {STORMS.map((s) => {
                const c = at(slr, s.value);
                const isCurrent = current.slr === slr && current.storm === s.value;
                const status = !c ? "loading" : c.flood === null ? "no data" : c.flood ? "flooded" : c.low ? "low-lying" : "dry";
                return (
                  <td key={s.value} className="p-0">
                    <button
                      type="button"
                      onClick={() => onPick(slr, s.value)}
                      aria-label={`${slrLabel(slr, units)}, ${stormInfo(s.value).label}: ${status}`}
                      aria-pressed={isCurrent}
                      className={`h-5 w-full rounded-[4px] transition ${loading ? "animate-pulse" : ""} ${
                        isCurrent ? "ring-2 ring-ink ring-offset-1 ring-offset-panel" : "hover:ring-1 hover:ring-muted"
                      }`}
                      style={{
                        background: !c
                          ? "var(--line)"
                          : c.flood === null
                            ? "repeating-linear-gradient(45deg, var(--line) 0 3px, transparent 3px 6px)"
                            : c.flood
                            ? "var(--flood)"
                            : c.low
                              ? "var(--low)"
                              : "color-mix(in oklab, var(--line) 55%, transparent)",
                      }}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        <span className="flex items-center gap-1">
          <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: "var(--flood)" }} /> Flooded
        </span>
        <span className="flex items-center gap-1">
          <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: "var(--low)" }} /> Low-lying
        </span>
        <span className="flex items-center gap-1">
          <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: "color-mix(in oklab, var(--line) 55%, transparent)" }} /> Dry
        </span>
      </div>
    </section>
  );
}
