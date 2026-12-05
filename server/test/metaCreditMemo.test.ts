// Meta credit memo read by rule from its text layer (synthetic numbers): page 1 only, the reprinted original invoice is ignored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { metaCreditMemo, normaliseRead } from '../src/services/expenseVouchers.ts';

const memo = (refundLines: string) => `--- Page 1 ---
Credit memo for Test_Ads
Account ID: 1111
Credit memo ID
ADS605-100000001
Document date
1 Nov 2026, 04:22
Payment method
Prepaid balance
Original tax invoice ID
605-100000000
Original tax invoice date
25 Aug 2026, 06:57
Product type
Meta ads
${refundLines}
Facebook India Online Services Pvt. Ltd.
GSTIN : 06AABCF5150G1ZZ
Heatronics Medical Devices
GSTIN: 09AAGCH6109J1ZE
Credit Memo no. FBADS-605-100000001
--- Page 2 ---
Tax invoice for Test_Ads
Credit memo ID
ADS605-100000001
Refunded
19,171.17 INR
Subtotal: 16,246.75 INR`;

test('Meta credit memo: amounts from page 1, original invoice as the bill it reverses, page 2 ignored', () => {
  const r = metaCreditMemo(memo('Refunded\n0.31 INR\nSubtotal: 0.26 INR\nIGST (18%): 0.05 INR'));
  assert.ok(r);
  assert.equal(r.invoiceNo, 'ADS605-100000001');
  assert.equal(r.invoiceDate, '2026-11-01');
  assert.equal(r.total, 0.31); assert.equal(r.taxable, 0.26); assert.equal(r.igst, 0.05);
  assert.equal(r.originalInvoiceNo, 'ADS605-100000000');
  assert.equal(r.vendorGstin, '06AABCF5150G1ZZ'); assert.equal(r.buyerGstin, '09AAGCH6109J1ZE');
  const [b, ...rest] = normaliseRead({ bills: [r] }, { headId: 'meta', file: 'm.pdf', idPrefix: 'x' });
  assert.equal(rest.length, 0);
  assert.equal(b.credit, true);
  assert.equal(b.againstBill, 'ADS605-100000000');
  assert.ok(b.confidence >= 0.9);
});

test('a tiny memo with no Subtotal / IGST line is split at 18 %; a tax invoice is not a memo', () => {
  const r = metaCreditMemo(memo('Refunded 0.02 INR'));
  assert.equal(r?.total, 0.02);
  assert.equal(r?.taxable, 0.02);
  assert.equal(r?.igst, 0);
  assert.equal(metaCreditMemo('--- Page 1 ---\nTax invoice for Test_Ads\nInvoice ID ADS605-1\nPaid 100.00 INR'), null);
});
