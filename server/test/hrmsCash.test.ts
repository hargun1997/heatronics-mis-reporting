// Off-roll cash pay: rounding to ₹10, note count, carry into next month, Tally XML. Synthetic people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryFrom, cashPlan, cashXml, notesFor, pickCashLedgers, roundTo10 } from '../../client/src/data/hrms/cash';
import { blankEmployee, blankMarks, buildPayroll, type Employee, type MonthAttendance } from '../../client/src/data/hrms/model';

test('roundTo10 rounds half up to the nearest ₹10', () => {
  assert.equal(roundTo10(13324), 13320);
  assert.equal(roundTo10(13325), 13330);
  assert.equal(roundTo10(13330), 13330);
  assert.equal(roundTo10(4), 0);
});

test('notesFor uses the fewest notes', () => {
  assert.deepEqual(notesFor(13330), { 500: 26, 200: 1, 100: 1, 20: 1, 10: 1 });
  assert.deepEqual(notesFor(0), {});
});

function emp(id: string, name: string, type: Employee['type'], basic: number): Employee {
  return { ...blankEmployee([], type, '2026-01-01T00:00:00.000Z'), id, code: id.toUpperCase(), name, status: 'active', doj: '2024-01-01', basic, pfOn: type === 'onroll', esiOn: false };
}

test('cash plan, carry into next month and Tally XML', () => {
  const month = '2026-11';
  const people = [emp('o1', 'Test Worker A', 'offroll', 12347), emp('o2', 'Test Worker B', 'offroll', 9994), emp('n1', 'Test Staff', 'onroll', 20000)];
  const marks: MonthAttendance['marks'] = {};
  for (const e of people) marks[e.id] = blankMarks(month, []).map((c) => (c === 'WO' ? 'WO' : 'P'));
  const att: MonthAttendance = { month, marks, minutes: {} };
  const p = buildPayroll(people, att, [], month);
  const plan = cashPlan(p);
  assert.equal(plan.people, 2, 'on-roll is never in the cash plan');
  for (const r of plan.rows) {
    assert.equal(r.pay % 10, 0);
    assert.equal(r.net - r.pay, r.carry);
    assert.ok(Math.abs(r.carry) <= 5);
    assert.equal(Object.entries(r.notes).reduce((s, [n, k]) => s + +n * k, 0), r.pay);
  }
  assert.equal(plan.total, plan.rows.reduce((s, r) => s + r.pay, 0));
  assert.equal(plan.net - plan.total, plan.carry);

  // Next month: + carry = arrear, − carry = other deduction.
  const carry = carryFrom({ withdrawnOn: '2026-12-05', paidOn: '2026-12-05', bank: 'ICICI', total: plan.total, rows: [
    { empId: 'o1', net: 0, pay: 0, carry: 3 }, { empId: 'o2', net: 0, pay: 0, carry: -4 }, { empId: 'n1', net: 0, pay: 0, carry: 0 },
  ] });
  assert.deepEqual(carry, { o1: 3, o2: -4 });
  const marks2: MonthAttendance['marks'] = {};
  for (const e of people) marks2[e.id] = blankMarks('2026-12', []).map((c) => (c === 'WO' ? 'WO' : 'P'));
  const base = buildPayroll(people, { month: '2026-12', marks: marks2, minutes: {} }, [], '2026-12');
  const withCarry = buildPayroll(people, { month: '2026-12', marks: marks2, minutes: {} }, [], '2026-12', {}, undefined, carry);
  const net = (pr: typeof base, id: string) => pr.rows.find((r) => r.empId === id)!.net;
  assert.equal(net(withCarry, 'o1'), net(base, 'o1') + 3);
  assert.equal(net(withCarry, 'o2'), net(base, 'o2') - 4);
  assert.equal(net(withCarry, 'n1'), net(base, 'n1'));

  const l = pickCashLedgers(['ICICI Bank Ltd', 'ICICI Bank Charges', 'Cash', 'Off Roll Wages', 'Salary and Wages']);
  assert.deepEqual(l, { bank: 'ICICI Bank Ltd', cash: 'Cash', wages: 'Off Roll Wages' });
  assert.equal(pickCashLedgers(['Cash'], { wages: 'Casual Labour' }).wages, 'Casual Labour');
  const xml = cashXml(plan, l, { monthLabel: 'Nov 2026', withdrawnOn: '2026-12-05', paidOn: '2026-12-06' });
  assert.match(xml, /VCHTYPE="Contra"[\s\S]*<DATE>20261205<\/DATE>/);
  assert.match(xml, /VCHTYPE="Payment"[\s\S]*<DATE>20261206<\/DATE>/);
  const amounts = [...xml.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Number(m[1]));
  assert.equal(amounts.length, 4);
  assert.equal(amounts.reduce((s, a) => s + a, 0), 0, 'every voucher balances');
  assert.ok(!/VOUCHERNUMBER|GUID/.test(xml));
});

test('off-roll paid in cash needs no bank account; on-roll does', () => {
  const month = '2026-11';
  const people = [emp('o1', 'Test Worker A', 'offroll', 12000), emp('n1', 'Test Staff', 'onroll', 20000)];
  const marks: MonthAttendance['marks'] = {};
  for (const e of people) marks[e.id] = blankMarks(month, []).map((c) => (c === 'WO' ? 'WO' : 'P'));
  const p = buildPayroll(people, { month, marks, minutes: {} }, [], month);
  assert.ok(!p.rows.find((r) => r.empId === 'o1')!.issues.includes('No bank account.'));
  assert.ok(p.rows.find((r) => r.empId === 'n1')!.issues.includes('No bank account.'));
});
