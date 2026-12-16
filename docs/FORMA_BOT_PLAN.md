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
| Check-ins for the desk | `POST /bot/data` (no AI) | whoever opens `/checkin` but not `/analytics` |
| Class times | `GET /schedule?from&to` | whoever opens `/sales/schedule` or `/checkin`, except coaches (My Sessions) |

Revenue never comes from BI: BI counts memberships and PT only, and treats transfer fees differently.

**Rules the bot follows**

- Revenue = packages + PT packs + gym drop-ins + class drop-ins + the gym's share of the shop, after refunds. People can
  remove or add parts by typing; "add the vendors' share" includes the rest of the shop.
- A package counts with the money recorded on the sale, on the day the package starts. An instalment paid last week on an
  older package counts in the older week.
- An unfinished period is compared with the same number of days of the one before. The Analytics page compares with the
  full 30 days before the month, so its change can differ.
- Every answer prints its dates and branch. No dates typed means this month, and the bot says so.
- Exact dates are read ("5 November", "5/11" = day/month, "last Friday", "since Monday", "1 to 10 December", "Q3", "2025"). Without a year
  they mean the last one that started; for end dates and class times, the next one. A date it cannot read ("next Friday") gets
  "I can't read that date yet", never this month's numbers.
- "Who expired" with dates lists memberships that ended (`POST /bot/data`), not the ones about to.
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
- **Privacy:** it gets the typed message, the earlier messages it answered itself, which data question came before (never its numbers), and entry titles. Phones and emails are
  removed on the server; typed names are not. The route never returns a 5xx, because those log the request body.
- **Limits:** 20 AI messages per person per 15 minutes and 50 per gym per day (`rateLimitBudgets.js`). Groq's own quota is
  shared by all gyms: the account had 100 requests a day and 8,000 tokens a minute (about 5 questions) on 2026-12-15.
- **No key, no quota or an error:** the bot gives its built-in reply, as before.

### Phase 5b: Any question about the gym's data (built 2026-12-15)

"Sales per rep", "why did revenue drop", "كام عضوة عندنا": a question that says more than a ready answer covers.

- **How:** the AI turns the words into a small request (table, measure, filter, split, dates). `POST /bot/data` checks it,
  loads the rows and counts them, and `bot/custom.js` writes the sentences in English or Arabic. The AI never sees a result.
- **When:** `saysMore()` in `bot/catalog.js`. Ready answers stay local; a longer question goes to the AI first, and the closest
  ready answer is offered only when the AI has none. "And last month?" after an answer stays local.
- **Data:** sales, refunds, members, check-ins, PT check-ins, classes, class bookings, shop sales, products, staff
  (`services/botQuery.js`). Not tasks, coaching plans, or how a membership was paid.
- **Who:** `ALLOWED` in `services/botData.js` repeats the rule of the page showing the same data, with its branch filter. A
  Sales rep or Coach counts only their own members.
- **Rules:** every answer names its dates, branch and filters. A name nobody has gets "I found nothing for", never 0. Sales
  money leaves out the shop and says so. PT packs and older sales store no branch, so they show as "Not set".
- **Limits:** Groq allowed 100 questions a day and about 3 a minute for all gyms together. The server waits up to 20
  seconds once for the minute limit. Names are matched in the script they were saved in.

---

### Phase 5c: One member (built 2026-12-16)

“When does Ahmed’s membership end”, “M105”, “احمد عليه فلوس؟”. `bot/person.js` reads the name, member ID or phone number, finds the
person with the top bar’s search and answers with one card: status, packages and end dates, sessions left, money still to pay, last visit.

- **Privacy:** the name is read in the browser. A lookup never goes to the AI model, not even as chat history. The card shows no phone number or national ID.
- **Who:** everyone who can open a member profile (not Retail). Like the top bar’s search, it finds anyone in the gym, whatever the branch.
- **Several people fit:** it lists five and offers their IDs to tap. Nobody fits: it says so.
- **Same rules as the profile’s Packages tab.** Each lookup counts as a profile view there.
- **Not covered:** counts for one person (“how many times did Ahmed come last month”) still go to Phase 5b.

### Phase 5d: My own work (built 2026-12-16)

Ready answers, without the AI model, in `bot/own.js`. Each counts what its page counts.
A rep's month has no page of its own, so it matches what their manager sees on the Sales Team page.

