// Expense vouchers (/accounts/expense-vouchers, founder 4 Dec 2026): the server half. Pure (no I/O): tested in
// server/test/expenseVouchersServer.test.ts. Route: routes/expenseVouchers.ts.
//   1. `normaliseRead` keeps the typed fields of Claude's read of ONE file (a PDF may hold many bills) and makes bills.
//   2. `learnForBill` looks at the STORED Tally Day Books: the party ledger (GSTIN first, then name), the expense ledger this
//      party was booked to most often, the TDS ledger used, and whether this bill number is already booked.
//   3. `taxLedgers` finds the real Input IGST / CGST / SGST, RCM and TDS ledger names from the masters and past purchases,
//      so the XML uses names Tally knows.
// The bill shape here mirrors client/src/data/expenseVouchers/model.ts `Bill` (the server does not import client code).
import type { TallyLedger, TallyMasters, TallyVoucher } from '../connectors/tally/books.js';
import { findParty, type InvoiceFacts } from './bookingEvidence.js';
import { normaliseInvoice } from './bookingInvoice.js';

export interface Learned {
  partyLedger?: string;
  partyHow?: 'gstin' | 'name';
  pastLedger?: { ledger: string; count: number };
  tdsLedger?: string;
  /** Tally voucher that already holds this bill number (date + voucher no.). */
  booked?: string;
  pastVouchers: number;
  /** Voucher type this party's past bills / credit notes used in Tally (most used). */
  voucherType?: string;
  creditType?: string;
  /** Every expense ledger the party's past vouchers used, most used first, then the other ledgers of the same groups (count 0). */
  expenseLedgers?: { ledger: string; count: number }[];
  /** Past bills of the same kind (same bill-number series when the books have one) and how many carried TDS. */
  tdsSeen?: { with: number; of: number };
  /** The past bills used: 'series' = same bill-number series (ADS-…, SRF…), 'party' = all bills of the party. */
  basis?: 'series' | 'party';
}

export interface ReadBill {
  id: string;
  headId: string;
  file: string;
  page?: number;
  supplier: string;
  supplierGstin: string | null;
  billedToGstin: string | null;
  billNo: string;
  date: string;
  taxable: number;
  igst: number;
  cgst: number;
  sgst: number;
  total: number;
  foreign?: boolean;
  confidence: number;
  nature?: string;
  notes?: string;
  pastLedger?: { ledger: string; count: number };
  learned?: Learned;
  /** A credit note / credit memo (fee reversal, refund): it lowers the expense. Amounts are kept positive. */
  credit?: boolean;
  /** The invoice a credit note reverses, when printed. */
  againstBill?: string;
  /** Fee lines before tax (bills that list several kinds of fee). */
  items?: { description: string; amount: number }[];
  /** The bill says GST is payable by us on reverse charge. */
  reverseCharge?: boolean;
  /** Paid in full by an advertising / promotional credit (no money paid). */
  paidByCredit?: boolean;
}

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const r2 = (n: number) => Math.round(n * 100) / 100;

export const READ_SYSTEM = `You read Indian expense bills for the accountant of Heatronics Medical Devices Pvt Ltd (factory GSTIN 09AAGCH6109J1ZE, Uttar Pradesh; branch GSTINs share the PAN AAGCH6109J).
One file may hold ONE bill or MANY bills (one per page, or a statement listing several tax invoices). Return every separate tax invoice / bill / credit note as its own item.
Return ONLY one JSON object, no prose: {"bills":[ ... ]}. Each item has these keys (leave a key out when the bill does not show it; never guess a number):
page (1-based page where the bill starts), docType, vendor, vendorGstin, buyerGstin (the Heatronics GSTIN printed on the bill), invoiceNo, invoiceDate (YYYY-MM-DD), period, placeOfSupply, currency (INR unless shown),
nature (one line: what was bought), taxable, cgst, sgst, igst, cess, tcs, roundOff, total, reverseCharge (true/false if stated), foreign (true when the supplier is outside India),
items (the fee or charge lines before tax, as [{"description","amount"}], every line, also when the bill has only one ("Delivery Charges"); amounts before GST),
paidByCredit (true when the bill says it was paid in full by an advertising or promotional credit, e.g. Meta "Payment method: Advertising credit"),
confidence (0 to 1: how sure you are of the amounts and the invoice number), notes (anything unclear: blurred digits, cut-off totals, totals that do not add up).
Numbers as plain numbers (no ₹, no commas). Check taxable + taxes (+ round off) = total for each bill; if not, say so in notes and lower confidence.
docType is "tax invoice", "credit note" or "debit note". A Meta (Facebook) "Credit memo" file: read ONLY page 1 (the memo: its amount is "Refunded X INR"); the pages after it reprint the ORIGINAL tax invoice under the same memo ID: never return them as an item. A credit note, credit memo, fee adjustment or refund document is docType "credit note": give its amounts as POSITIVE numbers and put the original invoice number in originalInvoiceNo.
The same document printed on more than one page (same invoice or memo number) is ONE item. A payment receipt that is not a tax invoice or credit note is not an item.
Write notes only for a real problem. Leave notes out when the bill reads clearly.`;

