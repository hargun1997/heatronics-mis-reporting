// Salary vouchers (/accounts/salary-vouchers, founder 4 Dec 2026): the month's salary sheet + advances → ONE salary Journal.
// Dr salary expense (by department) = gross earned; Cr each deduction (employee PF, employee ESI, TDS on salary, professional tax,
// advance recovery, other) and Cr the net pay (to each employee's ledger, or to one Salary Payable ledger).
// The employer PF / ESI share and the payment JVs to Jitin & Co. / Saurabh are a separate task, by hand.
// Directors and off-roll staff are left out by default (founder: directors are booked as they actually took, off-roll staff are not in Tally).
// Pure. Tested in server/test/salaryVouchers.test.ts.

export type Cell = string | number | boolean | Date | null | undefined;
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface Employee {
  id: string;
  code: string;
  name: string;
  dept: string;
  days: number | null;
  gross: number;
  basic: number;
  pf: number;
  esi: number;
  tds: number;
  pt: number;
  advance: number;
  other: number;
  net: number;
  /** Bank account and IFSC when the sheet has them (for the ICICI payee file and the salary payment file). */
  account?: string;
  ifsc?: string;
  file: string;
}

const num = (v: Cell): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').replace(/[₹,\s]|INR|Rs\.?/gi, '');
  if (!s || s === '-') return 0;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  const n = Number(s.replace(/[()-]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
};
const norm = (c: Cell) => String(c ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/[._]/g, ' ').trim();

type Col = keyof Omit<Employee, 'id' | 'file'>;
/** A bank account cell as text: a number cell keeps every digit (no exponent), spaces and dashes dropped. */
const accText = (v: Cell): string => {
  if (typeof v === 'number' && Number.isFinite(v)) return Number.isInteger(v) ? BigInt(Math.round(v)).toString() : '';
  return String(v ?? '').replace(/[\s-]/g, '').replace(/^'/, '').toUpperCase();
};
const EMPLOYER = /employer|\ber\b|company|mgmt|management|\(er\)/;
/** Header words for each column. The first match wins; `not` keeps employer columns and totals out. */
const COLS: { key: Col; re: RegExp; not?: RegExp }[] = [
  { key: 'code', re: /emp(loyee)? ?(code|id|no)|^e ?code$|^code$|^id$|staff ?(code|id)|^ec$/ },
  { key: 'name', re: /name/, not: /father|husband|bank|branch/ },
  { key: 'ifsc', re: /ifsc/ },
  { key: 'account', re: /bank ?(a ?\/? ?c|acc|account)|^(a ?\/? ?c|acc(ount)?) ?(no|number|num)?$|account ?(no|number)/, not: /ifsc|\bpf\b|esi|uan|name|branch/ },
  { key: 'dept', re: /dep(t|artment)|division|location|unit|cost cent/ },
  { key: 'days', re: /paid days|payable days|present|days worked|^days$|\bpd$/ },
  { key: 'gross', re: /earned gross|gross earn|total earn|earned salary|gross ?(salary|pay)?$|^gross/, not: /rate|fixed|monthly ctc|^ctc/ },
  { key: 'basic', re: /basic/, not: /rate|fixed/ },
  { key: 'pf', re: /\b(e?pf)\b|provident/, not: EMPLOYER },
  { key: 'esi', re: /\besic?\b/, not: EMPLOYER },
  { key: 'tds', re: /\btds\b|income ?tax|i ?tax/ },
  { key: 'pt', re: /prof(essional)? ?tax|^p ?tax$|^pt$/ },
  { key: 'advance', re: /advance|loan|\badv\b|emi/ },
  { key: 'other', re: /other ded|fine|penalt|canteen|lwf|welfare|\bmisc|late com/ },
  { key: 'net', re: /net ?(pay|salary|amount|payable)|take ?home|^net$|in hand/ },
];

export interface SheetRead { rows: Employee[]; skipped: number; error?: string; cols: Partial<Record<Col, string>> }

/** Salary sheet rows → employees. The header row is found by its words (Name + Gross or Net). Total rows are skipped. */
export function parseSalarySheet(rows: Cell[][], file: string): SheetRead {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    // A two-row header ("DEDUCTIONS" over "EPF", "NET" over "PAY"): a word in the row above joins the column's own word.
    const above = i > 0 ? rows[i - 1] ?? [] : [];
    const h = rows[i].map((c, j) => (norm(c) && norm(above[j]) ? `${norm(above[j])} ${norm(c)}` : norm(c)));
    const at: Partial<Record<Col, number>> = {};
    for (const c of COLS) {
      // "Earned gross" is preferred over a plain "Gross" (the fixed rate) when both are there.
      const hits = h.map((x, j) => ({ x, j })).filter(({ x, j }) => x && c.re.test(x) && !(c.not && c.not.test(x)) && !Object.values(at).includes(j));
      if (!hits.length) continue;
      // Gross: "earned" over the rate. Basic: the last Basic column (a sheet shows the basic rate first, then the basic earned).
      const best = c.key === 'gross' ? hits.find((t) => /earn/.test(t.x)) ?? hits[0] : c.key === 'basic' ? hits[hits.length - 1] : hits[0];
      at[c.key] = best.j;
    }
    if (at.name === undefined || (at.gross === undefined && at.net === undefined)) continue;
    const out: Employee[] = [];
    let skipped = 0;
    const seen = new Map<string, number>();
    for (const r of rows.slice(i + 1)) {
      const get = (k: Col) => (at[k] === undefined ? undefined : r[at[k]!]);
      const name = String(get('name') ?? '').replace(/\s+/g, ' ').trim();
      if (!name || /^(grand )?total|^sub ?total|^net total/i.test(name)) { if (r.some((x) => String(x ?? '').trim())) skipped++; continue; }
      const e = {
        code: String(get('code') ?? '').trim(), name, dept: String(get('dept') ?? '').trim(),
        days: at.days === undefined ? null : num(get('days')),
        gross: num(get('gross')), basic: num(get('basic')), pf: num(get('pf')), esi: num(get('esi')), tds: num(get('tds')),
        pt: num(get('pt')), advance: num(get('advance')), other: num(get('other')), net: num(get('net')),
      };
      const acc = at.account === undefined ? '' : accText(get('account'));
      const ifsc = at.ifsc === undefined ? '' : String(get('ifsc') ?? '').replace(/\s/g, '').toUpperCase();
      // Sheets with only one of gross / net: work out the other from the deductions.
      const ded = e.pf + e.esi + e.tds + e.pt + e.advance + e.other;
      if (!e.gross && e.net) e.gross = r2(e.net + ded);
      if (!e.net && e.gross) e.net = r2(e.gross - ded);
      if (!e.gross && !e.net) { skipped++; continue; }
      const key = (e.code || name).toUpperCase();
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      out.push({ id: `e-${key.replace(/[^A-Z0-9]+/g, '-')}${n > 1 ? `-${n}` : ''}`, ...e, ...(acc ? { account: acc } : {}), ...(ifsc ? { ifsc } : {}), file });
    }
    const cols = Object.fromEntries(Object.entries(at).map(([k, j]) => [k, String(rows[i][j as number] ?? '')])) as SheetRead['cols'];
    return { rows: out, skipped, cols };
  }
  return { rows: [], skipped: 0, cols: {}, error: 'No header row found. The sheet needs an Employee name column and a Gross or Net pay column.' };
}

/** Which sheet of a workbook is the salary sheet: an "on roll salary" sheet first, then any "salary" sheet that is not attendance or
 *  ex gratia, else the first sheet. Off-roll and contractor sheets are not booked employee by employee in Tally. */
export function pickSalarySheet(names: string[]): number {
  const i1 = names.findIndex((n) => /on ?roll/i.test(n) && /salary|wage|pay/i.test(n));
  if (i1 >= 0) return i1;
  const i2 = names.findIndex((n) => /salary|wage|payroll|pay ?register/i.test(n) && !/attendance|ex ?gratia|off ?roll|contract/i.test(n));
  return i2 >= 0 ? i2 : 0;
}

export interface AdvanceRow { name: string; code: string; recover: number; given: number }
/** Advances sheet: employee + the amount to recover this month (and the amount given, when shown). */
export function parseAdvances(rows: Cell[][]): { rows: AdvanceRow[]; error?: string } {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const h = rows[i].map(norm);
    const name = h.findIndex((x) => /name/.test(x) && !/father|bank/.test(x));
    if (name < 0) continue;
    const code = h.findIndex((x) => /emp(loyee)? ?(code|id|no)|^code$/.test(x));
    const recover = h.findIndex((x) => /recover|deduct|emi|installment|instalment|this month/.test(x));
    const given = h.findIndex((x) => /given|paid|advance amount|sanction/.test(x));
    const amount = h.findIndex((x) => /amount|advance/.test(x));
    const col = recover >= 0 ? recover : amount;
    if (col < 0) continue;
    const out: AdvanceRow[] = [];
    for (const r of rows.slice(i + 1)) {
      const n = String(r[name] ?? '').replace(/\s+/g, ' ').trim();
      if (!n || /total/i.test(n)) continue;
      const rec = num(r[col]);
      if (!rec && !(given >= 0 && num(r[given]))) continue;
      out.push({ name: n, code: code >= 0 ? String(r[code] ?? '').trim() : '', recover: rec, given: given >= 0 && given !== col ? num(r[given]) : 0 });
    }
    return { rows: out };
  }
  return { rows: [], error: 'No header row found. The advances sheet needs Employee name and an Amount (or Recovery) column.' };
}

