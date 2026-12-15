# Forma Bot: implementation plan

Status: **Phases 1, 2 and 5 built; phases 3 and 4 not started** · 2026-12-15

Staff type or tap a question in the dashboard. The bot either **takes them to the right page** ("I need to add a
member") or **answers with the gym's own numbers** ("how much did we sell this month?"). It works in English, Egyptian
Arabic and Franco-Arabic. Questions off its list go to an AI model (Phase 5).

Question list: `FORMA_BOT_QUESTIONS.md` (currently in the parent folder, outside this repo; move it into `docs/`).

Scope: the staff dashboard. The member mobile app and member portal are not covered.

---

## 1. The main idea

Forma already has most of the navigation helper. The Guides dialog behind the **?** button holds 85 walkthroughs
(227 steps). Each one moves between pages and highlights the real buttons, filtered by role, access and plan features.

What's missing is a way to *ask* for one. The dialog's search only finds exact text:

| Typed in Guides search today | Result |
|---|---|
| "add a member", "new member", "عضو جديد" | nothing |
| "I need to add a member" | nothing |
| "ezay a3mel refund" | nothing |
| "freeze a member" | Freeze a membership ✓ |

So the bot is a thin layer over what exists:

| The bot needs | Already in the code |
|---|---|
| "Show me" | `startTutorial(id)` in `tutorials/walkthrough-context.jsx` |
| Which guides this person may see | `sectionsForUser()` / `visibleSteps()` in `tutorials/tutorial-data.js` |
| "Open page" only if allowed | `canSeeRoute()` in `lib/canSeeRoute.js` |
| The numbers | existing REST endpoints, which already enforce role, plan feature and branch |
| Arabic text | `t()` and the `i18n/ar/` dictionaries |

**Change from the earlier chat:** that design put the catalog on the backend and left typing out of version 1. This
plan keeps the catalog in the frontend, because the existing endpoints already enforce every permission. The catalog
only repeats each endpoint's role and access key so it can hide questions the person can't use, and a test keeps the two
in step. It also includes typing from the start, because "I need to add a member" is a
typed request. The mobile app couldn't reuse a frontend catalog; move it to the backend if that is ever needed.

---

## 2. What the user sees

The **?** button in the top bar opens the bot panel. "Browse all guides" inside it opens today's dialog.

```
┌ Forma Bot ─────────────────────────┐
│ [How are sales?] [Expiring soon]   │  chips for this role
│                                    │
│ > I need to add a member           │
│                                    │
│ Add a member                       │
│ Members → + Add Person             │
│ [Open page]  [Show me]             │
│                                    │
│ [ Ask or search…                 ] │
│ Browse all guides                  │
└────────────────────────────────────┘
```

- **Open page** goes straight there.
- **Show me** closes the panel and starts the walkthrough.
- **Not sure which one?** The bot lists up to three choices under "Did you mean". It never guesses.
- **Not allowed or not in the plan?** The bot says so and offers no dead link.
- **No match?** It says so and shows the role's chips and "Browse all guides".

"Show me" is a demonstration. When a tour leaves the form step, the form closes and anything typed in it is lost. Staff
who want to do the task should use "Open page".

---

## 3. How it works

```
typed text ─► match() ─► guide entry ─► Open page / Show me
chip tap ──────────────► data entry  ─► fetch existing endpoint ─► sentence + link to the full page
```

### 3.1 Catalog

Two kinds of entry, in `Frontend/src/bot/catalog.js`:

```js
// Guides are generated from tutorialSections. Only the extra phrases are written by hand.
export const GUIDE_PHRASES = {
  'add-member': ['add member', 'new member', 'اضافة عضو', 'عضو جديد', 'add 3odw'],
};

// Pages that have no guide yet: link only.
{ id: 'page.expiring', title: 'Expiring Soon', route: '/sales/expiring', phrases: [...] }

// Data answers (Phase 2).
{ id: 'retention.at_risk', title: 'Who is about to leave?', route: '/reports',
  roles: [...], access: 'reports', feature: 'exec_analytics', phrases: [...],
  fetch: () => getBiDashboard(), render: (data, { t, fmt }) => ... }
```

### 3.2 Matcher

`Frontend/src/bot/match.js`, one pure function with no new dependency:

1. **Normalize:** lowercase; fold أ/إ/آ→ا, ة→ه, ى→ي; strip diacritics; keep Franco digits (3, 7, 2) as letters.
2. **Drop filler:** "I need to", "how do I", "عايز", "إزاي", "ezay", "a3mel".
3. **Score** the words shared with each entry's title, Arabic title, keywords and phrases. Rare words count more.
4. **Decide:** one clear winner gives an answer; a near tie gives "Did you mean"; a low score gives "no match".

A question made only of common app words ("gym", "member", "Forma") never gets an answer on its own. In the trial below,
"delete the gym" scored as high as some correct matches, so a minimum score alone isn't enough.

Only entries the user may open are scored.

I tried a throwaway version on 20 typical phrases against the real guides:

| | Right answer first | Right answer in top 3 |
|---|---|---|
| Existing titles and keywords only | 10 / 20 | 15 / 20 |
| With phrase lists added to 5 guides | 18 / 20 | 19 / 20 |

I wrote those lists while looking at the test phrases, so real use will score lower. What it does show is that **the
phrase lists matter more than the algorithm**. No guide has an Arabic keyword today. "Refund" also tied between three
guides, which is why "Did you mean" has to be in the first release.

---

## 4. Phases

### Phase 1: Navigation helper (frontend only)

1. `bot/match.js` with its test.
2. `bot/catalog.js`: generated guide entries plus English, Arabic and Franco phrases for all 85 guides.
3. `components/bot/BotPanel.jsx`, opened by the existing `HelpButton`. Update the "Guides" step in the
   `getting-around` tour, which describes that button.
4. New guide `add-member`:
   - Sales goes to `/sales/members`; Receptionist, Sales Manager, Owner and General Manager go to `/members`.
   - `Members.jsx` needs the `useTourReveal` hook and the button marker that `SalesMembers.jsx` already has.
   - The two pages need different plan features (`sales_crm` and `members`), and an existing test checks a guide's
     feature against its first page. Use two guides that share the same phrases.
   - Add both to `SCENARIO_FIND` in `tutorial-find.js`.
5. Link-only entries for the pages no guide opens: `/sales/expiring`, `/app-inbox`, `/app-notifications`,
   `/tasks/requests`, `/coach/classes`, `/coach/clients`, `/coach/foods`, `/coach/exercises`, `/coach/adherence`.
6. Use the same matcher in the Guides dialog search.
7. Arabic strings in `i18n/ar/bot.js`.

**Fix along the way:** who sees an "add member" button differs by screen. The API and the top-bar search let a General
Manager add members, but `Members.jsx` (`canAdd`) leaves that role out. Without a fix, the bot would send a General
Manager to a page with no button. Use one shared role list for both screens.

**Done when:** every role can type "add a member" in all three languages and get either a working answer or a clear "you
don't have access"; every guide is reachable by at least one phrase in each language.

### Phase 2: Answers with numbers (built 2026-12-15)

Code: `bot/period.js` (dates), `bot/answers.js` (one entry per question), `bot/followUp.js` ("and last month?",
"without the shop"), `bot/catalog.js` (matching and permissions), `components/bot/BotPanel.jsx` (chat).
Built-in matching: the numbers never go to the AI model of Phase 5.

| Question | Source | Who |
|---|---|---|
| Revenue for a period | `GET /users/sales-manager/revenue?from&to` + `GET /retail/reports/summary` | whoever opens `/sales/targets` |
| New members, check-ins and every other Analytics number | `GET /bi/dashboard?from&to&prevFrom&prevTo` | whoever opens `/analytics`, only cards the API returns |
| Best day and daily average, forecast, members who may leave, PT sessions expiring, freezes ending | `GET /bi/dashboard` (`series`, `forecast`, `lists`) | same |
| What to do next, suggested goals | `GET /bi/insights`, `GET /bi/objectives/suggest` | same, with `business_intelligence` |
| Expiring memberships | `GET /members?expiringWithinDays=` | whoever opens a member list |

Revenue never comes from BI: BI counts memberships and PT only, and treats transfer fees differently.

**Rules the bot follows**

- Revenue = packages + PT packs + gym drop-ins + class drop-ins + the gym's share of the shop, after refunds. People can
  remove or add parts by typing; "add the vendors' share" includes the rest of the shop.
- A package counts with the money recorded on the sale, on the day the package starts. An instalment paid last week on an
  older package counts in the older week.
- An unfinished period is compared with the same number of days of the one before. The Analytics page compares with the
  full 30 days before the month, so its change can differ.
- Every answer prints its dates and branch. No dates typed means this month, and the bot says so.
- A date it cannot read ("5 November", "since Monday") gets "I can't read that date yet", never this month's numbers.
- Missing counts mean "not enough data yet", never 0. If the shop report fails, there is no total at all; if it is
  refused, the answer says the shop is not included.
- Rent, salaries and other costs are not recorded in Forma, and the bot says so.

**Known limits:** different people who visited is answered for one day only; insight sentences are stored in English;
suggested goals that point the wrong way (more churn, more refunds) are hidden, because `suggestTarget` raises every rate.

**Left out of this round:** the question log, pending approvals, team against target, people without a sales rep.

### Phase 3: Remaining questions, by role

Sales and Reception first, as they ask most often, then Coach and Head Coach, Accountant and Retail. Let the question log
set the order. `kpi.compare_branches` belongs here: it needs one dashboard call per branch, and the API client currently
overwrites the branch header on every call.

### Phase 4: Actions (the ⚡ items)

The bot opens the existing form with fields filled in, and the user presses Save. No new write endpoints, so permissions,
validation and audit logs stay as they are.

### Phase 5: AI model for everything else (built 2026-12-15)

The owner reversed the earlier "no AI model" choice: staff should feel that most questions can be answered.

- **When:** as the last resort (`needsAi()` in `bot/catalog.js`): the matcher found nothing, or only entries sharing a word or
  two. After a real "Do you mean…?" it is asked only when the person says "None of these" (`rejected()`). Greetings, the time
  and refusals stay local. A test checks that no written phrase, plain or politely worded, reaches it for any role.
- **How:** `POST /api/bot/chat` → `services/botChat.js` → Groq, model `openai/gpt-oss-120b`. The model either picks an entry
  from the list this person may use, which then gets its normal answer, or writes a short reply labelled as AI.
- **Topics:** running a gym, training, basic nutrition, light chat. It never writes the gym's numbers; it cannot see them.
- **Privacy:** it gets the typed message, the earlier messages it answered itself, and entry titles. Phones and emails are
  removed on the server; typed names are not. The route never returns a 5xx, because those log the request body.
- **Limits:** 20 AI messages per person per 15 minutes and 50 per gym per day (`rateLimitBudgets.js`). Groq's own quota is
  shared by all gyms: the account had 100 requests a day and 8,000 tokens a minute (about 5 questions) on 2026-12-15.
- **No key, no quota or an error:** the bot gives its built-in reply, as before.

---

## 5. Corrections to the question list

| Entry | Problem | Use instead |
|---|---|---|
| `retention.at_risk`, `retention.churn` | `churnRiskService` scores **gyms** for the Forma platform team, not members | `lists.atRisk` and `churnEvents` from BI |
| `sales.team_vs_target` (and `my.sales_progress`) | `Objective` holds gym-wide goals | `User.monthlyTarget` |
| Plan column (Basic / Gold / Platinum) | Those plans are being retired for Gym and Academy types | Gate by feature key with `hasFeature()` |
| `leads.stale` | The member filters have no "last contacted" option | Needs a backend filter; Phase 3 |
| `requests.coach_changes` | The API exists, but no dashboard screen uses it, so there is no page to open | Leave out, also from `team.pending_approvals`, until that screen exists |
| `retail.expiry` | `Product` has no expiry date | Drop |
| `ops.staff_on_shift` | No shift records | Drop |
| `fin.daily_close` | No cash-drawer records | Drop |

Academy gyms only have Owner, General Manager and Sales, and fewer features. Feature gating handles this with no extra
work.

---

## 6. Tests

- **Matcher:** a table of phrase → expected entry, in three languages. Add every mismatch found in the log to it.
- **No match:** "hello", "what is the weather" and "delete the gym" must return nothing.
- **Catalog:** every guide id exists, every route has a guard in `TENANT_GUARDS`, and no two entries share a phrase.
- **Access:** for each role, no answer offers a page that `canSeeRoute` refuses.
- **Data entries:** their roles and access keys agree with the backend's `expectedAccess.js`, as the guide tests already
  do. Without this, someone could tap a question and get a 403.
- **Guides:** the existing `tutorial-data.test.js` already checks that tour targets exist on the pages.
- **Arabic:** `i18n/coverage.test.js` already fails on missing translations.
- **Backend (Phase 2):** date ranges and equal-length comparison (`biController.range.test.js`, `salesManagerRevenueRange.test.js`).
- **Answers:** `bot/data.test.js` runs whole chats, renders every reply in both languages, and checks every KPI in `metrics.js` has an answer.

---

## 7. Decisions made (2026-12-15)

0. The bot is a plan feature (`forma_bot`), off by default. Super admin turns it on for a tenant type or one gym.

1. The bot has its own **Ask Forma** button in the nav bar, separate from Guides (changed the same day; it first shared the **?** button). On phones Guides is in the More menu.
2. General Managers get the Add Person button on the Members page.
3. Phrases are drafted in `Frontend/src/bot/phrases.js`; the owner of this plan checks the Arabic and Franco.
