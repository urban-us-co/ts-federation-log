// limits.js — PRIVATE: claude.ai limit snapshots as a Dashboard dataset
// (local/dashboard/limits.csv), so the private "Claude usage map" can put plan
// limits beside the token ledger (2026-12; team-wide since 2026-12-13).
//
// Source: data/usage-log.jsonl (the public, anonymized log). A snapshot is kept
// only when its hashed user|org is LINKED to a person (tenant) on the dashboard:
// the owner's Mac links its own Cowork folders; every other contributing machine
// sends its links inside its encrypted day files (accountLinks, via sync.js push).
// Each kept row gets that person's tenant and the account label their facts use
// (hashed with their own salt when their labels are hashed), so the page lines a
// snapshot up with the same person's API-priced work.

const fs = require('fs');
const path = require('path');
const { anonId } = require('./lib');
const { hmacLabel } = require('./facts');
const uf = require('./usage-fields');

const LINK_KEY = /^[0-9a-f]{12}\|[0-9a-f]{12}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Weekly use by product: claude_code and cowork leave local transcripts; every
// other product (chat, Claude Duet, other, anything new) doesn't.
const LOCAL_PRODUCTS = ['claude_code', 'cowork'];
// claude.ai names Duet "claude_duet" (seen in the log since 2026-12; a row is
// only sent for a product used that week).
const KNOWN_PRODUCTS = ['claude_code', 'cowork', 'chat', 'claude_duet', 'other'];

const BASE_COLUMNS = [
  'ts', 'series', 'tenant', 'account',
  'five_hour_pct', 'weekly_all_pct', 'weekly_all_resets_at',
  'weekly_scoped_pct', 'weekly_scoped_model',
  'spend_used_usd', 'spend_limit_usd',
  'duet_credit_used_usd', 'duet_credit_limit_usd', 'duet_credit_pct',
  'duet_credit_resets_at', 'duet_credit_daily_remaining_usd', 'duet_credit_ends_at',
];

// "<user_id>|<org_id>" -> facts account key, from the Cowork folder layout
// <root>/<account-uuid>/<org-uuid>/. Only folder names are read.
function localAccounts(coworkRoot) {
  const map = new Map();
  if (!coworkRoot || !fs.existsSync(coworkRoot)) return map;
  for (const acct of fs.readdirSync(coworkRoot)) {
    if (!UUID.test(acct)) continue;
    let orgs = [];
    try { orgs = fs.readdirSync(path.join(coworkRoot, acct)); } catch { continue; }
    for (const org of orgs) {
      if (!UUID.test(org)) continue;
      map.set(`${anonId(acct)}|${anonId(org)}`, `${acct.slice(0, 8)}/${org.slice(0, 8)}`);
    }
  }
  return map;
}

// This machine's links for its encrypted day files: [{limits_key, account}], the
// account label exactly as this machine's facts carry it (policy = the tenant's
// {labels, salt}). limits_key is the public log's own hashed user|org, so the
// links reveal nothing the public log doesn't, beyond tying it to the person.
function accountLinks(coworkRoot, policy = {}) {
  const hashed = policy.labels === 'hashed';
  if (hashed && !policy.salt) throw new Error('hashed labels need a salt');
  return [...localAccounts(coworkRoot)].map(([limits_key, key8]) => ({
    limits_key,
    account: hashed ? hmacLabel(policy.salt, key8) : key8,
  }));
}

// Links received from other machines are data from teammates: keep only the
// expected shape.
function cleanLinks(list) {
  return (Array.isArray(list) ? list : []).filter((l) => l && LINK_KEY.test(String(l.limits_key))
    && typeof l.account === 'string' && l.account.length > 0 && l.account.length <= 64);
}

function readLog(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip a corrupt line */ }
  }
  return out;
}

const precise = (v, fallback) => (typeof v === 'number' && isFinite(v) ? v : fallback);

// links: Map "<user_id>|<org_id>" -> {tenant, account} (or a bare account string,
// the single-owner form, which leaves tenant empty).
function buildLimits(logRows, links) {
  const products = new Set(KNOWN_PRODUCTS);
  const rows = [];
  for (const r of logRows) {
    const link = links.get(`${r.user_id}|${r.org_id}`);
    if (!link || !r.ts) continue;
    const account = typeof link === 'string' ? link : link.account;
    const tenant = typeof link === 'string' ? null : link.tenant || null;
    const raw = r.raw || {};
    const d = uf.derive(raw);
    const row = {
      ts: r.ts,
      series: r.org_name || account,
      tenant,
      account,
      // Prefer the unrounded figure claude.ai also sends; flatten keeps the rounded one.
      five_hour_pct: precise(raw.five_hour && raw.five_hour.utilization_precise, r.five_hour_pct),
      weekly_all_pct: precise(raw.seven_day && raw.seven_day.utilization_precise, r.weekly_all_pct),
      weekly_all_resets_at: r.weekly_all_resets_at || null,
      spend_used_usd: r.spend_used_usd,
      spend_limit_usd: r.spend_limit_usd,
    };
    for (const c of BASE_COLUMNS) if (!(c in row)) row[c] = d[c] === undefined ? null : d[c];
    for (const key of Object.keys(d.weekly_products || {})) {
      products.add(key);
      row[`wk_${key}_share`] = d[`wk_${key}_share`];
    }
    rows.push(row);
  }
  rows.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const columns = [...BASE_COLUMNS, ...[...products].map((k) => `wk_${k}_share`)];
  return { rows, columns };
}

module.exports = { localAccounts, accountLinks, cleanLinks, readLog, buildLimits, BASE_COLUMNS, LOCAL_PRODUCTS, KNOWN_PRODUCTS };
