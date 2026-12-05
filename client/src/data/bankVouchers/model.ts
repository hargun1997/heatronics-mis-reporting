// Bank vouchers: match statement lines with Tally, suggest a voucher for each line Tally does not have, and the month view.
// Pure. Tested in server/test/bankVouchers.test.ts. Server half: server/src/services/bankVouchers.ts.
import type { StmtLine } from './parse';

export interface TallyBankLine {
  guid: string; date: string; type: string; number: string; amount: number; other: string[];
  party: string; narration: string; bankDate: string; utr: string;
}
export interface BankLedger { name: string; group: string; kind: 'bank' | 'od' | 'cash' }
export interface OpenBill { party: string; bill: string; date: string; due: number }
export type Rules = Record<string, Record<string, number>>;
export interface BankCtx {
  bank: string;
  banks: BankLedger[];
  rules: Rules;
  openBills: OpenBill[];
  ledgers: { name: string; primary: string }[];
  billWise: Set<string>;
  chargesLedger: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const dayNo = (iso: string) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000);

// ---------------------------------------------------------------------------------------------------------------------------
// 1. Match: each statement line takes at most one Tally line on the same bank, same amount, voucher dated 7 days before to 3
//    days after the bank date. UTR in the narration wins, then the Tally bank date, then the nearest date.

export interface Match { stmt: Map<string, TallyBankLine>; unmatchedTally: TallyBankLine[] }
export function matchLines(stmt: StmtLine[], tally: TallyBankLine[]): Match {
  const used = new Set<string>();
  const out = new Map<string, TallyBankLine>();
  const byAmt = new Map<number, TallyBankLine[]>();
  for (const t of tally) { const k = Math.round(t.amount); (byAmt.get(k) ?? byAmt.set(k, []).get(k)!).push(t); }
  for (const s of [...stmt].sort((a, b) => a.date.localeCompare(b.date))) {
    const sd = dayNo(s.date);
    const cands = [-1, 0, 1].flatMap((d) => byAmt.get(Math.round(s.amount) + d) ?? [])
      .filter((t) => !used.has(t.guid) && Math.abs(t.amount - s.amount) <= 0.5)
      .filter((t) => { const d = sd - dayNo(t.date); return d >= -3 && d <= 7; });
    if (!cands.length) continue;
    const text = `${s.narration} ${s.ref}`.toUpperCase();
    const score = (t: TallyBankLine) =>
      (t.utr && t.utr.length >= 6 && text.includes(t.utr.toUpperCase()) ? 1000 : 0)
      + (t.bankDate === s.date ? 100 : 0)
      - Math.abs(sd - dayNo(t.date));
    const best = cands.sort((a, b) => score(b) - score(a))[0];
    used.add(best.guid);
    out.set(s.id, best);
  }
  return { stmt: out, unmatchedTally: tally.filter((t) => !used.has(t.guid)) };
}

// ---------------------------------------------------------------------------------------------------------------------------
// 2. Month view: statement vs Tally, for the months the statement covers.