const num0 = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

/** Claude's answer for one file → bills. Untrusted: only typed fields are kept. */
export function normaliseRead(raw: unknown, input: { headId: string; file: string; idPrefix: string }): ReadBill[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { bills?: unknown })?.bills) ? (raw as { bills: unknown[] }).bills : [raw];
  const out: ReadBill[] = [];
  list.slice(0, 200).forEach((item, i) => {
    const f = normaliseInvoice(item);
    if (!f) return;
    const r = (item ?? {}) as Record<string, unknown>;
    const page = typeof r.page === 'number' && r.page >= 1 ? Math.floor(r.page) : undefined;
    const conf = typeof r.confidence === 'number' && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : 0.7;
    const foreign = r.foreign === true || (!!f.currency && f.currency.toUpperCase() !== 'INR');
    // A credit note (by its type, or printed with minus amounts): kept with positive amounts and the credit flag.
    const neg = [f.total, f.taxable].some((n) => typeof n === 'number' && n < 0);
    const credit = /credit/i.test(f.docType ?? '') || neg;
    const pos = (n: number | null | undefined) => (typeof n === 'number' ? Math.abs(n) : n);
    const g = credit ? { ...f, taxable: pos(f.taxable), igst: pos(f.igst), cgst: pos(f.cgst), sgst: pos(f.sgst), total: pos(f.total) } : f;
    const b = toBill(g, { ...input, id: `${input.idPrefix}-${i + 1}`, page, confidence: conf, foreign });
    if (Array.isArray(r.items)) {
      const items = r.items.slice(0, 40).map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const d = typeof o.description === 'string' ? o.description.trim().slice(0, 120) : '';
        const a = typeof o.amount === 'number' && Number.isFinite(o.amount) ? r2(Math.abs(o.amount)) : 0;
        return { description: d, amount: a };
      }).filter((x) => x.description && x.amount > 0);
      // One line is kept too (5 Dec 2026): a Flipkart "Delivery Charges" bill has one item, and the item decides its ledger.
      if (items.length >= 1) b.items = items;
    }
    if (typeof r.reverseCharge === 'boolean') b.reverseCharge = r.reverseCharge;
    if (r.paidByCredit === true) b.paidByCredit = true;
    if (credit) {
      b.credit = true;
      const orig = typeof r.originalInvoiceNo === 'string' ? r.originalInvoiceNo.trim().slice(0, 60) : '';
      if (orig) b.againstBill = orig;
    }
    out.push(b);
  });
  // The same bill number twice in ONE file = the same document printed on more pages: keep one (the first page).
  const seen = new Map<string, ReadBill>();
  const kept: ReadBill[] = [];
  for (const b of out) {
    const k = b.billNo.trim().toUpperCase();
    const first = k ? seen.get(k) : undefined;
    if (!first) { if (k) seen.set(k, b); kept.push(b); continue; }
    const pages = `Pages ${first.page ?? '?'} and ${b.page ?? '?'} carry the same number ${b.billNo}. Counted once.`;
    first.notes = first.notes ? `${first.notes} ${pages}` : pages;
  }
  return kept;
}

const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const metaDay = (s: string | undefined) => {
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/.exec(s ?? '');
  return m && MONTHS[m[2].toLowerCase()] ? `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}` : undefined;
};
const inr = (s: string | undefined) => (s ? Number(s.replace(/,/g, '')) : NaN);

