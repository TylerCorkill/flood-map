/**
 * Copied from the HexHash Explorer repo (geohash, src/lib/hexhash.ts); keep the two in sync.
 *
 * HexHash — a hierarchical hexagonal geohash on an icosahedron.
 *
 * Every character of a hash is one level of zoom:
 *   "A"     → one of 32 root cells (20 hexagons + 12 pentagons, like a soccer ball)
 *   "Al"    → one of the ≤61 children of "A"
 *   "AlX"   → one of the ≤61 children of "Al", …
 * so a hash's prefix is always its parent, and cells nest exactly.
 *
 * Curvature: the sphere is unfolded onto the 20 faces of an icosahedron with a
 * gnomonic projection. Each face carries the same hexagonal lattice, so cells keep a
 * near-constant size and shape everywhere (no stretching toward the poles the way a
 * lat/lng grid does). The price, as on any hex-tiled sphere, is 12 pentagons: one at
 * each icosahedron vertex, at every level.
 *
 * Hierarchy: lattice points are Eisenstein integers a + bρ (ρ = e^{iπ/3}). Going one
 * level finer multiplies coordinates by g = 5 + 4ρ (|g|² = 61), which scales by √61 ≈ 7.81
 * and rotates by ≈ 26.3°. The 61 children of a cell are the fine lattice points nearest
 * to it, one per residue class mod g, and because g has no integer factor there are
 * never ties, so the digit set is unique and symmetric under 60° turns. 61 is the
 * largest such count that fits one base64 character, so 3 symbols ("9", "-", "_") are
 * never used as digits. Pentagons have 51 children (one 60° sector is missing).
 */

export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Deepest level supported (hash length MAX_LEVEL + 1). Keeps all integer math exact in doubles. */
export const MAX_LEVEL = 8;
export const EARTH_RADIUS_KM = 6371.0088;

// ───────────────────────── Eisenstein integer arithmetic ─────────────────────────
/** a + bρ with ρ = e^{iπ/3}. */
type E = [number, number];

