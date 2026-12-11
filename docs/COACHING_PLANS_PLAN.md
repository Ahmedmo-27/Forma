# Coaching Plans — Workout, Nutrition & Progress (feature plan)

Status: **draft for review** · 2026-12-09

Coaches build detailed workout and nutrition plans for their PT members. Members follow and check them off in the
mobile app, log InBody results, and the coach watches adherence and progress across every PT period.

Phases are named **C1–C7** so they don't clash with the member-app Phases 1–7.

---

## 1. Scope at a glance

| Area | Coach (dashboard) | Member (mobile app) |
|---|---|---|
| Workout plan | Build: title, goal, days, exercises, devices, sets × reps × target weight, rest, notes | View today's workout, tick sets/exercises, optionally log the weight actually lifted |
| Nutrition plan | Set targets (kcal, P/C/F, fiber), build meals from the food database, see live totals vs targets | View meals, tick meals/items as eaten |
| Food database | Search reference foods; add custom foods with own nutrition values | — (read only through the plan) |
| Body progress (InBody) | Record/view entries, charts across the whole PT history | Log own InBody (numbers + photo of printout) |
| Adherence | Per-member compliance %, last activity, missed days | Streaks / today's checklist |
| Visibility | Hide / unhide a plan (e.g. after the PT package expires) | Hidden plans disappear from the app |

---

## 2. What already exists that we reuse

- **Coach ↔ member link:** `Member.current_couch` (coach User id) and `couch_subscription_status`.
- **PT periods:** `Member.pt_subscriptions[]` (`startDate`, `endDate`, `sessions`, refund fields). This gives the "PT
  window". Progress spans every window, so renewals show as continuous history.
- **Roles:** Coach sees own members; Head Coach sees all (same rule as `CoachMembers.jsx`).
- **Feature gating:** `config/featureRegistry.js` (add new keys), plan entitlements, and `Tenant.settings.memberApp`
  for app modules.
- **Equipment:** `MaintenanceItem` already lists the gym's machines, so "devices to use" can pick real gym equipment.
- **Private uploads:** the R2 private-object pattern from InstaPay proofs (`pay-<hex>`, served only through an
  authorised route), reused for InBody printout photos.
- **App-only modules:** member features live in the Flutter app behind `requireMobileClient`. The web member portal
  stays read-only, with no new tabs.

---

## 3. Data model (new collections, all tenant-scoped)

### 3.1 `Food` — the food database

> **Built (C1, 2026-12-10): two collections with one shared schema** (`models/foodSchemas.js`):
> - `ReferenceFood` is platform-wide with no tenantPlugin. It holds the seed data: USDA, recipe dishes and Open
>   Food Facts.
> - `CustomFood` uses tenantPlugin and holds one gym's foods.
>
> The split exists because tenantPlugin makes `tenantId` required on every query. Search merges both collections.
> Plan items reference `{ kind: "reference" | "custom", foodId }` and snapshot the nutrients. Search uses
> normalised `searchTokens` with anchored prefix regexes (`utils/foodSearchText.js`). Seed loader:
> `src/scripts/seedFoods.js`.
```
scope: "reference" | "tenant"         // reference = imported from the trusted source, platform-wide, read-only
tenantId, createdBy                   // only for scope "tenant" (coach-added custom foods)
name: { en, ar }, brand, category     // category: protein, grain, dairy, fruit, veg, fat, drink, supplement…
sourceRef: { source, externalId }     // traceability back to the trusted source
per100g: { kcal, protein, carbs, fat, fiber, sugar, satFat, sodiumMg }   // canonical basis
servings: [{ label: "1 large egg", grams: 50 }, { label: "1 cup", grams: 240 }]
verified: Boolean                     // true for reference foods; custom foods show an "unverified" badge
archived: Boolean
```
- Text index on names (EN + AR) for the picker search.
- Custom foods are visible to the whole gym (all coaches), not only their creator, so the database grows.
- Validation for custom foods: kcal must roughly equal 4·P + 4·C + 9·F (±15%). Otherwise show a warning before
  saving.

