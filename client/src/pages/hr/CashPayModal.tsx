// Off-roll cash pay (Employees → Salary → Pay off-roll in cash). Tells the team how much cash to withdraw from ICICI and in which
// notes, packs each person's pay rounded to ₹10 (the difference carries to next month), prints the signed cash pay sheet and makes
// the Tally XML (Contra for the withdrawal, Payment for the wages). Mark cash paid stores what was paid; it needs the month locked.
import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Printer, Undo2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/overlays';
import { DataTable } from '../../components/ui/DataTable';
import { KpiTile } from '../../components/ui/KpiTile';
import { InfoTip } from '../../components/ui/states';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { dayLabel, inrExact, inrShort } from '../../utils/money';
import { printHtml } from '../../utils/printHtml';
import { cashPlan, cashXml, NOTES, pickCashLedgers, type CashLedgers } from '../../data/hrms/cash';
import type { Payroll } from '../../data/hrms/model';
import { cashSheetHtml } from '../../data/hrms/letters';
import { saveCashPaid, saveHrSettings, type HrSettings, type PayMonth } from '../../data/hrms/api';
import { loadSalaryContext } from '../../data/salaryVouchers/api';

const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

interface Props {
  open: boolean;
  onClose: () => void;
  month: string;
  label: string;
  payroll: Payroll;
  pay: PayMonth;
  settings: HrSettings;
  carryIn: Record<string, number>;
  onPay: (p: PayMonth) => void;
  onSettings: (s: HrSettings) => void;
}

