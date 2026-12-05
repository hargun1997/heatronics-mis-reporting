// Reading back a stored Tally XML for the "XML files downloaded" voucher view (synthetic data).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTallyXml, voucherMatches } from '../../client/src/data/tallySend/xmlVouchers.ts';

const XML = `<?xml version="1.0"?><ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>
<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Purchase-Expense" ACTION="Create" OBJVIEW="Invoice Voucher View">
<DATE>20261130</DATE><VOUCHERTYPENAME>Purchase-Expense</VOUCHERTYPENAME><VOUCHERNUMBER>DL-1001</VOUCHERNUMBER><REFERENCE>DL-1001</REFERENCE>
<PARTYLEDGERNAME>Test Courier &amp; Co</PARTYLEDGERNAME><NARRATION>Freight Nov</NARRATION>
<LEDGERENTRIES.LIST><LEDGERNAME>Test Courier &amp; Co</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>1160.00</AMOUNT>
<BILLALLOCATIONS.LIST><NAME>DL-1001</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>1180.00</AMOUNT></BILLALLOCATIONS.LIST>
<BILLALLOCATIONS.LIST><NAME>DL-1001</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>-20.00</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST>
<LEDGERENTRIES.LIST><LEDGERNAME>Freight Charges</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-1000.00</AMOUNT>
<TDSEXPENSEALLOCATIONS.LIST><NATUREOFPAYMENT>Payment to Contractor-194C</NATUREOFPAYMENT><TDSASSESSABLEVALUE>-1000.00</TDSASSESSABLEVALUE></TDSEXPENSEALLOCATIONS.LIST></LEDGERENTRIES.LIST>
<LEDGERENTRIES.LIST><LEDGERNAME>IGST Input - 18%</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-180.00</AMOUNT></LEDGERENTRIES.LIST>
<LEDGERENTRIES.LIST><LEDGERNAME>TDS Payable - 194C</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>20.00</AMOUNT>
<TAXOBJECTALLOCATIONS.LIST><CATEGORY>Payment to Contractor-194C</CATEGORY><SUBCATEGORYALLOCATION.LIST><TAX>20</TAX><AMOUNT>99</AMOUNT></SUBCATEGORYALLOCATION.LIST></TAXOBJECTALLOCATIONS.LIST></LEDGERENTRIES.LIST>
</VOUCHER></TALLYMESSAGE>
<TALLYMESSAGE><VOUCHER VCHTYPE="Payment" ACTION="Create"><DATE>20261201</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME><PARTYLEDGERNAME>ICICI Bank</PARTYLEDGERNAME>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>Bank Charges</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-59.00</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>ICICI Bank</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>59.00</AMOUNT>
<BANKALLOCATIONS.LIST><DATE>20261201</DATE><INSTRUMENTNUMBER>UTR123</INSTRUMENTNUMBER><AMOUNT>59.00</AMOUNT></BANKALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

test('reads every voucher of a stored XML with its own fields, not the nested ones', () => {
  const [a, b] = parseTallyXml(XML);
  assert.equal(a.type, 'Purchase-Expense');
  assert.equal(a.date, '2026-11-30');
  assert.equal(a.number, 'DL-1001');
  assert.equal(a.reference, 'DL-1001');
  assert.equal(a.party, 'Test Courier & Co');
  assert.equal(a.narration, 'Freight Nov');
  assert.deepEqual(a.lines.map((l) => [l.ledger, l.side, l.amount]), [
    ['Test Courier & Co', 'Cr', 1160], ['Freight Charges', 'Dr', 1000], ['IGST Input - 18%', 'Dr', 180], ['TDS Payable - 194C', 'Cr', 20],
  ]);
  assert.deepEqual(a.lines[0].bills, ['New Ref DL-1001']);
  assert.equal(a.dr, 1180); assert.equal(a.cr, 1180);
  assert.equal(b.type, 'Payment'); assert.equal(b.number, ''); assert.equal(b.utr, 'UTR123'); assert.equal(b.date, '2026-12-01');
  assert.equal(b.dr, 59); assert.equal(b.cr, 59);
});

test('search finds a voucher by number, party, UTR or ledger', () => {
  const [a, b] = parseTallyXml(XML);
  assert.ok(voucherMatches(a, 'dl-1001'));
  assert.ok(voucherMatches(a, 'igst'));
  assert.ok(voucherMatches(b, 'utr123'));
  assert.ok(!voucherMatches(b, 'courier'));
});
