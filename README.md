# CampusFest Mumbai: Attendee Growth (Challenge A)

**Tanay Agrawal, IIT Bombay.** This submission has three parts: a 3-slide strategy deck, a working Growth Center (dashboard, campaign and task manager, and an embedded AI growth analyst), and this README.

| Deliverable | Where |
|---|---|
| 3-slide strategy (export to PDF from the deck's Share menu) | https://claude.ai/artifact/BugpdCf38GGrC7h7AcCutF |
| **Growth Center (public, no login)** | **https://campusfest-growth-smoky.vercel.app/** |
| Growth Center (claude.ai version, shared live database, uses Claude) | https://claude.ai/artifact/5YGkNxcyw1KnigiD9jqnPG |
| Source code | https://github.com/Tanay-16/campusfest-growth |
| Source code, deployable anywhere | this folder: `index.html`, `engine.js`, `app.js`, `data/source.json`, `api/gemini.js` |

---

## 1. City choice: Mumbai

| Fact | Source |
|---|---|
| University of Mumbai: 700,000+ students, about 800 affiliated institutions | Times Higher Education, University of Mumbai profile |
| Suburban rail carries about 7.5 million people a day, so a single venue can serve the whole metro | Wikipedia, Mumbai Suburban Railway |
| Mood Indigo (IIT Bombay) has a footfall of 1.46 lakh+, which shows the demand exists | NewsBytes, WION |
| In Dec 2025, IIT Bombay stopped outsider entry to Mood Indigo after overcrowding. Crowd capacity is a binding constraint, so I plan registered-only entry with a cap. | Careers360, 17 Dec 2025 |
| Free events have a median no-show rate of about 28%; paid events about 17% | PheedLoop Event Data Lab #05 (1,000+ events) |

Assumptions (A): the catchment is 75 minutes or less by train or metro. The festival avoids December fest season and the April–May exam window.

## 2. What the 2025 data says

All figures below come from `Attendee_Dataset.xlsx`. They are reproduced by `engine.js` and by the Python analysis described in section 7.

**Cleaning rules applied**

- Rows with a repeated ID were deduplicated: 2 daily-spend rows, 4 status rows and 20 check-ins.
- Only `external` people count toward goals. That excludes 40 internal, 10 staff and 10 test people.
- A visitor is a unique person with an admitted **and** verified check-in. 50 denied and 30 pending check-in records are excluded.
- Each registration's status is the latest history version on or before the as-of date.
- Spend is net, so the 4 credit rows count as negative.

**Results**

| Metric | Value | Revised goal |
|---|---|---|
| Identified external people | 3,625 | 3,600 (101%) |
| Registered external people | 2,800 | 3,200 (87.5%) |
| Latest status of those registrations | 2,500 confirmed, 183 cancelled, 88 waitlisted, 29 interested | |
| Verified external visitors | **2,050** (1,925 registrants + 125 walk-ins) | 2,200 (93.2%) |
| Net spend | ₹2,74,000 | ₹3,00,000 |

| Campaign | Leads | Registrations | Visitors | Spend | ₹ per visitor | Registration → visit | Engaged leads | Opt-outs |
|---|---|---|---|---|---|---|---|---|
| Campus Ambassadors | 600 | 520 | 390 | ₹42,000 | ₹108 | 75% | 63% | 3.0% |
| College Partnerships | 500 | 450 | 385 | ₹31,000 | ₹81 | 86% | 84% | 3.2% |
| Community Groups | 250 | 200 | 165 | ₹16,000 | ₹97 | 83% | 61% | 4.0% |
| Creator Partners | 490 | 350 | 175 | ₹59,000 | ₹337 | 50% | 36% | 8.8% |
| Organic Search | 290 | 250 | 195 | ₹14,000 | ₹72 | 78% | 76% | 3.8% |
| Paid Social | 960 | 680 | 340 | ₹93,000 | ₹274 | 50% | 25% | 12.2% |
| Student Referrals | 410 | 350 | 275 | ₹19,000 | ₹69 | 79% | 72% | 3.4% |

**Other findings used in the strategy**

- **Lost registrants.** 875 registrants (31%) never attended. Waitlisted registrations had 0% attendance.
- **Lost leads.** 700 identified people never registered, and 275 of them started the registration form.
- **Email nurture showed no lift.** Registrants who received nurture emails attended at 69.0%, against 68.7% for those who did not. This is a correlation only.
- **Engagement goes with attendance.** Registrants who downloaded the brochure attended at 75%, against 62% for those who did not. Those who asked a question attended at 79%.
- **Back-test as of 15 Mar 2025.** At that date, cost per registration made Paid Social look average: ₹122, against a blended ₹121. Its lead quality was already poor: 25% of its leads were engaged (64% for the five non-paid channels) and 9.5% had opted out (2.6% for the same five channels). Paid Social and Creators spent another ₹42,100 after 15 Mar. At average costs, that money bought about 142 visitors. Spent at about ₹75 per visitor (the College Partnerships and Referrals rate), it would have bought about 560, roughly +420 visitors. That would have given about 2,470 against the 2,200 goal. Average costs overstate what extra money buys, so treat +420 as an upper bound.
- **Gate operations.** 725 visitors attended both days. 165 visitors were recorded only by manual entry. The busiest first-entry hour held 17% of the day's first entries.

## 3. Target model (slide 1)

The model is in `model.py`. Each bet's line in the model is calculated as:

```
leads = budget ÷ (2025 cost per lead × 1.10 inflation × cost multiplier)
registrations = leads × 2025 lead→registration rate
visitors = registrations × min(0.95, 2025 registration→visit rate + show-up lift)
```

On top of the channel lines:

- **Squad Pass:** referred registrations = k × registrations from the other channels. The reward is paid only on check-in.
- **Show-up Engine:** recovers abandoned forms (20% of leads × recovery rate × 0.75 attendance) and adds the show-up lifts.
- **Walk-ins:** 6% of all visitors, as in 2025 (125 of 2,050).

| Parameter | Base | Stretch | Basis |
|---|---|---|---|
| Budget (₹3.0L cap) | Contingent 1.5L, Ambassadors 50k, Discovery 20k, Retargeting 15k, Show-up 20k, Squad rewards (paid on check-in), reserve | same | Same budget as 2025 (constraint) |
| Contingent cost per lead multiplier | 1.00 | 0.75 | A: fixed cost per college spread over bigger contingents |
| Show-up lifts | +3 to +5 pts | +6 to +12 pts | A; the 2025 gap between engaged and non-engaged registrants is 13 pts |
| Referral k | 0.30 | 0.50 | 2025 k = 350 ÷ 2,450 = 0.14 |
| Abandoned-form recovery | 15% | 30% | A |

| Output | 2025 | Base | Stretch |
|---|---|---|---|
| Reach (A: 10% of reached students become leads) | not unique | 43k | 67k |
| Leads | 3,500 | 4,339 | 6,655 |
| Registrations | 2,800 | 3,856 | 6,114 |
| Visitors from registrations | 1,925 | 3,230 | 5,334 |
| Walk-ins | 125 | 194 | 320 |
| **Verified visitors** | **2,050** | **3,424** | **5,654** |
| Spend | ₹2,74,000 | ₹2,76,296 | ₹2,96,231 |
| ₹ per visitor | ₹134 | ₹81 | ₹52 |

**Capacity check (stretch).** This uses the 2025 patterns:

- 1.35 visit-days per unique visitor gives 7,654 visit-days.
- 52% of visit-days fall on day 1, giving about 3,950 people that day.
- The busiest hour carries 17% of first entries, about 675 entries.
- At 150 scans per lane per hour (A), that needs 5 scanner lanes.

## 4. Prioritisation (slide 2)

Rank = (base attendees × confidence) ÷ ₹ per attendee, then adjusted for dependencies.

| Bet | Base attendees | ₹ per attendee | Confidence | Score | Rank |
|---|---|---|---|---|---|
| Contingent League | 1,652 | 91 | 0.9 | 16.3 | 1 |
| Squad Pass | 710 | 30 | 0.6 | 14.2 | 2 |
| Ambassador 2.0 | 450 | 111 | 0.8 | 3.2 | 3 |
| Show-up Engine | 252 (switch-off test) | 79 | 0.7 | 2.2 | 4 |
| Discovery + SEO | 269 | 74 | 0.6 | 2.2 | 5 |

- **Squad Pass ranks below Contingent League** despite the lowest cost per attendee, because it depends on registrations from bets 1, 3 and 5.
- **Show-up Engine's number** is how many attendees disappear when all show-up lifts and form recovery are switched off.
- **Overlap:** ambassadors work only in non-partner colleges. The individual contributions are switch-off tests and are not additive.

**Deprioritised:**

- Paid Social cut to ₹15k of retargeting only.
- Creators cut to ₹0.
- Email nurture stopped.
- Celebrity headliner rejected: it costs more than the whole budget and carries crowd risk.

## 5. Experiment rules (slide 3) and how the app applies them

The Growth Center gives each campaign a health label from these rules, and applies them at whichever as-of date is selected.

| Label | Rule |
|---|---|
| Stop | Opt-outs above 8% of leads, **or** engaged leads below 35%, **or** cost above 1.75× the blend. Cost is per registration before the event and per visitor after it. |
| Fix | Engaged leads between 35% and 60%, **or** a funnel stage below 90% of the blended rate (the "bottleneck"). |
| Scale | Engaged leads at least 60%, opt-outs at most 5%, and cost at or below the blend. |
| Watch | Everything else. |
| Too early | Fewer than 30 leads. |

## 6. The Growth Center

**Measure**

- Pick any as-of date (presets: end Jan, 15 Mar plan revision, T-7, eve of event, final).
- The app shows KPIs against the target version in force at that date, a pace chart, the funnel, projected visitors and spend, gate statistics and data-quality counts.
- Before the event, the visitor forecast weights each registration by its status and engagement. These weights are editable assumptions. It adds new registrations at the last-14-day pace, plus walk-ins.

**Diagnose**

- A "What changed" card compares the last 7 days with the 7 before (leads, registrations, net confirmed, cancellations, spend, opt-outs), names the campaigns driving the change, and lists health-label changes.
- A campaign table shows cost per lead, registration and (expected) visitor, conversion at each stage, engaged and opt-out shares, the health label with its reasons, and the bottleneck stage.
- Each campaign has a drill-down: weekly registrations against spend, settings, and its tasks.

**Decide**

- Rule-based recommendations, each with a "Create task" button.
- Spend against per-campaign planned budgets (the dataset has only one total budget, so per-campaign plans are set in the app).
- A budget reallocation simulator for the remaining budget. You can apply the rules automatically or edit the allocations by hand, then save them as planned budgets.

**Execute and edit**

- A task board with owner, due date, priority, campaign and evidence. Overdue is judged against the as-of date.
- Editable data:
  - daily spend and activity records (add, edit, delete)
  - target versions
  - campaign owner, status, planned budget and notes; you can also add campaigns
  - planning assumptions
- Every change persists, has a change log, and updates all analytics and analyst answers. "Restore original data" clears the edits, so the original source pack is always available for testing.

**Persistence**

- Inside claude.ai, data is stored in the artifact's shared database and syncs live between viewers.
- Elsewhere it uses `localStorage`, so it is saved per browser only.

### The AI growth analyst

The analyst is a chat drawer on every tab. It calls tools that run the same engine as the dashboard:

| Tool | What it does |
|---|---|
| `get_overview` | Funnel totals, goals, pacing, forecast and gate statistics as of a date |
| `get_campaigns` | Per-campaign metrics, health labels and bottlenecks |
| `get_recent_changes` | Last N days vs the N before, biggest movers and health-label changes |
| `get_timeseries` | Daily or weekly series for 12 metrics |
| `segment_attendance` | Show-up rate by 9 dimensions: registration week, engagement, status, check-in day/source/result and more |
| `find_people` | Person lookup with status history and check-ins |
| `calculate` | Exact arithmetic |
| `simulate_budget_shift` | Estimate of visitors lost and gained by moving money between campaigns |
| `list_tasks` | Current tasks |
| `propose_task`, `propose_task_update`, `propose_campaign_change` | Each creates a card; nothing changes until a person clicks **Confirm** |

The system prompt makes these rules binding:

- Every number must come from a tool result or a `calculate` call made in that turn.
- Answers separate evidence, assumptions and unknowns.
- The analyst must state "The data can't answer that" for anything the data does not contain: demographics, college names, revenue, capacity, causal lift, or anything after 20 Apr 2025.
- Recommendations must cite the metric and threshold behind them.

Conversation history is sent with each question, so follow-up questions work. Tool calls are shown under each answer for transparency.

**Which model it uses:**

- **Inside claude.ai:** Claude, with the page's tools.
- **Deployed elsewhere:** Gemini, either through `api/gemini.js` (a Vercel serverless proxy with the key kept on the server) or a key pasted into AI settings and stored only in that browser.
- **No model:** the drawer says so, and the rule-based Decide tab still works.

## 7. Testing and verification

**Engine checks**

- The calculator rejects ambiguous comma input instead of guessing (an earlier version read `max(10,200)` as 10,200; fixed).
- `engine.js` was checked in Node against the independent pandas analysis. It matches every total: 3,625 / 2,800 / 2,500 / 2,050 / ₹2,74,000, every campaign row, and the 15 Mar back-test.
- As-of snapshots respect time. For example, at 15 Mar: 1,562 registrations, ₹1,89,575 spend, and the revised target version in force. Visitors are 0 before 12 Apr and 1,430 at the end of 12 Apr.

**End-to-end browser tests (Playwright)**

- All tabs render without script errors.
- Adding a ₹50,000 daily record updates spend, pacing and projections.
- Tasks load and move between columns.
- With a mocked Claude, the analyst calls the tools and gets an error for an out-of-range date. Confirming a proposal writes the task to storage and the change log.

**Demo workflow (one complete insight-to-action loop)**

1. Set the date to 15 Mar (the "Plan revised" preset) and open the analyst.
2. Click the "Demo:" suggestion. The analyst calls `get_campaigns`, `get_recent_changes` and `simulate_budget_shift`, and identifies Paid Social from opt-outs (9.5%) and engagement (25%), not from cost per registration.
3. It drafts a task with the evidence attached. Click **Confirm**: the task appears on the Tasks board with owner and due date, and in the change log.
4. Ask a follow-up ("what if we moved ₹10k instead?") and an unanswerable one ("what share were women?") to see follow-up handling and the "data can't answer" response.

**Example questions to test the analyst**

- "How many unique verified visitors did we get, and how does that compare with goal?"
- "As of 15 March, which campaign should we cut?"
- "Did nurture emails help?"
- "What share of attendees were women?" The expected answer is that the data can't answer this.
- "Did Leena Kapoor attend?"
- "Move ₹20k from Paid Social to Referrals: what happens?"
- "Draft a task for it."

## 8. Setup

**Inside claude.ai:** open the Growth Center link. The first analyst question asks permission to use Claude.

**Locally:**

```
python3 -m http.server 8000   # then open http://localhost:8000
```

Opening the page from a `file://` path will not work, because the browser cannot fetch the JSON.

**On Vercel:** import the folder as a static project and set `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`, default `gemini-2.5-flash`). `api/gemini.js` becomes the proxy.