const nextMonthDay = (month: string, day: number) => {
  const [y, m] = month.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export function CashPayModal({ open, onClose, month, label, payroll, pay, settings, carryIn, onPay, onSettings }: Props) {
  const plan = useMemo(() => cashPlan(payroll), [payroll]);
  const [ledgerList, setLedgerList] = useState<string[] | null>(null);
  const [l, setL] = useState<CashLedgers>({ bank: '', cash: '', wages: '' });
  const [withdrawnOn, setWithdrawnOn] = useState(pay.cash?.withdrawnOn ?? nextMonthDay(month, 5));
  const [paidOn, setPaidOn] = useState(pay.cash?.paidOn ?? nextMonthDay(month, 5));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || ledgerList) return;
    loadSalaryContext().then((c) => {
      const names = c.ledgers ?? [];
      setLedgerList(names);
      setL(pickCashLedgers(names, settings.cash));
    }).catch(() => { setLedgerList([]); setL(pickCashLedgers([], settings.cash)); });
  }, [open, ledgerList, settings.cash]);

  const carriedIn = Object.values(carryIn).reduce((s, v) => s + v, 0);
  const paid = pay.cash;
  const ready = !!(l.bank && l.cash && l.wages);

  const setLedger = (k: keyof CashLedgers, v: string) => {
    const next = { ...l, [k]: v };
    setL(next);
    const s = { ...settings, cash: next };
    onSettings(s);
    saveHrSettings(s).catch((e: Error) => toast(`Ledger not saved: ${e.message}`));
  };
  const print = () => {
    if (!printHtml(cashSheetHtml(plan, label, { date: paidOn, signatory: settings.signatory, signTitle: settings.signTitle, withdrawnOn, bank: l.bank || 'ICICI Bank' })))
      toast('The browser blocked the new tab. Allow pop-ups for this site.');
  };
  const xml = () => {
    if (!ready) { toast('Pick the three ledgers first.'); return; }
    save(`Off-roll cash ${label}.xml`, cashXml(plan, l, { monthLabel: label, withdrawnOn, paidOn }), 'application/xml');
    toast('XML downloaded. Tell Hargun before you import it into Tally.');
  };
  const mark = async () => {
    if (!pay.locked) { toast('Lock the salary of this month first.'); return; }
    if (!(await confirmDialog({ title: `Mark ${inrExact(plan.total)} paid in cash?`, body: `${plan.people} people. The rounding (${inrExact(plan.carry)}) goes into next month's pay.`, confirm: 'Mark cash paid' }))) return;
    setBusy(true);
    try {
      const p = await saveCashPaid(month, { withdrawnOn, paidOn, bank: l.bank, total: plan.total, rows: plan.rows.map((r) => ({ empId: r.empId, net: r.net, pay: r.pay, carry: r.carry })) });
      onPay(p);
      toast(`Cash paid for ${label} is saved.`);
    } catch (e) { toast(e instanceof Error ? e.message : 'Not saved.'); } finally { setBusy(false); }
  };
  const clear = async () => {
    if (!(await confirmDialog({ title: 'Remove the cash paid record?', body: 'Next month no longer gets the rounding from this month.', confirm: 'Remove', danger: true }))) return;
    try { onPay(await saveCashPaid(month, null)); toast('Cash paid record removed.'); } catch (e) { toast(e instanceof Error ? e.message : 'Not removed.'); }
  };

  const noteRows = NOTES.filter((n) => plan.notes[n]).map((n) => ({ note: `₹${n}`, count: plan.notes[n], amount: n * plan.notes[n] }));

  return (
    <Modal open={open} onClose={onClose} title={`Pay off-roll in cash: ${label}`} width={960}
      footer={<div className="flex flex-wrap items-center gap-2">
        {paid ? <Button size="sm" icon={<Undo2 size={14} />} onClick={() => void clear()}>Remove cash paid</Button> : null}
        <span className="flex-1" />
        <Button size="sm" icon={<Printer size={14} />} onClick={print}>Cash pay sheet</Button>
        <Button size="sm" icon={<Download size={14} />} onClick={xml}>Tally XML</Button>
        {!paid ? <Button size="sm" variant="primary" icon={<CheckCircle2 size={14} />} disabled={busy || !plan.people} onClick={() => void mark()}>Mark cash paid</Button> : null}
      </div>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <KpiTile label="Withdraw from ICICI" value={inrExact(plan.total)} sub="Rounded to ₹10 a person" />
          <KpiTile label="People" value={plan.people} sub={`Net pay ${inrShort(plan.net)}`} />
          <KpiTile label="Rounding to next month" value={inrExact(plan.carry)} sub="+ we owe · − they owe" />
          <KpiTile label="Status" value={paid ? 'Paid' : 'Not paid'} sub={paid ? `On ${dayLabel(paid.paidOn)}` : pay.locked ? 'Month locked' : 'Lock the month first'} tone={paid ? 'default' : 'warning'} />
        </div>
        {carriedIn ? <p className="text-sm text-slate-600">This month includes {inrExact(carriedIn)} of rounding from last month (arrear or deduction).</p> : null}

        <ol className="space-y-1 text-sm text-slate-700">
          <li>1. Withdraw {inrExact(plan.total)} from ICICI in the notes below.</li>
          <li>2. Pack each person's pay by the notes in the table.</li>
          <li>3. Get the cash pay sheet signed by each person.</li>
          <li>4. Import the Tally XML. Tell Hargun first.</li>
          <li>5. Select Mark cash paid.</li>
        </ol>

        <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
          <DataTable label="Notes to withdraw" minWidth={240} rows={noteRows} rowKey={(r) => r.note} empty="No cash this month."
            columns={[{ key: 'note', label: 'Note', cell: (r) => r.note }, { key: 'count', label: 'Count', num: true, cell: (r) => r.count }, { key: 'amount', label: 'Amount', num: true, cell: (r) => inrExact(r.amount) }]}
            total={{ note: 'Total', count: noteRows.reduce((s, r) => s + r.count, 0), amount: inrExact(plan.total) }} />
          <DataTable label="Cash per person" minWidth={480} limit={40} rows={plan.rows} rowKey={(r) => r.empId} empty="No off-roll pay this month."
            columns={[
              { key: 'name', label: 'Name', main: true, cell: (r) => `${r.name}${r.code ? ` (${r.code})` : ''}` },
              { key: 'net', label: 'Net', num: true, cell: (r) => inrExact(r.net) },
              { key: 'pay', label: 'Pay', num: true, cell: (r) => inrExact(r.pay) },
              { key: 'carry', label: 'Next month', num: true, cell: (r) => (r.carry ? inrExact(r.carry) : '') },
              { key: 'notes', label: 'Notes', cell: (r) => NOTES.filter((n) => r.notes[n]).map((n) => `${r.notes[n]}×${n}`).join(' ') },
            ]} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block"><span className="text-xs text-slate-600">Withdrawn on</span><input type="date" className={FIELD} value={withdrawnOn} onChange={(e) => setWithdrawnOn(e.target.value)} /></label>
          <label className="block"><span className="text-xs text-slate-600">Paid on</span><input type="date" className={FIELD} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
          {(['bank', 'cash', 'wages'] as const).map((k) => (
            <label key={k} className="block"><span className="text-xs text-slate-600">{k === 'bank' ? 'ICICI bank ledger' : k === 'cash' ? 'Cash ledger' : 'Off-roll wages ledger'}</span>
              <select className={FIELD} value={l[k]} onChange={(e) => setLedger(k, e.target.value)}>
                <option value="">{ledgerList ? 'Pick a ledger' : 'Loading'}</option>
                {l[k] && !(ledgerList ?? []).includes(l[k]) ? <option value={l[k]}>{l[k]}</option> : null}
                {(ledgerList ?? []).map((n) => <option key={n} value={n}>{n}</option>)}
              </select></label>
          ))}
        </div>
        <p className="flex items-center gap-1 text-xs text-slate-500">Tally gets a Contra (Dr cash, Cr ICICI) and a Payment (Dr wages, Cr cash).
          <InfoTip label="About the ledgers">Ledgers come from the Tally masters. The page keeps your choice for next month.</InfoTip></p>
      </div>
    </Modal>
  );
}
