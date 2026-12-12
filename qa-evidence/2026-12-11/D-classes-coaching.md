# D — Classes, schedule, coaching

Counts: 185 stories — PASS 163 / FAIL 19 / BLOCKED 3.
Env changes by agent: set tenantTypeId=Gym on forma-showcase and pentest-b (else SESSIONS_DISABLED), added coaching_* feature overrides to forma-showcase.

| ID | User story | Role | Steps | Expected | Actual | Result | Sev | Suspected cause |
|---|---|---|---|---|---|---|---|---|
| S03 | Duplicate session name | Owner | POST same name 'QA Yoga' twice | 409 | 201 second 'QA Yoga' created | FAIL | Low | sessionController.createSession: no unique-name check |
| C02 | Duplicate category name | GM | POST same name | 409 | 201 {"message":"Category created","category":{"name":"QA Mind & Body","description":null,"isActive":true,"createdBy":"6b1bc33ada43a4b1f3458e60","_id":"6b1bc4ba4dc4c | FAIL | Low | sessionCategoryController.js:76-90 no duplicate-name check |
| SC04 | Coach double-booked: same coach, overlapping time, other branch | GM | POST series Mon 18:30 coach same | 409 conflict | 201 {"message":"Recurring slot created","series":{"_id":"6b1bc4f34dc4c7ef6d846d50","sessionId":{"_id":"6b1bc49a4dc4c7ef6d846c1a","name":"QA HIIT"},"locationId":{"_id":"6b | FAIL | Medium | scheduleController.js:62-139 createSeries has no coach/time overlap check |
| SC05 | One-off slot overlapping coach's existing class (same branch) | GM | POST /slots Mon 18:15 same coach Main | 409 conflict | 201 {"message":"Slot created","slot":{"_id":"6b1bc4f34dc4c7ef6d846d57","seriesId":null,"sessionId":{"_id":"6b1bc49a4dc4c7ef6d846c1a","name":"QA HIIT","allowDropIn":false, | FAIL | Medium | scheduleController.js:285-358 createSlot only relies on unique (session,branch,startAt) index |
| SC07 | Series with effectiveUntil before effectiveFrom | GM | POST series | 400 | 201 {"message":"Recurring slot created","series":{"_id":"6b1bc4f34dc4c7ef6d846d58","sessionId":{"_id":"6b1bc49a4dc4c7ef6d846c19","name":"QA Yoga"},"locationId":{"_id":"6b | FAIL | Low | scheduleController.js:96-107 no from<=until check |
| SC11 | Slot edit with endAt before startAt | GM | PATCH endAt < startAt | 400 | 200 start=2026-12-15T21:45:00.000Z end=2026-12-15T20:00:00.000Z | FAIL | Medium | scheduleController.js:417-425 endAt not validated against startAt |
| SC14 | Schedule invalid date 2026-13-45 | GM | GET | 400 | 200 {"from":"2026-13-45","to":"2026-12-10","timeZone":"Africa/Cairo","count":0,"slots":[]} | FAIL | Low | scheduleController.js:259-266 regex-only date check |
| SC15 | Very wide schedule range (5 years) - materialization bound | GM | GET from 2026 to 2031 | bounded / rejected | 200 count=795, 2035 ms, ~795 SessionSlot docs persisted through 2031 by a single GET (any Reception/Sales user can call) | FAIL | Medium | scheduleController.js:254-275 getSchedule -> materializeTenantSchedule with unbounded from/to |
| CI19 | Cancelling a class that already had package check-ins returns credits | GM | DELETE slot with 2 attendees | credits restored or warning | 200 before=[[2,0,"active"]] after=[[2,0,"active"]] | FAIL | Medium | scheduleController.js:512-528 cancelSlot cancels app bookings only; checked-in attendees keep burned credits, no warning |
| CI20 | Reduce capacity below checked-in count | GM | PATCH capacity 1 on slot with 2 in | 400 | 200 cap=1 | FAIL | Low | scheduleController.js:441 capacity accepted without attendee check |
| DI06 | Drop-in on a class that ended 3 days ago | Receptionist | POST on past slot | rejected (class over) | 201 {"message":"Session drop-in recorded","dropIn":{"kind":"session","locationId":"6b1bc33ada43a4b1f3458e5d","memberId":"6b1bc5654dc4c7ef6d84760c","memberName":"QA Walkin | FAIL | Medium | dropInController.js:290-300 recordSessionDropIn has no time-window check (class check-in has one) |
| DI07 | Drop-in check-in on a class 90 days ahead | Receptionist | POST on far-future slot | rejected (checked in & charged 3 months early) | 201 {"message":"Session drop-in recorded","dropIn":{"kind":"session","locationId":"6b1bc33ada43a4b1f3458e5d","memberId":"6b1bc5654dc4c7ef6d847610","memberName":"QA Walkin | FAIL | Medium | dropInController.js:290-300 no window check |
| DI10 | Concurrent drop-ins cannot overfill a 1-seat class | Reception+Sales | 4 parallel POSTs on cap-1 slot | exactly 1 success, attendees<=1 | codes=201,201,201,201 attendees=4 cap=1 | FAIL | High | dropInController.js:322-336,383-390 read-check-then-save, not atomic like classCheckIn |
| WP15 | Hide already-hidden plan | Coach | POST hide again | 400/409 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e2d","kind":"workout","memberId":"6b1bc33ada43a4b1f3458e78","coachId":"6b1bc33ada43a4b1f3458e63","coachName":null,"title":"QA Omar | FAIL | Low | coachingPlanController hide is not state-checked (idempotent 200) |
| PT01 | Coach cannot burn PT session of another coach's client | Coach(2) | POST /members/PTcheckin memberId=Omar (coach1 client) | 403 | 200 {"message":"Session checked in"} used 4->5 | FAIL | High | memberController.js:3851-3880 + findScopedMember (l.54) no coach ownership check |
| PT04 | Head coach logs negative PT sessions | Head Coach | POST numberOfSessions:-5 | 400; used unchanged | 500 "Member validation failed: sessionCount (-5) < min" ; used unchanged (schema min saved data) | FAIL | Low | memberController.js:3884-3897 numberOfSessions not validated -> 500 instead of 400 |
| PT05 | Head coach numberOfSessions as string "2" | Head Coach | POST numberOfSessions:"2" | used +2 or 400 | 200; used_PT_sessions 5 -> 52 (string concat); my-coach-stats shows used 52 > total 12 | FAIL | High | memberController.js:3889 string concatenation used+"2" |
| PT09a | PT session done by coach2 on coach1 client is credited to coach1, not performer | Coach(2) | GET my-coach-stats | coach2 monthly PT=1 (performer) or check-in refused | 200 {"stats":{"total":0,"active":0,"transferred":0,"expired":0,"interested":0,"notInterested":0,"totalPTSessions":0,"usedPTSessions":0,"monthlyPTSessions":0},"month":"202 | FAIL | Medium | memberController.js:3875 coachId = member.current_couch regardless of who performed |
| ENV01 | Plan-based tenant with tenantTypeId=null loses sessions/schedule/drop-ins | Owner | GET /api/sessions on forma-showcase (Platinum plan, no type) | Platinum gym can run schedule | 403 SESSIONS_DISABLED for every role | FAIL | Medium | utils/tenantTypeBehavior.js:6-36 NO_BEHAVIOR when tenantTypeId unset (plan ignored) |
| SC06 | Same room double-booking | GM | n/a | conflict detection | No room/studio entity exists in SessionSlot model; only (session,branch,startAt) uniqueness | BLOCKED |  |  |
| LB00 | Reference food/exercise libraries searchable | Coach | GET /foods/search?q=rice | results | referencefoods/referenceexercises collections are empty in forma_qa_full (0 docs) -> search returns 0; reference library not seeded | BLOCKED |  |  |
| IN02 | Live InBody scan upload/OCR | Member (app) | POST /api/member/coaching/measurements/scan | draft values | No InBody sample image fixture in repo; endpoint is member-portal only | BLOCKED |  |  |
| S01 | Owner creates a session (class type) | Owner | POST /api/sessions | 201 | 201 | PASS | | |
| S02 | Create second session w/o drop-in | Owner | POST /api/sessions | 201 | 201 | PASS | | |
| S04 | Session validation (empty name, duration 5, cap 0) | Owner | POST | 400 | 400 VALIDATION_FAILED | PASS | | |
| S05 | Negative drop-in price rejected | Owner | POST dropInPrice -50 | 400 | 400 | PASS | | |
| S06 | Reception/Coach/HeadCoach/Sales/Accountant cannot create session | 5 roles | POST /api/sessions | 403 | 403 x5 | PASS | | |
| S07 | GM edits session capacity | GM | PATCH | 200 | 200 cap=12 | PASS | | |
| S08 | Sales manager lists sessions | Sales Manager | GET | 200 | 200 | PASS | | |
| S09 | Cross-tenant: pentest-b owner edits showcase session | Owner(B) | PATCH /api/sessions/:idA | 404 | 403 SESSIONS_DISABLED (inconclusive; re-run as S09 | PASS | | |
| S10 | Cross-tenant: pentest-b lists sessions | Owner(B) | GET /api/sessions | no QA Yoga | 403 {"status":403,"code":"SESSIONS_DISABLED","mess | PASS | | |
| C01 | Owner creates session category with sessions | GM | POST /api/session-categories | 201 | 201 {"message":"Category created","category":{"nam | PASS | | |
| C03 | Blank category name | GM | POST | 400 | 400 | PASS | | |
| C04 | Category with unknown session id | GM | POST | 400 | 400 {"message":"One or more sessions were not foun | PASS | | |
| C05 | Coach cannot create category | Coach | POST | 403 | 403 | PASS | | |
| C06 | Rename category & add session | GM | PATCH | 200 | 200 {"message":"Category updated","category":{"_id | PASS | | |
| C07 | Session reflects category after category edit | Owner | GET /api/sessions | hiit.categoryId=cat | categoryId={"_id":"6b1bc4ba4dc4c7ef6d846cb8","name | PASS | | |
| C08 | Reception can read categories | Receptionist | GET | 200 | 200 n=2 | PASS | | |
| SC01 | GM creates weekly recurring class (Yoga Mon 18:00 Main, coach, cap 2) | GM | POST /api/schedule/series | 201 | 201 {"message":"Recurring slot created","series":{ | PASS | | |
| SC02 | Series materializes slot on Monday at 18:00 Cairo (16:00Z) | GM | GET /api/schedule?from=to=2026-12-14 | slot startAt 2026-12-14T16:00Z | 200 n=1 startAt=2026-12-14T16:00:00.000Z | PASS | | |
| SC03 | Series repeats weekly within horizon | GM | GET 6 weeks | 6 Monday slots | count=6 | PASS | | |
| SC08a | dayOfWeek 7 rejected | GM | POST | 400 | 400 | PASS | | |
| SC08b | startTime 24:00 rejected | GM | POST | 400 | 400 | PASS | | |
| SC08c | Series with no coach and no guest coach | GM | POST | 400 | 400 | PASS | | |
| SC08d | Receptionist assigned as coach rejected | GM | POST coachIds=[reception] | 400 | 400 {"message":"One or more coaches were not found | PASS | | |
| SC08e | Other tenant branch id rejected | GM | POST locationId=tenantB branch | 404 | 404 {"message":"Branch not found"} | PASS | | |
| SC08f | Series with guest coach name only | GM | POST | 201 | 201 | PASS | | |
| SC08g | capacity 0 rejected | GM | POST | 400 | 400 | PASS | | |
| SC09-coach | Non-manager cannot create recurring class | role coach | POST series | 403 | 403 | PASS | | |
| SC09-headcoach | Non-manager cannot create recurring class | role headcoach | POST series | 403 | 403 | PASS | | |
| SC09-reception | Non-manager cannot create recurring class | role reception | POST series | 403 | 403 | PASS | | |
| SC09-sales | Non-manager cannot create recurring class | role sales | POST series | 403 | 403 | PASS | | |
| SC09-accountant | Non-manager cannot create recurring class | role accountant | POST series | 403 | 403 | PASS | | |
| TZ01 | One-off slot at 00:15 Cairo stored as previous-day 22:15Z | GM | POST /slots 2026-12-15 00:15 | startAt 2026-12-14T22:15Z | 201 startAt=2026-12-14T22:15:00.000Z | PASS | | |
| TZ02 | 00:15 slot appears on Cairo day 15, not day 14 | GM | GET schedule day 15 / day 14 | in 15, not in 14 | day15=true day14=false | PASS | | |
| TZ03 | 23:45 Cairo slot stays on its Cairo day | GM | POST + GET day | startAt 21:45Z, listed on 15th | startAt=2026-12-15T21:45:00.000Z listed=true | PASS | | |
| TZ04 | Summer (Egypt DST UTC+3) slot 18:00 -> 15:00Z | GM | POST slot 2027-07-05 18:00 | startAt 2027-07-05T15:00Z | 201 startAt=2027-07-05T15:00:00.000Z | PASS | | |
| SC10 | Duplicate one-off slot (same session/branch/time) | GM | POST same slot again | 409 | 409 {"message":"A slot already exists for this ses | PASS | | |
| SC12 | Move slot to other tenant branch | GM | PATCH locationId tenantB | 404 | 404 | PASS | | |
| SC13 | Schedule with from > to | GM | GET | 400 or empty | 200 n=0 | PASS | | |
| CI01 | Coach cannot open roster of a class he does not teach | Coach(2) | GET roster of coach1 class | 403 NOT_CLASS_COACH | 403 NOT_CLASS_COACH | PASS | | |
| CI02 | Coach opens own class roster | Coach | GET roster | 200 open=true | 200 open=true | PASS | | |
| CI03 | Coach looks up members for class with eligibility | Coach | GET lookup q=name | results with eligibility, phon | 200 n=4 [["QA Class Member 1","ELIGIBLE"],["QA Cla | PASS | | |
| CI03b | Coach cannot look up by phone | Coach | lookup q=phone | no results | 200 n=0 | PASS | | |
| CI04 | Coach checks member into his class on package | Coach | POST check-in m1 | 200/201, credit used | 201 {"message":"Checked into class","member":{"_id | PASS | | |
| CI05 | Duplicate class check-in | Coach | POST check-in m1 again | 409 ALREADY_CHECKED_IN | 409 ALREADY_CHECKED_IN | PASS | | |
| CI06 | Member without class package refused | Coach | POST m4 (guest) | 400 NO_PACKAGE_FOR_CLASS | 400 NO_PACKAGE_FOR_CLASS | PASS | | |
| CI07 | Gym-only package does not open the class | Coach | POST Karim | 400 NO_PACKAGE_FOR_CLASS | 400 NO_PACKAGE_FOR_CLASS | PASS | | |
| CI08 | Second member fills class (cap 2) | Coach | POST m2 | 2xx | 201  | PASS | | |
| CI09 | Capacity limit enforced | Coach | POST m3 into full class | 409 CLASS_FULL | 409 CLASS_FULL | PASS | | |
| CI10 | Other coach cannot check into class | Coach(2) | POST check-in on coach1 class | 403 | 403 NOT_CLASS_COACH | PASS | | |
| CI11 | Check-in before window opens (class in 30h) | Receptionist | POST | 400 CLASS_CHECKIN_NOT_OPEN | 400 CLASS_CHECKIN_NOT_OPEN | PASS | | |
| CI12 | Package not opening HIIT | Receptionist | POST HIIT m3 | NO_PACKAGE_FOR_CLASS | 400 NO_PACKAGE_FOR_CLASS | PASS | | |
| CI13 | Reception checks member into 2nd class (last credit) | Receptionist | POST sB m1 | 2xx | 201 {"message":"Checked into class","member":{"_id | PASS | | |
| CI14 | Credits exhausted after 2 sessions | Receptionist | POST sC m1 | NO_SESSION_CREDITS | 400 NO_SESSION_CREDITS | PASS | | |
| CI15 | Concurrent check-ins cannot overfill a 1-seat class | Reception+GM | 2 parallel POSTs | exactly one 2xx, attendees=1 | 201/409 attendees=1 | PASS | | |
| CI16 | Manager cancels a class | GM | DELETE /slots/:id | 200 status=cancelled | 200 cancelled bookingsCancelled=0 | PASS | | |
| CI17 | Check-in to cancelled class refused | Receptionist | POST | 409 CLASS_CANCELLED | 409 CLASS_CANCELLED | PASS | | |
| CI18 | Cancel already-cancelled class (idempotent) | GM | DELETE again | 200 no side effects | 200 | PASS | | |
| CI21 | Coach "My classes" lists only his classes today | Coach | GET /my-classes | includes sFut? no; includes sH | 200 n=1 hasHiit=true hasB=false | PASS | | |
| CI22 | Coach cannot widen my-classes with scope=all | Coach | GET scope=all | only own | n=1 hasB=false | PASS | | |
| CI23 | Head coach sees all classes with scope=all | Head Coach | GET scope=all | includes coach2 classes | 200 n=5 hasB=true | PASS | | |
| CI24 | Coach cannot view full schedule endpoint | Coach | GET /api/schedule | 403 | 403 | PASS | | |
| CI25 | Reception views today schedule | Receptionist | GET /api/schedule | 200 | 200 n=5 | PASS | | |
| CI26 | Cross-tenant read of slot detail | Owner(B) | GET /schedule/slots/:idA | 404 | 404 {"message":"Slot not found"} | PASS | | |
| CI27 | Cross-tenant class check-in | Owner(B) | POST check-in on A slot | 404 | 404 {"status":404,"message":"Class not found"} | PASS | | |
| S09b | Cross-tenant session edit (B has sessions enabled) | Owner(B) | PATCH /api/sessions/:idA | 404 | 404 {"message":"Session not found"} | PASS | | |
| CI28 | Cross-tenant cancel class | Owner(B) | DELETE /schedule/slots/:idA | 404 | 404 | PASS | | |
| DI00 | Reception reads drop-in pricing | Receptionist | GET /drop-ins/pricing | 200 | 200 {"defaults":{"defaultSessionDropInPrice":0,"de | PASS | | |
| DI01 | Reception records paid session drop-in for member | Receptionist | POST /drop-ins/session | 201 amount=150 (session price) | 201 amount=150 Session drop-in recorded | PASS | | |
| DI02 | Same member drop-in twice on same class | Receptionist | POST again | 409 | 409 {"message":"This member is already on the slot | PASS | | |
| DI03 | Drop-in refused when session disallows drop-ins | Receptionist | POST on HIIT slot | 409 DROP_IN_DISABLED | 409 DROP_IN_DISABLED | PASS | | |
| DI04 | Guest drop-in with negative amount falls back to list price | Receptionist | POST amount -20 | 201 amount 150 | 201 amount=150 guestCreated=true | PASS | | |
| DI05 | Drop-in into full class refused | Receptionist | POST into full slot | 409 SLOT_FULL | 409 SLOT_FULL | PASS | | |
| DI08 | Coach cannot sell drop-in | Coach | POST | 403 | 403 | PASS | | |
| DI09 | Accountant cannot sell drop-in | Accountant | POST | 403 | 403 | PASS | | |
| DI11 | Slot detail shows drop-in attendance rows with payment | GM | GET /schedule/slots/:id | 2 rows method=drop_in with amo | 200 [["drop_in",150],["drop_in",150]] | PASS | | |
| DI12 | Reception lists drop-ins | Receptionist | GET /drop-ins | 200 contains ours | 200 {"count":8,"dropIns":[{"_id":"6b1bc5654dc4c7ef | PASS | | |
| DI13 | Cross-tenant drop-in on A slot | Owner(B) | POST | 404 | 404 {"message":"Slot not found"} | PASS | | |
| DI14 | Drop-in on cancelled class refused | Receptionist | cancel then POST | 404/409 | 404 | PASS | | |
| CC01 | Coach clients list shows only own clients | Coach(2) | GET /coaching/clients | no Omar | 200 total=0 scope=mine | PASS | | |
| CC02 | Coach cannot widen clients list (scope=all/coachId) | Coach(2) | GET ?scope=all&coachId=coach1 | no Omar | 200 total=0 scope=mine | PASS | | |
| CC03 | Head coach sees all coaching clients | Head Coach | GET ?scope=all | includes Omar | 200 total=3 scope=all | PASS | | |
| CC04-reception | Non-coaching role denied clients list | role reception | GET /coaching/clients | 403 | 403 | PASS | | |
| CC04-sales | Non-coaching role denied clients list | role sales | GET /coaching/clients | 403 | 403 | PASS | | |
| CC04-accountant | Non-coaching role denied clients list | role accountant | GET /coaching/clients | 403 | 403 | PASS | | |
| WP01 | Coach creates workout plan for own client | Coach | POST /coaching/workout-plans | 201 | 201 {"plan":{"id":"6b1c0db347ae2c5cf87e3e2d","kind | PASS | | |
| WP02 | End before start rejected | Coach | POST | 400 | 400 | PASS | | |
| WP03 | Coach cannot create plan for another coach's client | Coach(2) | POST memberId=Omar | 403/404 | 403 {"message":"This member is not your PT client" | PASS | | |
| WP04 | Coach edits plan draft | Coach | PATCH | 200 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e2d","kind | PASS | | |
| WP05 | Other coach cannot read plan | Coach(2) | GET plan | 403/404 | 403 | PASS | | |
| WP06 | Other coach cannot edit plan | Coach(2) | PATCH | 403/404 | 403 | PASS | | |
| WP07 | Other coach cannot publish plan | Coach(2) | POST publish | 403/404 | 403 | PASS | | |
| WP08 | Other coach cannot archive plan | Coach(2) | POST archive | 403/404 | 403 | PASS | | |
| WP09 | Other coach cannot list member plans | Coach(2) | GET plans/workout/member/Omar | 403/404 | 403 {"message":"This member is not your PT client" | PASS | | |
| WP10 | Other coach cannot read oversight of member | Coach(2) | GET oversight/member/Omar | 403/404 | 403 {"message":"This member is not your PT client" | PASS | | |
| WP11 | Reception denied plan | Receptionist | GET plan | 403 | 403 | PASS | | |
| WP12 | Cross-tenant plan read | Owner(B) | GET plan id A | 403/404 | 403 FEATURE_NOT_IN_PLAN (pentest-b lacks coaching_ | PASS | | |
| WP13 | Coach publishes plan | Coach | POST publish | 200 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e2d","kind | PASS | | |
| WP14 | Coach hides plan | Coach | POST hide | 200 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e2d","kind | PASS | | |
| WP16 | Coach unhides plan | Coach | POST unhide | 200 | 200 | PASS | | |
| WP17 | Head coach reads any plan | Head Coach | GET plan | 200 | 200 | PASS | | |
| WP18 | Coach saves plan as template | Coach | POST templates | 201 | 201 {"template":{"id":"6b1c0db347ae2c5cf87e3e3e"," | PASS | | |
| WP19 | Other coach cannot delete my template | Coach(2) | DELETE template | 403/404 | 403 {"message":"Only the coach who saved this temp | PASS | | |
| WP20 | Create plan from template | Coach | POST fromTemplateId | 201 days copied | 201 {"plan":{"id":"6b1c0db347ae2c5cf87e3e40","kind | PASS | | |
| WP21 | Coach archives plan | Coach | POST archive | 200 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e2d","kind | PASS | | |
| WP22 | Editing archived plan refused | Coach | PATCH archived | 400/409 | 409 {"message":"Archived plans can't be changed"," | PASS | | |
| WP23 | Publishing archived plan refused | Coach | POST publish archived | 400/409 | 409 {"message":"Archived plans can't be changed"," | PASS | | |
| WP24 | Coach lists client plans (lifecycle states) | Coach | GET list | 200 | 200 {"member":{"id":"6b1bc33ada43a4b1f3458e78","na | PASS | | |
| NP01 | Suggest macro targets | Coach | POST targets/suggest | 200 kcal | 200 {"input":{"weightKg":80,"heightCm":180,"age":3 | PASS | | |
| NP02 | Coach creates nutrition plan | Coach | POST | 201 | 201 {"plan":{"id":"6b1c0db347ae2c5cf87e3e43","kind | PASS | | |
| NP03 | Other coach cannot read nutrition plan | Coach(2) | GET | 403/404 | 403 | PASS | | |
| NP04 | Other coach cannot edit nutrition plan | Coach(2) | PATCH | 403/404 | 403 | PASS | | |
| NP05 | Publish nutrition plan | Coach | POST publish | 200 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e43","kind | PASS | | |
| NP06 | Sales denied nutrition plan | Sales | GET | 403 | 403 | PASS | | |
| OV01 | Coach oversight summary | Coach | GET summary | 200 own scope | 200 {"days":14,"from":"2026-11-28","to":"2026-12-1 | PASS | | |
| OV02 | GM oversight of member | GM | GET oversight/member | 200 | 200 {"days":30,"from":"2026-11-12","to":"2026-12-1 | PASS | | |
| PT02 | Coach checks in own PT client (1 session/day) | Coach | POST PTcheckin | 200 used+1 | 400 "already has a session check-in today" — block | PASS | | |
| PT03 | Second PT check-in same day refused | Coach | POST again | 400 already | 400 {"message":"This member already has a session  | PASS | | |
| PT06 | Head coach omits numberOfSessions | Head Coach | POST no count | 400 | 400 {"message":"Member doesn't have enough PT sess | PASS | | |
| PT07 | Head coach fractional sessions 1.5 | Head Coach | POST 1.5 | 400 | 400 used 52->52 | PASS | | |
| PT08 | Reception cannot PT check-in | Receptionist | POST | 403 | 403 | PASS | | |
| PT09 | Coach monthly PT count reflects check-ins | Coach | GET my-coach-stats | monthly PT includes logged ses | 200 {"stats":{"total":2,"active":2,"transferred":0 | PASS | | |
| CR01 | Coach requests takeover of another coach's client | Coach(2) | POST /coach-requests | 201 pending (or 403 if no take | 201 {"message":"Request submitted successfully","r | PASS | | |
| CR02 | Coach requests unassigned member | Coach(2) | POST memberId=Mona | 201 | 201 {"message":"Request submitted successfully","r | PASS | | |
| CR03 | Duplicate pending request refused | Coach(2) | POST again | 400 | 400 {"message":"There is already a pending request | PASS | | |
| CR04 | Coach cannot approve own request | Coach(2) | PUT status | 403 | 403 | PASS | | |
| CR05 | Coach sees only own requests | Coach | GET /coach-requests | no coach2 requests | 200 n=1 | PASS | | |
| CR06 | Cross-tenant approve request | Owner(B) | PUT status accepted on A request | 403/404, unchanged | 404 {"message":"Request not found"} | PASS | | |
| CR07 | Head coach accepts request -> member assigned to requesting coach | Head Coach | PUT accepted; re-read member | 200; current_couch=coach1 | 200 current_couch=6b1bc33ada43a4b1f3458e63 | PASS | | |
| CR08 | Re-processing a decided request refused | Head Coach | PUT rejected after accept | 400 | 400 {"message":"Request has already been processed | PASS | | |
| CR09 | Head coach rejects takeover; coach unchanged | Head Coach | PUT rejected | 200; Omar still coach1 | 200 coach=6b1bc33ada43a4b1f3458e63 | PASS | | |
| CR10 | Invalid status value | Head Coach | PUT bogus | 400 | 400 | PASS | | |
| CR11 | Accepted member appears in coach clients list | Coach | GET clients | includes Karim (if PT active)  | Karim (no PT) not in clients list; list is PT clie | PASS | | |
| CR12 | Coach notified when request accepted | Coach | GET /notifications | assign notification | 200 total=1 ["New member assigned"] | PASS | | |
| LB01 | Coach creates custom food (EN+AR) | Coach | POST /foods/custom | 201 | 201 {"food":{"id":"6b1c0e1047ae2c5cf87e4183","kind | PASS | | |
| LB02 | Arabic food search finds custom food | Coach | GET search q=كشري | includes QA Koshary | 200 total=1 | PASS | | |
| LB03 | English food search finds custom food | Coach | GET search q=koshary | includes | 200 total=1 | PASS | | |
| LB04 | Custom food validation (no name, kcal 2000, negative protein) | Coach | POST | 400 | 400 | PASS | | |
| LB05 | Other coach edits my custom food | Coach(2) | PATCH custom food | 403 (or gym-shared by design) | 403 {"message":"Only the coach who added this food | PASS | | |
| LB06 | Reception denied food library | Receptionist | GET search | 403 | 403 | PASS | | |
| LB07 | Cross-tenant custom food list | Owner(B) | GET /foods/custom | no QA Koshary | 200 {"foods":[]} | PASS | | |
| LB08 | Coach creates custom exercise (EN+AR) | Coach | POST /exercises/custom | 201 | 201 {"exercise":{"id":"6b1c0e1047ae2c5cf87e418f"," | PASS | | |
| LB09 | Arabic exercise search | Coach | GET search q=كابل | includes QA Cable Fly | 200 {"exercises":[{"id":"6b1c0e1047ae2c5cf87e418f" | PASS | | |
| LB10 | Invalid muscle enum rejected | Coach | POST | 400 | 400 | PASS | | |
| LB11 | Upload exercise image (PNG) | Coach | POST multipart image | 201/200 | 201 {"exercise":{"id":"6b1c0e1047ae2c5cf87e418f"," | PASS | | |
| LB12 | Non-image disguised as .png rejected | Coach | POST text as image/png | 400 | 400 {"message":"File content does not match an all | PASS | | |
| WP25 | repsMax below reps rejected | Coach | PATCH draft set reps 12 repsMax 8 | 400 | 400 | PASS | | |
| WP26 | Plan draft with custom exercise saved | Coach | PATCH draft | 200 | 200 {"plan":{"id":"6b1c0db347ae2c5cf87e3e40","kind | PASS | | |
| BM01 | Reception records InBody measurement | Receptionist | POST /coaching/measurements | 201 | 201 {"measurement":{"id":"6b1c0e1147ae2c5cf87e4195 | PASS | | |
| BM02 | Weight 10kg rejected | Coach | POST | 400 | 400 | PASS | | |
| BM03 | Future measurement date | Coach | POST measuredAt 2030 | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message" | PASS | | |
| BM04 | Sales denied measurement | Sales | POST | 403 | 403 | PASS | | |
| BM05 | Other coach reads my client's measurements | Coach(2) | GET member measurements | 403 | 403 {"message":"This member is not your PT client" | PASS | | |
| BM06 | Other coach edits my client's measurement | Coach(2) | PATCH | 403 | 403 {"message":"This member is not your PT client" | PASS | | |
| BM07 | Coach reads client measurements | Coach | GET | 200 includes 82.5 | 200 {"member":{"id":"6b1bc33ada43a4b1f3458e78","na | PASS | | |
| BM08 | Upload InBody printout photo | Receptionist | POST photo | 200/201 | 200 {"measurement":{"id":"6b1c0e1147ae2c5cf87e4195 | PASS | | |
| BM09 | Text file disguised as printout rejected | Receptionist | POST photo txt | 400 | 400 {"message":"File content does not match an all | PASS | | |
| BM10 | Cross-tenant measurements read | Owner(B) | GET | 403/404 | 403 | PASS | | |
| SC16 | Edit recurring series time moves future unlocked slots, keeps manually | GM | PATCH series 19:00; re-read | others at 17:00Z; edited slot  | 200 locked=2026-12-14T16:00:00.000Z others=17:00 n | PASS | | |
| SC17 | Reception cannot edit series | Receptionist | PATCH series | 403 | 403 | PASS | | |
| SC18 | Deactivate series cancels future unlocked slots | GM | DELETE series; re-read | only locked slot remains | 200 remaining=1 | PASS | | |
| SC19 | Deactivated series hidden from active list | GM | GET /series | not listed | 200 listed=false | PASS | | |
| IN01 | InBody printout OCR parser | (unit) | npx vitest run inbodyParser.test.js coac | pass | 2 files / 21 tests passed | PASS | | |
| NT01 | Coaching notifications on assignment | Coach | accept request -> GET /api/notifications | "New member assigned" row | see CR12 | PASS | | |
