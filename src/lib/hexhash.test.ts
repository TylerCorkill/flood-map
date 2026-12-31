import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  ALPHABET,
  DIGIT_COUNT,
  EARTH_RADIUS_KM,
  MAX_LEVEL,
  ancestors,
  areaKm2,
  avgAreaKm2,
  boundary,
  cellCount,
  center,
  children,
  commonAncestor,
  disk,
  encode,
  greatCircleKm,
  isPentagon,
  isValid,
  levelOf,
  neighbors,
  parent,
  pentagons,
  rootInfo,
  roots,
} from "./hexhash";

const LEVELS = Array.from({ length: MAX_LEVEL + 1 }, (_, i) => i);
/** Typical distance from a cell's centre to its edge, in km, with slack for shape distortion. */
const cellRadiusKm = (level: number) => Math.sqrt(avgAreaKm2(level)) * 1.2;

const PLACES: [string, number, number][] = [
  ["San Francisco", 37.7749, -122.4194],
  ["Null Island", 0, 0],
  ["North Pole", 90, 0],
  ["South Pole", -90, 0],
  ["near the North Pole", 89.9999, 45],
  ["antimeridian east", 10, 180],
  ["antimeridian west", 10, -180],
  ["just east of the antimeridian", -40, 179.9999],
  ["just west of the antimeridian", -40, -179.9999],
  ["Sydney", -33.8688, 151.2093],
  ["Reykjavik", 64.1466, -21.9426],
];

describe("constants", () => {
  it("has 61 digits and a 64-character alphabet", () => {
    expect(DIGIT_COUNT).toBe(61);
    expect(ALPHABET).toHaveLength(64);
    expect(new Set(ALPHABET).size).toBe(64);
  });
});