/** A Meta (Facebook) credit memo, read from its PDF text layer without Claude (founder, 5 Dec 2026: Meta credit memos showed as
 *  "ambiguous"). Page 1 is the credit memo (Credit memo ID, document date, original tax invoice ID and date, "Refunded X INR",
 *  Subtotal, IGST). The pages after it reprint the ORIGINAL tax invoice under the same memo ID with the original's total: that invoice
 *  was booked in its own month, so those pages are ignored. Null when the text is not a Meta credit memo. */
export function metaCreditMemo(text: string): Record<string, unknown> | null {
  const page1 = (text.split(/--- Page \d+ ---/).find((p) => p.trim()) ?? text);
  if (!/Credit memo for/i.test(page1) || !/Credit memo ID/i.test(page1)) return null;
  const id = /Credit memo ID[\s\S]{0,60}?([A-Z]{0,3}\d{3}-\d{6,})/i.exec(page1)?.[1];
  const date = metaDay(/Document date[\s\S]{0,60}?(\d{1,2}\s+[A-Za-z]{3}[a-z]*\s+\d{4})/i.exec(page1)?.[1]);
  const orig = /Original tax invoice ID[\s\S]{0,80}?([A-Z]{0,3}\d{3}-\d{6,})/i.exec(page1)?.[1];
  const origDate = metaDay(/Original tax invoice date[\s\S]{0,80}?(\d{1,2}\s+[A-Za-z]{3}[a-z]*\s+\d{4})/i.exec(page1)?.[1]);
  const refunded = inr(/Refunded[\s\S]{0,120}?([\d,]+\.\d{2})\s*INR/i.exec(page1)?.[1]);
  if (!id || !date || !Number.isFinite(refunded)) return null;
  let taxable = inr(/Subtotal:\s*([\d,]+\.?\d*)\s*INR/i.exec(page1)?.[1]);
  let igst = inr(/IGST\s*\(\d+%\):\s*([\d,]+\.?\d*)\s*INR/i.exec(page1)?.[1]);
  if (!Number.isFinite(taxable)) taxable = r2(refunded / 1.18);
  if (!Number.isFinite(igst)) igst = r2(refunded - taxable);
  const gstins = [...page1.matchAll(/GSTIN\s*:?\s*([0-9]{2}[A-Z0-9]{13})/g)].map((m) => m[1]);
  const vendorGstin = gstins.find((g) => g.startsWith('06')) ?? gstins[0];
  const buyerGstin = gstins.find((g) => g !== vendorGstin);
  const ads = (n: string) => (/^[A-Z]/i.test(n) ? n.toUpperCase() : `ADS${n}`);
  return {
    docType: 'credit note', vendor: 'Facebook India Online Services Pvt. Ltd.', vendorGstin, buyerGstin,
    invoiceNo: ads(id), invoiceDate: date, taxable, igst, cgst: 0, sgst: 0, total: refunded,
    originalInvoiceNo: orig ? ads(orig) : undefined, confidence: 0.99, page: 1,
    notes: `Meta credit memo against ${orig ? ads(orig) : 'an earlier invoice'}${origDate ? ` of ${origDate}` : ''}. The pages after page 1 reprint that invoice: not booked again.`,
  };
}

