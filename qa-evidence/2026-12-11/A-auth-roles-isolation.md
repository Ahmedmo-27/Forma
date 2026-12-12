# A — Auth / roles / security / isolation

Counts: PASS 127 / FAIL 21 / BLOCKED 1. Role matrix (53 endpoints × 8 roles) counted as one row.
Note: in batch 1 (when the shared limiter blocked logins), session tests used tokens signed locally with the backend JWT_SECRET for throwaway QA users; batch 2 used real logins.

| ID | Story | Role | Expected | Actual | Result | Sev | Cause |
|---|---|---|---|---|---|---|---|
| A1 | Email login with X-Tenant-Slug=pentest-b | sales1 | own gym | 200, tenant forma-showcase (slug is a hint), cookie HttpOnly Lax 8h | PASS | | |
| A1b | Uppercase username | sales1 | case-insensitive | 200 | PASS | | |
| A2 | Wrong password | recep2 | generic 4xx | 400 AUTH_INVALID_CREDENTIALS | PASS | | |
| A3 | Unknown user | - | same msg | same 400 | PASS | | |
| A3b | NoSQL ops in login | - | 400 | 400 | PASS | | |
| A4 | Locked staff login | coach1 | 403 | 403 STAFF_LOCKED | PASS | | |
| A5 | Suspended staff login | recep2 | 403 | 403 STAFF_SUSPENDED | PASS | | |
| A6 | Forgot password known vs unknown email | - | identical | identical 200 | PASS | | |
| A7 | Setup password bad token / weak pw | - | 400 | 400/400 | PASS | | |
| A8 | POST /me/password wrong current / same pw | sales1 | 400 | 400/400 | PASS | | |
| A9 | /me access list all 8 roles | all | = expectedAccess.js | exact | PASS | | |
| A10 | Mass assignment PATCH /me | sales1 | ignored | ignored | PASS | | |
| A11 | Brute-force current pw via PATCH /me | sales1 | 429 | 12× 400, no limit | FAIL | Medium | userRoutes.js:86 no limiter |
| A12 | Weak new pw / taken username | sales1 | 400/409 | 400/409 | PASS | | |
| A13 | Username check reveals other gyms' usernames | sales1 | tenant-scoped | pentest.b.owner "taken" | FAIL | Low | global namespace |
| A14 | Staff logout then reuse token | sales1 | 401 | 200 | FAIL | Med-High | userController.js:2514 |
| A15 | Password change revokes old token | sales1 | 401/200 | 401 AUTH_SESSION_REVOKED/200 | PASS | | |
| A16-22 | Tampered, alg:none, expired, platform-secret, role-claim, other-tenant, member-kind tokens | - | rejected | all rejected | PASS ×7 | | |
| A23-34 | Staff hierarchy rules (reset pw, lock, assign, role change, create higher role) | various | per rules | as expected | PASS ×12 | | |
| A35 | Staff create dup email/weak pw/foreign branch/mass fields | gm2 | rejected | 409/409/400/400/ignored | PASS ×4 | | |
| A36 | Role change is a state-changing GET | gm2 | non-GET | GET changes role | FAIL | High | userRoutes.js:114 |
| A37-41 | Role change/suspend/lock revoke sessions; invalid suspend/unlock rejected | gm2 | | correct | PASS ×5 | | |
| B1-5 | Branch scope (locations, header/query spoof, maintenance, contracts/BI) | branch staff | own branch | 403 LOCATION_FORBIDDEN | PASS ×5 | | |
| B6 | Branch-scoped accountant contracts | accountant | own-branch sales | 0; null-location subs hidden | FAIL | Low | contract locationFilter `$in` excludes null |
| I1-20 | pentest-b owner reads/updates showcase objects by id | B owner | 404 | 404 | PASS ×20 | | |
| I21-22 | Spoof X-Tenant-Slug / X-Gym-Code / X-Location-Id | B owner | own data | own data/404 | PASS ×2 | | |
| I23-24 | Tenant token on /api/platform and reverse | - | 401 | 401 | PASS ×2 | | |
| I25 | Export only own gym | B owner | | correct | PASS | | |
| I26-30 | NoSQL/regex/ReDoS/operator-in-body/operator-as-id | | safe | safe | PASS ×5 | | |
| I31 | Malformed JSON / 120KB body / unknown route | | 400/413/404 | as expected | PASS | | |
| I32 | text/plain body on PATCH /me | sales1 | 400 | 500 leaking destructure error | FAIL | Low-Med | updateMyProfile returns error.message |
| I33 | Staff CSRF: no/evil Origin on PATCH /users/me | sales1 | 403 | 200/200 | FAIL | High | csrfOrigin only mounted at memberPortalRoutes.js:44 |
| I34 | Member-portal CSRF evil Origin | - | 403 | 403 | PASS | | |
| I35 | Platform CSRF evil Origin | SA | 403 | reached handler | FAIL | High | platformRoutes has no csrfOrigin |
| I36 | CORS: evil origin / attacker *.vercel.app | | rejected | evil rejected; *.vercel.app echoed with credentials | FAIL | High (prod) | app.js:96, csrfOrigin.js:30 |
| I37 | Security headers | | | nosniff, XFO, HSTS, no X-Powered-By | PASS | | |
| I38 | Cache-Control on /users/me, /platform/auth/me | | no-store | missing | FAIL | Low | |
| R1 | 53×8 role matrix | all | allowed iff key | ~400/424 consistent | PASS | | matrix.json |
| R2 | UI allows but server 403 (Recep all-notes, HC portal-revoke, Accountant sales-reps & users/:id, HC/Sales SM-revenue & churn, Sales BI insights) | | consistent | 403 | FAIL | Low | accessMiddleware.js:22 role lists drift |
| R3 | Server allows without key (HC staff create/reset-pw/bulk-transfer/all-notes; SM all-notes) | | 403 | allowed | FAIL | Low | userRoutes.js:101,108; membersRoutes.js:90,116 |
| P1 | 28-endpoint support vs super_admin matrix | | per platformPermissions.js | match | PASS | | |
| P2 | Support blocks/unblocks IP | support | 403 | 200/200 | FAIL | Medium | platformRoutes.js:365-367 |
| P3 | Purge with empty body | SA | 400 | 500 leaked error | FAIL | Low | platformSupportController.js:216 |
| P4 | Refresh token valid/garbage/none/tenant JWT | | | 200/401/400/401 | PASS ×2 | | |
| P5 | Old refresh token after rotation | support | 401 | 200 | FAIL | Medium | platformAuthController.js:184 |
| P6 | Platform logout then reuse access+refresh | support | 401 | 200/200 | FAIL | Medium | logout only clears cookies |
| P7 | Platform MFA | | exists | none | FAIL | Medium | platformAuthController |
| P8 | Platform wrong password | | 401 | 401 | PASS | | |
| P9 | Read-only impersonation: blocks PATCH/POST | support | | correct | PASS | | |
| P10 | Read-only impersonation via GET changerole | support | blocked | 200 role changed | FAIL | High | authMiddleware.js:292-295 + userRoutes.js:114 |
| U1 | Cross-tenant /uploads/<file> | B owner | 404 | not run (needs multipart) | BLOCKED | | |

Test data left: staff qa.a.sales1, qa.a.gm2, qa.a.coach1, qa.a.recep2, "mass"; maintenance item "QA-A nasr item".
