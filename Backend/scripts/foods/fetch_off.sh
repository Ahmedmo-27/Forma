#!/usr/bin/env bash
# Pages through Open Food Facts products tagged Egypt (anonymous search). Polite: 7 s between requests.
# Stops at the first refused page (OFF now answers anonymous paged search with an "account required" page
# after a few pages) instead of logging empty pages. Already-fetched pages are skipped on re-run.
OUT="$1"; UA="FormaFoodSeed/1.0"; mkdir -p "$OUT"
F="code,product_name,product_name_ar,product_name_en,generic_name_ar,brands,categories_tags,nutriments,serving_size,serving_quantity,nutrition_data_per,countries_tags,completeness,last_modified_t,image_front_url"
for p in $(seq 1 50); do
  f="$OUT/page_$(printf %02d $p).json"
  [ -s "$f" ] && continue
  ok=0
  for try in 1 2 3; do
    curl -s -A "$UA" --max-time 240 "https://world.openfoodfacts.org/cgi/search.pl?action=process&tagtype_0=countries&tag_contains_0=contains&tag_0=egypt&page_size=100&page=$p&json=1&fields=$F" -o "$f.tmp"
    if head -c 1 "$f.tmp" | grep -q '{'; then mv "$f.tmp" "$f"; ok=1; break; fi
    sleep $((try*30))
  done
  rm -f "$f.tmp"
  if [ $ok -eq 0 ]; then echo "page $p: REFUSED by server (non-JSON response) — stopping"; exit 2; fi
  n=$(grep -o '"code"' "$f" | wc -l); echo "page $p: $n products"
  [ "$n" -eq 0 ] && { echo "no more products"; break; }
  sleep 7
done
echo DONE
