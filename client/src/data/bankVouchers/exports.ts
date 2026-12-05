// Bank vouchers: the two downloads.
// 1. Tally XML (Gateway of Tally > Import > Transactions). Voucher date = the statement date. Dr lines ISDEEMEDPOSITIVE Yes with a
//    negative AMOUNT, Cr lines No with a positive AMOUNT (same rule as expense vouchers). The bank line carries a BANKALLOCATIONS
//    entry with BANKERSDATE = the statement date, so the line comes in already reconciled (UNVERIFIED until the first import: if
//    Tally refuses the bank allocation, the voucher still imports without it in TallyPrime 4+). A party line that keeps bills
//    gets Agst Ref (the open bill) or On Account. Voucher number left out: Tally numbers each series.
//    Layout checked against the Payment vouchers of the October 2026 Day Book: statement narration as it is, UP registration
//    tags, PAYMENTFAVOURING / BANKPARTYNAME / PAYMENTMODE Transacted / INSTRUMENTNUMBER = UTR on the bank line. Receipt 283 and
//    Contra 9 exports (5 Dec 2026) checked too: Receipt = the same layout; Contra = the company on both bank lines (see below).
// 2. Check guide (sheets as rows): statement vs Tally by month, the vouchers, what is left out and why.
// Pure. Tested in server/test/bankVouchers.test.ts.
import type { BankVoucher, MonthRow, TallyBankLine } from './model';
import { bankFamily, balancedBank, utrOf } from './model';
import { registrationXml } from '../expenseVouchers/exports';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const ymd = (iso: string) => iso.replace(/-/g, '');
const amt = (n: number) => n.toFixed(2);

export const TALLY_COMPANY = 'Heatronics Medical Devices Private Limited';

/** Only approved, balanced vouchers on a known ledger go into the file. */
export function exportableBank(vs: BankVoucher[]): BankVoucher[] {
  return vs.filter((v) => v.status === 'ready' && balancedBank(v) && /^\d{4}-\d{2}-\d{2}$/.test(v.stmt.date) && bankFamily(v.voucherType) && !/not in Tally/.test(v.issues.join(' ')));
}

