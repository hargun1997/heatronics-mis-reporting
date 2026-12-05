// Off-roll cash pay (Employees → Salary → Pay off-roll in cash; founder 5 Dec 2026: "for cash ask us to withdraw cash").
// Pure. Tested in server/test/hrmsCash.test.ts.
// Each off-roll net pay is rounded to the nearest ₹10 (no coins); the difference carries to next month (+ still owed = arrear,
// − paid too much = other deduction). The total is withdrawn from ICICI. Notes are counted per person so each packet is exact.
// Tally: a Contra (Dr Cash, Cr ICICI) on the withdrawal day and a Payment (Dr off-roll wages, Cr Cash) on the pay day.
import { TALLY_COMPANY } from '../salaryVouchers/model';
import type { Payroll } from './model';

export const NOTES = [500, 200, 100, 50, 20, 10] as const;
export type NoteCount = Record<number, number>;

/** Nearest ₹10, half up (₹13,325 → ₹13,330; ₹13,324 → ₹13,320). */
export const roundTo10 = (n: number) => Math.floor((n + 5) / 10) * 10;

/** Fewest notes for an amount that is a multiple of ₹10. */
export function notesFor(amount: number): NoteCount {
  let left = Math.max(0, Math.round(amount));
  const out: NoteCount = {};
  for (const n of NOTES) { const k = Math.floor(left / n); if (k) out[n] = k; left -= k * n; }
  return out;
}

export interface CashRow { empId: string; code: string; name: string; net: number; pay: number; carry: number; notes: NoteCount }
export interface CashPlan { rows: CashRow[]; total: number; net: number; carry: number; notes: NoteCount; people: number }

export function cashPlan(p: Payroll): CashPlan {
  const rows: CashRow[] = p.byType.offroll.filter((r) => r.net > 0).map((r) => {
    const pay = roundTo10(r.net);
    return { empId: r.empId, code: r.code, name: r.name, net: r.net, pay, carry: r.net - pay, notes: notesFor(pay) };
  });
  const notes: NoteCount = {};
  for (const r of rows) for (const [n, k] of Object.entries(r.notes)) notes[+n] = (notes[+n] ?? 0) + k;
  return {
    rows, notes, people: rows.length,
    total: rows.reduce((s, r) => s + r.pay, 0), net: rows.reduce((s, r) => s + r.net, 0), carry: rows.reduce((s, r) => s + r.carry, 0),
  };
}

/** What was paid in cash for a month (stored on the pay month when "Mark cash paid" is pressed). */
export interface CashPaid {
  withdrawnOn: string;
  paidOn: string;
  bank: string;
  total: number;
  rows: { empId: string; net: number; pay: number; carry: number }[];
  at?: string;
  by?: string;
}
/** Carry for next month by employee (only non-zero). */
export function carryFrom(prev: CashPaid | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of prev?.rows ?? []) if (r.carry) out[r.empId] = r.carry;
  return out;
}

export interface CashLedgers { bank: string; cash: string; wages: string }
/** Pick the ICICI bank, cash and off-roll wages ledgers from the Tally masters. A saved choice wins. */
export function pickCashLedgers(ledgers: string[], saved?: Partial<CashLedgers>): CashLedgers {
  const find = (re: RegExp, not?: RegExp) => ledgers.find((l) => re.test(l) && !(not && not.test(l))) ?? '';
  return {
    bank: saved?.bank || find(/icici/i, /payable|charges|interest|loan|od\b/i),
    cash: saved?.cash || find(/^cash( in hand|-in-hand)?$/i) || find(/^cash\b/i, /collection|credit|discount|back/i),
    wages: saved?.wages || find(/off.?roll/i) || find(/casual|daily wage|contract (labour|wages)/i) || find(/^wages$/i) || find(/manufacturing wages/i),
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const ymd = (iso: string) => iso.replace(/-/g, '');
function voucher(type: string, date: string, narration: string, dr: string, cr: string, amount: number): string {
  const line = (ledger: string, isDr: boolean) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${isDr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`
    + `<AMOUNT>${(isDr ? -amount : amount).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${ymd(date)}</DATE><EFFECTIVEDATE>${ymd(date)}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(type)}</VOUCHERTYPENAME>`
    + `<NARRATION>${esc(narration)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${line(dr, true)}${line(cr, false)}</VOUCHER></TALLYMESSAGE>`;
}
/** Contra (withdrawal) + Payment (wages paid in cash), ready to import into Tally. Never a voucher number or GUID. */
export function cashXml(plan: CashPlan, l: CashLedgers, o: { monthLabel: string; withdrawnOn: string; paidOn: string; company?: string }): string {
  const msgs = [
    voucher('Contra', o.withdrawnOn, `Cash withdrawn from ICICI for off-roll wages of ${o.monthLabel}`, l.cash, l.bank, plan.total),
    voucher('Payment', o.paidOn, `Off-roll wages for ${o.monthLabel} paid in cash: ${plan.people} people, wage register signed`, l.wages, l.cash, plan.total),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(o.company ?? TALLY_COMPANY)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`
    + `<REQUESTDATA>\n${msgs.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}