const SQ3_2 = Math.sqrt(3) / 2;
const z0 = (x: number) => (x === 0 ? 0 : x); // normalise -0
const add = (x: E, y: E): E => [x[0] + y[0], x[1] + y[1]];
const sub = (x: E, y: E): E => [x[0] - y[0], x[1] - y[1]];
const mul = (x: E, y: E): E => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0] + x[1] * y[1]];
const conj = (x: E): E => [x[0] + x[1], -x[1]];
const isZero = (x: E) => x[0] === 0 && x[1] === 0;
const cross = (x: E, y: E) => x[0] * y[1] - x[1] * y[0];
const key = (x: E) => `${z0(x[0])},${z0(x[1])}`;
const RHO: E[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const mod6 = (j: number) => ((j % 6) + 6) % 6;
const rot = (x: E, j: number): E => mul(x, RHO[mod6(j)]);
/** Vector from a vertex along a face edge, at angle 60j + 30° (length √3 in root units). */
const EDGE = (j: number): E => rot([1, 1], j);
const toXY = (x: E): [number, number] => [x[0] + x[1] / 2, x[1] * SQ3_2];
const fromXY = (x: number, y: number): [number, number] => [x - y / SQ3_2 / 2, y / SQ3_2];

/** Nearest lattice point to fractional axial coordinates (cube rounding). */
function hexRound(q: number, r: number): E {
  const s = -q - r;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return [z0(rq), z0(rr)];
}

const G: E = [5, 4];
const G_NORM = 61;
const GPOW: E[] = [[1, 0]];
for (let k = 1; k <= MAX_LEVEL; k++) GPOW.push(mul(GPOW[k - 1], G));
/** Edge-ray directions expressed in level-k lattice units (for exact sector tests). */
const RAY: E[][] = GPOW.map((gk) => [0, 1, 2, 3, 4, 5].map((j) => mul(EDGE(j), gk)));

/** Parent lattice point: the multiple of g nearest to z. */
function parentOf(z: E): E {
  const t = mul(z, conj(G));
  return hexRound(t[0] / G_NORM, t[1] / G_NORM);
}

/** The 61 child offsets, sorted so "A" is the centre child and the rest spiral outward. */
const DIGITS: E[] = (() => {
  const out: E[] = [];
  for (let a = -9; a <= 9; a++) for (let b = -9; b <= 9; b++) {
    const d: E = [a, b];
    if (isZero(parentOf(d))) out.push(d);
  }
  const ang = (d: E) => { const [x, y] = toXY(d); return (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI); };
  const n = (d: E) => d[0] * d[0] + d[0] * d[1] + d[1] * d[1];
  out.sort((p, q) => n(p) - n(q) || ang(p) - ang(q));
  if (out.length !== G_NORM) throw new Error(`digit set has ${out.length} entries`);
  return out;
})();
const DIGIT_INDEX = new Map(DIGITS.map((d, i) => [key(d), i]));
export const DIGIT_COUNT = DIGITS.length; // 61

// ───────────────────────── Icosahedron ─────────────────────────
type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const rad = Math.PI / 180;
const fromLatLng = (lat: number, lng: number): V3 => {
  const φ = lat * rad, λ = lng * rad;
  return [Math.cos(φ) * Math.cos(λ), Math.cos(φ) * Math.sin(λ), Math.sin(φ)];
};
const toLatLng = (p: V3): [number, number] => {
  const n = len3(p);
  return [Math.asin(Math.max(-1, Math.min(1, p[2] / n))) / rad, Math.atan2(p[1], p[0]) / rad];
};

/** Pole-aligned icosahedron, rotated so 9 of the 10 ring vertices sit in oceans. */
const LNG0 = -165;
const RING_LAT = Math.atan(0.5) / rad;
const VERTS: V3[] = [
  fromLatLng(90, 0),
  ...[0, 1, 2, 3, 4].map((i) => fromLatLng(RING_LAT, LNG0 + 72 * i)),
  ...[0, 1, 2, 3, 4].map((i) => fromLatLng(-RING_LAT, LNG0 + 36 + 72 * i)),
  fromLatLng(-90, 0),
];
const FACES: [number, number, number][] = (() => {
  const f: [number, number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const u = 1 + i, u2 = 1 + ((i + 1) % 5), l = 6 + i, l2 = 6 + ((i + 1) % 5);
    f.push([0, u, u2], [u, l, u2], [l, l2, u2], [11, l2, l]);
  }
  // Make every face counter-clockwise when seen from outside.
  return f.map(([a, b, c]) => {
    const n = cross3(sub3(VERTS[b], VERTS[a]), sub3(VERTS[c], VERTS[a]));
    return dot(n, VERTS[a]) > 0 ? [a, b, c] : [a, c, b];
  });
})();
const FACE_CENTER: V3[] = FACES.map(([a, b, c]) => {
  const s: V3 = [0, 1, 2].map((i) => (VERTS[a][i] + VERTS[b][i] + VERTS[c][i]) / 3) as V3;
  return s;
});
const PLANE_DIST = len3(FACE_CENTER[0]);
const EDGE_3D = len3(sub3(VERTS[FACES[0][0]], VERTS[FACES[0][1]]));

/** Faces around each vertex, CCW, each as {face, a, b} with the face read (v, a, b). */
type Around = { face: number; a: number; b: number };
const AROUND: Around[][] = VERTS.map((_, v) => {
  const incident = FACES.map((f, i) => ({ f, i })).filter(({ f }) => f.includes(v)).map(({ f, i }) => {
    const k = f.indexOf(v);
    return { face: i, a: f[(k + 1) % 3], b: f[(k + 2) % 3] };
  });
  const ordered = [incident[0]];
  while (ordered.length < 5) {
    const last = ordered[ordered.length - 1];
    ordered.push(incident.find((x) => x.a === last.b)!);
  }
  return ordered;
});
const AROUND_POS: Map<number, number>[] = AROUND.map((list) => new Map(list.map((x, p) => [x.face, p])));
const EDGE_FACES = new Map<string, number[]>();
FACES.forEach((f, i) => {
  for (let k = 0; k < 3; k++) {
    const e = [f[k], f[(k + 1) % 3]].sort((x, y) => x - y).join(',');
    EDGE_FACES.set(e, [...(EDGE_FACES.get(e) ?? []), i]);
  }
});

// ───────────────────────── Charts ─────────────────────────
/**
 * A chart is the 5 faces around vertex v laid flat in the plane (v at the origin), face
 * AROUND[v][(p + m) % 5] at position p spanning angles 60p ± 30°. The 60° wedge
 * [270°, 330°) — "position 5" — is the gap that makes the pentagon. We always choose m
 * so the region of interest sits at position 2, far from that gap.
 */
type Chart = { v: number; m: number };
/** A face as placed in a chart: vertex id → position in root lattice units. */
type Placed = { face: number; pos: Map<number, E> };

function placement(c: Chart, p: number): Placed {
  const { face, a, b } = AROUND[c.v][(p + c.m) % 5];
  return { face, pos: new Map<number, E>([[c.v, [0, 0]], [a, EDGE(p - 1)], [b, EDGE(p)]]) };
}
/** The face across the outer edge of position p (needed only for big, level-0 cells). */
function outerPlacement(c: Chart, p: number): Placed {
  const inner = placement(c, p);
  const { a, b } = AROUND[c.v][(p + c.m) % 5];
  const face = EDGE_FACES.get([a, b].sort((x, y) => x - y).join(','))!.find((f) => f !== inner.face)!;
  const d = FACES[face].find((x) => x !== a && x !== b)!;
  return { face, pos: new Map<number, E>([[a, EDGE(p - 1)], [b, EDGE(p)], [d, add(EDGE(p - 1), EDGE(p))]]) };
}

/** Exact sector (0–4 face positions, 5 = gap) of a non-zero level-k lattice vector. */
function sector(z: E, k: number): number {
  const R = RAY[k];
  for (let p = 0; p < 6; p++) if (cross(R[(p + 5) % 6], z) >= 0 && cross(z, R[p]) > 0) return p;
  throw new Error('sector of zero vector');
}

/** Which face (placed in chart c) holds lattice point z at level k. */
function locate(c: Chart, z: E, k: number): Placed {
  const p = sector(z, k);
  if (p === 5) throw new Error('point fell in chart gap');
  const A = mul(EDGE(p - 1), GPOW[k]), B = mul(EDGE(p), GPOW[k]);
  return cross(sub(B, A), sub(z, A)) < 0 ? outerPlacement(c, p) : placement(c, p);
}

/** Index j with e = EDGE(j), for an edge vector e. */
function edgeIndex(e: E): number {
  for (let j = 0; j < 6; j++) { const r = EDGE(j); if (r[0] === e[0] && r[1] === e[1]) return j; }
  throw new Error(`not an edge vector: ${e}`);
}

/** Canonical frame of each face: its placement in the fixed chart of its first vertex. */
const CANON: Placed[] = FACES.map((f, i) => placement({ v: f[0], m: 0 }, AROUND_POS[f[0]].get(i)!));
/** Rotation u (in 60° steps) taking a face's canonical frame to its frame in this placement. */
function frameRot(pl: Placed): number {
  const [v0, v1] = FACES[pl.face];
  const c = CANON[pl.face];
  return mod6(edgeIndex(sub(pl.pos.get(v1)!, pl.pos.get(v0)!)) - edgeIndex(sub(c.pos.get(v1)!, c.pos.get(v0)!)));
}

/** Re-express lattice point z (level k) in the chart of its nearest vertex, its face at position 2. */
function rechart(c: Chart, z: E, k: number): { chart: Chart; z: E } {
  const pl = locate(c, z, k);
  const [zx, zy] = toXY(z);
  let best = -1, bestD = Infinity;
  for (const [v, pos] of pl.pos) {
    const [x, y] = toXY(mul(pos, GPOW[k]));
    const d = (x - zx) ** 2 + (y - zy) ** 2;
    if (d < bestD) { bestD = d; best = v; }
  }
  const chart: Chart = { v: best, m: (AROUND_POS[best].get(pl.face)! - 2 + 5) % 5 };
  if (chart.v === c.v && chart.m === c.m) return { chart, z };
  const target = placement(chart, 2);
  const [v0, v1] = FACES[pl.face];
  const u = edgeIndex(sub(target.pos.get(v1)!, target.pos.get(v0)!)) - edgeIndex(sub(pl.pos.get(v1)!, pl.pos.get(v0)!));
  return { chart, z: rot(sub(z, mul(pl.pos.get(best)!, GPOW[k])), u) };
}

/** Chart-plane point (root units, x/y) → sphere. */
function chartToSphere(c: Chart, x: number, y: number): V3 {
  const ang = (Math.atan2(y, x) / rad + 360 + 30) % 360;
  const p = Math.floor(ang / 60) % 6;
  if (p === 5) throw new Error('point fell in chart gap');
  let pl = placement(c, p);
  const A = toXY(EDGE(p - 1)), B = toXY(EDGE(p));
  if ((B[0] - A[0]) * (y - A[1]) - (B[1] - A[1]) * (x - A[0]) < 0) pl = outerPlacement(c, p);
  const ids = [...pl.pos.keys()];
  const P = ids.map((v) => toXY(pl.pos.get(v)!));
  // Barycentric coordinates in the planar triangle, applied to the 3D face → gnomonic inverse.
  const det = (P[1][1] - P[2][1]) * (P[0][0] - P[2][0]) + (P[2][0] - P[1][0]) * (P[0][1] - P[2][1]);
  const w0 = ((P[1][1] - P[2][1]) * (x - P[2][0]) + (P[2][0] - P[1][0]) * (y - P[2][1])) / det;
  const w1 = ((P[2][1] - P[0][1]) * (x - P[2][0]) + (P[0][0] - P[2][0]) * (y - P[2][1])) / det;
  const w = [w0, w1, 1 - w0 - w1];
  const out: V3 = [0, 0, 0];
  ids.forEach((v, i) => { for (let t = 0; t < 3; t++) out[t] += w[i] * VERTS[v][t]; });
  return out;
}

/** Sphere point → (chart, fractional root-unit position) using the point's own face. */
function sphereToChart(p: V3): { chart: Chart; x: number; y: number } {
  let face = 0;
  for (let i = 1; i < 20; i++) if (dot(p, FACE_CENTER[i]) > dot(p, FACE_CENTER[face])) face = i;
  const v = FACES[face].reduce((b, x) => (dot(p, VERTS[x]) > dot(p, VERTS[b]) ? x : b));
  const chart: Chart = { v, m: (AROUND_POS[v].get(face)! - 2 + 5) % 5 };
  const pl = placement(chart, 2);
  // Gnomonic: intersect the ray with the face plane, then barycentric in 3D.
  const n = FACE_CENTER[face];
  const t = dot(n, n) / dot(p, n);
  const q: V3 = [p[0] * t, p[1] * t, p[2] * t];
  const [a, b, c] = FACES[face];
  const total = dot(cross3(sub3(VERTS[b], VERTS[a]), sub3(VERTS[c], VERTS[a])), n);
  const wa = dot(cross3(sub3(VERTS[b], q), sub3(VERTS[c], q)), n) / total;
  const wb = dot(cross3(sub3(VERTS[c], q), sub3(VERTS[a], q)), n) / total;
  const wc = 1 - wa - wb;
  let x = 0, y = 0;
  ([[a, wa], [b, wb], [c, wc]] as const).forEach(([v2, w]) => {
    const [px, py] = toXY(pl.pos.get(v2)!);
    x += w * px; y += w * py;
  });
  return { chart, x, y };
}

// ───────────────────────── Encoding / decoding ─────────────────────────
/** A cell as a lattice point in a chart. */
type Cell = { chart: Chart; z: E; level: number };

const ROOT_FACE_OFFSET = 0; // roots "A"…"T" are the 20 face hexagons
const ROOT_VERTEX_OFFSET = 20; // roots "U"…"f" are the 12 vertex pentagons

/** Hash characters for lattice point z at `level`, walking parents up to the root. */
function encodeLattice(chart: Chart, z: E, level: number): string {
  const digits: string[] = new Array(level);
  for (let k = level; k >= 1; k--) {
    const P = parentOf(z);
    let d = sub(z, mul(G, P));
    if (isZero(P)) {
      // Parent is the pentagon at the chart vertex: express d in that vertex's fixed chart.
      if (isZero(d)) { digits[k - 1] = ALPHABET[0]; z = P; continue; }
      const p = sector(d, k);
      d = rot(d, ((p + chart.m) % 5) - p);
    } else {
      d = rot(d, -frameRot(locate(chart, P, k - 1)));
    }
    digits[k - 1] = ALPHABET[DIGIT_INDEX.get(key(d))!];
    z = P;
  }
  const root = isZero(z) ? ROOT_VERTEX_OFFSET + chart.v : ROOT_FACE_OFFSET + locate(chart, z, 0).face;
  return ALPHABET[root] + digits.join('');
}

function decode(hash: string): Cell {
  if (!hash || hash.length > MAX_LEVEL + 1) throw new Error('bad length');
  const r = ALPHABET.indexOf(hash[0]);
  let chart: Chart, z: E;
  if (r >= ROOT_FACE_OFFSET && r < ROOT_FACE_OFFSET + 20) {
    const f = r - ROOT_FACE_OFFSET, v = FACES[f][0];
    chart = { v, m: (AROUND_POS[v].get(f)! - 2 + 5) % 5 };
    z = RHO[2]; // face centre at position 2
  } else if (r >= ROOT_VERTEX_OFFSET && r < ROOT_VERTEX_OFFSET + 12) {
    chart = { v: r - ROOT_VERTEX_OFFSET, m: 0 };
    z = [0, 0];
  } else throw new Error(`bad root "${hash[0]}"`);

  for (let k = 1; k < hash.length; k++) {
    const idx = ALPHABET.indexOf(hash[k]);
    if (idx < 0 || idx >= DIGIT_COUNT) throw new Error(`bad digit "${hash[k]}"`);
    let d = DIGITS[idx];
    if (isZero(z)) {
      if (!isZero(d)) {
        const q = sector(d, k);
        if (q === 5) throw new Error(`"${hash[k]}" is not a child of pentagon ${hash.slice(0, k)}`);
        d = rot(d, ((q - chart.m + 5) % 5) - q);
      }
    } else {
      d = rot(d, frameRot(locate(chart, z, k - 1)));
    }
    z = add(mul(G, z), d);
    if (!isZero(z)) ({ chart, z } = rechart(chart, z, k));
  }
  return { chart, z, level: hash.length - 1 };
}

const toRoot = (z: E, k: number): [number, number] => {
  // z / g^k as a plane point in root units.
  const g = GPOW[k], n = 61 ** k;
  return toXY(mul(z, conj(g))).map((v) => v / n) as [number, number];
};

// ───────────────────────── Public API ─────────────────────────
export function isValid(hash: string): boolean {
  try { decode(hash); return true; } catch { return false; }
}

/** Hash of the cell containing (lat, lng) at `level` (0…MAX_LEVEL); length is level + 1. */
export function encode(lat: number, lng: number, level: number): string {
  if (level < 0 || level > MAX_LEVEL) throw new Error(`level must be 0…${MAX_LEVEL}`);
  const { chart, x, y } = sphereToChart(fromLatLng(lat, lng));
  // Index at the finest level and truncate, so every prefix is exactly the containing parent.
  const [q, r] = fromXY(x, y);
  const gk = GPOW[MAX_LEVEL];
  const Z = hexRound(q * gk[0] - r * gk[1], q * gk[1] + r * gk[0] + r * gk[1]);
  return encodeLattice(chart, Z, MAX_LEVEL).slice(0, level + 1);
}

export const levelOf = (hash: string) => hash.length - 1;
export const parent = (hash: string) => (hash.length > 1 ? hash.slice(0, -1) : null);
export const ancestors = (hash: string) => Array.from({ length: hash.length - 1 }, (_, i) => hash.slice(0, i + 1));

export function isPentagon(hash: string): boolean {
  const r = ALPHABET.indexOf(hash[0]);
  return r >= ROOT_VERTEX_OFFSET && r < ROOT_VERTEX_OFFSET + 12 && /^A*$/.test(hash.slice(1));
}

export function pentagons(level: number): string[] {
  return Array.from({ length: 12 }, (_, v) => ALPHABET[ROOT_VERTEX_OFFSET + v] + 'A'.repeat(level));
}
export function roots(): string[] {
  return Array.from({ length: 32 }, (_, i) => ALPHABET[i]);
}

export function children(hash: string): string[] {
  if (hash.length > MAX_LEVEL) return [];
  const k = hash.length;
  const pent = isPentagon(hash);
  const out: string[] = [];
  DIGITS.forEach((d, i) => {
    if (pent && !isZero(d) && sector(d, k) === 5) return;
    out.push(hash + ALPHABET[i]);
  });
  return out;
}

export function center(hash: string): [number, number] {
  const { chart, z, level } = decode(hash);
  const [x, y] = toRoot(z, level);
  return toLatLng(chartToSphere(chart, x, y));
}

/** Edge-adjacent cells at the same level (6 for hexagons, 5 for pentagons). */
export function neighbors(hash: string): string[] {
  const { chart, z, level } = decode(hash);
  const out: string[] = [];
  for (const u of RHO) {
    const n = add(z, u);
    if (isZero(z) && sector(u, level) === 5) continue;
    if (isZero(n)) { out.push(encodeLattice(chart, n, level)); continue; }
    const rc = rechart(chart, n, level);
    out.push(encodeLattice(rc.chart, rc.z, level));
  }
  return out;
}

/** All cells within k neighbor steps, nearest first. */
export function disk(hash: string, k: number): string[] {
  const seen = new Set([hash]);
  let frontier = [hash];
  for (let i = 0; i < k; i++) {
    const next: string[] = [];
    for (const h of frontier) for (const n of neighbors(h)) if (!seen.has(n)) { seen.add(n); next.push(n); }
    frontier = next;
  }
  return [...seen];
}

export const commonAncestor = (a: string, b: string): string | null => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i ? a.slice(0, i) : null;
};

