// Expense vouchers (client/src/data/expenseVouchers): GST / RCM detection, voucher balance, duplicates, XML and the check guide.
// Synthetic bills only (this repo is public).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  balanced, buildVoucher, buildVouchers, detectTax, headById, HOME_GSTIN, ledgerMoves, sampleBills, splitItems, headForParty, checkSteps, type Bill,
} from '../../client/src/data/expenseVouchers/model.ts';
import { checkGuide, exportable, tallyXml } from '../../client/src/data/expenseVouchers/exports.ts';

const bill = (x: Partial<Bill>): Bill => ({
  id: 'x', headId: 'amazon', file: 'f.pdf', supplier: 'Not read', supplierGstin: '27AACCF3970N1ZY', billedToGstin: HOME_GSTIN,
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

test('Porter is booked as the books do (no RCM, Freight Inward, 194C); foreign = RCM IGST', () => {
  const p = buildVoucher(bill({ headId: 'porter', supplierGstin: '29AAPCS5426Q1ZU' }));
  assert.equal(p.tax.kind, 'rcm-igst');
  assert.ok(!p.lines.some((l) => l.kind === 'gst'));
  assert.equal(p.lines.find((l) => l.kind === 'party')?.ledger, 'Porter');
  assert.equal(p.lines.find((l) => l.kind === 'expense')?.ledger, 'Freight Inward - Porter/Transport');
  assert.equal(p.lines.find((l) => l.kind === 'tds')?.amount, 20);
  assert.equal(detectTax(bill({ headId: 'other', supplierGstin: null, foreign: true, igst: 0, billedToGstin: null }), headById('other')).kind, 'rcm-igst');
});

test('bill to another Heatronics GSTIN stays Purchase-Expense (as the books do); a GSTIN not ours is flagged', () => {
  const v = buildVoucher(bill({ billedToGstin: '29AAGCH6109J1ZC' }));
  assert.equal(v.voucherType, 'Purchase-Expense');
  assert.ok(detectTax(bill({ billedToGstin: '09AAAAA0000A1Z5' }), headById('meta')).issues.some((i) => i.includes('not ours')));
});

test('every sample voucher balances; TDS comes off the party', () => {
  for (const v of buildVouchers(sampleBills())) assert.ok(balanced(v), v.id);
  const v = buildVoucher(bill({ headId: 'meta' }));
  assert.equal(v.lines.find((l) => l.kind === 'tds')?.amount, 20);
  assert.equal(v.lines.find((l) => l.kind === 'party')?.amount, 1160);
});

test('Tally exports (5 Dec 2026): Amazon ADS TDS goes to "TDS (Amazon)" and the party keeps the full bill; TDS keeps the paise (founder rule); branch bill on the rate ledgers', async () => {
  const ads = buildVoucher(bill({ headId: 'amazon', billNo: 'ADS-1', taxable: 1000.6 , igst: 180.11, total: 1180.71 }));
  assert.deepEqual(ads.lines.filter((l) => l.kind === 'tds').map((l) => [l.side, l.ledger, l.amount]), [['Cr', 'TDS Payable 194C', 20.01], ['Dr', 'TDS (Amazon)', 20.01]]);
  assert.equal(buildVoucher(bill({ headId: 'meta', taxable: 14518.81, igst: 2613.39, total: 17132.2 })).tds?.amount, 290.37, 'paise kept, cut down');
  assert.equal(ads.lines.find((l) => l.kind === 'party')?.amount, 1180.71);
  assert.ok(balanced(ads));
  const hr = buildVoucher(bill({ headId: 'amazon', supplierGstin: '06AACCF3970N1ZY', billedToGstin: '06AAGCH6109J1ZK', igst: 0, cgst: 90, sgst: 90 }),
    { ctx: { tax: { tds: {}, byRate: { cgst: { 9: 'CGST Input - 9%' }, sgst: { 9: 'SGST Input - 9%' } }, byState: { HARYANA: { cgst: 'CGST Input-HARYANA', sgst: 'SGST Input-HARYANA' } } } } } as never);
  assert.deepEqual(hr.lines.filter((l) => l.kind === 'gst').map((l) => l.ledger), ['CGST Input - 9%', 'SGST Input - 9%']);
  const { tallyXml } = await import('../../client/src/data/expenseVouchers/exports.ts');
  const meta = { ...buildVoucher(bill({ headId: 'meta', billNo: 'ADS605-1' })), status: 'ready' as const };
  const x = tallyXml([meta]);
  assert.ok(x.includes('<NAME>ADS605-1</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>1180.00</AMOUNT>') && x.includes('<AMOUNT>-20.00</AMOUNT></BILLALLOCATIONS.LIST>'), 'bill at full value + TDS as a minus line');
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
  // A bill set by hand to a Journal is kept as typed, but it is a problem: a supplier bill is a purchase voucher.
  assert.equal(v.status, 'check');
  assert.ok(v.issues.some((i) => /not a purchase type/.test(i)));
  assert.equal(buildVoucher(bill({ override: { voucherType: 'Purchase-Expense' } })).status, 'review', 'a changed voucher waits for a new approval (the page drops the old one)');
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

test('a branch bill is not a problem: Purchase-Expense on the home GST ledgers by rate (as the books do)', () => {
  const b = bill({ supplierGstin: '06AAICA3918J1ZM', billedToGstin: '06AAGCH6109J1ZK', igst: 0, cgst: 90, sgst: 90 });
  const tax = { cgst: 'Input CGST', sgst: 'Input SGST', tds: {}, byRate: { cgst: { '9': 'CGST Input - 9%', '2.5': 'CGST Input - 2.5%' }, sgst: { '9': 'SGST Input - 9%' }, igst: { '18': 'IGST Input - 18%', '5': 'IGST Input - 5%' } } };
  const v = buildVoucher(b, { ctx: { tax } });
  assert.equal(v.voucherType, 'Purchase-Expense');
  assert.equal(v.tax.kind, 'cgst-sgst');
  assert.deepEqual(v.lines.filter((l) => l.kind === 'gst').map((l) => l.ledger), ['CGST Input - 9%', 'SGST Input - 9%']);
  assert.equal(v.issues.filter((i) => /GST ledger|voucher type/.test(i)).length, 0);
  const five = buildVoucher(bill({ igst: 50, total: 1050 }), { ctx: { tax } });
  assert.equal(five.lines.find((l) => l.kind === 'gst')?.ledger, 'IGST Input - 5%');
});

test('a credit note is a Debit Note with no TDS', () => {
  const v = buildVoucher(bill({ headId: 'meta', credit: true, againstBill: 'INV-1' }));
  assert.equal(v.voucherType, 'Debit Note');
  assert.equal(v.lines.some((l) => l.kind === 'tds'), false);
  assert.ok(balanced(v));
});

test('a bill with several fee lines takes one expense ledger per fee, from the party\'s past ledgers', () => {
  const learned = { pastVouchers: 9, expenseLedgers: [{ ledger: 'Amazon Storage Fee', count: 5 }, { ledger: 'Amazon Weight Handling Fee', count: 5 }, { ledger: 'Amazon Pick & Pack Fee', count: 3 }] };
  const items = [{ description: 'FBA Storage Fee', amount: 400 }, { description: 'FBA Weight Handling Fee', amount: 350 }, { description: 'Pick and Pack Fee', amount: 200 }, { description: 'Mystery charge', amount: 50 }];
  const v = buildVoucher(bill({ learned, items, pastLedger: { ledger: 'Amazon Storage Fee', count: 5 } }));
  const ex = v.lines.filter((l) => l.kind === 'expense');
  assert.deepEqual(ex.map((l) => [l.ledger, l.amount]), [['Amazon Storage Fee', 450], ['Amazon Weight Handling Fee', 350], ['Amazon Pick & Pack Fee', 200]]);
  assert.ok(v.issues.some((i) => /Mystery charge/.test(i)));
  assert.ok(balanced(v));
  // Lines that do not add up to the taxable value = one line, as before.
  assert.equal(buildVoucher(bill({ learned, items: items.slice(0, 2) })).lines.filter((l) => l.kind === 'expense').length, 1);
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
  const known = new Set(['ShipRocket Collection A/C', 'Freight Charges (Shiprocket)', 'IGST Input - 18%', 'TDS Payable - 194C']);
  assert.equal(resolveLedger('ShipRocket Collection', known), 'ShipRocket Collection A/C');
  assert.equal(resolveLedger('New Vendor', known), null);
  const ctx = { tax: { igst: 'IGST Input - 18%', tds: { '194C': 'TDS Payable - 194C' } }, known, types: ['Purchase-Expense', 'Purchase-Services', 'Journal', 'Debit Note', 'Sales-Amazon-HARYANA'] };
  const v = buildVoucher(bill({ headId: 'shiprocket', supplierGstin: '06AAECB7131Q1ZE' }), { ctx });
  assert.equal(v.voucherType, 'Purchase-Expense');
  assert.equal(v.lines.find((l) => l.kind === 'party')?.ledger, 'ShipRocket Collection A/C');
  assert.deepEqual(v.toCreate, []);
  // A party's own past purchase type wins; a learned type of another family (Journal, Sales) is never used.
  const past = buildVoucher(bill({ headId: 'shiprocket', learned: { pastVouchers: 3, voucherType: 'Purchase-Services' } }), { ctx });
  assert.equal(past.voucherType, 'Purchase-Services');
  for (const wrong of ['Journal', 'Sales-Amazon-HARYANA']) {
    const w = buildVoucher(bill({ headId: 'shiprocket', learned: { pastVouchers: 3, voucherType: wrong } }), { ctx });
    assert.equal(w.voucherType, 'Purchase-Expense', wrong);
  }
  const branch = buildVoucher(bill({ headId: 'shiprocket', billedToGstin: '29AAGCH6109J1ZC' }), { ctx });
  assert.equal(branch.voucherType, 'Purchase-Expense');
  assert.ok(!branch.issues.some((i) => /voucher type/.test(i)));
  const other = buildVoucher(bill({ headId: 'other', supplier: 'New Vendor' }), { ctx });
  assert.deepEqual(other.toCreate, ['New Vendor']);
  assert.equal(ledgersToCreate([other])[0].kind, 'party');
});

// November 2026 end-to-end run (4 Dec 2026): every problem found when the month's bills went through to the XML. Synthetic data.
test('Nov run: a learned Sales voucher type is never used, and the XML refuses a bill of the wrong family', async () => {
  const { tallyXml, exportable } = await import('../../client/src/data/expenseVouchers/exports.ts');
  const v = buildVoucher(bill({ learned: { pastVouchers: 30, voucherType: 'Sales-Amazon-HARYANA' } }));
  assert.equal(v.voucherType, 'Purchase-Expense');
  const forced = { ...buildVoucher(bill({ override: { voucherType: 'Sales-Amazon-HARYANA' } })), status: 'ready' as const };
  assert.equal(exportable([forced]).length, 0);
  assert.ok(!tallyXml([forced]).includes('Sales-Amazon'));
});

test('Nov run: the server learns from bill vouchers only, takes the party the books used for the GSTIN, and the same bill series', async () => {
  const { learnForBill } = await import('../src/services/expenseVouchers.ts');
  const L = (name: string, group: string, primary: string, gstin = '') => ({ name, group, primary, gstin, registration: '', state: '', pan: '', opening: 0, billWise: false, tds: '', gstApplicable: '', taxType: '', dutyHead: '' });
  const masters = { ledgers: [L('Amazon Expenses (Creditors)', 'Amazon Creditors', 'Current Liabilities'), L('Amazon Seller Debtor (KA)', 'Sundry Debtors', 'Current Assets', '29AAICA3918J1ZE'),
    L('Amazon Ads', 'Amazon Channel Fees', 'Indirect Expenses'), L('Listing Fees - Amazon', 'Amazon Channel Fees', 'Indirect Expenses'), L('Removal Fee- Amazon', 'Amazon Channel Fees', 'Indirect Expenses'),
    L('Refund Processig Fee- Amazon', 'Amazon Channel Fees', 'Indirect Expenses'), L('Amazon Sales', 'Ecommerce Sales', 'Sales Accounts')] };
  let n = 0;
  const V = (type: string, party: string, ref: string, lines: [string, number][]) => ({ guid: `g${++n}`, date: '2026-10-31', type, number: String(n), party, reference: ref, referenceDate: '', narration: '', partyGstin: '29AAICA3918J1ZE', cancelled: false, optional: false, inventory: [], lines: lines.map(([ledger, amount]) => ({ ledger, amount })) });
  const A = 'Amazon Expenses (Creditors)';
  const vouchers = [
    V('Purchase-Expense', A, 'ADS-2627-1', [[A, -100], ['Amazon Ads', 90], ['IGST Input - 18%', 12], ['TDS Payable - 194C (Contractors)', -2]]),
    V('Purchase-Expense', A, 'KA-2627-1', [[A, -100], ['Listing Fees - Amazon', 85], ['IGST Input - 18%', 15]]),
    V('Purchase-Expense', A, 'KA-2627-2', [[A, -100], ['Refund Processig Fee- Amazon', 85], ['IGST Input - 18%', 15]]),
    ...Array.from({ length: 5 }, () => V('Sales-Amazon-KARNATAKA', 'Amazon Seller A/c', '', [['Amazon Seller A/c', 100], ['Amazon Sales', -100]])),
  ];
  const fee = learnForBill({ supplier: 'Amazon Seller Services Private Limited', supplierGstin: '29AAICA3918J1ZE', billNo: 'KA-2627-9' }, vouchers as never, masters as never);
  assert.equal(fee.partyLedger, A, 'the GSTIN is on a debtor ledger too: the books use the creditor');
  assert.equal(fee.voucherType, 'Purchase-Expense');
  assert.deepEqual(fee.tdsSeen, { with: 0, of: 2 });
  assert.equal(fee.basis, 'series');
  assert.ok(fee.expenseLedgers?.some((x) => x.ledger === 'Refund Processig Fee- Amazon'), '"Processig" holds "cess": it is not a tax ledger');
  assert.ok(fee.expenseLedgers?.some((x) => x.ledger === 'Removal Fee- Amazon'), 'a ledger of the same group the party never used');
  const ads = learnForBill({ supplier: 'Amazon Seller Services Private Limited', supplierGstin: '29AAICA3918J1ZE', billNo: 'ADS-2627-9' }, vouchers as never, masters as never);
  assert.equal(ads.pastLedger?.ledger, 'Amazon Ads');
  assert.deepEqual(ads.tdsSeen, { with: 1, of: 1 });
});

test('Nov run: TDS as the books do it per bill series; fee lines find the group ledgers', () => {
  const learned = { pastVouchers: 4, basis: 'series' as const, tdsSeen: { with: 0, of: 3 }, expenseLedgers: [{ ledger: 'Listing Fees - Amazon', count: 3 }, { ledger: 'Refund Processig Fee- Amazon', count: 0 }, { ledger: 'Shipping Charge Back Fee- Amazon', count: 0 }] };
  const items = [{ description: 'Listing Fee', amount: 700 }, { description: 'Refund Processing Fee', amount: 200 }, { description: 'Shipping Chargeback Fee', amount: 100 }];
  const v = buildVoucher(bill({ learned, items, pastLedger: { ledger: 'Listing Fees - Amazon', count: 3 } }));
  assert.equal(v.tds, null, 'Amazon fee bills: no TDS in the books');
  assert.deepEqual(v.lines.filter((l) => l.kind === 'expense').map((l) => l.ledger), ['Listing Fees - Amazon', 'Refund Processig Fee- Amazon', 'Shipping Charge Back Fee- Amazon']);
  const ads = buildVoucher(bill({ billNo: 'ADS-1', learned: { pastVouchers: 1, basis: 'series', tdsSeen: { with: 1, of: 1 } } }));
  assert.equal(ads.tds?.amount, 20);
});

test('Nov run: reverse charge stated on the bill (Porter GTA 5 %), foreign online-services IGST to cost, ad-credit bills not booked', () => {
  const p = buildVoucher(bill({ headId: 'porter', supplierGstin: '07AAGCR8772D1Z4', igst: 0, total: 1000, reverseCharge: true }));
  assert.equal(p.tax.kind, 'rcm-igst');
  // Tally export of a Porter bill: no GST or RCM lines, only the expense, TDS and the party (the ledger carries "reverse charge applicable").
  assert.equal(p.lines.filter((l) => l.kind === 'rcm' || l.kind === 'gst').length, 0);
  assert.equal(p.lines.find((l) => l.kind === 'party')?.amount, 980);
  assert.ok(balanced(p));
  const shop = buildVoucher(bill({ headId: 'other', supplier: 'Shopify Commerce Singapore Pte. Ltd.', supplierGstin: '9921SGP29003OS0', billedToGstin: null, igst: 180, total: 1180 }));
  assert.equal(shop.tax.kind, 'none');
  assert.equal(shop.lines.find((l) => l.kind === 'expense')?.amount, 1180);
  assert.equal(shop.tds, null);
  assert.ok(balanced(shop));
  const credit = buildVoucher(bill({ headId: 'meta', billNo: '', igst: 0, total: 1, taxable: 1, paidByCredit: true }));
  assert.equal(credit.status, 'skip');
});

test('Nov run: a bill in the wrong folder never takes that head\'s party; a voucher with a ledger to create stays out of the XML', async () => {
  const { exportable } = await import('../../client/src/data/expenseVouchers/exports.ts');
  const known = new Set(['SHOPFLO TECHNOLOGIES PVT LTD', 'Checkout Fee - Shopflo', 'Shopify Subscription', 'Shopify Prepaid Receivable', 'IGST Input - 18%']);
  const v = buildVoucher(bill({ headId: 'shopflo', supplier: 'Shopify Commerce Singapore Pte. Ltd.', supplierGstin: '9921SGP29003OS0', billedToGstin: null }), { ctx: { tax: { tds: {} }, known, types: ['Purchase-Expense'] } });
  assert.equal(v.lines.find((l) => l.kind === 'party')?.ledger, 'Shopify Commerce Singapore Pte. Ltd.');
  assert.equal(v.lines.find((l) => l.kind === 'expense')?.ledger, 'Shopify Subscription');
  assert.deepEqual(v.toCreate, ['Shopify Commerce Singapore Pte. Ltd.']);
  assert.equal(exportable([{ ...v, status: 'ready' }]).length, 0);
  // Bills before credit notes in the file.
  const bills = [{ ...buildVoucher(bill({ id: 'c', billNo: 'KA-C-1', credit: true })), status: 'ready' as const }, { ...buildVoucher(bill({ id: 'b', billNo: 'KA-1' })), status: 'ready' as const }];
  assert.deepEqual(exportable(bills).map((x) => x.bill.billNo), ['KA-1', 'KA-C-1']);
});

test('Nov run: a scrambled text layer (Porter) is not sent as text; a real one is', async () => {
  const { readableText } = await import('../../client/src/utils/pdfText.ts');
  assert.equal(readableText('Tax inv oc einv oc INumcb r 2077f0S2 TvDad luvNiD A₹21,60466 --­7-­‐CUTO HlTERIeOC'), false);
  assert.equal(readableText('Tax Invoice\nInvoice Number: HR-2627-95883\nTotal Invoice amount INR 27885.87'), true);
});

test('XML sets our GST registration from the billed-to GSTIN', async () => {
  const { tallyXml } = await import('../../client/src/data/expenseVouchers/exports.ts');
  const hr = tallyXml([{ ...buildVoucher(bill({ billedToGstin: '06AAGCH6109J1ZK' })), status: 'ready' }]);
  assert.match(hr, /<GSTREGISTRATION TAXTYPE="GST" TAXREGISTRATION="06AAGCH6109J1ZK">Haryana Registration<\/GSTREGISTRATION>/);
  assert.match(hr, /<CMPGSTIN>06AAGCH6109J1ZK<\/CMPGSTIN>/);
  const home = tallyXml([{ ...buildVoucher(bill({ billedToGstin: null, foreign: true })), status: 'ready' }]);
  assert.match(home, />Uttar Pradesh Registration</);
});

test('ad invoices: every campaign line goes on the one ad ledger (no "No past ledger fits")', () => {
  const b = { ...bill({ id: 'm1', headId: 'meta', supplier: 'Facebook India Online Services Pvt. Ltd.' }), items: [{ text: 'Brand_Knee_CBO_Open', amount: 600 }, { text: 'Brand_ABO_Retarget', amount: 400 }] } as never;
  const v = buildVoucher(b, { ctx: { known: new Set(['Meta Ads (Direct)', 'Other Fee Ledger']) } } as never);
  const dr = v.lines.filter((l) => l.kind === 'expense');
  assert.equal(dr.length, 1);
  assert.ok(dr.every((l) => l.ledger === dr[0].ledger), 'one expense ledger');
  assert.ok(!v.issues.some((i) => /No past ledger fits/.test(i)));
});

test('no invoice number = not booked; typing the number brings the voucher back', () => {
  const v = buildVoucher(bill({ id: 'n1', billNo: '' }));
  assert.equal(v.status, 'skip');
  assert.match(v.issues[0], /No invoice number/);
  assert.notEqual(buildVoucher(bill({ id: 'n1', billNo: 'INV-9' })).status, 'skip');
});

test("XML layout = Tally's own export of a booked bill: Invoice Voucher View, LEDGERENTRIES, party state, place of supply, no bill allocation on a ledger without bill-wise", async () => {
  const { tallyXml } = await import('../../client/src/data/expenseVouchers/exports.ts');
  const b = bill({ id: 'L1', supplierGstin: '09AACCF3970N1ZY', igst: 0, cgst: 90, sgst: 90, billNo: 'UP-1' });
  const off = { ...buildVoucher(b, { ctx: { billWise: new Set<string>() } } as never), status: 'ready' as const };
  const x = tallyXml([off]);
  for (const t of ['OBJVIEW="Invoice Voucher View"', '<PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>', '<VCHENTRYMODE>Accounting Invoice</VCHENTRYMODE>', '<ISINVOICE>Yes</ISINVOICE>',
    '<STATENAME>Uttar Pradesh</STATENAME>', '<PLACEOFSUPPLY>Uttar Pradesh</PLACEOFSUPPLY>', '<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>', '<VCHSTATUSTAXUNIT>Uttar Pradesh Registration</VCHSTATUSTAXUNIT>', '<LEDGERENTRIES.LIST>'])
    assert.ok(x.includes(t), t);
  assert.ok(!x.includes('ALLLEDGERENTRIES'));
  assert.ok(!x.includes('BILLALLOCATIONS'), 'no bill-wise on the party ledger = no allocation');
  const on = { ...buildVoucher(b), status: 'ready' as const };
  assert.ok(tallyXml([on]).includes('<BILLTYPE>New Ref</BILLTYPE>'), 'bill-wise ledger (or no masters) keeps the New Ref');
});

test('Day Book 31 Oct 2026: Easebuzz and Snapmint bills carry 194H 2 %, Google and Meta 194C 2 %', () => {
  assert.deepEqual(headById('easebuzz').tds, { section: '194H', rate: 0.02 });
  assert.deepEqual(headById('snapmint').tds, { section: '194H', rate: 0.02 });
  assert.deepEqual(headById('google').tds, { section: '194C', rate: 0.02 });
  assert.deepEqual(headById('meta').tds, { section: '194C', rate: 0.02 });
});

test('Tally exports 5 Dec 2026: Flipkart fee bills on "Flipkart Seller Account", TDS on ad lines only, Blinkit no TDS, Shopflo 194J 2 %', () => {
  assert.equal(headById('flipkart').partyLedger, 'Flipkart Seller Account');
  assert.deepEqual(headById('flipkart').tds, { section: '194C', rate: 0.02 });
  assert.equal(headById('flipkart').tdsOnAds, true);
  assert.equal(headById('blinkit').tds, undefined);
  assert.deepEqual(headById('shopflo').tds, { section: '194J', rate: 0.02 });
});

test('Flipkart fee lines: an ad services line goes to the ad ledger (Tally export 5 Dec 2026)', () => {
  const b = bill({ headId: 'flipkart', supplier: 'Flipkart Internet Private Limited', taxable: 1459.92, igst: 262.79, total: 1722.71,
    items: [{ description: 'Fixed Fee', amount: 124 }, { description: 'Commission Fee', amount: 331.92 }, { description: 'Ad Services Fee', amount: 1004 }],
    learned: { partyLedger: 'Flipkart Seller Account', partyHow: 'gstin', pastVouchers: 8, expenseLedgers: [
      { ledger: 'Flipkart -Commision Fees', count: 8 }, { ledger: 'Fixed Fees-Flipkart', count: 8 }, { ledger: 'Flipkart Ad Services Fee', count: 6 }] } as never });
  const rows = splitItems(b, 'Flipkart -Commision Fees');
  const by = Object.fromEntries(rows.map((r) => [r.ledger, r.amount]));
  assert.equal(by['Flipkart Ad Services Fee'], 1004);
  assert.equal(by['Fixed Fees-Flipkart'], 124);
  assert.equal(by['Flipkart -Commision Fees'], 331.92);
});

test('Flipkart: 194C 2 % on the ad lines only; commission and fixed fee carry none; a bill with no ad line has no TDS', () => {
  const learned = { partyLedger: 'Flipkart Seller Account', partyHow: 'gstin', pastVouchers: 8, tdsSeen: { with: 0, of: 8 }, expenseLedgers: [
    { ledger: 'Flipkart -Commision Fees', count: 8 }, { ledger: 'Fixed Fees-Flipkart', count: 8 }, { ledger: 'Flipkart Ad Services Fee', count: 6 }] } as never;
  const mixed = buildVoucher(bill({ headId: 'flipkart', supplier: 'Flipkart Internet Private Limited', taxable: 1459.92, igst: 262.79, total: 1722.71, learned,
    items: [{ description: 'Fixed Fee', amount: 124 }, { description: 'Commission Fee', amount: 331.92 }, { description: 'Ad Services Fee', amount: 1004 }] }));
  assert.equal(mixed.tds?.amount, 20.08); // 2 % of ₹1,004 only
  const feesOnly = buildVoucher(bill({ headId: 'flipkart', supplier: 'Flipkart Internet Private Limited', taxable: 455.92, igst: 82.07, total: 537.99, learned,
    items: [{ description: 'Fixed Fee', amount: 124 }, { description: 'Commission Fee', amount: 331.92 }] }));
  assert.equal(feesOnly.tds, null);
});

test('BiteSpeed head = the books: Actartly party, Communication Charges, 194J 2 % with paise; plan line → Bitespeed Subscription', () => {
  const h = headById('bitespeed');
  assert.equal(h.partyLedger, 'Actartly Technology Pvt. Ltd. (Bite Speed)');
  assert.deepEqual(h.tds, { section: '194J', rate: 0.02 });
  const learned = { partyLedger: 'Actartly Technology Pvt. Ltd. (Bite Speed)', partyHow: 'gstin', pastVouchers: 12, expenseLedgers: [{ ledger: 'Bitespeed Communication Charges', count: 12 }] } as never;
  const v = buildVoucher(bill({ headId: 'bitespeed', supplier: 'Actartly Technology Private Limited', supplierGstin: '29AAQCA9394N1ZG', taxable: 5000, igst: 900, total: 5900, learned }));
  assert.equal(v.tds?.amount, 100);
  const rows = splitItems(bill({ headId: 'bitespeed', taxable: 7000, learned,
    items: [{ description: 'WhatsApp conversation credits', amount: 5000 }, { description: 'Growth plan subscription', amount: 2000 }] }), 'Bitespeed Communication Charges');
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.ledger, r.amount])), { 'Bitespeed Communication Charges': 5000, 'Bitespeed Subscription': 2000 });
});

