// Bank vouchers (/accounts/bank-vouchers, founder 4 Dec 2026): the server half. Pure (no I/O); tested in
// server/test/bankVouchers.test.ts. Route: routes/bankVouchers.ts.
// From the STORED Tally books (read only):
//   1. `bankLedgers`: the bank / cash / OD ledgers a statement can belong to.
//   2. `bankLines`: every live voucher line on one bank ledger (money in = +), with its bank date (Tally reconciliation) and UTR,
//      so the page can match statement lines and say which ones Tally already holds and has reconciled.
//   3. `learnRules`: narration words → the ledger on the other side of past bank vouchers, so a new statement line gets the
//      ledger the accounts team used before for the same payee.
//   4. `openBills`: unpaid party bills (New Ref not yet settled), so a payment of the same amount goes to the PARTY against its
//      bill, never straight to the expense (that booked Google, BIS and bank charges twice in FY26-27).
import type { TallyLedger, TallyMasters, TallyVoucher } from '../connectors/tally/books.js';

const r2 = (n: number) => Math.round(n * 100) / 100;

const BANK_PRIMARY = /^(bank accounts|bank od a\/c|bank occ a\/c|cash-in-hand)$/i;
const isBankLedger = (l: TallyLedger) => BANK_PRIMARY.test(l.primary) || BANK_PRIMARY.test(l.group);

