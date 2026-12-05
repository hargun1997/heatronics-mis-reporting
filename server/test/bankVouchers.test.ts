// Bank vouchers (client/src/data/bankVouchers + server/src/services/bankVouchers.ts): statement reader, match with Tally,
// suggestions, the voucher, the month view, the XML and the guide. Synthetic data only (this repo is public).
import test from 'node:test';
import assert from 'node:assert/strict';
import { findHeader, mergeLines, parseStatement, readAmount, readDate, type StmtLine } from '../../client/src/data/bankVouchers/parse.ts';
import {
  buildBankVoucher, matchLines, monthRows, suggest, utrOf, words as clientWords, type BankCtx, type TallyBankLine,
} from '../../client/src/data/bankVouchers/model.ts';
import { bankGuide, bankTallyXml, exportableBank } from '../../client/src/data/bankVouchers/exports.ts';
import { bankLedgers, bankLines, learnRules, openBills, words as serverWords } from '../src/services/bankVouchers.ts';
import type { TallyLedger, TallyVoucher } from '../src/connectors/tally/books.ts';

const BANK = 'HDFC Bank 0001';
const line = (x: Partial<StmtLine>): StmtLine => ({ id: 'l1', date: '2026-11-10', narration: '', ref: '', amount: -1000, balance: null, file: 's.xlsx', ...x });
const tl = (x: Partial<TallyBankLine>): TallyBankLine => ({ guid: 'g1', date: '2026-11-10', type: 'Payment', number: '1', amount: -1000, other: ['X'], party: '', narration: '', bankDate: '', utr: '', ...x });
const ctx = (x: Partial<BankCtx> = {}): BankCtx => ({
  bank: BANK,
  banks: [{ name: BANK, group: 'Bank Accounts', kind: 'bank' }, { name: 'ICICI Bank 0002', group: 'Bank Accounts', kind: 'bank' }, { name: 'Cash', group: 'Cash-in-Hand', kind: 'cash' }],
  rules: {}, openBills: [],
  ledgers: [
    { name: BANK, primary: 'Bank Accounts' }, { name: 'ICICI Bank 0002', primary: 'Bank Accounts' }, { name: 'Cash', primary: 'Cash-in-Hand' },
    { name: 'Bank Charges', primary: 'Indirect Expenses' }, { name: 'Acme Freight Pvt Ltd', primary: 'Sundry Creditors' },
    { name: 'Freight Inward', primary: 'Direct Expenses' }, { name: 'Office Rent', primary: 'Indirect Expenses' },
  ],
  billWise: new Set(['Acme Freight Pvt Ltd']), chargesLedger: 'Bank Charges', ...x,
});

// --- reader ------------------------------------------------------------------------------------------------------------------
test('dates and amounts in bank formats', () => {
  assert.equal(readDate('05/11/26'), '2026-11-05');
  assert.equal(readDate('05-11-2026'), '2026-11-05');
  assert.equal(readDate('5-Nov-2026'), '2026-11-05');
  assert.equal(readDate(46331), '2026-11-05');
  assert.equal(readDate('Opening balance'), '');
  assert.equal(readAmount('1,23,456.50'), 123456.5);
  assert.equal(readAmount('(500.00)'), -500);
  assert.equal(readAmount(''), 0);
});

test('HDFC layout: withdrawal / deposit columns, junk rows skipped, same line read twice kept once', () => {
  const rows = [
    ['HDFC BANK Ltd.'], ['Statement of account'], [],
    ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
    ['********', '', '', '', '', '', ''],
    ['03/11/26', 'NEFT DR-ACME FREIGHT', 'N123', '03/11/26', '11,800.00', '', '88,200.00'],
    ['04/11/26', 'NEFT CR-SOMECUSTOMER', 'N124', '04/11/26', '', '5,000.00', '93,200.00'],
    ['', 'STATEMENT SUMMARY', '', '', '', '', ''],
  ];
  const r = parseStatement(rows, 'hdfc.xlsx');
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[0].amount, -11800);
  assert.equal(r.lines[1].amount, 5000);
  assert.equal(r.lines[0].balance, 88200);
  assert.equal(r.lines[0].ref, 'N123');
  const again = mergeLines(r.lines, parseStatement(rows, 'hdfc (2).xlsx').lines);
  assert.equal(again.added, 0);
  assert.equal(again.lines.length, 2);
});