test('Parity: a bill under "Other bills" whose books party is a head party books as that head (Snapmint TDS from One invoice)', () => {
  const learned = { partyLedger: 'Snapmint Collection', partyHow: 'gstin', pastVouchers: 6, expenseLedgers: [{ ledger: 'BNPL Processing Fee - Snapmint', count: 6 }] } as never;
  const v = buildVoucher(bill({ headId: 'other', supplier: 'Snapmint Credit Advisory Private Limited', taxable: 1619.78, igst: 291.56, total: 1911.34, learned }));
  assert.deepEqual(v.tds ? { section: v.tds.section, amount: v.tds.amount } : null, { section: '194H', amount: 32.39 });
  assert.equal(headForParty('Blink Commerce Private Limited (Delhi)'), 'blinkit');
  assert.equal(headForParty('Some Other Vendor'), null);
  const steps = checkSteps([v], 'these invoices');
  assert.match(steps[2], /1 voucher imported/);
  assert.doesNotMatch(steps.join(' '), /Purchase-Services/);
});

test('Tally import (5 Dec 2026): the party line goes first (invoice view); voucher number = the supplier invoice number', async () => {
  const X = await import('../../client/src/data/expenseVouchers/exports.ts');
  const learned = { partyLedger: 'Snapmint Collection', partyHow: 'gstin', pastVouchers: 6, expenseLedgers: [{ ledger: 'BNPL Processing Fee - Snapmint', count: 6 }] } as never;
  const a = { ...buildVoucher(bill({ id: 'a', headId: 'snapmint', billNo: '52592', date: '2026-11-30', taxable: 1619.78, igst: 291.56, total: 1911.34, learned })), status: 'ready' as const };
  const xml = X.tallyXml([a]);
  const names = [...xml.matchAll(/<LEDGERNAME>([^<]+)<\/LEDGERNAME>/g)].map((m) => m[1]);
  assert.equal(names[0], 'Snapmint Collection');
  assert.match(xml, /<VOUCHERNUMBER>52592<\/VOUCHERNUMBER><REFERENCE>52592<\/REFERENCE>/);
});