export interface MonthRow {
  month: string;
  stmtLines: number; stmtIn: number; stmtOut: number;
  tallyLines: number; tallyIn: number; tallyOut: number;
  matched: number; reconciled: number;
  /** Statement lines Tally does not have (need a voucher). */
  missing: number; missingAmt: number;
  /** Tally lines no statement line matches (wrong bank, duplicate, or not yet cleared). */
  extra: number; extraAmt: number;
  closingStmt: number | null;
}
export function monthRows(stmt: StmtLine[], tally: TallyBankLine[], m: Match): MonthRow[] {
  if (!stmt.length) return [];
  const from = stmt[0].date, to = stmt[stmt.length - 1].date;
  const months = [...new Set(stmt.map((s) => s.date.slice(0, 7)))].sort();
  const inRange = (d: string) => d >= from && d <= to;
  return months.map((month) => {
    const s = stmt.filter((x) => x.date.startsWith(month));
    const t = tally.filter((x) => x.date.startsWith(month) && inRange(x.date));
    const matched = s.filter((x) => m.stmt.has(x.id));
    const miss = s.filter((x) => !m.stmt.has(x.id));
    const extra = m.unmatchedTally.filter((x) => x.date.startsWith(month) && inRange(x.date));
    const last = [...s].reverse().find((x) => x.balance !== null);
    return {
      month,
      stmtLines: s.length, stmtIn: r2(s.filter((x) => x.amount > 0).reduce((a, x) => a + x.amount, 0)), stmtOut: r2(-s.filter((x) => x.amount < 0).reduce((a, x) => a + x.amount, 0)),
      tallyLines: t.length, tallyIn: r2(t.filter((x) => x.amount > 0).reduce((a, x) => a + x.amount, 0)), tallyOut: r2(-t.filter((x) => x.amount < 0).reduce((a, x) => a + x.amount, 0)),
      matched: matched.length, reconciled: matched.filter((x) => m.stmt.get(x.id)!.bankDate).length,
      missing: miss.length, missingAmt: r2(miss.reduce((a, x) => a + Math.abs(x.amount), 0)),
      extra: extra.length, extraAmt: r2(extra.reduce((a, x) => a + Math.abs(x.amount), 0)),
      closingStmt: last?.balance ?? null,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------------------
// 3. Suggest a voucher for a statement line Tally does not have.

export type BankVType = 'Payment' | 'Receipt' | 'Contra';
export interface Suggestion {
  type: BankVType;
  ledger: string | null;
  bill: { name: string; due: number } | null;
  why: string;
  /** Strong enough to approve after a look; else the line goes to Check. */
  sure: boolean;
  /** Not booked from the bank: the plugin or the other bank's statement books it. */
  skip: string | null;
}

/** Collection lines the eCom2Tally plugin books (Easebuzz, Shiprocket, Snapmint, Amazon, Flipkart): reconcile after its import. */
const PLUGIN = /EASEBUZZ|SHIPROCKET|BIGFOOT|SNAPMINT|AMAZON\s*SELLER|AMAZONSELLER|AMAZON\s*PAY|AMAZON\s*DATA|FLIPKART|INSTAKART/i;
const CHARGES = /CHARGE|CHRG|CHGS|COMMISSION|SMS ALERT|\bGST\b|\bMAB\b|NON.?MAINT|FOLIO|ANNUAL FEE|PROCESSING FEE|STAMP DUTY/i;
const CASH = /\bATM\b|CASH ?WDL|CASH WITHDRAWAL|SELF ?CHQ|CASH DEP/i;
const SELF = /HEATRONICS|OWN A\/?C|SELF TRANSFER|TO SELF/i;
const STOP = new Set(('NEFT IMPS RTGS UPI TRANSFER TRF PAYMENT PAYMENTS BANK INDIA LIMITED PRIVATE PVT LTD THE AND FOR FROM WITH '
  + 'HDFC ICICI CENTRAL CBIN ICIC HDFCB UTIB SBIN KKBK YESB INDB PUNB BARB CNRB IDIB UBIN MAHB IOBA FDRL RATN AUBL '
  + 'INWARD OUTWARD CREDIT DEBIT CHQ CHEQUE CASH DEPOSIT REF REFNO TXN TRANSACTION ONLINE INTERNET MOBILE NETBANKING '
  + 'BIL BILLPAY INB MMT ACH NACH ECS DEBITCARD POS ATM VPS IPS SELF HEATRONICS MEDICAL DEVICES OTHERS OTHER').split(' '));
/** Same word rule as the server's learnRules. */
export const words = (s: string) => [...new Set((s.toUpperCase().match(/[A-Z]{4,}/g) ?? []).filter((w) => !STOP.has(w)))].slice(0, 12);

const isExpense = (primary: string) => /expenses|purchase/i.test(primary);

export function suggest(s: StmtLine, ctx: BankCtx): Suggestion {
  const text = `${s.narration} ${s.ref}`;
  const out = s.amount < 0;
  const amt = Math.abs(s.amount);
  const primary = new Map(ctx.ledgers.map((l) => [l.name, l.primary]));
  const base = { bill: null, skip: null } as const;

  if (PLUGIN.test(text) && !out) {
    return { ...base, type: 'Receipt', ledger: null, sure: false, why: 'A platform payout.', skip: 'The plugin books this payout. Import it with the plugin, then reconcile.' };
  }
  // Money in: "NEFT CR-<IFSC>-<sender>-<us>-<UTR>" names us as the receiver, so only the sender part says "our own account"
  // (Receipt 283: a share application from a person, booked as a Receipt, not a Contra).
  const sender = !out ? /(?:NEFT|RTGS|IMPS)\s*CR-[A-Z]{4}0[A-Z0-9]{6}-([^-]+)-/i.exec(s.narration)?.[1] : undefined;
  const own = sender !== undefined ? SELF.test(sender) : SELF.test(text);
  if (CASH.test(text) || own) {
    const cash = ctx.banks.find((b) => b.kind === 'cash')?.name ?? null;
    const others = ctx.banks.filter((b) => b.name !== ctx.bank && b.kind !== 'cash');
    const named = others.find((b) => words(b.name).some((w) => text.toUpperCase().includes(w))) ?? (others.length === 1 ? others[0] : undefined);
    const ledger = CASH.test(text) ? cash : named?.name ?? null;
    if (!out && !CASH.test(text)) {
      return { ...base, type: 'Contra', ledger, sure: false, why: 'Money from our own account.', skip: 'A transfer between our banks. Book it once, from the statement of the bank that paid.' };
    }
    return { ...base, type: 'Contra', ledger, sure: !!ledger, why: CASH.test(text) ? 'Cash in or out of the bank.' : `Transfer to our ${ledger ?? 'other'} account.` };
  }

  // Open bills of the same amount (or the amount after TDS at 1 %, 2 % or 10 %).
  const nameWords = new Set(words(text));
  const fits = (due: number) => [1, 0.99, 0.98, 0.9].some((k) => Math.abs(due * k - amt) <= 1);
  const bills = ctx.openBills.filter((b) => (out ? b.due > 0 : b.due < 0) && fits(Math.abs(b.due)));
  const named = bills.filter((b) => words(b.party).some((w) => nameWords.has(w)));
  const pick = named.length === 1 ? named[0] : bills.length === 1 ? bills[0] : null;
  if (pick) {
    return { ...base, type: out ? 'Payment' : 'Receipt', ledger: pick.party, bill: { name: pick.bill, due: pick.due }, sure: named.length === 1,
      why: `Open bill ${pick.bill} of ${pick.party} (${pick.date}) for this amount.` };
  }

  if (out && CHARGES.test(text) && amt <= 25000 && ctx.chargesLedger) {
    return { ...base, type: 'Payment', ledger: ctx.chargesLedger, sure: true, why: 'Bank charges.' };
  }

  // Past bank vouchers with the same payee words.
  const score = new Map<string, number>();
  let support = 0;
  for (const w of nameWords) {
    const k = ctx.rules[w];
    if (!k) continue;
    const total = Object.values(k).reduce((a, b) => a + b, 0);
    for (const [ledger, n] of Object.entries(k)) { score.set(ledger, (score.get(ledger) ?? 0) + n / total); support += n; }
  }
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length) {
    let [ledger, sc] = ranked[0];
    const share = sc / ranked.reduce((a, [, v]) => a + v, 0);
    let why = `Same payee words as ${support} past bank vouchers.`;
    // A bill booked to the party is paid to the party, never straight to the expense.
    if (isExpense(primary.get(ledger) ?? '')) {
      const party = ctx.openBills.find((b) => (out ? b.due > 0 : b.due < 0) && words(b.party).some((w) => nameWords.has(w)));
      if (party) { ledger = party.party; why = `${party.party} has bills booked. Pay the party, not the expense.`; sc = 1; }
    }
    return { ...base, type: out ? 'Payment' : 'Receipt', ledger, sure: share >= 0.6 && support >= 2, why };
  }
  return { ...base, type: out ? 'Payment' : 'Receipt', ledger: null, sure: false, why: 'No past voucher has this payee. Pick the ledger.' };
}

// ---------------------------------------------------------------------------------------------------------------------------
// 4. The voucher.

export interface Choice {
  type?: BankVType;
  voucherType?: string;
  ledger?: string;
  bill?: string | null;
  narration?: string;
  approved?: boolean;
  skipped?: boolean;
  /** Booked anyway although the suggestion said skip. */
  book?: boolean;
  exportedIn?: { id: string; at: string };
}
export type BankStatus = 'review' | 'check' | 'ready' | 'skip' | 'exported';
export interface BankLine {
  side: 'Dr' | 'Cr'; ledger: string; amount: number; bank: boolean; bill?: { name: string; type: 'Agst Ref' | 'On Account' };
  /** Tally's ISPARTYLEDGER: Yes for a bank, cash or Sundry party ledger, No for an expense or other ledger (October Day Book). */
  party?: boolean;
}
export interface BankVoucher {
  id: string;
  stmt: StmtLine;
  type: BankVType;
  voucherType: string;
  ledger: string | null;
  lines: BankLine[];
  narration: string;
  status: BankStatus;
  issues: string[];
  suggestion: Suggestion;
  changed: boolean;
}

/** A bank line is a Payment, Receipt or Contra voucher (a Journal through a bank is allowed); never Sales / Purchase / Note. */
export const bankFamily = (t: string) => /payment|receipt|contra|journal/i.test(t) && !/sales|purchase|note|memo|stock/i.test(t);

export function buildBankVoucher(s: StmtLine, ctx: BankCtx, choice: Choice = {}, voucherTypes: string[] = []): BankVoucher {
  const sg = suggest(s, ctx);
  const type = choice.type ?? sg.type;
  const ledger = (choice.ledger ?? sg.ledger)?.trim() || null;
  const amt = Math.abs(s.amount);
  const moneyIn = s.amount > 0;
  const issues: string[] = [];
  const known = new Set(ctx.ledgers.map((l) => l.name));
  const primary = new Map(ctx.ledgers.map((l) => [l.name, l.primary]));
  if (!ledger) issues.push('Pick the ledger for the other side.');
  else if (known.size && !known.has(ledger)) issues.push(`The ledger "${ledger}" is not in Tally. Create it first, or pick another.`);
  if (ledger && type === 'Contra' && !ctx.banks.some((b) => b.name === ledger)) issues.push('A contra goes between 2 bank or cash ledgers. Pick a bank or cash ledger, or change the type.');
  if (ledger && type !== 'Contra' && ctx.banks.some((b) => b.name === ledger)) issues.push('The other side is a bank. Change the type to Contra.');
  if (ledger && (type === 'Payment') !== !moneyIn && type !== 'Contra') issues.push(moneyIn ? 'Money came in. Use a Receipt.' : 'Money went out. Use a Payment.');
  if (!sg.sure && !choice.ledger) issues.push(sg.why);
  if (ledger && isExpense(primary.get(ledger) ?? '') && ctx.openBills.some((b) => words(b.party).some((w) => words(s.narration).includes(w)))) {
    issues.push('This payee has bills booked to a party ledger. Paying the expense ledger books the cost twice.');
  }

  let bill: BankLine['bill'];
  if (ledger && ctx.billWise.has(ledger)) {
    const name = choice.bill === undefined ? (sg.ledger === ledger ? sg.bill?.name : undefined) : choice.bill ?? undefined;
    bill = name ? { name, type: 'Agst Ref' } : { name: '', type: 'On Account' };
  }
  const bankLine: BankLine = { side: moneyIn ? 'Dr' : 'Cr', ledger: ctx.bank, amount: r2(amt), bank: true, party: true };
  const otherIsParty = !!ledger && (type === 'Contra' || ctx.banks.some((b) => b.name === ledger) || ctx.billWise.has(ledger) || /sundry (creditors|debtors)/i.test(primary.get(ledger) ?? ''));
  const other: BankLine = { side: moneyIn ? 'Cr' : 'Dr', ledger: ledger ?? '(pick a ledger)', amount: r2(amt), bank: type === 'Contra', party: otherIsParty, ...(bill ? { bill } : {}) };
  const lines = moneyIn ? [bankLine, other] : [other, bankLine];

  const defType = voucherTypes.find((t) => t.toLowerCase() === type.toLowerCase()) ?? type;
  const vType = choice.voucherType?.trim() || defType;
  // The tool never makes a voucher type: it must be one the Tally Day Books use.
  if (voucherTypes.length && !voucherTypes.some((t) => t.toLowerCase() === vType.toLowerCase())) issues.push(`The voucher type "${vType}" is not in Tally. Pick a voucher type Tally has.`);
  if (!bankFamily(vType)) issues.push(`The voucher type "${vType}" is not a Payment, Receipt or Contra type. A bank line must be one of them.`);
  const skipReason = choice.book ? null : sg.skip;
  const status: BankStatus = choice.exportedIn ? 'exported'
    : choice.skipped || skipReason ? 'skip'
      : choice.approved ? 'ready'
        : issues.length ? 'check' : 'review';
  if (skipReason && !choice.skipped) issues.unshift(skipReason);
  return {
    id: s.id, stmt: s, type, voucherType: vType, ledger, lines,
    // The books keep the bank statement narration as it is (October 2026 Day Book), so the voucher does too.
    narration: choice.narration?.trim() || (s.narration.trim() || (s.ref ? `Ref ${s.ref}` : `${ctx.bank} statement ${s.date}`)).slice(0, 250),
    status, issues, suggestion: sg,
    changed: !!(choice.type || choice.voucherType || choice.ledger || choice.bill !== undefined || choice.narration),
  };
}

/** The instrument number the books keep on the bank line: the UTR / RRN. The statement's own reference column first, then
 *  the number after IMPS / UPI / NEFT / RTGS in the narration, then the longest run of 10+ digits. */
export function utrOf(narration: string, ref: string): string {
  const r = (ref || '').trim();
  if (r) return r.slice(0, 40);
  const n = narration || '';
  // A UTR with its bank letters, as the books keep it ("/XUTR/HDFCH00902957601", "…-IN12609331217868": Contra 9, Receipt 283).
  const named = /X?UTR[/ :-]+([A-Z0-9]{10,22})/i.exec(n);
  if (named) return named[1];
  const lettered = /(?:^|[^A-Z0-9])([A-Z]{2,5}\d{10,18})(?![A-Z0-9])/i.exec(n);
  if (lettered) return lettered[1];
  const tok = /(?:IMPS|UPI|NEFT|RTGS)[/ :-]+(?:[A-Z]+[/ ])?(\d{10,22})/i.exec(n);
  if (tok) return tok[1];
  const runs = n.match(/\d{10,}/g) ?? [];
  return runs.sort((a, b) => b.length - a.length)[0] ?? '';
}

export const balancedBank = (v: BankVoucher) => !!v.ledger && v.lines.length === 2;
