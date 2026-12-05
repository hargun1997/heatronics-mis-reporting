// Expense vouchers, server half (server/src/services/expenseVouchers.ts): read normalising, learning from the stored books,
// real tax ledger names. Synthetic data only (this repo is public).
import test from 'node:test';
import assert from 'node:assert/strict';
import { bookedRefs, learnForBill, normaliseRead, taxLedgers, withLiveDays } from '../src/services/expenseVouchers.ts';
import { bookedIn, buildVouchers } from '../../client/src/data/expenseVouchers/model.ts';
import { exportable } from '../../client/src/data/expenseVouchers/exports.ts';
import type { TallyLedger, TallyVoucher } from '../src/connectors/tally/books.ts';

const L = (name: string, x: Partial<TallyLedger> = {}): TallyLedger => ({
  name, group: '', primary: '', gstin: '', registration: '', state: '', pan: '', opening: 0, billWise: false, tds: '', gstApplicable: '', taxType: '', dutyHead: '', ...x,
});
const masters = {
  ledgers: [
    L('Facebook India Online Services Pvt Ltd', { group: 'Service Creditors', primary: 'Sundry Creditors', gstin: '27AACCF3970N1ZY' }),
    L('Facebook Ads Expense', { group: 'Advertisement', primary: 'Indirect Expenses' }),
    L('Input IGST @18%', { group: 'GST Input', primary: 'Duties & Taxes', taxType: 'GST', dutyHead: 'IGST' }),
    L('Input IGST @5%', { group: 'GST Input', primary: 'Duties & Taxes', taxType: 'GST', dutyHead: 'IGST' }),
    L('Output IGST', { group: 'GST Output', primary: 'Duties & Taxes', taxType: 'GST', dutyHead: 'IGST' }),
    L('Input CGST', { group: 'GST Input', primary: 'Duties & Taxes', taxType: 'GST', dutyHead: 'CGST' }),
    L('Input SGST', { group: 'GST Input', primary: 'Duties & Taxes', taxType: 'GST', dutyHead: 'SGST' }),
    L('RCM IGST Payable', { group: 'GST Output', primary: 'Duties & Taxes', taxType: 'GST', dutyHead: 'IGST' }),
    L('TDS Payable 194C', { group: 'TDS', primary: 'Duties & Taxes', taxType: 'TDS' }),
    L('ICICI Bank', { group: 'Bank Accounts', primary: 'Bank Accounts' }),
  ],
};
const V = (x: Partial<TallyVoucher>): TallyVoucher => ({
  guid: Math.random().toString(36), date: '2026-10-31', type: 'Purchase-Services', number: '1', party: '', reference: '', referenceDate: '', narration: '',
  partyGstin: '', cancelled: false, optional: false, lines: [], inventory: [], ...x,
});
const fb = (ref: string, n: string) => V({
  number: n, party: 'Facebook India Online Services Pvt Ltd', reference: ref, partyGstin: '27AACCF3970N1ZY',
  lines: [
    { ledger: 'Facebook Ads Expense', amount: 1000 }, { ledger: 'Input IGST @18%', amount: 180 },
    { ledger: 'TDS Payable 194C', amount: -20 }, { ledger: 'Facebook India Online Services Pvt Ltd', amount: -1160 },
  ],
});
const vouchers = [fb('FB-1', '10'), fb('FB-2', '11'), V({ type: 'Payment', party: 'Facebook India Online Services Pvt Ltd', lines: [{ ledger: 'ICICI Bank', amount: -1160 }] })];

test('a file with 2 bills gives 2 bills; missing fields lower confidence', () => {
  const bills = normaliseRead({ bills: [
    { page: 1, vendor: 'Facebook India', vendorGstin: '27AACCF3970N1ZY', buyerGstin: '09AAGCH6109J1ZE', invoiceNo: 'FB-3', invoiceDate: '2026-11-30', taxable: 1000, igst: 180, total: 1180, confidence: 0.95 },
    { page: 2, vendor: 'Facebook India', taxable: 500 },
  ] }, { headId: 'meta', file: 'meta.pdf', idPrefix: 'x' });
  assert.equal(bills.length, 2);
  assert.equal(bills[0].billNo, 'FB-3');
  assert.equal(bills[0].page, 1);
  assert.equal(bills[0].confidence, 0.95);
  assert.ok(bills[1].confidence <= 0.5);
  assert.match(bills[1].notes ?? '', /bill number/);
});

