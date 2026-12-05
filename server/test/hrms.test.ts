// HRMS (client/src/data/hrms/model.ts). Synthetic people only (public repo). The pay numbers are the October 2026 sheet's own
// rules: each case below gives the rupee figures that sheet printed for the same rate, days and minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceBalance, advanceDeduction, advanceLedger, attendanceSheet, blankEmployee, blankMarks, buildPayroll, checkEmployee, fullAndFinal,
  missingDocs, nextCode, noticeEnd, onRollSalarySheet, otHours, payRow, readAttendanceSheet, requiredDocs, rupeesInWords, serviceYears,
  summarise, toVoucherEmployees, wageSheet, type Advance, type DayCode, type Employee, type MonthAttendance,
} from '../../client/src/data/hrms/model.ts';
import { letterHtml, LETTERS, lettersFor } from '../../client/src/data/hrms/letters.ts';

const M = '2026-10'; // 31 days; Sundays 4, 11, 18, 25; 1 Oct used as the holiday below
/** A month of marks: n P days, h half days, rest A, Sundays WO and day 2 HO. */
function month(p: number, h = 0): DayCode[] {
  const out = blankMarks(M, ['2026-10-02']);
  let pp = p, hh = h;
  return out.map((c) => (c ? c : pp-- > 0 ? 'P' : hh-- > 0 ? 'HD' : 'A'));
}
const emp = (over: Partial<Employee>): Employee => ({ ...blankEmployee([], 'onroll', '2026-01-01T00:00:00.000Z'), name: 'Test Person', relative: 'Father', phone: '9999999999', dob: '1990-01-01', doj: '2024-01-01', account: '1234567890', ifsc: 'ICIC0001234', ...over });

test('overtime minutes round like the sheet: 30–44 min = half an hour, 45 or more = one hour', () => {
  const cases: [number, number][] = [[50, 1], [-78, -1], [-114, -2], [-545, -9], [39, 0.5], [329, 5], [-155, -2.5], [-139, -2], [-63, -1], [55, 1], [23, 0], [-954, -16], [-36, -0.5], [-14, 0]];
  for (const [m, h] of cases) assert.equal(otHours(m), h, `${m} minutes`);
});

test('paid days = present (half day ½) + weekly off + holiday + leave', () => {
  const s = summarise(month(23, 1));
  assert.deepEqual([s.wd, s.wo, s.ho, s.leave, s.pd], [23.5, 4, 1, 0, 28.5]);
  assert.equal(s.unmarked, 0);
});

test('on-roll salary = the October sheet to the rupee (skilled worker with an advance)', () => {
  const e = emp({ basic: 17110 });
  const r = payRow(e, M, summarise(month(23, 1), [-114]), 7000);
  assert.deepEqual([r.earned.basic, r.gross, r.pf, r.esi, r.misc, r.advance, r.deductions, r.net], [15730, 15730, 1888, 118, 138, 7000, 9144, 6586]);
});

test('on-roll with HRA and overtime: overtime goes in INC, ESI on earned basic rounded up', () => {
  const e = emp({ basic: 15275, hra: 1725 });
  const r = payRow(e, M, summarise(month(25), [39]), 7924);
  assert.deepEqual([r.earned.basic, r.earned.hra, r.inc, r.gross, r.pf, r.esi, r.net], [14782, 1669, 34, 16485, 1774, 111, 6676]);
});

test('manager with PF and ESI off: only the late cut is deducted', () => {
  const r = payRow(emp({ basic: 25500, hra: 7000, pfOn: false, esiOn: false }), M, summarise(month(25), [-78]), 0);
  assert.deepEqual([r.gross, r.pf, r.esi, r.misc, r.net], [31451, 0, 0, 131, 31320]);
});

test('off-roll wage: earned on paid days, late cut against overtime, no PF / ESI', () => {
  const e = emp({ type: 'offroll', basic: 16000, pfOn: false, esiOn: false });
  const r = payRow(e, M, summarise(month(22, 1), [-954]), 0);
  assert.equal(r.att.pd, 27.5);
  assert.deepEqual([r.earned.basic, r.misc, r.pf, r.esi, r.net], [14194, 1032, 0, 0, 13162]);
  const p = buildPayroll([e], { month: M, marks: { [e.id]: month(22, 1) }, minutes: { [e.id]: [-954] } }, [], M);
  const sheet = wageSheet(p, 'offroll');
  const row = sheet[4];
  assert.deepEqual([row[3], row[4], row[5], row[7], row[8], row[12]], [16000, 27.5, 14194, -16, -1032, 13162]);
  assert.match(String(wageSheet(p, 'offroll', true)[2][0]), /WAGE REGISTER/);
});

