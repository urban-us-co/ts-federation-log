const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const uf = require('../usage-fields');
const { flatten } = require('../lib');

// Shape of a late-2026 /usage payload (values invented; no real account data).
const current = () => ({
  five_hour: { utilization: 1, resets_at: '2026-12-13T02:00:00Z' },
  seven_day: { utilization: 4, resets_at: '2026-12-19T05:00:00Z' },
  seven_day_sonnet: null,
  maple_sundial: {
    utilization: 5.5, limit_dollars: 500, used_dollars: 27.5, resets_at: '2026-12-19T05:00:00Z',
    daily_limit_dollars: 75, daily_remaining_dollars: 41.6, ends_at: '2027-01-09T07:59:59Z',
  },
  limits: [
    { kind: 'session', percent: 1, percent_precise: 0.7 },
    { kind: 'weekly_all', percent: 4, percent_precise: 3.9 },
    { kind: 'weekly_scoped', percent: 0, percent_precise: 0, resets_at: '2026-12-19T05:00:00Z',
      scope: { model: { id: null, display_name: 'Fable' }, surface: null } },
  ],
  seven_day_breakdown: { rows: [
    { key: 'claude_code', display_name: 'Claude Code', percent: 2, percent_of_limit: 0 },
    { key: 'cowork', display_name: 'Cowork', percent: 98, percent_of_limit: 4 },
    { key: 'duet', display_name: 'Claude Duet', percent: 0, percent_of_limit: 0 },
  ] },
});

test('model-scoped weekly limit comes from limits[] when seven_day_sonnet is gone', () => {
  const d = uf.derive(current());
  assert.equal(d.weekly_scoped_pct, 0);
  assert.equal(d.weekly_scoped_model, 'Fable');
  assert.equal(d.weekly_scoped_resets_at, '2026-12-19T05:00:00Z');
});

test('older payloads fall back to seven_day_sonnet', () => {
  const d = uf.derive({ seven_day_sonnet: { utilization: 37, resets_at: 'x' } });
  assert.deepEqual([d.weekly_scoped_pct, d.weekly_scoped_model], [37, 'Sonnet']);
});

test('Duet credit fields, and the shape fallback if the internal key is renamed', () => {
  const d = uf.derive(current());
  assert.deepEqual(
    [d.duet_credit_used_usd, d.duet_credit_limit_usd, d.duet_credit_pct, d.duet_credit_daily_limit_usd, d.duet_credit_ends_at],
    [27.5, 500, 5.5, 75, '2027-01-09T07:59:59Z'],
  );
  const u = current();
  u.new_codename = u.maple_sundial; delete u.maple_sundial;
  assert.equal(uf.derive(u).duet_credit_used_usd, 27.5);
  // two credit-shaped objects and no known key: ambiguous, so nothing is guessed
  u.other_codename = { ...u.new_codename };
  assert.equal(uf.derive(u).duet_credit_used_usd, null);
});

test('weekly use by product, including a product added later; keys sanitized', () => {
  const u = current();
  u.seven_day_breakdown.rows.push({ key: 'Bad Key<script>', display_name: 'x', percent: 1, percent_of_limit: 1 });
  const d = uf.derive(u);
  assert.equal(d.wk_cowork_pct, 4);
  assert.equal(d.wk_cowork_share, 98);
  assert.equal(d.wk_duet_pct, 0);
  assert.equal(d.weekly_products.duet, 'Claude Duet');
  assert.ok(Object.keys(d).every((k) => /^[a-z0-9_]+$/.test(k)));
});

test('empty or missing payload gives nulls, never throws', () => {
  for (const u of [undefined, {}, { limits: 'x', seven_day_breakdown: { rows: null } }]) {
    const d = uf.derive(u);
    assert.equal(d.weekly_scoped_pct, null);
    assert.equal(d.duet_credit_used_usd, null);
    assert.deepEqual(d.weekly_products, {});
  }
});

test('flatten adds the derived fields and keeps the old ones', () => {
  const row = flatten({ ts: 't', org_uuid: 'o', user_uuid: 'u', raw: current() });
  assert.equal(row.weekly_sonnet_pct, null);      // unchanged meaning
  assert.equal(row.weekly_scoped_model, 'Fable');
  assert.equal(row.duet_credit_used_usd, 27.5);
  assert.equal(row.wk_cowork_pct, 4);
  assert.ok(row.raw);
});

test('backfill fills old rows from raw without overwriting existing values', () => {
  const old = { ts: 't', weekly_scoped_pct: 99, raw: current() };
  uf.backfill(old);
  assert.equal(old.weekly_scoped_pct, 99);
  assert.equal(old.duet_credit_used_usd, 27.5);
  assert.equal(uf.backfill({ ts: 't' }).duet_credit_used_usd, undefined);
});

test('dashboard loads the shared extractor before its own script', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'dashboard.html'), 'utf8');
  assert.ok(html.indexOf('<script src="usage-fields.js"></script>') > -1);
  assert.ok(html.indexOf('usage-fields.js') < html.indexOf('const METRICS'));
});
