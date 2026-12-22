# Add a teammate (or a machine) to the Claude usage map

This is the current setup for the team (2026-12-13). It replaces the older
"hourly `federation-usage-log-hourly`" prompt, which only logged claude.ai limits.
Paste the prompt below into Claude (Cowork or Claude Code desktop) on the
teammate's Mac. It sets up two things:

1. **Hourly session sweep** (launchd, no model usage): this Mac's Claude Code and
   Cowork token totals, so the dashboard can show what the work would have cost at
   API prices and what could move somewhere cheaper.
2. **Limits snapshot every 4 hours** (a Cowork scheduled task with Claude in
   Chrome): this person's claude.ai 5-hour / weekly limits, extra-usage spend and
   Claude Duet credit, so the dashboard can show their plan limits and weigh their
   API-priced work against what their seat and overage actually cost.

The two are joined automatically: each machine's encrypted day file carries a link
from its (hashed) claude.ai account to its (hashed) usage, so a teammate shows up
under "Plan limits" and "Subscription value" from the first day after setup.

## Before you send the prompt (dashboard owner)

- Add the person's GitHub account as a collaborator on `urban-us-co/ts-federation-log`
  (both jobs push directly; without push access they'd open a pull request every run).
- Share the "Claude usage map" dashboard with them in claude.ai. Everyone who can
  open it can read its attached files: every person's costs, the owner's own task
  names (the owner's machine uses clear labels), and the whole-team bill.
- Send the recipient key fingerprint over a separate channel (Slack DM, not email):
  `006d2850ff552a910b64664cb30c32cfd2b4f6c7c2a476cb10805c4ef6428f53`
- After their first day syncs, add their seat to `local/dashboard/seats.json` on the
  owner's Mac (their person id is in
  `local/dashboard/tenants.json`; use the monthly price from claude.ai Billing) and re-upload it to the dashboard's `seats` dataset. Until
  then the page lists them under "no seat on file".

## What a teammate's Mac shares

- **Public, anonymized:** closed-hour token/cost rollups in
  `data/session-usage-log.jsonl`, and one row per claude.ai org per snapshot in
  `data/usage-log.jsonl` (ids and emails hashed by `import.js`; a PII gate refuses to
  commit an email address).
- **Encrypted to the dashboard owner only:** one file per closed day under
  `tenants/<person>/<machine>/`, with task, skill, connector and account names
  HMAC-hashed using a salt that never leaves the Mac, plus the account link above.
- **Never:** prompts, messages, file contents, the salt, or anything in `local/`.

---

```text
Set up this Mac to contribute to the Third Sphere "Claude usage map"
(repo urban-us-co/ts-federation-log). Two parts: an hourly background sweep of my
local Claude Code and Cowork session totals (no model usage), and a scheduled task
every 4 hours that logs my claude.ai plan limits from my logged-in Chrome.

Work on the Mac itself (Desktop Commander or the local terminal tool, not a
sandbox). Stop and ask me whenever a step fails; don't work around a check.

1. Ask me for: (a) the email I use for claude.ai, (b) the display name to show on
   the dashboard, (c) the recipient key fingerprint the dashboard owner sent me.
   Don't guess any of them.
2. Prerequisites: `node --version` (needs 18+), `git --version`, `gh auth status`.
   If gh isn't logged in, ask me to run `gh auth login` and wait.
3. Find or clone the repo: `find ~ -maxdepth 6 -type d -name ts-federation-log 2>/dev/null`
   and confirm `git -C <dir> remote get-url origin` is urban-us-co/ts-federation-log.
   If none, ask me where to put it, then
   `git clone https://github.com/urban-us-co/ts-federation-log.git`. Call it REPO and
   print the path. Then `cd REPO && git pull --rebase --autostash origin main`.
4. Session sweep — from REPO run:
   .claude/skills/log-session-usage/scripts/onboard.sh \
     --identity "<my claude.ai email>" --name "<my display name>" \
     --fingerprint <the fingerprint I gave you> --labels hashed
   If it says I have no push access, tell me to ask the dashboard owner for
   collaborator access and stop. If the fingerprint check fails, stop: never edit the
   key or the fingerprint. Show me the last lines of REPO/local/sweep.log; success
   looks like "Imported N new row(s)", "encrypted N closed day(s)" and "pushed directly".
5. Limits snapshot — use the scheduled-tasks tools. If a task with id
   "federation-usage-log-hourly" or "federation-usage-snapshot-4h" already exists,
   UPDATE that one (prompt and schedule) instead of creating a second. Otherwise
   create id "federation-usage-snapshot-4h". Schedule: every 4 hours at a minute you
   pick at random between 5 and 55 (so teammates don't push at the same moment),
   e.g. cron "<minute> 1-21/4 * * *". Use this exact prompt, with the real REPO path:

   ---
   Log my claude.ai plan limits to the ts-federation-log time series.
   REPO: <ABSOLUTE REPO PATH>
   Run shell commands on the Mac (Desktop Commander start_process), not in a sandbox.
   1. Sync: cd "$REPO" && git pull --rebase --autostash origin main. The log is
      append-only: rebase, never merge. On a conflict in data/*.jsonl keep both
      sides' lines and `git rebase --continue`, or `git rebase --abort` and go on.
   2. Claude in Chrome: list_connected_browsers. If none, or /api/account below is
      empty or errors, SKIP: report "gathering unavailable, skipped", no error, no
      commit. Use ONLY javascript_tool on claude.ai (never screenshot, get_page_text
      or read_page there: they hang). Open a new tab at https://claude.ai/new.
   3. In one javascript_tool call, with top-level await (no IIFE):
      const ts=new Date().toISOString();
      const acct=await fetch('/api/account',{credentials:'include',headers:{accept:'application/json'}}).then(r=>r.json());
      const orgs=(acct.memberships||[]).map(m=>({uuid:m.organization.uuid,name:m.organization.name}));
      const recs=[]; for(const o of orgs){const u=await fetch(`/api/organizations/${o.uuid}/usage`,{credentials:'include',headers:{accept:'application/json'}}).then(r=>r.json()); if(!u||!u.five_hour)continue; recs.push({ts,recorded_by:"scheduled",user_uuid:acct.uuid,user_email:acct.email_address,user_name:acct.full_name,org_uuid:o.uuid,org_name:o.name,raw:u});}
      window.__snap=recs.map(r=>JSON.stringify(r)).join("\n");
      JSON.stringify({ts,n:recs.length,totalLen:window.__snap.length})
   4. Pull window.__snap back in slices under 900 characters (slice(0,900),
      slice(900,1800), ...), join them, and check joined length === totalLen and
      every line JSON.parses. On a mismatch don't import; report it.
   5. Write the joined lines to /tmp/usage-<ts>.jsonl (OUTSIDE the repo: it holds
      my raw email and ids), then:
      cd "$REPO" && .claude/skills/log-usage/scripts/log_and_push.sh /tmp/usage-<ts>.jsonl && rm -f /tmp/usage-<ts>.jsonl
      The helper anonymizes, refuses to commit if an email slips through (never
      force past its exit 2), commits and pushes. Close the tab you opened.
   REPORT in one short block: orgs captured with 5-hour %, weekly %, extra-usage
   spend %, Claude Duet credit used (if present), rows added, commit hash, or
   "skipped". Post nowhere else.
   ---
6. Tell me to click "Run now" once on that task in the Scheduled sidebar, so the
   Chrome and shell approvals are stored and later runs don't stop for them, and
   that the Claude app and a Chrome logged in to claude.ai need to be open when it
   fires (otherwise it skips quietly).
7. Report: my tenant id and machine id (from REPO/local/tenant.json — never print
   the salt), what the first sweep did, the task id and its schedule, and remind me
   to (a) back up REPO/local/tenant.json, and (b) tell the dashboard owner my display
   name and whether my Team seat is premium or standard.

Rules: never commit or upload anything in REPO/local/; never change --labels to
clear; never edit tenants/recipient.pub.pem; never print my email, salt or raw
snapshot into a commit, a PR or a chat message.
```

## Your own second machine

Same prompt, with your own claude.ai email (so your series stays one person) and
`--labels clear` if you want your own names readable on the dashboard. Only the
machine holding `local/recipient.key.pem` builds the dashboard; don't copy the
private key elsewhere unless that machine should take over the dashboard. Only one
of your machines needs the limits task (it logs the account, not the machine).