const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
/** The key an employee's hand-picked ledger is kept under (SalarySettings.ledgerFor). */
export const nameKey = key;
/** Advance recoveries from the advances sheet go onto the employees whose sheet row shows none. */
export function applyAdvances(emps: Employee[], adv: AdvanceRow[]): { emps: Employee[]; unmatched: AdvanceRow[] } {
  const unmatched: AdvanceRow[] = [];
  const out = emps.map((e) => ({ ...e }));
  for (const a of adv) {
    const e = out.find((x) => (a.code && x.code && key(x.code) === key(a.code)) || key(x.name) === key(a.name));
    if (!e) { if (a.recover) unmatched.push(a); continue; }
    if (!e.advance && a.recover) { e.advance = a.recover; e.net = r2(e.net - a.recover); }
  }
  return { emps: out, unmatched };
}

// ---------------------------------------------------------------------------------------------------------------------------

export interface SalarySettings {
  voucherType: string;
  expense: string;
  byDept: Record<string, string>;
  payable: string;
  /** Net pay to each employee's own ledger (name match in Tally), else to the one payable ledger. */
  perEmployee: boolean;
  pf: string; esi: string; tds: string; pt: string; advance: string; other: string;
  /** Names or codes left out (directors, off-roll staff). */
  leaveOut: string[];
  /** One Journal per employee, as the books do it ("Journal - Manf. Salary" per person), from each employee's last salary Journal. */
  onePerEmployee?: boolean;
  /** Employee (sheet name, upper case) → their Tally ledger, picked by hand; kept for next month. */
  ledgerFor?: Record<string, string>;
}
export const DEFAULT_SETTINGS: SalarySettings = {
  voucherType: 'Journal', expense: 'Salary & Wages', byDept: {}, payable: 'Salary Payable', perEmployee: false,
  pf: 'PF Payable (Employee Share)', esi: 'ESI Payable (Employee Share)', tds: 'TDS Payable - 192 (Salary)', pt: 'Professional Tax Payable',
  advance: 'Staff Advance', other: 'Other Salary Deductions', leaveOut: ['Hargun', 'Jagjit'],
};

