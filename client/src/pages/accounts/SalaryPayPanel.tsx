// Salary vouchers → step 4 "Pay" (founder, 4 Dec 2026: salary booking works in tandem with Bulk payments).
// 1. Each employee is linked to a saved ICICI payee (same account from the sheet, a clear name match, or picked by hand).
// 2. Employees with no payee: add their bank details → saved on the Bulk payments payee list as "Pending registration".
// 3. Download the ICICI payee file (Bene_Reg_Format) for the pending ones → they show "Sent to ICICI".
// 4. Download the salary payment file for the Active payees → saved as a Bulk payments batch.
// Files only: nothing here reaches a bank. Pure parts: data/salaryVouchers/pay.ts, data/payments/*.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, UserPlus } from 'lucide-react';
import { DataTable } from '../../components/ui/DataTable';
import { Empty, ErrorBox, InfoTip, Loading, Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill } from '../../components/ui/StatusPill';
import { Modal } from '../../components/ui/overlays';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { inrExact } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import { BENE_REG_SHEET, NICK_MAX } from '../../data/payments/iciciFormats';
import {
  PENDING, SENT, autoNick, buildBeneRows, maskAccount, payeeToNew, tidyNewPayee, validateNewPayee, type NewPayee, type Payee, type PayeeList,
} from '../../data/payments/payees';
import { batchProblems, buildPaymentRows, inr, newBatchId, totals } from '../../data/payments/batch';
import { XLSX_MIME, downloadBlob, downloadPaymentFiles, textWorkbook, workbookBytes } from '../../data/payments/workbook';
import { EMPTY_LIST, addPayees, loadPayees, markPayeesSent, saveBatch } from '../../data/payments/api';
import { PAY_STATE_WORDS, linkOptions, matchEmployees, newPayeeFor, paySummary, salaryBatchRows, toRegister, type PayMatch, type PayState } from '../../data/salaryVouchers/pay';
import { savePayBatch, type PayBatchRef } from '../../data/salaryVouchers/api';
import type { Employee } from '../../data/salaryVouchers/model';

const DEBIT_KEY = 'mis.payments.debitAccount'; // same key as the Bulk payments page
const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';
const readLocal = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const writeLocal = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const TONE: Record<PayState, 'positive' | 'warning' | 'info' | 'neutral' | 'critical'> = {
  active: 'positive', pending: 'warning', sent: 'info', 'not-active': 'warning', none: 'critical', zero: 'neutral',
};
const FIELDS: { k: keyof NewPayee; label: string; mono?: boolean }[] = [
  { k: 'name', label: 'Name (as in bank)' }, { k: 'nick', label: `Nick name (≤ ${NICK_MAX})` }, { k: 'account', label: 'Account no', mono: true },
  { k: 'ifsc', label: 'IFSC', mono: true }, { k: 'email', label: 'Email' }, { k: 'mobile', label: 'Mobile', mono: true },
];