test('Central Bank (header lower down) and ICICI layouts are found; Amount + Dr/Cr also reads', () => {
  const central = [...Array.from({ length: 13 }, () => ['x']), ['Post Date', 'Value Date', 'Account Description', 'Debit', 'Credit', 'Balance']];
  assert.equal(findHeader(central)?.at, 13);
  const icici = [['Transaction Date', 'Transaction Remarks', 'Withdrawal Amount (INR )', 'Deposit Amount (INR )', 'Balance (INR )']];
  assert.ok(findHeader(icici));
  const drcr = parseStatement([['Txn Date', 'Description', 'Amount', 'Dr/Cr'], ['01-11-2026', 'ATM WDL', '2000', 'DR'], ['02-11-2026', 'INT CR', '15', 'CR']], 'x.csv');
  assert.deepEqual(drcr.lines.map((l) => l.amount), [-2000, 15]);
  assert.match(parseStatement([['no', 'header']], 'x').error ?? '', /No header/);
});

// --- match -------------------------------------------------------------------------------------------------------------------
test('match: same amount within the date window; UTR wins over the nearest date; each Tally line used once', () => {
  const s = [line({ id: 'a', narration: 'NEFT UTR HDFCN99887766 ACME' }), line({ id: 'b', date: '2026-11-20' })];
  const t = [tl({ guid: 'near', date: '2026-11-10' }), tl({ guid: 'utr', date: '2026-11-08', utr: 'HDFCN99887766' }), tl({ guid: 'far', date: '2026-11-01' })];
  const m = matchLines(s, t);
  assert.equal(m.stmt.get('a')?.guid, 'utr');
  assert.equal(m.stmt.has('b'), false); // 'near' is 10 days earlier: outside the window
  assert.deepEqual(m.unmatchedTally.map((x) => x.guid).sort(), ['far', 'near']);
});

test('month view counts statement vs Tally, matched, reconciled, missing and Tally-only lines', () => {
  const s = [line({ id: 'a', amount: -1000, balance: 9000 }), line({ id: 'b', amount: 500, date: '2026-11-12', balance: 9500 })];
  const t = [tl({ guid: 'x', bankDate: '2026-11-10' }), tl({ guid: 'y', amount: -42, date: '2026-11-11' })];
  const rows = monthRows(s, t, matchLines(s, t));
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0] }, {
    month: '2026-11', stmtLines: 2, stmtIn: 500, stmtOut: 1000, tallyLines: 2, tallyIn: 0, tallyOut: 1042,
    matched: 1, reconciled: 1, missing: 1, missingAmt: 500, extra: 1, extraAmt: 42, closingStmt: 9500,
  });
});

// --- suggestions -------------------------------------------------------------------------------------------------------------
test('plugin payouts and money from our own bank are not booked here', () => {
  assert.ok(suggest(line({ amount: 25000, narration: 'NEFT CR EASEBUZZ PVT LTD SETTLEMENT' }), ctx()).skip);
  const own = suggest(line({ amount: 50000, narration: 'IMPS FROM HEATRONICS MEDICAL ICICI' }), ctx());
  assert.equal(own.type, 'Contra');
  assert.ok(own.skip);
  const out = suggest(line({ amount: -50000, narration: 'TRF TO HEATRONICS ICICI 0002' }), ctx());
  assert.equal(out.type, 'Contra');
  assert.equal(out.ledger, 'ICICI Bank 0002');
  assert.equal(out.skip, null);
  assert.equal(suggest(line({ amount: -2000, narration: 'ATM WDL CONNAUGHT' }), ctx()).ledger, 'Cash');
});