/** Tally masters (ledgers) and the voucher types the Day Books use. The tool never makes a ledger or a voucher type. */
export interface EmployeePattern { type: string; expense: string; pf?: string; esi?: string; late?: string; date: string }
export interface SalaryCtx { ledgers: string[]; types?: string[]; patterns?: Record<string, EmployeePattern> }
/** One employee's Journal (one-per-employee mode). */
export interface SalaryPart { employee: Employee; type: string; ledger: string; lines: Line[]; from?: string }
export interface Line { side: 'Dr' | 'Cr'; ledger: string; amount: number; what: string }
export interface RowCheck { id: string; issues: string[]; left: boolean; why?: string }
export interface SalaryVoucher {
  lines: Line[]; rows: RowCheck[]; issues: string[]; dr: number; cr: number;
  /** Ledgers the voucher needs that Tally does not have (to create in Tally by hand). */
  toCreate: string[];
  included: Employee[]; leftOut: Employee[]; totals: Record<'gross' | 'pf' | 'esi' | 'tds' | 'pt' | 'advance' | 'other' | 'net', number>;
  /** One-per-employee mode: the Journals. `lines` is then their sum by ledger. */
  parts?: SalaryPart[];
}

const LEFT_RE = (s: SalarySettings) => s.leaveOut.map((x) => x.trim()).filter(Boolean);
export function isLeftOut(e: Employee, s: SalarySettings, choice?: boolean): { left: boolean; why?: string } {
  if (choice !== undefined) return { left: choice, why: choice ? 'Left out by hand.' : undefined };
  const hit = LEFT_RE(s).find((w) => key(e.name).includes(key(w)) || (e.code && key(e.code) === key(w)));
  return hit ? { left: true, why: `Matches "${hit}" in the leave-out list (directors, off-roll staff).` } : { left: false };
}

