// Salary vouchers (client/src/data/salaryVouchers/model.ts + server/src/services/salaryVouchers.ts). Synthetic people only (public repo).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAdvances, buildSalaryVoucher, DEFAULT_SETTINGS, employeeLedger, parseAdvances, parseSalarySheet, salaryGuide, salaryXml,
} from '../../client/src/data/salaryVouchers/model.ts';
import { salaryLedgerPicks } from '../src/services/salaryVouchers.ts';
import { CALENDAR_TASKS, CALENDAR_VERSION } from '../src/services/closeCalendar.ts';
import type { TallyLedger, TallyVoucher } from '../src/connectors/tally/books.ts';

const SHEET = [
  ['Test Pvt Ltd salary sheet Nov 2026'], [],
  ['Emp Code', 'Employee Name', 'Department', 'Paid Days', 'Gross Rate', 'Earned Gross', 'Basic', 'PF', 'ESI', 'Employer PF', 'TDS', 'Advance', 'Net Pay'],
  ['E1', 'Asha Kumari', 'Factory', 26, 15000, 15000, 7500, 900, 113, 900, 0, 0, 13987],
  ['E2', 'Ravi Verma', 'Office', 26, 40000, 40000, 20000, 1800, 0, 1800, 2000, 5000, 31200],
  ['D1', 'Hargun Test', 'Office', 30, 100000, 100000, 50000, 0, 0, 0, 0, 0, 100000],
  ['Total', '', '', '', '', 155000, '', 2700, 113, '', 2000, 5000, 145187],
];

test('salary sheet: header found by its words, earned gross over the rate, employer PF ignored, total row skipped', () => {
  const r = parseSalarySheet(SHEET, 's.xlsx');
  assert.equal(r.rows.length, 3);
  assert.equal(r.cols.gross, 'Earned Gross');
  assert.equal(r.cols.pf, 'PF');
  const ravi = r.rows[1];
  assert.deepEqual([ravi.gross, ravi.pf, ravi.tds, ravi.advance, ravi.net, ravi.dept], [40000, 1800, 2000, 5000, 31200, 'Office']);
  assert.match(parseSalarySheet([['a', 'b']], 'x').error ?? '', /No header/);
});

test('voucher: Dr gross by department, Cr deductions and net; directors left out; balanced', () => {
  const { rows } = parseSalarySheet(SHEET, 's.xlsx');
  const s = { ...DEFAULT_SETTINGS, byDept: { Factory: 'Factory Wages' } };
  const v = buildSalaryVoucher(rows, s, { ledgers: [] });
  assert.equal(v.leftOut.map((e) => e.name).join(), 'Hargun Test');
  assert.deepEqual(v.lines.filter((l) => l.side === 'Dr').map((l) => [l.ledger, l.amount]), [['Factory Wages', 15000], [DEFAULT_SETTINGS.expense, 40000]]);
  assert.equal(v.totals.net, 45187);
  assert.equal(v.dr, v.cr);
  assert.equal(v.issues.length, 0);
  // Ticking a director back in, and a row that does not add up.
  const v2 = buildSalaryVoucher(rows.map((e) => (e.code === 'E1' ? { ...e, net: 14000 } : e)), s, { ledgers: [] }, { 'e-D1': false });
  assert.equal(v2.included.length, 3);
  assert.ok(v2.rows.find((r) => r.id === 'e-E1')?.issues.some((i) => /not the net pay/.test(i)));
  assert.ok(v2.issues.some((i) => /not equal/.test(i)));
});

test('net pay per employee ledger, advances from the advances sheet, unknown ledgers flagged', () => {
  const { rows } = parseSalarySheet(SHEET, 's.xlsx');
  const noAdv = rows.map((e) => ({ ...e, advance: 0, net: e.code === 'E2' ? 36200 : e.net }));
  const adv = parseAdvances([['Employee Name', 'Advance Given', 'Recovery this month'], ['Ravi Verma', 20000, 5000], ['Nobody Here', 0, 100]]);
  const { emps, unmatched } = applyAdvances(noAdv, adv.rows);
  assert.equal(emps.find((e) => e.code === 'E2')?.advance, 5000);
  assert.equal(emps.find((e) => e.code === 'E2')?.net, 31200);
  assert.equal(unmatched.length, 1);
  const ledgers = ['Salary & Wages', 'Asha Kumari', 'Verma Ravi', 'Ravi Verma Advance'];
  assert.equal(employeeLedger('Ravi Verma', ledgers), 'Verma Ravi');
  const v = buildSalaryVoucher(emps, { ...DEFAULT_SETTINGS, perEmployee: true }, { ledgers });
  assert.ok(v.lines.some((l) => l.ledger === 'Verma Ravi' && l.side === 'Cr' && l.amount === 31200));
  assert.ok(v.lines.some((l) => l.ledger === 'Ravi Verma Advance' && l.amount === 5000));
  assert.ok(v.issues.some((i) => /"PF Payable \(Employee Share\)" is not in Tally/.test(i)));
});

