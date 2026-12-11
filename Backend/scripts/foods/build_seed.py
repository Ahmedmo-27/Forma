"""Build the reviewed food seed files (Food model shape) from the three prepared sources.

Inputs (in the work dir): usda_selected.json, egypt_dishes.json, off_egypt.json
Outputs (in the out dir): usda_basics.json, egypt_dishes.json, off_egypt.json, REVIEW.md
"""
import json, os, re, sys, collections
sys.stdout.reconfigure(encoding="utf-8")
WORK, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
NK = ["kcal", "protein", "carbs", "fat", "fiber", "sugar", "satFat", "sodiumMg"]

UNIT_AR = [
    (r"\bcups?\b", "كوب"), (r"\btbsp\b|\btablespoons?\b", "ملعقة كبيرة"), (r"\btsp\b|\bteaspoons?\b", "ملعقة صغيرة"),
    (r"\bslices?\b", "شريحة"), (r"\bpieces?\b", "قطعة"), (r"\boz\b", "أونصة"), (r"\blarge\b", "كبير"),
    (r"\bmedium\b", "وسط"), (r"\bsmall\b", "صغير"), (r"\bfl oz\b", "أونصة سائلة"), (r"\bserving\b", "حصة"),
    (r"\bfruit\b", "ثمرة"), (r"\bwhole\b", "كاملة"), (r"\bpackets?\b", "كيس"), (r"\bcans?\b", "علبة"),
]

def ar_label(label):
    out = label
    for rx, ar in UNIT_AR:
        out = re.sub(rx, ar, out, flags=re.I)
    return out if out != label else None

def clean(p):
    # USDA computes carbs "by difference", which can give a tiny negative (e.g. -0.3); clamp to 0.
    return {k: (None if p.get(k) is None else max(0.0, round(float(p[k]), 1 if k != "sodiumMg" else 0))) for k in NK}

def energy_ok(p):
    if None in (p["kcal"], p["protein"], p["carbs"], p["fat"]):
        return False
    est = 4 * p["protein"] + 4 * p["carbs"] + 9 * p["fat"]
    return abs(est - p["kcal"]) <= max(25, 0.2 * p["kcal"])

review = collections.defaultdict(list)

# ---------- USDA basics ----------
usda = []
for r in json.load(open(os.path.join(WORK, "usda_selected.json"), encoding="utf-8")):
    servings, seen = [], set()
    for s in r["servings"]:
        if s["label"] in seen:
            continue
        seen.add(s["label"])
        servings.append({"label": {"en": s["label"], "ar": ar_label(s["label"])}, "grams": s["grams"]})
    per = clean(r["per100g"])
    reasons = ["arabic_name"]  # every Arabic name/alias was written by Claude; needs a native review pass
    if not energy_ok(per) and r["group"] not in ("condiments",):
        reasons.append("energy_check")
    usda.append({
        "sourceRef": {"source": "usda", "externalId": str(r["fdcId"]), "dataset": r["ds"],
                      "url": f"https://fdc.nal.usda.gov/food-details/{r['fdcId']}/nutrients"},
        "name": {"en": r["en"], "ar": r["ar"]},
        "aliases": {"ar": r["aliasesAr"], "en": []},
        "brand": None, "category": r["group"],
        "per100g": per, "servings": servings[:8],
        "verified": True,
        "review": {"status": "needs_review", "reasons": reasons},
    })
    if "energy_check" in reasons:
        review["USDA: energy does not add up (check, usually high-fibre foods)"].append(f"{r['fdcId']} — {r['en']} ({r['ar']})")

# ---------- Egyptian dishes ----------
dishes = []
for d in json.load(open(os.path.join(WORK, "egypt_dishes.json"), encoding="utf-8")):
    dishes.append({
        "sourceRef": {"source": "recipe", "externalId": d["key"]},
        "name": {"en": d["en"], "ar": d["ar"]},
        "aliases": {"ar": d["aliasesAr"], "en": []},
        "brand": None, "category": d["group"],
        "per100g": clean(d["per100g"]),
        "servings": [{"label": {"en": s["labelEn"], "ar": s["labelAr"]}, "grams": s["grams"]} for s in d["servings"]],
        "verified": False,
        "recipe": d["recipe"],
        "review": {"status": "needs_review", "reasons": ["recipe_quantities", "arabic_name"]},
    })
    if d["recipe"]["note"]:
        review["Dishes: recipe notes to confirm"].append(f"{d['key']} — {d['ar']}: {d['recipe']['note']}")

