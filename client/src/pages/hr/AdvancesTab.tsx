// Advances (Employees page): every advance paid, who paid it (bank, cash or a director personally), and the recovery plan.
// Salary takes the month's recovery by itself; money paid back by hand is entered here.
import { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/overlays';
import { DataTable } from '../../components/ui/DataTable';
import { KpiTile } from '../../components/ui/KpiTile';
import { StatusPill } from '../../components/ui/StatusPill';
import { Panel } from '../../components/ui/states';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { inrExact, inrShort } from '../../utils/money';
import { advanceLedger, PAID_BY_LABEL, type Advance, type Employee, type PaidBy } from '../../data/hrms/model';

const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';
const nextMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };

interface Props {
  month: string;
  employees: Employee[];
  advances: Advance[];
  open: boolean;
  onOpen: (v: boolean) => void;
  onSave: (a: Advance) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function AdvancesTab({ month, employees, advances, open, onOpen, onSave, onDelete }: Props) {
  const [edit, setEdit] = useState<Advance | null>(null);
  const [busy, setBusy] = useState(false);
  const names = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const rows = useMemo(() => advances.map((a) => {
    const l = advanceLedger(a, month);
    const now = l.find((r) => r.month === month);
    return { a, balance: l.length ? l[l.length - 1].balance : a.amount, thisMonth: now?.recovered ?? 0 };
  }).sort((x, y) => y.a.date.localeCompare(x.a.date)), [advances, month]);
  const outstanding = rows.reduce((s, r) => s + r.balance, 0);
  const given = advances.filter((a) => a.date.startsWith(month)).reduce((s, a) => s + a.amount, 0);
  const recovered = rows.reduce((s, r) => s + r.thisMonth, 0);
  const byDirector = rows.filter((r) => r.a.paidBy === 'director' && r.balance > 0).length;

  const draft: Advance = edit ?? { id: '', empId: '', date: new Date().toISOString().slice(0, 10), amount: 0, paidBy: 'bank', note: '', from: nextMonth(new Date().toISOString().slice(0, 7)), perMonth: 0, repaid: [] };
  const show = open || !!edit;
  const close = () => { setEdit(null); onOpen(false); };
  const [form, setForm] = useState<Advance>(draft);
  const startEdit = (a: Advance) => { setEdit(a); setForm(a); };
  const startNew = () => { setForm({ ...draft, id: `adv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` }); };
  useEffect(() => { if (open && !edit) startNew(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!form.empId) { toast('Pick the employee.'); return; }
    if (!(form.amount > 0)) { toast('Write the amount.'); return; }
    setBusy(true);
    try { await onSave(form); toast('Advance saved.'); close(); setForm({ ...draft, id: '' }); } catch (e) { toast(e instanceof Error ? e.message : 'Not saved.'); } finally { setBusy(false); }
  };
  const staff = employees.filter((e) => e.type !== 'contractor' && e.status !== 'left');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label="Still to recover" value={inrShort(outstanding)} sub={`${rows.filter((r) => r.balance > 0).length} advances open`} />
        <KpiTile label="Given this month" value={inrShort(given)} />
        <KpiTile label="Recovered from salary" value={inrShort(recovered)} sub="This month" />
        <KpiTile label="Paid by a director" value={byDirector} sub="Open advances paid personally" tone={byDirector ? 'warning' : 'default'} />
      </div>
      <Panel title="Advances" count={advances.length} flush action={<Button size="sm" icon={<Plus size={14} />} onClick={() => onOpen(true)}>Add advance</Button>}>
        <DataTable label="Advances" rows={rows} rowKey={(r) => r.a.id} limit={25} onRow={(r) => startEdit(r.a)} empty="No advance yet."
          columns={[
            { key: 'date', label: 'Date', cell: (r) => new Date(r.a.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) },
            { key: 'who', label: 'Employee', main: true, cell: (r) => <span><span className="block text-slate-900">{names.get(r.a.empId)?.name ?? 'Not on the list'}</span><span className="text-xs text-slate-500">{r.a.note}</span></span> },
            { key: 'amt', label: 'Amount (₹)', num: true, cell: (r) => inrExact(r.a.amount) },
            { key: 'by', label: 'Paid by', cell: (r) => <StatusPill size="sm" toneName={r.a.paidBy === 'director' ? 'warning' : 'neutral'}>{PAID_BY_LABEL[r.a.paidBy]}</StatusPill> },
            { key: 'plan', label: 'Recovery', wideOnly: true, cell: (r) => (r.a.perMonth > 0 ? `${inrExact(r.a.perMonth)} a month from ${r.a.from}` : `All in ${r.a.from}`) },
            { key: 'now', label: 'This month', num: true, cell: (r) => inrExact(r.thisMonth) },
            { key: 'bal', label: 'Balance (₹)', num: true, emph: true, cell: (r) => inrExact(r.balance) },
          ]}
          total={{ who: 'Total', amt: inrExact(advances.reduce((s, a) => s + a.amount, 0)), now: inrExact(recovered), bal: inrExact(outstanding) }} />
      </Panel>

      <Modal open={show} onClose={close} width={520} title={edit ? 'Change advance' : 'Add advance'} dirty
        footer={<div className="flex justify-between gap-2">
          {edit ? <Button variant="text" onClick={async () => { if (await confirmDialog({ title: 'Delete this advance?', body: 'The salary stops taking its recovery.', confirm: 'Delete', danger: true })) { await onDelete(edit.id); close(); } }}>Delete</Button> : <span />}
          <Button variant="primary" busy={busy} onClick={() => void save()}>Save</Button>
        </div>}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2"><span className="text-xs text-slate-600">Employee</span>
            <select className={FIELD} value={form.empId} onChange={(e) => setForm({ ...form, empId: e.target.value })}>
              <option value="">Select</option>{staff.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.code})</option>)}
            </select></label>
          <label className="block"><span className="text-xs text-slate-600">Date paid</span><input type="date" className={FIELD} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
          <label className="block"><span className="text-xs text-slate-600">Amount (₹)</span><input type="number" min={0} className={FIELD} value={form.amount || ''} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })} /></label>
          <label className="block"><span className="text-xs text-slate-600">Paid by</span>
            <select className={FIELD} value={form.paidBy} onChange={(e) => setForm({ ...form, paidBy: e.target.value as PaidBy })}>
              {(Object.keys(PAID_BY_LABEL) as PaidBy[]).map((k) => <option key={k} value={k}>{PAID_BY_LABEL[k]}</option>)}
            </select></label>
          <label className="block"><span className="text-xs text-slate-600">Recover from salary of</span><input type="month" className={FIELD} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
          <label className="block"><span className="text-xs text-slate-600">Recover each month (₹, 0 = all at once)</span><input type="number" min={0} className={FIELD} value={form.perMonth || ''} onChange={(e) => setForm({ ...form, perMonth: Number(e.target.value) || 0 })} /></label>
          <label className="block"><span className="text-xs text-slate-600">Note</span><input className={FIELD} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
          {edit && <div className="sm:col-span-2">
            <p className="text-xs text-slate-600">Paid back by hand (not from salary)</p>
            {(form.repaid ?? []).map((r, i) => <div key={i} className="mt-1 grid grid-cols-3 gap-2">
              <input aria-label="Month" type="month" className={FIELD} value={r.month} onChange={(e) => setForm({ ...form, repaid: (form.repaid ?? []).map((x, j) => (j === i ? { ...x, month: e.target.value } : x)) })} />
              <input aria-label="Amount" type="number" className={FIELD} value={r.amount || ''} onChange={(e) => setForm({ ...form, repaid: (form.repaid ?? []).map((x, j) => (j === i ? { ...x, amount: Number(e.target.value) || 0 } : x)) })} />
              <Button size="sm" variant="text" onClick={() => setForm({ ...form, repaid: (form.repaid ?? []).filter((_, j) => j !== i) })}>Remove</Button>
            </div>)}
            <Button className="mt-1" size="sm" icon={<Plus size={14} />} onClick={() => setForm({ ...form, repaid: [...(form.repaid ?? []), { month, amount: 0 }] })}>Add repayment</Button>
          </div>}
          {form.paidBy === 'director' && <p className="sm:col-span-2 text-xs text-amber-800">Paid by a director from a personal account: tell the accounts team so the books show it.</p>}
        </div>
      </Modal>
    </div>
  );
}
