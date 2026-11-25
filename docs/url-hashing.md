# How map links are encoded

Every view of the map can be shared as a link. The link holds the whole map state in three short query parameters:

```
/?h=AUPn8UkCY&s=BUbcFZV&p=AUPw5lTdd
   └── center ─┘ └ state ┘ └─ point ─┘
```

| param | length | holds | when |
|---|---|---|---|
| `h` | 9 chars | map center, as a [HexHash](https://github.com/TylerCorkill/hexhash) | always |
| `s` | 7 chars | every other setting, bit-packed | always |
| `p` | 9 chars | the selected point, as a HexHash | only while a point is selected |

All three use the same URL-safe base64 alphabet, `A–Z a–z 0–9 - _`, so a link never needs percent-encoding. Each parameter has a fixed length, so links for different views are always the same size.

In the app, the **Link details** button next to **Copy link to this view** opens a modal that decodes the current link. It is the only place the app shows latitude and longitude: it decodes the center and the selected point to coordinates, and shows each field of `s` with its bits and meaning.

The code lives in:

- `src/lib/hexhash.ts`: the HexHash library, copied unchanged from [TylerCorkill/hexhash](https://github.com/TylerCorkill/hexhash). Keep the two in sync.
- `src/lib/statehash.ts`: the `s` state code (`encodeState` / `decodeState`).
- `src/state/store.ts`: `toSearch` builds the query string from the store, and `fromSearch` reads it back.
- `src/components/ui/LinkDetails.tsx`: the Link details modal. `stateBits` in `statehash.ts` gives it each field's raw bits.

## Locations: HexHash (`h` and `p`)

A location is written as a [HexHash](https://github.com/TylerCorkill/hexhash), a hierarchical geohash made of hexagonal cells. The sphere is unfolded onto the 20 faces of an icosahedron, and each face is tiled with the same hexagonal lattice. This keeps cells close to the same size and shape everywhere, unlike a latitude/longitude grid, which stretches toward the poles. As on any hex-tiled sphere, there are 12 pentagons, one at each icosahedron vertex.

Each character is one level of zoom:

- The first character picks one of 32 root cells (20 hexagons and 12 pentagons).
- Each later character picks one of the cell's 61 children (51 for a pentagon).

A hash's prefix is always the cell that contains it, so `AUPw5lTdd` lies inside `AUPw5`, which lies inside `AUP`. Two hashes that share a long prefix are close together. (The reverse doesn't hold: nearby points can sit just across a cell boundary.)

The map writes HexHashes at the deepest level, 9 characters (`hh.MAX_LEVEL` = 8), through `hashOf(lat, lon)` in `src/state/store.ts`:

| chars | typical cell width |
|---|---|
| 1 | ~4,000 km |
| 3 | ~68 km |
| 5 | ~1.1 km |
| 7 | ~18 m |
| **9** | **~30 cm** |

To decode a HexHash, `fromSearch` takes `hh.center(hash)`. A location therefore comes back as the center of its ~30 cm cell, not exactly the clicked spot. That error is far below the resolution of the flood data. Hashes that fail `hh.isValid`, or that decode outside ±85° latitude (beyond the Web Mercator map), are ignored.

Locations are always written as HexHashes; there is no option to write them as latitude/longitude. To see the coordinates, open **Link details**.

**Selected point.** `p` is the point shown in the side panel's point card, set by clicking the map or picking a search result. It is written only while the card is open. Closing the card removes `p`.

## Settings: the state code (`s`)

All other settings are packed into one 42-bit integer and written as 7 base64 characters (7 × 6 bits = 42).

This is a reversible encoding, not a one-way hash: the app has to read every setting back out of the code. Each setting gets a fixed number of bits, just enough for its possible values. Most settings are stored as an index into a fixed list rather than as their value. For example, SLR 200 cm is stored as index 6 of `[0, 25, 50, 75, 100, 150, 200, 500]`.

### Bit layout

The fields are listed most significant first:

| # | field | bits | encoding | range |
|---|---|---|---|---|
| 1 | version | 4 | format version | `0` |
| 2 | zoom | 12 | `round(zoom × 100)` | 0–2200 (zoom 0–22, 0.01 steps) |
| 3 | slr | 3 | index into `SLR_STEPS` (0, 25, 50, 75, 100, 150, 200, 500 cm) | 0–7 |
| 4 | storm | 2 | index into `STORMS` (none, annual, 20-yr, 100-yr) | 0–3 |
| 5 | compare | 1 | compare mode on | 0–1 |
| 6 | cslr | 3 | compare scenario's SLR index | 0–7 |
| 7 | cstorm | 2 | compare scenario's storm index | 0–3 |
| 8 | layers | 3 | bit 4 = flood extent, 2 = low-lying, 1 = uncertainty | 0–7 |
| 9 | opacity | 7 | `round(opacity × 100) − 10` | 0–90 (opacity 0.10–1.00) |
| 10 | basemap | 2 | `topo`, `flat`, `satellite` | 0–2 |
| 11 | theme | 2 | `system`, `light`, `dark` | 0–2 |
| 12 | units | 1 | `m`, `ft` | 0–1 |
| | **total** | **42** | | |

Notes:

- The compare scenario (`cslr`, `cstorm`) is stored even when compare is off. Turning compare back on after opening a link restores the same scenario, and the code stays the same length.
- Theme `system` means the link makes no light/dark choice. The viewer's own saved choice applies, and failing that, their OS setting. A sender's dark mode is only forced on viewers if the sender picked it explicitly.
- Zoom is rounded to 0.01 and opacity to 0.01. The map only lets you set opacity in steps of 0.05.

### Packing

`encodeState` folds the fields into one number, most significant first:

```ts
let n = 0;
for (const [name, bits] of FIELDS) n = n * 2 ** bits + values[name];
```

It then writes the number in base 64, padded to exactly 7 characters. `decodeState` reverses the steps: it reads the base-64 digits into `n`, then takes `n % 2 ** bits` for each field, starting from the last one.

The arithmetic uses ordinary multiplication and division, not `<<`, `>>` or `&`. JavaScript's bitwise operators truncate to 32 bits, while a double holds integers exactly up to 2^53, so 42 bits is safe.

### Worked example

The settings are zoom 13.5, SLR 2 m, 100-year storm, compare on (against 0 cm / no storm), flood extent and uncertainty layers, opacity 0.6, satellite, dark, feet. They encode as `s=BUbcFZV`:

```
version zoom         slr storm cmp cslr cstorm layers opacity basemap theme units
0000    010101000110 110 11    1   000  00     101    0110010 10      10    1
0       1350         6   3     1   0    0      5      50      2       2     1
        =13.5        =200cm =100yr              ext+unc =0.60  satellite dark ft
```

Read as 6-bit groups, the 42 bits are `000001 010100 011011 011100 000101 011001 010101`. That is 1, 20, 27, 28, 5, 25, 21, which is `B U b c F Z V` in the alphabet.

With the default settings (zoom 9.2, SLR 1 m, annual storm, all layers, opacity 0.75, topo, system theme, meters), the code is `A5iIHgg`.

### Validation

`decodeState` returns `null`, and the whole code is ignored, if:

- the code is not exactly 7 characters, or has a character outside the alphabet,
- the version is not one this build knows, or
- a field is out of range: zoom > 2200, opacity > 90, basemap or theme = 3, or an SLR index that doesn't exist.

A code is all or nothing: when it is rejected, no field from it is used. `fromSearch` then falls back to the legacy parameters (below), and any setting they don't give takes its default.

## Old links

Links made before the state code used one parameter per setting, with names that match the original CoSMoS hazard map where they overlap. When a link has no valid `s`, `fromSearch` hands it to `fromLegacy`, which reads:

| param | meaning |
|---|---|
| `z` | zoom |
| `lat`, `lon` | map center (used when there is no valid `h`) |
| `slr`, `sto` | SLR in cm, storm (0, 1, 20, 100) |
| `lyr` | layers, comma-separated: `ext`, `low`, `unc` |
| `cmp`, `csl`, `cst` | compare mode and the compare scenario |
| `op` | opacity |
| `bm` | basemap; the older `bm=dark` means the flat map in dark mode |
| `th` | `light` or `dark` |
| `u` | `ft` |

`loc=ll` (the old lat/lon option) is ignored. The map then rewrites the address bar in the new form, after the usual 250 ms debounce, so the old parameters disappear after the first load.

## Changing the format

To add a shareable setting:

1. Add it to `MapState` and `DEFAULTS` in `src/state/store.ts`.
2. Add a field to `FIELDS` in `src/lib/statehash.ts`, with its encoding in `encodeState` and its decoding and range check in `decodeState`.
3. 42 bits fill the 7 characters exactly. A new field makes the code longer, which changes the format, so bump `VERSION` and keep a decoder for version 0 so existing links still open. Moving to 8 characters gives 6 more bits.
4. Update this document and the URL section of the README.

To change how an existing field is encoded (its range, order or list of values), also bump `VERSION`. Old codes would otherwise decode to the wrong settings without any error.

A new location belongs in its own HexHash parameter, like `h` and `p`, not in `s`. Use `hashOf` and `hh.center` so it gets the same encoding.
