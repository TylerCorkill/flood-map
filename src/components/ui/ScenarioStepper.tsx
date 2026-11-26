import { GUIDANCE_2100_FT, SLR_STEPS, STORMS, inGuidance, slrLabel, stormInfo, type Units } from "@/lib/scenarios";

type Props = {
  slr: number;
  storm: number;
  units: Units;
  onChange: (patch: { slr?: number; storm?: number }) => void;
  /** Prefix for the labels in compare mode, e.g. "A". */
  tag?: string;
  accent?: string;
};

/**
 * One-line scenario controls for the mobile sheet header: −/+ steppers for sea level
 * rise and a native picker for the storm. Desktop uses `ScenarioControls`.
 */
export function ScenarioStepper({ slr, storm, units, onChange, tag, accent = "var(--accent)" }: Props) {
  const idx = Math.max(0, SLR_STEPS.indexOf(slr as (typeof SLR_STEPS)[number]));
  const last = SLR_STEPS.length - 1;
  const prefix = tag ? `${tag} · ` : "";
  const guide = inGuidance(SLR_STEPS[idx]);

  return (
    <div className="flex gap-2">
      <div
        role="group"
        aria-label={`${prefix}Sea level rise`}
        className="flex h-12 min-w-0 flex-1 items-center rounded-[10px] bg-panel-2"
      >
        <button
          type="button"
          aria-label="Less sea level rise"
          disabled={idx === 0}
          onClick={() => onChange({ slr: SLR_STEPS[idx - 1] })}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink disabled:opacity-30"
        >
          <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
            <path d="M5 10h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <div className="flex min-w-0 flex-1 flex-col items-center gap-px">
          <span className="truncate text-[10px] font-medium tracking-wider text-muted uppercase">{prefix}Sea level rise</span>
          <output
            aria-live="polite"
            className="flex items-center gap-1.5 font-mono text-base font-semibold tabular-nums"
            style={{ color: accent }}
          >
            {slrLabel(SLR_STEPS[idx], units)}
            {guide ? (
              <span
                className="h-[7px] w-[7px] rounded-full bg-[var(--guide)]"
                title={`Within the 2100 projection (${GUIDANCE_2100_FT[0]}–${GUIDANCE_2100_FT[1]} ft)`}
              >
                <span className="sr-only">, within the 2100 projection</span>
              </span>
            ) : null}
          </output>
        </div>
        <button
          type="button"
          aria-label="More sea level rise"
          disabled={idx === last}
          onClick={() => onChange({ slr: SLR_STEPS[idx + 1] })}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink disabled:opacity-30"
        >
          <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
            <path d="M5 10h10M10 5v10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <label className="relative flex h-12 w-[124px] shrink-0 items-center justify-between gap-1.5 rounded-[10px] bg-panel-2 pr-2.5 pl-3 focus-within:ring-2 focus-within:ring-accent">
        <span className="flex flex-col gap-px">
          <span className="text-[10px] font-medium tracking-wider text-muted uppercase">{prefix}Storm</span>
          <span className="text-[15px] font-semibold">{stormInfo(storm).short}</span>
        </span>
        <svg viewBox="0 0 20 20" className="h-4 w-4 text-muted" aria-hidden="true">
          <path d="m6 8 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <select
          aria-label={`${prefix}Storm`}
          value={storm}
          onChange={(e) => onChange({ storm: Number(e.target.value) })}
          className="absolute inset-0 h-full w-full cursor-pointer text-base opacity-0"
        >
          {STORMS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