/** Two name words are the same: equal, or one letter apart once doubled vowels and v/w are folded ("Aakash" / "Akash",
 *  "Bhagwati" / "Bhagvati"). */
const fold = (w: string) => w.replace(/W/g, 'V').replace(/([AEIOU])\1+/g, '$1').replace(/H(?=[^AEIOU]|$)/g, '');
function nearWord(a: string, b: string): boolean {
  if (a === b) return true;
  const x = fold(a), y = fold(b);
  if (x === y) return true;
  if (Math.min(x.length, y.length) < 5 || Math.abs(x.length - y.length) > 1) return false;
  let i = 0; while (i < x.length && x[i] === y[i]) i++;
  return x.slice(i + (x.length >= y.length ? 1 : 0)) === y.slice(i + (y.length >= x.length ? 1 : 0));
}
const SKIP_LEDGER = /advance|loan|payable|imprest|reimburse/i;

/** Find an employee's own ledger in Tally by name. Exact first; then a ledger that holds every word of the sheet name (or near
 *  spellings: "Akash" = "AAKASH", "Bhagwati" = "Bhagvati"), words in brackets ignored ("Asha" = "Asha (Helper)"). Only one
 *  ledger may fit: two fits ("Mira Devi (Packing)", "Mira Devi (Stores)") = null, `ambiguous` names them. */
export function employeeLedger(name: string, ledgers: string[], ambiguous?: string[]): string | null {
  const k = key(name);
  const exact = ledgers.find((l) => key(l) === k);
  if (exact) return exact;
  const words = k.split(' ').filter(Boolean);
  if (!words.length) return null;
  const fits = ledgers.filter((l) => {
    if (SKIP_LEDGER.test(l)) return false;
    const lw = key(l.replace(/\(.*?\)/g, ' ')).split(' ').filter(Boolean);
    return words.every((w) => lw.some((x) => nearWord(w, x))) && (words.length > 1 || lw.length <= 2);
  });
  if (fits.length === 1) return fits[0];
  if (fits.length > 1 && ambiguous) ambiguous.push(...fits);
  return null;
}

