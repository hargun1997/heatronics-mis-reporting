// Upload people (client/src/data/hrms/bulk.ts). Synthetic people only (public repo); the sheet layouts copy Jitin & Co.'s October 2026
// workbook (misspelled DESIGANTION, a DAYS / DEDUCTIONS row above the header, the rate block before the earned block).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPeopleWorkbook, templateSheet, toIso, type Cell } from '../../client/src/data/hrms/bulk.ts';
import type { Employee } from '../../client/src/data/hrms/model.ts';

const onRoll: Cell[][] = [
  ['M/S TEST CO (P) LTD'], ['ADDRESS'],
  ['', '', '', '', '', '', '', '', '', '', 'DAYS', '', '', '', '', '', '', '', '', '', '', 'DEDUCTIONS', '', '', '', '', 'NET'],
  ['S.NO.', 'EC', 'NAME', 'DESIGANTION', 'DOJ', 'BASIC', 'HRA', 'CONV', 'OTHER', 'TOTAL GROSS RATE', 'WD', 'WO', 'HO', 'EL/CL', 'PD', 'BASIC', 'HRA', 'CONV', 'OTHER', 'INC', 'TOTAL GROSS SALARY', 'EPF', 'ESI', 'MISC', 'ADV', 'TOTAL', 'PAY'],
  [1, '00024', 'ASHA KUMARI', 'SKILLED', '01-Oct-23', 17110, 0, 0, 0, 17110, 23.5, 4, 1, 0, 28.5, 15730, 0, 0, 0, 0, 15730, 1888, 118, 138, 7000, 9144, 6586],
  [2, '00041', 'RAVI VERMA', 'PRODUCTION MANAGER', '06-Aug-24', 25500, 7000, 0, 0, 32500, 25, 4, 1, 0, 30, 24677, 6774, 0, 0, 0, 31451, 0, 0, 131, 0, 131, 31320],
  [3, '00053', 'MEENA', 'SEMI SKILLED    ', 45809, 15275, 1725, 0, 0, 17000, 25, 4, 1, 0, 30, 14782, 1669, 0, 0, 34, 16485, 1774, 111, 0, 0, 1885, 14600],
  ['', '', 'TOTAL :-', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 63666, 3662, 229],
];
const offRoll: Cell[][] = [
  ['M/S TEST CO (P) LTD'], ['ADDRESS'], ['SALARY SHEET OCT-2026'],
  ['S.No.', 'Name (Full name as per adhar card)', 'GROSS RATE', 'PAID DAYS', 'EARNED WAGES', 'RATE (SINGLE)', 'OT HOURS', 'OT AMOUNT', 'ARREAR', 'TOTAL AMOUNT', 'ADVANCE', 'GRAND TOTAL', 'REMARKS'],
  [1, 'SUNITA', 16000, 27.5, 14194, 64.5, -16, -1032, 0, 13162, 0, 13162],
  ['TOTAL :-', 27.5, 14194],
];
const contractor: Cell[][] = [
  ['M/S TEST CO (P) LTD'], ['ADDRESS'], ['SALARY SHEET OCT-2026'],
  ['S.No.', 'Name (Full name as per adhar card)', 'GROSS RATE', 'PAID DAYS', 'EARNED WAGES'],
  [1, 'RAMA', 17000, 31, 17000],
];
const book = [
  { name: 'ON ROLL ATTENDANCE', rows: [['S.No.', 'Name', 1, 2, 3], [1, 'ASHA KUMARI', 'P', 'P', 'P']] as Cell[][] },
  { name: 'OFF ROLL SALARY SHEET', rows: offRoll },
  { name: 'EX GRATIA', rows: [['S.No.', 'Name', 'TOTAL RATE'], [1, 'X', 1]] as Cell[][] },
  { name: 'ON ROLL SALARY SHEET', rows: onRoll },
  { name: 'CONTRACTOR SALARY SHEET', rows: contractor },
];
const NOW = '2026-12-05T06:00:00.000Z';

test('dates: Jitin text dates, Excel serials, day-first and ISO', () => {
  assert.equal(toIso('01-Oct-23'), '2023-10-01');
  assert.equal(toIso('06-Aug-2024'), '2024-08-06');
  assert.equal(toIso(45809), '2025-06-01');
  assert.equal(toIso('02/05/2026'), '2026-05-02');
  assert.equal(toIso('2026-05-02'), '2026-05-02');
  assert.equal(toIso(new Date(2026, 4, 2)), '2026-05-02');
  assert.equal(toIso('soon'), '');
});