| Question | Who | Counts |
|---|---|---|
| How much did I sell? | Sales | A whole month (last 6): packages and drop-ins, and this month against `monthlyTarget`. Other dates: packages only, and it says so |
| How many clients do I have? | Coach, Head Coach | Their own only, also for a Head Coach. Without the workout plans feature it uses the coach dashboard's numbers |
| What classes do I have today? | Coach, Head Coach | Every branch they teach at, up to 7 days at a time |
| What are my tasks? | Anyone with My Tasks | Members still waiting, oldest first |
| What did the shop sell today? | Anyone with the shop's Sales page | After refunds, vendors' share included, up to 2,000 receipts |
| Which products are running low? | Same | Products that track their stock |

- A manager who asks "how much did I sell" still gets the sales page.
- **Not covered:** the stock of one named product, and how many of a Sales rep's own members there are.

### Phase 5e: Money details (built 2026-12-16)

Ready answers, without the AI model, in `bot/money.js`. The server counts the first two: tables `payments` and `unpaid` in `botQuery.js` and `botData.js`, which the AI can also pick for other splits.

| Question | Who | Counts |
|---|---|---|
| How did people pay? | Owner, General Manager, Sales Manager, Accountant | Each payment on the day it was made, by cash, card, InstaPay or wallet. The shop is added for people who may see its report |
| Who still owes us? | Same | Open deposits and installments, the late part, and who is late. With dates ("due this week") it counts only what is due then, and says so |
| What do we owe the vendors? | Owner, General Manager, Accountant | Unbilled and pending, as on the Vendors page |

- The payments total differs from Revenue on purpose: revenue counts a package on its start date and takes refunds off.
- PT packs, and packages saved before payments were recorded, store no method and show as "Not recorded". Refunds store no method either.
- With one branch selected, or for staff limited to some branches, a package saved without a branch is not counted. Revenue works the same way.
- A Sales rep who asks who owes money gets their Contracts page. "Who paid today" and the shop's cash alone go to the AI.
- **Not covered:** package prices ("price of Gold"), the team's sales targets, closing the cash drawer, and other costs.
- **Deploy the backend and frontend together:** an older backend refuses the two new tables.

### Phase 5f: Operations (built 2026-12-16)

Ready answers, without the AI model, in `bot/operations.js`. Only the waitlist needed the server: table `waitlist` in `botQuery.js` and `botData.js`, which the AI can also pick.

| Question | Who | Counts |
|---|---|---|
| Is the gym busy now? | All staff, for their own branches | The live headcount per branch, with its level when the owner set the busy number. Another day ("yesterday") gives that day's check-ins |
| Who is on a waitlist? | Owner, General Manager, Sales Manager, Sales, Receptionist | People waiting, or with a place held, for classes that have not started. A date means the day of the class |
| What is waiting for my approval? | The same, and the Accountant | Only what that person can decide: package requests, contracts, assignment requests, task assignment requests, freeze and PT requests, InstaPay payments. It names any list it could not check |
| Which maintenance checks are due? | Owner, General Manager, Receptionist | Overdue and due checks of every branch, with the board's own status |
| Are there new orders from the app? | Owner, General Manager, Sales Manager, Sales, Receptionist | Open orders as on the App inbox page |

- The headcount is an estimate: nobody checks out, so each person counts for the branch's visit time.
- App package orders, freeze and PT requests, and assignment requests have no branch, so they are counted for the whole gym.
- **Not covered:** overdue tasks (a task has no due date), broken machines (only regular checks are recorded), and coach change requests (no page).
- **Deploy the backend and frontend together:** an older backend refuses the waitlist table.

### Phase 5g: Coaching (built 2026-12-16)

Ready answers, without the AI model, in `bot/coaching.js`. Frontend only: the coaching APIs already had the numbers.

| Question | Who | Counts |
|---|---|---|
| Which clients need attention? | Coach (own clients), Head Coach, Owner, General Manager | The flags of the Adherence page over 14 days: nothing logged for 4+ days, under 50%, weight off goal |
| Which clients have no plan? | The same | Active PT clients with no workout plan and no nutrition plan. The PT Clients card is higher when it also counts clients whose PT ended in the last 60 days; the answer says how many |
| When did Ahmed last train? Ahmed's progress, weight | The same; a Coach is refused another coach's client | The last 90 days: last workout, workout days finished, meals ticked, weight, and the last visit |