test('TDS link (Tally exports 5 Dec 2026): a 194C / 194H bill carries the nature of payment, deductee, expense, rate, base and TDS on the TDS line', async () => {
  const X = await import('../../client/src/data/expenseVouchers/exports.ts');
  const learned = { partyLedger: 'Facebook India Online Services Private Limited', partyHow: 'gstin', pastVouchers: 6, expenseLedgers: [{ ledger: 'Meta Ads (Direct)', count: 6 }] } as never;
  const meta = { ...buildVoucher(bill({ id: 'm', headId: 'meta', billNo: 'FBADS-1', taxable: 14518.81, igst: 2613.39, total: 17132.2, learned })), status: 'ready' as const };
  const xml = X.voucherXml(meta);
  const tdsLine = /<LEDGERENTRIES\.LIST><LEDGERNAME>(TDS Payable[^<]*)<\/LEDGERNAME>(.*?)<\/LEDGERENTRIES\.LIST>/.exec(xml);
  assert.ok(tdsLine, 'TDS line present');
  assert.match(tdsLine![2], /<CATEGORY>Payment to Contractor-194C<\/CATEGORY><TAXTYPE>TDS<\/TAXTYPE><PARTYLEDGER>Facebook India Online Services Private Limited<\/PARTYLEDGER><EXPENSES>Meta Ads \(Direct\)<\/EXPENSES>/);
  assert.match(tdsLine![2], new RegExp(`<DUTYLEDGER>${tdsLine![1].replace(/[()]/g, '\\$&')}</DUTYLEDGER><TAXRATE>2</TAXRATE><ASSESSABLEAMOUNT>14518.81</ASSESSABLEAMOUNT><TAX>290.37</TAX>`));
  // Only the TDS line carries it; the send guard still accepts the voucher (no master tags).
  assert.equal(xml.match(/TAXOBJECTALLOCATIONS\.LIST>/g)?.length, 2);
  const snap = buildVoucher(bill({ headId: 'snapmint', taxable: 1619.78, igst: 291.56, total: 1911.34 }));
  assert.match(X.voucherXml(snap), /<CATEGORY>Commission\/Brokerage - 194H<\/CATEGORY>/);
  // 194J 2 % (Shopflo, BiteSpeed, IVR) = the technical ledger and nature, even when past vouchers used the professional ledger.
  const learnedJ = { partyLedger: 'SHOPFLO TECHNOLOGIES PVT LTD', partyHow: 'gstin', pastVouchers: 8, tdsLedger: 'TDS Payable - 194J (Professional)', expenseLedgers: [{ ledger: 'Checkout Fee - Shopflo', count: 8 }] } as never;
  const shopflo = buildVoucher(bill({ headId: 'shopflo', taxable: 9247, igst: 1664.46, total: 10911.46, learned: learnedJ }));
  const sx = X.voucherXml(shopflo);
  assert.match(sx, /<LEDGERNAME>TDS Payable - 194J\(Technical Services\)<\/LEDGERNAME>/);
  assert.match(sx, /<CATEGORY>TDS - 194J \(Technical Services\)<\/CATEGORY>.*<TAXRATE>2<\/TAXRATE><ASSESSABLEAMOUNT>9247\.00<\/ASSESSABLEAMOUNT><TAX>184\.94<\/TAX>/);
  assert.doesNotMatch(sx, /Professional/);
  for (const h of ['bitespeed', 'ivr']) assert.equal(buildVoucher(bill({ headId: h })).lines.find((l) => l.key === 'tds')?.ledger, 'TDS Payable - 194J(Technical Services)');
  assert.equal(X.natureOf({ section: '194J', rate: 0.1 }), '194J-Legal/Professional Charges');
  assert.equal(X.natureOf({ section: '194J', rate: 0.05 }), undefined);
  assert.doesNotMatch(X.voucherXml(buildVoucher(bill({ headId: 'blinkit' }))), /TAXOBJECTALLOCATIONS/);
});

