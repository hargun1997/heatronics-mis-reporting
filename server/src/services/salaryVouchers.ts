// Salary vouchers: the server half (pure). From the STORED Tally books (read only): which ledgers past salary Journals used, so the
// page starts with the team's own salary expense, PF, ESI, TDS, professional tax, advance and payable ledgers.
// Tested in server/test/salaryVouchers.test.ts. Route: routes/salaryVouchers.ts.
import type { TallyMasters, TallyVoucher } from '../connectors/tally/books.js';

export interface SalaryLedgerPicks {
  expense?: string; payable?: string; pf?: string; esi?: string; tds?: string; pt?: string; advance?: string; other?: string;
  /** Employee ledgers exist in Tally (payable side of past salary Journals): net pay can go to each employee. */
  perEmployee?: boolean;
  /** Past salary Journals found (count). */
  pastVouchers: number;
}

const SALARY = /salar|wages|stipend/i;
const isExpense = (primary: string) => /expenses|purchase/i.test(primary);

/** A salary Journal = a Journal / Payroll voucher that debits a salary / wages expense ledger. */
export function salaryJournals(vouchers: TallyVoucher[], masters: Pick<TallyMasters, 'ledgers'> | null): TallyVoucher[] {
  const primary = new Map((masters?.ledgers ?? []).map((l) => [l.name, l.primary]));
  return vouchers.filter((v) => !v.cancelled && !v.optional && /journal|payroll/i.test(v.type)
    && v.lines.some((l) => l.amount > 0 && SALARY.test(l.ledger) && isExpense(primary.get(l.ledger) ?? 'expenses')));
}

export function salaryLedgerPicks(vouchers: TallyVoucher[], masters: Pick<TallyMasters, 'ledgers'> | null): SalaryLedgerPicks {
  const ledgers = masters?.ledgers ?? [];
  const primary = new Map(ledgers.map((l) => [l.name, l.primary]));
  const past = salaryJournals(vouchers, masters);
  const used = new Map<string, number>();
  for (const v of past) for (const l of v.lines) used.set(l.ledger, (used.get(l.ledger) ?? 0) + 1);
  const names = ledgers.map((l) => l.name);
  /** Most used in past salary Journals, else the first master whose name fits. */
  const pick = (test: (n: string) => boolean) => {
    const inPast = [...used.entries()].filter(([n]) => test(n)).sort((a, b) => b[1] - a[1])[0]?.[0];
    return inPast ?? names.find(test);
  };
  const payable = (n: string) => /payable|liabilit|outstanding/i.test(n) || /current liabilities|duties/i.test(primary.get(n) ?? '');
  const picks: SalaryLedgerPicks = {
    expense: pick((n) => SALARY.test(n) && isExpense(primary.get(n) ?? '')),
    payable: pick((n) => SALARY.test(n) && payable(n) && !/tds|pf|esi/i.test(n)),
    pf: pick((n) => /\bpf\b|provident|epf/i.test(n) && payable(n) && !/employer|admin/i.test(n)),
    esi: pick((n) => /\besic?\b/i.test(n) && payable(n) && !/employer/i.test(n)),
    tds: pick((n) => /\btds\b/i.test(n) && /192|salar/i.test(n) && !/receivable/i.test(n)),
    pt: pick((n) => /prof(essional)?\s*tax/i.test(n)),
    advance: pick((n) => /advance|loan/i.test(n) && /staff|employee|salary/i.test(n)),
    pastVouchers: past.length,
  };
  // Employee ledgers: in past salary Journals, many credit lines to party-like ledgers that are not tax / payable groups.
  const partyCredits = new Set<string>();
  for (const v of past) for (const l of v.lines) {
    if (l.amount < 0 && !/tds|pf|esi|tax|payable|advance|loan/i.test(l.ledger) && !isExpense(primary.get(l.ledger) ?? '')) partyCredits.add(l.ledger);
  }
  picks.perEmployee = partyCredits.size >= 3;
  for (const k of Object.keys(picks) as (keyof SalaryLedgerPicks)[]) if (picks[k] === undefined) delete picks[k];
  return picks;
}
