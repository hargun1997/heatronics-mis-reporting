// HRMS (Employees page, /hr; founder 5 Dec 2026). Pure: no React, no fetch. Tested in server/test/hrms.test.ts.
// One employee list for on-roll, off-roll and contractor staff; daily attendance; salary worked out with the same rules as
// the monthly sheet Jitin & Co. sends (checked on the October 2026 sheet); advances with a recovery plan; exit and full and final.
// Off-roll staff are kept under their own names (no masking under other employees). Contractor staff are paid by the contractor
// (Samarth Man Power): their salary rows only check the contractor's bill.

export type EmpType = 'onroll' | 'offroll' | 'contractor';
export type EmpStatus = 'joining' | 'active' | 'notice' | 'left';
export type Site = 'factory' | 'office';
export type ExitReason = 'resigned' | 'terminated' | 'absconded' | 'retired' | 'contract-end';

export const TYPE_LABEL: Record<EmpType, string> = { onroll: 'On-roll', offroll: 'Off-roll', contractor: 'Contractor' };
export const STATUS_LABEL: Record<EmpStatus, string> = { joining: 'Joining', active: 'Active', notice: 'On notice', left: 'Left' };
export const GRADES = ['Unskilled', 'Semi skilled', 'Skilled', 'Highly skilled', 'Staff', 'Manager'] as const;

export interface DocRef { id: string; kind: DocKind; name: string; at: string; by?: string; mime?: string; size?: number }
export interface PrevJob { employer: string; post: string; from: string; to: string; salary: string; reason: string }
export interface Nominee { name: string; relation: string; dob: string; share: number; address: string }
export interface Education { exam: string; board: string; year: string; marks: string }

export interface ExitInfo {
  reason: ExitReason;
  /** Date the resignation or notice was given. */
  noticeOn: string;
  /** Last working day. */
  lastDay: string;
  remarks: string;
  /** Earned leave balance on the last day (days), for encashment. */
  elBalance: number;
  /** Bonus still due (₹), entered by hand. */
  bonusDue: number;
  /** Other amounts: + to pay, - to recover. */
  otherDue: number;
  otherNote: string;
  /** The F&F was paid on this date. */
  settledOn?: string;
  noDues?: Partial<Record<NoDuesDept, boolean>>;
}
export type NoDuesDept = 'accounts' | 'stores' | 'it' | 'admin' | 'manager' | 'hr';
export const NO_DUES: { id: NoDuesDept; label: string; check: string }[] = [
  { id: 'accounts', label: 'Accounts', check: 'Advances and loans are recovered. TDS is up to date.' },
  { id: 'stores', label: 'Stores and production', check: 'Tools, uniform and material are returned.' },
  { id: 'it', label: 'IT', check: 'Laptop, phone, SIM and logins are returned or closed.' },
  { id: 'admin', label: 'Admin', check: 'ID card, keys and documents are returned.' },
  { id: 'manager', label: 'Reporting manager', check: 'Work is handed over. No work is pending.' },
  { id: 'hr', label: 'HR', check: 'Exit forms are signed. PF and ESI exit is told to Jitin & Co.' },
];