export function bankVoucherXml(v: BankVoucher): string {
  const d = ymd(v.stmt.date);
  const utr = utrOf(v.stmt.narration, v.stmt.ref);
  // Contra (books' export, Contra 9, 1 Apr 2026): money between our own banks is "in favour of" the company on both bank lines, with no
  // bank party name; the paying (Cr) bank is the header party and comes first.
  const contra = v.type === 'Contra' || /contra/i.test(v.voucherType);
  const lines = contra ? [...v.lines].sort((a, b) => Number(a.side === 'Dr') - Number(b.side === 'Dr')) : v.lines;
  const rows = lines.map((l, i) => {
    const favouring = contra ? TALLY_COMPANY : lines[1 - i]?.ledger ?? v.ledger ?? '';
    const dr = l.side === 'Dr';
    const signed = amt(dr ? -l.amount : l.amount);
    const bill = l.bill
      ? `<BILLALLOCATIONS.LIST><NAME>${esc(l.bill.name)}</NAME><BILLTYPE>${l.bill.type}</BILLTYPE><AMOUNT>${signed}</AMOUNT></BILLALLOCATIONS.LIST>`
      : '';
    // Same tags as the bank lines of the October 2026 Day Book (no GUID / unique reference: Tally makes those).
    const bank = l.bank
      ? `<BANKALLOCATIONS.LIST><DATE>${d}</DATE><INSTRUMENTDATE>${d}</INSTRUMENTDATE><BANKERSDATE>${d}</BANKERSDATE>`
        + `<TRANSACTIONTYPE>Others</TRANSACTIONTYPE><PAYMENTFAVOURING>${esc(favouring)}</PAYMENTFAVOURING>`
        + `${utr ? `<INSTRUMENTNUMBER>${esc(utr)}</INSTRUMENTNUMBER>` : ''}<PAYMENTMODE>Transacted</PAYMENTMODE>`
        + `${contra ? '' : `<BANKPARTYNAME>${esc(favouring)}</BANKPARTYNAME>`}<AMOUNT>${signed}</AMOUNT></BANKALLOCATIONS.LIST>`
      : '';
    const isParty = l.party ?? (l.bank || !!l.bill);
    return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${dr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`
      + `<ISPARTYLEDGER>${isParty ? 'Yes' : 'No'}</ISPARTYLEDGER><AMOUNT>${signed}</AMOUNT>${bill}${bank}</ALLLEDGERENTRIES.LIST>`;
  }).join('');
  // The books name the party in the header only when the other side is a party ledger; else the bank (Travel, salary).
  const other = v.lines.find((l) => l.ledger === v.ledger);
  const bankLedger = v.lines.find((l) => l.bank && l.ledger !== v.ledger)?.ledger ?? '';
  const party = contra ? lines.find((l) => l.side === 'Cr')?.ledger ?? bankLedger : other?.party ? other.ledger : bankLedger;
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(v.voucherType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${d}</DATE><VCHSTATUSDATE>${d}</VCHSTATUSDATE><NARRATION>${esc(v.narration)}</NARRATION>`
    + `<VOUCHERTYPENAME>${esc(v.voucherType)}</VOUCHERTYPENAME>${registrationXml(null)}`
    + `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>`
    + `<VCHSTATUSTAXUNIT>${esc(registrationName())}</VCHSTATUSTAXUNIT><EFFECTIVEDATE>${d}</EFFECTIVEDATE>${rows}</VOUCHER></TALLYMESSAGE>`;
}

/** "Uttar Pradesh Registration": the home registration name, read from the same helper as the header. */
function registrationName(): string {
  const m = />([^<]+ Registration)</.exec(registrationXml(null));
  return m ? m[1] : '';
}

export function bankTallyXml(vs: BankVoucher[], company = TALLY_COMPANY): string {
  const body = exportableBank(vs).map(bankVoucherXml).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`
    + `<REQUESTDATA>\n${body}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}

/** What to do after the import, one instruction a step. */
export function bankSteps(bank: string, inFile: BankVoucher[], skipped: number): string[] {
  const pay = inFile.filter((v) => v.type === 'Payment').length;
  const rec = inFile.filter((v) => v.type === 'Receipt').length;
  const con = inFile.filter((v) => v.type === 'Contra').length;
  return [
    'Make a Tally backup before the import.',
    'In TallyPrime, open Gateway of Tally > Import > Transactions. Select the XML file.',
    `Check the import count: ${inFile.length} vouchers (${pay} Payment, ${rec} Receipt, ${con} Contra).`,
    ...(skipped ? [`Import the plugin files (Easebuzz, Shiprocket, Amazon and others) first. Statement lines that wait for them: ${skipped}.`] : []),
    `Open Banking > Bank Reconciliation for ${bank}. The new lines show a bank date already.`,
    'Compare the "Balance as per bank" with the statement closing balance on the "By month" sheet.',
    'Open each party in the "Vouchers" sheet. Check that the bill now shows as paid.',
    'Write the result in the "Done" column. Send the file to Hargun.',
  ];
}

type Cell = string | number;
export interface GuideSheet { name: string; rows: Cell[][] }

export function bankGuide(bank: string, vs: BankVoucher[], months: MonthRow[], extra: TallyBankLine[]): GuideSheet[] {
  const inFile = exportableBank(vs);
  const left = vs.filter((v) => !inFile.includes(v) && v.status !== 'exported');
  const skippedPlugin = left.filter((v) => v.status === 'skip' && v.suggestion.skip).length;
  const steps: Cell[][] = [
    [`Check guide: bank vouchers for ${bank}`],
    [`${inFile.length} vouchers in the XML file. ${left.length} statement lines are not in it (see "Not in the file").`],
    [],
    ['Step', 'Do this', 'Done (tick)'],
    ...bankSteps(bank, inFile, skippedPlugin).map((s, i) => [i + 1, s, '']),
  ];
  const byMonth: Cell[][] = [
    ['Month', 'Statement lines', 'Statement in (₹)', 'Statement out (₹)', 'Tally lines', 'Tally in (₹)', 'Tally out (₹)',
      'Matched', 'Reconciled in Tally', 'Not in Tally', 'Not in Tally (₹)', 'In Tally, not on statement', 'Statement closing balance (₹)'],
    ...months.map((m) => [m.month, m.stmtLines, m.stmtIn, m.stmtOut, m.tallyLines, m.tallyIn, m.tallyOut, m.matched, m.reconciled,
      m.missing, m.missingAmt, m.extra, m.closingStmt ?? '']),
  ];
  const vouchers: Cell[][] = [
    ['Date', 'Voucher type', 'Ledger', 'Bill', 'In (₹)', 'Out (₹)', 'Statement narration', 'Ref', 'Why this ledger', 'Booked (tick)'],
    ...inFile.map((v) => [v.stmt.date, v.voucherType, v.ledger ?? '', v.lines.find((l) => l.bill)?.bill?.name || '',
      v.stmt.amount > 0 ? v.stmt.amount : '', v.stmt.amount < 0 ? -v.stmt.amount : '', v.stmt.narration, v.stmt.ref, v.suggestion.why, '']),
  ];
  const notIn: Cell[][] = [
    ['Date', 'In (₹)', 'Out (₹)', 'Statement narration', 'State', 'Why not in the file'],
    ...left.map((v) => [v.stmt.date, v.stmt.amount > 0 ? v.stmt.amount : '', v.stmt.amount < 0 ? -v.stmt.amount : '', v.stmt.narration,
      v.status === 'skip' ? 'Not booked' : 'Not approved', v.issues.join(' ') || 'Not approved yet.']),
  ];
  const tallyOnly: Cell[][] = [
    ['Date', 'Voucher type', 'No.', 'Other side', 'In (₹)', 'Out (₹)', 'Narration', 'Check this'],
    ...extra.map((t) => [t.date, t.type, t.number, t.other.join(', '), t.amount > 0 ? t.amount : '', t.amount < 0 ? -t.amount : '', t.narration,
      'No statement line for this voucher. Check the bank ledger, the amount and the date. It can be a duplicate.']),
  ];
  return [
    { name: 'Steps', rows: steps },
    { name: 'By month', rows: byMonth },
    { name: 'Vouchers', rows: vouchers },
    { name: 'Not in the file', rows: notIn },
    { name: 'In Tally not on statement', rows: tallyOnly },
  ];
}
