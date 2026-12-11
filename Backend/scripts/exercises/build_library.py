"""
Builds the reference exercise library and the equipment catalog.

    python -I scripts/exercises/build_library.py --fedb <free-exercise-db checkout> --media-out <dir>

Inputs:
  - curated.py: the 150 exercises Forma wrote by hand, with Arabic names and gym-floor aliases.
  - catalog.py: the equipment catalog, matches to the dataset, Arabic for popular dataset exercises, and the
    rules that give each exercise its equipment.
  - free-exercise-db (https://github.com/yuhonas/free-exercise-db, Unlicense / public domain): about 880
    exercises with two photos each (start and end position) and English instructions.

Outputs:
  - src/data/exercises/reference_exercises.json and src/data/exercises/reference_equipment.json
  - <media-out>/exercises/fedb/<dataset id slug>/<n>.webp: the photos, resized to at most 640 px wide.
    Upload them with `node src/scripts/uploadExerciseMedia.js <media-out>`. Photos are keyed by dataset
    id, so an exercise that borrows another's photos shares the same files.

Muscles, movement, tracking and equipment for dataset exercises are inferred from names and dataset tags, so
every imported exercise is marked needs_review. Body region, muscle groups and training-day tags are worked
out by the backend model (utils/exerciseTaxonomy.js), not stored here.
"""
import argparse
import json
import os
import re
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import catalog  # noqa: E402
from curated import curated_rows  # noqa: E402

DATA_DIR = os.path.normpath(os.path.join(HERE, "../../src/data/exercises"))
MAX_WIDTH = 640
WEBP_QUALITY = 72

MUSCLE_MAP = {
    "abdominals": "abs", "abductors": "abductors", "adductors": "adductors", "biceps": "biceps",
    "calves": "calves", "chest": "chest", "forearms": "forearms", "glutes": "glutes",
    "hamstrings": "hamstrings", "lats": "lats", "lower back": "lower_back", "middle back": "upper_back",
    "neck": "neck", "quadriceps": "quads", "traps": "traps", "triceps": "triceps",
}
EQUIPMENT_TYPE_MAP = {
    "body only": "bodyweight", "e-z curl bar": "ez_bar", "kettlebells": "kettlebell", "bands": "band",
    "medicine ball": "medicine_ball", "exercise ball": "other", "foam roll": "other", "cable": "cable",
    "machine": "machine", "barbell": "barbell", "dumbbell": "dumbbell", "other": "other", None: "other",
}
CATEGORY_MAP = {
    "strength": "strength", "stretching": "stretching", "cardio": "cardio", "plyometrics": "plyometrics",
    "powerlifting": "powerlifting", "olympic weightlifting": "olympic_weightlifting", "strongman": "strongman",
}
LEVEL_MAP = {"beginner": "beginner", "intermediate": "intermediate", "expert": "advanced"}


def slugify(value):
    return re.sub(r"_+", "_", re.sub(r"[^a-z0-9]+", "_", value.lower())).strip("_")


def media_key(fedb_id, index):
    return f"exercises/fedb/{slugify(fedb_id)}/{index}.webp"


def shoulder_part(name):
    n = name.lower()
    if re.search(r"rear|reverse fl|face pull|back fl|bent.over.*(raise|lateral|fly)", n):
        return "rear_delts"
    if re.search(r"lateral|side lateral|upright|\blaterals?\b|scaption", n):
        return "side_delts"
    return "front_delts"


def map_muscle(muscle, name):
    if muscle == "shoulders":
        return shoulder_part(name)
    if muscle == "abdominals" and re.search(r"oblique|twist|side bend|wood ?chop|russian|windmill|side bridge|jackknife", name.lower()):
        return "obliques"
    return MUSCLE_MAP[muscle]


def infer_movement(e, primary):
    n = e["name"].lower()
    category = e["category"]
    if category == "stretching" or "smr" in n:
        return "mobility"
    if category == "cardio":
        return "cardio"
    if re.search(r"farmer|yoke|carry|sled|prowler|walk(?!ing lunge)", n) and "lunge" not in n:
        return "carry"
    if re.search(r"lunge|split squat|step.?ups?|step-up", n):
        return "lunge"
    if re.search(r"clean|snatch|jerk|thruster|burpee|get-up|muscle up", n):
        return "full_body"
    if re.search(r"squat|leg press|sissy|pistol|leg extension|calf|adduct|abduct", n):
        return "squat"
    if re.search(r"deadlift|good morning|hip thrust|bridge|swing|pull through|hyperext|leg curl|glute.ham|romanian|rack pull|kickback|hip lift|hip raise", n):
        return "hinge"
    if primary in ("abs", "obliques"):
        return "core"
    force = e.get("force")
    if force == "push":
        return "push"
    if force == "pull":
        return "pull"
    if force == "static":
        return "core"
    return "full_body"


