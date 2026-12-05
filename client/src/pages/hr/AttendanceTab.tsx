// Attendance (Employees page): mark one day for everyone (the daily job), or see and edit the whole month.
// Codes as on Jitin's sheet; minutes late (−) or overtime (+) per day. Saves 1 s after a change. Jitin's sheet can be read in.
import { useMemo, useRef, useState } from 'react';
import { CheckCheck, Download, FileUp } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/overlays';
import { DataTable } from '../../components/ui/DataTable';
import { KpiTile } from '../../components/ui/KpiTile';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { StatusPill } from '../../components/ui/StatusPill';
import { Empty, InfoTip, Panel } from '../../components/ui/states';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { loadXlsx } from '../../utils/xlsxLazy';
import {
  attendanceSheet, blankMarks, CODE_LABEL, DAY_CODES, daysIn, dateOf, onRollFor, readAttendanceSheet, summarise, TYPE_LABEL, weekday,
  type DayCode, type Employee, type MonthAttendance, type SheetCell,
} from '../../data/hrms/model';

const FIELD = 'min-h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm';
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CODE_TONE: Record<string, string> = { P: 'text-emerald-700', A: 'text-red-700', HD: 'text-amber-700', LWP: 'text-red-700', WO: 'text-slate-500', HO: 'text-slate-500', CL: 'text-accent-700', EL: 'text-accent-700' };

interface Props {
  month: string;
  employees: Employee[];
  att: MonthAttendance;
  holidays: string[];
  locked: boolean;
  onChange: (a: MonthAttendance) => void;
}

