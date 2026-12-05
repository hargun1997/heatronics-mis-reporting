// Expense vouchers: the two downloads.
// 1. Tally XML (Gateway of Tally > Import > Transactions). Dates YYYYMMDD. Dr lines ISDEEMEDPOSITIVE Yes with a negative AMOUNT,
//    Cr lines No with a positive AMOUNT (Tally's rule, same as data/tally/buildTallyXml.ts). Voucher number left out: Tally numbers
//    each series. The supplier's bill number goes in REFERENCE (= Supplier Invoice No., what GSTR-2B matches) and in the party's
//    New Ref bill allocation.
// 2. Check guide (sheets as rows): what the books must show after the import.
// Pure. Tested in server/test/expenseVouchers.test.ts.
import {
  balanced, checkSteps, crTotal, drTotal, gstOf, headSums, HOME_GSTIN, isCredit, isOwnGstin, ledgerMoves, rightFamily, STATE_BY_CODE,
  TAX_WORDS, type Voucher,
} from './model';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const ymd = (iso: string) => iso.replace(/-/g, '');
const amt = (n: number) => n.toFixed(2);

export const TALLY_COMPANY = 'Heatronics Medical Devices Private Limited';

/** Only vouchers a person approved (status ready) that balance, have a bill no. and date, and carry a purchase / Debit Note type
 *  go into the file (a last guard: a bill never leaves as a Sales voucher, even if it was approved). */
export function exportable(vs: Voucher[]): Voucher[] {
  // A voucher with a ledger Tally does not have stays out (Tally refuses the whole voucher). Bills come before credit notes, so a
  // Debit Note's Agst Ref finds its bill when both are in one file.
  return vs.filter((v) => v.status === 'ready' && balanced(v) && !!v.bill.billNo && /^\d{4}-\d{2}-\d{2}$/.test(v.bill.date)
    && rightFamily(v.voucherType, isCredit(v.bill)) && !(v.toCreate?.length))
    .sort((a, b) => Number(isCredit(a.bill)) - Number(isCredit(b.bill)));
}

/** Our GST registration for the voucher = the Heatronics GSTIN the bill is billed to (home GSTIN when the bill shows none).
 *  TallyPrime 3+ voucher fields GSTREGISTRATION / CMPGSTIN / CMPGSTSTATE (Tally's XML schema list); the registration name is
 *  Tally's default "<State> Registration" (seen on the books: "Haryana Registration"). Without it Tally uses the voucher type's
 *  default registration, so a Haryana-billed bill can land on the UP registration. */
export function registrationXml(billedTo: string | null | undefined): string {
  const gstin = billedTo && isOwnGstin(billedTo) ? billedTo : HOME_GSTIN;
  const state = STATE_BY_CODE[gstin.slice(0, 2)];
  if (!state) return '';
  return `<GSTREGISTRATION TAXTYPE="GST" TAXREGISTRATION="${gstin}">${esc(state)} Registration</GSTREGISTRATION>`
    + `<CMPGSTIN>${gstin}</CMPGSTIN><CMPGSTREGISTRATIONTYPE>Regular</CMPGSTREGISTRATIONTYPE><CMPGSTSTATE>${esc(state)}</CMPGSTSTATE>`;
}

/** Tally's Nature of Payment per TDS section and rate, exactly as the company's masters name them (books' exports and masters,
 *  5 Dec 2026). 194J at 2 % = "TDS - 194J (Technical Services)" (made 5 Dec 2026 for Shopflo, BiteSpeed, IVR). 194J at 10 % =
 *  "194J-Legal/Professional Charges". A section and rate not here gets no link. */
export const TDS_NATURE: Record<string, string> = {
  '194C': 'Payment to Contractor-194C',
  '194H': 'Commission/Brokerage - 194H',
  '194J@2': 'TDS - 194J (Technical Services)',
  '194J@10': '194J-Legal/Professional Charges',
};
export const natureOf = (t: { section: string; rate: number }) =>
  TDS_NATURE[`${t.section}@${+(t.rate * 100).toFixed(3)}`] ?? (t.section === '194J' ? undefined : TDS_NATURE[t.section]);

