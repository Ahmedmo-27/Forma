#!/usr/bin/env bash
# Rebuilds Backend/src/data/foods from the sources. Usage: bash build_all.sh <work-dir>
# <work-dir> holds downloaded raw data (never committed):
#   raw/usda/*.json  — USDA FoodData Central "SR Legacy" and "Foundation" JSON downloads (public domain)
#   raw/off/page_99_dump.json — Egypt-tagged products streamed from the Open Food Facts CSV export
#   (raw/off/page_NN.json from fetch_off.sh are optional extras; OFF blocks anonymous paged search after ~10 pages)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; WORK="$1"; OUT="$HERE/../../src/data/foods"
mkdir -p "$WORK/raw/off"
if [ ! -s "$WORK/raw/off/page_99_dump.json" ]; then
  echo "Streaming the Open Food Facts export (~1.5 GB compressed; only Egypt rows are kept)…"
  curl -sL --retry 4 -A "FormaFoodSeed/1.0" https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz     | gzip -dc | python -I "$HERE/off_dump_filter.py" "$WORK/raw/off/page_99_dump.json"
fi
python -I "$HERE/usda_extract.py" "$WORK/raw/usda" "$WORK/usda_all.json" | tail -1
python -I "$HERE/resolve.py" "$WORK/usda_all.json" "$HERE"/curated/usda_pick_*.tsv
python -I "$HERE/qa.py" "$WORK/usda_selected.json" | sed -n '/missing nutrients/,$p'
python -I "$HERE/compute_recipes.py" "$WORK" "$HERE/curated" | tail -1
python -I "$HERE/off_filter.py" "$WORK" | head -1
python -I "$HERE/build_seed.py" "$WORK" "$OUT"