test('an open bill of the same amount (or after TDS) goes to the party against the bill', () => {
  const c = ctx({ openBills: [{ party: 'Acme Freight Pvt Ltd', bill: 'AF/101', date: '2026-10-30', due: 11800 }] });
  const exact = suggest(line({ amount: -11800, narration: 'NEFT DR ACME FREIGHT' }), c);
  assert.equal(exact.ledger, 'Acme Freight Pvt Ltd');
  assert.equal(exact.bill?.name, 'AF/101');
  assert.equal(exact.sure, true);
  const afterTds = suggest(line({ amount: -11564, narration: 'NEFT DR ACME FREIGHT' }), c); // 11,800 less 2 %
  assert.equal(afterTds.bill?.name, 'AF/101');
});

test('bank charges, learned payee words, and the party-first switch', () => {
  assert.equal(suggest(line({ amount: -118, narration: 'SMS ALERT CHARGES GST' }), ctx()).ledger, 'Bank Charges');
  const rules = { LANDLORD: { 'Office Rent': 5 }, ACME: { 'Freight Inward': 3 } };
  const rent = suggest(line({ amount: -40000, narration: 'NEFT DR LANDLORD SHARMA' }), ctx({ rules }));
  assert.equal(rent.ledger, 'Office Rent');
  assert.equal(rent.sure, true);
  // Past vouchers went to the expense, but the party has bills booked: pay the party.
  const c = ctx({ rules, openBills: [{ party: 'Acme Freight Pvt Ltd', bill: 'AF/7', date: '2026-10-01', due: 999 }] });
  assert.equal(suggest(line({ amount: -5000, narration: 'NEFT DR ACME FREIGHT' }), c).ledger, 'Acme Freight Pvt Ltd');
  assert.equal(suggest(line({ amount: -5000, narration: 'UPI UNKNOWNPAYEE' }), ctx()).ledger, null);
});

test('client and server read payee words the same way', () => {
  for (const n of ['NEFT DR-ACME FREIGHT PVT LTD-HDFC0001', 'UPI/123/LANDLORD SHARMA/ICIC']) assert.deepEqual(clientWords(n), serverWords(n));
});

// --- voucher -----------------------------------------------------------------------------------------------------------------
test('voucher: shapes, statuses, approval and checks', () => {
  const c = ctx({ openBills: [{ party: 'Acme Freight Pvt Ltd', bill: 'AF/101', date: '2026-10-30', due: 11800 }] });
  const s = line({ id: 'p', amount: -11800, narration: 'NEFT DR ACME FREIGHT', ref: 'N1' });
  const v = buildBankVoucher(s, c, {}, ['Payment', 'Receipt', 'Contra']);
  assert.equal(v.status, 'review');
  assert.deepEqual(v.lines.map((l) => [l.side, l.ledger]), [['Dr', 'Acme Freight Pvt Ltd'], ['Cr', BANK]]);
  assert.deepEqual(v.lines[0].bill, { name: 'AF/101', type: 'Agst Ref' });
  assert.equal(buildBankVoucher(s, c, { approved: true }).status, 'ready');
  assert.equal(buildBankVoucher(s, c, { skipped: true }).status, 'skip');
  assert.equal(buildBankVoucher(s, c, { exportedIn: { id: 'x', at: '' } }).status, 'exported');
  // On Account when the person clears the bill.
  assert.deepEqual(buildBankVoucher(s, c, { bill: null }).lines[0].bill, { name: '', type: 'On Account' });
  // Wrong kind / unknown ledger / no ledger → Check.
  assert.equal(buildBankVoucher(s, c, { type: 'Receipt' }).status, 'check');
  assert.equal(buildBankVoucher(s, c, { ledger: 'Not A Ledger' }).status, 'check');
  assert.equal(buildBankVoucher(line({ narration: 'UPI UNKNOWNPAYEE' }), c).status, 'check');
  // A plugin payout is Not booked unless the person books it.
  const payout = line({ id: 'e', amount: 9000, narration: 'EASEBUZZ SETTLEMENT' });
  assert.equal(buildBankVoucher(payout, c).status, 'skip');
  assert.notEqual(buildBankVoucher(payout, c, { book: true, ledger: 'Acme Freight Pvt Ltd' }).status, 'skip');
  // Receipt shape.
  const r = buildBankVoucher(line({ amount: 500, narration: 'INT CR' }), c, { ledger: 'Office Rent', type: 'Receipt' });
  assert.deepEqual(r.lines.map((l) => [l.side, l.ledger]), [['Dr', BANK], ['Cr', 'Office Rent']]);
});