export function tdsLinkXml(v: Voucher, partyLedger: string): string {
  const nature = v.tds ? natureOf(v.tds) : undefined;
  const tdsLine = v.lines.find((l) => l.key === 'tds');
  if (!v.tds || !nature || !tdsLine) return '';
  const expenses = v.lines.filter((l) => l.kind === 'expense');
  // Flipkart: the TDS is on the ad lines only, so the link names the ad ledger.
  const ads = expenses.filter((l) => /\bads?\b|advert|marketing/i.test(l.ledger));
  const main = (ads.length ? ads : expenses).slice().sort((a, b) => b.amount - a.amount)[0];
  const base = v.tds.base ?? v.bill.taxable;
  return `<TAXOBJECTALLOCATIONS.LIST><CATEGORY>${esc(nature)}</CATEGORY><TAXTYPE>TDS</TAXTYPE><PARTYLEDGER>${esc(partyLedger)}</PARTYLEDGER>`
    + (main ? `<EXPENSES>${esc(main.ledger)}</EXPENSES>` : '') + `<REFTYPE>New Ref</REFTYPE>`
    + `<SUBCATEGORYALLOCATION.LIST><SUBCATEGORY>Income Tax</SUBCATEGORY><DUTYLEDGER>${esc(tdsLine.ledger)}</DUTYLEDGER>`
    + `<TAXRATE>${+(v.tds.rate * 100).toFixed(3)}</TAXRATE><ASSESSABLEAMOUNT>${amt(base)}</ASSESSABLEAMOUNT><TAX>${amt(v.tds.amount)}</TAX>`
    + `</SUBCATEGORYALLOCATION.LIST></TAXOBJECTALLOCATIONS.LIST>`;
}

