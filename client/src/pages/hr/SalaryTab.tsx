// Salary (Employees page): the month's pay from attendance + advances, by Jitin's rules. Hand changes per person (arrear, other
// deduction), lock, Excel in Jitin's layout, off-roll wage register, payslips, a check against Jitin's own sheet, and the hand-off
// of the on-roll salary to Salary vouchers (Tally Journals + ICICI payment file).
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Banknote, Download, FileUp, Lock, Printer, Unlock } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/overlays';
import { DataTable } from '../../components/ui/DataTable';
import { KpiTile } from '../../components/ui/KpiTile';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { StatusPill } from '../../components/ui/StatusPill';
import { InfoTip, Panel, StepNo } from '../../components/ui/states';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { dayLabel, inrExact, inrShort } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import { printHtml } from '../../utils/printHtml';
import {
  attendanceSheet, nameKey, onRollSalarySheet, toVoucherEmployees, TYPE_LABEL, wageSheet,
  type Employee, type EmpType, type MonthAttendance, type PayAdjust, type Payroll, type PayRow, type SheetCell,
} from '../../data/hrms/model';
import { payslipHtml } from '../../data/hrms/letters';
import { CashPayModal } from './CashPayModal';
import { sendToSalaryVouchers, type HrSettings, type PayMonth } from '../../data/hrms/api';

const ppl = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';

interface Props {
  month: string;
  label: string;
  employees: Employee[];
  att: MonthAttendance;
  payroll: Payroll;
  pay: PayMonth;
  settings: HrSettings;
  onAdjust: (adjust: Record<string, PayAdjust>) => void;
  onLock: (locked: boolean) => void;
  onSent: (at: string, people: number) => void;
  onPay: (p: PayMonth) => void;
  onSettings: (s: HrSettings) => void;
  carryIn: Record<string, number>;
}