export interface Employee {
  id: string;
  /** Employee code (EC), 5 digits, as on the salary sheet. */
  code: string;
  type: EmpType;
  status: EmpStatus;
  // Identity
  name: string;
  /** Father's or husband's name (S/o, D/o, W/o). */
  relative: string;
  relation: 'S/o' | 'D/o' | 'W/o';
  gender: 'Male' | 'Female' | 'Other' | '';
  dob: string;
  marital: 'Married' | 'Unmarried' | '';
  bloodGroup: string;
  phone: string;
  email: string;
  emergencyName: string;
  emergencyPhone: string;
  presentAddress: string;
  permanentAddress: string;
  /** Only the last 4 digits are kept; the card itself is in the documents. */
  aadhaarLast4: string;
  pan: string;
  uan: string;
  esicNo: string;
  bankName: string;
  account: string;
  ifsc: string;
  education: Education[];
  prevJobs: PrevJob[];
  nominees: Nominee[];
  languages: string;
  // Job
  designation: string;
  grade: string;
  department: string;
  site: Site;
  doj: string;
  /** Contractor firm for contractor staff (for example Samarth Man Power). */
  contractor: string;
  reportsTo: string;
  probationMonths: number;
  noticeDays: number;
  confirmedOn?: string;
  // Pay (monthly rate, ₹)
  basic: number;
  hra: number;
  conv: number;
  other: number;
  pfOn: boolean;
  esiOn: boolean;
  /** Tally ledger for this employee (salary Journals). Empty = the Salary vouchers tool finds it. */
  tallyLedger: string;
  docs: DocRef[];
  exit?: ExitInfo;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// ---------- Documents ----------
export type DocKind =
  | 'application' | 'photo' | 'aadhaar' | 'pan' | 'bank' | 'address' | 'education' | 'prev-relieving' | 'prev-payslips' | 'resume'
  | 'offer-signed' | 'appointment-signed' | 'joining-report' | 'pf-form-11' | 'pf-form-2' | 'esic-form-1' | 'gratuity-form-f' | 'nomination'
  | 'resignation' | 'no-dues' | 'fnf-receipt' | 'relieving' | 'experience' | 'other';

export interface DocDef { kind: DocKind; label: string; stage: 'collect' | 'sign' | 'exit'; for: EmpType[] }
const ALL: EmpType[] = ['onroll', 'offroll', 'contractor'];
const STAFF: EmpType[] = ['onroll', 'offroll'];
export const DOCS: DocDef[] = [
  { kind: 'photo', label: 'Passport photo', stage: 'collect', for: ALL },
  { kind: 'aadhaar', label: 'Aadhaar card (self attested)', stage: 'collect', for: ALL },
  { kind: 'pan', label: 'PAN card (self attested)', stage: 'collect', for: ['onroll'] },
  { kind: 'bank', label: 'Cancelled cheque or passbook', stage: 'collect', for: STAFF },
  { kind: 'address', label: 'Address proof', stage: 'collect', for: ['onroll'] },
  { kind: 'education', label: 'Education certificates', stage: 'collect', for: [] },
  { kind: 'resume', label: 'Resume', stage: 'collect', for: [] },
  { kind: 'prev-relieving', label: 'Last relieving letter', stage: 'collect', for: [] },
  { kind: 'prev-payslips', label: 'Last 3 payslips', stage: 'collect', for: [] },
  { kind: 'application', label: 'Application for employment (signed)', stage: 'sign', for: STAFF },
  { kind: 'offer-signed', label: 'Offer letter (signed copy)', stage: 'sign', for: [] },
  { kind: 'appointment-signed', label: 'Appointment letter (signed copy)', stage: 'sign', for: ['onroll'] },
  { kind: 'joining-report', label: 'Joining report (signed)', stage: 'sign', for: STAFF },
  { kind: 'nomination', label: 'Nomination form (signed)', stage: 'sign', for: STAFF },
  { kind: 'pf-form-11', label: 'PF Form 11 (signed)', stage: 'sign', for: ['onroll'] },
  { kind: 'pf-form-2', label: 'PF Form 2 nomination (signed)', stage: 'sign', for: ['onroll'] },
  { kind: 'esic-form-1', label: 'ESIC declaration Form 1 (signed)', stage: 'sign', for: ['onroll'] },
  { kind: 'gratuity-form-f', label: 'Gratuity nomination Form F (signed)', stage: 'sign', for: ['onroll'] },
  { kind: 'resignation', label: 'Resignation letter', stage: 'exit', for: [] },
  { kind: 'no-dues', label: 'No dues form (signed)', stage: 'exit', for: [] },
  { kind: 'fnf-receipt', label: 'Full and final receipt (signed)', stage: 'exit', for: [] },
  { kind: 'relieving', label: 'Relieving letter (copy)', stage: 'exit', for: [] },
  { kind: 'experience', label: 'Experience letter (copy)', stage: 'exit', for: [] },
  { kind: 'other', label: 'Other document', stage: 'collect', for: [] },
];
export const docLabel = (k: DocKind) => DOCS.find((d) => d.kind === k)?.label ?? k;
/** Documents that must be on file before the person is Active (pf / esi forms only when PF / ESI is on). */
export function requiredDocs(e: Pick<Employee, 'type' | 'pfOn' | 'esiOn' | 'esicNo'>): DocKind[] {
  return DOCS.filter((d) => d.for.includes(e.type))
    .filter((d) => (d.kind === 'pf-form-11' || d.kind === 'pf-form-2' ? e.pfOn : true))
    .filter((d) => (d.kind === 'esic-form-1' ? e.esiOn : true))
    .map((d) => d.kind);
}
export function missingDocs(e: Employee): DocKind[] {
  const have = new Set(e.docs.map((d) => d.kind));
  return requiredDocs(e).filter((k) => !have.has(k));
}
/** Exit documents needed before the F&F is closed. */
export const EXIT_DOCS: DocKind[] = ['no-dues', 'fnf-receipt'];

// ---------- New employee + checks ----------
export function nextCode(emps: Pick<Employee, 'code'>[]): string {
  const max = emps.reduce((m, e) => Math.max(m, Number(e.code.replace(/\D/g, '')) || 0), 0);
  return String(max + 1).padStart(5, '0');
}

export function blankEmployee(emps: Pick<Employee, 'code'>[], type: EmpType = 'onroll', now = new Date().toISOString()): Employee {
  return {
    id: `emp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    code: nextCode(emps), type, status: 'joining',
    name: '', relative: '', relation: 'S/o', gender: '', dob: '', marital: '', bloodGroup: '', phone: '', email: '',
    emergencyName: '', emergencyPhone: '', presentAddress: '', permanentAddress: '', aadhaarLast4: '', pan: '', uan: '', esicNo: '',
    bankName: '', account: '', ifsc: '', education: [], prevJobs: [], nominees: [], languages: 'Hindi',
    designation: '', grade: 'Semi skilled', department: 'Production', site: 'factory', doj: now.slice(0, 10), contractor: type === 'contractor' ? 'Samarth Man Power' : '',
    reportsTo: '', probationMonths: 6, noticeDays: 30,
    basic: 0, hra: 0, conv: 0, other: 0, pfOn: type === 'onroll', esiOn: type === 'onroll', tallyLedger: '',
    docs: [], notes: '', createdAt: now, updatedAt: now,
  };
}

export const grossRate = (e: Pick<Employee, 'basic' | 'hra' | 'conv' | 'other'>) => (e.basic || 0) + (e.hra || 0) + (e.conv || 0) + (e.other || 0);
export const ESI_LIMIT = 21000;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function ageOn(dob: string, on: string): number | null {
  if (!DATE.test(dob) || !DATE.test(on)) return null;
  const [y1, m1, d1] = dob.split('-').map(Number), [y2, m2, d2] = on.split('-').map(Number);
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

/** Problems with an employee record, in simple words. Empty = good. */
export function checkEmployee(e: Employee, all: Employee[] = []): string[] {
  const out: string[] = [];
  if (!e.name.trim()) out.push('Write the name as on the Aadhaar card.');
  if (!e.relative.trim() && e.type !== 'contractor') out.push("Write the father's or husband's name.");
  if (!/^\d{10}$/.test(e.phone.replace(/\D/g, '').slice(-10)) ) out.push('Write a 10 digit mobile number.');
  if (!DATE.test(e.doj)) out.push('Write the date of joining.');
  const age = ageOn(e.dob, e.doj);
  if (!DATE.test(e.dob)) { if (e.type !== 'contractor') out.push('Write the date of birth.'); }
  else if (age !== null && age < 18) out.push('The person is under 18 on the joining date. Do not employ a minor.');
  if (e.aadhaarLast4 && !/^\d{4}$/.test(e.aadhaarLast4)) out.push('Aadhaar: keep only the last 4 digits.');
  if (e.type === 'onroll' && e.pan && !PAN.test(e.pan.toUpperCase())) out.push('The PAN is not in the form ABCDE1234F.');
  if (e.type !== 'contractor') {
    if (e.ifsc && !IFSC.test(e.ifsc.toUpperCase())) out.push('The IFSC is not in the form ABCD0123456.');
    if (!e.account || !e.ifsc) out.push('Add the bank account and IFSC (salary is paid to the bank).');
  }
  if (e.type !== 'contractor' && grossRate(e) <= 0) out.push('Write the monthly salary.');
  if (e.esiOn && grossRate(e) > ESI_LIMIT) out.push(`ESI is on, but the gross is above ₹${ESI_LIMIT.toLocaleString('en-IN')}. Check ESI.`);
  if (e.type === 'onroll' && !e.esiOn && grossRate(e) > 0 && grossRate(e) <= ESI_LIMIT) out.push(`The gross is ₹${ESI_LIMIT.toLocaleString('en-IN')} or less: ESI usually applies. Check with Jitin & Co.`);
  if (e.type === 'offroll' && grossRate(e) > 0 && grossRate(e) <= ESI_LIMIT) out.push('Off-roll with a gross of ₹21,000 or less: ESI may apply. Check with the CA.');
  if (e.code && all.some((x) => x.id !== e.id && x.code === e.code)) out.push(`Employee code ${e.code} is used twice.`);
  const nomShare = e.nominees.reduce((s, n) => s + (Number(n.share) || 0), 0);
  if (e.nominees.length && Math.round(nomShare) !== 100) out.push(`Nominee shares add to ${nomShare} %, not 100 %.`);
  return out;
}

// ---------- Attendance ----------
/** Day codes, as on Jitin's sheet. HD = half day (A/P). Minutes late (−) or overtime (+) are kept per day apart from the code. */
export const DAY_CODES = ['P', 'A', 'HD', 'WO', 'HO', 'CL', 'EL', 'LWP'] as const;
export type DayCode = typeof DAY_CODES[number] | '';
export const CODE_LABEL: Record<Exclude<DayCode, ''>, string> = {
  P: 'Present', A: 'Absent', HD: 'Half day', WO: 'Weekly off', HO: 'Holiday', CL: 'Casual leave', EL: 'Earned leave', LWP: 'Leave without pay',
};

export interface MonthAttendance {
  month: string;
  /** employee id → one code per day (index 0 = day 1). */
  marks: Record<string, DayCode[]>;
  /** employee id → minutes per day: − late / early going, + overtime. */
  minutes: Record<string, number[]>;
  savedAt?: string;
  savedBy?: string;
}

export const daysIn = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
export const dateOf = (month: string, day: number) => `${month}-${String(day).padStart(2, '0')}`;
export const weekday = (month: string, day: number) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, day).getDay();

/** A fresh month: Sundays WO, holidays HO, the rest empty. Days before joining and after the last day stay empty. */
export function blankMarks(month: string, holidays: string[], e?: Pick<Employee, 'doj' | 'exit'>): DayCode[] {
  const n = daysIn(month), hol = new Set(holidays);
  return Array.from({ length: n }, (_, i) => {
    const d = dateOf(month, i + 1);
    if (e && ((e.doj && d < e.doj) || (e.exit?.lastDay && d > e.exit.lastDay))) return '';
    return weekday(month, i + 1) === 0 ? 'WO' : hol.has(d) ? 'HO' : '';
  });
}

/** Minutes → hours, as Jitin's sheet rounds them: whole hours, then 30–44 min = ½ hour, 45 min or more = 1 hour (sign kept). */
export function otHours(minutes: number): number {
  const a = Math.abs(minutes), h = Math.floor(a / 60), r = a % 60;
  const v = h + (r >= 45 ? 1 : r >= 30 ? 0.5 : 0);
  return minutes < 0 && v ? -v : v;
}

export interface AttSummary { wd: number; wo: number; ho: number; leave: number; absent: number; lwp: number; pd: number; unmarked: number; otMinutes: number; otHours: number }
/** WD = present days (half day = ½), PD = WD + WO + HO + paid leave. Same as the sheet: 23.5 + 4 + 1 + 0 = 28.5. */
export function summarise(marks: DayCode[] = [], minutes: number[] = []): AttSummary {
  const s: AttSummary = { wd: 0, wo: 0, ho: 0, leave: 0, absent: 0, lwp: 0, pd: 0, unmarked: 0, otMinutes: 0, otHours: 0 };
  for (const c of marks) {
    if (c === 'P') s.wd += 1;
    else if (c === 'HD') { s.wd += 0.5; s.absent += 0.5; }
    else if (c === 'WO') s.wo += 1;
    else if (c === 'HO') s.ho += 1;
    else if (c === 'CL' || c === 'EL') s.leave += 1;
    else if (c === 'A') s.absent += 1;
    else if (c === 'LWP') s.lwp += 1;
    else s.unmarked += 1;
  }
  s.pd = s.wd + s.wo + s.ho + s.leave;
  s.otMinutes = minutes.reduce((a, m) => a + (Number(m) || 0), 0);
  s.otHours = otHours(s.otMinutes);
  return s;
}

/** Who should be on the attendance for a month: joined by its last day and not left before its first day. */
export function onRollFor(e: Employee, month: string): boolean {
  const first = `${month}-01`, last = dateOf(month, daysIn(month));
  if (e.doj && e.doj > last) return false;
  if (e.status === 'left' && e.exit?.lastDay && e.exit.lastDay < first) return false;
  return !!e.name.trim();
}

// ---------- Advances ----------
export type PaidBy = 'bank' | 'cash' | 'director';
export interface Advance {
  id: string;
  empId: string;
  date: string;
  amount: number;
  paidBy: PaidBy;
  note: string;
  /** First salary month the recovery starts (YYYY-MM). */
  from: string;
  /** ₹ recovered each month (0 or more than the amount = all at once). */
  perMonth: number;
  /** Money paid back by hand (not from salary): { month, amount }. */
  repaid?: { month: string; amount: number; note?: string }[];
  by?: string;
}
export const PAID_BY_LABEL: Record<PaidBy, string> = { bank: 'Bank', cash: 'Cash', director: 'Director (personal)' };

const monthsFrom = (from: string, to: string): string[] => {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
};

/** Balance walk of one advance: every month from the advance's date, hand repayments first, then the salary recovery. */
export function advanceLedger(a: Advance, to: string): { month: string; recovered: number; repaid: number; balance: number }[] {
  const start = a.date.slice(0, 7) < (a.from || a.date.slice(0, 7)) ? a.date.slice(0, 7) : (a.from || a.date.slice(0, 7));
  const out: { month: string; recovered: number; repaid: number; balance: number }[] = [];
  let left = a.amount;
  for (const m of monthsFrom(start, to)) {
    const repaid = Math.min(left, (a.repaid ?? []).filter((r) => r.month === m).reduce((s, r) => s + r.amount, 0));
    left -= repaid;
    const recovered = a.from && m >= a.from ? Math.min(left, a.perMonth > 0 ? a.perMonth : left) : 0;
    left -= recovered;
    out.push({ month: m, recovered: Math.round(recovered), repaid: Math.round(repaid), balance: Math.round(left) });
  }
  return out;
}
export function advanceDeduction(advances: Advance[], empId: string, month: string): number {
  return advances.filter((a) => a.empId === empId)
    .reduce((s, a) => s + (advanceLedger(a, month).find((r) => r.month === month)?.recovered ?? 0), 0);
}
export function advanceBalance(advances: Advance[], empId: string, month: string): number {
  return advances.filter((a) => a.empId === empId && a.date.slice(0, 7) <= month)
    .reduce((s, a) => { const l = advanceLedger(a, month); return s + (l.length ? l[l.length - 1].balance : a.amount); }, 0);
}

// ---------- Salary ----------
export interface PayRules {
  /** Employee PF on earned basic. */
  pfPct: number;
  /** Employee ESI on earned basic (Jitin's sheet), rounded up. */
  esiPct: number;
  /** Hours in a day for the overtime rate (rate ÷ days in month ÷ hours). */
  hoursPerDay: number;
}
export const DEFAULT_RULES: PayRules = { pfPct: 12, esiPct: 0.75, hoursPerDay: 8 };

export interface PayRow {
  empId: string;
  code: string;
  name: string;
  type: EmpType;
  designation: string;
  department: string;
  site: Site;
  doj: string;
  rate: { basic: number; hra: number; conv: number; other: number; gross: number };
  att: AttSummary;
  days: number;
  earned: { basic: number; hra: number; conv: number; other: number };
  /** Overtime ₹ (positive overtime) = INC on the sheet. */
  inc: number;
  /** Late cut ₹ (negative overtime) = MISC on the sheet. */
  misc: number;
  hourly: number;
  arrear: number;
  gross: number;
  pf: number;
  esi: number;
  advance: number;
  otherDed: number;
  deductions: number;
  net: number;
  account: string;
  ifsc: string;
  issues: string[];
}
export interface PayAdjust { arrear?: number; otherDed?: number; note?: string }

const r0 = (n: number) => Math.round(n + 1e-9);

/** One person's salary for a month, by the rules of Jitin's sheet (October 2026 sheet checked to the rupee). */
export function payRow(e: Employee, month: string, att: AttSummary, advance: number, adj: PayAdjust = {}, rules: PayRules = DEFAULT_RULES): PayRow {
  const days = daysIn(month);
  const rate = { basic: e.basic || 0, hra: e.hra || 0, conv: e.conv || 0, other: e.other || 0, gross: grossRate(e) };
  const f = att.pd / days;
  const earned = { basic: r0(rate.basic * f), hra: r0(rate.hra * f), conv: r0(rate.conv * f), other: r0(rate.other * f) };
  const hourly = rate.gross / days / rules.hoursPerDay;
  const otAmt = r0(att.otHours * hourly);
  const inc = Math.max(0, otAmt), misc = Math.max(0, -otAmt);
  const arrear = r0(adj.arrear ?? 0), otherDed = r0(adj.otherDed ?? 0);
  const staff = e.type === 'onroll';
  const gross = earned.basic + earned.hra + earned.conv + earned.other + inc + arrear;
  const pf = staff && e.pfOn ? r0(earned.basic * rules.pfPct / 100) : 0;
  const esi = staff && e.esiOn ? Math.ceil(earned.basic * rules.esiPct / 100 - 1e-9) : 0;
  // Off-roll / contractor sheets net the late cut against the overtime (OT AMOUNT can be minus) and show no PF / ESI.
  const deductions = pf + esi + misc + advance + otherDed;
  const net = gross - deductions;
  const issues: string[] = [];
  if (att.unmarked > 0) issues.push(`${att.unmarked} day(s) not marked.`);
  if (att.pd > days) issues.push('Paid days are more than the days in the month.');
  if (e.type !== 'contractor' && (!e.account || !e.ifsc)) issues.push('No bank account.');
  if (net < 0) issues.push('Net pay is below 0. Check the advance.');
  if (rate.gross <= 0 && e.type !== 'contractor') issues.push('No salary rate.');
  return {
    empId: e.id, code: e.code, name: e.name, type: e.type, designation: e.designation || e.grade, department: e.department, site: e.site, doj: e.doj,
    rate, att, days, earned, inc, misc, hourly, arrear, gross, pf, esi, advance, otherDed, deductions, net, account: e.account, ifsc: e.ifsc, issues,
  };
}

export interface Payroll {
  month: string;
  rows: PayRow[];
  byType: Record<EmpType, PayRow[]>;
  totals: Record<EmpType, { people: number; gross: number; pf: number; esi: number; advance: number; net: number }>;
  issues: number;
}
/** Last month's cash rounding (+ still owed, − paid too much): added to this month's arrear / other deduction. */
function withCarry(adj: PayAdjust | undefined, c: number | undefined): PayAdjust {
  if (!c) return adj ?? {};
  return { ...adj, arrear: (adj?.arrear ?? 0) + Math.max(0, c), otherDed: (adj?.otherDed ?? 0) + Math.max(0, -c) };
}
export function buildPayroll(emps: Employee[], att: MonthAttendance | null, advances: Advance[], month: string, adjust: Record<string, PayAdjust> = {}, rules: PayRules = DEFAULT_RULES, carry: Record<string, number> = {}): Payroll {
  const rows = emps.filter((e) => onRollFor(e, month))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((e) => payRow(e, month, summarise(att?.marks[e.id], att?.minutes[e.id]), e.type === 'contractor' ? 0 : advanceDeduction(advances, e.id, month), withCarry(adjust[e.id], carry[e.id]), rules));
  const byType: Payroll['byType'] = { onroll: [], offroll: [], contractor: [] };
  for (const r of rows) byType[r.type].push(r);
  const tot = (rs: PayRow[]) => ({ people: rs.length, gross: rs.reduce((s, r) => s + r.gross, 0), pf: rs.reduce((s, r) => s + r.pf, 0), esi: rs.reduce((s, r) => s + r.esi, 0), advance: rs.reduce((s, r) => s + r.advance, 0), net: rs.reduce((s, r) => s + r.net, 0) });
  return { month, rows, byType, totals: { onroll: tot(byType.onroll), offroll: tot(byType.offroll), contractor: tot(byType.contractor) }, issues: rows.filter((r) => r.issues.length).length };
}

// ---------- Exit ----------
export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
export const noticeEnd = (noticeOn: string, noticeDays: number) => addDays(noticeOn, Math.max(0, noticeDays - 1));
/** Completed years of service; 6 months or more counts as a year (Payment of Gratuity Act). */
export function serviceYears(doj: string, lastDay: string): { years: number; months: number; counted: number } {
  if (!DATE.test(doj) || !DATE.test(lastDay)) return { years: 0, months: 0, counted: 0 };
  const [y1, m1, d1] = doj.split('-').map(Number), [y2, m2, d2] = lastDay.split('-').map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  if (months < 0) months = 0;
  const years = Math.floor(months / 12), rest = months % 12;
  return { years, months: rest, counted: years + (rest >= 6 ? 1 : 0) };
}

export interface FnfLine { label: string; amount: number; note?: string }
export interface Fnf { pay: FnfLine[]; recover: FnfLine[]; totalPay: number; totalRecover: number; net: number; notes: string[] }
/** Full and final: net salary for the last month's days (the month's advance recovery already taken), earned leave on basic (policy), gratuity (5 years or more, 15 ÷ 26 of the
 *  last basic × years), bonus due; less notice not served (gross per day), advance balance and other dues. */
export function fullAndFinal(e: Employee, lastMonthPay: PayRow | null, advances: Advance[]): Fnf {
  const x = e.exit;
  const notes: string[] = [];
  const pay: FnfLine[] = [], recover: FnfLine[] = [];
  if (!x) return { pay, recover, totalPay: 0, totalRecover: 0, net: 0, notes: ['Add the exit details first.'] };
  if (lastMonthPay) pay.push({ label: `Salary for ${lastMonthPay.att.pd} paid days`, amount: lastMonthPay.net, note: `Net pay: after PF, ESI, late cut${lastMonthPay.advance ? ` and ₹${lastMonthPay.advance.toLocaleString('en-IN')} advance` : ''}` });
  else notes.push('Mark the attendance of the last month to add its salary.');
  if (x.elBalance > 0) pay.push({ label: `Earned leave: ${x.elBalance} day(s) on basic`, amount: r0(x.elBalance * (e.basic || 0) / 26), note: 'Basic ÷ 26 per day (leave policy: EL is paid on basic)' });
  const sy = serviceYears(e.doj, x.lastDay);
  if (e.type === 'onroll' && sy.years >= 5) pay.push({ label: `Gratuity: ${sy.counted} year(s)`, amount: r0(15 / 26 * (e.basic || 0) * sy.counted), note: '15 ÷ 26 × last basic × years' });
  else if (e.type === 'onroll') notes.push(`Service ${sy.years} year(s) ${sy.months} month(s): no gratuity (needs 5 years).`);
  if (x.bonusDue > 0) pay.push({ label: 'Bonus due', amount: r0(x.bonusDue) });
  const served = x.noticeOn && x.lastDay ? daysBetween(x.noticeOn, x.lastDay) + 1 : 0;
  const short = x.reason === 'resigned' || x.reason === 'absconded' ? Math.max(0, e.noticeDays - served) : 0;
  if (short > 0) recover.push({ label: `Notice not served: ${short} day(s)`, amount: r0(short * grossRate(e) / 30), note: 'Gross ÷ 30 per day' });
  const month = x.lastDay ? x.lastDay.slice(0, 7) : '';
  const bal = month ? advanceBalance(advances, e.id, month) : 0;
  if (bal > 0) recover.push({ label: 'Advance not yet recovered', amount: bal });
  if (x.otherDue > 0) pay.push({ label: x.otherNote || 'Other amount due', amount: r0(x.otherDue) });
  if (x.otherDue < 0) recover.push({ label: x.otherNote || 'Other recovery', amount: r0(-x.otherDue) });
  if (x.reason === 'absconded') notes.push('Absconded: the offer letter says the last dues can be held. Decide with the founder before you pay.');
  const totalPay = pay.reduce((s, l) => s + l.amount, 0), totalRecover = recover.reduce((s, l) => s + l.amount, 0);
  return { pay, recover, totalPay, totalRecover, net: totalPay - totalRecover, notes };
}

// ---------- Hand-off to Salary vouchers + exports ----------
/** On-roll rows → the Salary vouchers tool's employees (same fields its sheet reader makes). Off-roll and contractor are not
 *  booked employee by employee in Tally. */
export function toVoucherEmployees(p: Payroll): { id: string; code: string; name: string; dept: string; days: number; gross: number; basic: number; pf: number; esi: number; tds: number; pt: number; advance: number; other: number; net: number; account?: string; ifsc?: string; file: string }[] {
  return p.byType.onroll.map((r) => ({
    id: `e-${(r.code || r.name).toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`, code: r.code, name: r.name, dept: r.site === 'office' ? 'Office' : 'Factory',
    days: r.att.pd, gross: r.gross, basic: r.earned.basic, pf: r.pf, esi: r.esi, tds: 0, pt: 0, advance: r.advance, other: r.misc + r.otherDed, net: r.net,
    ...(r.account ? { account: r.account } : {}), ...(r.ifsc ? { ifsc: r.ifsc.toUpperCase() } : {}), file: `Employees page ${p.month}`,
  }));
}

export type SheetCell = string | number;
const monthTitle = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }).toUpperCase().replace(' ', '-');
const COMPANY = 'M/S HEATRONICS MEDICAL DEVICES (P) LTD';
const ADDRESS = 'PLOT NO. 18, SECTOR 140A, NOIDA';

/** Attendance sheet in Jitin's layout: S.No, Name, type, day 1..n (code, or minutes when present with minutes), totals. */
export function attendanceSheet(emps: Employee[], att: MonthAttendance | null, month: string, types: EmpType[]): SheetCell[][] {
  const n = daysIn(month);
  const head: SheetCell[] = ['S.No.', 'Name (Full name as per Aadhaar card)', 'Type', ...Array.from({ length: n }, (_, i) => i + 1), 'OT MINUTES', 'OT HOURS', 'WD', 'WO', 'HO', 'EL/CL', 'PD'];
  const rows: SheetCell[][] = [[COMPANY], [ADDRESS, `ATTENDANCE FOR THE MONTH OF ${monthTitle(month)}`], [], head];
  emps.filter((e) => types.includes(e.type) && onRollFor(e, month)).sort((a, b) => a.code.localeCompare(b.code)).forEach((e, i) => {
    const marks = att?.marks[e.id] ?? [], mins = att?.minutes[e.id] ?? [];
    const s = summarise(marks, mins);
    rows.push([i + 1, e.name, TYPE_LABEL[e.type].toUpperCase(), ...Array.from({ length: n }, (_, d) => {
      const c = marks[d] ?? '', m = Number(mins[d]) || 0;
      if (c === 'P' && m) return m;
      if (c === 'HD') return 'A/P';
      return c;
    }), s.otMinutes, s.otHours, s.wd, s.wo, s.ho, s.leave, s.pd]);
  });
  return rows;
}

export function onRollSalarySheet(p: Payroll): SheetCell[][] {
  const head = ['S.NO.', 'EC', 'NAME', 'DESIGNATION', 'DOJ', 'BASIC RATE', 'HRA RATE', 'CONV RATE', 'OTHER RATE', 'TOTAL GROSS RATE', 'WD', 'WO', 'HO', 'EL/CL', 'PD',
    'BASIC', 'HRA', 'CONV', 'OTHER', 'INC', 'TOTAL GROSS SALARY', 'EPF', 'ESI', 'MISC', 'ADV', 'TOTAL DEDUCTIONS', 'NET PAY', 'BANK A/C NO', 'IFSC', 'REMARKS'];
  const rows: SheetCell[][] = [[COMPANY], [ADDRESS], [`ON ROLL SALARY SHEET ${monthTitle(p.month)}`], head];
  p.byType.onroll.forEach((r, i) => rows.push([i + 1, r.code, r.name, r.designation, r.doj, r.rate.basic, r.rate.hra, r.rate.conv, r.rate.other, r.rate.gross,
    r.att.wd, r.att.wo, r.att.ho, r.att.leave, r.att.pd, r.earned.basic, r.earned.hra, r.earned.conv, r.earned.other, r.inc + r.arrear, r.gross,
    r.pf, r.esi, r.misc + r.otherDed, r.advance, r.deductions, r.net, r.account, r.ifsc, r.issues.join(' ')]));
  const t = p.totals.onroll;
  rows.push(['TOTAL', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', t.gross, t.pf, t.esi, '', t.advance, '', t.net]);
  return rows;
}

/** Off-roll / contractor sheet: GROSS RATE, PAID DAYS, EARNED WAGES, RATE (SINGLE), OT HOURS, OT AMOUNT, ARREAR, TOTAL, ADVANCE, GRAND TOTAL. */
export function wageSheet(p: Payroll, type: 'offroll' | 'contractor', signature = false): SheetCell[][] {
  const head = ['S.No.', 'EC', 'Name (Full name as per Aadhaar card)', 'GROSS RATE', 'PAID DAYS', 'EARNED WAGES', 'RATE (SINGLE)', 'OT HOURS', 'OT AMOUNT', 'ARREAR', 'TOTAL AMOUNT', 'ADVANCE', 'GRAND TOTAL', ...(signature ? ['SIGNATURE / THUMB'] : ['REMARKS'])];
  const title = type === 'offroll' ? 'OFF ROLL' : 'CONTRACTOR';
  const rows: SheetCell[][] = [[COMPANY], [ADDRESS], [`${title} ${signature ? 'WAGE REGISTER' : 'SALARY SHEET'} ${monthTitle(p.month)}`], head];
  p.byType[type].forEach((r, i) => {
    const earned = r.earned.basic + r.earned.hra + r.earned.conv + r.earned.other;
    const ot = r.inc - r.misc;
    rows.push([i + 1, r.code, r.name, r.rate.gross, r.att.pd, earned, Math.round(r.hourly * 100) / 100, r.att.otHours, ot, r.arrear, earned + ot + r.arrear, r.advance, earned + ot + r.arrear - r.advance - r.otherDed, signature ? '' : r.issues.join(' ')]);
  });
  const rs = p.byType[type];
  rows.push(['TOTAL', '', '', '', rs.reduce((s, r) => s + r.att.pd, 0), '', '', '', '', '', '', p.totals[type].advance, p.totals[type].net]);
  return rows;
}

/** People list for Excel (no Aadhaar number, only its last 4 digits). */
export function peopleSheet(emps: Employee[]): SheetCell[][] {
  const head = ['EC', 'Name', 'Type', 'Status', 'Designation', 'Department', 'Site', 'DOJ', 'DOB', 'Mobile', 'Gross rate', 'PF', 'ESI', 'UAN', 'ESIC no.', 'PAN', 'Aadhaar (last 4)', 'Bank', 'Account', 'IFSC', 'Documents missing', 'Last day'];
  return [head, ...emps.slice().sort((a, b) => a.code.localeCompare(b.code)).map((e) => [e.code, e.name, TYPE_LABEL[e.type], STATUS_LABEL[e.status], e.designation, e.department, e.site, e.doj, e.dob, e.phone,
    grossRate(e), e.pfOn ? 'Yes' : 'No', e.esiOn ? 'Yes' : 'No', e.uan, e.esicNo, e.pan, e.aadhaarLast4 ? `XXXX XXXX ${e.aadhaarLast4}` : '', e.bankName, e.account, e.ifsc,
    missingDocs(e).map(docLabel).join(', '), e.exit?.lastDay ?? ''])];
}

// ---------- Jitin's attendance sheet upload ----------
export const nameKey = (s: string) => s.toUpperCase().replace(/\(.*?\)/g, ' ').replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Read one attendance sheet (rows as arrays): finds the header with "Name" and day numbers 1..; maps each row to an employee by
 *  name (or a name in brackets). Numbers in a day = present with those minutes; A/P = half day; A+90 = absent. */
export function readAttendanceSheet(rows: SheetCell[][], emps: Employee[], month: string): { marks: Record<string, DayCode[]>; minutes: Record<string, number[]>; unmatched: string[]; read: number } {
  const n = daysIn(month);
  const marks: Record<string, DayCode[]> = {}, minutes: Record<string, number[]> = {};
  const unmatched: string[] = [];
  let read = 0;
  const hi = rows.findIndex((r) => r.some((c) => /name/i.test(String(c))) && r.some((c) => String(c).trim() === '1') && r.some((c) => String(c).trim() === '2'));
  if (hi < 0) return { marks, minutes, unmatched, read };
  const h = rows[hi].map((c) => String(c).trim());
  const nameCol = h.findIndex((c) => /name/i.test(c));
  const day1 = h.findIndex((c) => c === '1');
  const keys = emps.map((e) => ({ e, k: nameKey(e.name), alt: (e.name.match(/\((.*?)\)/)?.[1] ?? '').toUpperCase().trim() }));
  for (const r of rows.slice(hi + 1)) {
    const raw = String(r[nameCol] ?? '').trim();
    if (!raw || /^total/i.test(raw)) continue;
    const k = nameKey(raw), alt = (raw.match(/\((.*?)\)/)?.[1] ?? '').toUpperCase().trim();
    const hit = keys.find((x) => x.k === k) ?? keys.find((x) => (alt && (x.k === nameKey(alt) || x.alt === alt)) || (x.alt && x.alt === k))
      ?? keys.find((x) => x.k.split(' ')[0] === k.split(' ')[0] && (x.k.includes(k) || k.includes(x.k)));
    if (!hit) { unmatched.push(raw); continue; }
    const m: DayCode[] = [], mn: number[] = [];
    for (let d = 0; d < n; d++) {
      const v = r[day1 + d];
      const s = String(v ?? '').trim().toUpperCase();
      if (typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(s)) { m.push('P'); mn.push(Number(s)); continue; }
      mn.push(0);
      if (s === 'P') m.push('P');
      else if (s === 'A/P' || s === 'P/A' || s === 'HD') m.push('HD');
      else if (s.startsWith('A')) m.push('A');
      else if (s === 'WO' || s === 'HO' || s === 'CL' || s === 'EL' || s === 'LWP') m.push(s as DayCode);
      else if (s === 'EL/CL') m.push('CL');
      else m.push('');
    }
    marks[hit.e.id] = m; minutes[hit.e.id] = mn; read++;
  }
  return { marks, minutes, unmatched, read };
}

// ---------- Words ----------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`);
const three = (n: number) => `${n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : ''}${n % 100 ? two(n % 100) : ''}`;
/** ₹ in words, Indian system: 1,25,000 = "One Lakh Twenty Five Thousand". */
export function rupeesInWords(amount: number): string {
  let n = Math.round(Math.abs(amount));
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  return parts.join(' ');
}