export function buildSalaryVoucher(emps: Employee[], s: SalarySettings, ctx: SalaryCtx, leave: Record<string, boolean> = {}): SalaryVoucher {
  const rows: RowCheck[] = [];
  const included: Employee[] = [];
  const leftOut: Employee[] = [];
  for (const e of emps) {
    const lo = isLeftOut(e, s, leave[e.id]);
    const issues: string[] = [];
    const ded = r2(e.pf + e.esi + e.tds + e.pt + e.advance + e.other);
    if (Math.abs(r2(e.gross - ded) - e.net) > 1) issues.push(`Gross ${e.gross} less deductions ${ded} is not the net pay ${e.net}. Check the row.`);
    if (e.basic && e.pf > Math.round(e.basic * 0.12) + 1) issues.push('PF is more than 12% of basic. Check the PF.');
    if (e.esi && e.gross > 21000) issues.push('ESI is deducted, but the gross is above ₹21,000. Check the ESI.');
    if (e.net < 0) issues.push('Net pay is below 0. Check the advance recovery.');
    rows.push({ id: e.id, issues, left: lo.left, why: lo.why });
    (lo.left ? leftOut : included).push(e);
  }
  const sum = (k: keyof Employee) => r2(included.reduce((a, e) => a + (e[k] as number), 0));
  const totals = { gross: sum('gross'), pf: sum('pf'), esi: sum('esi'), tds: sum('tds'), pt: sum('pt'), advance: sum('advance'), other: sum('other'), net: sum('net') };
  if (s.onePerEmployee) return perEmployeeVouchers(included, leftOut, rows, totals, s, ctx);
  const lines: Line[] = [];
  // Dr: salary expense by department (a department with its own ledger), the rest to the default salary ledger.
  const byLedger = new Map<string, number>();
  for (const e of included) {
    const l = (e.dept && s.byDept[e.dept]?.trim()) || s.expense;
    byLedger.set(l, r2((byLedger.get(l) ?? 0) + e.gross));
  }
  for (const [ledger, amount] of byLedger) if (amount) lines.push({ side: 'Dr', ledger, amount, what: 'Gross salary earned' });
  // Cr: deductions.
  const cr = (ledger: string, amount: number, what: string) => { if (amount > 0) lines.push({ side: 'Cr', ledger, amount: r2(amount), what }); };
  cr(s.pf, totals.pf, 'Employee PF deducted');
  cr(s.esi, totals.esi, 'Employee ESI deducted');
  cr(s.tds, totals.tds, 'TDS on salary (192) deducted');
  cr(s.pt, totals.pt, 'Professional tax deducted');
  cr(s.other, totals.other, 'Other deductions');
  // Advances: to the employee's own advance ledger when Tally has one ("<name> Advance" / "Advance - <name>"), else the staff advance ledger.
  const advMap = new Map<string, number>();
  for (const e of included.filter((x) => x.advance > 0)) {
    const own = ctx.ledgers.find((l) => /advance|loan/i.test(l) && key(l).includes(key(e.name)));
    const l = own ?? s.advance;
    advMap.set(l, r2((advMap.get(l) ?? 0) + e.advance));
  }
  for (const [l, a] of advMap) cr(l, a, 'Advance recovered');
  // Net pay.
  const missingOwn: string[] = [];
  if (s.perEmployee) {
    for (const e of included) {
      const own = employeeLedger(e.name, ctx.ledgers);
      if (!own) missingOwn.push(e.name);
      cr(own ?? e.name, e.net, `Net pay · ${e.name}`);
    }
  } else cr(s.payable, totals.net, `Net pay · ${included.length} employees`);

  const dr = r2(lines.filter((l) => l.side === 'Dr').reduce((a, l) => a + l.amount, 0));
  const crT = r2(lines.filter((l) => l.side === 'Cr').reduce((a, l) => a + l.amount, 0));
  const issues: string[] = [];
  if (!included.length) issues.push('No employee is in the voucher.');
  if (Math.abs(dr - crT) >= 0.01) issues.push(`Debit ₹${dr} and credit ₹${crT} are not equal. Fix the rows marked in the list.`);
  const bad = rows.filter((r) => !r.left && r.issues.length).length;
  if (bad) issues.push(`${bad} employee row(s) have a problem.`);
  if (missingOwn.length) issues.push(`No Tally ledger for ${missingOwn.length} employee(s): ${missingOwn.slice(0, 5).join(', ')}${missingOwn.length > 5 ? ' …' : ''}. Create them, or pay to one Salary Payable ledger.`);
  const toCreate: string[] = [];
  if (ctx.ledgers.length) {
    const known = new Set(ctx.ledgers);
    const miss = [...new Set(lines.map((l) => l.ledger))].filter((l) => !known.has(l));
    toCreate.push(...miss);
    for (const l of miss.filter((x) => !missingOwn.includes(x))) issues.push(`The ledger "${l}" is not in Tally. Create it in Tally first, or pick another.`);
  }
  if (ctx.types?.length && !ctx.types.some((t) => t.toLowerCase() === s.voucherType.toLowerCase())) issues.push(`The voucher type "${s.voucherType}" is not in Tally. Pick a voucher type Tally has.`);
  if (!/journal/i.test(s.voucherType) || /sales|purchase|note|payment|receipt|contra/i.test(s.voucherType)) issues.push(`The voucher type "${s.voucherType}" is not a Journal type. The salary voucher must be a Journal.`);
  return { lines, rows, issues, dr, cr: crT, included, leftOut, totals, toCreate };
}