describe("encode / center", () => {
  it.each(PLACES)("%s: every level nests and its centre lies near the point", (_, lat, lng) => {
    const full = encode(lat, lng, MAX_LEVEL);
    expect(full).toHaveLength(MAX_LEVEL + 1);
    for (const level of LEVELS) {
      const h = encode(lat, lng, level);
      expect(h).toBe(full.slice(0, level + 1));
      expect(levelOf(h)).toBe(level);
      expect(isValid(h)).toBe(true);
      expect(greatCircleKm(center(h), [lat, lng])).toBeLessThan(cellRadiusKm(level));
    }
  });

  it("round-trips: the centre of a cell encodes back to the same cell, at every level", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -90, max: 90, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.integer({ min: 0, max: MAX_LEVEL }),
        (lat, lng, level) => {
          const h = encode(lat, lng, level);
          const [clat, clng] = center(h);
          expect(encode(clat, clng, level)).toBe(h);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("gives the same cells at ±180° longitude", () => {
    for (const level of LEVELS) expect(encode(10, 180, level)).toBe(encode(10, -180, level));
  });

  it("gives the same cell at a pole for every longitude", () => {
    for (const lng of [-180, -90, 0, 45, 90, 180]) {
      expect(encode(90, lng, MAX_LEVEL)).toBe(encode(90, 0, MAX_LEVEL));
      expect(encode(-90, lng, MAX_LEVEL)).toBe(encode(-90, 0, MAX_LEVEL));
    }
  });

  it("puts the poles in the pentagons at the icosahedron's top and bottom vertices", () => {
    expect(encode(90, 0, MAX_LEVEL)).toBe(pentagons(MAX_LEVEL)[0]);
    expect(encode(-90, 0, MAX_LEVEL)).toBe(pentagons(MAX_LEVEL)[11]);
    expect(center(pentagons(3)[0])[0]).toBeCloseTo(90, 6);
    expect(center(pentagons(3)[11])[0]).toBeCloseTo(-90, 6);
  });

  it("rejects levels out of range", () => {
    expect(() => encode(0, 0, -1)).toThrow("level must be 0…8");
    expect(() => encode(0, 0, MAX_LEVEL + 1)).toThrow("level must be 0…8");
  });
});

describe("isValid", () => {
  it("accepts every root and a full-length hash", () => {
    for (const r of roots()) expect(isValid(r)).toBe(true);
    expect(isValid(encode(37.7749, -122.4194, MAX_LEVEL))).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["too long", "A".repeat(MAX_LEVEL + 2)],
    ["root past the 32 roots", "g"],
    ["root not in the alphabet", "!"],
    ["unused digit 9", "A9"],
    ["unused digit -", "AA-"],
    ["unused digit _", "A_"],
    ["digit not in the alphabet", "AA$"],
  ])("rejects %s", (_, h) => {
    expect(isValid(h)).toBe(false);
  });

  it("rejects a pentagon digit that falls in the pentagon's missing sector", () => {
    const all = Array.from({ length: DIGIT_COUNT }, (_, i) => "U" + ALPHABET[i]);
    const kids = new Set(children("U"));
    const gap = all.filter((h) => !kids.has(h));
    expect(gap).toHaveLength(10);
    for (const h of gap) expect(isValid(h)).toBe(false);
    for (const h of kids) expect(isValid(h)).toBe(true);
    // Deeper down, the pentagon is the centre child chain "UA…A".
    const deep = Array.from({ length: DIGIT_COUNT }, (_, i) => "UAA" + ALPHABET[i]).filter((h) => !isValid(h));
    expect(deep).toHaveLength(10);
  });
});

describe("hierarchy", () => {
  it("parent drops the last character, and roots have none", () => {
    expect(parent("AlX")).toBe("Al");
    expect(parent("A")).toBeNull();
  });

  it("ancestors lists every proper prefix, root first", () => {
    expect(ancestors("AlXb")).toEqual(["A", "Al", "AlX"]);
    expect(ancestors("A")).toEqual([]);
  });

  it("commonAncestor is the longest shared prefix", () => {
    expect(commonAncestor("AlXb", "AlQ")).toBe("Al");
    expect(commonAncestor("AlX", "AlX")).toBe("AlX");
    expect(commonAncestor("A", "B")).toBeNull();
  });

  it("hexagons have 61 children, pentagons 51, and every child's parent is the cell", () => {
    const h = encode(37.7749, -122.4194, 3);
    const kids = children(h);
    expect(kids).toHaveLength(61);
    expect(new Set(kids).size).toBe(61);
    for (const k of kids) {
      expect(parent(k)).toBe(h);
      expect(isValid(k)).toBe(true);
    }
    for (const p of [...pentagons(0), ...pentagons(4)]) expect(children(p)).toHaveLength(51);
  });

  it("a cell at MAX_LEVEL has no children", () => {
    expect(children(encode(0, 0, MAX_LEVEL))).toEqual([]);
  });

  it("a child's centre encodes to that child", () => {
    for (const k of children(encode(-33.8688, 151.2093, 2))) {
      const [lat, lng] = center(k);
      expect(encode(lat, lng, 3)).toBe(k);
    }
  });

  it("the cell count matches the number of cells in the tree", () => {
    expect(cellCount(0)).toBe(32);
    expect(roots().reduce((n, r) => n + children(r).length, 0)).toBe(cellCount(1));
    expect(cellCount(2)).toBe(30 * 61 ** 2 + 2);
  });
});

describe("roots, pentagons and rootInfo", () => {
  it("has 32 roots: 20 hexagon faces then 12 pentagon vertices", () => {
    const r = roots();
    expect(r).toEqual([...ALPHABET.slice(0, 32)]);
    expect(rootInfo("A")).toEqual({ kind: "hexagon face", index: 0 });
    expect(rootInfo("T")).toEqual({ kind: "hexagon face", index: 19 });
    expect(rootInfo("U")).toEqual({ kind: "pentagon vertex", index: 0 });
    expect(rootInfo("fAlX")).toEqual({ kind: "pentagon vertex", index: 11 });
  });

  it("pentagons are the 12 vertex roots followed by A digits", () => {
    expect(pentagons(0)).toEqual([...ALPHABET.slice(20, 32)]);
    expect(pentagons(2)[3]).toBe("XAA");
    for (const level of LEVELS) for (const p of pentagons(level)) expect(isPentagon(p)).toBe(true);
  });

  it.each([
    ["a face root", "A"],
    ["a face root's centre child", "AA"],
    ["a vertex root's other child", "UB"],
    ["below a pentagon's other child", "UBA"],
  ])("%s is not a pentagon", (_, h) => {
    expect(isPentagon(h)).toBe(false);
  });

  it("the 12 pentagon centres sit at the icosahedron's vertices", () => {
    const c = pentagons(0).map(center);
    expect(c[0][0]).toBeCloseTo(90);
    expect(c[11][0]).toBeCloseTo(-90);
    const ring = (Math.atan(0.5) * 180) / Math.PI;
    for (let i = 1; i <= 5; i++) {
      expect(c[i][0]).toBeCloseTo(ring);
      expect(c[i][1]).toBeCloseTo(((-165 + 72 * (i - 1) + 540) % 360) - 180);
    }
    for (let i = 6; i <= 10; i++) expect(c[i][0]).toBeCloseTo(-ring);
  });
});

describe("neighbors and disk", () => {
  const sample = [
    encode(37.7749, -122.4194, 4),
    encode(-40, 179.9999, 5),
    encode(0, 0, 0),
    encode(89, 10, 2),
    ...roots(),
  ];

  it.each(sample)("neighbors of %s are mutual, distinct and at the same level", (h) => {
    const n = neighbors(h);
    expect(n).toHaveLength(isPentagon(h) ? 5 : 6);
    expect(new Set(n).size).toBe(n.length);
    expect(n).not.toContain(h);
    for (const x of n) {
      expect(levelOf(x)).toBe(levelOf(h));
      expect(neighbors(x)).toContain(h);
    }
  });

  it("pentagons at every level have 5 neighbors", () => {
    for (const level of LEVELS) for (const p of pentagons(level)) {
      const n = neighbors(p);
      expect(n).toHaveLength(5);
      for (const x of n) expect(neighbors(x)).toContain(p);
    }
  });

  it("neighbors of a pentagon's child include the pentagon", () => {
    const p = pentagons(3)[4];
    for (const k of children(parent(p)!)) {
      const n = neighbors(k);
      if (k === p) expect(n).toHaveLength(5);
      else expect(n.length).toBe(6);
    }
    expect(children(parent(p)!).filter((k) => neighbors(k).includes(p))).toHaveLength(5);
  });

  it("neighbor centres are about one cell apart", () => {
    const h = encode(37.7749, -122.4194, 5);
    for (const x of neighbors(h)) {
      const d = greatCircleKm(center(h), center(x));
      expect(d).toBeGreaterThan(cellRadiusKm(5) * 0.4);
      expect(d).toBeLessThan(cellRadiusKm(5) * 2);
    }
  });

  it("disk grows as 1 + 3k(k + 1) for hexagons, nearest first", () => {
    const h = encode(37.7749, -122.4194, 6);
    expect(disk(h, 0)).toEqual([h]);
    const d1 = disk(h, 1);
    expect(d1).toEqual([h, ...neighbors(h)]);
    expect(disk(h, 2)).toHaveLength(19);
    expect(disk(h, 3)).toHaveLength(37);
  });

  it("disk around a pentagon is smaller", () => {
    expect(disk(pentagons(4)[2], 1)).toHaveLength(6);
    expect(disk(pentagons(4)[2], 2)).toHaveLength(16);
  });

  it("covers the whole sphere at level 0", () => {
    expect(disk("A", 10).sort()).toEqual(roots().sort());
  });
});

describe("greatCircleKm", () => {
  it("measures known distances", () => {
    expect(greatCircleKm([0, 0], [0, 0])).toBe(0);
    expect(greatCircleKm([90, 0], [-90, 0])).toBeCloseTo(Math.PI * EARTH_RADIUS_KM, 6);
    expect(greatCircleKm([0, 179.5], [0, -179.5])).toBeCloseTo((Math.PI / 180) * EARTH_RADIUS_KM, 6);
  });
});

describe("cellCount and areas", () => {
  it("the average area is the sphere's area over the cell count", () => {
    for (const level of LEVELS) {
      expect(avgAreaKm2(level) * cellCount(level)).toBeCloseTo(4 * Math.PI * EARTH_RADIUS_KM ** 2, 0);
    }
  });

  it("the 32 roots cover the sphere", () => {
    const total = roots().reduce((t, r) => t + areaKm2(r), 0);
    expect(total / (4 * Math.PI * EARTH_RADIUS_KM ** 2)).toBeCloseTo(1, 2);
  });

  it("a cell's area is the sum of its children's", () => {
    for (const h of [encode(37.7749, -122.4194, 2), pentagons(2)[5]]) {
      const sum = children(h).reduce((t, k) => t + areaKm2(k), 0);
      expect(sum / areaKm2(h)).toBeCloseTo(1, 3);
    }
  });

  it("areas are close to the average at every level, pentagons about 5/6 of a hexagon", () => {
    for (const level of LEVELS) {
      const hex = areaKm2(encode(37.7749, -122.4194, level));
      expect(hex / avgAreaKm2(level)).toBeGreaterThan(0.7);
      expect(hex / avgAreaKm2(level)).toBeLessThan(1.4);
    }
    const pent = areaKm2(pentagons(5)[3]);
    const hex = areaKm2(neighbors(pentagons(5)[3])[0]);
    expect(pent / hex).toBeGreaterThan(0.7);
    expect(pent / hex).toBeLessThan(0.95);
  });

  it("rejects invalid hashes", () => {
    expect(() => areaKm2("")).toThrow("bad length");
    expect(() => center("g")).toThrow('bad root "g"');
    expect(() => neighbors("A9")).toThrow('bad digit "9"');
    expect(() => boundary("UAAA".slice(0, 2) + "_")).toThrow('bad digit "_"');
  });
});

describe("boundary", () => {
  /** Ray-casting point-in-polygon on lat/lng (fine away from the antimeridian and poles). */
  const inside = (ring: [number, number][], [lat, lng]: [number, number]) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ay, ax] = ring[i], [by, bx] = ring[j];
      if (ay > lat !== by > lat && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) c = !c;
    }
    return c;
  };

  it("depth 0 is a plain hexagon (6 corners) or pentagon (5)", () => {
    const h = encode(37.7749, -122.4194, 4);
    const [ring] = boundary(h, 0);
    expect(boundary(h, 0)).toHaveLength(1);
    expect(ring).toHaveLength(6);
    expect(inside(ring, center(h))).toBe(true);
    const p = boundary(pentagons(4)[2], 0);
    expect(p).toHaveLength(1);
    expect(p[0]).toHaveLength(5);
  });

  it("deeper outlines are jagged single rings that still contain the centre", () => {
    const h = encode(37.7749, -122.4194, 4);
    for (const depth of [1, 2]) {
      const rings = boundary(h, depth);
      expect(rings).toHaveLength(1);
      expect(rings[0].length).toBeGreaterThan(6);
      expect(inside(rings[0], center(h))).toBe(true);
      for (const k of children(h)) expect(inside(rings[0], center(k))).toBe(true);
    }
    expect(boundary(h)).toEqual(boundary(h, 1));
  });

  it("pentagon outlines close the missing sector", () => {
    // Odd and even target levels split the gap on different sides of 300°.
    for (const p of [pentagons(0)[0], pentagons(1)[3], pentagons(2)[11], pentagons(3)[8]]) {
      const rings = boundary(p, 1);
      expect(rings).toHaveLength(1);
      expect(rings[0].length).toBeGreaterThan(5);
    }
  });

  it("outlines root cells, which span several icosahedron faces", () => {
    for (const r of roots()) {
      const rings = boundary(r, 0);
      expect(rings).toHaveLength(1);
      expect(rings[0]).toHaveLength(isPentagon(r) ? 5 : 6);
    }
  });

  it("clamps the depth to MAX_LEVEL and to zero", () => {
    const h = encode(0, 0, MAX_LEVEL);
    expect(boundary(h, 3)).toEqual(boundary(h, 0));
    expect(boundary(encode(0, 0, 2), -1)).toEqual(boundary(encode(0, 0, 2), 0));
  });

  it("neighbouring cells share an edge", () => {
    const h = encode(37.7749, -122.4194, 3);
    const n = neighbors(h)[0];
    const key = (p: [number, number]) => `${p[0].toFixed(9)},${p[1].toFixed(9)}`;
    const a = new Set(boundary(h, 0)[0].map(key));
    const shared = boundary(n, 0)[0].map(key).filter((k) => a.has(k));
    expect(shared).toHaveLength(2);
  });
});