test('XML: one Journal on the last day, Dr negative; guide sheets', () => {
  const { rows } = parseSalarySheet(SHEET, 's.xlsx');
  const v = buildSalaryVoucher(rows, DEFAULT_SETTINGS, { ledgers: [] });
  const xml = salaryXml(v, DEFAULT_SETTINGS, '2026-11', 'Nov 2026');
  assert.equal((xml.match(/<VOUCHER /g) ?? []).length, 1);
  assert.match(xml, /<DATE>20261130<\/DATE>/);
  assert.match(xml, /<LEDGERNAME>Salary &amp; Wages<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><AMOUNT>-55000.00<\/AMOUNT>/);
  const g = salaryGuide(v, 'Nov 2026', new Map(v.rows.map((r) => [r.id, r])));
  assert.deepEqual(g.map((x) => x.name), ['Steps', 'Voucher', 'Employees', 'Left out']);
});

test('server: ledgers from past salary Journals', () => {
  const led = (name: string, primary: string) => ({ name, group: primary, primary }) as TallyLedger;
  const masters = { ledgers: [led('Salary & Wages', 'Indirect Expenses'), led('Salary Payable', 'Current Liabilities'), led('PF Payable', 'Duties & Taxes'), led('ESI Payable', 'Duties & Taxes'), led('TDS on Salary 192', 'Duties & Taxes'), led('Staff Advance', 'Loans & Advances (Asset)')] };
  const jv = (guid: string): TallyVoucher => ({ guid, date: '2026-10-31', type: 'Journal', number: '1', party: '', reference: '', referenceDate: '', narration: 'Salary', partyGstin: '', cancelled: false, optional: false, inventory: [],
    lines: [{ ledger: 'Salary & Wages', amount: 100 }, { ledger: 'PF Payable', amount: -12 }, { ledger: 'ESI Payable', amount: -1 }, { ledger: 'Salary Payable', amount: -87 }] });
  const p = salaryLedgerPicks([jv('a'), jv('b')], masters);
  assert.equal(p.pastVouchers, 2);
  assert.deepEqual([p.expense, p.payable, p.pf, p.esi, p.tds, p.advance], ['Salary & Wages', 'Salary Payable', 'PF Payable', 'ESI Payable', 'TDS on Salary 192', 'Staff Advance']);
});

test('calendar v5: the voucher tools sit on their tasks; employer PF / ESI is its own task', () => {
  assert.ok(CALENDAR_VERSION >= 5);
  const by = new Map(CALENDAR_TASKS.map((t) => [t.id, t]));
  assert.equal(by.get('cal-m03-expenses')?.live, 'expense-vouchers');
  assert.equal(by.get('cal-w-banks')?.live, 'bank-vouchers');
  assert.equal(by.get('cal-m04-banks')?.live, 'bank-vouchers');
  assert.equal(by.get('cal-m05-salary')?.live, 'salary-vouchers');
  assert.deepEqual(by.get('cal-m05-statutory-jv')?.dependsOn, ['cal-m05-salary']);
});

// ---- One Journal per employee (as the books do it), two-row headers, near spellings (4 Dec 2026). Synthetic people only.
test('salary sheet: two-row header (DEDUCTIONS / NET over the column), basic earned over the rate, MISC, EC code, PD days', async () => {
  const { pickSalarySheet } = await import('../../client/src/data/salaryVouchers/model.ts');
  assert.equal(pickSalarySheet(['ON ROLL ATTENDANCE', 'OFF ROLL SALARY SHEET', 'EX GRATIA', 'ON ROLL SALARY SHEET']), 3);
  assert.equal(pickSalarySheet(['Attendance', 'Salary Nov']), 1);
  const rows = [
    ['Test Co'], [],
    ['', '', '', '', '', 'DAYS', '', '', '', '', 'DEDUCTIONS', '', '', '', '', 'NET'],
    ['S.NO.', 'EC', 'NAME', 'BASIC', 'TOTAL GROSS RATE', 'PD', 'BASIC', 'INC', 'TOTAL GROSS SALARY', 'X', 'EPF', 'ESI', 'MISC', 'ADV', 'TOTAL', 'PAY'],
    [1, '001', 'ASHA RANI', 15000, 15000, 30, 15000, 1000, 16000, '', 1800, 113, 50, 2000, 3963, 12037],
    ['', '', 'TOTAL :-', '', '', 30, 15000, 1000, 16000, '', 1800, 113, 50, 2000, 3963, 12037],
  ];
  const r = parseSalarySheet(rows, 'x.xlsx');
  assert.equal(r.rows.length, 1);
  const e = r.rows[0];
  assert.deepEqual([e.code, e.days, e.gross, e.basic, e.pf, e.esi, e.other, e.advance, e.net], ['001', 30, 16000, 15000, 1800, 113, 50, 2000, 12037]);
  assert.equal(r.cols.net, 'PAY');
});

