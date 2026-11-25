import { useMapStore, type Basemap, type Coords, type LayerToggles, type Theme } from "@/state/store";
import { PRODUCTS } from "@/lib/scenarios";
import { BASEMAPS, PRODUCT_STYLE } from "@/components/map/layers";

const ROWS: { key: keyof LayerToggles; label: string; description: string; swatch: React.ReactNode }[] = [
  {
    key: "fldhazd",
    label: PRODUCTS.fldhazd.label,
    description: PRODUCTS.fldhazd.description,
    swatch: <span className="block h-full w-full rounded-[3px]" style={{ background: PRODUCT_STYLE.fldhazd.fill }} />,
  },
  {
    key: "lowfld",
    label: PRODUCTS.lowfld.label,
    description: PRODUCTS.lowfld.description,
    swatch: <span className="block h-full w-full rounded-[3px]" style={{ background: PRODUCT_STYLE.lowfld.fill }} />,
  },
  {
    key: "uncertainty",
    label: "Uncertainty range",
    description:
      "Shaded: the maximum flood extent once model and elevation uncertainty are included. Dashed: the minimum extent.",
    swatch: (
      <span
        className="block h-full w-full rounded-[3px] border-[1.5px] border-dashed"
        style={{ background: `${PRODUCT_STYLE.maxinun.fill}66`, borderColor: PRODUCT_STYLE.mininun.line }}
      />
    ),
  },
];

export function LayerControls() {
  const layers = useMapStore((s) => s.layers);
  const toggle = useMapStore((s) => s.toggleLayer);
  const opacity = useMapStore((s) => s.opacity);
  const set = useMapStore((s) => s.set);

  return (
    <section aria-labelledby="layers-h" className="space-y-3">
      <h3 id="layers-h" className="text-xs font-semibold uppercase tracking-wider text-muted">
        Layers
      </h3>
      <ul className="space-y-1">
        {ROWS.map((r) => (
          <li key={r.key}>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-panel-2">
              <input
                type="checkbox"
                checked={layers[r.key]}
                onChange={() => toggle(r.key)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span className="mt-0.5 h-4 w-5 shrink-0" aria-hidden="true">
                {r.swatch}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-5">{r.label}</span>
                <span className="block text-xs leading-snug text-muted">{r.description}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3 px-2">
        <label htmlFor="opacity" className="text-xs text-muted">
          Opacity
        </label>
        <input
          id="opacity"
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={opacity}
          onChange={(e) => set({ opacity: Number(e.target.value) })}
          className="h-1 flex-1 accent-[var(--accent)]"
        />
        <span className="w-9 text-right font-mono text-xs tabular-nums text-muted">{Math.round(opacity * 100)}%</span>
      </div>
    </section>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: T;
  options: { value: T; label: React.ReactNode; title?: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`grid gap-1 rounded-lg bg-panel-2 p-1 ${className}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${
            value === o.value ? "bg-panel text-ink shadow-sm ring-1 ring-line" : "text-muted hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SunIcon = (
  <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <circle cx="8" cy="8" r="3" />
    <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.06 1.06M11.54 11.54l1.06 1.06M3.4 12.6l1.06-1.06M11.54 4.46l1.06-1.06" />
  </svg>
);
const MoonIcon = (
  <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M13.5 9.6A5.5 5.5 0 0 1 6.4 2.5a5.5 5.5 0 1 0 7.1 7.1Z" />
  </svg>
);

export function BasemapControls() {
  const basemap = useMapStore((s) => s.basemap);
  const theme = useMapStore((s) => s.theme);
  const units = useMapStore((s) => s.units);
  const coords = useMapStore((s) => s.coords);
  const set = useMapStore((s) => s.set);
  return (
    <section aria-label="Map" className="space-y-2">
      <div className="flex gap-2">
        <Segmented<Theme>
          label="Color mode"
          className="flex-1"
          value={theme}
          onChange={(v) => set({ themeMode: v })}
          options={[
            { value: "light", label: <>{SunIcon}Light</> },
            { value: "dark", label: <>{MoonIcon}Dark</> },
          ]}
        />
        <Segmented
          label="Units"
          value={units}
          onChange={(v) => set({ units: v })}
          options={[
            { value: "ft", label: "ft" },
            { value: "m", label: "m" },
          ]}
        />
      </div>
      <Segmented<Coords>
        label="Location"
        value={coords}
        onChange={(v) => set({ coords: v })}
        options={[
          { value: "hash", label: "HexHash" },
          { value: "latlon", label: "Lat, lon" },
        ]}
      />
      <Segmented<Basemap>
        label="Basemap"
        value={basemap}
        onChange={(v) => set({ basemap: v })}
        options={(Object.keys(BASEMAPS) as Basemap[]).map((k) => ({ value: k, label: BASEMAPS[k].label }))}
      />
    </section>
  );
}
