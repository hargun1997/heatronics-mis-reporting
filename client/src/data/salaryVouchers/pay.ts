// Salary vouchers → Bulk payments (founder, 4 Dec 2026: "salary booking should work in tandem with bulk payments"). Pure.
// Each employee in the voucher is linked to a saved ICICI payee: the link chosen on the page, else the same bank account
// (from the salary sheet), else a clear name match. Employees with no payee get their bank details added (saved as
// "Pending registration" → the Bene_Reg file → "Sent to ICICI"); Active payees go into the salary payment file.
// Files only: nothing reaches a bank. Tested in server/test/salaryPay.test.ts (synthetic data).
import { defaultMode, nameScore, type BatchRow } from '../payments/batch';
import { isActive, isPending, PENDING, SENT, type NewPayee, type Payee } from '../payments/payees';
import type { Employee } from './model';

export type PayState = 'active' | 'pending' | 'sent' | 'not-active' | 'none' | 'zero';
export interface PayMatch {
  emp: Employee;
  payee?: Payee;
  how?: 'chosen' | 'account' | 'name';
  state: PayState;
  /** Net pay in paise (what the payment file carries). */
  paise: number;
}

export const PAY_STATE_WORDS: Record<PayState, string> = {
  active: 'Ready to pay',
  pending: 'Bank details saved, payee file not sent',
  sent: 'Sent to ICICI, waiting for Active',
  'not-active': 'Payee not Active in CIB',
  none: 'No bank details',
  zero: 'No net pay',
};

const NAME_MIN = 0.85;
const toPaise = (rupees: number) => Math.round(rupees * 100);

/** The payee for one employee. A name match counts only when it is clear (≥ 0.85, and 0.1 above the next best). */
export function findPayee(e: Employee, payees: Payee[], chosen?: string): { payee?: Payee; how?: PayMatch['how'] } {
  if (chosen) {
    const p = payees.find((x) => x.id === chosen);
    if (p) return { payee: p, how: 'chosen' };
    // A payee added here ("new|<account>|<ifsc>") gets CIB's own id once a CIB list shows it: follow it by its account.
    const m = /^new\|([A-Z0-9]+)\|/.exec(chosen);
    const q = m ? payees.find((x) => x.account === m[1]) : undefined;
    if (q) return { payee: q, how: 'chosen' };
  }
  const acc = (e.account ?? '').toUpperCase();
  if (acc) {
    const p = payees.find((x) => x.account === acc && (!e.ifsc || !x.ifsc || x.ifsc === e.ifsc));
    if (p) return { payee: p, how: 'account' };
  }
  const scored = payees.map((p) => ({ p, s: Math.max(nameScore(e.name, p.name), nameScore(e.name, p.shortName || '')) })).sort((a, b) => b.s - a.s);
  const [a, b] = scored;
  // With a bank account on the sheet, a name match to a DIFFERENT account is not taken: the details must be checked.
  if (a && a.s >= NAME_MIN && (!b || a.s - b.s >= 0.1) && !(acc && a.p.account !== acc)) return { payee: a.p, how: 'name' };
  return {};
}

const stateOf = (p: Payee | undefined): PayState => {
  if (!p) return 'none';
  if (p.status === PENDING) return 'pending';
  if (p.status === SENT) return 'sent';
  return isActive(p) ? 'active' : 'not-active';
};

export function matchEmployees(emps: Employee[], payees: Payee[], links: Record<string, string> = {}): PayMatch[] {
  return emps.map((emp) => {
    const paise = toPaise(emp.net);
    const { payee, how } = findPayee(emp, payees, links[emp.id]);
    return { emp, payee, how, paise, state: paise <= 0 ? 'zero' : stateOf(payee) };
  });
}

/** Bank details to add for an employee with no payee (from the sheet where it has them). */
export const newPayeeFor = (e: Employee): NewPayee => ({ name: e.name, nick: '', account: e.account ?? '', ifsc: e.ifsc ?? '', email: '', mobile: '' });

/** The salary payment file rows: Active payees with net pay only. */
export function salaryBatchRows(matches: PayMatch[], monthLabel: string): BatchRow[] {
  return matches.filter((m) => m.state === 'active' && m.payee).map((m) => ({
    payeeId: m.payee!.id, amountPaise: m.paise, mode: defaultMode(m.payee!, m.paise), remark: `Salary ${monthLabel}`.slice(0, 30),
  }));
}

/** Pending payees linked to this month's employees that still need the Bene_Reg file. */
export const toRegister = (matches: PayMatch[]): Payee[] =>
  [...new Map(matches.filter((m) => m.payee && m.payee.status === PENDING).map((m) => [m.payee!.id, m.payee!])).values()];

export interface PaySummary { ready: number; readyPaise: number; waiting: number; waitingPaise: number; none: number; nonePaise: number }
export function paySummary(matches: PayMatch[]): PaySummary {
  const s: PaySummary = { ready: 0, readyPaise: 0, waiting: 0, waitingPaise: 0, none: 0, nonePaise: 0 };
  for (const m of matches) {
    if (m.state === 'active') { s.ready++; s.readyPaise += m.paise; } else if (m.state === 'none') { s.none++; s.nonePaise += m.paise; } else if (m.state !== 'zero') { s.waiting++; s.waitingPaise += m.paise; }
  }
  return s;
}

/** Payees an employee can be linked to by hand: Active and pending first, then the rest, by name. */
export const linkOptions = (payees: Payee[]) => [...payees].sort((a, b) => Number(!(isActive(a) || isPending(a))) - Number(!(isActive(b) || isPending(b))) || a.name.localeCompare(b.name));