# ---------- Open Food Facts (Egypt) ----------
off = []
for p in json.load(open(os.path.join(WORK, "off_egypt.json"), encoding="utf-8")):
    reasons = ["label_data_unverified"]
    if not p["ar"]:
        reasons.append("missing_arabic_name")
    servings = []
    if p.get("serving") and p["serving"].get("grams"):
        servings.append({"label": {"en": p["serving"]["label"] or "1 serving", "ar": "حصة"}, "grams": p["serving"]["grams"]})
    off.append({
        "sourceRef": {"source": "off", "externalId": p["code"],
                      "url": f"https://world.openfoodfacts.org/product/{p['code']}"},
        "name": {"en": p["en"], "ar": p["ar"]},  # either may be null; never copy one script into the other
        "aliases": {"ar": [], "en": []},
        "brand": p["brand"], "category": (p["categories"][0][3:] if p["categories"] else "packaged"),
        "per100g": clean(p["per100g"]), "servings": servings,
        "imageUrl": p.get("image"),
        "verified": False,
        "review": {"status": "needs_review", "reasons": reasons},
    })

for name, data in (("usda_basics.json", usda), ("egypt_dishes.json", dishes), ("off_egypt.json", off)):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        # One food per line: small, and review diffs stay readable.
        f.write("[\n" + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in data) + "\n]\n")

# ---------- REVIEW.md ----------
missing_ar = sum(1 for o in off if "missing_arabic_name" in o["review"]["reasons"])
lines = [
    "# Food seed — review list",
    "",
    "Generated by `Backend/scripts/foods/build_seed.py`. Nothing here is guessed silently: every item that needs a",
    "human check is listed below or carries `review.status = needs_review` in its JSON.",
    "",
    "## What to review",
    "",
    f"1. **Arabic names and aliases** of all {len(usda)} USDA foods and {len(dishes)} dishes. Claude wrote them;",
    "   a native speaker (ideally a coach) should confirm the name and add the colloquial words members use.",
    f"2. **Dish recipes** ({len(dishes)}): quantities are a standard home or street recipe. A nutritionist should",
    "   confirm them, or replace them with Egypt's National Nutrition Institute (NNI) values if a licence is obtained.",
    f"3. **Open Food Facts products** ({len(off)}): label data entered by the OFF community, filtered for complete and",
    f"   consistent macros. {missing_ar} have no Arabic name.",
    "",
    "## Not covered yet (needs a source)",
    "",
    "- Sugarcane juice (عصير قصب): no USDA or OFF entry; needs a lab or NNI value.",
    "- Freekeh (فريك): not in USDA SR or Foundation.",
    "- Domiati, Istanbuli and Rumi cheeses: mapped to the closest USDA cheese (feta, romano). Confirm or replace.",
    "- Baladi bread (عيش بلدي): approximated with USDA whole-wheat pita.",
    "- Packaged local brands with no OFF entry: Juhayna, Domty, Edita, Beyti and others publish no machine-readable",
    "  nutrition facts on their sites. Enter them from the printed label (custom foods) or contribute to OFF.",
    "",
]
for section, items in review.items():
    lines += [f"## {section}", ""] + [f"- {i}" for i in items] + [""]
open(os.path.join(OUT, "REVIEW.md"), "w", encoding="utf-8").write("\n".join(lines))

print(f"usda {len(usda)}  dishes {len(dishes)}  off {len(off)} (no arabic name: {missing_ar})")
for name in ("usda_basics.json", "egypt_dishes.json", "off_egypt.json"):
    print(name, os.path.getsize(os.path.join(OUT, name)) // 1024, "KB")
