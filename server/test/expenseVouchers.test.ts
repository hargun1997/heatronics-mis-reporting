// Expense vouchers (client/src/data/expenseVouchers): GST / RCM detection, voucher balance, duplicates, XML and the check guide.
// Synthetic bills only (this repo is public).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  balanced, buildVoucher, buildVouchers, detectTax, headById, HOME_GSTIN, ledgerMoves, sampleBills, type Bill,
} from '../../client/src/data/expenseVouchers/model.ts';
import { checkGuide, exportable, tallyXml } from '../../client/src/data/expenseVouchers/exports.ts';

const bill = (x: Partial<Bill>): Bill => ({
  id: 'x', headId: 'amazon', file: 'f.pdf', supplier: 'Supplier', supplierGstin: '27AACCF3970N1ZY', billedToGstin: HOME_GSTIN,
  billNo: 'B1', date: '2026-11-30', taxable: 1000, igst: 180, cgst: 0, sgst: 0, total: 1180, confidence: 0.99, ...x,
});

test('other state supplier = IGST, same state = CGST + SGST', () => {
  assert.equal(detectTax(bill({}), headById('meta')).kind, 'igst');
  const same = detectTax(bill({ supplierGstin: '09AACCF3970N1ZY', igst: 0, cgst: 90, sgst: 90 }), headById('meta'));
  assert.equal(same.kind, 'cgst-sgst');
  assert.equal(same.issues.length, 0);
});

test('wrong tax type for the states is flagged', () => {
  const t = detectTax(bill({ supplierGstin: '09AACCF3970N1ZY' }), headById('meta'));
  assert.ok(t.issues.some((i) => i.includes('same state')));
});

test('transporter with no GST = RCM at 5%, foreign = RCM IGST', () => {
  const p = detectTax(bill({ headId: 'porter', supplierGstin: '29AAPCS5426Q1ZU', igst: 0, total: 1000 }), headById('porter'));
  assert.equal(p.kind, 'rcm-igst');
  assert.equal(p.rate, 0.05);
  const local = detectTax(bill({ headId: 'porter', supplierGstin: '09AAPCS5426Q1ZT', igst: 0, total: 1000 }), headById('porter'));
  assert.equal(local.kind, 'rcm-cgst-sgst');
  assert.equal(detectTax(bill({ headId: 'other', supplierGstin: null, foreign: true, igst: 0, billedToGstin: null }), headById('other')).kind, 'rcm-igst');
});

test('bill to another Heatronics GSTIN uses that branch voucher type; a GSTIN not ours is flagged', () => {
  const v = buildVoucher(bill({ billedToGstin: '29AAGCH6109J1ZC' }));
  assert.equal(v.voucherType, 'Purchase-Expense-KARNATAKA');
  assert.ok(detectTax(bill({ billedToGstin: '09AAAAA0000A1Z5' }), headById('meta')).issues.some((i) => i.includes('not ours')));
});

test('every sample voucher balances; TDS comes off the party', () => {
  for (const v of buildVouchers(sampleBills())) assert.ok(balanced(v), v.id);
  const v = buildVoucher(bill({}));
  assert.equal(v.lines.find((l) => l.kind === 'tds')?.amount, 20);
  assert.equal(v.lines.find((l) => l.kind === 'party')?.amount, 1160);
});

test('same supplier + bill number twice = not booked', () => {
  const vs = buildVouchers([bill({ id: 'a' }), bill({ id: 'b', file: 'copy.pdf' })]);
  assert.equal(vs[0].status, 'review');
  assert.equal(vs[1].status, 'skip');
  const booked = buildVouchers([bill({ id: 'c' })], new Set(['27AACCF3970N1ZY|B1']));
  assert.equal(booked[0].status, 'skip');
});

test('XML holds only approved vouchers; Dr negative, Cr positive; bill no. in REFERENCE', () => {
  const vs = buildVouchers(sampleBills()).map((v) => (v.status === 'review' ? { ...v, status: 'ready' as const } : v));
  const xml = tallyXml(vs);
  const ready = exportable(vs);
  assert.equal((xml.match(/<VOUCHER /g) ?? []).length, ready.length);
  assert.match(xml, /<ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>No<\/ISPARTYLEDGER><AMOUNT>-/);
  assert.match(xml, /<REFERENCE>[^<]+<\/REFERENCE>/);
  assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);
});

