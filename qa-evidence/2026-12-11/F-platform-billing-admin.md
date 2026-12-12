# F — Platform console / SaaS billing / tenant admin

Counts: PASS 97 / FAIL 36 / BLOCKED 0 (rows group several checks). Scripts p1–p18.js.

## Re-test of Nov 2026 QA_REPORT
| ID | Status | Note |
|---|---|---|
| F01 onboarding 500 | FIXED | 201 + invite |
| F02 MFA not enforced | STILL FAILING | MFA removed entirely; password alone = super-admin session |
| F03 operator create 500 | FIXED | |
| F04 USD+EGP summed | FIXED | EGP everywhere |
| F05 expiring-trials card | FIXED (source only) | DashboardPage.jsx:468 |
| F06 plan change cached | FIXED | no-store |
| F07 /platform/plans loop | FIXED (source only) | PlatformRoutes.jsx:89,91 |
| F08 guest check-in via API | FIXED | 400 |
| F09 live gym over cap | N/A here | Atlas data not in QA DB |
| F10 prices/checkout | STILL FAILING | price catalog empty; no tenant checkout |
| F11 coupons unredeemable | STILL FAILING | no redeem route |
| F12 invalid id → 500 | STILL FAILING | ~12 endpoints |
| F13 maintenance mode | FIXED | 503 for gyms |
| F14 cacheable responses | FIXED | |
| F15 fair-use caps | FIXED | |