test('foreign currency = foreign bill; a bad GSTIN is dropped', () => {
  const [b] = normaliseRead({ vendor: 'Anthropic', currency: 'USD', invoiceNo: 'A1', invoiceDate: '2026-11-01', total: 200, vendorGstin: 'XX123' }, { headId: 'other', file: 'a.pdf', idPrefix: 'y' });
  assert.equal(b.foreign, true);
  assert.equal(b.supplierGstin, null);
});

test('learn: party by GSTIN, expense ledger from past bills, TDS ledger, bill already booked', () => {
  const l = learnForBill({ supplier: 'FB India', supplierGstin: '27AACCF3970N1ZY', billNo: 'fb-2' }, vouchers, masters);
  assert.equal(l.partyLedger, 'Facebook India Online Services Pvt Ltd');
  assert.equal(l.partyHow, 'gstin');
  assert.deepEqual(l.pastLedger, { ledger: 'Facebook Ads Expense', count: 2 });
  assert.equal(l.tdsLedger, 'TDS Payable 194C');
  assert.match(l.booked ?? '', /11 on 2026-10-31/);
  assert.equal(l.pastVouchers, 2, 'payments are not bills');
  assert.equal(learnForBill({ supplier: 'FB India', supplierGstin: '27AACCF3970N1ZY', billNo: 'FB-9' }, vouchers, masters).booked, undefined);
});

test('tax ledgers: the most used input ledger, never output; TDS by section', () => {
  const t = taxLedgers(masters, vouchers);
  assert.equal(t.igst, 'Input IGST @18%');
  assert.equal(t.cgst, 'Input CGST');
  assert.equal(t.rcmIgstPayable, 'RCM IGST Payable');
  assert.equal(t.tds['194C'], 'TDS Payable 194C');
});

test('end to end: read + learned + Tally names = a ready voucher; booked bill = not booked', () => {
  const read = normaliseRead({ bills: [
    { vendor: 'Facebook India', vendorGstin: '27AACCF3970N1ZY', buyerGstin: '09AAGCH6109J1ZE', invoiceNo: 'FB-3', invoiceDate: '2026-11-30', taxable: 1000, igst: 180, total: 1180, confidence: 0.95 },
    { vendor: 'Facebook India', vendorGstin: '27AACCF3970N1ZY', buyerGstin: '09AAGCH6109J1ZE', invoiceNo: 'FB-2', invoiceDate: '2026-10-31', taxable: 1000, igst: 180, total: 1180, confidence: 0.95 },
  ] }, { headId: 'meta', file: 'meta.pdf', idPrefix: 'z' });
  for (const b of read) { b.learned = learnForBill(b, vouchers, masters); if (b.learned.pastLedger) b.pastLedger = b.learned.pastLedger; }
  const ctx = { tax: taxLedgers(masters, vouchers), known: new Set(masters.ledgers.map((l) => l.name)) };
  const vs = buildVouchers(read, new Set(), ctx);
  assert.equal(vs[0].status, 'review', vs[0].issues.join(' | '));
  assert.equal(exportable(vs).length, 0, 'nothing goes in the XML before a person approves it');
  vs[0] = { ...vs[0], status: 'ready' };
  assert.deepEqual(vs[0].lines.map((l) => l.ledger), ['Facebook Ads Expense', 'Input IGST @18%', 'TDS Payable 194C', 'Facebook India Online Services Pvt Ltd']);
  assert.equal(vs[1].status, 'skip');
  assert.equal(exportable(vs).length, 1);
});

test('a ledger not in Tally sends the voucher to Check', () => {
  const [b] = normaliseRead({ vendor: 'New Vendor', vendorGstin: '07AAAAA0000A1Z5', buyerGstin: '09AAGCH6109J1ZE', invoiceNo: 'N1', invoiceDate: '2026-11-30', taxable: 100, igst: 18, total: 118, confidence: 0.99 }, { headId: 'shopflo', file: 'n.pdf', idPrefix: 'n' });
  const [v] = buildVouchers([b], new Set(), { tax: taxLedgers(masters, vouchers), known: new Set(masters.ledgers.map((l) => l.name)) });
  assert.equal(v.status, 'check');
  assert.ok(v.issues.some((i) => i.includes('not in Tally')));
});

