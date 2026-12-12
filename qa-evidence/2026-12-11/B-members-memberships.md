# B — Members & membership lifecycle

Counts: PASS 91 / FAIL 43 / BLOCKED 1 (one row = one count; grouped rows count once). Logs r1–r10.json, scripts p1–p10.js. Paths under Backend/src/.

| ID | Story | Role | Expected | Actual | Result | Sev | Cause |
|---|---|---|---|---|---|---|---|
| M1 | Create guest, min fields | reception | 201 guest | 201 | PASS | | |
| M2/b/c | Duplicate phone (plain, spaces, +2) | reception | 409 | 409 | PASS | | |
| M3-5b | Empty name, no/short/letters phone | reception | 400 | 400 | PASS | | |
| M6 | Arabic name | reception | 201 searchable | OK | PASS | | |
| M7 | nationalId on create | reception | stored | null | FAIL | Medium | memberController.js:531-598 |
| M8 | Duplicate nationalId | reception | 409/warn | 201 | FAIL | Low | as M7 |
| M9 | Staff-phone coexistence | reception | allowed | no staff phone in seed | BLOCKED | | |
| M10-12,M17 | Bad gender/source/long name/systemId | reception | 400 | 400 | PASS | | |
| M13 | HTML in name | reception | text | stored raw, React escapes | PASS | | |
| M14 | Invalid birthdate | reception | 400 | 500 | FAIL | Low | schemas.js:181 |
| M15 | Birthdate 2099 | reception | 400 | 201 | FAIL | Low | schemas.js:181 |
| M16 | Manual systemId taken | reception | 409 | 409 | PASS | | |
| M18/19 | Coach/accountant create member | | 403 | 403 | PASS | | |
| M20 | Sales creates guest | sales | self-assigned | OK | PASS | | |
| M21 | Create member with packageId bypasses approval | reception | refused/approval | 201 active, paid 1800, method null | FAIL | High | memberController.js:600-628 |
| M22 | Same phone other tenant | ownerB | 201 | 201 | PASS | | |
| M23 | "new / existing" phone string | reception | 409 | 201 | FAIL | Medium | findPhoneConflict normaliser |
| S1-S5b | Search name/case/Arabic/phone/id | reception | found | found | PASS | | |
| S4 | Search by barcode | reception | found | 0 rows | FAIL | Medium | utils/memberFilters.js |
| S6,S15 | Regex/operator injection | reception | safe | safe | PASS | | |
| S7-11 | Status & expiring filters | reception | correct | correct | PASS | | |
| S12-14 | Pagination edges | reception | clamped | clamped (cap 5000) | PASS | | |
| S16-18 | /all; coach own; sales book scoping | | scoped | scoped | PASS | | |
| S19/20 | Cross-tenant read/search | ownerB | isolated | isolated | PASS | | |
| S21-24 | Profile by missing/garbage/S-id/barcode | reception | 404/400/found | OK | PASS | | |
| U1-7 | Reception full edit | reception | 403 | 403 | PASS | | |
| U6 | Mass-assign status | reception | ignored | ignored | PASS | | |
| U8 | Cross-tenant update | ownerB | 404 | 404 | PASS | | |
| U9 | Owner edits name only → gender/birthdate/source wiped | owner | kept | nulled | FAIL | Med-High | memberController.js:4994-4996 |
| U10-12 | Phone conflict/change/reuse | owner | OK | OK | PASS | | |
| U13 | Invalid birthdate on update | owner | 400 | 500 | FAIL | Low | schemas.js:197 |
| U14/15 | Name+gender edit by reception/coach | | allowed | 200 | PASS | | |
| N1-7 | Notes & alerts | | correct | correct | PASS | | |
| B1-12 | Block/suspend/unblock state machine | | correct | correct | PASS | | |
| PH1-9 | Photo upload sizes/types/delete/roles/tenant | | correct | correct | PASS | | |
| D1 | Delete/archive member | owner | endpoint | none | FAIL | Low | feature gap |
| PK1-3 | Create packages (branch, all, sessions) | gm | 201 | 201 | PASS | | |
| PK4-10 | Package validation | gm | 400 | 400 | PASS | | |
| PK11 | Duplicate package name | gm | judgment | 201 | PASS | | |
| PK12/13 | Reception/coach create sellable 1 EGP package | | restricted | 201 | FAIL | Low | packageRoutes.js PACKAGE_CREATE_ROLES |
| PK14-25 | Roles, tenant, patch, scoping, deactivate | | correct | correct | PASS | | |
| PK20 | Patch invalid id | gm | 400 | 500 | FAIL | Low | packageController.js |
| PK24 | Edit price of sold package | gm | snapshot kept | kept | PASS | | |
| SA guards | Sale guards (10) | | refused | refused | PASS | | |
| SA5 | Sell 1200 package at 99999 | gm | 400 | 200, contract net 99999 | FAIL | High | memberController.js:2780 |
| SA6-23 | Cash, visa+discount, installments, override, renewals, accountant sale | | correct | correct | PASS | | |
| SA8 | Deposit sale without initialPaidAt | gm | 200 | 400 "Cannot access 'now' before initialization" | FAIL | High | memberController.js:2757 vs :2847 |
| SA8b | Deposit sale with date | gm | pending | pending, balance 700 | PASS | | |
| SA11 | Jan 31 + 1 month | gm | Feb 28 | Mar 3 | FAIL | Medium | utils/packageDuration.js:31-36 |
| SA12 | Imported past-dated sub | gm | expired | active | FAIL | Medium | enrolPackage.js startsNowOrPast |
| SA14 | Invalid startDate | gm | 400 | 500 | FAIL | Low | subscriptionUtils.js |
| SA19/26 | Upgrade leaves both subs active | gm | old closed | both active | FAIL | Low | subscriptionUtils.js:234 |
| SA22 | Sell Nasr-only package at Main | gm | refuse/warn | 200 | FAIL | Low | memberController.js:2656 |
| SA-terms | Sale omits freeze/invitation terms → exception package | gm | defaults | 0 | FAIL | Medium | memberController.js:2737-2739 |
| RC1 | Two concurrent sales | gm+acc | one refused | two identical subs | FAIL | Med-High | memberController.js:2885 |
| FZ0-6 | Freeze roles/state/limit/dates/future | | correct | correct | PASS | | |
| FZ7 | Overlapping second freeze | reception | 400 | 200 double debit | FAIL | Medium | utils/memberFreeze.js:37-79 |
| FZ8 | Freeze fully in past | reception | 400 | 200, days debited | FAIL | Medium | memberFreeze.js:60-66 |
| FZ9 | Freeze before package start | reception | 400 | 200, 4 days debited | FAIL | Medium | memberFreeze.js |
| RC2 | Concurrent freezes | | one refused | 200/400 | PASS | | |
| CI1 | Frozen member checks in → freeze ends early | reception | | ended | PASS | | |
| CI (22 rows) | Check-in by id/barcode/M-id; guest/expired/blocked/suspended/deposit/branch/role/type/tenant; counts | | correct | correct | PASS | | |
| CI16 | Nasr-only package at Nasr desk | owner | 201 | 201 | PASS | | |
| CI3 | Repeat gym check-in same day (unlimited) | reception | flag/refuse | 4 recorded | FAIL | Low | memberController.js:1457 |
| CI25 | 3-session package scanned 4× in one day | reception | 1/day | all 3 used, expired | FAIL | Med-High | memberController.js:1614-1642 |
| CI9 | Seed barcode MBR-9001 lookup | reception | found | 404 | FAIL | Low | utils/memberLookup.js:27 |
| CI17 | Single-branch user, no locationId | reception | default branch | 400 | FAIL | Low | memberController.js:1151-1160 |
| CI19 | Package with future start | reception | "starts on X" | "guest without package" | FAIL | Low | memberController.js:1592 |
| CI20b | Member frozen by past freeze checks in | reception | days restored | lost | FAIL | Medium | see FZ8 |
| CI29 | systemId equal to another's memberId | reception | refuse | allowed, ambiguous | FAIL | Medium | memberLookup.js:44-46 |
| RF/CA (11) | Refund/cancel guards, partial/full, check-in after | | correct | correct | PASS | | |
| RF8 | Refund using S-id | accountant | 404/works | 500 | FAIL | Low | memberController.js:4316 |
| RF11 | Refund with active + queued sub → queued refunded, end<start | accountant | current | queued | FAIL | Medium | memberController.js:4331 |
| RF12 | Concurrent refunds | accountant | 409 | 200/500 (no double refund) | FAIL | Low | version conflict unmapped |
| TR1-8 | Transfer guards/happy paths | gm | correct | correct | PASS | | |
| TR9 | Transfer deposit-pending package → recipient active paid 0, checks in; 700 balance stranded | gm | refused | allowed | FAIL | High | memberController.js:4601-4612, 4682 |
| DP0-5 | Deposit settle lifecycle | accountant | correct | correct | PASS | | |
| DP2 | Settle 5000 on 700 balance | accountant | 400 | 200; ledger row 5000 | FAIL | Medium | memberController.js:5089 |
| DP6/IN3 | Pay on settled plan / installment #9 | accountant | 400 | 200, no ledger row | FAIL | Low | memberController.js:5089 |
| IN1-5 | Installments | | correct | correct | PASS | | |
| US1 | Edit pricePaid → plan total stale | gm | consistent | stale | FAIL | Medium | memberController.js:3156 |
| US2-RV2 | Edit sub / review | | correct | correct | PASS | | |
| US5 | Edit after accepted review | gm | locked | 200 | FAIL | Low | judgment |
| EX1-5 | Package exception request/approve/race | | correct | correct | PASS | | |
| ACC | Main accountant sees 18/58 contracts, 0/2 exceptions, but can approve by id | accountant | gym-wide | partial | FAIL | Medium | location filter hides null branch stamp |
| CF | Refunded sub shows cancelled=false on contract row | owner | true | false | FAIL | Low | contracts mapping |
| DI1-9 | Drop-ins | | correct | correct | PASS | | |
| DI3/4 | Negative/1e9 amount, bogus method | reception | 400 | accepted | FAIL | Low | utils/dropInPricing.js:5 |
| DI6 | Drop-in at unauthorized branch | reception | 403 | 201 | FAIL | Medium | dropInController.js:209 |
| EXP1-4 | Export roles/format | | correct | correct | PASS | | |
| IM1-5 | CSV import | gm | correct | correct | PASS | | |