### 3.2 `Exercise` — the exercise library

> **Built (C1, 2026-12-10):** `ReferenceExercise` (platform-wide, 150 seeded exercises, upserted on `slug`) and
> `CustomExercise` (tenantPlugin), sharing `models/exerciseSchemas.js`. Each exercise also has `trackingType`
> (reps_weight | reps | time | distance_time), so the set grid knows its columns, plus `level` and `unilateral`.
> Machines are linked per gym in `ExerciseDeviceLink` rather than on the exercise, because reference
> exercises are platform data. API: `/api/exercises` (access key `coach_exercises`). Page: `/coach/exercises`.
> Seed source: `scripts/exercises/build_exercises.py` writes `src/data/exercises/reference_exercises.json`, and
> `src/scripts/seedExercises.js` loads it. The Arabic names are drafts marked `needs_review`.
```
scope: "reference" | "tenant", tenantId, createdBy
name: { en, ar }, primaryMuscle, secondaryMuscles[], movement (push/pull/legs/core/cardio)
equipmentType: "machine" | "barbell" | "dumbbell" | "cable" | "bodyweight" | "cardio" | …
defaultEquipmentIds: [MaintenanceItem]   // optional link to this gym's actual devices
mediaUrl, cues
```
Seed about 150 common exercises as reference data. Coaches can add their own.
>
> **Expanded (2026-12-10):** 896 reference exercises. They are the 150 curated ones merged with free-exercise-db
> (Unlicense), with start/end photos, English technique steps, and Arabic names for the 257 popular ones.
> There is also a 65-item equipment catalog (`ReferenceEquipment`) with a picture of each machine.
> Body region, muscle groups and training-day tags (push/pull/legs/upper/lower/back day…) are derived on save by
> `utils/exerciseTaxonomy.js`. Search filters on all of them. Library photos live in R2 under
> `platform/exercise-media/` and are served publicly at `/media/...`. Gyms upload up to 6 private pictures per own
> exercise. The coach page shows a front/back muscle map (outlines from react-body-highlighter, MIT).
> Build: `scripts/exercises/build_library.py` → `src/scripts/uploadExerciseMedia.js` → `src/scripts/seedExercises.js`.

### 3.3 `WorkoutPlan`
```
tenantId, memberId, coachId, ptSubscriptionId (the PT period it was made in)
title, goal (hypertrophy / fat loss / strength / general), notes
startDate, endDate (default = PT period end)
status: "draft" | "published" | "archived"
visibleToMember: Boolean, hiddenReason, hiddenBy, hiddenAt
version: Number                        // bumps on every publish; logs reference the version they were done on
days: [{
  key, name ("Day A – Push"), weekdays: [0..6] (optional schedule), notes,
  exercises: [{
    exerciseId, nameSnapshot, equipmentId (MaintenanceItem, optional), equipmentLabel,
    supersetGroup, restSec, tempo, notes,
    sets: [{ type: "warmup"|"working"|"dropset", reps | repsRange{min,max} | durationSec,
             targetWeightKg, targetRpe }]
  }]
}]
```

### 3.4 `NutritionPlan`
```
tenantId, memberId, coachId, ptSubscriptionId, title, notes, startDate, endDate
status, visibleToMember, version            // same lifecycle as workouts
targets: { kcal, proteinG, carbsG, fatG, fiberG?, waterL? }
tolerancePct: 5                              // "on target" band
dayMode: "same" | "training_rest" | "per_weekday"
dayTypes: [{                                 // "Every day" | "Training"/"Rest" | "Sat".."Fri"
  key, name, weekdays[], targets? (overrides plan targets),
  meals: [{ name ("Breakfast"), time ("08:00"), notes,
    items: [{ foodId, nameSnapshot, per100gSnapshot, quantity, unitLabel, grams,
              // computed and stored: kcal, protein, carbs, fat, fiber
              alternatives: [ same shape ] }]   // optional swaps ("or 150 g chicken breast")
  }]
}]
```
- **Snapshot rule:** each item stores the nutrient values it was added with, so later edits to the food database never
  silently change a published plan.
