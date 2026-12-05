// Employees (/hr, founder 5 Dec 2026): the HRMS. Tabs: People · Attendance · Salary · Advances.
// One list of on-roll, off-roll and contractor staff (off-roll under their own names); joining documents and letters on the
// letterhead; daily attendance; salary by Jitin's rules; advances; exit with full and final. On-roll salary goes on to Salary vouchers.
// Data: data/hrms/model.ts (pure), letters.ts, api.ts. Server: routes/hrms.ts (store hrms/*).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, FileUp, Plus, Settings } from 'lucide-react';
import { HeaderMore, PageBody, PageHeader } from '../../components/ui/PageHeader';
import { KpiTile } from '../../components/ui/KpiTile';
import { DataTable } from '../../components/ui/DataTable';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/overlays';
import { StatusPill } from '../../components/ui/StatusPill';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { Empty, ErrorBox, Loading, Panel } from '../../components/ui/states';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { inrExact } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import {
  blankEmployee, buildPayroll, checkEmployee, DEFAULT_RULES, grossRate, missingDocs, peopleSheet, STATUS_LABEL, TYPE_LABEL,
  type Advance, type Employee, type EmpStatus, type EmpType, type MonthAttendance, type PayAdjust, type PayRules,
} from '../../data/hrms/model';
import {
  DEFAULT_HR_SETTINGS, deleteAdvance, loadAdvances, loadAttendance, loadPayMonth, loadPeople, removePerson, saveAdvance, saveAttendance, saveHrSettings, savePayMonth,
  type HrSettings, type PayMonth,
} from '../../data/hrms/api';
import { EmployeeDrawer } from './EmployeeDrawer';
import { AttendanceTab } from './AttendanceTab';
import { SalaryTab } from './SalaryTab';
import { carryFrom } from '../../data/hrms/cash';
import { AdvancesTab } from './AdvancesTab';
import { UploadPeopleModal } from './UploadPeopleModal';

type Tab = 'people' | 'attendance' | 'salary' | 'advances';
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthWords = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';