/** One Journal per employee, as the books book salary: Dr the salary expense (gross), Cr PF, ESI, TDS, PT, the late-coming /
 *  other deduction, an own advance ledger when Tally has one, and Cr the employee's own ledger with the rest. An advance paid to the
 *  employee's own ledger is NOT in the Journal: it already sits as a debit on that ledger and the salary payment settles the
 *  difference (how the books do it: salary booked in full, the payment is the net of the advance). Each employee's voucher type and
 *  ledgers come from their last salary Journal in the books; a new employee takes the settings. */
function perEmployeeVouchers(included: Employee[], leftOut: Employee[], rows: RowCheck[], totals: SalaryVoucher['totals'], s: SalarySettings, ctx: SalaryCtx): SalaryVoucher {
  const parts: SalaryPart[] = [];
  const issues: string[] = [];
  const missing: string[] = [];
  const knownType = (t: string) => !ctx.types?.length || ctx.types.some((x) => x.toLowerCase() === t.toLowerCase());
  for (const e of included) {
    const amb: string[] = [];
    const picked = s.ledgerFor?.[key(e.name)];
    // Two ledgers fit: the one that had a salary Journal (last month's pattern) wins.
    const own = picked || employeeLedger(e.name, ctx.ledgers, amb) || (amb.filter((l) => ctx.patterns?.[l]).length === 1 ? amb.find((l) => ctx.patterns?.[l])! : null);
    const pat = own ? ctx.patterns?.[own] : undefined;
    const ledger = own ?? e.name;
    if (!own && amb.length) issues.push(`${e.name}: ${amb.length} Tally ledgers fit (${amb.join(', ')}). Pick one.`);
    else if (!own) missing.push(e.name);
    const type = pat && knownType(pat.type) ? pat.type : s.voucherType;
    const lines: Line[] = [];
    const cr = (l: string, a: number, what: string) => { if (a > 0) lines.push({ side: 'Cr', ledger: l, amount: r2(a), what }); };
    lines.push({ side: 'Dr', ledger: pat?.expense ?? ((e.dept && s.byDept[e.dept]?.trim()) || s.expense), amount: r2(e.gross), what: `Gross salary · ${e.name}` });
    cr(pat?.pf ?? s.pf, e.pf, 'Employee PF deducted');
    cr(pat?.esi ?? s.esi, e.esi, 'Employee ESI deducted');
    cr(s.tds, e.tds, 'TDS on salary (192) deducted');
    cr(s.pt, e.pt, 'Professional tax deducted');
    cr(pat?.late ?? s.other, e.other, 'Late coming / other deduction');
    const advLedger = e.advance > 0 ? ctx.ledgers.find((l) => /advance|loan/i.test(l) && key(l).includes(key(e.name))) : undefined;
    if (advLedger) cr(advLedger, e.advance, 'Advance recovered');
    const toEmployee = r2(e.gross - e.pf - e.esi - e.tds - e.pt - e.other - (advLedger ? e.advance : 0));
    cr(ledger, toEmployee, e.advance > 0 && !advLedger ? `Salary payable · advance ${e.advance} stays on this ledger: pay ${e.net}` : 'Salary payable');
    parts.push({ employee: e, type, ledger, lines, from: pat ? `As ${pat.date}` : undefined });
    if (pat && !knownType(pat.type)) issues.push(`${e.name}: the voucher type "${pat.type}" is not in Tally now. The settings type is used.`);
  }
  const sumBy = new Map<string, Line>();
  for (const l of parts.flatMap((p) => p.lines)) {
    const k = `${l.side}|${l.ledger}`;
    const cur = sumBy.get(k);
    sumBy.set(k, cur ? { ...cur, amount: r2(cur.amount + l.amount) } : { ...l, what: l.side === 'Dr' ? 'Gross salary earned' : l.what.replace(/ ·.*$/, '') });
  }
  // Employee ledgers in the summary: one line "Salary payable · N employees".
  const lines = [...sumBy.values()];
  const dr = r2(lines.filter((l) => l.side === 'Dr').reduce((a, l) => a + l.amount, 0));
  const crT = r2(lines.filter((l) => l.side === 'Cr').reduce((a, l) => a + l.amount, 0));
  if (!included.length) issues.push('No employee is in the voucher.');
  const bad = rows.filter((r) => !r.left && r.issues.length).length;
  if (bad) issues.push(`${bad} employee row(s) have a problem.`);
  if (missing.length) issues.push(`No Tally ledger for ${missing.length} employee(s): ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' …' : ''}. Create them in Tally first.`);
  const toCreate: string[] = [];
  if (ctx.ledgers.length) {
    const known = new Set(ctx.ledgers);
    const miss = [...new Set(lines.map((l) => l.ledger))].filter((l) => !known.has(l));
    toCreate.push(...miss);
    for (const l of miss.filter((x) => !missing.includes(x))) issues.push(`The ledger "${l}" is not in Tally. Create it in Tally first, or pick another.`);
  }
  for (const p of parts) if (!/jou?n?r/i.test(p.type) || /sales|purchase|note|payment|receipt|contra/i.test(p.type)) issues.push(`${p.employee.name}: the voucher type "${p.type}" is not a Journal type.`);
  return { lines, rows, issues: [...new Set(issues)], dr, cr: crT, included, leftOut, totals, toCreate, parts };
}