def infer_tracking(e, movement, equipment_type):
    n = e["name"].lower()
    if movement == "cardio":
        return "distance_time" if re.search(r"treadmill|bicycling|rowing|elliptical|running|walking|jogging|bike", n) else "time"
    if movement == "carry":
        return "distance_time"
    if e["category"] == "stretching" or e.get("force") == "static" or "smr" in n or "plank" in n:
        return "time"
    if equipment_type == "bodyweight":
        return "reps"
    return "reps_weight"


def infer_unilateral(name):
    return bool(re.search(r"one[- ]arm|one[- ]leg|single[- ]|alternat|one[- ]legged|unilateral", name.lower()))


def equipment_key_for(name, fedb_equipment, equipment_by_slug):
    n = name.lower()
    for pattern, needs, slug in catalog.EQUIPMENT_RULES:
        if needs and needs != fedb_equipment:
            continue
        if re.search(pattern, n):
            assert slug in equipment_by_slug, slug
            return slug
    return catalog.EQUIPMENT_FALLBACK.get(fedb_equipment)


def load_equipment():
    out = []
    for line in catalog.EQUIPMENT.splitlines():
        parts = line.split("|")
        assert len(parts) == 7, line
        slug, en, ar, aliases, kind, equipment_type, image_from = parts
        out.append({
            "slug": slug,
            "name": {"en": en, "ar": ar},
            "aliases": {"en": [], "ar": [a for a in aliases.split(",") if a]},
            "kind": kind,
            "equipmentType": equipment_type,
            "imageFrom": image_from or None,
        })
    return out


def convert_images(fedb_dir, fedb_ids, media_out):
    """Converts each needed dataset photo once. Returns {fedb id: [keys]}."""
    keys = {}
    for fedb_id in sorted(fedb_ids):
        folder = os.path.join(fedb_dir, "exercises", fedb_id)
        files = sorted(f for f in os.listdir(folder) if f.endswith(".jpg")) if os.path.isdir(folder) else []
        keys[fedb_id] = []
        for index, file in enumerate(files[:2]):
            key = media_key(fedb_id, index)
            dest = os.path.join(media_out, *key.split("/"))
            if not os.path.exists(dest):
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with Image.open(os.path.join(folder, file)) as im:
                    im = im.convert("RGB")
                    im.thumbnail((MAX_WIDTH, MAX_WIDTH * 2))
                    im.save(dest, "WEBP", quality=WEBP_QUALITY, method=6)
            keys[fedb_id].append(key)
    return keys


def images_for(fedb_id, image_keys):
    if not fedb_id:
        return []
    positions = ["start", "end"]
    return [{"key": k, "position": positions[i] if i < 2 else "demo"} for i, k in enumerate(image_keys.get(fedb_id, []))]


