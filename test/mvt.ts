// Minimal Mapbox Vector Tile encoder for tests: polygon features only, no properties.
// Spec: https://github.com/mapbox/vector-tile-spec/tree/master/2.1
import { PbfWriter } from "pbf";

export type Point = [number, number];
/** One feature: a list of rings (exterior rings and holes, any winding). Several exteriors = a multipolygon. */
export type PolygonFeature = Point[][];
export type MvtLayer = { name: string; extent?: number; features: PolygonFeature[] };

const zigzag = (n: number) => (n << 1) ^ (n >> 31);
const command = (id: number, count: number) => (id & 0x7) | (count << 3);

/** Geometry commands for a polygon: MoveTo, LineTo × (n − 1), ClosePath per ring, with delta-encoded params. */
export function polygonGeometry(rings: Point[][]): number[] {
  const out: number[] = [];
  let cx = 0;
  let cy = 0;
  for (const ring of rings) {
    ring.forEach(([x, y], i) => {
      if (i === 0) out.push(command(1, 1));
      else if (i === 1) out.push(command(2, ring.length - 1));
      out.push(zigzag(x - cx), zigzag(y - cy));
      cx = x;
      cy = y;
    });
    out.push(command(7, 1));
  }
  return out;
}

function writeFeature(rings: PolygonFeature, pbf: PbfWriter) {
  pbf.writeVarintField(3, 3); // type = POLYGON
  pbf.writePackedVarint(4, polygonGeometry(rings));
}

function writeLayer(layer: MvtLayer, pbf: PbfWriter) {
  pbf.writeVarintField(15, 2); // version
  pbf.writeStringField(1, layer.name);
  for (const f of layer.features) pbf.writeMessage(2, writeFeature, f);
  pbf.writeVarintField(5, layer.extent ?? 4096);
}

/** Encode layers as an MVT tile; returns an ArrayBuffer like a PMTiles `RangeResponse.data`. */
export function encodeMvt(layers: MvtLayer[]): ArrayBuffer {
  const pbf = new PbfWriter();
  for (const layer of layers) pbf.writeMessage(3, writeLayer, layer);
  const bytes = pbf.finish();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Axis-aligned square ring. */
export const square = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