export function AttendanceTab({ month, employees, att, holidays, locked, onChange }: Props) {
  const n = daysIn(month);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [view, setView] = useState<'day' | 'month'>('day');
  const [day, setDay] = useState(() => (todayIso.startsWith(month) ? Number(todayIso.slice(8, 10)) : 1));
  const [edit, setEdit] = useState<Employee | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const people = useMemo(() => employees.filter((e) => onRollFor(e, month)).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)), [employees, month]);

  const marksOf = (e: Employee): DayCode[] => {
    const cur = att.marks[e.id];
    if (cur && cur.length === n) return cur;
    const base = blankMarks(month, holidays, e);
    return cur ? base.map((c, i) => cur[i] || c) : base;
  };
  const minsOf = (e: Employee): number[] => { const m = att.minutes[e.id] ?? []; return Array.from({ length: n }, (_, i) => Number(m[i]) || 0); };
  const setMark = (e: Employee, i: number, c: DayCode) => {
    const m = marksOf(e).slice(); m[i] = c;
    onChange({ ...att, marks: { ...att.marks, [e.id]: m } });
  };
  const setMin = (e: Employee, i: number, v: number) => {
    const m = minsOf(e); m[i] = v;
    onChange({ ...att, minutes: { ...att.minutes, [e.id]: m } });
  };
  const allPresent = () => {
    const marks = { ...att.marks };
    let changed = 0;
    for (const e of people) {
      const m = marksOf(e).slice();
      const d = dateOf(month, day);
      if (!m[day - 1] && !(e.doj > d) && !(e.exit?.lastDay && e.exit.lastDay < d)) { m[day - 1] = 'P'; changed++; }
      marks[e.id] = m;
    }
    onChange({ ...att, marks });
    toast(`${changed} marked present on ${day} ${new Date(month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' })}.`);
  };

  const readJitin = async (f: File) => {
    try {
      const X = await loadXlsx();
      const wb = X.read(await f.arrayBuffer(), { type: 'array' });
      const sheets = wb.SheetNames.filter((s) => /attendance/i.test(s));
      if (!sheets.length) { toast('No sheet named "attendance" in this file.'); return; }
      const marks = { ...att.marks }, minutes = { ...att.minutes };
      const unmatched: string[] = [];
      let read = 0;
      for (const s of sheets) {
        const rows = X.utils.sheet_to_json<SheetCell[]>(wb.Sheets[s], { header: 1, raw: true, defval: '' });
        const r = readAttendanceSheet(rows, employees, month);
        Object.assign(marks, r.marks); Object.assign(minutes, r.minutes); unmatched.push(...r.unmatched); read += r.read;
      }
      if (!read) { toast('No row matched an employee. Add the people first.'); return; }
      if (Object.keys(att.marks).length && !(await confirmDialog({ title: 'Replace the marks?', body: `${read} people read from ${f.name}. Their marks for ${month} are replaced.`, confirm: 'Replace' }))) return;
      onChange({ ...att, marks, minutes });
      toast(`${read} people read.${unmatched.length ? ` Not found: ${unmatched.slice(0, 6).join(', ')}${unmatched.length > 6 ? ' and more' : ''}.` : ''}`);
    } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : 'not read'}`); }
  };
  const download = async () => {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    const withMarks: MonthAttendance = { ...att, marks: Object.fromEntries(people.map((e) => [e.id, marksOf(e)])) };
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(attendanceSheet(employees, withMarks, month, ['onroll'])), 'ON ROLL ATTENDANCE');
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(attendanceSheet(employees, withMarks, month, ['offroll', 'contractor'])), 'OFF ROLL ATTENDANCE');
    X.writeFile(wb, `Attendance ${month}.xlsx`);
  };

  const d = dateOf(month, day);
  const dayCodes = people.map((e) => marksOf(e)[day - 1]);
  const marked = dayCodes.filter(Boolean).length;
  const present = dayCodes.filter((c) => c === 'P' || c === 'HD').length;
  const absent = dayCodes.filter((c) => c === 'A' || c === 'LWP').length;
  const unmarkedMonth = people.reduce((s, e) => s + summarise(marksOf(e).slice(0, todayIso.startsWith(month) ? Number(todayIso.slice(8, 10)) : n)).unmarked, 0);

  if (!people.length) return <div className="mt-4"><Empty title="No one on the roll this month" hint="Add employees on the People tab first." /></div>;
  return (
    <div className="space-y-4">
      <input ref={fileRef} type="file" accept=".xls,.xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readJitin(f); e.target.value = ''; }} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label={`Marked on ${day}`} value={`${marked} of ${people.length}`} tone={marked < people.length ? 'warning' : 'default'} />
        <KpiTile label="Present" value={present} sub="Half days count here" />
        <KpiTile label="Absent" value={absent} />
        <KpiTile label="Days not marked" value={unmarkedMonth} sub="This month up to today" tone={unmarkedMonth ? 'warning' : 'default'} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl aria-label="View" value={view} onChange={(v: 'day' | 'month') => setView(v)} options={[{ id: 'day', label: 'One day' }, { id: 'month', label: 'Whole month' }]} />
        {locked && <StatusPill toneName="neutral" dot>Salary locked: attendance is read only</StatusPill>}
        <span className="flex-1" />
        <Button size="sm" icon={<FileUp size={14} />} disabled={locked} onClick={() => fileRef.current?.click()}>Read Jitin sheet</Button>
        <Button size="sm" icon={<Download size={14} />} onClick={() => void download()}>Download</Button>
      </div>

      {view === 'day' && (
        <Panel title={`${DAY[weekday(month, day)]} ${day} ${new Date(month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}${holidays.includes(d) ? ' · Holiday' : ''}`} flush
          action={<div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="att-day">Day</label>
            <select id="att-day" className={FIELD} value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: n }, (_, i) => <option key={i} value={i + 1}>{i + 1} {DAY[weekday(month, i + 1)]}</option>)}
            </select>
            <Button size="sm" variant="primary" icon={<CheckCheck size={14} />} disabled={locked || marked === people.length} onClick={allPresent}>Mark the rest present</Button>
            <InfoTip label="Codes">{Object.entries(CODE_LABEL).map(([k, v]) => `${k} = ${v}`).join('. ')}. Minutes: write late or early going as minus (−20), overtime as plus (60).</InfoTip>
          </div>}>
          <ul className="divide-y divide-slate-200">
            {people.map((e) => {
              const c = marksOf(e)[day - 1];
              const out = (e.doj > d) || (!!e.exit?.lastDay && e.exit.lastDay < d);
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-[10rem] flex-1 text-sm"><span className="block font-medium text-slate-900">{e.name}</span><span className="text-xs text-slate-500">{e.code} · {TYPE_LABEL[e.type]}</span></span>
                  {out ? <span className="text-xs text-slate-500">Not on the roll this day</span> : <>
                    <SegmentedControl aria-label={`${e.name} on day ${day}`} size="sm" value={(c || '') as DayCode} onChange={(v: DayCode) => !locked && setMark(e, day - 1, v)}
                      options={DAY_CODES.filter((x) => x !== 'LWP').map((x) => ({ id: x, label: x }))} />
                    <label className="sr-only" htmlFor={`min-${e.id}`}>Minutes late or overtime</label>
                    <input id={`min-${e.id}`} type="number" step={5} placeholder="Min" disabled={locked || (c !== 'P' && c !== 'HD')} className={`${FIELD} w-20`} value={minsOf(e)[day - 1] || ''}
                      onChange={(x) => setMin(e, day - 1, Number(x.target.value) || 0)} />
                  </>}
                </li>);
            })}
          </ul>
        </Panel>
      )}

      {view === 'month' && (
        <Panel title="Whole month" count={people.length} flush action={<InfoTip label="Edit">Select a person to change any day of the month.</InfoTip>}>
          <DataTable label="Attendance for the month" rows={people} rowKey={(e) => e.id} minWidth={1500} onRow={(e) => setEdit(e)}
            columns={[
              { key: 'name', label: 'Employee', main: true, cell: (e) => <span className="whitespace-nowrap">{e.name}</span> },
              ...Array.from({ length: n }, (_, i) => ({
                key: `d${i}`, label: String(i + 1),
                cell: (e: Employee) => { const c = marksOf(e)[i]; const m = minsOf(e)[i]; return <span className={`text-xs font-semibold ${CODE_TONE[c] ?? 'text-slate-300'}`} title={m ? `${m} min` : undefined}>{c || '·'}{m ? '*' : ''}</span>; },
              })),
              { key: 'pd', label: 'PD', num: true, emph: true, cell: (e) => summarise(marksOf(e), minsOf(e)).pd },
              { key: 'ot', label: 'OT h', num: true, cell: (e) => summarise(marksOf(e), minsOf(e)).otHours },
            ]} />
        </Panel>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} width={760} title={edit ? `${edit.name} · ${month}` : ''} subtitle="Pick a code for each day. Minutes: minus = late, plus = overtime.">
        {edit && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {marksOf(edit).map((c, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-2">
                <p className="text-xs text-slate-600">{i + 1} {DAY[weekday(month, i + 1)]}</p>
                <select aria-label={`Day ${i + 1}`} className={`${FIELD} w-full`} disabled={locked} value={c} onChange={(x) => setMark(edit, i, x.target.value as DayCode)}>
                  <option value="">Not marked</option>{DAY_CODES.map((k) => <option key={k} value={k}>{k} · {CODE_LABEL[k]}</option>)}
                </select>
                <input aria-label={`Minutes on day ${i + 1}`} type="number" step={5} placeholder="Min" disabled={locked} className={`${FIELD} mt-1 w-full`} value={minsOf(edit)[i] || ''} onChange={(x) => setMin(edit, i, Number(x.target.value) || 0)} />
              </div>))}
          </div>
        )}
      </Modal>
    </div>
  );
}