export function greatCircleKm(a: [number, number], b: [number, number]): number {
  const p = fromLatLng(...a), q = fromLatLng(...b);
  return Math.atan2(len3(cross3(p, q)), dot(p, q)) * EARTH_RADIUS_KM;
}

export const cellCount = (level: number) => 30 * DIGIT_COUNT ** level + 2;
export const avgAreaKm2 = (level: number) => (4 * Math.PI * EARTH_RADIUS_KM ** 2) / cellCount(level);

// ───────────────────────── Cell shape ─────────────────────────
/**
 * Because hashes nest exactly, a cell's true region is the union of all its descendants
 * (a slightly jagged hexagon). We draw it as the union of its descendants `depth` levels
 * down, with fine hexagon corners keyed exactly so shared edges cancel.
 */
function descendants(cell: Cell, depth: number): { y: E; side: number }[] {
  const { z, level } = cell;
  let items: { y: E; side: number }[] = [{ y: z, side: isZero(z) ? -1 : 9 }];
  for (let i = 1; i <= depth; i++) {
    const next: { y: E; side: number }[] = [];
    for (const { y, side } of items) {
      for (const d of DIGITS) {
        if (isZero(y)) {
          if (isZero(d)) { next.push({ y: d, side: -1 }); continue; }
          const s = sector(d, level + i);
          if (s !== 5) next.push({ y: d, side: s });
        } else {
          next.push({ y: add(mul(G, y), d), side });
        }
      }
    }
    items = next;
  }
  return items;
}

