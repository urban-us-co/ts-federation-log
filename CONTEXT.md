# ts-federation-log — CONTEXT

Living architecture + decisions doc. Update with every shipped change (owner rule:
nothing ships without an update to this file and the test suite). `README.md` stays
the public "how to join / how it works" page; this file is the working memory.
This repo is **public**: keep account ids, task titles and dollar figures from a
person's ledger out of this file.

## Purpose

1. **Federation (public):** a shared time series of how close each user/org is to
   their claude.ai limits (5-hour, weekly, model-scoped weekly, extra-usage spend,
   per-product weekly split, Claude Duet credit).
   Several people contribute.
2. **Session usage (public, anonymized):** closed-hour token/cost rollups from local
   Claude Code **and Cowork** transcripts, by model, entrypoint, skill, MCP tool,
   subagent.
3. **Where usage goes (private, added 2026-11):** a per-turn ledger labelled by
   task (scheduled task / Cowork session / Claude Code project) and step (subagent /
   skill / connector tool / built-in tools), plus ranked **offload candidates**:
   work that could move to a local model, a script, a cheaper model, a Codex worker
   or another Cowork account. Never committed; shown on a private claude.ai
   Dashboard as aggregates.

## Architecture

| piece | what it does |
|---|---|
| `lib.js` | `anonId` (sha256→12 hex), `scrubEmail`, `flatten` of a `/usage` payload, dedupe key |
| `usage-fields.js` | UMD, shared by `lib.js` and `dashboard.html`: derived fields from a `/usage` payload — `weekly_scoped_*` (model-scoped weekly limit), `duet_credit_*`, `wk_<product>_pct/_share`; `backfill` fills old rows from their `raw` in the page |
| `import.js` | raw browser snapshot → anonymized rows appended to `data/usage-log.jsonl` |
| `collector.js` | optional local HTTP collector (`:8787`) for direct POST from the browser |
| `session-lib.js` | transcript engine: streaming reader, group lines by `requestId`, subagents rolled under the parent session, Claude Code + Cowork scan, pricing, redaction, closed-hour rollup, validation |
| `ledger.js` | PRIVATE: Cowork session metadata (labelling fields only) → per-turn `task`/`step`/`tier` labels |
| `score.js` | offload rules (`RULES`, `candidates`, `savingsEstimate`), UMD: used by `offload.js` in Node AND uploaded as the Dashboard's `files/score.js` — one implementation |
| `offload.js` | PRIVATE: `summarize` (fixed-window summary for the CLI), `dashboardFiles` (v1 files, kept for the CLI) |
| `facts.js` | PRIVATE: `buildFacts` → hour-grain fact rows + session-day rows; label policy `clear`/`hashed` (HMAC with the person's own salt; MCP steps keep `read`/`act`/`interactive` so rules still work) |
| `sync.js` | multitenant: `push` (encrypt closed days to `tenants/<tenant>/<machine>/<day>.enc`), `collect` (owner decrypts + merges), `init-recipient`, `init-tenant`, `fingerprint`, `verify` |
| `session-usage.js` | CLI: `report --by=skill|mcp|model|session|source|account` · `import` (public) · `validate` · `ledger` (private → `local/`) |
| `dashboard.html` | public zero-dep viewer (GitHub Pages) |
| `.claude/skills/log-usage/` (+ `.agents/` copy) | browser gather → `scripts/log_and_push.sh` (PII gate → commit → push or fork+PR) |
| `.claude/skills/log-session-usage/` | `log_and_push_sessions.sh` (import → validate → staged-file gate → envelope verify → PII gate → push), `scripts/sweep.sh` (hourly), `scripts/onboard.sh`, `SETUP-NEW-MACHINE.md`, `com.thirdsphere.federation-sweep.plist` |
| `tenants/` (public, encrypted) | `recipient.pub.pem` + `<tenant>/<machine>/<YYYY-MM-DD>.enc` |
| `local/` (gitignored) | `ledger.jsonl`, `summary.json`, `dashboard/{facts.csv,sessions.csv,tenants.json}`, `identity`, `tenant.json` (machine id + salt + pinned fingerprint), `recipient.key.pem` (owner only), `sweep.log` |
| `limits.js` | PRIVATE: limit snapshots of every linked person → `local/dashboard/limits.csv`; `accountLinks` / `cleanLinks` for the links sent in day files |
| `test/` | `node --test` — 59 tests (in the Cowork sandbox set `TMPDIR` to a mounted folder; its `/tmp` fills up) |

Governing spec for the browser snapshot task: `~/Projects/specs/specs/federation-usage-log-hourly.md`
(owner roscel; invariants: raw snapshot outside repo, append-only, PII gate, skip-is-reported).
Build spec for session usage: `specs/codex/2026-07-09-session-usage-metrics.md`.
Zero runtime dependencies, CommonJS, Node stdlib only.

## Data sources

- **claude.ai limits** — only via the logged-in browser (`/api/organizations/{org}/usage`).
  Every row keeps the whole payload as `raw`. Shape changes seen by late 2026:
  `seven_day_sonnet` is null and the model-scoped weekly limit lives in
  `limits[]` (`kind: weekly_scoped`, `scope.model.display_name`, currently "Fable");
  `seven_day_breakdown.rows` splits weekly use by product (`claude_code`, `chat`,
  `cowork`, `other`, plus any new key); `maple_sundial` is the **Claude Duet
  thank-you credit** (weekly dollar credit, 24-hour cap, end date), matched to the
  usage page on 2026-12-12. Most work draws on that credit before plan limits, so
  while it lasts the weekly % understates consumption — read `duet_credit_*` too.
- **Coverage gap: cloud surfaces.** The session sources below are transcripts on
  this Mac. **Claude Duet** (runs in its own cloud VM; background checks every few
  hours count against the shared plan limits) and **claude.ai chat** leave no local
  transcript, so they appear in the limits snapshot (weekly %, `wk_<product>_*`,
  Duet credit) but never in the session ledger, facts or the private Dashboard.
  A gap between weekly % and the ledger's tokens is these surfaces.
- **Claude Code** — `~/.claude/projects/<slug>/<session>.jsonl` (+ `subagents/`);
  `entrypoint` `cli` / `claude-desktop` (the Code tab).
- **Cowork** — `~/Library/Application Support/Claude/local-agent-mode-sessions/<account>/<org>/<session>/.claude/projects/session/*.jsonl`
  (+ `subagents/`); `entrypoint` `local-agent`. Per-session metadata sits beside the
  session dirs as `<account>/<org>/local_<id>.json`; `cliSessionId` = the transcript's
  sessionId. `ledger.js` reads ONLY `title`, `scheduledTaskId`, `sessionType`,
  `parentSessionId`, `createdAt`, `effortOverride` — the file also holds the system
  prompt, first message and account email, which are never copied.
- Extra per-turn fields kept privately: `effort`, `requested_model`, `advisor_model`,
  `service_tier`, `speed`, `inference_geo`, web search/fetch counts, `quota` (limit
  events: `status`, `rateLimitType`, `isUsingOverage` — rare, only when a limit state
  is reported).
- **Codex** — `~/.codex/sessions`, not scanned here yet (mlx-monitor's tracker reads it).
- **Sibling tracker** — `Misc/llm-cli/mlx-monitor/usage_tracker.py` (day × model CSVs);
  left as is by decision; may read `local/ledger.jsonl` later.

## Pricing

`PRICING` in `session-lib.js`: API list prices per MTok from
platform.claude.com/docs/en/about-claude/pricing, verified 2026-11-04. Newer models
carry explicit cache rates (they break the old 1.25× / 2× / 0.1× ratios); Haiku 5.5
has a long-prompt tier above 100K prompt tokens. First matching prefix wins, so
`claude-opus-4-5…4-8` ($5/$25) sit above `claude-opus-4` ($15/$75 for Opus 4/4.1).
Not priced: fast mode and US-only inference (fields recorded; none seen so far).
On a subscription seat these are "what it would cost on the API", not cash.
Public rows freeze `cost_usd` at import (the dedupe key excludes cost), so rows
published before 2026-11-04 carry the old Opus 4.x price.

## Running it

- **Hourly, no tokens** — launchd `com.thirdsphere.federation-sweep` runs
  `sweep.sh`: pull --rebase → `ledger` rebuild → `sync.js push` (stages this
  machine's new closed days) → helper (public closed-hour import, gates, one commit,
  push) → `sync.js collect` on the machine holding `local/recipient.key.pem`.
  Identity from `TS_FED_IDENTITY` or `local/identity` (must stay constant or the
  public series splits). Log: `local/sweep.log`.
- **Daily, 1:23 PM local (Cowork scheduled task `federation-usage-snapshot-4h`; every 4h
  until 2026-12-21, the id kept its old name)** — Part A:
  claude.ai limits snapshot via Claude in Chrome → `log_and_push.sh`. Part B (at most
  daily): upload `facts.csv`, `sessions.csv`, `tenants.json`, `limits.csv` to the
  private Dashboard, repoint its four datasets, delete the previous files.
- **New machine / person** — `SETUP-NEW-MACHINE.md` prompt → `onboard.sh`.
- By hand: `node session-usage.js report --by=account`, `node session-usage.js ledger --top=20`,
  `node sync.js collect`.

## Multitenant sync (2026-11)

- **Why encrypted in the public repo**: chosen over a private repo (owner's call).
  Asymmetric, so contributors share no secret: each machine encrypts to the owner's
  RSA-4096 public key; only `local/recipient.key.pem` decrypts. **Back that key up**
  (e.g. a password manager): losing it makes every other machine's history unreadable;
  replacing it needs every machine to re-pin the new fingerprint.
- Envelope: RSA-OAEP-SHA256-wrapped AES-256-GCM key, gzip(JSON) body, header
  (`v, kid, tenant, machine, day`) bound as AAD. `verify` accepts only that exact shape.
- **Pinning**: `onboard.sh` refuses unless `tenants/recipient.pub.pem` matches the
  fingerprint given out of band; `push` re-checks it every run, so a swapped key in
  the repo stops pushes instead of encrypting to someone else.
- **Append-only days**: only closed UTC days, each written once (~11 KB). The owner's
  own machine pushes too (encrypted backup) but `collect` uses its local ledger for
  itself, so today is live for the owner and other machines arrive a day behind.
- **Labels**: other people are `hashed` (owner's decision: always hashed). HMAC-SHA256
  with a per-person salt in `local/tenant.json`, so guessing likely task names and
  hashing them doesn't reveal anything. Built-in tool names and bare subagent types
  stay readable; connector tool names collapse to `mcp`; MCP steps keep
  `read`/`act`/`interactive`. The owner's machines are `clear`.
- **Limits**: a machine without push access would open a PR every hour — onboarding
  requires collaborator access. Rows the PR flow would need are not handled.

## Dashboard v2 (2026-11)

Datasets `facts` (CSV, ~29K rows / 6 MB for 5 months on one machine), `sessions`
(CSV), `tenants` (JSON), `limits` (CSV, added 2026-12-12); page files `index.html` +
`score.js`, which live only in the artifact's store (a backup copy of the page is
kept at `local/dashboard/index.html`, gitignored).

**Plan limits section (2026-12-12; team-wide 2026-12-13).** `limits.csv` = the rows
of `data/usage-log.jsonl` that are **linked** to a dashboard person. A link is
`limits_key` (the public log's own `anonId(account uuid)|anonId(org uuid)`, from the
Cowork folder names `<account-uuid>/<org-uuid>`) → `{tenant, account}`, where
`account` is the facts account label as that machine writes it (`acct8/org8`, or its
HMAC with the person's salt when labels are hashed). The owner's Mac links its own
folders (`collect` ownLinks, these win); every other machine puts its links in each
new day file (`push` → body `accounts`, `limits.js accountLinks`), so a teammate is
linked from their first closed day after pulling this code (the hourly sweep pulls
it automatically). `cleanLinks` keeps only the expected shape from teammates' files.
Assumption: the claude.ai `/api/account` uuid equals the Cowork account folder uuid
(verified for the owner). Unlinked contributors stay out. `limits.csv` has a `tenant`
column; rows written before it count as the owner's on the page. Written by
`sync.js collect` (`teamLimits`). The page shows the person in the Person filter (the
owner when Everyone), plus an "Everyone's latest snapshot" table (calc
`limits-people`). The page
shows weekly / 5-hour / one-model limits over time, the weekly limit split by product
with products that leave no local transcript (chat, `claude_duet`, other) set apart,
and the Duet credit beside this account's API-priced local work in the same credit
week. Calcs `limits-now`, `limits-products`, `duet-local`. "Unattributed" uses
claude.ai's own product split (share × weekly %), not a model fitted to tokens:
measured on 2026-12-12, local API-priced work ran well above the Duet credit drawn in
the same hours, so credit dollars and API prices don't subtract. Only the date range
and account filters apply to this section.

**Subscription value (2026-12-13).** API-priced work is framed as what the work would
have cost on the API, weighed against what was paid (Stonly's choices: compare
against **each tracked person's own seat**, and count **Claude Code as covered by the
subscription**). Datasets `seats` (`local/dashboard/seats.json`, fixed: tenant →
seat, monthly price, `limits_account`) and `team_bill` (`team_bill.json`: every Team
invoice summed by month, read from claude.ai Billing on 2026-12-13). Seat types and
prices stay in those private files, not here. Overage = the
seat's own extra-usage spend from the limit snapshots: a running total that resets at
the start of each **UTC** month (local-month keys put the post-reset reading in the
old month; that bug was caught in a harness run), so per month = last reading by the
range end − last reading before the range start; months where snapshots leave a gap
of more than 3 days are flagged as possibly undercounted. Calcs `sub-months`,
`sub-total`; tiles "Paid: seat + overage" and "Saved vs API prices", a lede
sentence, a by-month table and the whole-team bill table. Only date range and
person/account filters apply. The whole-team usage-credit buys are mostly other
seats' overage, not the tracked seat's (figures stay in the private files, not here).

All filtering is in
the page, in the viewer's local time: date presets + from/to, time-of-day range
(wraps past midnight), weekdays/weekends, session type (Scheduled / On demand /
Dispatched / Claude Code), person, account. Filters are `dash.setParams` names no
query uses, so they redraw without refetching. Sessions are counted from
session-day rows by start time. Candidates are re-scored on the filtered rows with
the same `score.js` the CLI uses; a Node harness run on real data matched the CLI
(30 days: same cost to the dollar, sessions within 1, identical savings estimate).

## Offload rules (offload.js `RULES`)

Buckets under 20 turns are ignored. Per task × step: **local-model** (text-only or
read/search-only steps with short outputs, not on Haiku) · **script-it** (read-like
connector calls — search/fetch/get/list/read/query/find — excluding shell, browser,
desktop and Cowork servers) · **downshift-subagent** (subagents on Opus/Fable →
Haiku 5.5, re-priced) · **codex** (heavy edit turns on a top tier). Per task:
**downshift-scheduled** (≥3 runs mostly on Opus/Fable → Sonnet 5.5, re-priced) and
**other-account** (top 5 scheduled tasks by tokens; frees limit, saves no money).
`savingsEstimate` takes, per task, the larger of the whole-task saving and the sum of
its step savings, so overlapping candidates don't inflate the headline.
Re-pricing assumes the same tokens on the cheaper model — a lead to test, not a result.

## Decisions log

- 2026-07-09 — session usage built by a Codex worker per spec; public rows hash
  namespaced skills and all MCP labels; local report keeps clear labels.
- 2026-11-04 — revival (Stonly): **background sweep** instead of an in-session log
  step (every session covered, no token cost); **browser limits snapshot every 4h**;
  **extend the Node engine** here, not mlx-monitor; **private view = private claude.ai
  Dashboard** (aggregated task/step labels uploaded; prompts never). **Publish Cowork
  rows to the public log** (approved; backfill of 19,561 rows pushed as `5240ccb`).
- 2026-11-04 — P0 repaired the local clone (missing commit/blob; `git fetch
  --refetch` + ff). P1 Cowork scan + streaming reader (a ~700 MB transcript broke
  `readFileSync` with `ERR_STRING_TOO_LONG`). P2 pricing. P3 ledger. P4 scorer.
  P5 Dashboard. P6 launchd sweep + 4h task.
- 2026-11-04 — reading other sessions' raw transcript/audit content into a chat was
  blocked by the auto-mode classifier; code that extracts only labels into the
  private ledger is the pattern to keep.

- 2026-11-04 — Dashboard v2 with client-side filters (Option A) + multitenant sync
  through this repo, encrypted (owner chose encrypted-in-public over a private repo,
  and "always hashed" for other people). Recipient key fingerprint
  `006d2850ff552a910b64664cb30c32cfd2b4f6c7c2a476cb10805c4ef6428f53`.

- 2026-12-12 — Claude Duet in use (Stonly). Added `usage-fields.js`: model-scoped
  weekly limit from `limits[]` (the dashboard's "Weekly Sonnet" line had been empty
  since `seven_day_sonnet` went null), per-product weekly split, Duet credit fields.
  `weekly_sonnet_*` kept as they were; the public dashboard back-fills old rows from
  `raw` (one implementation, UMD like `score.js`). Documented the cloud-surface gap.
  Duet credit stays out of the card's "worst" severity: running it down moves work
  onto plan limits rather than blocking.
- 2026-12-12 — private Dashboard gets the limit snapshots (Stonly: "yes" to joining
  the two views). New `limits.js` + `limits` dataset + Plan limits section; the 4h
  task's Part B now uploads four files. Duet's key in the product split is
  `claude_duet` (seen in the log). Public and private dashboards stay separate pages:
  the public one is the federation view, the private one is the owner's.
- 2026-12-13 — the private Dashboard is for the whole team (Stonly). Limits and
  subscription value are per person: account links travel in the encrypted day
  files; seats are per tenant in `seats.json` (overage = that tenant's own snapshots;
  `limits_account` optional, narrows the owner to the Team org). Team setup prompt
  rewritten in `.claude/skills/log-session-usage/SETUP-NEW-MACHINE.md`: session sweep
  + limits task every 4h at a random minute (replaces the older hourly
  `federation-usage-log-hourly` prompt, which the new one updates in place). Sharing
  the dashboard exposes the owner's clear labels and the team bill to every viewer.
- 2026-12-21 — `limits.csv` had been frozen since 2026-12-12: its code sat unmerged on
  the local branch `private-dashboard-limits`, and `main`'s `collect` left the old file
  in place without an error. Squash-merged here (Stonly approved), with a CLI test that
  `collect` writes the file. The snapshot task now checks the age of `limits.csv`, not
  only that it exists. Stonly's snapshot went from every 4h to daily the same day;
  the teammate setup prompt still says every 4h.

## Open items

- [ ] Tell roscel (spec owner) this node snapshots daily (every 4h until 2026-12-21), not hourly.
- [ ] README still says "Codex.ai" for "Claude.ai" in places (stray find-and-replace).
- [ ] Codex sessions as a third source; second Cowork account appears automatically
      once used on this Mac (path key = account/org).
- [ ] Tune `RULES` after the first moves are tried; record outcomes here.
- [x] Show the limits snapshot series on the private Dashboard (2026-12-12, Plan limits).
- [x] Private Dashboard: size Duet + chat use with no local transcript (2026-12-12, from
      claude.ai's product split).
- [ ] `team_bill.json` and `seats.json` are hand-made snapshots: refresh when seats or
      prices change (or add a monthly read of claude.ai Billing to the snapshot task).
- [ ] Add each teammate's seat to `seats.json` once their first day syncs (and the
      TS Team machine's, if it is still used).
- [ ] Decide whether the owner's labels should be hashed while the dashboard is
      shared with the team.
- [ ] Teammates' older envelopes carry no links; only days closed after they pull
      this code link their limits.
- [ ] Limits are now sampled once a day, so most 5-hour peaks are missed; go back to
      several runs a day if that view turns out to matter.
- [ ] The Duet credit ends 2027-01-08; after that the `duet_credit_*` fields go null
      and the weekly % is the whole story again. Re-check the key if it reappears.
- [ ] Watch whether Duet gets its own `seven_day_breakdown` key or lands in `other`.

## Budget line for Standup 3.0 (2027-01-01)

`budget.js` (tests: `test/budget.test.js`) turns `local/dashboard/facts.csv` + `team_bill.json` into
`local/dashboard/budget.json` (gitignored, so no dollar figures reach this shared repo) and prints one
Notion line for the Budget section of the Standup 3.0 page (447e969a584781c6a2e7c0b6dae621fd).
Monthly fields: build_hours (distinct hours with interactive/code/dispatched activity, own tenant),
automation_hours (scheduled), claude_bill_usd (seat invoice + usage credits; `claude_bill_complete`
false until the seat invoice is in team_bill.json), api_equiv_usd. Known gaps, stated in the line
itself: claude.ai chat/cloud sessions, other machines, API-key (console) and OpenAI bills are not
counted. team_bill.json is filled by hand from claude.ai Billing (last read 2026-12-13), so the
current month's bill lags. Ceiling and cap numbers are set by the team (Standup 3.0 bead su3-2q5.5).
Planned wiring (at Standup 3.0 cutover, needs SB's OK): federation-usage-snapshot-4h Part B runs
`node budget.js` after `sync.js collect` and swaps the Notion callout that starts `<b>AI budget — as of`.