export function EmployeesPage() {
  const [params, setParams] = useSearchParams();
  const tab = (['people', 'attendance', 'salary', 'advances'].includes(params.get('tab') ?? '') ? params.get('tab') : 'people') as Tab;
  const setTab = (t: string) => setParams((p) => { p.set('tab', t); return p; }, { replace: true });
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : thisMonth()));

  const [people, setPeople] = useState<Employee[] | null>(null);
  const [settings, setSettings] = useState<HrSettings>(DEFAULT_HR_SETTINGS);
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [att, setAtt] = useState<MonthAttendance | null>(null);
  const [pay, setPay] = useState<PayMonth | null>(null);
  const [prevCash, setPrevCash] = useState<{ month: string; carry: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Employee | null>(null);
  const [addAdv, setAddAdv] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | EmpType>('all');
  const [statusFilter, setStatusFilter] = useState<'current' | 'left'>('current');
  const [q, setQ] = useState('');
  const lastAtt = useRef('');

  const load = useCallback(() => {
    Promise.all([loadPeople(), loadAdvances()]).then(([p, a]) => {
      setError(null);
      setPeople(p.employees ?? []); setSettings({ ...DEFAULT_HR_SETTINGS, ...(p.settings ?? {}) }); setAdvances(a.advances ?? []);
    }).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const [y, m] = month.split('-').map(Number);
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    Promise.all([loadAttendance(month), loadPayMonth(month), loadPayMonth(prev).catch(() => null)]).then(([a, p, pp]) => {
      setPrevCash({ month, carry: carryFrom(pp?.cash) });
      const doc = { month, marks: a.marks ?? {}, minutes: a.minutes ?? {} };
      lastAtt.current = JSON.stringify([doc.marks, doc.minutes]);
      setAtt(doc); setPay({ ...p, month, adjust: p.adjust ?? {} });
    }).catch((e: Error) => setError(e.message));
  }, [month]);
  // Attendance saves 1 s after a change.
  useEffect(() => {
    if (!att || att.month !== month) return;
    const now = JSON.stringify([att.marks, att.minutes]);
    if (now === lastAtt.current) return;
    const t = setTimeout(() => {
      saveAttendance(att).then(() => { lastAtt.current = now; }).catch((e: Error) => toast(`Attendance not saved: ${e.message}`));
    }, 1000);
    return () => clearTimeout(t);
  }, [att, month]);

  const rules: PayRules = useMemo(() => ({ ...DEFAULT_RULES, ...(settings.rules ?? {}) }), [settings]);
  const ready = !!att && att.month === month && !!pay && pay.month === month && prevCash?.month === month;
  const payroll = useMemo(() => buildPayroll(people ?? [], ready ? att : null, advances, month, ready ? pay?.adjust ?? {} : {}, rules, ready ? prevCash?.carry ?? {} : {}), [people, att, advances, month, pay, rules, ready, prevCash]);
  const all = useMemo(() => people ?? [], [people]);
  const counts = useMemo(() => {
    const cur = all.filter((e) => e.status !== 'left');
    return {
      onroll: cur.filter((e) => e.type === 'onroll').length, offroll: cur.filter((e) => e.type === 'offroll').length, contractor: cur.filter((e) => e.type === 'contractor').length,
      docs: cur.filter((e) => missingDocs(e).length).length, notice: cur.filter((e) => e.status === 'notice').length, joining: cur.filter((e) => e.status === 'joining').length,
    };
  }, [all]);
  const list = useMemo(() => all
    .filter((e) => (statusFilter === 'left' ? e.status === 'left' : e.status !== 'left'))
    .filter((e) => typeFilter === 'all' || e.type === typeFilter)
    .filter((e) => !q || `${e.name} ${e.code} ${e.designation} ${e.department}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.code.localeCompare(b.code)), [all, statusFilter, typeFilter, q]);

  const addNew = () => setOpen(blankEmployee(all, 'onroll'));
  const onSaved = (e: Employee) => { setPeople((c) => { const l = c ?? []; return l.some((x) => x.id === e.id) ? l.map((x) => (x.id === e.id ? e : x)) : [...l, e]; }); setOpen(e); };
  const remove = async (e: Employee) => {
    if (!(await confirmDialog({ title: `Remove ${e.name || 'this record'}?`, body: 'Only for a record added by mistake. For a person who worked here, use Exit.', confirm: 'Remove', danger: true }))) return;
    try { await removePerson(e.id); setPeople((c) => (c ?? []).filter((x) => x.id !== e.id)); setOpen(null); } catch (x) { toast(x instanceof Error ? x.message : 'Not removed.'); }
  };
  const downloadPeople = async () => {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(peopleSheet(all)), 'Employees');
    X.writeFile(wb, `Employees ${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const setAdjust = (adjust: Record<string, PayAdjust>) => {
    setPay((p) => (p ? { ...p, adjust } : p));
    savePayMonth(month, { adjust }).catch((e: Error) => toast(`Not saved: ${e.message}`));
  };
  const setLock = (locked: boolean) => {
    savePayMonth(month, { adjust: pay?.adjust ?? {}, locked }).then((p) => { setPay({ ...p, month, adjust: p.adjust ?? {} }); toast(locked ? `${monthWords(month)} salary locked.` : `${monthWords(month)} salary unlocked.`); })
      .catch((e: Error) => toast(e.message));
  };

  const primary = tab === 'people' ? <Button variant="primary" icon={<Plus size={16} />} onClick={addNew}>Add employee</Button>
    : tab === 'advances' ? <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAddAdv(true)}>Add advance</Button> : null;
  const pill = pay?.locked ? <StatusPill toneName="neutral" dot>{monthWords(month)} locked</StatusPill>
    : <StatusPill toneName={payroll.issues ? 'warning' : 'info'} dot>{monthWords(month)}{payroll.issues ? ` · ${payroll.issues} to check` : ''}</StatusPill>;

  return (
    <>
      <PageHeader
        title="Employees"
        status={pill}
        description="Add people and their documents. Mark attendance every day. Make the salary and the letters from one list."
        help={<ul className="list-disc space-y-1 pl-4">
          <li>On-roll, off-roll and contractor staff are in one list. Off-roll staff are kept under their own names.</li>
          <li>Salary uses the same rules as the Jitin sheet. Check it against his sheet each month until they match.</li>
          <li>On-roll salary goes to Salary vouchers for the Tally Journals and the ICICI payment file.</li>
          <li>Only the last 4 digits of an Aadhaar number are kept. Scans stay in the MIS store.</li>
        </ul>}
        actions={<>
          <label className="sr-only" htmlFor="hr-month">Month</label>
          <input id="hr-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          {primary}
          <HeaderMore>
            <Button size="sm" icon={<FileUp size={14} />} onClick={() => setShowUpload(true)}>Upload people</Button>
            <Button size="sm" icon={<Download size={14} />} disabled={!all.length} onClick={() => void downloadPeople()}>Employee list</Button>
            <Button size="sm" icon={<Settings size={14} />} onClick={() => setShowSettings(true)}>Settings</Button>
          </HeaderMore>
        </>}
        tabs={[
          { id: 'people', label: 'People', count: counts.onroll + counts.offroll + counts.contractor },
          { id: 'attendance', label: 'Attendance' },
          { id: 'salary', label: 'Salary', count: payroll.issues || null },
          { id: 'advances', label: 'Advances', count: advances.length || null },
        ]}
        tab={tab}
        onTab={setTab}
      />
      <PageBody>
        {error ? <ErrorBox onRetry={load}>The employee data did not load. {error}</ErrorBox>
          : !people ? <Loading label="Opening employees" />
            : <>
              {tab === 'people' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                    <KpiTile label="On-roll" value={counts.onroll} />
                    <KpiTile label="Off-roll" value={counts.offroll} />
                    <KpiTile label="Contractor" value={counts.contractor} />
                    <KpiTile label="Documents missing" value={counts.docs} sub={`${counts.joining} joining`} tone={counts.docs ? 'warning' : 'default'} />
                    <KpiTile label="On notice" value={counts.notice} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <SegmentedControl aria-label="Type" value={typeFilter} onChange={(v: 'all' | EmpType) => setTypeFilter(v)} options={[
                      { id: 'all', label: 'All' }, { id: 'onroll', label: 'On-roll' }, { id: 'offroll', label: 'Off-roll' }, { id: 'contractor', label: 'Contractor' }]} />
                    <SegmentedControl aria-label="Status" value={statusFilter} onChange={(v: 'current' | 'left') => setStatusFilter(v)} options={[{ id: 'current', label: 'Working' }, { id: 'left', label: 'Left' }]} />
                    <label className="sr-only" htmlFor="hr-q">Search</label>
                    <input id="hr-q" placeholder="Search name or code" className={`${FIELD} max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} />
                  </div>
                  <Panel title="People" count={list.length} flush>
                    {list.length ? (
                      <DataTable label="Employees" rows={list} rowKey={(e) => e.id} limit={25} minWidth={860} onRow={(e) => setOpen(e)}
                        columns={[
                          { key: 'name', label: 'Employee', main: true, cell: (e) => <span><span className="block text-slate-900">{e.name}</span><span className="text-xs text-slate-500">{[e.code, e.designation || e.grade].filter(Boolean).join(' · ')}</span></span> },
                          { key: 'type', label: 'Type', cell: (e) => TYPE_LABEL[e.type] },
                          { key: 'dept', label: 'Department', wideOnly: true, cell: (e) => e.department },
                          { key: 'doj', label: 'Joined', wideOnly: true, cell: (e) => (e.doj ? new Date(e.doj + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '') },
                          { key: 'rate', label: 'Gross rate (₹)', num: true, cell: (e) => inrExact(grossRate(e)) },
                          { key: 'docs', label: 'Documents', cell: (e) => { const m = missingDocs(e).length; return m ? <StatusPill size="sm" toneName="warning" dot>{m} missing</StatusPill> : <StatusPill size="sm" toneName="positive" dot>Complete</StatusPill>; } },
                          { key: 'st', label: 'Status', cell: (e) => { const s: EmpStatus = e.status; const n = checkEmployee(e, all).length; return <span className="flex gap-1"><StatusPill size="sm" dot toneName={s === 'active' ? 'positive' : s === 'notice' ? 'warning' : s === 'left' ? 'neutral' : 'info'}>{STATUS_LABEL[s]}</StatusPill>{n > 0 && <StatusPill size="sm" toneName="warning">{n} to check</StatusPill>}</span>; } },
                        ]} />
                    ) : <div className="p-4"><Empty title={all.length ? 'No one matches' : 'No employees yet'} hint={all.length ? 'Change the filters.' : 'Upload the Jitin salary sheet to add everyone at once. Add documents later.'} action={!all.length ? <div className="flex flex-wrap justify-center gap-2"><Button variant="primary" icon={<FileUp size={16} />} onClick={() => setShowUpload(true)}>Upload Jitin sheet</Button><Button icon={<Plus size={16} />} onClick={addNew}>Add one person</Button></div> : undefined} /></div>}
                  </Panel>
                </div>
              )}

              {tab === 'attendance' && (ready && att ? <AttendanceTab month={month} employees={all} att={att} holidays={settings.holidays} locked={!!pay?.locked} onChange={setAtt} /> : <Loading label="Opening attendance" />)}
              {tab === 'salary' && (ready && att && pay ? <SalaryTab month={month} label={monthWords(month)} employees={all} att={att} payroll={payroll} pay={pay} settings={settings}
                onAdjust={setAdjust} onLock={setLock} onSent={(at, n) => setPay((p) => (p ? { ...p, sentToVouchers: { at, people: n } } : p))}
                onPay={(p) => setPay({ ...p, month, adjust: p.adjust ?? {} })} onSettings={setSettings} carryIn={prevCash?.carry ?? {}} /> : <Loading label="Working out the salary" />)}
              {tab === 'advances' && <AdvancesTab month={month} employees={all} advances={advances} open={addAdv} onOpen={setAddAdv}
                onSave={async (a) => { await saveAdvance(a); setAdvances((c) => (c.some((x) => x.id === a.id) ? c.map((x) => (x.id === a.id ? a : x)) : [...c, a])); }}
                onDelete={async (id) => { await deleteAdvance(id); setAdvances((c) => c.filter((x) => x.id !== id)); }} />}
            </>}
      </PageBody>

      <EmployeeDrawer open={!!open} employee={open} all={all} advances={advances} settings={settings} rules={rules} onClose={() => setOpen(null)} onSaved={onSaved} onRemove={(e) => void remove(e)} />

      <UploadPeopleModal open={showUpload} onClose={() => setShowUpload(false)} existing={all}
        onSaved={(list) => setPeople((c) => { const m = new Map((c ?? []).map((e) => [e.id, e])); for (const e of list) m.set(e.id, { ...e, docs: m.get(e.id)?.docs ?? e.docs }); return [...m.values()]; })} />
      <Modal open={showSettings} onClose={() => setShowSettings(false)} width={520} title="Employee settings" dirty
        footer={<div className="flex justify-end"><Button variant="primary" onClick={() => { saveHrSettings(settings).then(() => { toast('Settings saved.'); setShowSettings(false); }).catch((e: Error) => toast(e.message)); }}>Save</Button></div>}>
        <div className="space-y-3">
          <label className="block"><span className="text-xs text-slate-600">Letters are signed by</span><input className={FIELD} value={settings.signatory} onChange={(e) => setSettings({ ...settings, signatory: e.target.value })} /></label>
          <label className="block"><span className="text-xs text-slate-600">Title</span><input className={FIELD} value={settings.signTitle} onChange={(e) => setSettings({ ...settings, signTitle: e.target.value })} /></label>
          <label className="block"><span className="text-xs text-slate-600">Holidays (one date a line, YYYY-MM-DD): marked HO on the attendance</span>
            <textarea rows={6} className={`${FIELD} py-1`} defaultValue={settings.holidays.join('\n')} onBlur={(e) => setSettings({ ...settings, holidays: e.target.value.split(/\s+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort() })} /></label>
          <div className="grid grid-cols-3 gap-2">
            <label className="block"><span className="text-xs text-slate-600">PF %</span><input type="number" step={0.01} className={FIELD} value={rules.pfPct} onChange={(e) => setSettings({ ...settings, rules: { ...settings.rules, pfPct: Number(e.target.value) } })} /></label>
            <label className="block"><span className="text-xs text-slate-600">ESI %</span><input type="number" step={0.01} className={FIELD} value={rules.esiPct} onChange={(e) => setSettings({ ...settings, rules: { ...settings.rules, esiPct: Number(e.target.value) } })} /></label>
            <label className="block"><span className="text-xs text-slate-600">Hours a day</span><input type="number" className={FIELD} value={rules.hoursPerDay} onChange={(e) => setSettings({ ...settings, rules: { ...settings.rules, hoursPerDay: Number(e.target.value) || 8 } })} /></label>
          </div>
          <p className="text-xs text-slate-600">PF and ESI are worked out on earned basic, as the Jitin sheet does. Change them only after you check with Jitin &amp; Co.</p>
        </div>
      </Modal>
    </>
  );
}

export default EmployeesPage;
