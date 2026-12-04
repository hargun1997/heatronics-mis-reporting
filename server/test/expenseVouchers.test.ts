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
  assert.equal(v.voucherType, 'Purchase-Services-KARNATAKA');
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
  assert.equal(vs[0].status, 'ready');
  assert.equal(vs[1].status, 'skip');
  const booked = buildVouchers([bill({ id: 'c' })], new Set(['27AACCF3970N1ZY|B1']));
  assert.equal(booked[0].status, 'skip');
});

test('XML holds only ready vouchers; Dr negative, Cr positive; bill no. in REFERENCE', () => {
  const vs = buildVouchers(sampleBills());
  const xml = tallyXml(vs);
  const ready = exportable(vs);
  assert.equal((xml.match(/<VOUCHER /g) ?? []).length, ready.length);
  assert.match(xml, /<ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>No<\/ISPARTYLEDGER><AMOUNT>-/);
  assert.match(xml, /<REFERENCE>[^<]+<\/REFERENCE>/);
  assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);
});

test('check guide ledger totals: debit = credit', () => {
  const ready = exportable(buildVouchers(sampleBills()));
  const m = ledgerMoves(ready);
  const dr = m.reduce((a, x) => a + x.dr, 0), cr = m.reduce((a, x) => a + x.cr, 0);
  assert.ok(Math.abs(dr - cr) < 0.05);
  const sheets = checkGuide(buildVouchers(sampleBills()), 'Nov 2026');
  assert.deepEqual(sheets.map((s) => s.name), ['Steps', 'Ledger totals', 'By head', 'Bills', 'Not in the file']);
});