test('TDS link: Flipkart names the ad ledger and the ad lines as the base', async () => {
  const X = await import('../../client/src/data/expenseVouchers/exports.ts');
  const learned = { partyLedger: 'Flipkart Seller Account', partyHow: 'gstin', pastVouchers: 8, tdsSeen: { with: 0, of: 8 }, expenseLedgers: [
    { ledger: 'Flipkart -Commision Fees', count: 8 }, { ledger: 'Fixed Fees-Flipkart', count: 8 }, { ledger: 'Flipkart Ad Services Fee', count: 6 }] } as never;
  const v = buildVoucher(bill({ headId: 'flipkart', supplier: 'Flipkart Internet Private Limited', taxable: 1459.92, igst: 262.79, total: 1722.71, learned,
    items: [{ description: 'Fixed Fee', amount: 124 }, { description: 'Commission Fee', amount: 331.92 }, { description: 'Ad Services Fee', amount: 1004 }] }));
  const xml = X.voucherXml(v);
  assert.match(xml, /<EXPENSES>Flipkart Ad Services Fee<\/EXPENSES>/);
  assert.match(xml, /<ASSESSABLEAMOUNT>1004\.00<\/ASSESSABLEAMOUNT><TAX>20\.08<\/TAX>/);
  const { assertVoucherCreateOnly } = await import('../src/connectors/tally/send.ts');
  const env = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>${xml}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  assert.doesNotThrow(() => assertVoucherCreateOnly(env));
});

