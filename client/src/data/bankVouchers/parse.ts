// Bank statement reader (bank vouchers page). Pure: rows of cells in (from the browser's Excel / CSV reader), lines out.
// Finds the header row by its words, so Central Bank (header on row 14: Post Date · Account Description · Debit · Credit ·
// Balance), HDFC (Date · Narration · Chq./Ref.No. · Withdrawal Amt. · Deposit Amt. · Closing Balance) and ICICI (Transaction
// Date · Transaction Remarks · Withdrawal Amount · Deposit Amount · Balance) all read without a mapping step.
// Dates are day-first. A single Amount column with a Dr / Cr column also works. Tested in server/test/bankVouchers.test.ts.

export interface StmtLine {
  id: string;
  date: string; // YYYY-MM-DD
  narration: string;
  ref: string;
  /** Money in = +, out = − (₹). */
  amount: number;
  balance: number | null;
  file: string;
}
export type Cell = string | number | boolean | Date | null | undefined;

const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

/** A statement date (Date, Excel serial, dd/mm/yy, dd-mm-yyyy, dd-Mon-yy, yyyy-mm-dd) → YYYY-MM-DD, '' when not a date. */
export function readDate(v: Cell): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{2,4})\b/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const mo = Number(m[2]), d = Number(m[1]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  m = /^(\d{1,2})[- ]([A-Za-z]{3,4})[- ,]*(\d{2,4})\b/.exec(s);
  if (m && MON[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${pad(MON[m[2].toLowerCase()])}-${pad(Number(m[1]))}`;
  }
  return '';
}

/** "1,23,456.50", "1234.5 Cr", "(500.00)", "-" → number (0 when blank). */
export function readAmount(v: Cell): number {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[₹,\s]|INR/gi, '');
  if (!s || s === '-') return 0;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  const n = Number(s.replace(/[()]|-|cr|dr/gi, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
}

interface Cols { date: number; narration: number; ref: number; debit: number; credit: number; amount: number; drcr: number; balance: number }
const find = (h: string[], re: RegExp, not?: RegExp) => h.findIndex((c) => re.test(c) && !(not && not.test(c)));

/** Header row and column positions, or null when no row looks like a statement header. */
export function findHeader(rows: Cell[][]): { at: number; cols: Cols } | null {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const h = rows[i].map((c) => String(c ?? '').toLowerCase().replace(/\s+/g, ' ').trim());
    const date = (() => {
      const pref = find(h, /^(txn |tran |transaction |post(ing)? )date|^date$|^tran date/);
      return pref >= 0 ? pref : find(h, /date/, /value/);
    })();
    if (date < 0) continue;
    const debit = find(h, /withdrawal|debit|^dr\.?$|paid out/, /dr\s*\/\s*cr|card/);
    const credit = find(h, /deposit|credit|^cr\.?$|paid in/, /dr\s*\/\s*cr|card/);
    const amount = find(h, /^amount|txn amount|transaction amount/);
    const drcr = find(h, /dr\s*\/\s*cr|cr\s*\/\s*dr|^type$|debit\/credit/);
    if (!((debit >= 0 && credit >= 0) || (amount >= 0 && drcr >= 0))) continue;
    return {
      at: i,
      cols: {
        date, debit, credit, amount, drcr,
        narration: find(h, /narration|particular|description|remark|details/),
        ref: find(h, /chq|cheque|ref|utr|instrument/),
        balance: find(h, /balance/),
      },
    };
  }
  return null;
}

/** Short stable id for a line (same line read twice = same id). */
function hash(s: string): string {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
  return (x >>> 0).toString(36);
}

/** Statement rows → lines. Rows with no date or no money are skipped (opening balance, totals, page footers). */
export function parseStatement(rows: Cell[][], file: string): { lines: StmtLine[]; skipped: number; error?: string } {
  const hd = findHeader(rows);
  if (!hd) return { lines: [], skipped: 0, error: 'No header row found. The file needs Date, Narration, Withdrawal and Deposit columns.' };
  const c = hd.cols;
  const seen = new Map<string, number>();
  const lines: StmtLine[] = [];
  let skipped = 0;
  for (const r of rows.slice(hd.at + 1)) {
    const date = readDate(r[c.date]);
    let amount = 0;
    if (c.debit >= 0 && c.credit >= 0) amount = Math.abs(readAmount(r[c.credit])) - Math.abs(readAmount(r[c.debit]));
    else if (c.amount >= 0) {
      const a = Math.abs(readAmount(r[c.amount]));
      amount = /^d/i.test(String(r[c.drcr] ?? '').trim()) ? -a : a;
    }
    amount = Math.round(amount * 100) / 100;
    if (!date || !amount) { if (r.some((x) => String(x ?? '').trim())) skipped++; continue; }
    const narration = c.narration >= 0 ? String(r[c.narration] ?? '').replace(/\s+/g, ' ').trim() : '';
    const ref = c.ref >= 0 ? String(r[c.ref] ?? '').trim().replace(/^0+$/, '') : '';
    const balance = c.balance >= 0 && String(r[c.balance] ?? '').trim() ? readAmount(r[c.balance]) : null;
    const key = `${date}|${amount}|${narration}|${ref}|${balance ?? ''}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    lines.push({ id: `s${hash(key)}${n > 1 ? `-${n}` : ''}`, date, narration, ref, amount, balance, file });
  }
  return { lines, skipped };
}

/** Add newly read lines to the ones already saved; a line read again (same id) is kept once. */
export function mergeLines(have: StmtLine[], add: StmtLine[]): { lines: StmtLine[]; added: number } {
  const ids = new Set(have.map((l) => l.id));
  const fresh = add.filter((l) => !ids.has(l.id));
  return { lines: [...have, ...fresh].sort((a, b) => a.date.localeCompare(b.date)), added: fresh.length };
}