test('check guide ledger totals: debit = credit', () => {
  const approved = buildVouchers(sampleBills()).map((v) => (v.status === 'review' ? { ...v, status: 'ready' as const } : v));
  const ready = exportable(approved);
  const m = ledgerMoves(ready);
  const dr = m.reduce((a, x) => a + x.dr, 0), cr = m.reduce((a, x) => a + x.cr, 0);
  assert.ok(Math.abs(dr - cr) < 0.05);
  const sheets = checkGuide(approved, 'Nov 2026');
  assert.deepEqual(sheets.map((s) => s.name), ['Steps', 'Ledger totals', 'By head', 'Bills', 'Not in the file']);
});

test('hand changes: voucher type, any line ledger, tax type, TDS, narration; undo = back to the suggestion', async () => {
  const { mergeOverride } = await import('../../client/src/data/expenseVouchers/model.ts');
  let o = mergeOverride(undefined, { voucherType: 'Journal' });
  o = mergeOverride(o, { ledger: { key: 'igst', name: 'Input IGST @18%', suggested: 'Input IGST' } });
  o = mergeOverride(o, { tds: null, narration: 'Meta ads Nov' });
  const v = buildVoucher(bill({ override: o }));
  assert.equal(v.voucherType, 'Journal');
  assert.equal(v.lines.find((l) => l.key === 'igst')?.ledger, 'Input IGST @18%');
  assert.equal(v.lines.find((l) => l.key === 'igst')?.suggested, 'Input IGST');
  assert.equal(v.tds, null);
  assert.equal(v.lines.find((l) => l.kind === 'party')?.amount, 1180);
  assert.equal(v.narration, 'Meta ads Nov');
  assert.equal(v.status, 'review', 'a changed voucher waits for a new approval (the page drops the old one)');
  assert.ok(balanced(v));
  // A ledger set back to its suggestion drops out of the override.
  const back = mergeOverride(o, { ledger: { key: 'igst', name: 'Input IGST', suggested: 'Input IGST' } });
  assert.equal(back?.ledgers, undefined);
});

test('tax type set by hand: IGST bill booked as CGST + SGST splits the GST in half and still balances', () => {
  const v = buildVoucher(bill({ override: { tax: 'cgst-sgst' } }));
  assert.equal(v.tax.kind, 'cgst-sgst');
  assert.deepEqual(v.lines.filter((l) => l.kind === 'gst').map((l) => l.amount), [90, 90]);
  assert.ok(balanced(v));
  assert.match(v.tax.why, /Set by hand/);
});

test('a bill already in a downloaded XML is "In XML" and stays out of the next XML', () => {
  const vs = buildVouchers([bill({ id: 'a' }), bill({ id: 'b', billNo: 'B2', exportedIn: { id: 'x-1', at: '2026-12-04T06:00:00Z' } })]);
  assert.equal(vs[1].status, 'exported');
  vs[0] = { ...vs[0], status: 'ready' };
  assert.deepEqual(exportable(vs).map((v) => v.id), ['a']);
});

// --- 4 Dec 2026: credit notes, branch bills, reader notes (synthetic) ---------------------------------------------------------
test('a credit note is a Debit Note with every line on the other side', () => {
  const v = buildVoucher(bill({ headId: 'amazon', billNo: 'KA-C-27-1000001', supplierGstin: '29AAICA3918J1ZE', credit: true, againstBill: 'KA-2627-1' }));
  assert.equal(v.voucherType, 'Debit Note');
  assert.equal(v.lines.find((l) => l.kind === 'party')?.side, 'Dr');
  assert.equal(v.lines.find((l) => l.kind === 'expense')?.side, 'Cr');
  assert.ok(balanced(v));
  // Old reads: an Amazon "-C-" number or minus amounts count as a credit note too.
  assert.equal(buildVoucher(bill({ headId: 'amazon', billNo: 'HR-C-27-48483' })).voucherType, 'Debit Note');
  const neg = buildVoucher(bill({ taxable: -1000, igst: -180, total: -1180 }));
  assert.equal(neg.voucherType, 'Debit Note');
  assert.ok(neg.lines.every((l) => l.amount >= 0));
  assert.match(tallyXml([{ ...buildVoucher(bill({ credit: true, againstBill: 'INV-9' })), status: 'ready' }]), /<NAME>INV-9<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE>/);
});