test('TDS expense nature: each expense line of a TDS bill carries its nature of payment (Tally asked for it on Snapmint 52592)', async () => {
  const X = await import('../../client/src/data/expenseVouchers/exports.ts');
  const snap = buildVoucher(bill({ headId: 'snapmint', taxable: 1619.78, igst: 291.56, total: 1911.34 }));
  const xml = X.voucherXml(snap);
  const exp = /<LEDGERNAME>([^<]*)<\/LEDGERNAME>(?:(?!<\/LEDGERENTRIES\.LIST>).)*<TDSEXPENSEALLOCATIONS\.LIST><NATUREOFPAYMENT>Commission\/Brokerage - 194H<\/NATUREOFPAYMENT><TDSASSESSABLEVALUE>-1619\.78<\/TDSASSESSABLEVALUE>/.exec(xml);
  assert.ok(exp, 'expense line has the nature');
  assert.equal(xml.match(/TDSEXPENSEALLOCATIONS\.LIST>/g)?.length, 2, 'only the one expense line');
  assert.doesNotMatch(X.voucherXml(buildVoucher(bill({ headId: 'blinkit' }))), /TDSEXPENSEALLOCATIONS/);
  const learned = { partyLedger: 'Flipkart Seller Account', partyHow: 'gstin', pastVouchers: 8, tdsSeen: { with: 0, of: 8 }, expenseLedgers: [
    { ledger: 'Flipkart -Commision Fees', count: 8 }, { ledger: 'Fixed Fees-Flipkart', count: 8 }, { ledger: 'Flipkart Ad Services Fee', count: 6 }] } as never;
  const fk = X.voucherXml(buildVoucher(bill({ headId: 'flipkart', supplier: 'Flipkart Internet Private Limited', taxable: 1459.92, igst: 262.79, total: 1722.71, learned,
    items: [{ description: 'Fixed Fee', amount: 124 }, { description: 'Commission Fee', amount: 331.92 }, { description: 'Ad Services Fee', amount: 1004 }] })));
  assert.equal(fk.match(/<TDSEXPENSEALLOCATIONS\.LIST>/g)?.length, 1, 'Flipkart: the ad line only');
  assert.match(fk, /<TDSASSESSABLEVALUE>-1004\.00<\/TDSASSESSABLEVALUE>/);
});

