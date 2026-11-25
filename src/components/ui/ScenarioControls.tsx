import { useId } from "react";
import { GUIDANCE_2100_FT, SLR_STEPS, STORMS, cmToFt, slrLabel, stormInfo, type Units } from "@/lib/scenarios";

type Props = {
  slr: number;
  storm: number;
  units: Units;
  onChange: (patch: { slr?: number; storm?: number }) => void;
  title?: string;
  accent?: string;
};

export function ScenarioControls({ slr, storm, units, onChange, title, accent = "var(--accent)" }: Props) {
  const id = useId();
  const idx = SLR_STEPS.indexOf(slr as (typeof SLR_STEPS)[number]);
  const pct = (i: number) => (i / (SLR_STEPS.length - 1)) * 100;
  // Guidance band: steps whose ft value falls within the 2100 projection range (rounded to step resolution).
  const inGuide = (cm: number) => {
    const ft = cmToFt(cm);
    return ft >= GUIDANCE_2100_FT[0] && ft <= GUIDANCE_2100_FT[1] + 0.05;
  };
  const guideIdx = SLR_STEPS.map((s, i) => (inGuide(s) ? i : -1)).filter((i) => i >= 0);
  const g0 = guideIdx[0];
  const g1 = guideIdx[guideIdx.length - 1];

  return (
    <section aria-labelledby={`${id}-h`} className="space-y-4">
      {title ? (
        <h3 id={`${id}-h`} className="text-xs font-semibold uppercase tracking-wider text-muted">
          {title}
        </h3>
      ) : (
        <h3 id={`${id}-h`} className="sr-only">
          Scenario
        </h3>
      )}

      <div>
        <div className="flex items-baseline justify-between">
          <label htmlFor={`${id}-slr`} className="text-sm font-medium">
            Sea level rise
          </label>
          <output htmlFor={`${id}-slr`} className="font-mono text-2xl font-semibold tabular-nums tracking-tight" style={{ color: accent }}>
            {slrLabel(slr, units)}
          </output>
        </div>

        <div className="relative mt-3">
          {/* Guidance band, aligned with the 20px thumb's travel. */}
          {g0 !== undefined ? (
            <div
              className="absolute top-[9px] h-1.5 rounded-full opacity-30"
              style={{
                background: "var(--guide)",
                left: `calc(10px + (100% - 20px) * ${pct(g0) / 100} - 6px)`,
                width: `calc((100% - 20px) * ${(pct(g1) - pct(g0)) / 100} + 12px)`,
              }}
              aria-hidden="true"
            />
          ) : null}
          <input
            id={`${id}-slr`}
            type="range"
            min={0}
            max={SLR_STEPS.length - 1}
            step={1}
            value={idx < 0 ? 0 : idx}
            onChange={(e) => onChange({ slr: SLR_STEPS[Number(e.target.value)] })}
            aria-valuetext={`${slrLabel(slr, units)} of sea level rise`}
            className="relative z-10 h-6 w-full cursor-pointer appearance-none bg-transparent
              [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-line/70
              [&::-webkit-slider-thumb]:-mt-[7px] [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-[var(--thumb)] [&::-webkit-slider-thumb]:shadow-md
              [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-line/70
              [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-[var(--thumb)]"
            style={{ ["--thumb" as string]: accent }}
          />
          <div className="relative mx-[10px] mt-1 h-4 text-[10px] tabular-nums text-muted" aria-hidden="true">
            {SLR_STEPS.map((s, i) => (
              <button
                key={s}
                type="button"
                tabIndex={-1}
                onClick={() => onChange({ slr: s })}
                className={`absolute -translate-x-1/2 hover:text-ink ${s === slr ? "font-semibold text-ink" : ""}`}
                style={{ left: `${pct(i)}%` }}
              >
                {units === "ft" ? cmToFt(s) : s / 100}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          <span className="inline-block h-2 w-4 rounded-full opacity-40" style={{ background: "var(--guide)" }} />
          Projected by 2100 under the CA Sea Level Rise Guidance (2024): {GUIDANCE_2100_FT[0]}–{GUIDANCE_2100_FT[1]} ft
        </p>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Storm</legend>
        <div role="radiogroup" className="mt-2 grid grid-cols-4 gap-1 rounded-lg bg-panel-2 p-1">
          {STORMS.map((s) => {
            const on = s.value === storm;
            return (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={on}
                title={s.detail}
                onClick={() => onChange({ storm: s.value })}
                className={`rounded-md px-1 py-1.5 text-xs font-medium transition ${
                  on ? "bg-panel text-ink shadow-sm ring-1 ring-line" : "text-muted hover:text-ink"
                }`}
              >
                {s.short}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[11px] text-muted">{stormInfo(storm).detail}</p>
      </fieldset>
    </section>
  );
}
