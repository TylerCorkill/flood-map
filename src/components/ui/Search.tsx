import { useEffect, useId, useRef, useState } from "react";

type PhotonProps = {
  name?: string;
  housenumber?: string;
  street?: string;
  city?: string;
  county?: string;
  state?: string;
  postcode?: string;
  countrycode?: string;
  /** [minLon, maxLat, maxLon, minLat], present for areas. */
  extent?: [number, number, number, number];
};
type PhotonFeature = { properties: PhotonProps; geometry: { coordinates: [number, number] } };

type Result = {
  key: string;
  title: string;
  detail: string;
  lon: number;
  lat: number;
  bbox?: [number, number, number, number];
};

const ENDPOINT = "https://photon.komoot.io/api/";
/** Rectangle around California (minLon, minLat, maxLon, maxLat); results are then filtered to the state. */
const CA_BBOX = "-124.6,32.4,-114.1,42.1";
const DEBOUNCE_MS = 250;
const MIN_CHARS = 3;
const LIMIT = 6;

function toResult(f: PhotonFeature, i: number): Result {
  const p = f.properties;
  const [lon, lat] = f.geometry.coordinates;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const title = p.name ?? (street || p.city || p.county || "Unnamed place");
  const detail = [p.name && street ? street : null, p.city, p.county && p.county !== p.city ? p.county : null, p.postcode]
    .filter((v) => v && v !== title)
    .join(", ");
  const bbox = p.extent ? ([p.extent[0], p.extent[3], p.extent[2], p.extent[1]] as Result["bbox"]) : undefined;
  return { key: `${i}:${lon},${lat}`, title, detail, lon, lat, bbox };
}

/**
 * Address / place search with suggestions while typing, via Photon (OpenStreetMap data,
 * built for search-as-you-type; Nominatim's usage policy forbids that). Restricted to California.
 */
export function Search({
  onPick,
  onClose,
  autoFocus,
}: {
  onPick: (r: { lon: number; lat: number; bbox?: [number, number, number, number] }) => void;
  /** Called on Escape when there is no open list to close. */
  onClose?: () => void;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set when q changes because a result was picked, so that change doesn't search again. */
  const skipNext = useRef(false);
  const listId = useId();

  async function run(query: string) {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setError(null);
    try {
      const url = new URL(ENDPOINT);
      // Ask for extra: some hits inside the rectangle are in Nevada, Oregon or Mexico.
      url.search = new URLSearchParams({ q: query, limit: String(LIMIT * 2), lang: "en", bbox: CA_BBOX }).toString();
      const res = await fetch(url, { signal: ac.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = (await res.json()) as { features: PhotonFeature[] };
      const seen = new Set<string>();
      const list = data.features
        .filter((f) => f.properties.countrycode === "US" && f.properties.state === "California")
        .map(toResult)
        .filter((r) => {
          // OSM often has the same place as a node and a way; show it once.
          const k = `${r.title}|${r.detail}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .slice(0, LIMIT);
      setResults(list);
      setActive(list.length ? 0 : -1);
      setOpen(true);
      return list;
    } catch (err) {
      if (!ac.signal.aborted) setError(err instanceof Error ? err.message : "Search failed");
      return null;
    } finally {
      if (abort.current === ac) setBusy(false);
    }
  }

  function cancel() {
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
    setBusy(false);
  }

  // Debounced suggestions while typing.
  useEffect(() => {
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    const query = q.trim();
    if (query.length < MIN_CHARS) return; // onChange already cleared the list
    timer.current = setTimeout(() => void run(query), DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q]);

  function onChange(value: string) {
    setQ(value);
    if (value.trim().length < MIN_CHARS) {
      cancel();
      setResults(null);
      setOpen(false);
      setError(null);
    }
  }

  useEffect(() => () => abort.current?.abort(), []);

  function pick(r: Result) {
    cancel();
    onPick({ lon: r.lon, lat: r.lat, bbox: r.bbox });
    const label = r.detail ? `${r.title}, ${r.detail}` : r.title;
    if (label !== q) {
      skipNext.current = true;
      setQ(label);
    }
    setResults(null);
    setOpen(false);
    setActive(-1);
    // Dismiss the on-screen keyboard so the map is visible.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (open && results?.length) {
      pick(results[active >= 0 ? active : 0]);
      return;
    }
    const query = q.trim();
    if (!query) return;
    if (timer.current) clearTimeout(timer.current);
    const list = await run(query);
    if (list?.length === 1) pick(list[0]);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const n = results?.length ?? 0;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!n) return;
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n));
    } else if (e.key === "Escape") {
      if (open || error) {
        e.preventDefault();
        setOpen(false);
        setError(null);
      } else if (onClose) {
        e.preventDefault();
        onClose();
      }
    }
  }

  const showList = open && results != null;
  const optionId = (i: number) => `${listId}-opt-${i}`;

  return (
    <div className="relative">
      <form role="search" onSubmit={submit} className="relative">
        <label htmlFor="place-search" className="sr-only">
          Search for an address or place in California
        </label>
        <svg viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <input
          id="place-search"
          type="search"
          enterKeyHint="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
          value={q}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => results && setOpen(true)}
          onBlur={() => setOpen(false)}
          placeholder="Search an address or place"
          autoComplete="off"
          autoFocus={autoFocus}
          onKeyDown={onKeyDown}
          className={`w-full rounded-lg border border-line bg-panel py-2 shadow-lg pl-9 ${busy ? "pr-24" : "pr-3"} text-base md:text-sm placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25`}
        />
        {busy ? (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted" aria-live="polite">
            Searching…
          </span>
        ) : null}
      </form>
      {error ? <p className="mt-1 rounded-md bg-panel px-2 py-1 text-xs text-red-600 shadow">{error}</p> : null}
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Search suggestions"
          className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-panel py-1 shadow-lg"
        >
          {results.length === 0 ? (
            <li role="presentation" className="px-3 py-2 text-sm text-muted">
              No matches in California.
            </li>
          ) : (
            results.map((r, i) => (
              <li
                key={r.key}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                // mousedown, not click: keep focus in the input so its blur doesn't close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(r);
                }}
                onMouseEnter={() => setActive(i)}
                className={`cursor-pointer px-3 py-2 text-sm ${i === active ? "bg-panel-2" : ""}`}
              >
                <span className="block truncate font-medium">{r.title}</span>
                {r.detail ? <span className="block truncate text-xs text-muted">{r.detail}</span> : null}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
