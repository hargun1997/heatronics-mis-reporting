// One employee: details, job and pay, documents, letters and exit (Employees page, founder 5 Dec 2026).
// The record saves with the footer button; documents save on upload (the server owns the document list).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileUp, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { Drawer } from '../../components/ui/overlays';
import { Button } from '../../components/ui/Button';
import { StatusPill } from '../../components/ui/StatusPill';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { InfoTip, StepNo } from '../../components/ui/states';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { inrExact } from '../../utils/money';
import { printHtml, saveBase64 } from '../../utils/printHtml';
import {
  advanceBalance, advanceDeduction, checkEmployee, DOCS, EXIT_DOCS, fullAndFinal, grossRate, GRADES, missingDocs, NO_DUES, noticeEnd, payRow, requiredDocs, serviceYears,
  STATUS_LABEL, summarise, TYPE_LABEL, type Advance, type DocKind, type Employee, type EmpType, type ExitInfo, type PayRules,
} from '../../data/hrms/model';
import { letterHtml, letterPack, lettersFor, type Lang, type LetterStage } from '../../data/hrms/letters';
import { getDoc, loadAttendance, savePerson, unlinkDoc, uploadDoc, type HrSettings } from '../../data/hrms/api';

type Part = 'details' | 'job' | 'docs' | 'letters' | 'exit';
const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm disabled:bg-slate-50';
const today = () => new Date().toISOString().slice(0, 10);