## 9. Tools used

- Python and pandas for the analysis and model; Node for the engine tests; Playwright and headless Chrome for UI tests.
- Vanilla HTML, CSS and JS for the app. There are no frameworks; the charts are hand-drawn SVG and the font is Schibsted Grotesk from Google Fonts.
- Claude (claude.ai artifacts with the database and sampling capabilities) for hosting and the analyst; the Claude Slides artifact for the deck.
- Gemini API (optional) for deployments outside claude.ai.
- No templates were reused. All code was written for this submission.

## 10. Known limitations

- **Attribution is observational.** No incremental lift can be proven from this data. The 2025 back-test uses average costs, which overstate marginal returns.
- **Forecast weights.** The default show-up weights for confirmed registrations (0.82 engaged, 0.68 other) were calibrated on CampusFest 2025 outcomes, so replaying 2025 with them uses hindsight. For a new edition, set your own on the Data tab.
- **Expected-visitor cost understates quality gaps.** Before the event, cost per expected visitor understates the difference between channels; Paid Social still looks average on 15 Mar. That is why the rules gate on lead quality (engagement and opt-outs) first.
- **Read-only records.** People, registrations, status history, interactions and check-ins cannot be edited. Spend, targets, campaigns, tasks and assumptions can.
- **No multi-user sync outside claude.ai.** Deployments elsewhere save per browser. Supabase would be the next step.
- **Reach in the 2026 model is an assumption.** Platform reach is not de-duplicated, so the 10% reach-to-lead rate cannot be measured from the data.
