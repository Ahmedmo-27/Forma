"""Reads the Open Food Facts CSV export from stdin (tab-separated, uncompressed) and keeps only products whose
countries_tags include en:egypt. Writes them in the same shape as the search API pages, so off_filter.py can merge
both. Usage: curl -sL <export.csv.gz> | gzip -dc | python -I off_dump_filter.py <out.json>"""
import csv, json, sys, io
csv.field_size_limit(10**9)
out = sys.argv[1]
NUT = ["energy-kcal_100g", "energy-kj_100g", "proteins_100g", "carbohydrates_100g", "fat_100g", "fiber_100g",
       "sugars_100g", "saturated-fat_100g", "sodium_100g"]
src = io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8", errors="replace", newline="")
rd = csv.reader(src, delimiter="\t", quoting=csv.QUOTE_NONE)
hdr = next(rd); ix = {h: i for i, h in enumerate(hdr)}
def g(row, k):
    i = ix.get(k)
    return row[i] if i is not None and i < len(row) else ""
kept, rows = [], 0
for row in rd:
    rows += 1
    if "en:egypt" not in g(row, "countries_tags"):
        continue
    kept.append({
        "code": g(row, "code"), "product_name": g(row, "product_name"), "generic_name_ar": "",
        "brands": g(row, "brands"), "categories_tags": [c for c in g(row, "categories_tags").split(",") if c],
        "nutriments": {k: g(row, k) for k in NUT},
        "serving_size": g(row, "serving_size"), "serving_quantity": g(row, "serving_quantity"),
        "countries_tags": g(row, "countries_tags").split(","), "last_modified_t": g(row, "last_modified_t"),
        "image_front_url": g(row, "image_url"),
    })
    if len(kept) % 500 == 0:
        print("kept", len(kept), "of", rows, "rows", flush=True)
json.dump({"products": kept}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print("DONE rows", rows, "egypt", len(kept), flush=True)