## Stories
| ID | Story | Result | Sev | Cause / note |
|---|---|---|---|---|
| P01 | Platform reads (me, tenants, plans, features, ledger, invoices, payments, overview, audit, users, trials, SIR, health) | PASS | | |
| P02 | Support blocked from users/ledger/coupons | PASS | | |
| P03-05 | Onboard gym 3m, 14-day trial, academy 6m | PASS | | |
| P06 | Onboard with legacy planKey basic/gold/platinum → 400 type not found | FAIL | Low | platformTenantController.js:389 |
| P07 | Lifetime onboarding rejected | PASS | | |
| P08 | Onboard validation errors | PASS | | |
| P09 | Owner email "not-an-email" accepted, gym created | FAIL | Medium | createTenantSchema not mounted |
| P10 | tags as object / numeric slug → 500 raw | FAIL | Medium | :368, :600 |
| P11 | Support onboards → 403 | PASS | | |
| P12 | Invite set-password flow (weak/ok/reuse) | PASS | | |
| P13 | Owner login after invite; tenant cookie on platform 401 | PASS | | |
| P14 | Lifecycle without reason → 400 | PASS | | |
| P15 | change_plan on type-based gym: 200, nothing changes | FAIL | Medium | :716-728; entitlementLoader.js:16 |
| P16 | Lifecycle bad tenant id → 500 | FAIL | Medium | F12 |
| P17 | Suspend locks gym immediately | PASS | | |
| P18 | Suspended gym billing prices → 403 "expired" | FAIL | Low | authMiddleware message |
| P19 | Suspend twice → 200, email resent | FAIL | Low | no state check |
| P20 | Reactivate | PASS | | |
| P21 | Past due: reads ok, writes blocked | PASS | | |
| P22 | extend_trial turns active paying gym into trial | FAIL | Medium | :703-713 |
| P23 | change_cycle to lifetime rejected | PASS | | |
| P24 | maxStaff override shows in /me | PASS | | |
| P25 | maxStaff -5 accepted | FAIL | Low | no bounds |
| P26-28 | Member/staff/branch limits enforced | PASS | | |
| P29 | Create staff of each role; Owner rejected | PASS | | |
| P30 | Staff without mobile → 400 though schema optional | FAIL | Low | schemas.js:604 |
| P31 | Staff dup/bad email/bad role | PASS | | |
| P32 | Staff email used at another gym → wrong code | FAIL | Medium | userController.js:1097 lazy query in runAsPlatform |
| P33 | Staff identity request always 404 | FAIL | High | staffIdentityRequestController.js:73-76 lazy query |
| P34 | SIR bad id → 500 | FAIL | Low | F12 |
| P35-37 | Reset pw, lock/unlock, suspend/unsuspend staff | PASS | | |
| P38 | Role change over GET | FAIL | Medium | userRoutes.js:114 (dup of A36) |
| P39 | Change role to Owner / self-demote / self-lock rejected | PASS | | |
| P40 | Act on other gym's user → 404 | PASS | | |
| P41 | Role denials | PASS | | |
| P42 | Location create/patch validation | PASS | | |
| P43 | Location patch bad id → 500 | FAIL | Low | F12 |
| P44-45 | Operator create validations; support can't create SA | PASS | | |
| P46 | Operator update bad role/bad id → 500 | FAIL | Medium | platformUserController.js:108-160 |
| P47 | Revoke sessions, delete operator | PASS | | |
| P48 | Audit trail rows + filters | PASS | | |
| P49 | Coupon create/dup/negative | PASS | | |
| P50 | Coupon 150% discount accepted | FAIL | Medium | createCoupon |
| P51 | Coupon created already expired | FAIL | Low | |
| P52 | Coupon PATCH redeemedCount ignored | PASS | | |
| P53 | Redeem coupon — no route | FAIL | High | F11 |
| P54 | Price create with planKey needs planId | FAIL | Low | platformPlanController.js:498 |
| P55 | New plan key | PASS | | |
| P56 | Support denied feature create/suspend/RW impersonation/maintenance | PASS | | |
| P57 | Manual payment bad tenant id → 500 | FAIL | Low | F12 |
| P58 | Confirm payment flows; gym activated, invoice issued | PASS | | |
| P59 | Reject a confirmed payment → 200; gym stays active, invoice stays issued | FAIL | High | platformBillingController.js:516-519 |
| P60 | Invoice list/HTML (buyer name/email empty) | PASS | | |
| P61-62 | Refund 99,999 to never-paid gym / refund -500 → 200, in ledger | FAIL | High | platformBillingController.js:586-632 |
| P63 | Refund "abc" → 500 | FAIL | Low | |
| P64 | Manual grant with type key → Plan not found | FAIL | Medium | issueManualGrant |
| P65 | MRR excludes gym/academy tenants | FAIL | Medium | analytics snapshot |
| P66-67 | Currency, health, at-risk, cost insights, ledger CSV | PASS | | |
| P68 | Maintenance on/off (verified OFF) | PASS | | |
| P69 | Feature removed by override blocked | PASS | | |
| P70 | Feature-trial request validation | PASS | | |
| P71 | Approved trial not shown in /me | FAIL | Medium | tenantController getMyTenant |
| P72 | Feature trial bad id → 500 | FAIL | Low | F12 |
| P73 | Pilot rollout hide/restore | PASS | | |
| P74 | Read-only impersonation blocks every non-GET write | PASS | | |
| P75 | PATCH /tenant/me can't set status/overrides | PASS | | |
| P76 | Palette value `red;}</style><script>` stored | FAIL | Medium | schemas.js:979 no colour validation |
| P77-78 | Logo upload limits, malicious SVG/php/html/../ neutralized | PASS | | |
| P79 | Reception uploads logo → 403 | PASS | | |
| P80 | /media path traversal → 404 | PASS | | |
| P81 | Webhooks unknown/unsigned/forged rejected | PASS | | |
| P82 | Public signup when unpublished → 403 | PASS | | |
| P83 | Public signup with schema defaults → 400 periodMonths | FAIL | Medium | publicSignupSchema default intervalCount 1 |
| P84 | Public signup happy path / dups | PASS | | |
| P85 | Public signup returns invite URL to anonymous caller (email takeover) | FAIL | Medium | publicController.js:408/495 |
| P86 | Public signup picks own 90-day trial | FAIL | Low | |
| P87 | Migration template/analyze/limits/denials | PASS | | |
| P88 | Migration CSV starting with `=` → 500 | FAIL | Low | migrationController |
| P89 | Migration draft bad id → 500 | FAIL | Low | F12 |
| P90 | Cancel blocks gym session | PASS | | |
| P91 | Reactivate cancelled gym → still soft-deleted, purge date set, hidden from lists/analytics, 404 on rename/billing | FAIL | High | platformTenantController.js:~670 |
| P92 | Tenant list limit 5000 accepted | FAIL | Low | pagination maxLimit |

State left in QA DB: two bad refunds in ledger; gym3 raised limits; academy tenant active+soft-deleted; coupons QAF*, operator qa+f-billing, tenants qaf-*. Maintenance OFF, rollouts restored.