- All three need the `coaching_workouts` feature. Names are read in the browser, as in the member lookup, so they never reach the AI model.
- Training means what the client ticked in the app, so someone who trains without ticking it is flagged too. `data.my-clients` now gives the same number of active clients with no plan.
- **Not covered:** InBody values other than weight, what is inside a plan, and progress over chosen dates.

### Phase 5h: Marketing (built 2026-12-16)

Ready answers, without the AI model, in `bot/marketing.js`. **The backend changed too** (`botQuery.js`, `botData.js`: `age`, `agegroup` and `birthday` on the members table), so deploy both together, backend first.

| Question | Who | Counts |
|---|---|---|
| Who has a birthday this week? | Anyone with a member list; Sales and Coach get their own members | Guests and expired members too. The next 7 days unless dates are given |
| How old are our members? | The same | Active members: average age and age groups |
| How do new people find us? | The same | People added in the dates, by the Source on their profile |
| How did the last app notification do? | Owner, General Manager, Sales Manager | Phones reached by the last 5 sent |
| Coupons, campaign and ad results | Everyone | Says gyms have none in Forma, and what can be asked instead |
| When is Ahmed's birthday? | As the member lookup | The birthdate on the person's card |

- The `Coupon` and `Campaign` models are Forma's own billing and emails to gyms, with no tenant filter. Never read them for a gym.
- A birthdate is optional. People without one, or with an impossible one (over 100 years old), are counted as "no birthdate saved".
- Requests to write something ("birthday message", "campaign ideas") go to the AI model.
- **Not covered:** who opened a notification, sales after a notification, WhatsApp sends, gifts on packages.

### Phase 5i: Coaches and the sales team (built 2026-12-16)

Ready answers, without the AI model, in `bot/team.js`. `teamIn()` reads the question by its words, not by the matcher, and leaves anything it does not know ("commission", "yoga") to the rest of the bot.

| Question | Who | Counts |
|---|---|---|
| How are the coaches doing? Best coach? | Owner, General Manager, Sales Manager, Head Coach, Accountant | PT sessions given, classes and members per coach, for any dates |
| How is coach Omar doing? | The same | The same for one coach, plus active PT clients and PT sessions left to give |
| How is the sales team doing? Who reached the target? | Owner, General Manager, Sales Manager, Accountant | Money, number of sales and members per rep, for any dates. Targets for this month only |
| How much did Ahmed sell? | The same | The same for one rep, plus renewals and new people added |

- Names and targets come from `/users/coach-team` and `/users/team`, numbers from `/bot/data`. Sales leave out PT packs, as the Sales Team page does. A name is read in the browser and never reaches the AI model.
- Others are refused and offered their own numbers (My sales, My PT clients).
- **Backend changed** (`botData.js`, `botQuery.js`): a PT record with no coach now counts for the member's current coach, as on the coach pages, and a class with two coaches counts for both. Deploy both together.
- **Not covered:** revenue or targets per coach, commissions and salaries (Forma does not record them), and renewals or conversion split by rep (the AI can still count renewals).

### Phase 5j: Front desk questions (built 2026-12-16)

Ready answers, without the AI model, in `bot/desk.js` (absent members, packages) and `bot/history.js` (one member's payments and visits).

| Question | Who | Counts |
|---|---|---|
| Who hasn't visited in 30 days? | Anyone with a member list and check-in on the plan. A rep or coach limited to their own people sees only those | Active members by days since their last visit to any branch. Someone who never came counts from the day they were added |
| How much is Gold? What does it include? Package prices | Everyone except Retail | Packages on sale, from `/packages` |
| When did Ahmed pay? | Anyone who can open the profile, with packages on the plan | Package and PT pack payments. Not drop-ins or the shop |
| How many times did Ahmed come last month? | Anyone who can open the profile, with check-in on the plan | Days with a visit. The profile sends only the latest 100 records, so the answer says "at least" when older days are missing |
| Will we reach our target? | As the sales team answer | Average per day so far, carried on to the end of the month. A single sales manager's target is the team's |

- "Who was late today" no longer shows unpaid money. It says the bot cannot answer staff attendance yet. Change that reply once the attendance module is live.
- "Who opened the notification" goes to the app notification results, which say that opens are not recorded.
- **Backend changed:** the `members` table has `away` (days since the last visit). Visits are read only when a question uses it. Deploy the backend first.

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