test('Jitin workbook: salary sheets only, on-roll first; codes, grade, designation, DOJ, rates and PF / ESI read', () => {
  const r = readPeopleWorkbook(book, [], { now: NOW });
  assert.equal(r.source, 'jitin');
  assert.deepEqual(r.sheets, ['OFF ROLL SALARY SHEET', 'ON ROLL SALARY SHEET', 'CONTRACTOR SALARY SHEET']);
  const by = new Map(r.rows.map((x) => [x.employee.name, x.employee]));
  assert.deepEqual([...by.keys()], ['Asha Kumari', 'Ravi Verma', 'Meena', 'Sunita', 'Rama']);
  const asha = by.get('Asha Kumari')!;
  assert.deepEqual([asha.code, asha.type, asha.grade, asha.designation, asha.doj, asha.basic, asha.pfOn, asha.esiOn, asha.status], ['00024', 'onroll', 'Skilled', '', '2023-10-01', 17110, true, true, 'active']);
  const ravi = by.get('Ravi Verma')!;
  assert.deepEqual([ravi.designation, ravi.grade, ravi.basic, ravi.hra, ravi.pfOn, ravi.esiOn], ['Production Manager', 'Manager', 25500, 7000, false, false]);
  const meena = by.get('Meena')!;
  assert.deepEqual([meena.grade, meena.doj, meena.basic, meena.hra], ['Semi skilled', '2025-06-01', 15275, 1725], 'rate block, not the earned block');
  const sunita = by.get('Sunita')!;
  assert.deepEqual([sunita.type, sunita.basic, sunita.pfOn, sunita.doj, sunita.code], ['offroll', 16000, false, '', '00054'], 'off-roll gets the next free code after the on-roll ones');
  assert.ok(r.rows.find((x) => x.employee.name === 'Sunita')!.warnings.some((w) => /joining/.test(w)));
  const rama = by.get('Rama')!;
  assert.deepEqual([rama.type, rama.contractor, rama.basic], ['contractor', 'Samarth Man Power', 17000]);
  assert.ok(r.rows.every((x) => x.action === 'new'));
});

test('a second upload updates by EC else by name, keeps documents and status, and empty cells change nothing', () => {
  const first = readPeopleWorkbook(book, [], { now: NOW }).rows.map((x) => x.employee);
  const kept: Employee[] = first.map((e) => (e.code === '00024' ? { ...e, phone: '9999900001', status: 'notice', docs: [{ id: 'd1', kind: 'photo', name: 'p.jpg', at: '' }] } : e));
  const again = readPeopleWorkbook(book, kept, { now: NOW });
  assert.ok(again.rows.every((x) => x.action === 'skip'), 'same file twice = no change');
  const raised = onRoll.map((row, i) => (i === 4 ? row.map((c, j) => (j === 5 ? 18000 : c)) : row));
  const r = readPeopleWorkbook([{ name: 'ON ROLL SALARY SHEET', rows: raised }], kept, { now: NOW });
  const asha = r.rows.find((x) => x.employee.code === '00024')!;
  assert.equal(asha.action, 'update');
  assert.deepEqual(asha.changes, ['salary']);
  assert.deepEqual([asha.employee.basic, asha.employee.phone, asha.employee.status, asha.employee.docs.length], [18000, '9999900001', 'notice', 1]);
});

test('template: header words, Aadhaar cut to 4 digits, new people are Joining', () => {
  const t = templateSheet();
  const row = t[1].slice();
  const at = (w: RegExp) => (t[0] as string[]).findIndex((h) => w.test(h));
  row[at(/^Aadhaar/)] = '1234 5678 9012';
  const r = readPeopleWorkbook([{ name: 'People', rows: [t[0], row] }, { name: 'How to fill', rows: [['x']] }], [], { now: NOW });
  assert.equal(r.source, 'template');
  const x = r.rows[0];
  assert.equal(x.action, 'new');
  assert.equal(x.employee.status, 'joining');
  assert.equal(x.employee.code, '00066');
  assert.equal(x.employee.aadhaarLast4, '9012');
  assert.ok(x.warnings.some((w) => /last 4/.test(w)));
  assert.deepEqual([x.employee.relation, x.employee.gender, x.employee.dob, x.employee.doj, x.employee.site, x.employee.nominees[0]?.name], ['W/o', 'Female', '1995-03-02', '2024-02-01', 'factory', 'Ram Lal']);
});

test('two rows with the same EC in one file: the second is skipped, not merged into the first', () => {
  const t = templateSheet();
  const other = t[1].slice();
  other[(t[0] as string[]).findIndex((h) => /^Name/.test(h))] = 'Other Person';
  const r = readPeopleWorkbook([{ name: 'People', rows: [t[0], t[1], other] }], [], { now: NOW });
  assert.deepEqual(r.rows.map((x) => x.action), ['new', 'skip']);
});

test('a file with no Name column says so', () => {
  const r = readPeopleWorkbook([{ name: 'Sheet1', rows: [['a', 'b'], [1, 2]] }], []);
  assert.ok(r.error);
});
