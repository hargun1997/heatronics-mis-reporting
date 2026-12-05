// Bulk upload of people (Employees page → Upload people; founder 5 Dec 2026). Pure. Tested in server/test/hrmsBulk.test.ts.
// Reads two kinds of sheet:
//   1. The template (`templateSheet`): one row a person, columns by their words.
//   2. Jitin & Co.'s monthly workbook as it is: ON ROLL SALARY SHEET (EC, name, designation, DOJ, basic / HRA / conv / other rates,
//      EPF / ESI > 0 = PF / ESI on) and OFF ROLL / CONTRACTOR SALARY SHEET (name, gross rate).
// A row matches an existing person by employee code, else by name. An update only fills what the sheet gives: it never empties a field,
// and never touches documents, exit or status. A new person from Jitin's sheet is Active (already working); from the template, Joining.
import { blankEmployee, GRADES, nameKey, type EmpType, type Employee } from './model';

export type Cell = string | number | boolean | Date | null | undefined;
export interface BulkRow {
  line: number;
  sheet: string;
  action: 'new' | 'update' | 'skip';
  why?: string;
  /** Fields the sheet gave (for an update: the ones that change). */
  changes: string[];
  employee: Employee;
  /** Problems to fix later (the row still loads). */
  warnings: string[];
}
export interface BulkRead { rows: BulkRow[]; source: 'template' | 'jitin' | 'unknown'; sheets: string[]; error?: string }

const norm = (c: Cell) => String(c ?? '').toLowerCase().replace(/[\s._/-]+/g, ' ').trim();
const text = (c: Cell) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? '').trim());
const num = (c: Cell) => {
  if (typeof c === 'number') return Number.isFinite(c) ? c : 0;
  const n = Number(String(c ?? '').replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
/** A date cell → YYYY-MM-DD: a Date, an Excel serial, 01-Oct-23, 01/10/2023 (day first), 2023-10-01. Empty when not a date. */
export function toIso(c: Cell): string {
  if (c instanceof Date && !isNaN(c.getTime())) return `${c.getFullYear()}-${pad(c.getMonth() + 1)}-${pad(c.getDate())}`;
  if (typeof c === 'number' && c > 20000 && c < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(c ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/ .]([A-Za-z]{3})[A-Za-z]*[-/ .](\d{2,4})$/);
  if (m && MON[m[2].toLowerCase()]) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return `${y}-${pad(MON[m[2].toLowerCase()])}-${pad(+m[1])}`; }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return `${y}-${pad(+m[2])}-${pad(+m[1])}`; }
  return '';
}
const titleCase = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/(^|[\s(])([a-z])/g, (_, a, b) => a + b.toUpperCase());
const code5 = (c: Cell) => { const d = text(c).replace(/\D/g, ''); return d ? d.padStart(5, '0').slice(-6) : ''; };