export function voucherXml(v: Voucher): string {
  const party = v.lines.find((l) => l.kind === 'party');
  const partyDr = v.lines.find((l) => l.kind === 'party')?.side === 'Dr';
  // Tally's invoice view takes the FIRST ledger line as the party (the books' exports all start with it): the party line goes first, the
  // others keep their order. With the party last, Tally put the expense ledger in the party slot and recalculated the GST (5 Dec 2026).
  const ordered = [...v.lines.filter((l) => l.kind === 'party'), ...v.lines.filter((l) => l.kind !== 'party')];
  // The lines the TDS is on: every expense line, or the ad lines only (Flipkart).
  const nature = v.tds && v.lines.some((l) => l.key === 'tds') ? natureOf(v.tds) : undefined;
  const expLines = v.lines.filter((l) => l.kind === 'expense');
  const adLines = expLines.filter((l) => /\bads?\b|advert|marketing/i.test(l.ledger));
  const tdsBaseLines = new Set(v.tds?.base !== undefined && Math.abs(v.tds.base - v.bill.taxable) > 0.01 && adLines.length ? adLines : expLines);
  const rows = ordered.map((l) => {
    const dr = l.side === 'Dr';
    // A credit note settles the bill it reverses (Agst Ref) when the reader found it; else it is its own New Ref.
    const agst = isCredit(v.bill) && v.bill.againstBill;
    // As the books: the bill at its full value, and the TDS as a second (minus) line on the same reference (Meta / Delhivery / Porter exports).
    const tdsCut = l.kind === 'party' && v.tds && !v.tdsRecovered ? v.tds.amount : 0;
    const alloc = (n: number) => `<BILLALLOCATIONS.LIST><NAME>${esc(agst || v.bill.billNo)}</NAME><BILLTYPE>${agst ? 'Agst Ref' : 'New Ref'}</BILLTYPE><AMOUNT>${amt(n)}</AMOUNT></BILLALLOCATIONS.LIST>`;
    const signed = dr ? -l.amount : l.amount;
    const bill = l.kind === 'party' && v.billWise !== false
      ? (tdsCut ? alloc(signed + (dr ? -tdsCut : tdsCut)) + alloc(dr ? tdsCut : -tdsCut) : alloc(signed))
      : '';
    // Invoice view: the party sits on one side and every other line on the other, a line of the party's side shown as a minus (the TDS
    // line of a bill = ISDEEMEDPOSITIVE Yes with a plus amount, as every exported bill shows). The amount sign keeps Dr / Cr.
    const deemed = l.kind === 'party' ? dr : !partyDr;
    // Expense line of a TDS bill: its nature of payment, as the Delhivery export carries it (TDSEXPENSEALLOCATIONS). Without it Tally
    // asks "TDS Nature of Payment Details" on the expense line when the voucher is opened (Snapmint 52592, first live send, 5 Dec 2026).
    const tdsExp = l.kind === 'expense' && tdsBaseLines.has(l) && nature
      ? `<TDSEXPENSEALLOCATIONS.LIST><NATUREOFPAYMENT>${esc(nature)}</NATUREOFPAYMENT><TDSASSESSABLEVALUE>${amt(dr ? -l.amount : l.amount)}</TDSASSESSABLEVALUE></TDSEXPENSEALLOCATIONS.LIST>`
      : '';
    return `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${deemed ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`
      + `<ISPARTYLEDGER>${l.kind === 'party' ? 'Yes' : 'No'}</ISPARTYLEDGER><AMOUNT>${amt(dr ? -l.amount : l.amount)}</AMOUNT>${bill}${tdsExp}${l.key === 'tds' ? tdsLinkXml(v, party?.ledger ?? '') : ''}</LEDGERENTRIES.LIST>`;
  }).join('');
  // Same layout as Tally's own export of a booked expense bill (Up series Amazon bill, 5 Dec 2026): Invoice Voucher View,
  // LEDGERENTRIES.LIST, party state + place of supply (= our registration's state), our registration and GSTIN. Voucher number = the
  // supplier invoice number (founder, 5 Dec 2026: the type numbers "Automatic (Manual Override)", duplicates allowed; an import with no
  // number stayed blank).
  const ours = v.bill.billedToGstin && isOwnGstin(v.bill.billedToGstin) ? v.bill.billedToGstin : HOME_GSTIN;
  const ourState = STATE_BY_CODE[ours.slice(0, 2)] ?? '';
  const supState = v.bill.supplierGstin && /^\d{2}/.test(v.bill.supplierGstin) ? STATE_BY_CODE[v.bill.supplierGstin.slice(0, 2)] ?? '' : '';
  const partyName = esc(party?.ledger ?? '');
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(v.voucherType)}" ACTION="Create" OBJVIEW="Invoice Voucher View">`
    + `<DATE>${ymd(v.date ?? v.bill.date)}</DATE><REFERENCEDATE>${ymd(v.bill.date)}</REFERENCEDATE>`
    + (v.bill.supplierGstin && supState ? `<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : '')
    + (supState ? `<STATENAME>${esc(supState)}</STATENAME>` : '') + `<COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>`
    + (v.bill.supplierGstin ? `<PARTYGSTIN>${esc(v.bill.supplierGstin)}</PARTYGSTIN>` : '')
    + (ourState ? `<PLACEOFSUPPLY>${esc(ourState)}</PLACEOFSUPPLY>` : '')
    + `<VOUCHERTYPENAME>${esc(v.voucherType)}</VOUCHERTYPENAME><PARTYNAME>${partyName}</PARTYNAME>`
    + registrationXml(v.bill.billedToGstin)
    + `<PARTYLEDGERNAME>${partyName}</PARTYLEDGERNAME><VOUCHERNUMBER>${esc(v.bill.billNo)}</VOUCHERNUMBER><REFERENCE>${esc(v.bill.billNo)}</REFERENCE>`
    + `<CONSIGNEEGSTIN>${ours}</CONSIGNEEGSTIN>${ourState ? `<CONSIGNEESTATENAME>${esc(ourState)}</CONSIGNEESTATENAME><VCHSTATUSTAXUNIT>${esc(ourState)} Registration</VCHSTATUSTAXUNIT>` : ''}`
    + `<NARRATION>${esc(v.narration)}</NARRATION><PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW><VCHENTRYMODE>Accounting Invoice</VCHENTRYMODE>`
    + `<EFFECTIVEDATE>${ymd(v.date ?? v.bill.date)}</EFFECTIVEDATE><ISINVOICE>Yes</ISINVOICE>${rows}</VOUCHER></TALLYMESSAGE>`;
}

export function tallyXml(vs: Voucher[], company = TALLY_COMPANY): string {
  const body = exportable(vs).map((v) => voucherXml(v)).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`
    + `<REQUESTDATA>\n${body}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}

type Cell = string | number;
export interface GuideSheet { name: string; rows: Cell[][] }

/** The check guide workbook: Steps · Ledger totals · By head · Bills · Not in the file. */
export function checkGuide(vs: Voucher[], monthLabel: string): GuideSheet[] {
  const inFile = exportable(vs);
  const left = vs.filter((v) => !inFile.includes(v));
  const steps: Cell[][] = [
    ['Check guide: expense vouchers for ' + monthLabel],
    [`${inFile.length} vouchers in the XML file. ${left.length} bills are not in the file (see the last sheet).`],
    [],
    ['Step', 'Do this', 'Done (tick)'],
    ...checkSteps(inFile, monthLabel).map((s, i) => [i + 1, s, '']),
  ];
  const moves = ledgerMoves(inFile);
  const ledgers: Cell[][] = [
    ['Ledger', 'Kind', 'Debit (₹)', 'Credit (₹)', 'Vouchers', 'Tally shows (₹)', 'Difference (₹)'],
    ...moves.map((m) => [m.ledger, m.kind, m.dr, m.cr, m.vouchers, '', '']),
    ['Total', '', moves.reduce((a, m) => a + m.dr, 0), moves.reduce((a, m) => a + m.cr, 0), '', '', ''],
  ];
  const heads: Cell[][] = [
    ['Head', 'Bills', 'Taxable (₹)', 'GST (₹)', 'TDS (₹)', 'Bill total (₹)'],
    ...headSums(inFile).map((s) => [s.head.label, s.bills, s.taxable, s.gst, s.tds, s.total]),
  ];
  const bills: Cell[][] = [
    ['Head', 'Supplier', 'Supplier GSTIN', 'Bill no.', 'Date', 'Voucher type', 'Tax', 'Taxable (₹)', 'GST (₹)', 'TDS (₹)', 'Debit (₹)', 'Credit (₹)', 'File', 'Booked (tick)'],
    ...inFile.map((v) => [
      v.head.label, v.bill.supplier, v.bill.supplierGstin ?? '', v.bill.billNo, v.bill.date, v.voucherType, TAX_WORDS[v.tax.kind],
      v.bill.taxable, gstOf(v.bill), v.tds?.amount ?? 0, drTotal(v), crTotal(v), v.bill.file, '',
    ]),
  ];
  const notIn: Cell[][] = [
    ['Head', 'Supplier', 'Bill no.', 'File', 'Why not in the file'],
    ...left.map((v) => [v.head.label, v.bill.supplier, v.bill.billNo, v.bill.file, v.issues.join(' ') || 'Not balanced']),
  ];
  return [
    { name: 'Steps', rows: steps },
    { name: 'Ledger totals', rows: ledgers },
    { name: 'By head', rows: heads },
    { name: 'Bills', rows: bills },
    { name: 'Not in the file', rows: notIn },
  ];
}