test('XML: only approved vouchers, Dr negative, bank allocation with the statement date, bill allocation', () => {
  const c = ctx({ openBills: [{ party: 'Acme Freight Pvt Ltd', bill: 'AF/101', date: '2026-10-30', due: 11800 }] });
  const a = buildBankVoucher(line({ id: 'p', amount: -11800, narration: 'NEFT DR ACME FREIGHT', ref: 'N1' }), c, { approved: true }, ['Payment']);
  const b = buildBankVoucher(line({ id: 'q', amount: -118, narration: 'SMS CHARGES' }), c, {}, ['Payment']);
  assert.deepEqual(exportableBank([a, b]).map((v) => v.id), ['p']);
  const xml = bankTallyXml([a, b]);
  assert.equal((xml.match(/<VOUCHER /g) ?? []).length, 1);
  assert.match(xml, /<DATE>20261110<\/DATE>/);
  assert.match(xml, /<LEDGERNAME>Acme Freight Pvt Ltd<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>-11800.00<\/AMOUNT>/);
  assert.match(xml, /<BILLTYPE>Agst Ref<\/BILLTYPE>/);
  assert.match(xml, /<LEDGERNAME>HDFC Bank 0001<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>11800.00<\/AMOUNT><BANKALLOCATIONS.LIST>.*<BANKERSDATE>20261110<\/BANKERSDATE>.*<INSTRUMENTNUMBER>N1<\/INSTRUMENTNUMBER>/);
  const guide = bankGuide(BANK, [a, b], [], []);
  assert.deepEqual(guide.map((g) => g.name), ['Steps', 'By month', 'Vouchers', 'Not in the file', 'In Tally not on statement']);
  assert.equal(guide[2].rows.length, 2);
  assert.equal(guide[3].rows.length, 2);
});

// --- server: stored books ----------------------------------------------------------------------------------------------------
const led = (name: string, primary: string, x: Partial<TallyLedger> = {}) => ({ name, group: primary, primary, ...x }) as TallyLedger;
const vch = (x: Partial<TallyVoucher>): TallyVoucher => ({
  guid: 'v', date: '2026-11-01', type: 'Payment', number: '1', party: '', reference: '', referenceDate: '', narration: '', partyGstin: '',
  cancelled: false, optional: false, lines: [], inventory: [], ...x,
});