test('reader: one item per document in a file, and credit notes with positive amounts', () => {
  const raw = { bills: [
    { page: 1, docType: 'credit note', vendor: 'Meta', invoiceNo: 'ADS605-1', invoiceDate: '2026-11-01', taxable: -0.04, igst: -0.01, total: -0.05, originalInvoiceNo: '605-9', confidence: 0.9 },
    { page: 2, docType: 'credit note', vendor: 'Meta', invoiceNo: 'ADS605-1', invoiceDate: '2026-11-01', taxable: 8085, total: 8085, confidence: 0.9 },
    { page: 4, docType: 'tax invoice', vendor: 'Meta', invoiceNo: '605-2', invoiceDate: '2026-11-02', taxable: 100, igst: 18, total: 118, confidence: 0.95 },
  ] };
  const out = normaliseRead(raw, { headId: 'meta', file: 'f.pdf', idPrefix: 'x' });
  assert.equal(out.length, 2);
  assert.equal(out[0].credit, true);
  assert.equal(out[0].againstBill, '605-9');
  assert.equal(out[0].total, 0.05);
  assert.match(out[0].notes ?? '', /same number ADS605-1/);
  assert.equal(out[1].credit, undefined);
});

test('tax ledgers: branch GST ledgers go by state; home picks skip them', () => {
  const led = (name: string, dutyHead: string) => ({ name, group: 'Duties & Taxes', primary: 'Duties & Taxes', dutyHead }) as never;
  const t = taxLedgers({ ledgers: [led('Input CGST', 'CGST'), led('Input SGST', 'SGST'), led('CGST Input-Haryana', 'CGST'), led('SGST Input-Haryana', 'SGST')] }, []);
  assert.equal(t.cgst, 'Input CGST');
  assert.deepEqual(t.byState?.HARYANA, { cgst: 'CGST Input-Haryana', sgst: 'SGST Input-Haryana' });
});

test('one fee line is kept, so its words pick the ledger (Flipkart Delivery Charges bill, 5 Dec 2026)', () => {
  const [b] = normaliseRead({ vendor: 'Flipkart India Private Limited', vendorGstin: '29AACCF0683K1ZD', buyerGstin: '09AAGCH6109J1ZE', invoiceNo: 'NVRKA27000054425', invoiceDate: '2026-11-30',
    taxable: 2420, igst: 121, total: 2541, confidence: 0.98, items: [{ description: 'Delivery Charges', amount: 2420 }] }, { headId: 'flipkart', file: 'f.pdf', idPrefix: 'f' });
  assert.deepEqual(b.items, [{ description: 'Delivery Charges', amount: 2420 }]);
  const [v] = buildVouchers([b], new Set(), { tax: taxLedgers(masters, vouchers), known: new Set(masters.ledgers.map((l) => l.name)) });
  assert.ok(v.lines.some((l) => l.ledger === 'Flipkart Delivery Charges'), v.lines.map((l) => l.ledger).join(' | '));
  assert.equal(v.status, 'check', 'the ledger is not in Tally yet: create it, then reload');
  assert.ok(v.toCreate.includes('Flipkart Delivery Charges'));
});

test('already in Tally is worked out from the books on each load: a bill deleted in Tally comes back', () => {
  const books = [
    V({ date: '2026-11-30', type: 'Purchase-Expense', number: '9', party: 'Vendor X', partyGstin: '07AAAAA0000A1Z5', reference: 'inv-1' }),
    V({ date: '2026-11-30', type: 'Sales', number: '3', party: 'Vendor X', partyGstin: '07AAAAA0000A1Z5', reference: 'INV-2' }),
  ];
  const refs = bookedRefs(books);
  assert.deepEqual(refs.map((r) => r.ref), ['INV-1'], 'only supplier bills count');
  const bill = { billNo: 'INV-1', supplierGstin: '07AAAAA0000A1Z5', learned: { booked: 'Purchase-Expense 9 on 2026-11-30' } as never };
  assert.match(bookedIn(bill, refs) ?? '', /Purchase-Expense 9/);
  // The voucher is deleted in Tally and the day is read again: the live day wins over the stored copy.
  const live = { '2026-11-30': { at: '2026-12-05T10:00:00Z', vouchers: [] } };
  const after = withLiveDays(books, live, { '2026-11': '2026-12-04T10:00:00Z' });
  assert.equal(bookedIn(bill, bookedRefs(after)), null);
  // A stored copy read after the live day wins again.
  assert.equal(withLiveDays(books, live, { '2026-11': '2026-12-06T10:00:00Z' }).length, 2);
});
