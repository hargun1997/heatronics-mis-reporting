// Salary vouchers (/accounts/salary-vouchers, founder 4 Dec 2026; a tab of the Book pages, tied to the 5th salary task).
// Steps: 1. Upload (salary sheet + advances, employees in / left out) · 2. Approve (ledgers, the Journal as Tally shows it) ·
// 3. Download (Tally XML + check guide, every XML kept) · 4. Pay (bank payees + ICICI payee file + salary payment file, with Bulk payments). Employer PF / ESI and the Jitin / Saurabh JVs are a separate task.
// Data: data/salaryVouchers/model.ts (pure), api.ts. Server: routes/salaryVouchers.ts.
import { SendToTally } from '../../components/accounts/SendToTally';
import { salarySendItems } from '../../data/tallySend/items';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, Download, Upload } from 'lucide-react';
import { PageBody, PageHeader } from '../../components/ui/PageHeader';
import { KpiTile } from '../../components/ui/KpiTile';
import { DataTable } from '../../components/ui/DataTable';
import { Empty, ErrorBox, InfoTip, Loading, Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill } from '../../components/ui/StatusPill';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { inrExact, inrShort } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import {
  applyAdvances, buildSalaryVoucher, DEFAULT_SETTINGS, parseAdvances, nameKey, parseSalarySheet, pickSalarySheet, salaryGuide, salaryXml,
  type AdvanceRow, type Cell, type Employee, type GuideSheet, type SalarySettings,
} from '../../data/salaryVouchers/model';
import {
  getSalaryExport, getSalaryFile, keepSalaryFile, loadSalaryContext, loadSalaryMonth, saveSalaryExport, saveSalaryMonth, saveSalarySettings,
  type ExportRef, type FileRef, type SalaryContext,
} from '../../data/salaryVouchers/api';
import { BOOK_TABS, bookHref } from '../booking/bookTabs';
import { SalaryPayPanel } from './SalaryPayPanel';
import type { PayBatchRef } from '../../data/salaryVouchers/api';
import { exportFileName } from '../../utils/exportName';