test('employee ledger: near spellings and bracket words match; two fits are not guessed', () => {
  const ledgers = ['AAKASH VERMA', 'Bhagvati', 'Tara (Helper)', 'Mira Devi (Packing)', 'Mira Devi (Stores)', 'Advance Against the Salary Gita Sen'];
  assert.equal(employeeLedger('AKASH VERMA', ledgers), 'AAKASH VERMA');
  assert.equal(employeeLedger('BHAGWATI', ledgers), 'Bhagvati');
  assert.equal(employeeLedger('TARA', ledgers), 'Tara (Helper)');
  const amb: string[] = [];
  assert.equal(employeeLedger('MIRA DEVI', ledgers, amb), null);
  assert.equal(amb.length, 2);
  assert.equal(employeeLedger('GITA', ledgers), null, 'an advance ledger is never the salary ledger');
  assert.equal(employeeLedger('TARU', ['Tarunesh']), null);
});

test('one Journal per employee: type and ledgers from each employee\'s last Journal; advance stays on the employee ledger', () => {
  const emps = parseSalarySheet(SHEET, 's.xlsx').rows.filter((e) => e.code !== 'D1');
  const ctx = {
    ledgers: ['Asha Kumari', 'Ravi Verma', 'Factory Wages', 'Office Salary', 'EPF Payable', 'ESI Payable', 'TDS Payable - 192 (Salary)', 'Late Coming Deduction'],
    types: ['Journal - Factory Salary', 'Journal'],
    patterns: {
      'Asha Kumari': { type: 'Journal - Factory Salary', expense: 'Factory Wages', pf: 'EPF Payable', esi: 'ESI Payable', date: '2026-10-31' },
      'Ravi Verma': { type: 'Journal - Factory Salary', expense: 'Office Salary', pf: 'EPF Payable', date: '2026-10-31' },
    },
  };
  const s = { ...DEFAULT_SETTINGS, onePerEmployee: true, tds: 'TDS Payable - 192 (Salary)' };
  const v = buildSalaryVoucher(emps, s, ctx);
  assert.equal(v.parts?.length, 2);
  const ravi = v.parts!.find((p) => p.ledger === 'Ravi Verma')!;
  assert.equal(ravi.type, 'Journal - Factory Salary');
  // Gross 40000 − PF 1800 − TDS 2000 = 36200 to Ravi; the 5000 advance is not in the Journal (paid 31200).
  assert.deepEqual(ravi.lines.map((l) => [l.side, l.ledger, l.amount]), [['Dr', 'Office Salary', 40000], ['Cr', 'EPF Payable', 1800], ['Cr', 'TDS Payable - 192 (Salary)', 2000], ['Cr', 'Ravi Verma', 36200]]);
  for (const p of v.parts!) assert.equal(p.lines.filter((l) => l.side === 'Dr').reduce((a, l) => a + l.amount, 0), p.lines.filter((l) => l.side === 'Cr').reduce((a, l) => a + l.amount, 0));
  assert.equal(v.dr, v.cr);
  const xml = salaryXml(v, s, '2026-11', 'November 2026');
  assert.equal((xml.match(/<VOUCHER /g) ?? []).length, 2);
  assert.match(xml, /<PARTYLEDGERNAME>Ravi Verma<\/PARTYLEDGERNAME>/);
  assert.match(xml, /Being salary booked for the month of November 2026/);
});

test('books: "Jounral - Office Salary" counts as a salary Journal; one-per-employee patterns are learned', () => {
  const masters = { ledgers: [
    { name: 'Manufacturing Wages', primary: 'Direct Expenses' }, { name: 'Salary and Wages', primary: 'Indirect Expenses' },
    { name: 'EPF Payable', primary: 'Current Liabilities' }, { name: 'Asha Kumari', primary: 'Current Liabilities' },
    { name: 'Ravi Verma', primary: 'Current Liabilities' }, { name: 'Mira Das', primary: 'Current Liabilities' },
    { name: 'Late Coming Deduction', primary: 'Indirect Incomes' },
  ] } as unknown as Parameters<typeof salaryLedgerPicks>[1];
  const v = (type: string, who: string, exp: string, extra: { ledger: string; amount: number }[] = []) => ({
    guid: who + type, date: '2026-10-31', type, number: '1', party: who, reference: '', referenceDate: '', narration: '', partyGstin: '', cancelled: false, optional: false, inventory: [],
    lines: [{ ledger: exp, amount: 10000 }, ...extra, { ledger: who, amount: -10000 - extra.reduce((a, x) => a + x.amount, 0) }],
  }) as unknown as TallyVoucher;
  const picks = salaryLedgerPicks([
    v('Journal - Manf. Salary', 'Asha Kumari', 'Manufacturing Wages', [{ ledger: 'EPF Payable', amount: -1200 }]),
    v('Journal - Manf. Salary', 'Mira Das', 'Manufacturing Wages', [{ ledger: 'Late Coming Deduction', amount: -100 }]),
    v('Jounral - Office Salary', 'Ravi Verma', 'Salary and Wages'),
  ], masters);
  assert.equal(picks.pastVouchers, 3);
  assert.equal(picks.onePerEmployee, true);
  assert.equal(picks.patterns?.['Ravi Verma']?.type, 'Jounral - Office Salary');
  assert.equal(picks.patterns?.['Asha Kumari']?.pf, 'EPF Payable');
  assert.equal(picks.patterns?.['Mira Das']?.late, 'Late Coming Deduction');
  assert.equal(picks.other, 'Late Coming Deduction');
});
