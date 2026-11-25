#!/usr/bin/env bash
# Convert the statewide CoSMoS shapefiles into one PMTiles file per (product, SLR, storm).
# Usage: data/build.sh [jobs]     (resumable: existing outputs are skipped)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RAW="$ROOT/data/raw"
WORK="$ROOT/data/work"
OUT="$ROOT/public/tiles"
META="$ROOT/public/metadata"
JOBS="${1:-4}"
mkdir -p "$WORK" "$OUT" "$META"

# product key in the shapefile name -> short output key
outkey() {
  case "$1" in
    fldhazd) echo fldhazd ;;
    lowfld) echo lowfld ;;
    max_inun) echo maxinun ;;
    min_inun) echo mininun ;;
    *) echo "unknown product $1" >&2; return 1 ;;
  esac
}

convert_one() {
  # $1 = zip path, $2 = shapefile base name (no extension), e.g. CA_fldhazd_SLR100_W000
  local zip="$1" base="$2"
  local prod slr storm key out dir
  prod=$(echo "$base" | sed -E 's/^CA_(.+)_SLR[0-9]+_W[0-9]+$/\1/')
  slr=$(echo "$base" | sed -E 's/.*_SLR([0-9]+)_W[0-9]+$/\1/')
  storm=$(echo "$base" | sed -E 's/.*_W([0-9]+)$/\1/')
  key=$(outkey "$prod")
  out="$OUT/${key}_slr${slr}_w${storm}.pmtiles"
  if [ -s "$out" ]; then echo "skip $out"; return 0; fi
  dir="$WORK/$base"
  rm -rf "$dir" && mkdir -p "$dir"
  unzip -q -o "$zip" "$base.shp" "$base.shx" "$base.dbf" "$base.prj" "$base.cpg" -d "$dir"
  # Reproject to WGS84, drop attributes (they carry no per-feature
  # hazard information beyond presence), stream as newline-delimited GeoJSON.
  ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -select "" -lco RS=NO \
    "$dir/$base.geojsons" "$dir/$base.shp"
  tippecanoe -q -f -o "$out.tmp.pmtiles" -l hazard -Z4 -z14 \
    --drop-densest-as-needed --coalesce-densest-as-needed \
    --detect-shared-borders --simplification=4 \
    --hilbert --read-parallel \
    "$dir/$base.geojsons"
  mv "$out.tmp.pmtiles" "$out"
  rm -rf "$dir"
  echo "done $out $(stat -f%z "$out")"
}
export -f convert_one outkey
export OUT WORK

# Metadata: README + one ArcGIS XML per product (they are identical across scenarios aside from lineage).
for zip in "$RAW"/CA_*.zip; do
  unzip -q -o -j "$zip" README_CoSMoS_CA_shps.txt -d "$META" 2>/dev/null || true
done

jobs_file="$WORK/jobs.txt"
: > "$jobs_file"
for zip in "$RAW"/CA_*.zip; do
  unzip -Z1 "$zip" | grep -E '\.shp$' | sed 's/\.shp$//' | while read -r base; do
    printf '%s\t%s\n' "$zip" "$base" >> "$jobs_file"
  done
done
echo "$(wc -l < "$jobs_file" | tr -d ' ') layers to build with $JOBS jobs"
tr '\t' '\n' < "$jobs_file" | xargs -n 2 -P "$JOBS" bash -c 'convert_one "$0" "$1"'