export function toBill(f: InvoiceFacts, x: { headId: string; file: string; id: string; page?: number; confidence: number; foreign?: boolean }): ReadBill {
  const igst = num0(f.igst), cgst = num0(f.cgst), sgst = num0(f.sgst);
  const taxable = num0(f.taxable) || (f.total != null ? r2(num0(f.total) - igst - cgst - sgst) : 0);
  // An Indian GSTIN, or a foreign supplier's OIDAR registration ("9921SGP29003OS0", Shopify): both are kept.
  const gstin = f.vendorGstin && (GSTIN_RE.test(f.vendorGstin) || /^99\d{2}[A-Z]{3}\d{5}[A-Z0-9]{3}$/.test(f.vendorGstin)) ? f.vendorGstin : null;
  const buyer = f.buyerGstin?.replace(/\s/g, '').toUpperCase();
  const missing: string[] = [];
  if (!f.invoiceNo) missing.push('bill number');
  if (!f.invoiceDate) missing.push('date');
  if (!f.taxable && !f.total) missing.push('amount');
  let confidence = x.confidence;
  if (missing.length) confidence = Math.min(confidence, 0.5);
  return {
    id: x.id,
    headId: x.headId,
    file: x.file,
    ...(x.page ? { page: x.page } : {}),
    supplier: f.vendor ?? 'Not read',
    supplierGstin: gstin,
    billedToGstin: buyer && buyer.length === 15 ? buyer : null,
    billNo: f.invoiceNo ?? '',
    date: f.invoiceDate ?? '',
    taxable: r2(taxable),
    igst: r2(igst),
    cgst: r2(cgst),
    sgst: r2(sgst),
    total: r2(num0(f.total) || taxable + igst + cgst + sgst),
    ...(x.foreign ? { foreign: true } : {}),
    confidence,
    ...(f.nature ? { nature: f.nature } : {}),
    ...(f.notes || missing.length ? { notes: [missing.length ? `Not read: ${missing.join(', ')}.` : '', f.notes ?? ''].filter(Boolean).join(' ') } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------

const isTaxLedger = (name: string, m?: TallyLedger) => /\b(i|c|s|u)?gst\b|igst|cgst|sgst|utgst|\bcess\b|\btds\b|\btcs\b|rcm/i.test(name) || m?.taxType === 'GST' || m?.taxType === 'TDS';
const isMoneyLedger = (m?: TallyLedger) => !!m && /bank|cash/i.test(m.primary);
/** Supplier bill voucher types only. Checked in the books on 4 Dec 2026: Amazon's GSTIN is also the party GSTIN on the
 *  marketplace SALES vouchers ("Sales-Amazon-HARYANA"), so a GSTIN match without this filter learned a Sales voucher type for a fee
 *  bill. Journals stay for ledger / TDS learning only, never for the voucher type. */
export const isBillType = (t: string) => /purchase|debit note|journal/i.test(t) && !/sales|credit note|receipt|payment|contra|stock|delivery|order|memo/i.test(t);
const purchaseType = (t: string) => /purchase/i.test(t) && isBillType(t);
const debitNoteType = (t: string) => /debit note/i.test(t) && isBillType(t);

/** The bill-number series: the letters before the first digit ("ADS-2627-668064" → "ADS", "SRF27HR…" → "SRF", "KA-C-27-…" → "KA-C"). */
export const billSeries = (no: string) => (/^[A-Za-z]+(?:-C(?=-))?/.exec(no.trim())?.[0] ?? '').toUpperCase();

/** What the stored books say about this bill's party. Only supplier bill vouchers count (Purchase… / Debit Note / Journal). */
export function learnForBill(b: Pick<ReadBill, 'supplier' | 'supplierGstin' | 'billNo'> & { credit?: boolean }, vouchers: TallyVoucher[], masters: Pick<TallyMasters, 'ledgers'> | null): Learned {
  const byName = new Map((masters?.ledgers ?? []).map((l) => [l.name, l]));
  const g = (b.supplierGstin ?? '').toUpperCase();
  const bills = vouchers.filter((v) => !v.cancelled && !v.optional && isBillType(v.type));
  // The party the books used for this GSTIN wins over a name lookup in the masters (Amazon's Karnataka GSTIN is also on a
  // DEBTOR ledger "Amazon Seller Services Pvt Ltd (Karnataka)"; the fee bills are booked against "Amazon Expenses (Creditors)").
  const viaGstin = g.length === 15 ? bills.filter((v) => v.partyGstin?.toUpperCase() === g && v.party) : [];
  const votes = new Map<string, number>();
  for (const v of viaGstin) votes.set(v.party, (votes.get(v.party) ?? 0) + 1);
  const voted = [...votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  const found = voted ? null : findParty(masters, b.supplier, b.supplierGstin ?? undefined);
  const party = voted ? { name: voted, how: 'gstin' as const } : found;
  const mine = bills.filter((v) => (party && (v.party === party.name || v.lines.some((l) => l.ledger === party.name))) || (g.length === 15 && v.partyGstin?.toUpperCase() === g));
  // Same kind of bill first: the same bill-number series (Amazon ADS-… ads bills vs KA-/HR- fee bills) and the same family.
  const credit = !!b.credit;
  const fam = (v: TallyVoucher) => (debitNoteType(v.type) ? credit : !credit);
  const series = billSeries(b.billNo);
  const sameSeries = series ? mine.filter((v) => fam(v) && billSeries(v.reference) === series) : [];
  const basis: 'series' | 'party' = sameSeries.length ? 'series' : 'party';
  const pool = sameSeries.length ? sameSeries : mine.filter(fam).length ? mine.filter(fam) : mine;
  const count = (vs: TallyVoucher[]) => {
    const exp = new Map<string, number>();
    const tds = new Map<string, number>();
    let withTds = 0;
    for (const v of vs) {
      let had = false;
      for (const l of v.lines) {
        const m = byName.get(l.ledger);
        if (l.ledger === party?.name || l.ledger === v.party) continue;
        if (/\btds\b/i.test(l.ledger) && /payable/i.test(l.ledger) ? true : /\btds\b/i.test(l.ledger) && (credit ? l.amount > 0 : l.amount < 0)) {
          tds.set(l.ledger, (tds.get(l.ledger) ?? 0) + 1); had = true; continue;
        }
        const drSide = credit ? l.amount < 0 : l.amount > 0;
        if (drSide && !isTaxLedger(l.ledger, m) && !isMoneyLedger(m)) exp.set(l.ledger, (exp.get(l.ledger) ?? 0) + 1);
      }
      if (had) withTds++;
    }
    return { exp, tds, withTds };
  };
  const c = count(pool);
  const all = pool === mine ? c : count(mine);
  const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1])[0];
  const e = top(c.exp), t = top(c.tds) ?? top(all.tds);
  const types = new Map<string, number>(), ctypes = new Map<string, number>();
  for (const v of mine) { const m = debitNoteType(v.type) ? ctypes : purchaseType(v.type) ? types : null; m?.set(v.type, (m.get(v.type) ?? 0) + 1); }
  const vt = top(types), ct = top(ctypes);
  // Fee ledgers: this kind first, then the party's other ledgers, then the other ledgers of the same groups (count 0), so a fee the
  // party never had before ("Removal Fee") still finds "Removal Fee- Amazon" in the same group.
  const ranked = new Map<string, number>();
  for (const [l, n] of [...c.exp.entries()].sort((x, y) => y[1] - x[1])) ranked.set(l, n + 1000);
  for (const [l, n] of [...all.exp.entries()].sort((x, y) => y[1] - x[1])) if (!ranked.has(l)) ranked.set(l, n);
  const groups = new Set([...ranked.keys()].map((l) => byName.get(l)?.group).filter((x): x is string => !!x));
  for (const l of masters?.ledgers ?? []) if (groups.has(l.group) && !ranked.has(l.name) && !isTaxLedger(l.name, l)) ranked.set(l.name, 0);
  const no = b.billNo.trim().toUpperCase();
  const hit = no ? mine.find((v) => v.reference?.trim().toUpperCase() === no) : undefined;
  return {
    ...(party ? { partyLedger: party.name, partyHow: party.how } : {}),
    ...(e ? { pastLedger: { ledger: e[0], count: e[1] } } : {}),
    ...(t ? { tdsLedger: t[0] } : {}),
    ...(hit ? { booked: `${hit.type} ${hit.number || ''} on ${hit.date}`.replace(/\s+/g, ' ').trim() } : {}),
    ...(vt ? { voucherType: vt[0] } : {}),
    ...(ct ? { creditType: ct[0] } : {}),
    ...(ranked.size > 1 ? { expenseLedgers: [...ranked.entries()].slice(0, 40).map(([ledger, n]) => ({ ledger, count: n >= 1000 ? n - 1000 : n })) } : {}),
    ...(pool.length ? { tdsSeen: { with: c.withTds, of: pool.length } } : {}),
    basis,
    pastVouchers: mine.length,
  };
}

/** A supplier bill already in the stored books: the bill number, its party and how the page names it. */
export interface BookedRef { ref: string; party: string; gstin: string; date: string; label: string }

/** Every live supplier bill (Purchase… / Debit Note / Journal) of the books, by its supplier invoice number (pure). */
export function bookedRefs(vouchers: TallyVoucher[]): BookedRef[] {
  const out: BookedRef[] = [];
  for (const v of vouchers) {
    if (v.cancelled || v.optional || !isBillType(v.type)) continue;
    const ref = (v.reference || '').trim().toUpperCase();
    if (!ref) continue;
    out.push({ ref, party: v.party, gstin: (v.partyGstin || '').toUpperCase(), date: v.date, label: `${v.type} ${v.number || ''} on ${v.date}`.replace(/\s+/g, ' ').trim() });
  }
  return out;
}

/** Days read live from Tally on the page (Check Tally again) replace the stored copy of that day while they are newer than it (pure).
 *  `storedAt` = when each month's stored copy was read (tally/books-state). */
export function withLiveDays(stored: TallyVoucher[], live: Record<string, { at: string; vouchers: TallyVoucher[] }>, storedAt: Record<string, string>): TallyVoucher[] {
  const days = Object.entries(live).filter(([day, d]) => !storedAt[day.slice(0, 7)] || Date.parse(d.at) > Date.parse(storedAt[day.slice(0, 7)]));
  if (!days.length) return stored;
  const set = new Set(days.map(([day]) => day));
  return [...stored.filter((v) => !set.has(v.date)), ...days.flatMap(([, d]) => d.vouchers)];
}

export interface TaxLedgers {
  igst?: string; cgst?: string; sgst?: string;
  rcmIgst?: string; rcmCgst?: string; rcmSgst?: string;
  rcmIgstPayable?: string; rcmCgstPayable?: string; rcmSgstPayable?: string;
  /** TDS payable ledger by section ("194C" → name). */
  tds: Record<string, string>;
  /** Input GST ledgers of a branch GSTIN, by state in capitals ("HARYANA" → names). */
  byState?: Record<string, { igst?: string; cgst?: string; sgst?: string }>;
  /** Home input GST ledgers by the rate in their name ("18" → "IGST Input - 18%"; CGST / SGST by the half rate). */
  byRate?: { igst?: Record<string, string>; cgst?: Record<string, string>; sgst?: Record<string, string> };
}
/** States with a Heatronics GSTIN today, plus the common ones (longest first so "Uttar Pradesh" wins over "Pradesh"). */
const STATE_NAMES = ['Andhra Pradesh', 'Uttar Pradesh', 'Madhya Pradesh', 'Himachal Pradesh', 'West Bengal', 'Tamil Nadu', 'Maharashtra',
  'Karnataka', 'Telangana', 'Haryana', 'Gujarat', 'Rajasthan', 'Delhi', 'Punjab', 'Kerala', 'Bihar', 'Odisha', 'Assam', 'Uttarakhand', 'Jharkhand', 'Chhattisgarh', 'Goa'];

/** Real GST / RCM / TDS ledger names: the one used most on past purchase-type vouchers, else the first master that fits. */
export function taxLedgers(masters: Pick<TallyMasters, 'ledgers'> | null, vouchers: TallyVoucher[]): TaxLedgers {
  const ledgers = masters?.ledgers ?? [];
  const used = new Map<string, number>();
  for (const v of vouchers) {
    if (v.cancelled || v.optional || !/purchase|journal/i.test(v.type)) continue;
    for (const l of v.lines) used.set(l.ledger, (used.get(l.ledger) ?? 0) + 1);
  }
  const pick = (test: (l: TallyLedger) => boolean) => {
    const c = ledgers.filter(test).sort((a, b) => (used.get(b.name) ?? 0) - (used.get(a.name) ?? 0));
    return c[0]?.name;
  };
  const rcm = (n: string) => /rcm|reverse/i.test(n);
  const head = (l: TallyLedger, h: string) => (l.dutyHead ? l.dutyHead.toUpperCase().includes(h) : new RegExp(h, 'i').test(l.name));
  const input = (l: TallyLedger) => /input|itc/i.test(l.name) || (/duties|tax|current asset/i.test(`${l.group} ${l.primary}`) && !/output|payable/i.test(l.name));
  // A GST ledger whose name ends "-<STATE>" belongs to that state's branch GSTIN (same rule as the GST refund page).
  const branchOf = (n: string) => STATE_NAMES.find((st) => new RegExp(`[-–(\\s]\\s*${st}\\s*\\)?$`, 'i').test(n.trim())) ?? null;
  const home = (l: TallyLedger) => { const b = branchOf(l.name); return !b || b === 'Uttar Pradesh'; };
  const t: TaxLedgers = {
    igst: pick((l) => head(l, 'IGST') && input(l) && !rcm(l.name) && home(l)),
    cgst: pick((l) => head(l, 'CGST') && input(l) && !rcm(l.name) && home(l)),
    sgst: pick((l) => (head(l, 'SGST') || head(l, 'UTGST')) && input(l) && !rcm(l.name) && home(l)),
    rcmIgst: pick((l) => head(l, 'IGST') && rcm(l.name) && !/payable/i.test(l.name)),
    rcmCgst: pick((l) => head(l, 'CGST') && rcm(l.name) && !/payable/i.test(l.name)),
    rcmSgst: pick((l) => head(l, 'SGST') && rcm(l.name) && !/payable/i.test(l.name)),
    rcmIgstPayable: pick((l) => head(l, 'IGST') && rcm(l.name) && /payable/i.test(l.name)),
    rcmCgstPayable: pick((l) => head(l, 'CGST') && rcm(l.name) && /payable/i.test(l.name)),
    rcmSgstPayable: pick((l) => head(l, 'SGST') && rcm(l.name) && /payable/i.test(l.name)),
    tds: {},
  };
  const byState: NonNullable<TaxLedgers['byState']> = {};
  for (const st of STATE_NAMES.filter((x) => x !== 'Uttar Pradesh')) {
    const mine = (l: TallyLedger) => branchOf(l.name) === st && input(l) && !rcm(l.name);
    const x = { igst: pick((l) => head(l, 'IGST') && mine(l)), cgst: pick((l) => head(l, 'CGST') && mine(l)), sgst: pick((l) => (head(l, 'SGST') || head(l, 'UTGST')) && mine(l)) };
    if (x.igst || x.cgst || x.sgst) byState[st.toUpperCase()] = Object.fromEntries(Object.entries(x).filter(([, v]) => v)) as { igst?: string; cgst?: string; sgst?: string };
  }
  if (Object.keys(byState).length) t.byState = byState;
  // The books keep one input ledger per rate (IGST Input - 18%, CGST Input - 9% …): offer each by its rate.
  const byRate: NonNullable<TaxLedgers['byRate']> = {};
  for (const [k, h] of [['igst', 'IGST'], ['cgst', 'CGST'], ['sgst', 'SGST']] as const) {
    const m: Record<string, string> = {};
    for (const l of ledgers.filter((x) => (head(x, h) || (k === 'sgst' && head(x, 'UTGST'))) && input(x) && !rcm(x.name) && home(x))) {
      const pct = /(\d+(?:\.\d+)?)\s*%/.exec(l.name)?.[1];
      if (!pct) continue;
      const key = String(Number(pct));
      if (!m[key] || (used.get(l.name) ?? 0) > (used.get(m[key]) ?? 0)) m[key] = l.name;
    }
    if (Object.keys(m).length) byRate[k] = m;
  }
  if (Object.keys(byRate).length) t.byRate = byRate;
  for (const sec of ['194C', '194H', '194J', '194I', '194Q', '194A']) {
    const n = pick((l) => /\btds\b/i.test(l.name) && new RegExp(sec.replace('194', '194\\s*'), 'i').test(l.name) && !/receivable|amazon|tcs/i.test(l.name));
    if (n) t.tds[sec] = n;
  }
  for (const k of Object.keys(t) as (keyof TaxLedgers)[]) if (t[k] === undefined) delete t[k];
  return t;
}

/** Ledger names for the page's check (every master ledger). */
export const ledgerNames = (masters: Pick<TallyMasters, 'ledgers'> | null) => (masters?.ledgers ?? []).map((l) => l.name);
/** Ledgers that keep bill-wise details (a voucher on them carries a bill allocation; on the others Tally keeps none). */
export const billWiseLedgers = (masters: Pick<TallyMasters, 'ledgers'> | null) => (masters?.ledgers ?? []).filter((l) => l.billWise).map((l) => l.name);

/** Voucher types for expense bills that the books already use (purchase / journal / debit note), most used first. */
/** Every voucher type the stored Day Books use (the tool never makes a new one), most used first. */
export function voucherTypes(vouchers: TallyVoucher[]): string[] {
  const n = new Map<string, number>();
  for (const v of vouchers) if (!v.cancelled && v.type) n.set(v.type, (n.get(v.type) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 200);
}
