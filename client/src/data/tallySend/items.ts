// The vouchers a page may send to Tally: the same ones its XML download holds, one XML envelope each (the server
// accepts one voucher per request). Pure, so the test runs them through the server's create-only guard.
import type { SendItem } from './api';
import { exportable, tallyXml } from '../expenseVouchers/exports';
import { isCredit, type Voucher } from '../expenseVouchers/model';
import { bankTallyXml, exportableBank } from '../bankVouchers/exports';
import type { BankVoucher } from '../bankVouchers/model';
import { lastDay, salaryXml, type SalarySettings, type SalaryVoucher } from '../salaryVouchers/model';

export function expenseSendItems(vs: Voucher[]): SendItem[] {
  return exportable(vs).map((v) => {
    const party = v.lines.find((l) => l.kind === 'party')?.ledger ?? v.bill.supplier;
    return { key: v.id, label: `${party} · ${v.bill.billNo}${isCredit(v.bill) ? ' (credit note)' : ''}`, ref: v.bill.billNo, party, date: v.date ?? v.bill.date, type: v.voucherType,
      amount: Math.abs(v.bill.total), xml: tallyXml([v]) };
  });
}

export function bankSendItems(vs: BankVoucher[]): SendItem[] {
  return exportableBank(vs).map((v) => ({
    key: v.id, label: `${v.type} · ${v.ledger ?? ''}`, party: v.ledger ?? '', date: v.stmt.date, type: v.voucherType,
    amount: Math.max(0, ...v.lines.map((l) => Math.abs(l.amount))), xml: bankTallyXml([v]),
  }));
}

/** Salary in one-per-employee mode: one item per employee's Journal. One Journal for everyone = one item. */
export function salarySendItems(v: SalaryVoucher, s: SalarySettings, month: string, monthLabel: string): SendItem[] {
  const date = lastDay(month);
  if (v.parts?.length) {
    return v.parts.map((p) => ({ key: p.employee.id, label: `${p.ledger} · salary`, party: p.ledger, date, type: p.type, amount: p.employee.gross,
      xml: salaryXml({ ...v, parts: [p] }, s, month, monthLabel) }));
  }
  if (!v.lines.length) return [];
  const party = v.lines.find((l) => l.side === 'Cr' && /payable/i.test(l.ledger))?.ledger ?? v.lines[v.lines.length - 1].ledger;
  return [{ key: `salary-${month}`, label: `Salary ${monthLabel}`, party, date, type: s.voucherType, amount: v.dr, xml: salaryXml(v, s, month, monthLabel) }];
}