test('a bill billed to a branch GSTIN is not a problem; it takes the branch voucher type and GST ledgers', () => {
  const b = bill({ supplierGstin: '06AAICA3918J1ZM', billedToGstin: '06AAGCH6109J1ZK', igst: 0, cgst: 90, sgst: 90 });
  const ctx = { tax: { cgst: 'Input CGST', sgst: 'Input SGST', tds: {}, byState: { HARYANA: { cgst: 'CGST Input-Haryana', sgst: 'SGST Input-Haryana' } } } };
  const v = buildVoucher(b, { ctx });
  assert.equal(v.voucherType, 'Purchase-Expense-HARYANA');
  assert.equal(v.tax.kind, 'cgst-sgst');
  assert.ok(!v.issues.some((i) => /branch voucher type/.test(i)));
  assert.deepEqual(v.lines.filter((l) => l.kind === 'gst').map((l) => l.ledger), ['CGST Input-Haryana', 'SGST Input-Haryana']);
  const none = buildVoucher(b, { ctx: { tax: { tds: {} } } });
  assert.ok(none.issues.some((i) => /No Haryana input GST ledger/.test(i)));
});

test('a reader note sends a voucher to Check only when the reader is unsure', () => {
  assert.equal(buildVoucher(bill({ notes: 'Clear bill.', confidence: 0.95 })).issues.some((i) => /Reader note/.test(i)), false);
  assert.equal(buildVoucher(bill({ notes: 'Blurred total.', confidence: 0.7 })).issues.some((i) => /Reader note/.test(i)), true);
});

test('ambiguous: the reader is unsure, or the same number comes with another amount; small amounts keep their paise', async () => {
  assert.equal(buildVoucher(bill({ confidence: 0.6 })).status, 'ambiguous');
  const [a, b2, c] = buildVouchers([bill({ id: 'a' }), bill({ id: 'b', file: 'g.pdf' }), bill({ id: 'c', file: 'h.pdf', taxable: 2000, igst: 360, total: 2360 })]);
  assert.equal(a.status, 'review');
  assert.equal(b2.status, 'skip');
  assert.equal(c.status, 'ambiguous');
  const tiny = buildVoucher(bill({ taxable: 0.04, igst: 0.01, total: 0.05, credit: true, confidence: 0.95 }));
  assert.ok(balanced(tiny));
  assert.equal(tiny.lines.find((l) => l.kind === 'party')?.amount, 0.05);
  const { inrExact } = await import('../../client/src/utils/money.ts');
  assert.equal(inrExact(0.05), '₹0.05');
  assert.equal(inrExact(1234), '₹1,234');
});

test('only Tally voucher types and ledgers: past type first, names matched, the rest listed to create', async () => {
  const { ledgersToCreate, resolveLedger } = await import('../../client/src/data/expenseVouchers/model.ts');
  const known = new Set(['ShipRocket Collection A/C', 'Freight Outward - Shiprocket', 'IGST Input - 18%', 'TDS Payable - 194C']);
  assert.equal(resolveLedger('ShipRocket Collection', known), 'ShipRocket Collection A/C');
  assert.equal(resolveLedger('New Vendor', known), null);
  const ctx = { tax: { igst: 'IGST Input - 18%', tds: { '194C': 'TDS Payable - 194C' } }, known, types: ['Purchase-Expense', 'Journal', 'Debit Note'] };
  const v = buildVoucher(bill({ headId: 'shiprocket', supplierGstin: '06AAECB7131Q1ZE' }), { ctx });
  assert.equal(v.voucherType, 'Purchase-Expense');
  assert.equal(v.lines.find((l) => l.kind === 'party')?.ledger, 'ShipRocket Collection A/C');
  assert.deepEqual(v.toCreate, []);
  // A party's own past voucher type wins; a type Tally does not have is never used.
  const past = buildVoucher(bill({ headId: 'shiprocket', learned: { pastVouchers: 3, voucherType: 'Journal' } }), { ctx });
  assert.equal(past.voucherType, 'Journal');
  const branch = buildVoucher(bill({ headId: 'shiprocket', billedToGstin: '29AAGCH6109J1ZC' }), { ctx });
  assert.equal(branch.voucherType, 'Purchase-Expense');
  assert.ok(branch.issues.some((i) => /no Purchase-Expense voucher type for the KARNATAKA branch/.test(i)));
  const other = buildVoucher(bill({ headId: 'other', supplier: 'New Vendor' }), { ctx });
  assert.deepEqual(other.toCreate, ['New Vendor']);
  assert.equal(ledgersToCreate([other])[0].kind, 'party');
});