function F({ label, children, wide, tip }: { label: string; children: React.ReactNode; wide?: boolean; tip?: string }) {
  return (
    <label className={`block ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="flex items-center gap-1 text-xs text-slate-600">{label}{tip && <InfoTip label={label}>{tip}</InfoTip>}</span>
      {children}
    </label>
  );
}

interface Props {
  open: boolean;
  employee: Employee | null;
  all: Employee[];
  advances: Advance[];
  settings: HrSettings;
  rules: PayRules;
  onClose: () => void;
  onSaved: (e: Employee) => void;
  onRemove: (e: Employee) => void;
}

export function EmployeeDrawer({ open, employee, all, advances, settings, rules, onClose, onSaved, onRemove }: Props) {
  const [d, setD] = useState<Employee | null>(employee);
  const [part, setPart] = useState<Part>('details');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [lang, setLang] = useState<Lang>('en');
  const [letterDate, setLetterDate] = useState(today());
  const [lastPayAtt, setLastPayAtt] = useState<{ month: string; marks?: string[]; minutes?: number[] } | null>(null);
  const kindRef = useRef<DocKind>('aadhaar');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setD(employee); setPart('details'); setTried(false); }, [employee]);
  const saved = useMemo(() => all.find((x) => x.id === d?.id) ?? null, [all, d?.id]);
  const dirty = !!d && JSON.stringify({ ...d, docs: [], updatedAt: '' }) !== JSON.stringify({ ...(saved ?? employee ?? d), docs: [], updatedAt: '' });

  const lastDay = d?.exit?.lastDay;
  useEffect(() => {
    if (!lastDay || !d) { setLastPayAtt(null); return; }
    const m = lastDay.slice(0, 7);
    loadAttendance(m).then((a) => setLastPayAtt({ month: m, marks: a.marks[d.id], minutes: a.minutes[d.id] })).catch(() => setLastPayAtt(null));
  }, [lastDay, d?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return null;
  const set = (p: Partial<Employee>) => setD((c) => (c ? { ...c, ...p } : c));
  const setExit = (p: Partial<ExitInfo>) => setD((c) => (c ? { ...c, exit: { reason: 'resigned', noticeOn: today(), lastDay: noticeEnd(today(), c.noticeDays), remarks: '', elBalance: 0, bonusDue: 0, otherDue: 0, otherNote: '', ...(c.exit ?? {}), ...p } } : c));
  const issues = checkEmployee(d, all);
  const missing = missingDocs({ ...d, docs: saved?.docs ?? d.docs });
  const docs = saved?.docs ?? d.docs;

  const save = async (patch?: Partial<Employee>): Promise<Employee | null> => {
    const rec = { ...d, ...(patch ?? {}), docs, updatedAt: new Date().toISOString() };
    setTried(true);
    if (!rec.name.trim()) { toast('Write the name first.'); return null; }
    setBusy(true);
    try {
      const r = await savePerson(rec);
      setD(r.employee); onSaved(r.employee); toast(`${rec.name}: saved.`);
      return r.employee;
    } catch (e) { toast(`Not saved: ${e instanceof Error ? e.message : 'error'}`); return null; } finally { setBusy(false); }
  };

  const pickFile = (k: DocKind) => { kindRef.current = k; fileRef.current?.click(); };
  const onFile = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) { toast('The file is larger than 10 MB. Use a smaller scan.'); return; }
    let rec: Employee | null = saved;
    if (!rec || dirty) rec = await save();
    if (!rec) return;
    setBusy(true);
    try {
      const ref = await uploadDoc(rec.id, kindRef.current, f);
      const next = { ...rec, docs: [...rec.docs, ref] };
      setD((c) => (c ? { ...c, docs: next.docs } : c)); onSaved(next);
      toast(`${f.name}: kept.`);
    } catch (e) { toast(`Not kept: ${e instanceof Error ? e.message : 'error'}`); } finally { setBusy(false); }
  };
  const openDoc = async (id: string) => {
    try { const x = await getDoc(d.id, id); saveBase64(x.name, x.data, x.mime ?? ''); } catch (e) { toast(e instanceof Error ? e.message : 'Not downloaded.'); }
  };
  const unlink = async (id: string, name: string) => {
    if (!(await confirmDialog({ title: 'Remove this document?', body: `${name} goes off this employee. The stored file is kept.`, confirm: 'Remove' }))) return;
    try { await unlinkDoc(d.id, id); const next = { ...d, docs: docs.filter((x) => x.id !== id) }; setD(next); onSaved(next); } catch (e) { toast(e instanceof Error ? e.message : 'Not removed.'); }
  };

  const lastPay = lastPayAtt && d.exit?.lastDay ? payRow(d, lastPayAtt.month, summarise(lastPayAtt.marks as never, lastPayAtt.minutes), advanceDeduction(advances, d.id, lastPayAtt.month), {}, rules) : null;
  const fnf = d.exit ? fullAndFinal(d, lastPay, advances) : null;
  const opts = { date: letterDate, signatory: settings.signatory, signTitle: settings.signTitle, fnf, rules };
  const print = (ids: string[]) => {
    if (dirty) toast('The letter uses the saved record. Save your changes first for them to show.');
    const rec = saved ?? d;
    const ok = printHtml(ids.length === 1 ? letterHtml(ids[0], lang, rec, opts) : letterPack(ids, lang, rec, opts));
    if (!ok) toast('The browser blocked the new tab. Allow pop-ups for this site.');
  };
  const stageLetters = (s: LetterStage) => lettersFor(d, s);

  const statusPill = <StatusPill size="sm" dot toneName={d.status === 'active' ? 'positive' : d.status === 'left' ? 'neutral' : d.status === 'notice' ? 'warning' : 'info'}>{STATUS_LABEL[d.status]}</StatusPill>;
  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-slate-600">{!saved && !tried ? 'Fill the details, then add the employee' : issues.length ? `${issues.length} to check` : 'Record complete'}{missing.length ? ` · ${missing.length} documents missing` : ''}</span>
      <div className="flex gap-2">
        {d.status === 'joining' && saved && !docs.length && <Button variant="text" icon={<Trash2 size={16} />} disabled={busy} onClick={() => onRemove(saved)}>Remove</Button>}
        {d.status === 'joining' && saved && <Button icon={<Check size={16} />} disabled={busy} onClick={async () => {
          if (missing.length && !(await confirmDialog({ title: 'Mark active with documents missing?', body: `Missing: ${missing.length}. Collect them in the first week.`, confirm: 'Mark active' }))) return;
          void save({ status: 'active' });
        }}>Mark active</Button>}
        <Button variant="primary" icon={<Save size={16} />} disabled={busy || (!dirty && !!saved)} onClick={() => void save()}>{saved ? 'Save' : 'Add employee'}</Button>
      </div>
    </div>
  );

  const typeOpt: EmpType[] = ['onroll', 'offroll', 'contractor'];
  return (
    <Drawer open={open} onClose={onClose} width={680} title={d.name || 'New employee'} subtitle={`${d.code} · ${TYPE_LABEL[d.type]}${d.designation ? ` · ${d.designation}` : ''}`} badges={statusPill} footer={footer}>
      <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} />
      <div className="px-5 py-4">
      <div className="mb-4 overflow-x-auto">
        <SegmentedControl aria-label="Part" size="sm" value={part} onChange={(p: Part) => setPart(p)} options={[
          { id: 'details', label: 'Details' }, { id: 'job', label: 'Job and pay' }, { id: 'docs', label: `Documents${missing.length ? ` · ${missing.length}` : ''}` },
          { id: 'letters', label: 'Letters' }, { id: 'exit', label: 'Exit' },
        ]} />
      </div>

      {issues.length > 0 && (saved || tried) && part !== 'letters' && (
        <ol className="mb-4 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{issues.map((t, i) => <li key={i} className="flex gap-2"><StepNo n={i + 1} />{t}</li>)}</ol>
      )}

      {part === 'details' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <F label="Type">
            <select className={FIELD} value={d.type} onChange={(e) => { const t = e.target.value as EmpType; set({ type: t, pfOn: t === 'onroll' ? d.pfOn : false, esiOn: t === 'onroll' ? d.esiOn : false, contractor: t === 'contractor' ? d.contractor || 'Samarth Man Power' : '' }); }}>
              {typeOpt.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
          </F>
          <F label="Employee code (EC)"><input className={FIELD} value={d.code} onChange={(e) => set({ code: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></F>
          <F label="Name (as on the Aadhaar card)" wide><input className={FIELD} value={d.name} onChange={(e) => set({ name: e.target.value })} /></F>
          <F label="Relation">
            <select className={FIELD} value={d.relation} onChange={(e) => set({ relation: e.target.value as Employee['relation'] })}><option>S/o</option><option>D/o</option><option>W/o</option></select>
          </F>
          <F label="Father's or husband's name"><input className={FIELD} value={d.relative} onChange={(e) => set({ relative: e.target.value })} /></F>
          <F label="Gender"><select className={FIELD} value={d.gender} onChange={(e) => set({ gender: e.target.value as Employee['gender'] })}><option value="">Select</option><option>Male</option><option>Female</option><option>Other</option></select></F>
          <F label="Date of birth"><input type="date" className={FIELD} value={d.dob} onChange={(e) => set({ dob: e.target.value })} /></F>
          <F label="Marital status"><select className={FIELD} value={d.marital} onChange={(e) => set({ marital: e.target.value as Employee['marital'] })}><option value="">Select</option><option>Married</option><option>Unmarried</option></select></F>
          <F label="Blood group"><input className={FIELD} value={d.bloodGroup} onChange={(e) => set({ bloodGroup: e.target.value.toUpperCase().slice(0, 4) })} /></F>
          <F label="Mobile"><input inputMode="tel" className={FIELD} value={d.phone} onChange={(e) => set({ phone: e.target.value.replace(/[^\d+ ]/g, '').slice(0, 15) })} /></F>
          <F label="Email"><input type="email" className={FIELD} value={d.email} onChange={(e) => set({ email: e.target.value })} /></F>
          <F label="Emergency contact name"><input className={FIELD} value={d.emergencyName} onChange={(e) => set({ emergencyName: e.target.value })} /></F>
          <F label="Emergency contact mobile"><input inputMode="tel" className={FIELD} value={d.emergencyPhone} onChange={(e) => set({ emergencyPhone: e.target.value.replace(/[^\d+ ]/g, '').slice(0, 15) })} /></F>
          <F label="Present address" wide><textarea rows={2} className={`${FIELD} py-1`} value={d.presentAddress} onChange={(e) => set({ presentAddress: e.target.value })} /></F>
          <F label="Permanent address" wide><textarea rows={2} className={`${FIELD} py-1`} value={d.permanentAddress} onChange={(e) => set({ permanentAddress: e.target.value })} />
            <Button size="sm" variant="text" onClick={() => set({ permanentAddress: d.presentAddress })}>Same as present</Button></F>
          <F label="Aadhaar: last 4 digits only" tip="The full number is not kept. Upload the card in Documents."><input inputMode="numeric" className={FIELD} value={d.aadhaarLast4} onChange={(e) => set({ aadhaarLast4: e.target.value.replace(/\D/g, '').slice(-4) })} /></F>
          <F label="PAN"><input className={FIELD} value={d.pan} onChange={(e) => set({ pan: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })} /></F>
          <F label="PF UAN"><input className={FIELD} value={d.uan} onChange={(e) => set({ uan: e.target.value.replace(/\D/g, '').slice(0, 12) })} /></F>
          <F label="ESIC IP number"><input className={FIELD} value={d.esicNo} onChange={(e) => set({ esicNo: e.target.value.replace(/\D/g, '').slice(0, 17) })} /></F>
          <F label="Bank name"><input className={FIELD} value={d.bankName} onChange={(e) => set({ bankName: e.target.value })} /></F>
          <F label="Account number"><input inputMode="numeric" className={FIELD} value={d.account} onChange={(e) => set({ account: e.target.value.replace(/[^\dA-Za-z]/g, '').slice(0, 20) })} /></F>
          <F label="IFSC"><input className={FIELD} value={d.ifsc} onChange={(e) => set({ ifsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })} /></F>
          <F label="Languages known"><input className={FIELD} value={d.languages} onChange={(e) => set({ languages: e.target.value })} /></F>

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-900">Nominees</p>
              <Button size="sm" icon={<Plus size={14} />} onClick={() => set({ nominees: [...d.nominees, { name: '', relation: '', dob: '', share: d.nominees.length ? 0 : 100, address: '' }] })}>Add nominee</Button></div>
            {d.nominees.map((n, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <input aria-label="Nominee name" placeholder="Name" className={FIELD} value={n.name} onChange={(e) => set({ nominees: d.nominees.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input aria-label="Relation" placeholder="Relation" className={FIELD} value={n.relation} onChange={(e) => set({ nominees: d.nominees.map((x, j) => (j === i ? { ...x, relation: e.target.value } : x)) })} />
                <input aria-label="Nominee date of birth" type="date" className={FIELD} value={n.dob} onChange={(e) => set({ nominees: d.nominees.map((x, j) => (j === i ? { ...x, dob: e.target.value } : x)) })} />
                <input aria-label="Share in percent" type="number" placeholder="Share %" className={FIELD} value={n.share} onChange={(e) => set({ nominees: d.nominees.map((x, j) => (j === i ? { ...x, share: Number(e.target.value) } : x)) })} />
                <Button size="sm" variant="text" icon={<Trash2 size={14} />} onClick={() => set({ nominees: d.nominees.filter((_, j) => j !== i) })}>Remove</Button>
              </div>))}
          </div>
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-900">Education</p>
              <Button size="sm" icon={<Plus size={14} />} onClick={() => set({ education: [...d.education, { exam: '', board: '', year: '', marks: '' }] })}>Add</Button></div>
            {d.education.map((x, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {(['exam', 'board', 'year', 'marks'] as const).map((k) => <input key={k} aria-label={k} placeholder={{ exam: 'Exam (10th, 12th, ITI)', board: 'Board', year: 'Year', marks: 'Marks' }[k]} className={FIELD} value={x[k]}
                  onChange={(e) => set({ education: d.education.map((y, j) => (j === i ? { ...y, [k]: e.target.value } : y)) })} />)}
                <Button size="sm" variant="text" icon={<Trash2 size={14} />} onClick={() => set({ education: d.education.filter((_, j) => j !== i) })}>Remove</Button>
              </div>))}
          </div>
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-900">Past jobs</p>
              <Button size="sm" icon={<Plus size={14} />} onClick={() => set({ prevJobs: [...d.prevJobs, { employer: '', post: '', from: '', to: '', salary: '', reason: '' }] })}>Add</Button></div>
            {d.prevJobs.map((x, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(['employer', 'post', 'from', 'to', 'salary', 'reason'] as const).map((k) => <input key={k} aria-label={k} placeholder={{ employer: 'Company', post: 'Post', from: 'From', to: 'To', salary: 'Salary', reason: 'Reason for leaving' }[k]} className={FIELD} value={x[k]}
                  onChange={(e) => set({ prevJobs: d.prevJobs.map((y, j) => (j === i ? { ...y, [k]: e.target.value } : y)) })} />)}
                <Button size="sm" variant="text" icon={<Trash2 size={14} />} onClick={() => set({ prevJobs: d.prevJobs.filter((_, j) => j !== i) })}>Remove</Button>
              </div>))}
          </div>
        </div>
      )}

      {part === 'job' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <F label="Designation"><input className={FIELD} value={d.designation} onChange={(e) => set({ designation: e.target.value })} /></F>
          <F label="Grade"><select className={FIELD} value={d.grade} onChange={(e) => set({ grade: e.target.value })}><option value="">Select</option>{GRADES.map((g) => <option key={g}>{g}</option>)}</select></F>
          <F label="Department"><input className={FIELD} list="hr-depts" value={d.department} onChange={(e) => set({ department: e.target.value })} />
            <datalist id="hr-depts">{['Production', 'Stitching', 'Electronics', 'Quality', 'Stores', 'Dispatch', 'Accounts', 'Customer care', 'Office'].map((x) => <option key={x} value={x} />)}</datalist></F>
          <F label="Site (decides the Tally salary ledger)"><select className={FIELD} value={d.site} onChange={(e) => set({ site: e.target.value as Employee['site'] })}><option value="factory">Factory (Manufacturing Wages)</option><option value="office">Office (Salary and Wages)</option></select></F>
          <F label="Date of joining"><input type="date" className={FIELD} value={d.doj} onChange={(e) => set({ doj: e.target.value })} /></F>
          <F label="Reports to"><input className={FIELD} value={d.reportsTo} onChange={(e) => set({ reportsTo: e.target.value })} /></F>
          {d.type === 'contractor' && <F label="Contractor firm" wide><input className={FIELD} value={d.contractor} onChange={(e) => set({ contractor: e.target.value })} /></F>}
          <F label="Probation (months)"><input type="number" min={0} max={12} className={FIELD} value={d.probationMonths} onChange={(e) => set({ probationMonths: Number(e.target.value) || 0 })} /></F>
          <F label="Notice period (days)"><input type="number" min={0} max={120} className={FIELD} value={d.noticeDays} onChange={(e) => set({ noticeDays: Number(e.target.value) || 0 })} /></F>
          <F label="Confirmed on"><input type="date" className={FIELD} value={d.confirmedOn ?? ''} onChange={(e) => set({ confirmedOn: e.target.value || undefined })} /></F>
          <F label="Tally ledger (optional)" tip="The employee's own ledger in Tally. Empty = Salary vouchers finds it by the name."><input className={FIELD} value={d.tallyLedger} onChange={(e) => set({ tallyLedger: e.target.value })} /></F>
          <div className="sm:col-span-2 mt-2 text-sm font-semibold text-slate-900">Monthly salary rate (₹)</div>
          <F label="Basic"><input type="number" min={0} className={FIELD} value={d.basic || ''} onChange={(e) => set({ basic: Number(e.target.value) || 0 })} /></F>
          <F label="HRA"><input type="number" min={0} className={FIELD} value={d.hra || ''} onChange={(e) => set({ hra: Number(e.target.value) || 0 })} /></F>
          <F label="Conveyance"><input type="number" min={0} className={FIELD} value={d.conv || ''} onChange={(e) => set({ conv: Number(e.target.value) || 0 })} /></F>
          <F label="Other allowance"><input type="number" min={0} className={FIELD} value={d.other || ''} onChange={(e) => set({ other: Number(e.target.value) || 0 })} /></F>
          <p className="sm:col-span-2 text-sm text-slate-800">Gross rate: <b>{inrExact(grossRate(d))}</b> a month{d.type !== 'onroll' ? ' (off-roll and contractor: the whole rate goes in Basic)' : ''}.</p>
          {d.type === 'onroll' && <>
            <label className="flex items-center gap-2 text-sm text-slate-800"><input type="checkbox" className="h-4 w-4 accent-accent-600" checked={d.pfOn} onChange={(e) => set({ pfOn: e.target.checked })} />PF ({rules.pfPct} % of earned basic)</label>
            <label className="flex items-center gap-2 text-sm text-slate-800"><input type="checkbox" className="h-4 w-4 accent-accent-600" checked={d.esiOn} onChange={(e) => set({ esiOn: e.target.checked })} />ESI ({rules.esiPct} % of earned basic)</label>
          </>}
          <F label="Notes" wide><textarea rows={2} className={`${FIELD} py-1`} value={d.notes} onChange={(e) => set({ notes: e.target.value })} /></F>
        </div>
      )}

      {part === 'docs' && (
        <div className="space-y-4">
          {(['collect', 'sign', 'exit'] as const).map((stage) => {
            const req = new Set<DocKind>(stage === 'exit' ? EXIT_DOCS : requiredDocs(d));
            const list = DOCS.filter((x) => x.stage === stage && (stage !== 'exit' || d.exit || docs.some((y) => y.kind === x.kind)));
            if (!list.length) return null;
            return (
              <div key={stage}>
                <p className="mb-2 text-sm font-semibold text-slate-900">{{ collect: '1. Collect from the person', sign: '2. Print, sign and upload', exit: '3. Exit' }[stage]}</p>
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                  {list.map((x) => {
                    const files = docs.filter((y) => y.kind === x.kind);
                    return (
                      <li key={x.kind} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                        <span className="min-w-0 flex-1">
                          <span className="block text-slate-900">{x.label}</span>
                          {files.map((f) => <span key={f.id} className="mr-2 inline-flex items-center gap-1 text-xs text-slate-600">
                            <Button size="sm" variant="text" onClick={() => void openDoc(f.id)}>{f.name}</Button>
                            <Button size="sm" variant="text" aria-label={`Remove ${f.name}`} icon={<Trash2 size={12} />} onClick={() => void unlink(f.id, f.name)} />
                          </span>)}
                        </span>
                        {files.length ? <StatusPill size="sm" toneName="positive" dot>On file</StatusPill> : req.has(x.kind) ? <StatusPill size="sm" toneName="warning" dot>Missing</StatusPill> : <StatusPill size="sm" dot>Optional</StatusPill>}
                        <Button size="sm" icon={<FileUp size={14} />} disabled={busy} onClick={() => pickFile(x.kind)}>Upload</Button>
                      </li>);
                  })}
                </ul>
              </div>);
          })}
          <p className="text-xs text-slate-600">PDF or photo, up to 10 MB. Files are kept in the MIS store only. A removed file stays stored.</p>
        </div>
      )}

      {part === 'letters' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <SegmentedControl aria-label="Language" size="sm" value={lang} onChange={(l: Lang) => setLang(l)} options={[{ id: 'en', label: 'English' }, { id: 'hi', label: 'Hindi' }]} />
            <label className="block"><span className="text-xs text-slate-600">Letter date</span><input type="date" className={FIELD} value={letterDate} onChange={(e) => setLetterDate(e.target.value || today())} /></label>
          </div>
          {(['joining', 'confirm', 'exit'] as LetterStage[]).map((s) => {
            const ls = stageLetters(s);
            if (!ls.length) return null;
            return (
              <div key={s}>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-semibold text-slate-900">{{ joining: 'Joining kit', confirm: 'Probation', exit: 'Exit pack' }[s]}</p>
                  {s !== 'confirm' && <Button size="sm" icon={<Printer size={14} />} disabled={s === 'exit' && !d.exit} onClick={() => print(ls.map((l) => l.id))}>Print all</Button>}
                </div>
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                  {ls.map((l) => (
                    <li key={l.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1"><span className="block text-slate-900">{l.title}</span><span className="text-xs text-slate-600">{l.hint}{lang === 'hi' && !l.langs.includes('hi') ? ' · English only' : ''}</span></span>
                      <Button size="sm" variant="text" icon={<Printer size={14} />} disabled={s === 'exit' && !d.exit} onClick={() => print([l.id])}>Print</Button>
                    </li>))}
                </ul>
              </div>);
          })}
          <p className="text-xs text-slate-600">Every letter prints on the letterhead with the details saved here. PF Form 11, PF Form 2, ESIC Form 1 and Gratuity Form F are government forms: print them blank from the joining kit.</p>
        </div>
      )}

      {part === 'exit' && (
        <div className="space-y-4">
          {!d.exit ? (
            <div className="rounded-lg border border-slate-200 p-4">
              <p className="text-sm text-slate-800">Start the exit when the person resigns or the company ends the job. The record is kept after the person leaves.</p>
              <Button className="mt-3" onClick={() => { setExit({}); if (d.status !== 'left') set({ status: 'notice' }); }}>Start exit</Button>
            </div>
          ) : <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <F label="Reason"><select className={FIELD} value={d.exit.reason} onChange={(e) => setExit({ reason: e.target.value as ExitInfo['reason'] })}>
                <option value="resigned">Resigned</option><option value="terminated">Terminated</option><option value="absconded">Absconded</option><option value="retired">Retired</option><option value="contract-end">Contract ended</option></select></F>
              <F label="Notice given on"><input type="date" className={FIELD} value={d.exit.noticeOn} onChange={(e) => setExit({ noticeOn: e.target.value, lastDay: noticeEnd(e.target.value, d.noticeDays) })} /></F>
              <F label="Last working day" tip={`Notice period ${d.noticeDays} days: the default is the notice end.`}><input type="date" className={FIELD} value={d.exit.lastDay} onChange={(e) => setExit({ lastDay: e.target.value })} /></F>
              <F label="Earned leave balance (days)"><input type="number" min={0} step={0.5} className={FIELD} value={d.exit.elBalance || ''} onChange={(e) => setExit({ elBalance: Number(e.target.value) || 0 })} /></F>
              <F label="Bonus due (₹)"><input type="number" min={0} className={FIELD} value={d.exit.bonusDue || ''} onChange={(e) => setExit({ bonusDue: Number(e.target.value) || 0 })} /></F>
              <F label="Other amount (₹, minus = recover)"><input type="number" className={FIELD} value={d.exit.otherDue || ''} onChange={(e) => setExit({ otherDue: Number(e.target.value) || 0 })} /></F>
              <F label="What the other amount is" wide><input className={FIELD} value={d.exit.otherNote} onChange={(e) => setExit({ otherNote: e.target.value })} /></F>
              <F label="Remarks" wide><input className={FIELD} value={d.exit.remarks} onChange={(e) => setExit({ remarks: e.target.value })} /></F>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-900">No dues</p>
              <ul className="space-y-1">{NO_DUES.map((n) => (
                <li key={n.id}><label className="flex items-start gap-2 text-sm text-slate-800">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-accent-600" checked={!!d.exit?.noDues?.[n.id]} onChange={(e) => setExit({ noDues: { ...(d.exit?.noDues ?? {}), [n.id]: e.target.checked } })} />
                  <span><b>{n.label}.</b> {n.check}</span></label></li>))}</ul>
            </div>
            {fnf && (
              <div className="rounded-lg border border-slate-200 p-3 text-sm">
                <p className="font-semibold text-slate-900">Full and final</p>
                <p className="text-xs text-slate-600">Service {serviceYears(d.doj, d.exit.lastDay).years} year(s) {serviceYears(d.doj, d.exit.lastDay).months} month(s) · Advance balance {inrExact(advanceBalance(advances, d.id, d.exit.lastDay.slice(0, 7) || today().slice(0, 7)))}</p>
                <ul className="mt-2 space-y-1">
                  {fnf.pay.map((l, i) => <li key={`p${i}`} className="flex justify-between gap-2"><span>{l.label}</span><span className="tabular-nums">{inrExact(l.amount)}</span></li>)}
                  {fnf.recover.map((l, i) => <li key={`r${i}`} className="flex justify-between gap-2 text-red-700"><span>Less: {l.label}</span><span className="tabular-nums">{inrExact(-l.amount)}</span></li>)}
                  <li className="flex justify-between gap-2 border-t border-slate-200 pt-1 font-semibold"><span>Net {fnf.net >= 0 ? 'to pay' : 'to recover'}</span><span className="tabular-nums">{inrExact(Math.abs(fnf.net))}</span></li>
                </ul>
                {fnf.notes.map((t, i) => <p key={i} className="mt-1 text-xs text-slate-600">{t}</p>)}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <label className="block"><span className="text-xs text-slate-600">F&amp;F paid on</span><input type="date" className={FIELD} value={d.exit.settledOn ?? ''} onChange={(e) => setExit({ settledOn: e.target.value || undefined })} /></label>
              <Button className="self-end" disabled={busy || !d.exit.lastDay || d.status === 'left'} onClick={async () => {
                const open = NO_DUES.filter((n) => !d.exit?.noDues?.[n.id]).length;
                if (!(await confirmDialog({ title: `Mark ${d.name} as left?`, body: `Last day ${d.exit?.lastDay}. ${open ? `${open} no dues checks are open. ` : ''}The person drops off attendance after the last day. The record and documents stay.`, confirm: 'Mark as left' }))) return;
                void save({ status: 'left' });
              }}>Mark as left</Button>
              {d.status === 'left' && <Button className="self-end" variant="text" onClick={() => void save({ status: 'active', exit: undefined })}>Undo exit</Button>}
            </div>
          </>}
        </div>
      )}
      </div>
    </Drawer>
  );
}