export function SalaryPayPanel({ month, label, employees, approved, links, onLinks, batches, onBatch }: {
  month: string; label: string; employees: Employee[]; approved: boolean;
  links: Record<string, string>; onLinks: (l: Record<string, string>) => void;
  batches: PayBatchRef[]; onBatch: (b: PayBatchRef) => void;
}) {
  const [list, setList] = useState<PayeeList | null>(null);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState<{ empId: string; p: NewPayee }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [debit, setDebit] = useState(() => readLocal(DEBIT_KEY));
  const [date, setDate] = useState(todayIst);

  const load = () => { setErr(''); loadPayees().then(setList).catch((e: Error) => { setErr(e.message); setList(EMPTY_LIST); }); };
  useEffect(load, []);
  const payees = useMemo(() => list?.payees ?? [], [list]);
  const matches = useMemo(() => matchEmployees(employees, payees, links), [employees, payees, links]);
  const sum = paySummary(matches);
  const pending = toRegister(matches);
  const rows = salaryBatchRows(matches, label);
  const t = totals(rows);
  const problems = batchProblems({ debitAccount: debit, date }, rows, payees);
  const options = useMemo(() => linkOptions(payees), [payees]);
  const left = matches.filter((m) => m.state !== 'active' && m.state !== 'zero');

  const openAdd = (only?: PayMatch) => setAdding((only ? [only] : matches.filter((m) => m.state === 'none')).map((m) => ({ empId: m.emp.id, p: newPayeeFor(m.emp) })));
  const setField = (i: number, k: keyof NewPayee, v: string) => setAdding((a) => a && a.map((x, j) => (j === i ? { ...x, p: { ...x.p, [k]: v } } : x)));
  const addErrors = (adding ?? []).map((x) => validateNewPayee(x.p));

  async function saveAdded() {
    if (!adding?.length || addErrors.some((e) => e.length)) return;
    setBusy(true);
    try {
      const r = await addPayees(adding.map((x) => x.p), `Salary ${label}`);
      setList(r.list);
      const next = { ...links };
      for (const x of adding) { const t2 = tidyNewPayee(x.p); const p = r.list.payees.find((y) => y.account === t2.account); if (p) next[x.empId] = p.id; }
      onLinks(next);
      setAdding(null);
      toast(`${r.added} payee(s) added as "${PENDING}".${r.already ? ` ${r.already} were on the list already.` : ''} Download the ICICI payee file next.`);
    } catch (e) { toast(e instanceof Error ? e.message : 'Not saved.'); } finally { setBusy(false); }
  }

  async function downloadBene(list2: Payee[], mark: boolean) {
    await loadXlsx();
    downloadBlob(workbookBytes(textWorkbook(buildBeneRows(list2.map(payeeToNew)), BENE_REG_SHEET)), `Bene_Reg_Format-salary-${month}.xlsx`, XLSX_MIME);
    if (!mark) return;
    try { const r = await markPayeesSent(list2.map((p) => p.id)); if (r.list) setList(r.list); toast(`Payee file downloaded with ${list2.length} payee(s). Upload it in CIB → Bulk Payee Registration.`); }
    catch (e) { toast(`Downloaded, but not marked as sent: ${e instanceof Error ? e.message : 'save failed'}.`); }
  }

  async function payFile() {
    if (problems.length || !approved) return;
    if (batches.length && !(await confirmDialog({ title: 'Make another salary payment file?', body: `A payment file for ${label} was made on ${stamp(batches[batches.length - 1].at)}. Upload only one of them in CIB, else salaries are paid twice.`, confirm: 'Make another' }))) return;
    setBusy(true);
    const id = newBatchId();
    try {
      const out = buildPaymentRows({ debitAccount: debit, date }, rows, payees, id);
      writeLocal(DEBIT_KEY, debit);
      let saved = true;
      try { await saveBatch({ id, debitAccount: debit, date, rows, note: `Salary ${label}` }); } catch { saved = false; }
      await downloadPaymentFiles(out, id);
      if (saved) {
        const ref = await savePayBatch(month, { id, count: t.count, totalPaise: t.paise }).catch(() => ({ id, at: new Date().toISOString(), count: t.count, totalPaise: t.paise }));
        onBatch(ref);
        toast(`Salary payment file ${id}: ${t.count} payments, ${inr(t.paise)}. Upload it in CIB. A second user authorises it.`);
      } else toast('Files downloaded, but the batch record did not save. Keep the files.');
    } catch (e) { toast(e instanceof Error ? e.message : 'The file was not made.'); } finally { setBusy(false); }
  }

  if (!list) return <div className="mt-4"><Loading label="Opening the payee list" /></div>;
  return (
    <div className="mt-4 space-y-4">
      {err && <ErrorBox onRetry={load}>The ICICI payee list did not load. {err}</ErrorBox>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusPill toneName="positive" dot>Ready to pay · {sum.ready} · {inrExact(sum.readyPaise / 100)}</StatusPill>
        <StatusPill toneName={sum.waiting ? 'info' : 'neutral'} dot>Waiting for ICICI · {sum.waiting}</StatusPill>
        <StatusPill toneName={sum.none ? 'critical' : 'neutral'} dot>No bank details · {sum.none}</StatusPill>
        <span className="text-slate-600">Payee list {list.savedAt ? `from ${stamp(list.savedAt)}` : 'not uploaded yet'}.</span>
        <Link to="/tools/bulk-payments" className="text-accent-700 underline">Open Bulk payments</Link>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="Bank details" action={<InfoTip label="How it works" align="right">
          <ol className="list-decimal space-y-1 pl-4">
            <li>The tool links each employee to a payee by the bank account in the salary sheet, or by a clear name match.</li>
            <li>Pick the payee by hand when the link is wrong.</li>
            <li>Add bank details for each employee with no payee. They go on the Bulk payments payee list.</li>
          </ol></InfoTip>}>
          <p className="text-sm text-slate-800"><StepNo n={1} /> {sum.none ? `${sum.none} employee(s) have no bank payee.` : 'Every employee has a bank payee.'}</p>
          <Button className="mt-3" size="sm" icon={<UserPlus size={14} />} disabled={!sum.none} onClick={() => openAdd()}>Add bank details ({sum.none})</Button>
        </Panel>
        <Panel title="ICICI payee file" count={pending.length || null} action={<InfoTip label="After the download" align="right">
          <ol className="list-decimal space-y-1 pl-4">
            <li>In CIB, open Bulk Payee Registration. Upload the file.</li>
            <li>A second user authorises it.</li>
            <li>When CIB shows them Active, download the payee list from CIB. Upload it on Bulk payments → Payees.</li>
          </ol></InfoTip>}>
          <p className="text-sm text-slate-800"><StepNo n={2} /> {pending.length ? `${pending.length} new payee(s) to register.` : 'No new payee to register.'}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" icon={<Download size={14} />} disabled={!pending.length} onClick={() => void downloadBene(pending, true)}>Download payee file</Button>
            {matches.some((m) => m.state === 'sent') && <Button size="sm" variant="text" onClick={() => void downloadBene([...new Map(matches.filter((m) => m.state === 'sent').map((m) => [m.payee!.id, m.payee!])).values()], false)}>Download again (sent)</Button>}
          </div>
        </Panel>
        <Panel title="Salary payment file" count={t.count || null}>
          <p className="text-sm text-slate-800"><StepNo n={3} /> {t.count} payment(s), {inr(t.paise)}.{left.length ? ` ${left.length} employee(s) are not in it yet.` : ''}</p>
          {!approved && <p className="mt-2 text-sm text-amber-800">Approve the voucher in step 2 first.</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="block"><span className="text-xs text-slate-600">Debit account (ours)</span>
              <input className={`${FIELD} font-mono`} inputMode="numeric" value={debit} onChange={(e) => setDebit(e.target.value.replace(/\D/g, ''))} /></label>
            <label className="block"><span className="text-xs text-slate-600">Pay on</span>
              <input type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          </div>
          {approved && problems.length > 0 && rows.length > 0 && <p className="mt-2 text-xs text-amber-800">{problems.join(' · ')}</p>}
          <Button className="mt-3" variant="primary" size="sm" icon={<Download size={14} />} disabled={busy || !approved || !!problems.length} onClick={() => void payFile()}>Download payment file</Button>
          {batches.length > 0 && <ul className="mt-3 space-y-1 text-xs text-slate-600">{batches.map((b) => <li key={b.id}><span className="font-mono">{b.id}</span> · {stamp(b.at)} · {b.count} · {inr(b.totalPaise)}</li>)}</ul>}
        </Panel>
      </div>

      <Panel title="Employees" count={matches.length} flush>
        {matches.length ? (
          <DataTable label="Employees and payees" rows={matches} rowKey={(m) => m.emp.id} limit={20} minWidth={880}
            columns={[
              { key: 'name', label: 'Employee', main: true, cell: (m) => <span><span className="block text-slate-900">{m.emp.name}</span><span className="text-xs text-slate-500">{m.emp.account ? `Sheet: ${maskAccount(m.emp.account)}${m.emp.ifsc ? ` · ${m.emp.ifsc}` : ''}` : 'No bank details in the sheet'}</span></span> },
              { key: 'net', label: 'Net (₹)', num: true, emph: true, cell: (m) => inrExact(m.emp.net) },
              { key: 'payee', label: 'Bank payee', cell: (m) => (
                <select className={FIELD} aria-label={`Payee for ${m.emp.name}`} value={m.payee?.id ?? ''} onChange={(e) => onLinks({ ...links, [m.emp.id]: e.target.value })}>
                  <option value="">{m.payee ? 'Clear the choice' : 'No payee'}</option>
                  {options.map((p) => <option key={p.id} value={p.id}>{p.name} · {maskAccount(p.account)}{p.status !== 'Active' ? ` (${p.status || 'not Active'})` : ''}</option>)}
                </select>) },
              { key: 'how', label: 'Linked by', wideOnly: true, cell: (m) => (m.how === 'chosen' ? 'Your choice' : m.how === 'account' ? 'Same account' : m.how === 'name' ? 'Name' : '') },
              { key: 'st', label: 'Status', cell: (m) => <StatusPill size="sm" toneName={TONE[m.state]} dot title={m.payee?.sentAt ? `Sent ${stamp(m.payee.sentAt)}` : undefined}>{PAY_STATE_WORDS[m.state]}</StatusPill> },
              { key: 'do', label: '', cell: (m) => (m.state === 'none' ? <Button size="sm" variant="text" onClick={() => openAdd(m)}>Add bank details</Button> : null) },
            ]}
            total={{ name: `Ready: ${sum.ready}`, net: inrExact(sum.readyPaise / 100) }} />
        ) : <div className="p-4"><Empty title="No employees in the voucher" hint="Upload the salary sheet in step 1." /></div>}
      </Panel>

      <Modal open={!!adding} onClose={() => setAdding(null)} title={`Add bank details · ${adding?.length ?? 0}`} width={980}>
        <p className="mb-3 text-sm text-slate-700">The details go on the Bulk payments payee list as "{PENDING}". Then download the ICICI payee file. {SENT} payees are paid after CIB shows them Active.</p>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {(adding ?? []).map((x, i) => (
            <div key={x.empId} className="rounded-lg border border-slate-200 p-3">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
                {FIELDS.map((f) => (
                  <label key={f.k} className="block"><span className="text-xs text-slate-600">{f.label}</span>
                    <input className={`${FIELD} ${f.mono ? 'font-mono' : ''}`} value={x.p[f.k]} placeholder={f.k === 'nick' ? autoNick(x.p.name) : ''}
                      inputMode={f.k === 'account' || f.k === 'mobile' ? 'numeric' : undefined} onChange={(e) => setField(i, f.k, e.target.value)} /></label>
                ))}
              </div>
              {addErrors[i]?.length > 0 && <p className="mt-1 text-xs text-red-700">Fix: {addErrors[i].join(' · ')}</p>}
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setAdding(null)}>Cancel</Button>
          <Button variant="primary" disabled={busy || !adding?.length || addErrors.some((e) => e.length)} onClick={() => void saveAdded()}>Save to the payee list</Button>
        </div>
      </Modal>
    </div>
  );
}