/** Template columns: [header, field, example]. The header words are what the reader looks for. */
export const TEMPLATE: [string, string, string][] = [
  ['EC', 'code', '00066'], ['Name (as on Aadhaar)', 'name', 'Asha Kumari'], ['Type (On-roll / Off-roll / Contractor)', 'type', 'On-roll'],
  ["Father or husband name", 'relative', 'Ram Lal'], ['Relation (S/o, D/o, W/o)', 'relation', 'W/o'], ['Gender', 'gender', 'Female'],
  ['Date of birth', 'dob', '02-03-1995'], ['Marital status', 'marital', 'Married'], ['Blood group', 'bloodGroup', 'B+'],
  ['Mobile', 'phone', '9999900001'], ['Email', 'email', ''], ['Emergency contact name', 'emergencyName', 'Ram Lal'], ['Emergency mobile', 'emergencyPhone', '9999900002'],
  ['Present address', 'presentAddress', 'Sector 63, Noida'], ['Permanent address', 'permanentAddress', 'Sector 63, Noida'],
  ['Aadhaar last 4 digits', 'aadhaarLast4', '1234'], ['PAN', 'pan', 'ABCPK1234L'], ['UAN', 'uan', ''], ['ESIC number', 'esicNo', ''],
  ['Bank name', 'bankName', 'ICICI Bank'], ['Account number', 'account', '123456789012'], ['IFSC', 'ifsc', 'ICIC0001234'],
  ['Designation', 'designation', 'Operator'], ['Grade', 'grade', 'Skilled'], ['Department', 'department', 'Stitching'], ['Site (Factory / Office)', 'site', 'Factory'],
  ['Date of joining', 'doj', '01-02-2024'], ['Contractor firm', 'contractor', ''], ['Probation months', 'probationMonths', '6'], ['Notice days', 'noticeDays', '30'],
  ['Basic', 'basic', '17110'], ['HRA', 'hra', '0'], ['Conveyance', 'conv', '0'], ['Other allowance', 'other', '0'], ['PF (Yes / No)', 'pfOn', 'Yes'], ['ESI (Yes / No)', 'esiOn', 'Yes'],
  ['Nominee name', 'nomineeName', 'Ram Lal'], ['Nominee relation', 'nomineeRelation', 'Husband'], ['Tally ledger', 'tallyLedger', ''],
];
export function templateSheet(): Cell[][] {
  return [TEMPLATE.map((c) => c[0]), TEMPLATE.map((c) => c[2])];
}
export const TEMPLATE_HELP: string[][] = [
  ['How to fill the people template'],
  ['1. One row for each person. Delete the example row.'],
  ['2. Name and Type are needed. Fill the rest that you have.'],
  ['3. Type: On-roll, Off-roll or Contractor.'],
  ['4. Dates: day first, for example 01-02-2024.'],
  ['5. Aadhaar: write only the last 4 digits.'],
  ['6. Salary: monthly rate in rupees. Off-roll and contractor: put the full rate in Basic.'],
  ['7. A row with an EC that is already on the list changes that person. Empty cells change nothing.'],
  ['8. Upload the file on Employees, People tab, More menu, Upload people.'],
];