/** Hex corner offsets in thirds of a lattice unit. */
const CORNERS: E[] = [0, 1, 2, 3, 4, 5].map((j) => EDGE(j));

/** Map a point in the pentagon's gap wedge back onto the real cone, continuing from `side`. */
function closeGap(x: E, k: number, side: number): E {
  if (isZero(x) || sector(x, k) !== 5) return x;
  let s = side;
  if (s !== 0 && s !== 4) s = cross(mul(RHO[5], GPOW[k]), x) < 0 ? 4 : 0; // split the gap at 300°
  return s === 4 ? rot(x, 1) : rot(x, -1);
}

/** Outline rings (lat/lng) of a cell, approximated `depth` levels down (0 = plain hexagon). */
export function boundary(hash: string, depth = 1): [number, number][][] {
  const cell = decode(hash);
  const d = Math.max(0, Math.min(depth, MAX_LEVEL - cell.level));
  const K = cell.level + d;
  const edges = new Map<string, string>(); // "from|to" → to
  const pts = new Map<string, E>();
  for (const { y, side } of descendants(cell, d)) {
    const cs = CORNERS.map((c) => {
      const x = closeGap(add(mul([3, 0], y), c), K, side);
      const k = key(x);
      pts.set(k, x);
      return k;
    });
    for (let j = 0; j < 6; j++) {
      const a = cs[j], b = cs[(j + 1) % 6];
      if (a === b) continue;
      if (edges.has(`${b}|${a}`)) edges.delete(`${b}|${a}`);
      else edges.set(`${a}|${b}`, b);
    }
  }
  const next = new Map<string, string>();
  for (const e of edges.keys()) { const [a, b] = e.split('|'); next.set(a, b); }
  const rings: [number, number][][] = [];
  const scale = 3 * 61 ** K;
  const conjG = conj(GPOW[K]);
  while (next.size) {
    const start = next.keys().next().value!;
    const ring: [number, number][] = [];
    let cur: string | undefined = start;
    while (cur !== undefined && next.has(cur)) {
      const [x, y] = toXY(mul(pts.get(cur)!, conjG));
      ring.push(toLatLng(chartToSphere(cell.chart, x / scale, y / scale)));
      const n: string = next.get(cur)!;
      next.delete(cur);
      cur = n;
    }
    if (ring.length > 2) rings.push(ring);
  }
  return rings.sort((a, b) => b.length - a.length);
}

/** Spherical area of a cell in km², integrated over its descendants with the gnomonic Jacobian. */
export function areaKm2(hash: string): number {
  const cell = decode(hash);
  const d = Math.min(2, MAX_LEVEL - cell.level);
  const K = cell.level + d;
  const hexChart = (Math.sqrt(3) / 2) / 61 ** K; // hexagon area in root units²
  const unit = EDGE_3D / Math.sqrt(3); // root unit → length on the face plane
  let total = 0;
  for (const { y, side } of descendants(cell, d)) {
    const [x, yy] = toRoot(closeGap(y, K, side), K);
    const r = len3(chartToSphere(cell.chart, x, yy));
    total += (isZero(y) ? 5 / 6 : 1) * hexChart * unit * unit * PLANE_DIST / r ** 3;
  }
  return total * EARTH_RADIUS_KM ** 2;
}

/** Info about the root a hash starts with. */
export function rootInfo(hash: string): { kind: 'hexagon face' | 'pentagon vertex'; index: number } {
  const r = ALPHABET.indexOf(hash[0]);
  return r < ROOT_VERTEX_OFFSET ? { kind: 'hexagon face', index: r } : { kind: 'pentagon vertex', index: r - ROOT_VERTEX_OFFSET };
}