test('194J by rate: 2 % = technical ledger + nature, 10 % = professional ledger + nature, whatever the books used before', async () => {
  const X = await import('../../client/src/data/expenseVouchers/exports.ts');
  const learned = { partyLedger: 'Some CA Firm', partyHow: 'gstin', pastVouchers: 3, tdsLedger: 'TDS Payable - 194J(Technical Services)', expenseLedgers: [{ ledger: 'Professional Fees', count: 3 }] } as never;
  const prof = buildVoucher(bill({ headId: 'other', supplier: 'Some CA Firm', taxable: 50000, igst: 9000, total: 59000, learned, override: { tds: { section: '194J', rate: 0.1 } } }));
  assert.equal(prof.lines.find((l) => l.key === 'tds')?.ledger, 'TDS Payable - 194J (Professional)');
  assert.match(X.voucherXml(prof), /<CATEGORY>194J-Legal\/Professional Charges<\/CATEGORY>.*<TAXRATE>10<\/TAXRATE>.*<TAX>5000\.00<\/TAX>/);
  assert.match(X.voucherXml(prof), /<NATUREOFPAYMENT>194J-Legal\/Professional Charges<\/NATUREOFPAYMENT>/);
});

test('Porter is always reverse charge: printed GST on its invoice never becomes input GST (founder, 5 Dec 2026)', () => {
  // Porter's invoice prints 5 % GST payable by us; its total is the taxable value.
  const p = buildVoucher(bill({ headId: 'porter', supplierGstin: '27AAPCS5426Q1ZU', taxable: 21604, igst: 1080.2, total: 21604 }));
  assert.ok(!p.lines.some((l) => l.kind === 'gst' || l.kind === 'rcm'));
  assert.ok(!p.issues.some((i) => /not equal to the bill total/.test(i)));
  assert.equal(p.lines.find((l) => l.kind === 'expense')?.amount, 21604);
  assert.equal(p.lines.find((l) => l.kind === 'tds')?.amount, 432.08);
  assert.equal(p.lines.find((l) => l.kind === 'party')?.amount, 21171.92);
  assert.ok(balanced(p));
  // A Porter bill that adds GST to its total is flagged, still booked on reverse charge.
  const odd = buildVoucher(bill({ headId: 'porter', supplierGstin: '27AAPCS5426Q1ZU', taxable: 1000, igst: 50, total: 1050 }));
  assert.ok(odd.issues.some((i) => /reverse charge/.test(i)));
});