test('server: bank ledgers, bank lines with bank date, learned rules and open bills', () => {
  const masters = { ledgers: [led(BANK, 'Bank Accounts'), led('CC A/c', 'Bank OD A/c'), led('Cash', 'Cash-in-Hand'), led('Acme Freight Pvt Ltd', 'Sundry Creditors', { billWise: true }), led('Office Rent', 'Indirect Expenses')] };
  assert.deepEqual(bankLedgers(masters).map((b) => [b.name, b.kind]), [['Cash', 'cash'], ['CC A/c', 'od'], [BANK, 'bank']]);
  const vs = [
    vch({ guid: 'p1', type: 'Purchase', lines: [{ ledger: 'Acme Freight Pvt Ltd', amount: -11800, bills: [{ name: 'AF/101', type: 'New Ref', amount: -11800 }] }, { ledger: 'Freight Inward', amount: 11800 }] }),
    vch({ guid: 'p2', type: 'Purchase', lines: [{ ledger: 'Acme Freight Pvt Ltd', amount: -500, bills: [{ name: 'AF/102', type: 'New Ref', amount: -500 }] }, { ledger: 'Freight Inward', amount: 500 }] }),
    vch({ guid: 'pay', date: '2026-11-05', narration: 'NEFT ACME FREIGHT', lines: [
      { ledger: 'Acme Freight Pvt Ltd', amount: 500, bills: [{ name: 'AF/102', type: 'Agst Ref', amount: 500 }] },
      { ledger: BANK, amount: -500, bank: [{ bankDate: '2026-11-06', instrumentNo: '', instrumentDate: '', txnType: '', utr: 'UTR1', amount: -500 }] }] }),
    vch({ guid: 'r1', narration: 'Rent LANDLORD', lines: [{ ledger: 'Office Rent', amount: 40000 }, { ledger: BANK, amount: -40000 }] }),
    vch({ guid: 'r2', narration: 'Rent LANDLORD', lines: [{ ledger: 'Office Rent', amount: 40000 }, { ledger: BANK, amount: -40000 }] }),
    vch({ guid: 'cx', cancelled: true, lines: [{ ledger: BANK, amount: 1 }] }),
  ];
  const bl = bankLines(vs, BANK);
  assert.equal(bl.length, 3);
  assert.deepEqual(bl.find((l) => l.guid === 'pay#0'), {
    guid: 'pay#0', date: '2026-11-05', type: 'Payment', number: '1', amount: -500, other: ['Acme Freight Pvt Ltd'], party: '',
    narration: 'NEFT ACME FREIGHT', bankDate: '2026-11-06', utr: 'UTR1',
  });
  const rules = learnRules(vs, new Set([BANK]));
  assert.deepEqual(rules.LANDLORD, { 'Office Rent': 2 });
  assert.equal(rules.ACME, undefined); // seen once only
  assert.deepEqual(openBills(vs, masters), [{ party: 'Acme Freight Pvt Ltd', bill: 'AF/101', date: '2026-11-01', due: 11800 }]);
});

// --- layout of the October 2026 Day Book's Payment vouchers (synthetic names) -------------------------------------------------
test('Payment XML = the books: statement narration, UP registration, UTR + Transacted on the bank line, party flags', () => {
  const s = line({ id: 'p1', date: '2026-10-29', amount: -5995, narration: 'MMT/IMPS/630212708070/Acme/Acme/CNRB0019041' });
  const v = buildBankVoucher(s, ctx(), { ledger: 'Acme Freight Pvt Ltd', approved: true });
  assert.equal(v.narration, 'MMT/IMPS/630212708070/Acme/Acme/CNRB0019041');
  const x = bankTallyXml([v]);
  assert.match(x, /<GSTREGISTRATION TAXTYPE="GST" TAXREGISTRATION="09AAGCH6109J1ZE">Uttar Pradesh Registration<\/GSTREGISTRATION>/);
  assert.match(x, /<VCHSTATUSTAXUNIT>Uttar Pradesh Registration<\/VCHSTATUSTAXUNIT>/);
  assert.match(x, /<PARTYLEDGERNAME>Acme Freight Pvt Ltd<\/PARTYLEDGERNAME>/);
  assert.match(x, /<INSTRUMENTNUMBER>630212708070<\/INSTRUMENTNUMBER><PAYMENTMODE>Transacted<\/PAYMENTMODE><BANKPARTYNAME>Acme Freight Pvt Ltd<\/BANKPARTYNAME><AMOUNT>5995.00<\/AMOUNT>/);
  assert.match(x, /<LEDGERNAME>Acme Freight Pvt Ltd<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes<\/ISPARTYLEDGER><AMOUNT>-5995.00<\/AMOUNT>/);
  assert.doesNotMatch(x, /VOUCHERNUMBER|GUID|UNIQUEREFERENCENUMBER/);
  // An expense paid from the bank: the header names the bank, the expense line is not a party line (Travel & Conveyance in the books).
  const e = buildBankVoucher(line({ id: 'p2', date: '2026-10-30', amount: -108, narration: 'UPI/111041094090/Conveyance/XX0998@ptsbi//ICIabc' }), ctx(), { ledger: 'Office Rent', approved: true });
  const ex = bankTallyXml([e]);
  assert.match(ex, new RegExp(`<PARTYLEDGERNAME>${BANK}</PARTYLEDGERNAME>`));
  assert.match(ex, /<LEDGERNAME>Office Rent<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>No<\/ISPARTYLEDGER>/);
  assert.match(ex, /<INSTRUMENTNUMBER>111041094090<\/INSTRUMENTNUMBER>/);
});