def build(fedb_dir, media_out):
    fedb = json.load(open(os.path.join(fedb_dir, "dist", "exercises.json"), encoding="utf-8"))
    by_id = {e["id"]: e for e in fedb}
    equipment = load_equipment()
    equipment_by_slug = {q["slug"]: q for q in equipment}

    curated = curated_rows()
    curated_slugs = {c["slug"] for c in curated}
    assert set(catalog.FEDB_MATCH) == curated_slugs, set(catalog.FEDB_MATCH) ^ curated_slugs
    merged_ids = set()
    for slug, ref in catalog.FEDB_MATCH.items():
        if ref:
            fedb_id = ref.lstrip("~")
            assert fedb_id in by_id, f"{slug}: unknown dataset id {fedb_id}"
            if not ref.startswith("~"):
                assert fedb_id not in merged_ids, f"{fedb_id} merged twice"
                merged_ids.add(fedb_id)
    for fedb_id in catalog.POPULAR_AR:
        assert fedb_id in by_id, f"popular: unknown dataset id {fedb_id}"
        assert fedb_id not in merged_ids, f"popular: {fedb_id} is merged into a curated exercise"
    for q in equipment:
        assert not q["imageFrom"] or q["imageFrom"] in by_id, f"equipment {q['slug']}: unknown {q['imageFrom']}"

    needed = {ref.lstrip("~") for ref in catalog.FEDB_MATCH.values() if ref}
    needed |= {e["id"] for e in fedb if e["id"] not in merged_ids}
    needed |= {q["imageFrom"] for q in equipment if q["imageFrom"]}
    image_keys = convert_images(fedb_dir, needed, media_out)

    exercises = []

    for c in curated:
        ref = catalog.FEDB_MATCH[c["slug"]]
        fedb_id = ref.lstrip("~") if ref else None
        merged = bool(ref) and not ref.startswith("~")
        src = by_id.get(fedb_id) if merged else None
        fedb_equipment = catalog.CURATED_EQUIPMENT_AS_FEDB[c["equipmentType"]]
        key = catalog.CURATED_EQUIPMENT_OVERRIDES.get(c["slug"]) or equipment_key_for(c["name"]["en"], fedb_equipment, equipment_by_slug)
        if not key and c["equipmentType"] == "machine":
            key = None
        movement = c["movement"]
        category = CATEGORY_MAP[src["category"]] if src else ("cardio" if movement == "cardio" else "stretching" if movement == "mobility" else "strength")
        exercises.append({
            **c,
            "equipmentKey": key,
            "mechanic": (src or {}).get("mechanic"),
            "force": (src or {}).get("force") or ({"push": "push", "pull": "pull"}.get(movement)),
            "category": category,
            "instructions": {"en": (src or {}).get("instructions", []), "ar": []},
            "images": images_for(fedb_id, image_keys),
            "sourceRef": {"source": "forma", "externalId": c["slug"], "datasetId": fedb_id},
            "popular": True,
            "review": {"status": "needs_review", "reasons": ["arabic_name"]},
        })

    taken = set(curated_slugs)
    for e in fedb:
        if e["id"] in merged_ids:
            continue
        slug = slugify(e["id"])
        if slug in taken:
            slug = f"{slug}_fedb"
        assert slug not in taken, slug
        taken.add(slug)
        primary = map_muscle(e["primaryMuscles"][0], e["name"]) if e["primaryMuscles"] else "full_body"
        secondary = []
        for m in e["secondaryMuscles"]:
            mm = map_muscle(m, e["name"])
            if mm != primary and mm not in secondary:
                secondary.append(mm)
        movement = infer_movement(e, primary)
        if movement == "cardio":
            primary = "cardio"
        key = equipment_key_for(e["name"], e.get("equipment"), equipment_by_slug)
        equipment_type = equipment_by_slug[key]["equipmentType"] if key else EQUIPMENT_TYPE_MAP[e.get("equipment")]
        ar = catalog.POPULAR_AR.get(e["id"])
        reasons = ["inferred_tags"] + (["arabic_name"] if ar else [])
        exercises.append({
            "slug": slug,
            "name": {"en": e["name"], "ar": ar[0] if ar else None},
            "aliases": {"en": [], "ar": [a for a in (ar[1].split(",") if ar else []) if a]},
            "primaryMuscle": primary,
            "secondaryMuscles": secondary[:6],
            "movement": movement,
            "equipmentType": equipment_type,
            "equipmentKey": key,
            "trackingType": infer_tracking(e, movement, equipment_type),
            "level": LEVEL_MAP[e["level"]],
            "unilateral": infer_unilateral(e["name"]),
            "mechanic": e.get("mechanic"),
            "force": e.get("force"),
            "category": CATEGORY_MAP[e["category"]],
            "instructions": {"en": e.get("instructions", []), "ar": []},
            "images": images_for(e["id"], image_keys),
            "sourceRef": {"source": "free-exercise-db", "externalId": e["id"], "datasetId": e["id"]},
            "popular": bool(ar),
            "review": {"status": "needs_review", "reasons": reasons},
        })

    equipment_out = []
    for q in equipment:
        keys = image_keys.get(q["imageFrom"], []) if q["imageFrom"] else []
        equipment_out.append({
            "slug": q["slug"], "name": q["name"], "aliases": q["aliases"], "kind": q["kind"],
            "equipmentType": q["equipmentType"],
            "image": {"key": keys[0]} if keys else None,
            "review": {"status": "needs_review", "reasons": ["arabic_name"]},
        })
    return exercises, equipment_out, image_keys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fedb", required=True, help="free-exercise-db checkout")
    parser.add_argument("--media-out", required=True, help="where to write the .webp photos")
    args = parser.parse_args()
    exercises, equipment, image_keys = build(args.fedb, args.media_out)
    for name, rows in (("reference_exercises.json", exercises), ("reference_equipment.json", equipment)):
        with open(os.path.join(DATA_DIR, name), "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=1)
            f.write("\n")
    with_images = sum(1 for e in exercises if e["images"])
    arabic = sum(1 for e in exercises if e["name"]["ar"])
    files = sum(len(v) for v in image_keys.values())
    print(f"{len(exercises)} exercises ({arabic} with Arabic names, {with_images} with photos), "
          f"{len(equipment)} equipment types, {files} photos in {args.media_out}")


if __name__ == "__main__":
    main()