test('advances: recovered per month from the start month, hand repayment lowers the balance, balance never below 0', () => {
  const a: Advance = { id: 'a1', empId: 'x', date: '2026-09-10', amount: 10000, paidBy: 'cash', note: '', from: '2026-10', perMonth: 4000, repaid: [{ month: '2026-11', amount: 1000 }] };
  const l = advanceLedger(a, '2027-01');
  assert.deepEqual(l.map((r) => [r.month, r.recovered, r.repaid, r.balance]), [
    ['2026-09', 0, 0, 10000], ['2026-10', 4000, 0, 6000], ['2026-11', 4000, 1000, 1000], ['2026-12', 1000, 0, 0], ['2027-01', 0, 0, 0]]);
  assert.equal(advanceDeduction([a], 'x', '2026-11'), 4000);
  assert.equal(advanceBalance([a], 'x', '2026-10'), 6000);
  const once: Advance = { ...a, id: 'a2', perMonth: 0, repaid: [] };
  assert.equal(advanceDeduction([once], 'x', '2026-10'), 10000);
});

test('payroll: only people on the roll that month; contractors carry no advance; hand-off to Salary vouchers is on-roll only', () => {
  const a = emp({ id: 'a', code: '00001', basic: 15000 });
  const b = emp({ id: 'b', code: '00002', type: 'contractor', basic: 15275, pfOn: false, esiOn: false, contractor: 'Samarth Man Power' });
  const late = emp({ id: 'c', code: '00003', doj: '2026-11-03', basic: 15000 });
  const att: MonthAttendance = { month: M, marks: { a: month(26), b: month(26) }, minutes: {} };
  const adv: Advance[] = [{ id: 'q', empId: 'b', date: '2026-10-01', amount: 500, paidBy: 'cash', note: '', from: '2026-10', perMonth: 0 }];
  const p = buildPayroll([a, b, late], att, adv, M);
  assert.deepEqual(p.rows.map((r) => r.empId), ['a', 'b']);
  assert.equal(p.byType.contractor[0].advance, 0);
  const v = toVoucherEmployees(p);
  assert.equal(v.length, 1);
  assert.equal(v[0].gross, 15000);
  assert.equal(v[0].net, 15000 - 1800 - 113);
  const sheet = onRollSalarySheet(p);
  assert.match(String(sheet[2][0]), /ON ROLL SALARY SHEET OCT-2026/);
  assert.ok((sheet[3] as string[]).includes('TOTAL GROSS SALARY') && (sheet[3] as string[]).includes('NET PAY'));
});

test('attendance sheet: Jitin layout out, and his sheet back in (numbers = present with minutes, A/P = half day)', () => {
  const a = emp({ id: 'a', code: '00001', name: 'Asha Kumari' });
  const b = emp({ id: 'b', code: '00002', name: 'Vishaka (Jyoti)' });
  const marks = month(23, 1);
  const att: MonthAttendance = { month: M, marks: { a: marks }, minutes: { a: [0, 0, -20] } };
  const out = attendanceSheet([a], att, M, ['onroll']);
  assert.equal(out[3][1], 'Name (Full name as per Aadhaar card)');
  const back = readAttendanceSheet(out, [a, b], M);
  assert.equal(back.read, 1);
  assert.deepEqual(summarise(back.marks.a, back.minutes.a), summarise(marks, [0, 0, -20]));
  const jitin = [['S.No.', 'Name', 'Type', ...Array.from({ length: 31 }, (_, i) => i + 1)], [1, 'JYOTI', 'ON ROLL', 'P', 'HO', -14, 'WO', 'A/P', 'A+90'], [2, 'Nobody Here', 'ON ROLL', 'P']];
  const r = readAttendanceSheet(jitin, [a, b], M);
  assert.deepEqual(r.marks.b.slice(0, 6), ['P', 'HO', 'P', 'WO', 'HD', 'A']);
  assert.equal(r.minutes.b[2], -14);
  assert.deepEqual(r.unmatched, ['Nobody Here']);
});

test('checks: minors, PAN, IFSC, ESI limit, duplicate code, nominee shares', () => {
  const kid = emp({ dob: '2010-05-01', doj: '2026-12-01', basic: 15000 });
  assert.ok(checkEmployee(kid).some((t) => /under 18/.test(t)));
  const bad = emp({ pan: 'ABC123', ifsc: 'XYZ', basic: 30000, esiOn: true, nominees: [{ name: 'N', relation: 'Wife', dob: '', share: 60, address: '' }] });
  const issues = checkEmployee(bad, [bad, { ...bad, id: 'other' }]).join(' | ');
  for (const w of ['PAN', 'IFSC', 'above', 'used twice', '60 %']) assert.match(issues, new RegExp(w));
  assert.equal(nextCode([{ code: '00065' }, { code: '00024' }]), '00066');
});

