#!/usr/bin/env node
// budget.js — monthly AI spend and build hours for the Standup 3.0 "Budget" section.
//
// Reads the files the hourly sweep already writes to local/dashboard/ (all gitignored):
//   facts.csv       hourly token/cost rows (ts_hour, tenant, kind, cost_usd, ...)
//   team_bill.json  monthly Claude Team invoice + usage-credit purchases
// Writes local/dashboard/budget.json (gitignored) and prints the one-line Notion summary.
//
// Definitions (decided 2027-01-01, Standup 3.0 bead su3-2q5.5):
//   build_hours       distinct clock hours with interactive, code or dispatched activity
//                     on this Mac's own tenant (people building with Claude).
//   automation_hours  distinct clock hours with scheduled-task activity.
//   claude_bill_usd   seat invoice + usage credits bought that month (actual dollars).
//   api_equiv_usd     token value at API prices (what the same usage would cost on the API).
// Limits: only this Mac's Cowork/Claude Code sessions are in facts.csv; claude.ai chat and
// other people's machines are not counted, and API-key (console) and OpenAI bills are not in
// team_bill.json. The summary says so.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const BUILD_KINDS = new Set(['interactive', 'code', 'dispatched']);

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const head = lines[0].split(',');
  return lines.slice(1).map((line) => {
    // facts.csv task/step fields can contain commas inside quotes; split quote-aware.
    const cells = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q;
      } else if (c === ',' && !q) { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur);
    const row = {};
    head.forEach((h, i) => { row[h] = cells[i]; });
    return row;
  });
}

function ownTenant(tenants) {
  const own = (tenants || []).find((t) => t.own);
  return own ? own.tenant : null;
}

function buildBudget({ facts, teamBill, tenant }) {
  const months = new Map();
  const get = (m) => {
    if (!months.has(m)) months.set(m, { month: m, build: new Set(), auto: new Set(), api: 0 });
    return months.get(m);
  };
  for (const r of facts) {
    if (tenant && r.tenant !== tenant) continue;
    const m = (r.ts_hour || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) continue;
    const e = get(m);
    if (BUILD_KINDS.has(r.kind)) e.build.add(r.ts_hour);
    else if (r.kind === 'scheduled') e.auto.add(r.ts_hour);
    e.api += Number(r.cost_usd) || 0;
  }
  const bill = new Map((teamBill || []).map((b) => [b.month, b]));
  const all = new Set([...months.keys(), ...bill.keys()]);
  return [...all].sort().map((m) => {
    const e = months.get(m);
    const b = bill.get(m);
    const seat = b && b.seat_invoice_usd != null ? b.seat_invoice_usd : null;
    const credits = b && b.usage_credits_usd != null ? b.usage_credits_usd : null;
    return {
      month: m,
      build_hours: e ? e.build.size : 0,
      automation_hours: e ? e.auto.size : 0,
      claude_seat_usd: seat,
      claude_credits_usd: credits,
      claude_bill_usd: seat == null && credits == null ? null : round2((seat || 0) + (credits || 0)),
      claude_bill_complete: seat != null,
      api_equiv_usd: e ? round2(e.api) : 0,
    };
  });
}

function round2(n) { return Math.round(n * 100) / 100; }
function usd(n) { return n == null ? 'n/a' : `$${Math.round(n).toLocaleString('en-US')}`; }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthName(m) { return MON[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4); }

// One line for Notion: the last complete month plus the current month to date.
function notionLine(rows, asOf) {
  const cur = asOf.slice(0, 7);
  const done = rows.filter((r) => r.month < cur).pop();
  const now = rows.find((r) => r.month === cur);
  const part = (r, label) => r
    ? `${label}: ${usd(r.claude_bill_usd)} Claude bill${r.claude_bill_complete ? '' : ' (invoice pending)'} · ${r.build_hours} build hrs · ${r.automation_hours} automation hrs · ${usd(r.api_equiv_usd)} API-equivalent`
    : `${label}: n/a`;
  return `<b>AI budget — as of ${MON[Number(asOf.slice(5, 7)) - 1]} ${Number(asOf.slice(8, 10))}</b> · ${part(done, done ? monthName(done.month) : 'last month')} · ${part(now, 'month to date')} · ceiling and cap: set by the team · counts this Mac's Claude work only (not claude.ai chat, API-key or OpenAI bills)`;
}

function main() {
  const dir = path.join(__dirname, 'local', 'dashboard');
  const facts = parseCsv(fs.readFileSync(path.join(dir, 'facts.csv'), 'utf8'));
  const teamBill = JSON.parse(fs.readFileSync(path.join(dir, 'team_bill.json'), 'utf8'));
  let tenants = [];
  try { tenants = JSON.parse(fs.readFileSync(path.join(dir, 'tenants.json'), 'utf8')); } catch { /* optional */ }
  const rows = buildBudget({ facts, teamBill, tenant: ownTenant(tenants) });
  const asOf = new Date().toISOString().slice(0, 10);
  const line = notionLine(rows, asOf);
  fs.writeFileSync(path.join(dir, 'budget.json'), JSON.stringify({ generated_at: new Date().toISOString(), rows, notion_line: line }, null, 1));
  console.log(line);
}

if (require.main === module) main();
module.exports = { parseCsv, buildBudget, notionLine, ownTenant };
