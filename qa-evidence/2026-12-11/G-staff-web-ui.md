# G — Staff web UI & platform console

Counts: 44 stories — PASS 33 / FAIL 11 / BLOCKED 1 (partial).

Static: lint PASS (0 errors, 62 warnings: 32 react-refresh, ~30 RTL physical styles); vite build PASS (chunks >500 kB: HeroGymAccent 930, index 625, PlatformRoutes 589, axios 563, QrCheckInCamera 384 kB); frontend vitest PASS 31 files / 261 tests.

| ID | Story | Role | Result | Sev | Note / cause |
|---|---|---|---|---|---|
| G1 | UI login, tenant from account | owner | PASS | | |
| G2 | Dashboard KPIs match API | owner | PASS | | |
| G3 | Dashboard Total Members capped at 500 | owner | FAIL | Medium | OwnerDashboard.jsx:119,245 uses members.length; backend caps limit 500 (memberController.js:749) |
| G4 | Team overview vs Teams page counts differ | owner | FAIL | Low | OwnerDashboard.jsx:143 |
| G5 | "N contracts today" (createdAt) vs revenue today (startDate) | owner | FAIL | Low | AccountantDashboard.jsx:103-104 |
| G6-G9 | Members filters, search, XSS-name escaping, profile | owner | PASS | | |
| G10 | Profile ID labels inconsistent | owner | FAIL | Low | MemberProfile |
| G11 | Invalid member URL → navigate(-1) to unrelated page | owner | FAIL | Low-Med | MemberProfile.jsx:115,130 |
| G12-G17 | 404 page, add-person validation, create, sell package, mobile Arabic check-in | owner | PASS | | |
| G18 | Check-in "This month" always "—" | owner | FAIL | Low | CheckIn.jsx |
| G19-G24 | Tasks, sales, contracts, packages, schedule, coaching, settings, staff, app notifications/inbox, reports all render | owner | PASS | | exercise library empty (not seeded) |
| G25 | 429 shows "could not load your gym's plan, check connection"; UI locked | owner | FAIL | Medium | FeatureGate.jsx:108-118; rateLimitKey.js keys on stale cookie; ~38 API calls per dashboard load, /tenant/me ×3 |
| G26-G27 | Arabic RTL, 375px no overflow | owner | PASS | | |
| G28 | Drawer at 1024×768: nav links hidden under footer | owner | FAIL | Medium | Layout.jsx |
| G29 | Escape doesn't close drawer | owner | FAIL | Low | Layout.jsx |
| G30-G31 | Logout; unauth deep link → /login | | PASS | | |
| G32 | Reception lands on /members not /checkin | reception | FAIL | Low | routeAccess.js |
| G33-G34 | Reception nav; blocked from owner/settings/reports/etc | reception | PASS | | |
| G35 | Reception opens /tasks, /tasks/assign, /sales/packages (create/edit/delete); backend 403s | reception | FAIL | High | routeAccess.js:36-44 ignores route roles when keys present; tenantGuards.js:19,20,35,41 |
| G36-G38 | Reception allowed pages; coach nav and blocks | | PASS | | |
| G39 | Coach opens /sales/requests (false empty state over 403), /sales/packages | coach | FAIL | High | same as G35 |
| G40-G41 | Platform login guard, dashboard | fouda | PASS | | |
| G42 | Platform page title stuck on "Sign In · Forma" | fouda | FAIL | Low | platform LoginPage.jsx:18 |
| G43 | Platform tenants/plans/types render | fouda | PASS | | |
| G44 | Other platform pages, /platform/xyz | fouda | BLOCKED (partial) | | code redirects * → /platform/dashboard (PlatformRoutes.jsx:91) |

Data created: guest "QAG UI Member" S9070, sold Showcase Monthly, 1 check-in.
