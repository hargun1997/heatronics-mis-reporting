// Salary vouchers → Bulk payments: bank columns in the salary sheet, employee ↔ payee links, pending payees on the server
// (add, keep across a CIB upload, mark sent) and the salary payment rows. SYNTHETIC data only (made-up names and accounts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSalarySheet, type Employee } from '../../client/src/data/salaryVouchers/model.ts';
import { findPayee, matchEmployees, newPayeeFor, paySummary, salaryBatchRows, toRegister } from '../../client/src/data/salaryVouchers/pay.ts';
import type { Payee } from '../../client/src/data/payments/payees.ts';
import { buildPaymentRows } from '../../client/src/data/payments/batch.ts';
import { addPayees, markSent, mergeUpload, PENDING, SENT, type StoredPayee } from '../src/routes/payments.ts';

const emp = (x: Partial<Employee>): Employee => ({
  id: 'e-1', code: '', name: 'Asha Test', dept: '', days: 30, gross: 20000, basic: 10000, pf: 1200, esi: 0, tds: 0, pt: 0, advance: 0, other: 0, net: 18800, file: 'f.xlsx', ...x,
});
const payee = (x: Partial<Payee>): Payee => ({ id: 'B1', name: 'Asha Test', shortName: 'ASHA', bankType: 'Other Bank', account: '000111222333', ifsc: 'TEST0001234', status: 'Active', activatedAt: '', ...x });

test('salary sheet bank columns: account kept as text with every digit, IFSC upper case', () => {
  const r = parseSalarySheet([
    ['Emp Code', 'Employee Name', 'Bank A/c No', 'IFSC Code', 'Earned Gross', 'PF', 'Net Pay'],
    ['E1', 'Asha Test', '000111222333', 'test0001234', 20000, 1200, 18800],
    ['E2', 'Ravi Sample', 123456789012, '', 15000, 900, 14100],
  ], 's.xlsx');
  assert.equal(r.rows[0].account, '000111222333');
  assert.equal(r.rows[0].ifsc, 'TEST0001234');
  assert.equal(r.rows[1].account, '123456789012');
  assert.equal(r.rows[1].ifsc, undefined);
  assert.equal(r.rows[0].net, 18800);
});

test('employee → payee: chosen, then same account, then a clear name; a name to another account is not taken', () => {
  const ps = [payee({}), payee({ id: 'B2', name: 'Ravi Sample', account: '999888777666' })];
  assert.equal(findPayee(emp({ account: '000111222333' }), ps).how, 'account');
  assert.equal(findPayee(emp({}), ps).how, 'name');
  assert.equal(findPayee(emp({}), ps, 'B2').payee?.id, 'B2');
  assert.equal(findPayee(emp({ account: '555555555555' }), ps).payee, undefined);
  // A payee added here keeps its link after CIB gives it its own id.
  assert.equal(findPayee(emp({}), [payee({ id: 'CIB9', name: 'Other Name' })], 'new|000111222333|TEST0001234').payee?.id, 'CIB9');
});

test('states, summary, payee file list and payment rows: only Active payees are paid', () => {
  const ps = [payee({}), payee({ id: 'new|222|TEST0001234', name: 'Ravi Sample', account: '222222222222', status: PENDING }), payee({ id: 'S1', name: 'Mona Dummy', account: '333333333333', status: SENT })];
  const ms = matchEmployees([
    emp({}), emp({ id: 'e-2', name: 'Ravi Sample' }), emp({ id: 'e-3', name: 'Mona Dummy' }), emp({ id: 'e-4', name: 'Zed Nobody' }), emp({ id: 'e-5', name: 'Asha Zero', net: 0 }),
  ], ps);
  assert.deepEqual(ms.map((m) => m.state), ['active', 'pending', 'sent', 'none', 'zero']);
  const s = paySummary(ms);
  assert.equal(s.ready, 1); assert.equal(s.readyPaise, 1880000); assert.equal(s.waiting, 2); assert.equal(s.none, 1);
  assert.deepEqual(toRegister(ms).map((p) => p.id), ['new|222|TEST0001234']);
  const rows = salaryBatchRows(ms, 'Nov 2026');
  assert.deepEqual(rows, [{ payeeId: 'B1', amountPaise: 1880000, mode: 'NEFT', remark: 'Salary Nov 2026' }]);
  const out = buildPaymentRows({ debitAccount: '123456789', date: '2026-12-05' }, rows, ps, 'PB261205ABCD');
  assert.equal(out.length, 2);
  assert.deepEqual(newPayeeFor(emp({ account: '1', ifsc: 'X' })), { name: 'Asha Test', nick: '', account: '1', ifsc: 'X', email: '', mobile: '' });
});

test('server: new payees are pending, an account on the list is not added twice, a CIB upload keeps pending ones, sent marks', () => {
  const cib: StoredPayee[] = [{ id: 'B1', name: 'Asha Test', shortName: '', bankType: '', account: '000111222333', ifsc: 'TEST0001234', status: 'Active', activatedAt: '' }];
  const r = addPayees(cib, { from: 'Salary Nov 2026', payees: [
    { name: 'Ravi Sample', account: '2222 2222 2222', ifsc: 'test0001234', mobile: '+919876543210' },
    { name: 'Asha Test', account: '000111222333', ifsc: 'TEST0001234' },
  ] }, { by: 'x@y' });
  assert.equal(r.added.length, 1); assert.equal(r.already, 1);
  assert.equal(r.added[0].status, PENDING); assert.equal(r.added[0].account, '222222222222'); assert.equal(r.added[0].mobile, '9876543210');
  assert.throws(() => addPayees(cib, { payees: [{ name: 'Bad', account: '12', ifsc: 'TEST0001234' }] }, { by: 'x' }), /6–20 digits/);
  const sent = markSent(r.payees, [r.added[0].id]);
  assert.equal(sent.marked, 1); assert.equal(sent.payees[1].status, SENT);
  // A fresh CIB list without Ravi keeps him; one with his account replaces the pending copy.
  assert.equal(mergeUpload(sent.payees, cib).length, 2);
  const merged = mergeUpload(sent.payees, [...cib, { ...cib[0], id: 'B7', name: 'Ravi Sample', account: '222222222222', status: 'Active' }]);
  assert.deepEqual(merged.map((p) => p.id), ['B1', 'B7']);
});
