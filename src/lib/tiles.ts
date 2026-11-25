import { PMTiles, Protocol } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { SLR_STEPS, STORMS, layerId, type ProductKey } from "@/lib/scenarios";
import { tileUrl } from "@/components/map/layers";

/** One shared protocol so map rendering and point probes reuse the same headers/directories cache. */
export const protocol = new Protocol({ metadata: false });

const archives = new Map<string, PMTiles>();
function archive(id: string): PMTiles {
  const url = tileUrl(id);
  let p = archives.get(url);
  if (!p) {
    p = protocol.get(url) ?? new PMTiles(url);
    protocol.add(p);
    archives.set(url, p);
  }
  return p;
}

function lngLatToTile(lon: number, lat: number, z: number) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return { x: Math.floor(x), y: Math.floor(y), fx: x - Math.floor(x), fy: y - Math.floor(y) };
}

/** Even-odd point-in-polygon across all rings, which handles holes regardless of winding. */
function inRings(rings: { x: number; y: number }[][], px: number, py: number) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** Is the point covered by any polygon in the given layer file? Uses the archive's max zoom (full detail). */
export async function pointCovered(id: string, lon: number, lat: number, signal?: AbortSignal) {
  const pm = archive(id);
  const header = await pm.getHeader();
  const z = header.maxZoom;
  const t = lngLatToTile(lon, lat, z);
  const res = await pm.getZxy(z, t.x, t.y, signal);
  if (!res) return false;
  const tile = new VectorTile(new PbfReader(new Uint8Array(res.data)));
  const layer = tile.layers.hazard;
  if (!layer) return false;
  const px = t.fx * layer.extent;
  const py = t.fy * layer.extent;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const [x0, y0, x1, y1] = f.bbox();
    if (px < x0 || px > x1 || py < y0 || py > y1) continue;
    if (inRings(f.loadGeometry(), px, py)) return true;
  }
  return false;
}

/** null = layer could not be read (e.g. missing file), shown as "no data" rather than dry. */
export type ProbeCell = { slr: number; storm: number; flood: boolean | null; low: boolean | null };

/**
 * For a location, test every SLR × storm combination for flood extent and low-lying flooding.
 * 64 small range requests; directories are cached per archive after the first hit.
 */
export async function probeLocation(lon: number, lat: number, signal?: AbortSignal): Promise<ProbeCell[]> {
  const jobs: Promise<ProbeCell>[] = [];
  for (const slr of SLR_STEPS) {
    for (const { value: storm } of STORMS) {
      const check = (p: ProductKey) =>
        pointCovered(layerId(p, slr, storm), lon, lat, signal).catch((e): null => {
          if (signal?.aborted) throw e;
          return null;
        });
      jobs.push(
        Promise.all([check("fldhazd"), check("lowfld")]).then(([flood, low]) => ({ slr, storm, flood, low })),
      );
    }
  }
  return Promise.all(jobs);
}