test('TDS rate follows the TDS ledger: learned 194J (Professional) = 10 %, a hand-picked ledger sets the rate, a list choice resets the ledger', async () => {
  const { mergeOverride, tdsRuleOfLedger } = await import('../../client/src/data/expenseVouchers/model.ts');
  const learned = { pastVouchers: 8, tdsLedger: 'TDS Payable - 194J (Professional)', tdsSeen: { with: 8, of: 8 } };
  const v = buildVoucher(bill({ headId: 'other', supplier: 'Test Agency', taxable: 50000, igst: 9000, total: 59000, learned }));
  assert.equal(v.tds?.rate, 0.1);
  assert.equal(v.lines.find((l) => l.kind === 'tds')?.amount, 5000);
  assert.equal(v.lines.find((l) => l.kind === 'tds')?.ledger, 'TDS Payable - 194J (Professional)');
  // Hand-picked technical ledger → 2 %.
  const o1 = mergeOverride(undefined, { ledger: { key: 'tds', name: 'TDS Payable - 194J(Technical Services)', suggested: 'TDS Payable - 194J (Professional)' } });
  const v1 = buildVoucher(bill({ headId: 'other', supplier: 'Test Agency', taxable: 50000, igst: 9000, total: 59000, learned, override: o1 }));
  assert.equal(v1.tds?.rate, 0.02);
  assert.equal(v1.lines.find((l) => l.kind === 'tds')?.amount, 1000);
  // A choice from the TDS list drops the hand ledger: 194J 10 % → professional ledger and 10 %.
  const o2 = mergeOverride(o1, { tds: { section: '194J', rate: 0.1 } });
  assert.equal(o2?.ledgers?.tds, undefined);
  const v2 = buildVoucher(bill({ headId: 'other', supplier: 'Test Agency', taxable: 50000, igst: 9000, total: 59000, learned, override: o2 }));
  assert.equal(v2.lines.find((l) => l.kind === 'tds')?.ledger, 'TDS Payable - 194J (Professional)');
  assert.equal(v2.lines.find((l) => l.kind === 'tds')?.amount, 5000);
  assert.deepEqual(tdsRuleOfLedger('TDS Payable - 194C (Contractors)', { section: '194C', rate: 0.01 }), { section: '194C', rate: 0.01 });
  assert.deepEqual(tdsRuleOfLedger('TDS Payable - 194H'), { section: '194H', rate: 0.02 });
  assert.equal(tdsRuleOfLedger('Freight Inward'), null);
});

