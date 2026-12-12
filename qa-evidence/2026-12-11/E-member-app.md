# E — Member app & portal (final, after rerun)

Counts: 80 stories — PASS 77 / FAIL 3 / BLOCKED 0.

| ID | Story | Actual (short) | Result | Sev |
|---|---|---|---|---|
| E01 | Coach cannot issue member app account | 403 {"message":"User role Coach is not authorized to access this route","feature":"m | PASS |  |
| E02 | Accountant cannot issue member app account | 403 | PASS |  |
| E03 | Other gym owner cannot issue account for showcase member by _id | 404 {"message":"Member not found"} | PASS |  |
| E04 | Owner issues app account for active member (send:false) | 201 username=forma-showcase.9001 sent=false pwParsed=true | PASS |  |
| E05 | Reception issues app account for guest (guests on) | 201 username=forma-showcase.g9003 | PASS |  |
| E06 | GM issues accounts for frozen/expired/active members | nour/hana/omar usernames forma-showcase.9004,forma-showcase.9005,forma-showcase.9006 | PASS |  |
| E07 | Portal access status reflects issued account | 200 hasAccess=true issuedAt=true keys=eligible,guest,guestsAllowed,username,hasAccess,issuedAt… | PASS |  |
| E10 | No token on /me | 401 AUTH_MEMBER_NO_TOKEN | PASS |  |
| E11 | Garbage bearer on /me | 401 AUTH_MEMBER_SESSION_INVALID | PASS |  |
| E12 | Staff JWT used as member bearer | 401 AUTH_MEMBER_SESSION_INVALID | PASS |  |
| E13 | Staff session cookie on member route | 401 | PASS |  |
| E14 | Logout with foreign Origin and no cookie | 200 | PASS |  |
| E15 | Logout clears member cookie | 200 cookie=forma_member=; Path=/; Expires=Thu, 01 Jan 1970 00 | PASS |  |
| E20 | Reception lists open app orders | 200 n=0 | PASS |  |
| E21 | Reception lists closed app orders | 200 | PASS |  |
| E22 | Reception lists app bookings | 200 {"bookings":[]} | PASS |  |
| E23 | Reception lists app requests | 200 {"requests":[]} | PASS |  |
| E24 | Coach denied app inbox | 403 | PASS |  |
| E25 | Verify non-existent order | 409 ORDER_NOT_AWAITING_VERIFICATION | PASS |  |
| E26 | Reject with malformed id / too-short reason | 404 ORDER_NOT_FOUND | PASS |  |
| E27 | Cancel non-existent order | 409 ORDER_NOT_OPEN | PASS |  |
| E28 | Proof of non-existent order | 404 | PASS |  |
| E29 | Reception cannot refund card order | 403 | PASS |  |
| E30 | Review non-existent request | 409 REQUEST_NOT_PENDING | PASS |  |
| E31 | Gym without mobile_app feature cannot use app inbox | 403 FEATURE_NOT_IN_PLAN | PASS |  |
| E32 | GM views push history | 200 {"notifications":[],"pagination":{"page":1,"limit":20,"total":0,"totalPages":1,"hasNextPag… | PASS |  |
| E33 | Send push with empty title | 400 VALIDATION_ERROR Write a title and a message. | PASS |  |
| E34 | Send push to unknown audience | 400 VALIDATION_ERROR Choose who gets the notification. | PASS |  |
| E35 | Send push with over-long title | 400 VALIDATION_ERROR Keep the title under 65 characters. | PASS |  |
| E36 | Get non-existent push | 404 | PASS |  |
| E37 | Get push with malformed id | 400 | PASS |  |
| E38 | Reception cannot send push | 403 | PASS |  |
| E39 | Gym without app_notifications feature | 403 | PASS |  |
| E40 | Reception cannot turn off member app account | 403 | PASS |  |
| E41 | Other gym reads portal-access status by _id | 404 | PASS |  |
| E42 | Other gym turns off showcase account by _id | 404 | PASS |  |
| E43 | Portal status for unknown member | 404 | PASS |  |
| E44 | Send push when no member has a registered phone | 409 NO_RECIPIENTS No one in this group has the app on their phone yet. | PASS |  |
| E50 | flutter analyze (no-pub) | 3 info (unintended_html_in_doc_comment, test/walkthrough_capture_test.dart:22), exit 1 | FAIL | Low |
| E51 | flutter test (no-pub) | +203 passed, ~16 skipped, "All tests passed!", exit 0 | PASS |  |
| E52 | Dart endpoints exist in backend | all 30 member-portal + 9 coaching paths/methods exist; upload fields proof/file match multer | PASS |  |
| E53 | Dart model fields match backend JSON | me/config/attendance/catalog/schedule/drop-ins/bookings/orders/requests/coaching/today/plans/h… | PASS |  |
| E54 | Error codes the app reacts to are emitted by backend | MOBILE_APP_NOT_ENABLED, APP_MODULE_DISABLED, MEMBERS_ONLY, GUEST_ACCESS_DISABLED, AUTH_* all e… | PASS |  |
| E55 | Class waitlist from the app (join full class, status in schedule, lea… | join 201 ; sched status=WAITING pos=1; dup 409 ALREADY_WAITLISTED; open 409 SLOTS_AVAILABLE; l… | PASS |  |
| E60 | Member login (mobile) returns bearer token, appConfig, mustChangePass… | 200 token=true viewer=member mustChange=true modules={"catalog":true,"booking":true,"purchases… | PASS |  |
| E61 | GET /me profile, currentSubscription, checkInCode | 200 checkInCode=9001 status=active current=Showcase Monthly/active subs=1 | PASS |  |
| E62 | GET /config member vs guest | 200/200 viewer=member/guest guestCheckIn=null payModes=["at_gym","instapay"] | PASS |  |
| E63 | GET /attendance paging and bounds | 200 items=1 total=1; clamp 200 page=1 limit=100 | PASS |  |
| E64 | Catalog packages (list + paged), schedule, drop-ins | pkgs 200 n=9; paged 200 n=1 hasMore=true cats=true; sched 200 slots=13 names=QA Yoga E,QA Yoga… | PASS |  |
| E65a | Order package pay-at-desk; idempotent replay; second open order refus… | 201 pending_payment 1800 AO-396Q3 exp 2026-12-13T14:54:19.287Z; replay 200 same=true; dup 409 … | PASS |  |
| E65b | Order validation: unknown package, card mode off, drop-in kind | 404 PACKAGE_NOT_FOUND; 409 PAYMENT_MODE_UNAVAILABLE; 400 INVALID_ORDER | PASS |  |
| E66a | InstaPay order and screenshot upload | 201 pending_payment exp 2026-12-12T14:54:19.468Z; none 400 PROOF_REQUIRED; txt 400 {"message":… | PASS |  |
| E66b | Member re-uploads, staff approves; double approve refused | reupload 200 awaiting_verification; approve 200 paid; again 409 ORDER_NOT_AWAITING_VERIFICATIO… | PASS |  |
| E66c | Reception adds the paid package with appOrderId; order fulfilled; sub… | assign 200; order fulfilled; subs=2 Showcase Monthly/upcoming,Showcase Monthly/active | PASS |  |
| E67 | Staff views screenshot, rejects with reason; member sees reason and n… | proof 200 binary; short 400 REASON_REQUIRED; reject 200; member pending_payment reason=Amount … | PASS |  |
| E68a | Member cancels own pay-at-desk order; proof on at-desk order refused;… | proof 409 PROOF_NOT_NEEDED; cancel 200 cancelled; again 409 ORDER_NOT_OPEN | PASS |  |
| E68b | Staff cancels a member app order; member sees it | 200; member cancelled | PASS |  |
| E69a | Booking: book last seat, second person gets SLOT_FULL, same member do… | 201 status=reserved coveredBy=drop_in order=at_gym/150; Y 409 SLOT_FULL; K again 409 ALREADY_B… | PASS |  |
| E69b | Booking: past class, beyond window, bad id, class with no drop-in, un… | past 409 SLOT_STARTED; far 409 OUTSIDE_BOOKING_WINDOW; bad 404 SLOT_NOT_FOUND; nodrop 409 NOT_… | PASS |  |
| E69c | Cancel inside cut-off (class in ~1h, cutoff 2h) | 201 then 409 TOO_LATE_TO_CANCEL | PASS |  |
| E69d | Max 3 upcoming bookings | cap5 201; d4 409 BOOKING_LIMIT | PASS |  |
| E69e | Cancel booking frees seat and cancels its drop-in order | 200 status=cancelled; seatsLeft=5; order=cancelled | PASS |  |
| E70 | Guest books a class (drop-in at desk) | 201 reserved/drop_in/150 | PASS |  |
| E71a | Freeze request validation and duplicate | 400 INVALID_START; 409 FREEZE_LIMIT; 400 INVALID_DAYS; 201 pending; 409 REQUEST_ALREADY_PENDIN… | PASS |  |
| E71b | PT request, staff deny; freeze approve applies freeze | 400 DETAILS_REQUIRED; 201; guest 403 MEMBERS_ONLY; deny 200 -> denied/No coach free; approve 2… | PASS |  |
| E72 | Change password | 400 AUTH_INVALID_CREDENTIALS; 400 Password must be at least 8 characters; 400; 200 token=true;… | PASS |  |
| E73 | Logout ends the mobile session | logout 200; /me after 200 | FAIL | Medium |
| E74 | Push device register (fake FID) / remove | 400; 400; 200 devices=1; web 403 APP_ONLY; guest remove 200 devices=1; own remove 200 devices=0 | PASS |  |
| E75 | Member coaching: today/plans/history/measurements; log; delete own vs… | today 200 wAvail=false nAvail=false; plans 200; history 200; list 200; create 201 id=true; bad… | PASS |  |
| E76a | Guest restrictions: requests and coaching are members-only; guest can… | GET /requests 403 MEMBERS_ONLY; POST /requests 403 MEMBERS_ONLY; GET /coaching/today 403 MEMBE… | PASS |  |
| E76b | Owner turns guests and booking off: guest session ends, module routes… | patch 200; guest 403 GUEST_ACCESS_DISABLED; bookings 403 APP_MODULE_DISABLED; config booking=f… | PASS |  |
| E77a | Frozen member (Omar, frozen via app request approved today) restricti… | login 200; approve 200; me status=frozen freeze={"startDate":"2026-12-10T22:00:00.000Z","endDa… | FAIL | Low |
| E77b | Frozen / expired members: profile, freeze request, renewal order | Nour me 200 status=expired freeze=null canFreeze=false req 409 FREEZE_NOT_AVAILABLE; order 201… | PASS |  |
| E77c | Expired members (Hana, Nour - Nour seed was expired, not frozen, at r… | Nour 201 reserved/drop_in; Hana 201 reserved/drop_in | PASS |  |
| E78a | Guest cancels another member's booking by id | 404 BOOKING_NOT_FOUND | PASS |  |
| E78b | Guest reads / cancels another member's order by id | GET 404 ORDER_NOT_FOUND; cancel 409 ORDER_NOT_OPEN | PASS |  |
| E78c | Other-gym isolation | me 200 gym=forma-showcase member=Karim Hassan; order 404 ORDER_NOT_FOUND; login 401 AUTH_INVAL… | PASS |  |
| E79 | Web (no X-Forma-Client) session: /me works, app modules 403 APP_ONLY | me 200; catalog 403 APP_ONLY | PASS |  |
| E80 | Staff turns off a member app account: session ends, login refused | 200; me 401 AUTH_MEMBER_SESSION_INVALID; login 401 AUTH_INVALID_CREDENTIALS | PASS |  |
| E81 | Member deletes own app account | 400 AUTH_INVALID_CREDENTIALS; 200; me 401; staff 200 hasAccess=false | PASS |  |
