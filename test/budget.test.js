const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCsv, buildBudget, notionLine, ownTenant } = require('../budget');

const CSV = [
  'ts_hour,tenant,machine,account,kind,task,step,model,tier,turns,input,output,cache_read,cache_write,tokens,cost_usd,cost_sonnet,cost_haiku',
  '2026-12-01T10:00Z,me,m1,a,interactive,"code:~/Projects/A, B",tools:Read,opus,opus,1,1,1,1,1,4,1.50,0,0',
  '2026-12-01T10:00Z,me,m1,a,code,x,tools:Bash,opus,opus,1,1,1,1,1,4,0.50,0,0',
  '2026-12-01T11:00Z,me,m1,a,scheduled,x,tools:Bash,opus,opus,1,1,1,1,1,4,2.00,0,0',
  '2026-12-02T09:00Z,other,m2,a,interactive,x,tools:Bash,opus,opus,1,1,1,1,1,4,9.00,0,0',
  '2027-01-01T09:00Z,me,m1,a,dispatched,x,tools:Bash,opus,opus,1,1,1,1,1,4,1.00,0,0',
].join('\n');

test('parseCsv keeps quoted commas in one cell', () => {
  const rows = parseCsv(CSV);
  assert.equal(rows[0].task, 'code:~/Projects/A, B');
  assert.equal(rows[0].cost_usd, '1.50');
});

test('buildBudget counts distinct build and automation hours for the own tenant only', () => {
  const rows = buildBudget({
    facts: parseCsv(CSV),
    teamBill: [{ month: '2026-12', seat_invoice_usd: 575, usage_credits_usd: 51.05 }, { month: '2027-01', seat_invoice_usd: null, usage_credits_usd: 0 }],
    tenant: 'me',
  });
  const dec = rows.find((r) => r.month === '2026-12');
  assert.equal(dec.build_hours, 1, 'interactive + code in the same hour count once');
  assert.equal(dec.automation_hours, 1);
  assert.equal(dec.api_equiv_usd, 4, "other tenant's $9 excluded");
  assert.equal(dec.claude_bill_usd, 626.05);
  assert.equal(dec.claude_bill_complete, true);
  const jan = rows.find((r) => r.month === '2027-01');
  assert.equal(jan.build_hours, 1);
  assert.equal(jan.claude_bill_complete, false);
});

test('notionLine names last month and month to date, and states what is not counted', () => {
  const rows = buildBudget({ facts: parseCsv(CSV), teamBill: [{ month: '2026-12', seat_invoice_usd: 575, usage_credits_usd: 51.05 }], tenant: 'me' });
  const line = notionLine(rows, '2027-01-02');
  assert.match(line, /^<b>AI budget — as of Jan 2<\/b>/);
  assert.match(line, /Dec 2026: \$626 Claude bill · 1 build hrs/);
  assert.match(line, /month to date: n\/a Claude bill \(invoice pending\)/);
  assert.match(line, /not claude\.ai chat, API-key or OpenAI bills/);
});

test('ownTenant picks the tenant marked own', () => {
  assert.equal(ownTenant([{ tenant: 'x', own: false }, { tenant: 'me', own: true }]), 'me');
  assert.equal(ownTenant([]), null);
});