test('Meta bills: voucher dated the day before the bill (spend day); a bill of the 1st belongs to the month before (founder, 5 Dec 2026)', () => {
  const v = buildVoucher(bill({ headId: 'meta', supplierGstin: '06AABCF5150G1ZZ', billNo: 'ADS605-1', date: '2026-12-01' }), { month: '2026-11' });
  assert.equal(v.date, '2026-11-30');
  assert.notEqual(v.status, 'skip');
  const xml = tallyXml([{ ...v, status: 'ready' }]);
  assert.match(xml, /<DATE>20261130<\/DATE><REFERENCEDATE>20261201<\/REFERENCEDATE>/);
  assert.match(xml, /<EFFECTIVEDATE>20261130<\/EFFECTIVEDATE>/);
  const first = buildVoucher(bill({ headId: 'meta', supplierGstin: '06AABCF5150G1ZZ', billNo: 'ADS605-2', date: '2026-11-01' }), { month: '2026-11' });
  assert.equal(first.date, '2026-10-31');
  assert.equal(first.status, 'skip');
  assert.equal(first.otherMonth, true);
  assert.match(first.issues[0], /October 2026/);
  // Other heads and Meta credit notes keep the bill date.
  assert.equal(buildVoucher(bill({ headId: 'google', date: '2026-11-01' }), { month: '2026-11' }).date, '2026-11-01');
  assert.equal(buildVoucher(bill({ headId: 'meta', supplierGstin: '06AABCF5150G1ZZ', date: '2026-11-05', credit: true, taxable: -10, igst: -1.8, total: -11.8 }), { month: '2026-11' }).date, '2026-11-05');
});

test('Flipkart: commission line finds "Flipkart -Commision Fees" (spelling), delivery charges get their own ledger (founder, 5 Dec 2026)', () => {
  const known = new Set(['Flipkart -Commision Fees', 'Fixed Fees-Flipkart', 'Flipkart Ad Services Fee', 'Flipkart Seller Account', 'IGST Input - 18%', 'IGST Input - 5%', 'TDS Payable - 194C (Contractors)']);
  const ctx = { known, types: ['Purchase-Expense', 'Debit Note'] } as never;
  const fk = buildVoucher(bill({ headId: 'flipkart', supplier: 'Flipkart Internet Private Limited', supplierGstin: '29AACCF0683K1ZD', taxable: 17608.71, igst: 3169.57, total: 20778.28,
    items: [{ description: 'Commission Fee', amount: 2324.89 }, { description: 'Fixed Fee', amount: 1476 }, { description: 'Ad Services Fee', amount: 13807.82 }] }), { ctx });
  const dr = Object.fromEntries(fk.lines.filter((l) => l.kind === 'expense').map((l) => [l.ledger, l.amount]));
  assert.deepEqual(dr, { 'Flipkart -Commision Fees': 2324.89, 'Fixed Fees-Flipkart': 1476, 'Flipkart Ad Services Fee': 13807.82 });
  assert.ok(!fk.issues.some((i) => /No past ledger fits/.test(i)));
  assert.equal(fk.lines.find((l) => l.kind === 'tds')?.amount, 276.15);
  // Flipkart India delivery charges (one line, 5 % GST): own ledger, which Tally does not have yet → listed to create.
  const nv = buildVoucher(bill({ headId: 'flipkart', supplier: 'Flipkart India Private Limited', supplierGstin: '29AABCF8078M1ZX', taxable: 2420, igst: 121, total: 2541,
    items: [{ description: 'Delivery Charges', amount: 2420 }] }), { ctx });
  assert.equal(nv.lines.find((l) => l.kind === 'expense')?.ledger, 'Flipkart Delivery Charges');
  assert.ok(nv.toCreate.includes('Flipkart Delivery Charges'));
});
