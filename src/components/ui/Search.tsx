import { useRef, useState } from "react";

type Result = { display_name: string; lat: string; lon: string; boundingbox: [string, string, string, string] };

/** Address / place search via OpenStreetMap Nominatim, restricted to California. Fires on submit only (usage policy). */
export function Search({
  onPick,
  onClose,
  autoFocus,
}: {
  onPick: (r: { lon: number; lat: number; bbox?: [number, number, number, number] }) => void;
  /** Called on Escape. */
  onClose?: () => void;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const query = q.trim();
    if (!query) return;
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setError(null);
    try {
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.search = new URLSearchParams({
        q: query,
        format: "json",
        countrycodes: "us",
        viewbox: "-124.6,42.1,-117.0,32.4",
        bounded: "1",
        limit: "6",
      }).toString();
      const res = await fetch(url, { signal: ac.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = (await res.json()) as Result[];
      setResults(data);
      if (data.length === 1) pick(data[0]);
    } catch (err) {
      if (!ac.signal.aborted) setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  function pick(r: Result) {
    const [s, n, w, e] = r.boundingbox.map(Number);
    onPick({ lon: Number(r.lon), lat: Number(r.lat), bbox: [w, s, e, n] });
    setResults(null);
  }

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
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search an address or place"
          autoComplete="off"
          autoFocus={autoFocus}
          onKeyDown={(e) => {
            if (e.key === "Escape" && onClose) {
              e.preventDefault();
              onClose();
            }
          }}
          className="w-full rounded-lg border border-line bg-panel py-2 pl-9 pr-16 text-base md:text-sm placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
        />
        <button
          type="submit"
          disabled={busy}
          className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-ink disabled:opacity-60"
        >
          {busy ? "…" : "Go"}
        </button>
      </form>
      {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : null}
      {results ? (
        <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-panel py-1 shadow-lg">
          {results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">No matches in California.</li>
          ) : (
            results.map((r) => (
              <li key={`${r.lat},${r.lon},${r.display_name}`}>
                <button type="button" onClick={() => pick(r)} className="w-full px-3 py-2 text-left text-sm hover:bg-panel-2">
                  {r.display_name}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