test('UTR: reference column first, then the number after IMPS / UPI / NEFT, then the longest digit run', () => {
  assert.equal(utrOf('anything', 'UTR998877'), 'UTR998877');
  assert.equal(utrOf('MMT/IMPS/630311532534/supplier/x/UBIN0905011', ''), '630311532534');
  assert.equal(utrOf('UPI/111041094090/Name/XX@bank', ''), '111041094090');
  assert.equal(utrOf('BY CLG 1234567890123 ACME', ''), '1234567890123');
  assert.equal(utrOf('SMS CHARGES', ''), '');
});

test('Contra and Receipt as the books export them (Contra 9, Receipt 283, 5 Dec 2026)', () => {
  const c = ctx();
  const out = buildBankVoucher(line({ id: 'c', amount: -3556, narration: 'NEFT HEATRONICS MEDICAL /XUTR/HDFCH00902957601', ref: '' }), c,
    { approved: true }, ['Payment', 'Receipt', 'Contra']);
  assert.equal(out.type, 'Contra');
  const xml = bankTallyXml([out]);
  // Paying bank first and in the header; both bank lines in favour of the company; no bank party name; UTR from the narration.
  const names = [...xml.matchAll(/<LEDGERNAME>([^<]+)<\/LEDGERNAME>/g)].map((m) => m[1]);
  assert.deepEqual(names, [BANK, 'ICICI Bank 0002']);
  assert.match(xml, new RegExp(`<PARTYLEDGERNAME>${BANK}</PARTYLEDGERNAME>`));
  assert.equal(xml.match(/<PAYMENTFAVOURING>Heatronics Medical Devices Private Limited<\/PAYMENTFAVOURING>/g)?.length, 2);
  assert.doesNotMatch(xml, /BANKPARTYNAME/);
  assert.match(xml, /<INSTRUMENTNUMBER>HDFCH00902957601<\/INSTRUMENTNUMBER>/);
  // Receipt to a non-party ledger: the bank is the header party, the other ledger is "in favour of" and the bank party name.
  const rc = ctx({ ledgers: [...ctx().ledgers, { name: 'CCPS Application - Test', primary: 'Share Application Money' }] });
  const rec = buildBankVoucher(line({ id: 'r', amount: 117456, narration: 'NEFT CR-ICIC0SF0002-TESTER-HEATRONICS-IN12609331217868' }), rc,
    { approved: true, ledger: 'CCPS Application - Test' }, ['Payment', 'Receipt', 'Contra']);
  assert.equal(rec.status, 'ready');
  // The sender part decides "our own account" on money in.
  assert.ok(suggest(line({ amount: 5000, narration: 'NEFT CR-ICIC0000002-HEATRONICS MEDICAL-HEATRONICS MEDICAL DEVICES-IN1234567890123' }), ctx()).skip);
  const rx = bankTallyXml([rec]);
  assert.match(rx, new RegExp(`<PARTYLEDGERNAME>${BANK}</PARTYLEDGERNAME>`));
  assert.match(rx, /<INSTRUMENTNUMBER>IN12609331217868<\/INSTRUMENTNUMBER>/);
  assert.match(rx, /<PAYMENTFAVOURING>CCPS Application - Test<\/PAYMENTFAVOURING>.*<BANKPARTYNAME>CCPS Application - Test<\/BANKPARTYNAME>/);
});