const FIELD_OF: { field: string; re: RegExp }[] = [
  { field: 'code', re: /^(ec|emp(loyee)? ?(code|id|no)|code)$/ },
  { field: 'name', re: /^(name|employee name|full name|name as on aadhaar|name full name as per (adhar|aadhaar) card|name \(as on aadhaar\))/ },
  { field: 'type', re: /^type/ },
  { field: 'relative', re: /father|husband/ },
  { field: 'relation', re: /^relation( s o.*)?$|relation \(s/ },
  { field: 'gender', re: /^gender|^sex$/ },
  { field: 'dob', re: /date of birth|^dob$|birth/ },
  { field: 'marital', re: /marital/ },
  { field: 'bloodGroup', re: /blood/ },
  { field: 'phone', re: /^(mobile|phone|contact( no)?|mobile no)$/ },
  { field: 'email', re: /e ?mail/ },
  { field: 'emergencyName', re: /emergency contact name|emergency name/ },
  { field: 'emergencyPhone', re: /emergency (mobile|phone|no)/ },
  { field: 'presentAddress', re: /present address|current address|^address$/ },
  { field: 'permanentAddress', re: /permanent address/ },
  { field: 'aadhaarLast4', re: /aadhaar|adhar/ },
  { field: 'pan', re: /^pan( no| number)?$/ },
  { field: 'uan', re: /^uan/ },
  { field: 'esicNo', re: /esic? (no|number|ip)/ },
  { field: 'bankName', re: /bank name|^bank$/ },
  { field: 'account', re: /account|a c no|bank a c/ },
  { field: 'ifsc', re: /ifsc/ },
  { field: 'designation', re: /^desig|^post$/ },
  { field: 'grade', re: /^grade|skill/ },
  { field: 'department', re: /department|^dept/ },
  { field: 'site', re: /^site/ },
  { field: 'doj', re: /date of joining|^doj$|joining/ },
  { field: 'contractor', re: /contractor/ },
  { field: 'probationMonths', re: /probation/ },
  { field: 'noticeDays', re: /notice/ },
  { field: 'basic', re: /^basic( rate)?$/ },
  { field: 'hra', re: /^hra( rate)?$/ },
  { field: 'conv', re: /^conv(eyance)?( rate)?$/ },
  { field: 'other', re: /^other( allowance)?( rate)?$/ },
  { field: 'gross', re: /^(total )?gross rate$|^gross$/ },
  { field: 'pfOn', re: /^pf( yes no)?$|^pf \(yes/ },
  { field: 'esiOn', re: /^esi( yes no)?$|^esi \(yes/ },
  { field: 'epf', re: /^epf$/ },
  { field: 'esiAmt', re: /^esi$/ },
  { field: 'nomineeName', re: /nominee name/ },
  { field: 'nomineeRelation', re: /nominee relation/ },
  { field: 'tallyLedger', re: /tally ledger/ },
];

/** Column index of each field. The first column that matches wins: Jitin's sheet has the RATE block (BASIC, HRA …) before the earned one. */
function mapHeader(h: Cell[]): Record<string, number> {
  const at: Record<string, number> = {};
  h.forEach((c, j) => {
    const x = norm(c);
    if (!x) return;
    for (const f of FIELD_OF) if (f.re.test(x) && at[f.field] === undefined) { at[f.field] = j; break; }
  });
  return at;
}
const yes = (c: Cell) => /^(y|yes|true|1|on)$/i.test(text(c));
const no = (c: Cell) => /^(n|no|false|0|off)$/i.test(text(c));
function typeOf(c: Cell, sheet: string): EmpType | null {
  const s = `${text(c)} ${sheet}`.toLowerCase();
  if (/contract/.test(s)) return 'contractor';
  if (/off ?-?roll/.test(s)) return 'offroll';
  if (/on ?-?roll/.test(s)) return 'onroll';
  return null;
}
function gradeOf(designation: string): string | null {
  const d = designation.toLowerCase();
  if (/highly skilled/.test(d)) return 'Highly skilled';
  if (/semi ?skilled/.test(d)) return 'Semi skilled';
  if (/un ?skilled/.test(d)) return 'Unskilled';
  if (/skilled/.test(d)) return 'Skilled';
  if (/manager|head|lead/.test(d)) return 'Manager';
  return null;
}

/** Read one sheet's rows into people. `jitin` = Jitin's salary sheet (types from the sheet name, rates from the first block). */
function readRows(rows: Cell[][], sheet: string, existing: Employee[], made: Employee[], startLine = 1): BulkRow[] {
  const hi = rows.findIndex((r) => r.some((c) => /name/.test(norm(c))) && r.filter((c) => norm(c)).length >= 3);
  if (hi < 0) return [];
  const at = mapHeader(rows[hi]);
  if (at.name === undefined) return [];
  const sheetType = typeOf('', sheet);
  const out: BulkRow[] = [];
  const all = () => [...existing, ...made];
  rows.slice(hi + 1).forEach((r, k) => {
    const get = (f: string) => (at[f] === undefined ? undefined : r[at[f]]);
    const name = text(get('name')).replace(/\s+/g, ' ');
    const line = startLine + hi + 1 + k;
    if (!name || !/[a-z]/i.test(name) || /^(grand )?total|^sub ?total|^s ?no/i.test(name) || r.some((c) => /^\s*(grand )?total\b/i.test(text(c)))) return;
    const type = typeOf(get('type'), '') ?? sheetType ?? 'onroll';
    const code = code5(get('code'));
    const key = nameKey(name);
    const match = (code && all().find((e) => e.code === code)) || all().find((e) => nameKey(e.name) === key) || null;
    // A new person starts with no joining date and no grade: only the sheet sets them (never today's date or a guessed grade).
    const base: Employee = match ? { ...match } : { ...blankEmployee(all(), type), doj: '', grade: '', department: '' };
    const warnings: string[] = [];
    const changes: string[] = [];
    const put = <K extends keyof Employee>(k: K, v: Employee[K] | undefined | '' | null, label = String(k)) => {
      if (v === undefined || v === null || v === '' || (typeof v === 'number' && !v && k !== 'hra' && k !== 'conv' && k !== 'other')) return;
      if (JSON.stringify(base[k]) !== JSON.stringify(v)) { base[k] = v as Employee[K]; changes.push(label); }
    };
    put('name', match ? undefined : titleCase(name), 'name');
    if (!match) put('type', type, 'type'); else if (typeOf(get('type'), '') && typeOf(get('type'), '') !== match.type) put('type', typeOf(get('type'), '')!, 'type');
    if (code && code !== base.code) {
      if (all().some((e) => e.code === code && e !== match && e.id !== base.id)) warnings.push(`EC ${code} is used by another person. A new code was given.`);
      else put('code', code, 'EC');
    }
    for (const f of ['relative', 'email', 'emergencyName', 'presentAddress', 'permanentAddress', 'bankName', 'department', 'contractor', 'tallyLedger'] as const) {
      const v = text(get(f));
      put(f, f === 'relative' || f === 'emergencyName' ? (v ? titleCase(v) : '') : v);
    }
    const rel = text(get('relation')).replace(/\s/g, '');
    if (/^(s\/o|d\/o|w\/o)$/i.test(rel)) put('relation', (rel[0].toUpperCase() + '/o') as Employee['relation']);
    const g = text(get('gender')).toLowerCase();
    put('gender', g.startsWith('f') ? 'Female' : g.startsWith('m') ? 'Male' : g ? 'Other' : '');
    const mar = text(get('marital')).toLowerCase();
    put('marital', mar.startsWith('m') ? 'Married' : mar.startsWith('u') || mar.startsWith('s') ? 'Unmarried' : '');
    put('bloodGroup', text(get('bloodGroup')).toUpperCase().slice(0, 4));
    const phone = text(get('phone')).replace(/\D/g, '').slice(-10);
    put('phone', phone);
    put('emergencyPhone', text(get('emergencyPhone')).replace(/\D/g, '').slice(-10));
    const aad = text(get('aadhaarLast4')).replace(/\D/g, '');
    if (aad.length > 4) warnings.push('Full Aadhaar number in the sheet: only the last 4 digits are kept.');
    put('aadhaarLast4', aad.slice(-4));
    put('pan', text(get('pan')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10));
    put('uan', text(get('uan')).replace(/\D/g, '').slice(0, 12));
    put('esicNo', text(get('esicNo')).replace(/\D/g, '').slice(0, 17));
    put('account', text(get('account')).replace(/[^\dA-Za-z]/g, '').slice(0, 20));
    put('ifsc', text(get('ifsc')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11));
    const dob = toIso(get('dob')), doj = toIso(get('doj'));
    if (text(get('dob')) && !dob) warnings.push(`Date of birth "${text(get('dob'))}" is not a date.`);
    if (text(get('doj')) && !doj) warnings.push(`Date of joining "${text(get('doj'))}" is not a date.`);
    put('dob', dob); put('doj', doj);
    const gradeText = text(get('grade'));
    const desig = text(get('designation')).replace(/\s+/g, ' ').trim();
    const desigIsGrade = /^(highly |semi |un ?)?skilled$/i.test(desig);
    const grade = (GRADES as readonly string[]).find((x) => x.toLowerCase() === gradeText.toLowerCase()) ?? gradeOf(gradeText || desig);
    put('grade', grade ?? '');
    // Jitin's sheet puts the skill grade in the designation column ("SKILLED"): that goes to Grade, the designation stays as it was.
    put('designation', desig && !desigIsGrade ? titleCase(desig) : '');
    const site = text(get('site')).toLowerCase();
    put('site', site.startsWith('o') ? 'office' : site.startsWith('f') ? 'factory' : undefined);
    const pm = num(get('probationMonths')), nd = num(get('noticeDays'));
    put('probationMonths', pm || undefined); put('noticeDays', nd || undefined);
    // Pay: the rate block. Off-roll / contractor: the gross rate goes in Basic.
    const basic = num(get('basic')), gross = num(get('gross'));
    if (basic || gross) {
      const b = basic || gross;
      const hra = basic ? num(get('hra')) : 0, conv = basic ? num(get('conv')) : 0, other = basic ? num(get('other')) : 0;
      if (b !== base.basic || hra !== base.hra || conv !== base.conv || other !== base.other) {
        base.basic = b; base.hra = hra; base.conv = conv; base.other = other; changes.push('salary');
      }
    }
    const pf = get('pfOn') !== undefined ? (yes(get('pfOn')) ? true : no(get('pfOn')) ? false : undefined) : get('epf') !== undefined ? num(get('epf')) > 0 : undefined;
    const esi = get('esiOn') !== undefined ? (yes(get('esiOn')) ? true : no(get('esiOn')) ? false : undefined) : get('esiAmt') !== undefined ? num(get('esiAmt')) > 0 : undefined;
    if (base.type !== 'onroll') { if (base.pfOn || base.esiOn) { base.pfOn = false; base.esiOn = false; } }
    else { if (pf !== undefined && pf !== base.pfOn) { base.pfOn = pf; changes.push('PF'); } if (esi !== undefined && esi !== base.esiOn) { base.esiOn = esi; changes.push('ESI'); } }
    if (base.type === 'contractor' && !base.contractor) base.contractor = 'Samarth Man Power';
    const nom = text(get('nomineeName'));
    if (nom && !base.nominees.some((n) => nameKey(n.name) === nameKey(nom))) {
      base.nominees = [...base.nominees, { name: titleCase(nom), relation: text(get('nomineeRelation')), dob: '', share: base.nominees.length ? 0 : 100, address: '' }];
      changes.push('nominee');
    }
    if (!match && !base.doj) warnings.push('No date of joining: add it on the person.');
    if (base.type !== 'contractor' && !base.basic) warnings.push('No salary rate.');
    const dup = out.find((o) => o.employee.id === base.id);
    if (dup) { out.push({ line, sheet, action: 'skip', why: `Same person as line ${dup.line}.`, changes: [], employee: base, warnings }); return; }
    if (!match) made.push(base);
    out.push({ line, sheet, action: match ? (changes.length ? 'update' : 'skip') : 'new', why: match && !changes.length ? 'Already up to date.' : undefined, changes, employee: base, warnings });
  });
  return out;
}

/** Read a workbook: { sheet name → rows }. Jitin's workbook: only its salary sheets (attendance sheets are not people lists). */
export function readPeopleWorkbook(sheets: { name: string; rows: Cell[][] }[], existing: Employee[], opts: { now?: string } = {}): BulkRead {
  const jitin = sheets.filter((s) => /salary sheet/i.test(s.name) && !/attendance|ex ?gratia/i.test(s.name));
  const pick = jitin.length ? jitin : sheets.filter((s) => !/read ?me|how to|help/i.test(s.name)).slice(0, 1);
  if (!pick.length) return { rows: [], source: 'unknown', sheets: [], error: 'No sheet with people found.' };
  const made: Employee[] = [];
  // On-roll first, so its EC codes are taken before off-roll people get new ones.
  const order = pick.slice().sort((a, b) => Number(/on ?roll/i.test(b.name)) - Number(/on ?roll/i.test(a.name)));
  const rows = order.flatMap((s) => readRows(s.rows, s.name, existing, made));
  const now = opts.now ?? new Date().toISOString();
  for (const r of rows) {
    if (r.action === 'new') { r.employee.status = jitin.length ? 'active' : 'joining'; r.employee.createdAt = now; r.employee.updatedAt = now; }
  }
  if (!rows.length) return { rows, source: jitin.length ? 'jitin' : 'unknown', sheets: pick.map((s) => s.name), error: 'No header row with a Name column found.' };
  return { rows, source: jitin.length ? 'jitin' : 'template', sheets: pick.map((s) => s.name) };
}