type Step = 'upload' | 'approve' | 'download' | 'pay';
const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const monthWords = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function saveGuide(sheets: GuideSheet[], name: string) {
  const X = await loadXlsx();
  const wb = X.utils.book_new();
  for (const s of sheets) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(s.rows), s.name);
  X.writeFile(wb, name);
}
async function readRows(file: File, salary = false): Promise<Cell[][]> {
  const X = await loadXlsx();
  const wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  // A workbook with attendance, ex gratia, on-roll, off-roll and contractor sheets: read the on-roll salary sheet.
  const name = wb.SheetNames[salary ? pickSalarySheet(wb.SheetNames) : 0];
  if (salary && wb.SheetNames.length > 1) toast(`Read the sheet "${name}". Other sheets: ${wb.SheetNames.filter((n) => n !== name).join(', ')}.`);
  return X.utils.sheet_to_json<Cell[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
}

/** The voucher type most employees' last salary Journal used. */
function mostUsedType(patterns: Record<string, { type: string }>): string | undefined {
  const n = new Map<string, number>();
  for (const p of Object.values(patterns)) n.set(p.type, (n.get(p.type) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function DropZone({ title, hint, onFile, busy }: { title: string; hint: string; onFile: (f: File) => void; busy?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
      className={`rounded-xl border border-dashed p-4 transition-colors ${over ? 'border-accent-500 bg-accent-50' : 'border-slate-300 bg-white'}`}>
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="mt-1 text-xs text-slate-600">{hint}</p>
      <Button className="mt-3" size="sm" icon={<Upload size={14} />} disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading' : 'Add file'}</Button>
      <input ref={input} type="file" accept=".xls,.xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </div>
  );
}

export function SalaryVouchersPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const step = (['upload', 'approve', 'download', 'pay'].includes(params.get('step') ?? '') ? params.get('step') : 'upload') as Step;
  const go = (s: Step) => setParams((p) => { p.set('step', s); return p; }, { replace: true });
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : lastMonth()));

  const [ctx, setCtx] = useState<SalaryContext | null>(null);
  const [emps, setEmps] = useState<Employee[]>([]);
  const [advances, setAdvances] = useState<AdvanceRow[]>([]);
  const [leave, setLeave] = useState<Record<string, boolean>>({});
  const [monthSettings, setMonthSettings] = useState<Partial<SalarySettings> | null>(null);
  const [approved, setApproved] = useState(false);
  const [exportedIn, setExportedIn] = useState<{ id: string; at: string } | null>(null);
  const [files, setFiles] = useState<FileRef[]>([]);
  const [exportsDone, setExportsDone] = useState<ExportRef[]>([]);
  const [payLinks, setPayLinks] = useState<Record<string, string>>({});
  const [payBatches, setPayBatches] = useState<PayBatchRef[]>([]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lastSaved = useRef('');

  useEffect(() => { loadSalaryContext().then(setCtx).catch(() => setCtx({ ledgers: [], picks: { pastVouchers: 0 }, settings: null, periods: [] })); }, []);
  const load = useCallback(() => {
    loadSalaryMonth(month).then((d) => {
      setLoadError(null);
      setEmps(d.employees ?? []); setAdvances(d.advances ?? []); setLeave(d.leave ?? {}); setMonthSettings(d.settings);
      setApproved(!!d.approved); setExportedIn(d.exportedIn ?? null); setFiles(d.files ?? []); setExportsDone(d.exports ?? []);
      setSavedAt(d.savedAt || null); setPayLinks(d.payLinks ?? {}); setPayBatches(d.payBatches ?? []);
      lastSaved.current = JSON.stringify([d.employees ?? [], d.advances ?? [], d.leave ?? {}, d.settings, !!d.approved, d.exportedIn ?? null, d.payLinks ?? {}]);
      setLoaded(month);
    }).catch((e: Error) => setLoadError(e.message));
  }, [month]);
  useEffect(load, [load]);

  useEffect(() => {
    if (loaded !== month) return;
    const now = JSON.stringify([emps, advances, leave, monthSettings, approved, exportedIn, payLinks]);
    if (now === lastSaved.current) return;
    const t = setTimeout(() => {
      saveSalaryMonth(month, { employees: emps, advances, leave, settings: monthSettings, approved, exportedIn, payLinks })
        .then((r) => { lastSaved.current = now; setSavedAt(r.savedAt); }).catch((e: Error) => toast(`Not saved: ${e.message}`));
    }, 1200);
    return () => clearTimeout(t);
  }, [emps, advances, leave, monthSettings, approved, exportedIn, payLinks, loaded, month]);

  /** Ledgers: defaults < what past salary Journals used < saved settings < this month's changes. */
  const settings: SalarySettings = useMemo(() => {
    const p = ctx?.picks ?? { pastVouchers: 0 };
    const fromTally: Partial<SalarySettings> = Object.fromEntries(Object.entries({
      expense: p.expense, payable: p.payable, pf: p.pf, esi: p.esi, tds: p.tds, pt: p.pt, advance: p.advance, other: p.other, perEmployee: p.perEmployee,
      onePerEmployee: p.onePerEmployee, voucherType: p.onePerEmployee && p.patterns ? mostUsedType(p.patterns) : undefined,
    }).filter(([, v]) => v !== undefined));
    return { ...DEFAULT_SETTINGS, ...fromTally, ...(ctx?.settings ?? {}), ...(monthSettings ?? {}) } as SalarySettings;
  }, [ctx, monthSettings]);
  const withAdv = useMemo(() => applyAdvances(emps, advances), [emps, advances]);
  const v = useMemo(() => buildSalaryVoucher(withAdv.emps, settings, { ledgers: ctx?.ledgers ?? [], types: ctx?.voucherTypes ?? [], patterns: ctx?.picks.patterns }, leave), [withAdv, settings, ctx, leave]);
  const rowsById = useMemo(() => new Map(v.rows.map((r) => [r.id, r])), [v]);
  const balanced = Math.abs(v.dr - v.cr) < 0.01 && v.included.length > 0;
  const label = monthWords(month);
  const status = exportedIn ? 'exported' : approved ? 'ready' : v.issues.length ? 'check' : 'review';

  const setS = (change: Partial<SalarySettings>) => { setApproved(false); setMonthSettings((cur) => ({ ...(cur ?? {}), ...change })); };
  const addSalary = async (f: File) => {
    setBusy(true);
    try {
      const r = parseSalarySheet(await readRows(f, true), f.name);
      if (r.error || !r.rows.length) { toast(`${f.name}: ${r.error ?? 'No employee rows found.'}`); return; }
      if (emps.length && !(await confirmDialog({ title: 'Replace the salary sheet?', body: `The page has ${emps.length} employees. The new file replaces them. The old file stays stored.`, confirm: 'Replace' }))) return;
      setEmps(r.rows); setApproved(false); setExportedIn(null);
      toast(`${f.name}: ${plural(r.rows.length, 'employee')} read. Columns: ${Object.keys(r.cols).join(', ')}.`);
      keepSalaryFile(month, f, 'salary', r.rows.length).then((ref) => setFiles((c) => [...c, ref])).catch((e: Error) => toast(`The original file was not kept: ${e.message}`));
    } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : 'The file did not read.'}`); } finally { setBusy(false); }
  };
  const addAdvances = async (f: File) => {
    setBusy(true);
    try {
      const r = parseAdvances(await readRows(f));
      if (r.error) { toast(`${f.name}: ${r.error}`); return; }
      setAdvances(r.rows); setApproved(false);
      toast(`${f.name}: ${plural(r.rows.length, 'advance')} read.`);
      keepSalaryFile(month, f, 'advances', r.rows.length).then((ref) => setFiles((c) => [...c, ref])).catch((e: Error) => toast(`The original file was not kept: ${e.message}`));
    } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : 'The file did not read.'}`); } finally { setBusy(false); }
  };
  const approve = () => {
    setApproved(true);
    saveSalarySettings({ ...settings }).catch(() => undefined); // next month starts with these ledgers
    toast('Salary voucher approved. These ledgers are kept for next month.');
    go('download');
  };
  const exportNow = async (withGuide: boolean) => {
    if (!approved || !balanced) return;
    const xml = salaryXml(v, settings, month, label);
    const guide = salaryGuide(v, label, rowsById);
    const i = exportsDone.length + 1;
    const nameOf = (what: 'Tally XML' | 'Check guide') => exportFileName({ prefix: `Salary ${label}`, parties: [], dates: [], count: v.parts?.length || 1, what });
    save(`${nameOf('Tally XML')}.xml`, xml, 'application/xml');
    if (withGuide) await saveGuide(guide, `${nameOf('Check guide')}.xlsx`);
    try {
      const ref = await saveSalaryExport(month, { xml, guide, employees: v.included.length, gross: v.totals.gross, net: v.totals.net });
      setExportsDone((c) => [...c, ref]); setExportedIn({ id: ref.id, at: ref.at });
      toast(`XML ${i} downloaded and kept. Import it once.`);
    } catch (e) { toast(`Downloaded, but not kept: ${e instanceof Error ? e.message : 'save failed'}. Do not import it twice.`); }
  };
  /** Tally made every Journal (Send to Tally): keep the same record as a download. A part send keeps no record: the server
   *  skips the employees Tally already has when it is sent again. */
  const recordSent = async (keys: string[]) => {
    const all = salarySendItems(v, settings, month, label);
    if (keys.length < all.length) return;
    try {
      const ref = await saveSalaryExport(month, { xml: salaryXml(v, settings, month, label), guide: salaryGuide(v, label, rowsById), employees: v.included.length, gross: v.totals.gross, net: v.totals.net });
      setExportsDone((c) => [...c, ref]); setExportedIn({ id: ref.id, at: ref.at });
    } catch (e) { toast(`Sent to Tally, but the record was not kept: ${e instanceof Error ? e.message : 'save failed'}.`); }
  };
  const putBack = async () => {
    if (!(await confirmDialog({ title: 'Make a new XML?', body: 'Do this only if the old XML was not imported into Tally. Else the salary is booked twice.', confirm: 'Make a new XML' }))) return;
    setExportedIn(null);
  };
  const openFile = async (f: FileRef) => {
    try { const x = await getSalaryFile(month, f.id); save(x.name, Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0)), x.mime || 'application/octet-stream'); }
    catch (e) { toast(e instanceof Error ? e.message : 'The file did not download.'); }
  };
  const pastDownload = async (r: ExportRef, what: 'xml' | 'guide', i: number) => {
    try {
      const x = await getSalaryExport(month, r.id);
      const name = exportFileName({ prefix: `Salary ${label} ${i}`, parties: [], dates: [], count: r.employees || 1, what: what === 'xml' ? 'Tally XML' : 'Check guide', at: new Date(r.at) });
      if (what === 'xml') save(`${name}.xml`, x.xml, 'application/xml');
      else await saveGuide(x.guide, `${name}.xlsx`);
    } catch (e) { toast(e instanceof Error ? e.message : 'The file did not download.'); }
  };

  const depts = [...new Set(v.included.map((e) => e.dept).filter(Boolean))];
  const primary = step === 'upload'
    ? <Button variant="primary" icon={<ArrowRight size={16} />} disabled={!emps.length} onClick={() => go('approve')}>Next: Approve</Button>
    : step === 'approve'
      ? <Button variant="primary" icon={<Check size={16} />} disabled={!balanced || approved || !!exportedIn} onClick={approve}>{approved ? 'Approved' : 'Approve voucher'}</Button>
      : step === 'download'
        ? <Button variant="primary" icon={<Download size={16} />} disabled={!approved || !balanced || !!exportedIn} onClick={() => void exportNow(true)}>Download XML and guide</Button>
        : null;
  const pill = exportedIn ? <StatusPill toneName="neutral" dot>In XML · {label}</StatusPill>
    : approved ? <StatusPill toneName="positive" dot>Approved · {label}</StatusPill>
      : <StatusPill toneName={v.issues.length && emps.length ? 'warning' : 'info'} dot>{label}{savedAt ? ` · Saved ${stamp(savedAt)}` : ''}</StatusPill>;
  const field = (k: 'expense' | 'payable' | 'pf' | 'esi' | 'tds' | 'pt' | 'advance' | 'other', l: string) => (
    <label className="block">
      <span className="text-xs text-slate-600">{l}</span>
      <input list="sv-ledgers" className={FIELD} defaultValue={settings[k]} key={`${k}-${settings[k]}`} disabled={!!exportedIn}
        onBlur={(e) => { const x = e.target.value.trim(); if (x && x !== settings[k]) setS({ [k]: x }); }} />
    </label>
  );

  return (
    <>
      <PageHeader
        title="Salary vouchers"
        status={pill}
        description="Upload the salary sheet. Approve the salary voucher. Download the Tally XML. Make the ICICI payee and salary payment files."
        help={<ul className="list-disc space-y-1 pl-4">
          <li>One Journal for the month, dated the last day: Dr salary expense, Cr PF, ESI, TDS, professional tax, advances and net pay.</li>
          <li>Employer PF and ESI, and the JVs for Jitin & Co. and Saurabh, are a separate task. They are not in this voucher.</li>
          <li>Directors and off-roll staff are left out. Edit the leave-out list in step 2.</li>
          <li>The ledgers come from past salary Journals in the stored Tally books ({ctx?.picks.pastVouchers ?? 0} found).</li>
          <li>Every uploaded file and every XML is kept.</li>
        </ul>}
        actions={<>
          <label className="sr-only" htmlFor="sv-month">Month</label>
          <input id="sv-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          {primary}
        </>}
        tabs={BOOK_TABS}
        tab="salary"
        onTab={(id) => nav(bookHref(id))}
      />
      <PageBody>
        <div className="mb-4">
          <SegmentedControl aria-label="Step" value={step} onChange={(s: Step) => go(s)} options={[
            { id: 'upload', label: `1. Upload · ${emps.length}` },
            { id: 'approve', label: `2. Approve${v.issues.length && emps.length ? ` · ${v.issues.length}` : ''}` },
            { id: 'download', label: '3. Download' },
            { id: 'pay', label: '4. Pay' },
          ]} />
        </div>
        {loadError ? <ErrorBox onRetry={load}>The saved work for {label} did not load. {loadError}</ErrorBox>
          : loaded !== month ? <Loading label={`Opening ${label}`} />
            : <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiTile label="Employees" value={v.included.length} sub={`${v.leftOut.length} left out`} />
                <KpiTile label="Gross salary" value={inrShort(v.totals.gross)} sub={`Net ${inrShort(v.totals.net)}`} />
                <KpiTile label="Deductions" value={inrShort(v.totals.pf + v.totals.esi + v.totals.tds + v.totals.pt + v.totals.advance + v.totals.other)} sub={`PF ${inrShort(v.totals.pf)} · ESI ${inrShort(v.totals.esi)} · TDS ${inrShort(v.totals.tds)}`} />
                <KpiTile label="Voucher" value={status === 'exported' ? 'In XML' : status === 'ready' ? 'Approved' : status === 'check' ? 'Check' : 'To approve'} tone={status === 'check' && emps.length ? 'warning' : 'default'} sub={balanced ? 'Debit = credit' : 'Debit and credit differ'} />
              </div>

              {step === 'upload' && (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <DropZone title="Salary sheet" hint="Excel or CSV. Name, gross, PF, ESI, TDS, advance and net pay columns are found by their words." onFile={(f) => void addSalary(f)} busy={busy} />
                    <DropZone title="Advances (optional)" hint="Employee and the amount to recover this month. Used when the salary sheet shows no advance." onFile={(f) => void addAdvances(f)} busy={busy} />
                    <Panel title="Files kept" count={files.length}>
                      {files.length ? <ul className="space-y-1">{files.map((f) => (
                        <li key={f.id} className="flex items-center gap-2 text-sm">
                          <span className="min-w-0 flex-1 truncate text-slate-800">{f.name}<span className="block text-xs text-slate-500">{f.kind === 'salary' ? 'Salary sheet' : 'Advances'} · {plural(f.rows, 'row')} · {stamp(f.at)}</span></span>
                          <Button size="sm" variant="text" onClick={() => void openFile(f)}>Original</Button>
                        </li>))}</ul> : <p className="text-sm text-slate-600">No file yet.</p>}
                    </Panel>
                  </div>
                  {withAdv.unmatched.length > 0 && <p className="text-sm text-amber-800">{plural(withAdv.unmatched.length, 'advance')} match no employee: {withAdv.unmatched.map((a) => a.name).join(', ')}.</p>}
                  <Panel title="Employees" count={emps.length} flush action={<InfoTip label="Leave out">Untick an employee to leave them out of the voucher (directors, off-roll staff).</InfoTip>}>
                    {emps.length ? (
                      <DataTable label="Employees" rows={withAdv.emps} rowKey={(e) => e.id} limit={15} minWidth={900}
                        columns={[
                          { key: 'in', label: 'In', cell: (e) => <input type="checkbox" aria-label={`${e.name} in the voucher`} className="h-4 w-4 accent-accent-600" checked={!rowsById.get(e.id)?.left}
                            disabled={!!exportedIn} onChange={(x) => { setApproved(false); setLeave((c) => ({ ...c, [e.id]: !x.target.checked })); }} /> },
                          { key: 'name', label: 'Employee', main: true, cell: (e) => <span><span className="block text-slate-900">{e.name}</span><span className="text-xs text-slate-500">{[e.code, e.dept].filter(Boolean).join(' · ')}</span></span> },
                          { key: 'gross', label: 'Gross (₹)', num: true, cell: (e) => inrExact(e.gross) },
                          { key: 'pf', label: 'PF', num: true, wideOnly: true, cell: (e) => inrExact(e.pf) },
                          { key: 'esi', label: 'ESI', num: true, wideOnly: true, cell: (e) => inrExact(e.esi) },
                          { key: 'tds', label: 'TDS', num: true, wideOnly: true, cell: (e) => inrExact(e.tds) },
                          { key: 'adv', label: 'Advance', num: true, wideOnly: true, cell: (e) => inrExact(e.advance) },
                          { key: 'net', label: 'Net (₹)', num: true, emph: true, cell: (e) => inrExact(e.net) },
                          { key: 'st', label: 'Status', cell: (e) => { const r = rowsById.get(e.id); return r?.left ? <StatusPill size="sm" dot title={r.why}>Left out</StatusPill> : r?.issues.length ? <StatusPill size="sm" toneName="warning" dot title={r.issues.join(' ')}>Check</StatusPill> : <StatusPill size="sm" toneName="positive" dot>OK</StatusPill>; } },
                        ]}
                        total={{ name: `In the voucher: ${v.included.length}`, gross: inrExact(v.totals.gross), net: inrExact(v.totals.net) }} />
                    ) : <div className="p-4"><Empty title="No salary sheet yet" hint="Add the month's salary sheet. Add the advances if the sheet has no advance column." /></div>}
                  </Panel>
                </div>
              )}

              {step === 'approve' && (
                <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-5">
                  <Panel className="lg:col-span-2" title="Ledgers" action={<InfoTip label="Where they come from">From past salary Journals in Tally. Changes are kept for next month when you approve.</InfoTip>}>
                    <div className="grid grid-cols-1 gap-3">
                      <label className="block"><span className="text-xs text-slate-600">Voucher type (from Tally)</span>
                        <select className={FIELD} value={settings.voucherType} disabled={!!exportedIn} onChange={(e) => setS({ voucherType: e.target.value })}>
                          {[...new Set([...(ctx?.voucherTypes ?? []), settings.voucherType])].map((t) => <option key={t} value={t}>{t}{ctx?.voucherTypes?.length && !ctx.voucherTypes.includes(t) ? ' (not in Tally)' : ''}</option>)}
                        </select></label>
                      {field('expense', 'Salary expense (Dr)')}
                      {depts.length > 1 && <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                        <p className="text-xs text-slate-600">Department ledgers (empty = salary expense above)</p>
                        {depts.map((d) => <label key={d} className="block"><span className="text-xs text-slate-600">{d}</span>
                          <input list="sv-ledgers" className={FIELD} defaultValue={settings.byDept[d] ?? ''} key={`d-${d}-${settings.byDept[d]}`} disabled={!!exportedIn}
                            onBlur={(e) => { const x = e.target.value.trim(); if (x !== (settings.byDept[d] ?? '')) setS({ byDept: { ...settings.byDept, [d]: x } }); }} /></label>)}
                      </div>}
                      <label className="flex items-center gap-2 text-sm text-slate-800">
                        <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={!!settings.onePerEmployee} disabled={!!exportedIn} onChange={(e) => setS({ onePerEmployee: e.target.checked })} />
                        One Journal per employee (as the books do it)
                      </label>
                      <label className="flex items-center gap-2 text-sm text-slate-800">
                        <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={settings.perEmployee} disabled={!!exportedIn} onChange={(e) => setS({ perEmployee: e.target.checked })} />
                        Net pay to each employee's own ledger
                      </label>
                      {!settings.perEmployee && field('payable', 'Salary payable (Cr)')}
                      {field('pf', 'Employee PF payable (Cr)')}
                      {field('esi', 'Employee ESI payable (Cr)')}
                      {field('tds', 'TDS on salary 192 (Cr)')}
                      {field('pt', 'Professional tax (Cr)')}
                      {field('advance', 'Staff advance (Cr)')}
                      {field('other', 'Other deductions (Cr)')}
                      <label className="block"><span className="text-xs text-slate-600">Leave out (names or codes, one a line)</span>
                        <textarea rows={3} className={`${FIELD} py-1`} defaultValue={settings.leaveOut.join('\n')} key={`lo-${settings.leaveOut.join('|')}`} disabled={!!exportedIn}
                          onBlur={(e) => { const x = e.target.value.split('\n').map((t) => t.trim()).filter(Boolean); if (x.join('|') !== settings.leaveOut.join('|')) setS({ leaveOut: x }); }} /></label>
                    </div>
                    <datalist id="sv-ledgers">{(ctx?.ledgers ?? []).map((n) => <option key={n} value={n} />)}</datalist>
                  </Panel>
                  <div className="space-y-4 lg:col-span-3">
                    {v.toCreate.length > 0 && <Panel title="Ledgers to create in Tally" count={v.toCreate.length}
                      action={<InfoTip label="Why">The tool never makes a ledger or a voucher type. Create these in TallyPrime, then select Pull Tally now on Tally health. Or pick a ledger Tally has.</InfoTip>}>
                      <ul className="space-y-1 text-sm">{v.toCreate.map((l) => <li key={l} className="font-medium text-slate-900">{l}</li>)}</ul>
                    </Panel>}
                    {v.issues.length > 0 && <Panel title="Check these" count={v.issues.length}>
                      <ol className="space-y-2">{v.issues.map((t, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{t}</li>)}</ol>
                    </Panel>}
                    {v.parts && <Panel title={`${v.parts.length} Journals, one per employee`} flush>
                      <DataTable label="Journals per employee" rows={v.parts} rowKey={(p) => p.employee.id} limit={8}
                        columns={[
                          { key: 'who', label: 'Employee ledger', main: true, cell: (p) => <span>
                            <input list="sv-ledgers" aria-label={`Tally ledger for ${p.employee.name}`} className={FIELD} defaultValue={p.ledger} key={`lf-${p.employee.id}-${p.ledger}`} disabled={!!exportedIn}
                              onBlur={(e) => { const x = e.target.value.trim(); if (x && x !== p.ledger) setS({ ledgerFor: { ...(settings.ledgerFor ?? {}), [nameKey(p.employee.name)]: x } }); }} />
                            <span className="text-xs text-slate-500">{p.employee.name} · {p.type}{p.from ? ` · ${p.from}` : ' · new: settings'}</span></span> },
                          { key: 'g', label: 'Gross (₹)', num: true, cell: (p) => inrExact(p.employee.gross) },
                          { key: 'c', label: 'To employee (₹)', num: true, cell: (p) => inrExact(p.lines.find((l) => l.ledger === p.ledger)?.amount ?? 0) },
                          { key: 'n', label: 'Pay (₹)', num: true, cell: (p) => inrExact(p.employee.net) },
                        ]} />
                    </Panel>}
                    <Panel title={`${v.parts ? 'Sum of the Journals' : settings.voucherType} · ${label} (last day)`} action={<StatusPill size="sm" toneName={balanced ? 'positive' : 'warning'} dot>{balanced ? 'Debit = credit' : 'Not balanced'}</StatusPill>} flush>
                      <DataTable label="Salary voucher" rows={v.lines.map((l, i) => ({ ...l, i }))} rowKey={(l) => String(l.i)} limit={30} empty="Upload the salary sheet first."
                        columns={[
                          { key: 'side', label: '', cell: (l) => <span className="text-xs font-semibold text-slate-600">{l.side}</span> },
                          { key: 'ledger', label: 'Ledger', main: true, cell: (l) => <span><span className="block text-slate-900">{l.ledger}</span><span className="text-xs text-slate-500">{l.what}</span></span> },
                          { key: 'dr', label: 'Debit (₹)', num: true, cell: (l) => (l.side === 'Dr' ? inrExact(l.amount) : '') },
                          { key: 'cr', label: 'Credit (₹)', num: true, cell: (l) => (l.side === 'Cr' ? inrExact(l.amount) : '') },
                        ]}
                        total={{ ledger: 'Total', dr: inrExact(v.dr), cr: inrExact(v.cr) }} />
                    </Panel>
                    {approved && !exportedIn && <Button onClick={() => setApproved(false)}>Remove approval</Button>}
                  </div>
                </div>
              )}

              {step === 'pay' && (
                <SalaryPayPanel month={month} label={label} employees={v.included} approved={approved}
                  links={payLinks} onLinks={setPayLinks} batches={payBatches} onBatch={(b) => setPayBatches((c) => [...c, b])} />
              )}

              {step === 'download' && (
                <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <Panel title="Download">
                    {exportedIn
                      ? <><p className="text-sm text-slate-800">In the XML downloaded on {stamp(exportedIn.at)}. Import it once.</p><Button className="mt-3" size="sm" onClick={() => void putBack()}>Make a new XML</Button></>
                      : !approved ? <p className="text-sm text-slate-600">Approve the voucher in step 2 first.</p>
                        : <div className="flex flex-wrap gap-2">
                          <Button variant="primary" icon={<Download size={16} />} disabled={!balanced} onClick={() => void exportNow(true)}>XML and guide</Button>
                          <Button icon={<Download size={16} />} disabled={!balanced} onClick={() => void exportNow(false)}>XML only</Button>
                          <SendToTally tool="salary" month={month} items={approved && balanced ? salarySendItems(v, settings, month, label) : []} onCreated={recordSent} />
                        </div>}
                    <Button className="mt-3" size="sm" variant="text" disabled={!emps.length} onClick={() => void saveGuide(salaryGuide(v, label, rowsById), `Salary check guide ${label}.xlsx`)}>Guide only</Button>
                  </Panel>
                  <Panel title="XML files downloaded" count={exportsDone.length}>
                    {exportsDone.length ? <ul className="divide-y divide-slate-200">{exportsDone.map((r, i) => (
                      <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                        <span className="min-w-0"><span className="block font-medium text-slate-900">XML {i + 1} · {stamp(r.at)}</span>
                          <span className="text-xs text-slate-600">{plural(r.employees, 'employee')} · gross {inrShort(r.gross)}{r.by ? ` · ${r.by}` : ''}</span></span>
                        <span className="flex shrink-0 gap-1">
                          <Button size="sm" variant="text" onClick={() => void pastDownload(r, 'xml', i + 1)}>XML</Button>
                          <Button size="sm" variant="text" onClick={() => void pastDownload(r, 'guide', i + 1)}>Guide</Button>
                        </span>
                      </li>))}</ul> : <p className="text-sm text-slate-600">No XML downloaded for {label} yet.</p>}
                  </Panel>
                  <Panel title="Not in this voucher">
                    <ol className="space-y-2 text-sm text-slate-800">
                      <li className="flex gap-2"><StepNo n={1} />Employer PF and ESI share: book it on the task "Employer PF and ESI, and the Jitin and Saurabh JVs".</li>
                      <li className="flex gap-2"><StepNo n={2} />Payments to Jitin & Co. and Saurabh: pass the JVs against the challans on the same task.</li>
                      <li className="flex gap-2"><StepNo n={3} />Directors and off-roll staff: {plural(v.leftOut.length, 'employee')} left out this month.</li>
                    </ol>
                  </Panel>
                </div>
              )}
            </>}
      </PageBody>
    </>
  );
}

export default SalaryVouchersPage;