test('documents: on-roll needs PF, ESI and gratuity forms; off-roll and contractor fewer; PF off drops PF forms', () => {
  const on = requiredDocs({ type: 'onroll', pfOn: true, esiOn: true, esicNo: '' });
  for (const k of ['pf-form-11', 'pf-form-2', 'esic-form-1', 'gratuity-form-f', 'appointment-signed', 'pan'] as const) assert.ok(on.includes(k), k);
  assert.ok(!requiredDocs({ type: 'onroll', pfOn: false, esiOn: false, esicNo: '' }).includes('pf-form-11'));
  assert.ok(!requiredDocs({ type: 'offroll', pfOn: false, esiOn: false, esicNo: '' }).includes('pan'));
  assert.deepEqual(requiredDocs({ type: 'contractor', pfOn: false, esiOn: false, esicNo: '' }), ['photo', 'aadhaar']);
  const e = emp({ docs: [{ id: 'd', kind: 'photo', name: 'p.jpg', at: '' }] });
  assert.ok(!missingDocs(e).includes('photo'));
});

test('exit: notice end, service years, F&F with leave, gratuity, notice shortfall and advance', () => {
  assert.equal(noticeEnd('2026-12-01', 30), '2026-12-30');
  assert.deepEqual(serviceYears('2020-01-15', '2026-08-20'), { years: 6, months: 7, counted: 7 });
  const e = emp({ basic: 26000, hra: 4000, doj: '2020-01-15', noticeDays: 30, exit: { reason: 'resigned', noticeOn: '2026-08-01', lastDay: '2026-08-20', remarks: '', elBalance: 10, bonusDue: 0, otherDue: 0, otherNote: '' } });
  const adv: Advance[] = [{ id: 'z', empId: e.id, date: '2026-06-01', amount: 5000, paidBy: 'bank', note: '', from: '2026-07', perMonth: 2000 }];
  const f = fullAndFinal(e, null, adv);
  const amt = (rows: { label: string; amount: number }[], w: RegExp) => rows.find((l) => w.test(l.label))?.amount;
  assert.equal(amt(f.pay, /Earned leave/), 10000);
  assert.equal(amt(f.pay, /Gratuity/), Math.round(15 / 26 * 26000 * 7));
  assert.equal(amt(f.recover, /Notice/), 10 * 1000);
  assert.equal(amt(f.recover, /Advance/), 1000);
  assert.equal(f.net, f.totalPay - f.totalRecover);
  // The last month's salary line is its NET pay: the advance recovered that month is not paid out again.
  const last = payRow(e, '2026-08', summarise(blankMarks('2026-08', []).map((c, i) => (c ? c : i < 20 ? 'P' : '')) as DayCode[]), 2000);
  const g = fullAndFinal(e, last, adv);
  assert.equal(amt(g.pay, /Salary/), last.net);
  assert.ok(last.advance === 2000 && last.net === last.gross - last.pf - last.esi - last.misc - 2000);
});

test('rupees in words, Indian system', () => {
  assert.equal(rupeesInWords(17110), 'Seventeen Thousand One Hundred Ten');
  assert.equal(rupeesInWords(125000), 'One Lakh Twenty Five Thousand');
  assert.equal(rupeesInWords(10000000), 'One Crore');
});

test('letters: every letter fills in the person, has no blanks left, and comes in Hindi where it is a worker form', () => {
  const e = emp({ name: 'Asha Kumari', relative: 'Ram Lal', designation: 'Operator', basic: 15275, hra: 1725, presentAddress: 'Noida', exit: { reason: 'resigned', noticeOn: '2026-08-01', lastDay: '2026-08-30', remarks: '', elBalance: 0, bonusDue: 0, otherDue: 0, otherNote: '' } });
  for (const l of LETTERS) {
    for (const lang of l.langs) {
      const html = letterHtml(l.id, lang, e, { date: '2026-12-05', signatory: 'Hargun Singh Chawla', signTitle: 'Director' });
      assert.ok(html.includes('Asha Kumari'), `${l.id} ${lang} names the person`);
      assert.ok(!/\{\{|undefined|NaN/.test(html), `${l.id} ${lang} has no blanks`);
      assert.ok(html.includes('Heatronics Medical Devices'), `${l.id} ${lang} is on the letterhead`);
    }
  }
  assert.ok(lettersFor(e, 'joining').some((l) => l.id === 'appointment'));
  assert.ok(lettersFor({ ...e, type: 'contractor' }, 'joining').every((l) => l.id !== 'appointment'));
  assert.ok(lettersFor(e, 'exit').some((l) => l.id === 'relieving'));
  assert.ok(LETTERS.find((l) => l.id === 'application')?.langs.includes('hi'));
});