- Totals per meal, per day type and against targets are computed on the server and returned. The UI also computes
  them live while the coach edits.

### 3.5 `BodyMeasurement` (InBody)
```
tenantId, memberId, measuredAt, recordedBy { kind: "member"|"staff", userId }
weightKg, skeletalMuscleMassKg, bodyFatMassKg, bodyFatPct, bmi, visceralFatLevel,
bmrKcal, totalBodyWaterL, proteinKg, mineralKg, inbodyScore,
segmental?: { leftArm, rightArm, trunk, leftLeg, rightLeg }  // lean kg
circumferences?: { waist, hip, chest, arm, thigh }
photoKey (R2 private), notes, coachComment
```

### 3.6 Adherence logs (filled by the app, from C5)
```
WorkoutLog:   tenantId, memberId, planId, planVersion, dayKey, date,
              entries[{ exerciseIdx, setIdx, done, actualReps, actualWeightKg }], completedAt
NutritionLog: tenantId, memberId, planId, planVersion, date,
              meals[{ mealIdx, done, itemsDone[] }]
```
One document per member, plan and date, with a unique index. Members tick offline and sync idempotently.

---

## 4. Access rules

- **Create or edit plans:** the member's assigned coach (`current_couch`) **while the member has an active PT period**,
  plus Head Coach for any member. Owner and GM can view.
- **After the PT period ends:** plans become read-only for the coach, who can still **hide / unhide** them. A new
  plan needs a renewed PT period, unless the gym enables "allow plans without active PT".
- **Coach transfer:** the new coach sees the full history (plans and measurements) read-only and starts new plans.
  Old plans keep `coachId` for attribution.
- **Server-side helper:** `canCoachMember(user, member, { write })` is the single place this rule lives. Every route
  uses it, and a test matrix covers it in the style of `tests/roles/*`.
- **Feature keys:** `coaching_workouts`, `coaching_nutrition`, `coaching_progress` (gym dashboard), plus `app_coaching`
  as a member-app module, which the owner toggles in `settings.memberApp`.

---

## 5. Phases

### C1 — Foundations + food database  *(dashboard)*

> **Status 2026-12-10:** built except the live food API adapter.
> - Feature keys `coaching_workouts`, `coaching_nutrition` and `coaching_progress` are registered and off by
>   default. `app_coaching` waits for C5.
> - `utils/coachingAccess.js` provides `canCoachMember` and `assertCoachAccess`, tested in
>   `tests/coachingAccess.test.js`.
>   - A Head Coach may edit plans for any member, but editing always needs an active PT period unless
>     `allowWithoutActivePt` is set.
>   - Hide and unhide never need an active PT period.
> - The food database is built. The exercise library is built (see §3.2).
- Feature keys, models, indexes, `canCoachMember` helper and its tests.
- A **food provider adapter** (`services/foods/provider.js`) for the live API:
  - The API key lives in an environment variable.
  - It handles timeouts and retries, and maps the API's fields to `per100g` and `servings`.
  - Cache-on-select into `Food` is idempotent, keyed on `sourceRef.externalId`.
  - A stand-in provider is used for tests and e2e, the same way the Phase 5 Paymob stub works.
- `GET /api/foods?q=` merges local results (cached reference plus tenant custom) with provider results.
- `POST /api/foods` adds custom foods, with the macro-consistency warning.
- Dashboard page **Coaching → Food database**: search, filter by category, view details, add or edit custom foods.
- Exercise library seed and a **Coaching → Exercises** page (list plus add custom). Equipment links come from
  `MaintenanceItem`.

### C2 — Workout plan builder  *(dashboard)*
- A **Plans** tab on the member profile (coach view) and a **Coaching → My PT clients** list with plan status per
  client.