export interface BankLedger { name: string; group: string; kind: 'bank' | 'od' | 'cash' }
export function bankLedgers(masters: Pick<TallyMasters, 'ledgers'> | null): BankLedger[] {
  return (masters?.ledgers ?? []).filter(isBankLedger).map((l): BankLedger => ({
    name: l.name,
    group: l.group,
    kind: /cash/i.test(l.primary) || /cash/i.test(l.group) ? 'cash' : /od|occ/i.test(l.primary) ? 'od' : 'bank',
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export interface TallyBankLine {
  guid: string;
  date: string;
  type: string;
  number: string;
  /** Money into the bank = +, out = − (₹). */
  amount: number;
  /** The ledgers on the other side. */
  other: string[];
  party: string;
  narration: string;
  /** Date set in Tally's bank reconciliation ('' = not reconciled). */
  bankDate: string;
  utr: string;
}

/** Every live voucher line on `ledger` (one row per line; a voucher hitting the bank twice gives two rows). */
export function bankLines(vouchers: TallyVoucher[], ledger: string): TallyBankLine[] {
  const out: TallyBankLine[] = [];
  for (const v of vouchers) {
    if (v.cancelled || v.optional) continue;
    const mine = v.lines.filter((l) => l.ledger === ledger);
    if (!mine.length) continue;
    const other = [...new Set(v.lines.filter((l) => l.ledger !== ledger).map((l) => l.ledger))];
    mine.forEach((l, i) => {
      const b = l.bank?.[0];
      out.push({
        guid: `${v.guid}#${i}`, date: v.date, type: v.type, number: v.number, amount: r2(l.amount), other,
        party: v.party, narration: v.narration.slice(0, 200), bankDate: b?.bankDate ?? '', utr: b?.utr || b?.instrumentNo || '',
      });
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------------------------------------------------------------------

/** Words that say nothing about the payee. */
const STOP = new Set(('NEFT IMPS RTGS UPI TRANSFER TRF PAYMENT PAYMENTS BANK INDIA LIMITED PRIVATE PVT LTD THE AND FOR FROM WITH '
  + 'HDFC ICICI CENTRAL CBIN ICIC HDFCB UTIB SBIN KKBK YESB INDB PUNB BARB CNRB IDIB UBIN MAHB IOBA FDRL RATN AUBL '
  + 'INWARD OUTWARD CREDIT DEBIT CHQ CHEQUE CASH DEPOSIT REF REFNO TXN TRANSACTION ONLINE INTERNET MOBILE NETBANKING '
  + 'BIL BILLPAY INB MMT ACH NACH ECS DEBITCARD POS ATM VPS IPS SELF HEATRONICS MEDICAL DEVICES OTHERS OTHER').split(' '));

/** Payee words of a narration: letters only, 4+ long, not a stop word. */
export function words(narration: string): string[] {
  return [...new Set((narration.toUpperCase().match(/[A-Z]{4,}/g) ?? []).filter((w) => !STOP.has(w)))].slice(0, 12);
}

export type Rules = Record<string, Record<string, number>>;
/**
 * Narration word → {ledger on the other side: times used} from past Payment / Receipt / Contra vouchers that touch a bank.
 * Only words seen at least twice are kept, with their 3 most used ledgers.
 */
export function learnRules(vouchers: TallyVoucher[], banks: Set<string>): Rules {
  const m = new Map<string, Map<string, number>>();
  for (const v of vouchers) {
    if (v.cancelled || v.optional) continue;
    const bankLine = v.lines.find((l) => banks.has(l.ledger));
    if (!bankLine) continue;
    const others = v.lines.filter((l) => !banks.has(l.ledger) && !/\btds\b|round\s*off/i.test(l.ledger));
    if (others.length !== 1) continue; // only simple bank vouchers teach a rule
    const ledger = others[0].ledger;
    for (const w of words(`${v.narration} ${v.party}`)) {
      const k = m.get(w) ?? new Map<string, number>();
      k.set(ledger, (k.get(ledger) ?? 0) + 1);
      m.set(w, k);
    }
  }
  const out: Rules = {};
  for (const [w, k] of m) {
    const total = [...k.values()].reduce((a, b) => a + b, 0);
    if (total < 2) continue;
    out[w] = Object.fromEntries([...k.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3));
  }
  return out;
}

export interface OpenBill { party: string; bill: string; date: string; /** What we owe (+) or are owed (−), ₹. */ due: number }
const PARTY_PRIMARY = /sundry (creditors|debtors)|service creditors/i;

/** Party bills still open in the stored books: Σ of every allocation under the same party + bill name ≠ 0. */
export function openBills(vouchers: TallyVoucher[], masters: Pick<TallyMasters, 'ledgers'> | null): OpenBill[] {
  const party = new Set((masters?.ledgers ?? []).filter((l) => PARTY_PRIMARY.test(l.primary) || PARTY_PRIMARY.test(l.group)).map((l) => l.name));
  const m = new Map<string, OpenBill>();
  for (const v of [...vouchers].sort((a, b) => a.date.localeCompare(b.date))) {
    if (v.cancelled || v.optional) continue;
    for (const l of v.lines) {
      if (!party.has(l.ledger) || !l.bills) continue;
      for (const b of l.bills) {
        if (!b.name || /on account/i.test(b.type)) continue;
        const k = `${l.ledger}|${b.name}`;
        const cur = m.get(k) ?? { party: l.ledger, bill: b.name, date: v.date, due: 0 };
        cur.due = r2(cur.due - b.amount); // a credit to the party (−) = we owe more
        m.set(k, cur);
      }
    }
  }
  return [...m.values()].filter((b) => Math.abs(b.due) >= 1).sort((a, b) => a.party.localeCompare(b.party) || a.date.localeCompare(b.date));
}

/** Voucher types the books use for bank entries, most used first. */
export function bankVoucherTypes(vouchers: TallyVoucher[], banks: Set<string>): string[] {
  const n = new Map<string, number>();
  for (const v of vouchers) if (!v.cancelled && v.lines.some((l) => banks.has(l.ledger))) n.set(v.type, (n.get(v.type) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 30);
}

/** Which ledgers are party ledgers that keep bills (for "Agst Ref" / "On Account" in the XML). */
export const billWiseLedgers = (masters: Pick<TallyMasters, 'ledgers'> | null) => (masters?.ledgers ?? []).filter((l) => l.billWise).map((l) => l.name);

/** A ledger used for bank charges, by name. */
export const bankChargesLedger = (masters: Pick<TallyMasters, 'ledgers'> | null) =>
  (masters?.ledgers ?? []).find((l) => /^bank charges?$/i.test(l.name))?.name
  ?? (masters?.ledgers ?? []).find((l) => /bank charge/i.test(l.name))?.name;