export const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

// ---------------------------------------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export const TALLY_COMPANY = 'Heatronics Medical Devices Private Limited';

/** The salary Journal as Tally import XML (Dr ISDEEMEDPOSITIVE Yes with a negative AMOUNT; dated the last day of the month). */
export function salaryXml(v: SalaryVoucher, s: SalarySettings, month: string, monthLabel: string, company = TALLY_COMPANY): string {
  const d = lastDay(month).replace(/-/g, '');
  if (v.parts?.length) {
    const one = (p: SalaryPart) => {
      const rows = p.lines.map((l) => {
        const dr = l.side === 'Dr';
        return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${dr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`
          + `<ISPARTYLEDGER>${l.ledger === p.ledger ? 'Yes' : 'No'}</ISPARTYLEDGER><AMOUNT>${(dr ? -l.amount : l.amount).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
      }).join('');
      return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(p.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
        + `<DATE>${d}</DATE><EFFECTIVEDATE>${d}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(p.type)}</VOUCHERTYPENAME><PARTYLEDGERNAME>${esc(p.ledger)}</PARTYLEDGERNAME>`
        + `<NARRATION>${esc(`Being salary booked for the month of ${monthLabel}`)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${rows}</VOUCHER></TALLYMESSAGE>`;
    };
    return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
      + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`
      + `<REQUESTDATA>\n${v.parts.map(one).join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
  }
  const rows = v.lines.map((l) => {
    const dr = l.side === 'Dr';
    return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${dr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${(dr ? -l.amount : l.amount).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
  }).join('');
  const narration = `Salary for ${monthLabel}: ${v.included.length} employees, gross ${v.totals.gross.toFixed(2)}, net ${v.totals.net.toFixed(2)}. Employer PF / ESI booked separately.`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
    + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>`
    + `<REQUESTDATA>\n<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${esc(s.voucherType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`
    + `<DATE>${d}</DATE><EFFECTIVEDATE>${d}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(s.voucherType)}</VOUCHERTYPENAME>`
    + `<NARRATION>${esc(narration)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${rows}</VOUCHER></TALLYMESSAGE>\n`
    + `</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}

type C = string | number;
export interface GuideSheet { name: string; rows: C[][] }
export function salaryGuide(v: SalaryVoucher, monthLabel: string, rowsById: Map<string, RowCheck>): GuideSheet[] {
  const steps: C[][] = [
    [`Check guide: salary voucher for ${monthLabel}`],
    [`${v.included.length} employees in the voucher. ${v.leftOut.length} left out (see the last sheet).`],
    [],
    ['Step', 'Do this', 'Done (tick)'],
    ...[
      'Make a Tally backup before the import.',
      'In TallyPrime, open Gateway of Tally > Import > Transactions. Select the XML file.',
      v.parts ? `Open Day Book on the last day of the month. Find the ${v.parts.length} salary Journals (one per employee).` : 'Open Day Book on the last day of the month. Find the salary Journal.',
      `Check the salary expense total: ${v.totals.gross.toFixed(2)}.`,
      `Check PF ${v.totals.pf.toFixed(2)}, ESI ${v.totals.esi.toFixed(2)}, TDS ${v.totals.tds.toFixed(2)} on their payable ledgers.`,
      `Check the net pay total: ${v.totals.net.toFixed(2)}.`,
      'Book the employer PF and ESI share as its own task. Do not add them to this voucher.',
      'Write the result in the "Done" column. Send the file to Hargun.',
    ].map((t, i) => [i + 1, t, '']),
  ];
  const head = ['Code', 'Name', 'Department', 'Days', 'Gross', 'PF', 'ESI', 'TDS', 'PT', 'Advance', 'Other', 'Net', 'Check'];
  const row = (e: Employee) => [e.code, e.name, e.dept, e.days ?? '', e.gross, e.pf, e.esi, e.tds, e.pt, e.advance, e.other, e.net, (rowsById.get(e.id)?.issues ?? []).join(' ')];
  return [
    { name: 'Steps', rows: steps },
    { name: 'Voucher', rows: [['Dr / Cr', 'Ledger', 'Amount', 'What'], ...v.lines.map((l) => [l.side, l.ledger, l.amount, l.what]), ['Total', '', v.dr, '']] },
    ...(v.parts ? [{ name: 'Journals', rows: [['Employee', 'Voucher type', 'Dr / Cr', 'Ledger', 'Amount'], ...v.parts.flatMap((p) => p.lines.map((l) => [p.employee.name, p.type, l.side, l.ledger, l.amount]))] }] : []),
    { name: 'Employees', rows: [head, ...v.included.map(row), ['Total', '', '', '', v.totals.gross, v.totals.pf, v.totals.esi, v.totals.tds, v.totals.pt, v.totals.advance, v.totals.other, v.totals.net, '']] },
    { name: 'Left out', rows: [[...head, 'Why'], ...v.leftOut.map((e) => [...row(e), rowsById.get(e.id)?.why ?? ''])] },
  ];
}