- The builder (draft → publish):
  - Days.
  - An exercise picker with search and a muscle filter.
  - A device picker.
  - A set grid (reps, kg, RPE, rest).
  - Drag to reorder.
  - Supersets.
  - Copy a day, and copy the previous week's values.
- Publishing bumps the version. Edits after that go to a draft copy until it is re-published.
- **Templates:** save any plan as a template and apply it to another client, adjusting weights afterwards.
- Print or PDF view to hand on paper.

### C3 — Nutrition plan builder  *(dashboard)*
- **Targets step:** the coach types kcal and P/C/F grams, or kcal plus % split, which converts both ways.
  - An optional "suggest" helper uses the latest InBody BMR (or Mifflin–St Jeor) times an activity factor plus a goal
    offset. The coach always confirms the numbers.
- **Meals step:** add meals, search foods, and pick a quantity in grams or a serving unit.
  - A sticky **target bar** shows kcal / P / C / F as consumed versus target, green inside the tolerance band and amber
    or red outside it.
  - Per-meal subtotals are shown.
- Day-type modes: same every day, training and rest days, or per weekday. Each day type has its own targets, and any
  day type can be copied.
- Alternatives (swaps) per item.
- **Add missing food inline:** the coach can create a custom food from the picker without leaving the plan.
- A publish check warns, without blocking, when a day type is outside tolerance on any target.
- Templates and print, the same as for workouts.

### C4 — Progress + visibility  *(dashboard)*
- InBody entry form for the coach or staff, including uploading a photo of the printout.
- A **Progress** tab on the member profile:
  - Charts of weight, SMM, PBF %, fat mass and visceral fat over time.
  - **PT periods shaded** on the timeline, so renewals read as one continuous history.
  - Start-versus-latest deltas per PT period.
- **Hide / unhide** on every plan, with an optional reason.
  - A "PT expired" banner on the client list prompts the coach to decide, according to the visibility rule in §6.
- Audit log entries for plan publish, hide and unhide (the existing `AuditLog`).

### C5 — Member app: view + check-off  *(Flutter + `/api/app/coaching/*`)*
- App-only endpoints behind `requireMobileClient` and the `app_coaching` module.
- **Today** screen:
  - Today's workout day, with ticks per set or exercise and an optional actual weight entry.
  - Today's meals, with ticks per meal or item.
- Plan overview screens (the whole week, and meals with macros).
- Offline ticks are queued and synced. Logs are unique per day.
- Hidden plans and plans outside their date range are not returned.

### C6 — Member app: InBody self-logging
- A form for the main fields plus a printout photo. The entry is marked `recordedBy: member`.
- Member progress charts, the same data as the coach view.
- The coach gets a notification for each new entry. This can be added to FCM later, when member-app Phase 6 lands.

### C7 — Coach oversight + notifications
- **Adherence dashboard:**
  - Per client: workout completion % and nutrition completion % over the last 7 and 30 days.
  - Last activity, and streaks.
  - Flags such as "no check-off for 3 days".
- Weight progression per exercise, from actual weights logged against targets.
- Push to the member when a plan is published or updated, and to the coach for low-adherence alerts (needs FCM from
  member-app Phase 6).

---

## 6. Decisions

Owner decisions, 2026-12-09:

1. **The food source is a live API.**
   - The dashboard does not import the whole catalog. Food search proxies the API through the backend, so the key
     never reaches the browser.
   - When a coach picks a food, it is **cached** into `Food` (scope reference, `sourceRef.externalId`). Plan items
     always point at a local `Food`, so plans keep working if the API is slow or down.
   - Search results are cached briefly, about 24 h. A background refresh updates cached foods.
   - **Providers: USDA FoodData Central first, Edamam later** for better Arabic coverage. The adapter is
     provider-agnostic: `sourceRef.source` is `"usda"` or `"edamam"`, and each provider has its own mapper.
     - **USDA:**
       - Free, with an api.data.gov key. Default limit is about 1,000 requests per hour per key.
       - The data is public domain.
       - Nutrients come by ID and are mapped to our fields: 1008 kcal, 1003 protein, 1005 carbs, 1004 fat, 1079 fiber,
         2000 sugar, 1258 saturated fat, 1093 sodium.
       - `foodPortions` become `servings`.
       - Search defaults to the Foundation, SR Legacy and Survey (FNDDS) data types. Branded foods (mostly US brands)
         are behind a toggle.
     - **USDA has no Arabic names and few Egyptian dishes**, so:
       - `name.ar` on a cached food can be edited by the platform team or the Head Coach.
       - Arabic search matches local foods only, and custom foods fill the gaps (ful, koshari, local brands).
     - **Recommended hybrid:**
       - Bulk-import USDA Foundation and SR Legacy (about 8k generic foods, a free download) as local reference foods.
         Search is then instant, works within the rate limit, and the foods can get Arabic names once, centrally.
       - The live API is used only for whatever isn't local.
     - **Arabic and Egyptian coverage** (owner requirement, 2026-12-09). The local database must cover popular
       Egyptian and Arabic foods with Arabic names. Three layers:
       1. **Arabic names for common USDA generic foods** (about 2,000): drafted by machine translation, then
          reviewed by a person. Stored with `name.ar` and `aliases.ar[]`, where the aliases are Egyptian colloquial
          names (عيش بلدي, طعمية/فلافل, جبنة قريش…).
       2. **Egyptian dishes and staples** (about 300–500 to start): koshari, ful medames, ta'meya, molokhia, mahshi,
          fatta, feteer, baladi bread, roz bel shaareya, hawawshi, besara, and others. Each one needs a source:
          - Preferred: Egypt's National Nutrition Institute food composition tables, if a license or permission is
            available.
          - Otherwise a **recipe-computed** food: a standard recipe built from USDA ingredients, with per-100 g values
            computed from it. The recipe is kept on the food (`recipe[]`) so the numbers can be traced back.
       3. **Local packaged products** (Juhayna, Domty, Edita…): Open Food Facts, which is ODbL-licensed and needs
          attribution, plus custom foods that coaches add.
       - `Food.sourceRef.source` tells these apart: `usda` | `nni` | `recipe` | `off` | `custom` | `edamam`. Each
         source has its own trust badge.
       - **Arabic search normalisation:** treat alef forms (أ/إ/آ → ا) as the same letter, ة as ه and ى as ي, strip
         diacritics, and match aliases.
       - The seed data lives in the repo as reviewed JSON (`Backend/src/data/foods/*.json`). An idempotent seed
         script loads it.
     - **Edamam later:**
       - Added as a second provider in the same adapter.
       - Results are matched against foods we already hold (by name and macros) to avoid duplicates.
       - Check Edamam's license terms on caching or storing its data before building this. They may forbid long-term
         storage, which would change the cache-on-select design for that provider.
2. **When PT expires, plans auto-hide and the coach can unhide them.**
   - A daily job sets `visibleToMember=false` with `hiddenReason: "pt_expired"` when the linked PT period ends.
   - The coach can unhide a plan, for example while a renewal is pending. A manual unhide is never re-hidden by the
     job.
   - A renewal does not auto-unhide old plans. The coach decides.
3. **InBody is recorded by the member (app), the coach or reception (dashboard).** Reception gets entry rights only,
   not plan access.
4. **Nutrition structure: every mode is supported.** The coach chooses per plan:
   - **Same every day**: one day type covering all weekdays.
   - **Training day + rest day**: two day types. The coach assigns weekdays to each, or the member's workout plan days
     decide.
   - **Per weekday**: up to seven day types, one per weekday.

   All modes share the same `dayTypes[]` model. Each day type has its own targets, which default to the plan targets,
   and its own meals. The builder offers "copy day type" so per-weekday plans aren't built from scratch.
5. **Custom foods are shared gym-wide** (default, not asked yet): all coaches in the gym see them, and they carry an
   "unverified" badge.