export function SalaryTab({ month, label, employees, att, payroll, pay, settings, onAdjust, onLock, onSent, onPay, onSettings, carryIn }: Props) {
  const nav = useNavigate();
  const [cashOpen, setCashOpen] = useState(false);
  const [type, setType] = useState<EmpType>('onroll');
  const [row, setRow] = useState<PayRow | null>(null);
  const [cmp, setCmp] = useState<{ file: string; diffs: { name: string; ours: number | null; jitin: number | null }[]; matched: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rows = payroll.byType[type];
  const t = payroll.totals[type];
  const byId = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const download = async () => {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    const add = (rs: SheetCell[][], name: string) => X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rs), name);
    add(attendanceSheet(employees, att, month, ['onroll']), 'ON ROLL ATTENDANCE');
    add(attendanceSheet(employees, att, month, ['offroll', 'contractor']), 'OFF ROLL ATTENDANCE');
    add(onRollSalarySheet(payroll), 'ON ROLL SALARY SHEET');
    add(wageSheet(payroll, 'offroll'), 'OFF ROLL SALARY SHEET');
    add(wageSheet(payroll, 'contractor'), 'CONTRACTOR SALARY SHEET');
    X.writeFile(wb, `Salary sheet ${label}.xlsx`);
  };
  const register = async () => {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(wageSheet(payroll, 'offroll', true)), 'OFF ROLL WAGE REGISTER');
    X.writeFile(wb, `Off-roll wage register ${label}.xlsx`);
  };
  const send = async () => {
    const list = toVoucherEmployees(payroll);
    if (!list.length) { toast('No on-roll salary this month.'); return; }
    if (payroll.byType.onroll.some((r) => r.att.unmarked > 0) && !(await confirmDialog({ title: 'Some days are not marked', body: 'The salary of people with days not marked is low. Send it anyway?', confirm: 'Send' }))) return;
    if (pay.sentToVouchers && !(await confirmDialog({ title: 'Send again?', body: `Sent on ${new Date(pay.sentToVouchers.at).toLocaleString('en-IN')}. Sending again replaces the employees in Salary vouchers for ${label}.`, confirm: 'Send again' }))) return;
    try {
      const r = await sendToSalaryVouchers(month, list);
      onSent(r.savedAt, list.length);
      toast(`${list.length} on-roll employees are in Salary vouchers for ${label}. Approve the voucher there.`);
      nav(`/accounts/salary-vouchers?month=${month}&step=approve`);
    } catch (e) { toast(e instanceof Error ? e.message : 'Not sent.'); }
  };
  const compare = async (f: File) => {
    try {
      const X = await loadXlsx();
      const wb = X.read(await f.arrayBuffer(), { type: 'array' });
      const theirs = new Map<string, number>();
      for (const s of wb.SheetNames.filter((x) => /salary/i.test(x) && !/attendance/i.test(x))) {
        const rs = X.utils.sheet_to_json<SheetCell[]>(wb.Sheets[s], { header: 1, raw: true, defval: '' });
        const hi = rs.findIndex((r) => r.some((c) => /name/i.test(String(c))) && r.some((c) => /^(pay|net pay|grand total|total amount)$/i.test(String(c).trim())));
        if (hi < 0) continue;
        const h = rs[hi].map((c) => String(c).trim().toLowerCase());
        const nameCol = h.findIndex((c) => c.includes('name'));
        const netCol = [h.lastIndexOf('pay'), h.lastIndexOf('net pay'), h.lastIndexOf('grand total')].find((i) => i >= 0) ?? -1;
        if (nameCol < 0 || netCol < 0) continue;
        for (const r of rs.slice(hi + 1)) {
          const nm = nameKey(String(r[nameCol] ?? ''));
          if (!nm || /^TOTAL/.test(nm)) continue;
          const v = Number(r[netCol]);
          if (Number.isFinite(v)) theirs.set(nm, v);
        }
      }
      if (!theirs.size) { toast('No salary rows found in this file.'); return; }
      const ours = new Map(payroll.rows.map((r) => [nameKey(r.name), r.net]));
      const names = new Set([...theirs.keys(), ...ours.keys()]);
      const diffs: { name: string; ours: number | null; jitin: number | null }[] = [];
      let matched = 0;
      for (const nm of names) {
        const a = ours.get(nm) ?? null, b = theirs.get(nm) ?? null;
        if (a !== null && b !== null && Math.abs(a - b) <= 1) matched++;
        else diffs.push({ name: nm, ours: a, jitin: b });
      }
      setCmp({ file: f.name, diffs, matched });
    } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : 'not read'}`); }
  };

  const adj = row ? pay.adjust[row.empId] ?? {} : {};
  const setAdj = (p: PayAdjust) => row && onAdjust({ ...pay.adjust, [row.empId]: { ...adj, ...p } });
  const slip = (r: PayRow) => { const e = byId.get(r.empId); if (e && !printHtml(payslipHtml(e, r, month, { date: new Date().toISOString().slice(0, 10), signatory: settings.signatory, signTitle: settings.signTitle }))) toast('The browser blocked the new tab. Allow pop-ups for this site.'); };

  return (
    <div className="space-y-4">
      <input ref={fileRef} type="file" accept=".xls,.xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void compare(f); e.target.value = ''; }} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label="On-roll net" value={inrShort(payroll.totals.onroll.net)} sub={`${ppl(payroll.totals.onroll.people)} · gross ${inrShort(payroll.totals.onroll.gross)}`} />
        <KpiTile label="Off-roll net" value={inrShort(payroll.totals.offroll.net)} sub={pay.cash ? `Paid in cash on ${dayLabel(pay.cash.paidOn)}` : `${ppl(payroll.totals.offroll.people)} · paid in cash`} />
        <KpiTile label="Contractor wages" value={inrShort(payroll.totals.contractor.net)} sub={`${ppl(payroll.totals.contractor.people)} · check the contractor bill`} />
        <KpiTile label="To check" value={payroll.issues} sub={pay.locked ? `Locked ${pay.lockedAt ? new Date(pay.lockedAt).toLocaleDateString('en-IN') : ''}` : 'Not locked'} tone={payroll.issues ? 'warning' : 'default'} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl aria-label="Type" value={type} onChange={(v: EmpType) => setType(v)} options={(['onroll', 'offroll', 'contractor'] as EmpType[]).map((x) => ({ id: x, label: `${TYPE_LABEL[x]} · ${payroll.totals[x].people}` }))} />
        <span className="flex-1" />
        {payroll.totals.offroll.people ? <Button size="sm" icon={<Banknote size={14} />} onClick={() => setCashOpen(true)}>Pay in cash</Button> : null}
        <Button size="sm" icon={<Download size={14} />} onClick={() => void download()}>Salary sheet</Button>
        {type === 'offroll' && <Button size="sm" icon={<Download size={14} />} onClick={() => void register()}>Wage register</Button>}
        <Button size="sm" icon={<FileUp size={14} />} onClick={() => fileRef.current?.click()}>Check against Jitin sheet</Button>
        <Button size="sm" icon={pay.locked ? <Unlock size={14} /> : <Lock size={14} />} onClick={async () => {
          if (!pay.locked && payroll.issues && !(await confirmDialog({ title: 'Lock with rows to check?', body: `${payroll.issues} rows have a problem. Lock anyway?`, confirm: 'Lock' }))) return;
          onLock(!pay.locked);
        }}>{pay.locked ? 'Unlock' : 'Lock month'}</Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <Panel className="lg:col-span-3" title={`${TYPE_LABEL[type]} salary · ${label}`} count={rows.length} flush
          action={<InfoTip label="Rules">Earned = rate × paid days ÷ days in the month. Overtime and late minutes at rate ÷ days ÷ 8 per hour (30 to 44 minutes = half an hour). PF 12 % and ESI 0.75 % (rounded up) of earned basic, as Jitin sheet does.</InfoTip>}>
          <DataTable label={`${TYPE_LABEL[type]} salary`} rows={rows} rowKey={(r) => r.empId} limit={20} minWidth={900} onRow={setRow}
            empty="No one of this type on the roll this month."
            columns={[
              { key: 'name', label: 'Employee', main: true, cell: (r) => <span><span className="block text-slate-900">{r.name}</span><span className="text-xs text-slate-500">{r.code} · {r.designation}</span></span> },
              { key: 'pd', label: 'Paid days', num: true, cell: (r) => r.att.pd },
              { key: 'ot', label: 'OT h', num: true, wideOnly: true, cell: (r) => r.att.otHours },
              { key: 'gross', label: 'Gross (₹)', num: true, cell: (r) => inrExact(r.gross) },
              ...(type === 'onroll' ? [
                { key: 'pf', label: 'PF', num: true, wideOnly: true, cell: (r: PayRow) => inrExact(r.pf) },
                { key: 'esi', label: 'ESI', num: true, wideOnly: true, cell: (r: PayRow) => inrExact(r.esi) },
              ] : []),
              { key: 'misc', label: 'Late cut', num: true, wideOnly: true, cell: (r) => inrExact(r.misc) },
              { key: 'adv', label: 'Advance', num: true, cell: (r) => inrExact(r.advance) },
              { key: 'net', label: 'Net (₹)', num: true, emph: true, cell: (r) => inrExact(r.net) },
              { key: 'st', label: 'Status', cell: (r) => (r.issues.length ? <StatusPill size="sm" toneName="warning" dot title={r.issues.join(' ')}>Check</StatusPill> : <StatusPill size="sm" toneName="positive" dot>OK</StatusPill>) },
            ]}
            total={{ name: ppl(t.people), gross: inrExact(t.gross), pf: inrExact(t.pf), esi: inrExact(t.esi), adv: inrExact(t.advance), net: inrExact(t.net) }} />
        </Panel>
        <Panel title="Next steps">
          <ol className="space-y-2 text-sm text-slate-800">
            <li className="flex gap-2"><StepNo n={1} />Mark every day on the Attendance tab.</li>
            <li className="flex gap-2"><StepNo n={2} />Select Check against Jitin sheet when his sheet comes. Fix each difference.</li>
            <li className="flex gap-2"><StepNo n={3} />Lock the month.</li>
            <li className="flex gap-2"><StepNo n={4} />On-roll: send to Salary vouchers. Approve the Journals and make the ICICI file there.</li>
            <li className="flex gap-2"><StepNo n={5} />Off-roll: select Pay in cash. Withdraw the amount from ICICI, pay each person, get the sheet signed and import the XML.</li>
            <li className="flex gap-2"><StepNo n={6} />Contractor: check the contractor bill against this total.</li>
          </ol>
          <Button className="mt-3 w-full" variant="primary" icon={<ArrowRight size={16} />} disabled={!payroll.byType.onroll.length} onClick={() => void send()}>Send on-roll to Salary vouchers</Button>
          {pay.sentToVouchers && <p className="mt-2 text-xs text-slate-600">Sent {new Date(pay.sentToVouchers.at).toLocaleString('en-IN')} · {ppl(pay.sentToVouchers.people)}</p>}
        </Panel>
      </div>

      <Modal open={!!row} onClose={() => setRow(null)} width={560} title={row ? `${row.name} · ${label}` : ''} subtitle={row ? `${row.code} · ${TYPE_LABEL[row.type]} · rate ${inrExact(row.rate.gross)}` : ''}
        footer={row ? <div className="flex justify-end gap-2"><Button icon={<Printer size={16} />} onClick={() => slip(row)}>Payslip</Button><Button variant="primary" onClick={() => setRow(null)}>Done</Button></div> : undefined}>
        {row && (() => {
          const r = payroll.rows.find((x) => x.empId === row.empId) ?? row;
          const line = (l: string, v: number) => <li className="flex justify-between gap-2"><span>{l}</span><span className="tabular-nums">{inrExact(v)}</span></li>;
          return (
            <div className="space-y-3 text-sm">
              <p className="text-slate-700">Present {r.att.wd} · Weekly off {r.att.wo} · Holiday {r.att.ho} · Leave {r.att.leave} · Absent {r.att.absent + r.att.lwp} · <b>Paid days {r.att.pd} of {r.days}</b> · Minutes {r.att.otMinutes} = {r.att.otHours} h</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ul className="space-y-1 rounded-lg border border-slate-200 p-2">{line('Basic', r.earned.basic)}{line('HRA', r.earned.hra)}{line('Conveyance', r.earned.conv)}{line('Other', r.earned.other)}{line('Overtime', r.inc)}{line('Arrear', r.arrear)}<li className="flex justify-between border-t border-slate-200 pt-1 font-semibold"><span>Gross</span><span>{inrExact(r.gross)}</span></li></ul>
                <ul className="space-y-1 rounded-lg border border-slate-200 p-2">{line('PF', r.pf)}{line('ESI', r.esi)}{line('Late cut', r.misc)}{line('Advance', r.advance)}{line('Other deduction', r.otherDed)}<li className="flex justify-between border-t border-slate-200 pt-1 font-semibold"><span>Net</span><span>{inrExact(r.net)}</span></li></ul>
              </div>
              {r.issues.length > 0 && <ul className="list-disc pl-5 text-amber-800">{r.issues.map((x, i) => <li key={i}>{x}</li>)}</ul>}
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className="text-xs text-slate-600">Arrear (₹)</span><input type="number" className={FIELD} disabled={pay.locked} value={adj.arrear || ''} onChange={(e) => setAdj({ arrear: Number(e.target.value) || 0 })} /></label>
                <label className="block"><span className="text-xs text-slate-600">Other deduction (₹)</span><input type="number" className={FIELD} disabled={pay.locked} value={adj.otherDed || ''} onChange={(e) => setAdj({ otherDed: Number(e.target.value) || 0 })} /></label>
                <label className="col-span-2 block"><span className="text-xs text-slate-600">Why</span><input className={FIELD} disabled={pay.locked} value={adj.note ?? ''} onChange={(e) => setAdj({ note: e.target.value })} /></label>
              </div>
              {row && carryIn[row.empId] ? <p className="text-xs text-slate-600">{carryIn[row.empId] > 0 ? `Arrear includes ${inrExact(carryIn[row.empId])}` : `Other deduction includes ${inrExact(-carryIn[row.empId])}`} of rounding from last month's cash pay.</p> : null}
              <p className="text-xs text-slate-600">Advances are set on the Advances tab. Paid days come from the Attendance tab.</p>
            </div>);
        })()}
      </Modal>

      <Modal open={!!cmp} onClose={() => setCmp(null)} width={620} title="Check against Jitin sheet" subtitle={cmp ? `${cmp.file} · ${cmp.matched} match to the rupee · ${cmp.diffs.length} differ` : ''}>
        {cmp && (cmp.diffs.length ? (
          <DataTable label="Differences" rows={cmp.diffs} rowKey={(x) => x.name} limit={40}
            columns={[
              { key: 'n', label: 'Name', main: true, cell: (x) => x.name },
              { key: 'o', label: 'Here (₹)', num: true, cell: (x) => (x.ours === null ? 'Not here' : inrExact(x.ours)) },
              { key: 'j', label: 'Jitin (₹)', num: true, cell: (x) => (x.jitin === null ? 'Not in sheet' : inrExact(x.jitin)) },
              { key: 'd', label: 'Difference', num: true, emph: true, cell: (x) => (x.ours !== null && x.jitin !== null ? inrExact(x.ours - x.jitin) : '') },
            ]} />
        ) : <p className="text-sm text-slate-800">Every net pay matches Jitin sheet.</p>)}
      </Modal>
      {cashOpen ? <CashPayModal open onClose={() => setCashOpen(false)} month={month} label={label} payroll={payroll} pay={pay} settings={settings} carryIn={carryIn} onPay={onPay} onSettings={onSettings} /> : null}
    </div>
  );
}
