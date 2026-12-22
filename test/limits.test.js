const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { anonId } = require('../lib');
const { localAccounts, accountLinks, cleanLinks, buildLimits, BASE_COLUMNS } = require('../limits');
const { toCsv, hmacLabel } = require('../facts');

const ACCT = '11111111-2222-3333-4444-555555555555';
const ORG = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function coworkRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'limits-'));
  fs.mkdirSync(path.join(root, ACCT, ORG, 'local_session'), { recursive: true });
  fs.mkdirSync(path.join(root, 'not-a-uuid', ORG), { recursive: true });
  fs.writeFileSync(path.join(root, ACCT, 'stray-file.json'), '{}');
  return root;
}

const logRow = (over = {}) => ({
  ts: '2026-12-12T21:28:32Z', user_id: anonId(ACCT), org_id: anonId(ORG), user_name: 'Person', org_name: 'Org',
  five_hour_pct: 1, weekly_all_pct: 4, weekly_all_resets_at: '2026-12-19T05:00:00Z', spend_used_usd: 10, spend_limit_usd: 400,
  raw: {
    five_hour: { utilization: 1, utilization_precise: 0.7 },
    seven_day: { utilization: 4, utilization_precise: 3.9 },
    maple_sundial: { utilization: 5.5, limit_dollars: 500, used_dollars: 27.5, daily_limit_dollars: 75, daily_remaining_dollars: 40, ends_at: '2027-01-09T07:59:59Z', resets_at: '2026-12-19T05:00:00Z' },
    seven_day_breakdown: { rows: [{ key: 'cowork', percent: 90 }, { key: 'claude_design', display_name: 'Design', percent: 10 }] },
  },
  ...over,
});

test('localAccounts maps hashed user|org to the facts account key from folder names only', () => {
  const m = localAccounts(coworkRoot());
  assert.deepEqual([...m.entries()], [[`${anonId(ACCT)}|${anonId(ORG)}`, '11111111/aaaaaaaa']]);
  assert.equal(localAccounts(null).size, 0);
  assert.equal(localAccounts(path.join(os.tmpdir(), 'no-such-dir-xyz')).size, 0);
});

test('buildLimits keeps only this Mac\'s accounts, prefers precise figures, adds Duet and product columns', () => {
  const accounts = localAccounts(coworkRoot());
  const { rows, columns } = buildLimits([
    logRow({ ts: '2026-12-12T22:00:00Z' }),
    logRow(),
    logRow({ user_id: 'someoneelse0', org_name: 'Other person' }),
  ], accounts);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ts, '2026-12-12T21:28:32Z'); // sorted
  const r = rows[0];
  assert.deepEqual([r.account, r.series, r.five_hour_pct, r.weekly_all_pct], ['11111111/aaaaaaaa', 'Org', 0.7, 3.9]);
  assert.deepEqual([r.duet_credit_used_usd, r.duet_credit_limit_usd, r.duet_credit_daily_remaining_usd], [27.5, 500, 40]);
  assert.equal(r.wk_cowork_share, 90);
  assert.equal(r.wk_claude_design_share, 10);
  assert.deepEqual(columns.slice(0, BASE_COLUMNS.length), BASE_COLUMNS);
  for (const k of ['wk_cowork_share', 'wk_chat_share', 'wk_claude_duet_share', 'wk_claude_design_share']) assert.ok(columns.includes(k), k);
  assert.ok(!columns.some((c) => /user|email|uuid|raw/.test(c)), 'no identity or raw payload columns');
  const csv = toCsv(rows, columns);
  assert.equal(csv.split('\n')[0], columns.join(','));
});

test('accountLinks label the account the way that machine\'s facts do', () => {
  const root = coworkRoot();
  const key = `${anonId(ACCT)}|${anonId(ORG)}`;
  assert.deepEqual(accountLinks(root, { labels: 'clear' }), [{ limits_key: key, account: '11111111/aaaaaaaa' }]);
  assert.deepEqual(accountLinks(root, { labels: 'hashed', salt: 'pepper' }), [{ limits_key: key, account: hmacLabel('pepper', '11111111/aaaaaaaa') }]);
  assert.throws(() => accountLinks(root, { labels: 'hashed' }), /salt/);
  assert.deepEqual(cleanLinks([{ limits_key: key, account: 'a' }, { limits_key: 'x|y', account: 'a' }, { limits_key: key, account: 7 }, null]), [{ limits_key: key, account: 'a' }]);
});

test('team links put each kept snapshot under its person', () => {
  const links = new Map([[`${anonId(ACCT)}|${anonId(ORG)}`, { tenant: 'tenant000001', account: 'xhashedacct1' }]]);
  const { rows } = buildLimits([logRow()], links);
  assert.deepEqual([rows[0].tenant, rows[0].account], ['tenant000001', 'xhashedacct1']);
});

test('rows without precise figures fall back to the flattened ones', () => {
  const row = logRow();
  row.raw = {};
  const { rows } = buildLimits([row], localAccounts(coworkRoot()));
  assert.deepEqual([rows[0].five_hour_pct, rows[0].weekly_all_pct, rows[0].duet_credit_used_usd], [1, 4, null]);
});
