# Food seed pipeline

This pipeline builds the reference food database (`Backend/src/data/foods/*.json`) for the coaching nutrition plans.
The plan is in `docs/COACHING_PLANS_PLAN.md`, sections 3.1 and 6.

## Sources

| Layer | Source | Output | Trust |
|---|---|---|---|
| Everyday basics | USDA FoodData Central: SR Legacy (2018-04) and Foundation (2025-12). Public domain. | `usda_basics.json` | Lab or reference values. Arabic names still need review. |
| Egyptian dishes | Standard recipes in `curated/recipes.py`, computed from USDA ingredients | `egypt_dishes.json` | Recipe-computed; quantities need a nutritionist's review |
| Local packaged products | Open Food Facts, products tagged Egypt. ODbL licence. | `off_egypt.json` | Label data from the community, filtered for complete and consistent macros |

Manufacturer websites were checked (Juhayna, Domty and Edita). They publish no machine-readable nutrition facts, so
they are not a source. Third-party calorie sites are not scraped, because of their terms of service and unreliable
user-entered data.

## Files

- `curated/usda_pick_*.tsv`: one line per food, with four tab-separated columns:
  - a regex for the USDA description
  - the Arabic name
  - Arabic aliases, separated by `|`
  - the group
- `curated/ingredients.py`: ingredient keys mapped to the exact USDA foods used by the recipes.
- `curated/recipes.py`: dish recipes. The gram amounts mostly use cooked ingredients. `final` gives the cooked
  weight when water evaporates.
- `build_seed.py`: writes the seed files and `REVIEW.md` in the shape of the `Food` model.

## Rebuild

```bash
# Raw data lives outside the repo, in a work directory:
#   <work>/raw/usda/  ← unzip FoodData_Central_sr_legacy_food_json_2018-04.zip and
#                       FoodData_Central_foundation_food_json_2025-12-18.zip from fdc.nal.usda.gov
#   <work>/raw/off/   ← build_all.sh streams the Open Food Facts CSV export and keeps only Egypt rows
bash Backend/scripts/foods/build_all.sh <work>
```

**Adding a food:**
- Add a line to a `usda_pick_*.tsv` file. Use `grep_usda.py <work>/usda_all.json "<regex>"` to find the exact USDA
  description.
- Re-run the build.
- `resolve.py` reports every pattern that matches nothing or duplicates another, and `qa.py` lists loose matches.
  Read both before committing.

**Adding a dish:** add an `R(...)` entry to `recipes.py`. Use ingredient keys from `ingredients.py`, or `@other_dish`
to reuse another dish.
