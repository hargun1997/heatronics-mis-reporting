// Live panels on the voucher tasks (calendar v5, 4 Dec 2026): the task shows that month's work on the voucher tool and opens it.
//   expense-vouchers → 3rd "Book all expense invoices"      bank-vouchers → weekly bank task + 4th "Clear all bank statements"
//   salary-vouchers  → 5th "Attendance and salary booking"
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusPill } from '../../components/ui/StatusPill';
import { inrShort } from '../../utils/money';
import { HEADS } from '../../data/expenseVouchers/model';
import { loadMonth, type MonthDoc } from '../../data/expenseVouchers/api';
import { loadBankContext, loadWork, type WorkDoc } from '../../data/bankVouchers/api';
import { loadSalaryMonth, type SalaryMonth } from '../../data/salaryVouchers/api';

const monthWords = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
/** A weekly task period ("2026-W48") or a day → its month. */
const monthOf = (period: string) => {
  if (/^\d{4}-\d{2}$/.test(period)) return period;
  if (/^\d{4}-\d{2}-\d{2}/.test(period)) return period.slice(0, 7);
  const w = /^(\d{4})-W(\d{2})$/.exec(period);
  if (w) { const d = new Date(Date.UTC(Number(w[1]), 0, 4 + (Number(w[2]) - 1) * 7)); return d.toISOString().slice(0, 7); }
  return new Date().toISOString().slice(0, 7);
};

function Shell({ title, href, open, children }: { title: string; href: string; open: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-3" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <Link to={href} className="ml-auto text-sm font-medium text-accent-700 hover:underline">{open} →</Link>
      </div>
      {children}
    </section>
  );
}
const Fact = ({ n, l }: { n: string | number; l: string }) => <div><p className="text-lg font-semibold tabular-nums text-slate-900">{n}</p><p className="text-xs text-slate-600">{l}</p></div>;

export function ExpenseVouchersTaskPanel({ period }: { period: string }) {
  const month = monthOf(period);
  const [d, setD] = useState<MonthDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { loadMonth(month).then(setD).catch((e: Error) => setErr(e.message)); }, [month]);
  const pending = d ? HEADS.filter((h) => h.id !== 'other' && !d.files.some((f) => f.headId === h.id)).map((h) => h.label) : [];
  const inXml = d ? d.bills.filter((b) => b.exportedIn).length : 0;
  return (
    <Shell title={`Expense vouchers for ${monthWords(month)}`} href={`/accounts/expense-vouchers?month=${month}`} open="Open Monthly expense vouchers">
      {err && <p className="text-sm text-red-700">{err}</p>}
      {!d && !err && <p className="text-sm text-slate-500">Opening the month…</p>}
      {d && (<>
        <div className="grid grid-cols-4 gap-2">
          <Fact n={d.files.length} l="files" /><Fact n={d.bills.length} l="bills read" /><Fact n={d.accepted.length} l="approved" /><Fact n={inXml} l="in XML" />
        </div>
        {d.bills.length > 0 && inXml === d.bills.length - d.skipped.length
          ? <StatusPill size="sm" toneName="positive" dot>Every bill is in an XML. Import it, then tick the checklist.</StatusPill>
          : pending.length > 0 && <p className="text-sm text-amber-800">Pending: {pending.join(', ')}.</p>}
      </>)}
    </Shell>
  );
}

export function BankVouchersTaskPanel({ period }: { period: string }) {
  const month = monthOf(period);
  const [rows, setRows] = useState<{ bank: string; w: WorkDoc }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    loadBankContext().then(async (c) => {
      const banks = c.banks.filter((b) => b.kind !== 'cash');
      setRows(await Promise.all(banks.map(async (b) => ({ bank: b.name, w: await loadWork(b.name) }))));
    }).catch((e: Error) => setErr(e.message));
  }, []);
  return (
    <Shell title={`Bank statements for ${monthWords(month)}`} href="/accounts/bank-vouchers" open="Open Bank vouchers">
      {err && <p className="text-sm text-red-700">{err}</p>}
      {!rows && !err && <p className="text-sm text-slate-500">Opening the banks…</p>}
      {rows && (rows.length ? (
        <ul className="divide-y divide-slate-200">
          {rows.map(({ bank, w }) => {
            const mine = w.lines.filter((l) => l.date.startsWith(month));
            const inXml = mine.filter((l) => w.choices[l.id]?.exportedIn).length;
            const lastTo = w.files.map((f) => f.to).sort().pop();
            return (
              <li key={bank} className="flex items-center gap-2 py-1.5 text-sm">
                <Link to={`/accounts/bank-vouchers?bank=${encodeURIComponent(bank)}`} className="min-w-0 flex-1 truncate text-slate-900 hover:underline">{bank}</Link>
                <span className="text-xs text-slate-600">{mine.length} lines · {inXml} in XML</span>
                {mine.length ? <StatusPill size="sm" toneName={lastTo && lastTo >= `${month}-28` ? 'positive' : 'warning'} dot>{lastTo ? `Statement to ${lastTo.slice(8)}/${lastTo.slice(5, 7)}` : 'Statement'}</StatusPill>
                  : <StatusPill size="sm" toneName="warning" dot>No statement</StatusPill>}
              </li>
            );
          })}
        </ul>
      ) : <p className="text-sm text-slate-600">No bank ledger in the stored Tally masters.</p>)}
    </Shell>
  );
}

export function SalaryVouchersTaskPanel({ period }: { period: string }) {
  const month = monthOf(period);
  const [d, setD] = useState<SalaryMonth | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { loadSalaryMonth(month).then(setD).catch((e: Error) => setErr(e.message)); }, [month]);
  const gross = d ? d.employees.reduce((a, e) => a + (d.leave[e.id] ? 0 : e.gross), 0) : 0;
  return (
    <Shell title={`Salary voucher for ${monthWords(month)}`} href={`/accounts/salary-vouchers?month=${month}`} open="Open Salary vouchers">
      {err && <p className="text-sm text-red-700">{err}</p>}
      {!d && !err && <p className="text-sm text-slate-500">Opening the month…</p>}
      {d && (<>
        <div className="grid grid-cols-3 gap-2">
          <Fact n={d.employees.length} l="employees in the sheet" /><Fact n={inrShort(gross)} l="gross (before leave-outs)" />
          <Fact n={d.exportedIn ? 'In XML' : d.approved ? 'Approved' : d.employees.length ? 'To approve' : 'No sheet'} l="voucher" />
        </div>
        <p className="text-xs text-slate-600">Employer PF / ESI and the Jitin and Saurabh JVs are the next task.</p>
      </>)}
    </Shell>
  );
}
