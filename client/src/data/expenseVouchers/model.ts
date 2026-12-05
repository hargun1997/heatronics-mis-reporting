// Expense vouchers (/accounts/expense-vouchers, founder 4 Dec 2026): upload the month's expense bills per head (Amazon,
// Flipkart, Meta …), read them, build one Tally voucher per bill, download the Tally XML + a check guide.
// Expense parts only (purchase-type vouchers and the JVs that go with them). Sales stay with Tranzact and the plugins.
// Pure: no React, no fetch. Tested in server/test/expenseVouchers.test.ts.

/** The factory GSTIN (Uttar Pradesh) = the home registration. Other Heatronics GSTINs share the PAN. */
export const HOME_GSTIN = '09AAGCH6109J1ZE';
export const OWN_PAN = HOME_GSTIN.slice(2, 12);

export const STATE_BY_CODE: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
  '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '32': 'Kerala',
  '33': 'Tamil Nadu', '36': 'Telangana', '37': 'Andhra Pradesh',
};

export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const stateOf = (gstin?: string | null) => (gstin && GSTIN_RE.test(gstin) ? STATE_BY_CODE[gstin.slice(0, 2)] ?? `State ${gstin.slice(0, 2)}` : null);
/** A foreign supplier's Indian registration for online services (OIDAR): "99" + year + 3-letter country + … ("9921SGP29003OS0"). */
export const isOidar = (gstin?: string | null) => !!gstin && /^99\d{2}[A-Z]{3}\d{5}[A-Z0-9]{3}$/.test(gstin);
export const isOwnGstin = (gstin?: string | null) => !!gstin && GSTIN_RE.test(gstin) && gstin.slice(2, 12) === OWN_PAN;

// ---------------------------------------------------------------------------------------------------------------------------
// Heads: one per kind of bill. Ledgers marked confirmed:false are not confirmed in Tally yet (founder's list, Oct 2026).

export type Settle = 'creditor' | 'collection' | 'wallet' | 'payable';
export interface Head {
  id: string;
  label: string;
  /** The files to drop, in plain words. */
  files: string;
  partyLedger: string;
  expenseLedger: string;
  /** How the bill is settled: against a creditor, a collection ledger (fee taken from a payout), a prepaid wallet, or paid. */
  settle: Settle;
  tds?: { section: string; rate: number };
  /** TDS ledger that wins over what past vouchers used (a head moved to a new ledger). */
  tdsLedger?: string;
  /** Transporter (GTA) bills: GST on reverse charge when the bill charges none. */
  rcm?: boolean;
  /** Reverse charge rate when the bill says GST is payable by us (GTA 5 %). Default 18 %. */
  rcmRate?: number;
  /** Every line of the bill goes on the ONE expense ledger (ad invoices: campaign lines are not fee kinds). */
  oneLedger?: boolean;
  /** The supplier dates each bill the day after the spend (Meta, founder 5 Dec 2026): the voucher is dated the day before the bill. */
  billDayBefore?: boolean;
  /** TDS the platform pays back: Dr this receivable, the party keeps the full bill (Amazon ADS bills: "TDS (Amazon)", Tally export 5 Dec 2026). */
  tdsRecover?: string;
  /** TDS only on the ad lines of the bill (founder, 5 Dec 2026: marketplace commission and fees carry no TDS under 194-O; ads do). */
  tdsOnAds?: boolean;
  /** Other expense ledgers of this head a fee line may go to, though the party's past bills never used them (BiteSpeed plan lines). */
  extraLedgers?: string[];
  /** Fee lines that always go to one ledger, checked before the word match (Flipkart "Delivery Charges" → its own ledger). */
  itemLedgers?: { match: RegExp; ledger: string }[];
  confirmed: boolean;
}

// Ledgers and voucher type per head = the Accounts Handbook's booking rules (3rd "Book all expense invoices" checklist, handbook c27).
// They are only a first guess: a name is matched to the Tally masters (`resolveLedger`), and the party's own past vouchers win.
/** Technical services 194J at 2 % (founder, 5 Dec 2026): own ledger + nature in Tally; Shopflo, BiteSpeed, IVR from now on. The older
 *  bills on "TDS Payable - 194J (Professional)" are re-linked later (Tally audit task). */
export const TDS_194J_TECH = 'TDS Payable - 194J(Technical Services)';
/** 194J at 10 % = professional (CA, legal, consultancy): nature "194J-Legal/Professional Charges". */
export const TDS_194J_PROF = 'TDS Payable - 194J (Professional)';

export const HEADS: Head[] = [
  { id: 'amazon', tdsRecover: 'TDS (Amazon)', label: 'Amazon', files: 'Fee and Ads invoices', partyLedger: 'Amazon Expenses (Creditors)', expenseLedger: 'Amazon Fees (Generic)', settle: 'collection', tds: { section: '194C', rate: 0.02 }, confirmed: true },
  { id: 'flipkart', label: 'Flipkart', files: 'Commission and Ads invoices', partyLedger: 'Flipkart Seller Account', expenseLedger: 'Flipkart -Commision Fees', settle: 'collection', tds: { section: '194C', rate: 0.02 }, tdsOnAds: true, confirmed: true,
    itemLedgers: [{ match: /deliver|shipping|logistic|courier/i, ledger: 'Flipkart Delivery Charges' }] },
  { id: 'blinkit', label: 'Blinkit', files: 'Ads and service tax invoices (PDF). Payout Excel files are not bills', partyLedger: 'Blink Commerce Private Limited', expenseLedger: 'Blinkit Advertising', settle: 'creditor', confirmed: true },
  { id: 'meta', label: 'Meta ads', files: 'Monthly ad invoices', partyLedger: 'Facebook India Online Services Private Limited', expenseLedger: 'Meta Ads (Direct)', settle: 'wallet', tds: { section: '194C', rate: 0.02 }, oneLedger: true, billDayBefore: true, confirmed: true },
  { id: 'google', label: 'Google ads', files: 'Monthly ad invoices', partyLedger: 'Google India Pvt Ltd', expenseLedger: 'Google Ads (Direct)', settle: 'wallet', tds: { section: '194C', rate: 0.02 }, oneLedger: true, confirmed: true },
  { id: 'snapmint', label: 'Snapmint', files: 'Commission invoice', partyLedger: 'Snapmint Collection', expenseLedger: 'BNPL Processing Fee - Snapmint', settle: 'collection', tds: { section: '194H', rate: 0.02 }, confirmed: true },
  { id: 'easebuzz', label: 'Easebuzz', files: 'MDR invoice', partyLedger: 'Easebuzz Collection A/c', expenseLedger: 'PG Transaction Fee - Easebuzz', settle: 'collection', tds: { section: '194H', rate: 0.02 }, confirmed: true },
  { id: 'shiprocket', label: 'Shiprocket', files: 'Freight invoices', partyLedger: 'ShipRocket Collection', expenseLedger: 'Freight Charges (Shiprocket)', settle: 'collection', tds: { section: '194C', rate: 0.02 }, confirmed: true },
  { id: 'delhivery', label: 'Delhivery', files: 'Freight invoices', partyLedger: 'Delhivery Limited', expenseLedger: 'Warranty Shipping - DelhiveryOne', settle: 'creditor', tds: { section: '194C', rate: 0.02 }, confirmed: true },
  { id: 'porter', label: 'Porter', files: 'Monthly tax invoice', partyLedger: 'Porter', expenseLedger: 'Freight Inward - Porter/Transport', settle: 'wallet', tds: { section: '194C', rate: 0.02 }, rcmRate: 0.05, confirmed: true },
  { id: 'shopflo', label: 'Shopflo', files: 'Monthly invoice', partyLedger: 'SHOPFLO TECHNOLOGIES PVT LTD', expenseLedger: 'Checkout Fee - Shopflo', settle: 'creditor', tds: { section: '194J', rate: 0.02 }, tdsLedger: TDS_194J_TECH, confirmed: true },
  // BiteSpeed (WhatsApp marketing; books Apr–Nov 2026): Purchase-Expense, Dr Bitespeed Communication Charges + IGST 18 %, TDS 194J 2 %,
  // Cr the bill-wise party "Actartly Technology Pvt. Ltd. (Bite Speed)" (Karnataka). Plan / subscription lines → "Bitespeed Subscription".
  { id: 'bitespeed', label: 'BiteSpeed', files: 'Invoice and Billing Breakdown (WhatsApp credits, plan)', partyLedger: 'Actartly Technology Pvt. Ltd. (Bite Speed)', expenseLedger: 'Bitespeed Communication Charges', extraLedgers: ['Bitespeed Subscription'], settle: 'creditor', tds: { section: '194J', rate: 0.02 }, tdsLedger: TDS_194J_TECH, confirmed: true },
  // IVR (customer calls; founder 5 Dec 2026: "IVR solutions invoices … take from Krishna"). NOT in the books yet: party = the telecom
  // creditor made in Tally (Cityline, 0 vouchers), expense ledger to create; TDS section for the CA. confirmed: false until a first bill.
  { id: 'ivr', label: 'IVR', files: 'Monthly IVR invoice (Krishna, CX, sends it)', partyLedger: 'Cityline Telecommunications Private Limited', expenseLedger: 'IVR Charges', settle: 'creditor', tds: { section: '194J', rate: 0.02 }, tdsLedger: TDS_194J_TECH, confirmed: false },
  { id: 'other', label: 'Other bills', files: 'Any other expense bill', partyLedger: 'Read from the bill', expenseLedger: 'Picked from past vouchers', settle: 'creditor', confirmed: false },
];
/** The 'Other bills' head has no expense ledger of its own: the party's past vouchers give it, else a person picks it. */
const PICK_LEDGER = 'Picked from past vouchers';
export const headById = (id: string) => HEADS.find((h) => h.id === id) ?? HEADS[HEADS.length - 1];

export const SETTLE_WORDS: Record<Settle, string> = {
  creditor: 'Bill to pay',
  collection: 'Fee taken from payout',
  wallet: 'Paid from prepaid wallet',
  payable: 'Bill to pay',
};

// ---------------------------------------------------------------------------------------------------------------------------
// A bill as read from a file.

export interface Bill {
  id: string;
  headId: string;
  file: string;
  page?: number;
  supplier: string;
  supplierGstin: string | null;
  /** The Heatronics GSTIN printed on the bill (which registration it is billed to). */
  billedToGstin: string | null;
  billNo: string;
  date: string; // ISO yyyy-mm-dd
  taxable: number;
  /** GST as printed on the bill. All 0 = no GST charged. */
  igst: number;
  cgst: number;
  sgst: number;
  total: number;
  /** Bill from outside India (import of services). */
  foreign?: boolean;
  /** Reader confidence 0..1. */
  confidence: number;
  /** Ledger picked from past vouchers of this party (overrides the head default). */
  pastLedger?: { ledger: string; count: number };
  nature?: string;
  /** What the reader could not read or found wrong. */
  notes?: string;
  /** What the stored Tally books say (server read). */
  learned?: Learned;
  /** Changes made by hand on the page. Each one wins over the suggestion. */
  override?: Override;
  /** This bill is in an XML file already downloaded for import. It stays out of the next file. */
  exportedIn?: { id: string; at: string };
  /** A credit note / credit memo (fee reversal, refund). Amounts are positive; the voucher lowers the expense. */
  credit?: boolean;
  /** Fee lines before tax, as printed (Amazon fee invoices list several). */
  items?: { description: string; amount: number }[];
  /** The invoice a credit note reverses, when printed. */
  againstBill?: string;
  /** The bill says GST is payable by us on reverse charge. */
  reverseCharge?: boolean;
  /** Paid in full by an advertising / promotional credit: no money paid. Not booked. */
  paidByCredit?: boolean;
}

/**
 * Is this a credit note? The reader sets `credit`. Bills read before 4 Dec 2026 carry no flag: an Amazon number with "-C-"
 * (KA-C-27-…), minus amounts, or a reader note that names a credit note / memo also count.
 */
export const isCredit = (b: Bill) => b.credit === true
  || b.total < 0 || b.taxable < 0
  || (b.headId === 'amazon' && /^[A-Z]{2}-C-\d/.test(b.billNo))
  || /credit (note|memo)/i.test(b.notes ?? '');

/** Hand changes to one voucher. `ledgers` is keyed by the line key (expense, igst, cgst, sgst, rcm-*, tds, party). */
export interface Override {
  voucherType?: string;
  tax?: TaxKind;
  /** null = no TDS on this bill. */
  tds?: { section: string; rate: number } | null;
  ledgers?: Record<string, string>;
  narration?: string;
}

export type OverrideChange = Partial<Override> & { ledger?: { key: string; name: string; suggested: string } };

/** Merge one hand change into the bill's override; a ledger set back to its suggestion is dropped. */
export function mergeOverride(cur: Override | undefined, change: OverrideChange): Override | undefined {
  const next: Override = { ...(cur ?? {}) };
  const { ledger, ...rest } = change;
  Object.assign(next, rest);
  // A TDS choice from the list drops a hand-typed TDS ledger, so the ledger follows the chosen section and rate.
  if ('tds' in change && !ledger && next.ledgers?.tds) {
    const l = { ...next.ledgers }; delete l.tds; next.ledgers = Object.keys(l).length ? l : undefined;
  }
  if (ledger) {
    const l = { ...(next.ledgers ?? {}) };
    if (!ledger.name.trim() || ledger.name.trim() === ledger.suggested) delete l[ledger.key]; else l[ledger.key] = ledger.name.trim();
    next.ledgers = Object.keys(l).length ? l : undefined;
  }
  for (const k of Object.keys(next) as (keyof Override)[]) if (next[k] === undefined || next[k] === '') delete next[k];
  return Object.keys(next).length ? next : undefined;
}

export const TDS_CHOICES: { id: string; label: string; tds: { section: string; rate: number } | null }[] = [
  { id: 'none', label: 'No TDS', tds: null },
  { id: '194C-1', label: '194C 1% (job work, individual)', tds: { section: '194C', rate: 0.01 } },
  { id: '194C-2', label: '194C 2% (contract, company)', tds: { section: '194C', rate: 0.02 } },
  { id: '194H-2', label: '194H 2% (commission)', tds: { section: '194H', rate: 0.02 } },
  { id: '194J-2', label: '194J 2% (technical)', tds: { section: '194J', rate: 0.02 } },
  { id: '194J-10', label: '194J 10% (professional)', tds: { section: '194J', rate: 0.1 } },
  { id: '194I-2', label: '194I 2% (machine rent)', tds: { section: '194I', rate: 0.02 } },
  { id: '194I-10', label: '194I 10% (building rent)', tds: { section: '194I', rate: 0.1 } },
];
/** Section and rate a TDS ledger stands for (Tally's names): 194J (Technical Services) 2 %, 194J (Professional) 10 %, 194C / 194H 2 %,
 *  194I by "building" / "machine". null when the name gives no section. `current` keeps its rate when the section is the same. */
export function tdsRuleOfLedger(name: string | undefined, current?: { section: string; rate: number } | null): { section: string; rate: number } | null {
  const n = name ?? '';
  const sec = /\b(19[0-9][A-Z]{0,2})/.exec(n)?.[1];
  if (!sec) return null;
  if (sec === '194J') return { section: '194J', rate: /technical/i.test(n) ? 0.02 : /profess|legal/i.test(n) ? 0.1 : current?.section === '194J' ? current.rate : 0.1 };
  if (sec === '194I') return { section: '194I', rate: /machin|plant|equip/i.test(n) ? 0.02 : /build|land|rent/i.test(n) ? 0.1 : current?.section === '194I' ? current.rate : 0.1 };
  if (current?.section === sec) return current;
  return { section: sec, rate: sec === '194Q' ? 0.001 : 0.02 };
}
export const tdsChoiceId = (t: { section: string; rate: number } | null) =>
  !t ? 'none' : TDS_CHOICES.find((c) => c.tds && c.tds.section === t.section && Math.abs(c.tds.rate - t.rate) < 1e-9)?.id ?? 'none';

/** Voucher types offered on the page, before the ones Tally has. */
export const DEFAULT_VOUCHER_TYPES = ['Purchase-Services', 'Purchase-Expense', 'Purchase-Capital', 'Debit Note', 'Journal'];
export interface Learned {
  partyLedger?: string;
  partyHow?: 'gstin' | 'name';
  pastLedger?: { ledger: string; count: number };
  tdsLedger?: string;
  booked?: string;
  pastVouchers: number;
  /** Voucher type this party's past bills / credit notes used in Tally. */
  voucherType?: string;
  creditType?: string;
  /** Every expense ledger the party's past vouchers used (same kind first), then the other ledgers of the same groups (count 0). */
  expenseLedgers?: { ledger: string; count: number }[];
  /** Past bills of the same kind and how many of them carried TDS. */
  tdsSeen?: { with: number; of: number };
  basis?: 'series' | 'party';
}

/** Real ledger names from Tally (GET /api/expense-vouchers/context). Without it the generic names are used and flagged. */
export interface TaxLedgers {
  igst?: string; cgst?: string; sgst?: string;
  rcmIgst?: string; rcmCgst?: string; rcmSgst?: string;
  rcmIgstPayable?: string; rcmCgstPayable?: string; rcmSgstPayable?: string;
  tds: Record<string, string>;
  /** Input GST ledgers of a branch GSTIN, by state in capitals. */
  byState?: Record<string, { igst?: string; cgst?: string; sgst?: string }>;
  /** Input GST ledgers by rate in the name ("18" → "IGST Input - 18%", CGST "9" → "CGST Input - 9%"). */
  byRate?: { igst?: Record<string, string>; cgst?: Record<string, string>; sgst?: Record<string, string> };
}
/** `known` = every ledger in the Tally masters (Tally health); `types` = every voucher type the Day Books use. Nothing outside them is made. */
/** A supplier bill already in the stored Tally books (server /context). */
export interface BookedRef { ref: string; party: string; gstin: string; date: string; label: string }

export interface Ctx { /** Bills in the stored books, checked on every load (a voucher deleted in Tally comes back). */ booked?: BookedRef[]; tax?: TaxLedgers; known?: Set<string>; types?: string[]; /** Ledgers with bill-wise details on (Tally masters). */ billWise?: Set<string> }

const norm = (s: string) => s.toLowerCase().replace(/\ba\s*\/\s*c\b|\(a\/c\)|\bpvt\b\.?|\bprivate\b|\bltd\b\.?|\blimited\b|[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
/** The Tally name for a ledger: exact, else the same name with case / punctuation / "A/c" / "Pvt Ltd" ignored, else null (to create). */
export function resolveLedger(name: string, known: Set<string> | null | undefined): string | null {
  if (!known || !known.size) return name;
  if (known.has(name)) return name;
  const n = norm(name);
  if (!n) return null;
  for (const k of known) if (norm(k) === n) return k;
  return null;
}
/** The head whose party ledger the books used for this bill ("Blink Commerce Private Limited (Delhi)" → blinkit), else null. */
export function headForParty(party: string | undefined | null): string | null {
  const p = party ? norm(party) : '';
  if (!p) return null;
  const hit = HEADS.filter((h) => h.id !== 'other' && h.confirmed).filter((h) => { const n = norm(h.partyLedger); return n && (p === n || p.startsWith(`${n} `)); });
  return hit.length === 1 ? hit[0].id : null;
}
/** The Tally voucher type: exact or same name in another case, else null (the tool never makes a new voucher type). */
export function resolveType(name: string, types: string[] | undefined): string | null {
  if (!types || !types.length) return name;
  return types.find((t) => t === name) ?? types.find((t) => t.toLowerCase() === name.toLowerCase()) ?? null;
}

export type TaxKind = 'igst' | 'cgst-sgst' | 'rcm-igst' | 'rcm-cgst-sgst' | 'none';
export const TAX_WORDS: Record<TaxKind, string> = {
  igst: 'IGST',
  'cgst-sgst': 'CGST + SGST',
  'rcm-igst': 'RCM IGST',
  'rcm-cgst-sgst': 'RCM CGST + SGST',
  none: 'No GST',
};

export interface TaxCall {
  kind: TaxKind;
  rate: number; // 0.18, 0.05 …
  /** GST charged with no input credit: it goes into the expense. */
  gstToCost?: boolean;
  /** Why, in one line (ASD-STE100). */
  why: string;
  /** Problems found on the bill. */
  issues: string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const GTA_RCM_RATE = 0.05;

/** Decide IGST vs CGST + SGST vs RCM from the two GSTINs and the tax printed on the bill. */
export function detectTax(b: Bill, head: Head): TaxCall {
  const issues: string[] = [];
  const printed = b.igst + b.cgst + b.sgst;
  const buyer = b.billedToGstin ?? HOME_GSTIN;
  if (!b.billedToGstin) { if (!b.foreign) issues.push('The bill shows no Heatronics GSTIN. Check that it is billed to us.'); }
  else if (!GSTIN_RE.test(b.billedToGstin)) issues.push('The Heatronics GSTIN on the bill is not valid. Ask for a new bill.');
  else if (!isOwnGstin(b.billedToGstin)) issues.push('The bill is billed to a GSTIN that is not ours. Ask for a new bill.');
  const buyerState = buyer.slice(0, 2);

  // A foreign supplier registered in India for online services (OIDAR, GSTIN "99…", e.g. Shopify) that charged IGST: no reverse
  // charge, and no input credit (the bill is not in GSTR-2B), so the GST is part of the cost.
  if ((b.foreign || isOidar(b.supplierGstin)) && printed > 0) {
    return { kind: 'none', rate: 0, gstToCost: true, why: 'Foreign supplier charged IGST (online services). No reverse charge and no input credit: the GST is part of the cost.', issues: [...issues.filter((i) => !/no Heatronics GSTIN/.test(i)), 'Add our GSTIN to this account, so that the next bills give input credit.'] };
  }
  if (b.foreign) {
    return { kind: 'rcm-igst', rate: 0.18, why: 'Supplier is outside India. Pay IGST on reverse charge (import of services).', issues };
  }
  // A GTA head on reverse charge (Porter, founder 5 Dec 2026: "Porter is with RCM"): never input GST in the voucher. Porter's invoice prints
  // the GST that we pay on reverse charge, and its total is the taxable value; the books post Freight less TDS only.
  if (head.rcmRate) {
    const sameState = !!b.supplierGstin && b.supplierGstin.slice(0, 2) === buyerState;
    const addsGst = printed > 0 && Math.abs(b.taxable + printed - b.total) <= 1 && Math.abs(b.taxable - b.total) > 1;
    return {
      kind: sameState ? 'rcm-cgst-sgst' : 'rcm-igst', rate: head.rcmRate,
      why: `${head.label} bills are on reverse charge (GTA). No GST in the voucher: we pay ${Math.round(head.rcmRate * 100)}% GST on reverse charge.`,
      issues: addsGst ? [...issues, 'The bill adds GST to its total, but this supplier is on reverse charge. Check the bill with the supplier.'] : issues,
    };
  }
  if (!b.supplierGstin) {
    if (b.reverseCharge && printed === 0) return { kind: 'rcm-cgst-sgst', rate: head.rcmRate ?? 0.18, why: 'The bill says GST is payable by us on reverse charge.', issues };
    if (head.rcm) return { kind: 'rcm-cgst-sgst', rate: GTA_RCM_RATE, why: 'Transporter bill with no GSTIN. Pay GST on reverse charge.', issues };
    if (printed > 0) issues.push('The bill charges GST but shows no supplier GSTIN. Do not take input credit.');
    return { kind: 'none', rate: 0, why: 'Supplier has no GSTIN. No input credit.', issues };
  }
  if (!GSTIN_RE.test(b.supplierGstin)) issues.push('The supplier GSTIN is not valid. Check it on the GST portal.');
  const same = b.supplierGstin.slice(0, 2) === buyerState;

  if (printed === 0 && b.reverseCharge) {
    const r = head.rcmRate ?? 0.18;
    return { kind: same ? 'rcm-cgst-sgst' : 'rcm-igst', rate: r, why: `The bill says GST is payable by us on reverse charge. ${same ? 'CGST + SGST' : 'IGST'} at ${Math.round(r * 100)}%.`, issues };
  }
  if (printed === 0) {
    if (head.rcm) {
      return { kind: same ? 'rcm-cgst-sgst' : 'rcm-igst', rate: GTA_RCM_RATE, why: `Transporter charged no GST. Pay ${same ? 'CGST + SGST' : 'IGST'} on reverse charge at 5%.`, issues };
    }
    return { kind: 'none', rate: 0, why: 'The bill charges no GST.', issues };
  }
  const rate = b.taxable > 0 ? Math.round((printed / b.taxable) * 100) / 100 : 0;
  if (b.taxable >= 10 && ![0.05, 0.12, 0.18, 0.28].includes(rate)) issues.push(`GST is ${Math.round(rate * 1000) / 10}% of the taxable value. Check the amounts.`);
  if (same && b.igst > 0) issues.push('Supplier and Heatronics are in the same state, but the bill charges IGST. Ask for a new bill.');
  if (!same && b.cgst + b.sgst > 0) issues.push('Supplier and Heatronics are in different states, but the bill charges CGST + SGST. Ask for a new bill.');
  if (Math.abs(b.taxable + printed - b.total) > 1) issues.push('Taxable + GST is not equal to the bill total. Check the amounts.');
  const kind: TaxKind = b.igst > 0 ? 'igst' : 'cgst-sgst';
  const us = buyer !== HOME_GSTIN && isOwnGstin(buyer) ? `our ${STATE_BY_CODE[buyerState] ?? buyerState} branch` : 'us';
  const why = same
    ? `Supplier in ${stateOf(b.supplierGstin)}, same state as ${us}. CGST + SGST.`
    : `Supplier in ${stateOf(b.supplierGstin)}, billed to ${us} in ${STATE_BY_CODE[buyerState] ?? buyerState}. IGST.`;
  return { kind, rate, why, issues };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The voucher for a bill.

export interface Line {
  side: 'Dr' | 'Cr'; ledger: string; amount: number; kind: 'party' | 'expense' | 'gst' | 'rcm' | 'tds';
  /** Stable name of the line, for hand changes to its ledger. */
  key: string;
  /** The ledger before any hand change. */
  suggested: string;
}
/** review = no problem found, waiting for approval · check = has problems · ready = approved by a person (only these go in the XML). */
/** ambiguous = the reader was not sure, or the same bill number came twice with other amounts: a person decides. */
export type VoucherStatus = 'review' | 'check' | 'ambiguous' | 'ready' | 'skip' | 'exported';
export interface Voucher {
  id: string;
  bill: Bill;
  head: Head;
  voucherType: string;
  tax: TaxCall;
  /** `base` = the amount the TDS is on (the taxable value, or the ad lines for Flipkart). */
  tds: { section: string; rate: number; amount: number; base?: number } | null;
  lines: Line[];
  /** Voucher date (YYYY-MM-DD). = the bill date, or the day before it for a head with `billDayBefore` (Meta). */
  date: string;
  /** The voucher date falls in an earlier month than the one being booked: never approved here. */
  otherMonth?: boolean;
  status: VoucherStatus;
  issues: string[];
  /** Ledgers this voucher needs that the Tally masters do not have. The tool never makes them: a person creates them in Tally. */
  toCreate: string[];
  /** The party ledger keeps bill-wise details: the XML carries a New Ref / Agst Ref (else none, as Tally's own export). */
  billWise?: boolean;
  /** The TDS went to a receivable (platform pays it back): the party keeps the full bill. */
  tdsRecovered?: boolean;
  narration: string;
}

/** Every ledger to create, with the vouchers that wait for it (shown in "Ledgers to create"). */
export function ledgersToCreate(vs: Voucher[]): { ledger: string; kind: Line['kind']; vouchers: Voucher[] }[] {
  const m = new Map<string, { ledger: string; kind: Line['kind']; vouchers: Voucher[] }>();
  for (const v of vs) for (const n of v.toCreate) {
    const row = m.get(n) ?? { ledger: n, kind: v.lines.find((l) => l.ledger === n)?.kind ?? 'expense', vouchers: [] };
    row.vouchers.push(v);
    m.set(n, row);
  }
  return [...m.values()].sort((a, b) => b.vouchers.length - a.vouchers.length);
}

const STOPW = new Set(['fee', 'fees', 'charge', 'charges', 'amazon', 'shiprocket', 'flipkart', 'service', 'services', 'the', 'and', 'for', 'with', 'india', 'pvt', 'ltd', 'fba']);
// "Ad", "Ads", "Advertising" and "Marketing" are one idea ("Flipkart Ad Services Fee" had no word left after the stop words).
const wordsOf = (s: string) => new Set((s.toLowerCase().replace(/charge\s*back/g, 'chargeback').replace(/\b(ads?|advert\w*|marketing)\b/g, 'advert')
  .match(/[a-z]{3,}/g) ?? []).filter((w) => !STOPW.has(w)).map((w) => w.replace(/(.)\1+/g, '$1')));
/** Two words are the same when equal, or when they share their first 7 letters (Tally's "Processig" = "Processing"). */
const sameWord = (a: string, b: string) => a === b || (a.length >= 7 && b.length >= 7 && a.slice(0, 7) === b.slice(0, 7));
/** Fee lines → expense ledgers (summed per ledger). No usable lines = one line on the main ledger. */
export function splitItems(b: Bill, main: string, known?: Set<string>): { ledger: string; amount: number; unmatched: string[] }[] {
  const items = (b.items ?? []).filter((i) => i.amount > 0);
  const sum = r2(items.reduce((a, i) => a + i.amount, 0));
  const rules = headById(b.headId).itemLedgers ?? [];
  const ruleFor = (d: string) => rules.find((r) => r.match.test(d))?.ledger;
  if (!items.length || Math.abs(sum - b.taxable) > 1) return [{ ledger: main, amount: b.taxable, unmatched: [] }];
  // One fee line: its own ledger only by a head rule or a clear word match (Flipkart India "Delivery Charges"), else the main ledger.
  if (items.length === 1) {
    const one = items[0].description;
    const learned1 = (b.learned?.expenseLedgers ?? []).map((x) => x.ledger);
    const pool1 = learned1.length ? learned1 : [...(known ?? [])].filter((n) => new RegExp(b.headId, 'i').test(n));
    const w1 = [...wordsOf(one)].filter((x) => x !== b.headId);
    const hit = ruleFor(one) ?? pool1.find((l) => { const lw = [...wordsOf(l)]; return w1.length > 0 && w1.every((x) => lw.some((y) => sameWord(x, y))); });
    return [{ ledger: hit ?? main, amount: b.taxable, unmatched: [] }];
  }
  // The party's ledgers (this kind of bill first, then its other ledgers, then the other ledgers of the same groups), else the known
  // ledgers named for the head.
  const learned = (b.learned?.expenseLedgers ?? []).map((x) => x.ledger);
  const extra = (headById(b.headId).extraLedgers ?? []).filter((n) => !known?.size || known.has(n));
  const base = learned.length ? learned : [...(known ?? [])].filter((n) => new RegExp(b.headId, 'i').test(n) && wordsOf(n).size);
  const pool = [...new Set([...base, ...extra])];
  const out = new Map<string, { ledger: string; amount: number; unmatched: string[] }>();
  for (const it of items) {
    const w = [...wordsOf(it.description)];
    const exact = ruleFor(it.description) ?? pool.find((l) => l.toLowerCase().trim() === it.description.toLowerCase().trim());
    let best = exact ?? '', score = exact ? 99 : 0;
    for (const l of exact ? [] : pool) {
      const lw = [...wordsOf(l)];
      const s = w.filter((x) => lw.some((y) => sameWord(x, y))).length;
      if (s > score) { best = l; score = s; } // ties keep the earlier (more used) ledger
    }
    const ledger = score ? best : main;
    const row = out.get(ledger) ?? { ledger, amount: 0, unmatched: [] };
    row.amount = r2(row.amount + it.amount);
    if (!score) row.unmatched.push(it.description);
    out.set(ledger, row);
  }
  // Rounding: the lines add up to the taxable value exactly.
  const rows = [...out.values()];
  const diff = r2(b.taxable - rows.reduce((a, r) => a + r.amount, 0));
  if (diff) rows[0].amount = r2(rows[0].amount + diff);
  return rows;
}

const SUPPLIER_STOP = new Set(['private', 'limited', 'india', 'services', 'service', 'online', 'technologies', 'solutions', 'creditors', 'expenses', 'collection', 'seller', 'direct']);
const nameWords = (s: string) => (s.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !SUPPLIER_STOP.has(w));
/** Does the bill's supplier look like the head's party ("Shopify Commerce Singapore" under the Shopflo head does not)? */
export const supplierFitsHead = (supplier: string, head: Head) => {
  if (head.id === 'other' || !supplier || supplier === 'Not read') return true;
  const hw = new Set([...nameWords(head.partyLedger), ...nameWords(head.label), ...nameWords(head.expenseLedger)]);
  return nameWords(supplier).some((w) => hw.has(w));
};
/** TDS section from a TDS ledger name ("TDS Payable - 194J (Professional)" → 194J). */
const sectionOf = (ledger?: string) => /\b(19[0-9][A-Z]{0,2})\b/.exec(ledger ?? '')?.[1];

/** A supplier bill is a purchase-type voucher, a supplier credit note a Debit Note. Never Sales / Credit Note / Receipt / Payment / Journal. */
export function rightFamily(type: string, credit: boolean): boolean {
  if (/sales|credit note|receipt|payment|contra|journal|stock|delivery|order|memo/i.test(type)) return false;
  return credit ? /debit note/i.test(type) : /purchase/i.test(type);
}

const dayBefore = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const MONTH_WORDS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthWord = (ym: string) => `${MONTH_WORDS[Number(ym.slice(5, 7)) - 1] ?? ym} ${ym.slice(0, 4)}`;

/** `month` (YYYY-MM): the month being booked. A voucher dated before it (a Meta bill of the 1st = spend of the last day of the month
 *  before) belongs to that month and is not booked again here. */
export function buildVoucher(b: Bill, opts: { duplicateOf?: string | null; ambiguous?: string | null; ctx?: Ctx; month?: string } = {}): Voucher {
  // Old reads of a credit note may carry minus amounts: the voucher works on positive amounts and flips the sides.
  if (b.total < 0 || b.taxable < 0) {
    const a = Math.abs;
    b = { ...b, taxable: a(b.taxable), igst: a(b.igst), cgst: a(b.cgst), sgst: a(b.sgst), total: a(b.total), credit: true };
  }
  // A bill under "Other bills" whose party the books know as a head's party (Snapmint Collection, Amazon Expenses (Creditors), a Blinkit
  // state party …) is booked as that head: same ledgers and TDS from One invoice and from the monthly tool (founder, 5 Dec 2026).
  if (b.headId === 'other') { const id = headForParty(b.learned?.partyLedger); if (id) b = { ...b, headId: id }; }
  const head = headById(b.headId);
  const o = b.override ?? {};
  const found = detectTax(b, head);
  let tax: TaxCall = found;
  if (o.tax && o.tax !== found.kind) {
    const printedRate = b.taxable > 0 ? Math.round(((b.igst + b.cgst + b.sgst) / b.taxable) * 100) / 100 : 0;
    const rate = o.tax === 'none' ? 0 : o.tax.startsWith('rcm') ? (found.rate || (head.rcm ? GTA_RCM_RATE : 0.18)) : printedRate || found.rate;
    tax = { kind: o.tax, rate, why: `Set by hand. The suggestion was ${TAX_WORDS[found.kind]}.`, issues: found.issues.filter((i) => !/charges (IGST|CGST)/.test(i)) };
  }
  const t = opts.ctx?.tax;
  const known = opts.ctx?.known && opts.ctx.known.size ? opts.ctx.known : null;
  const issues = [...tax.issues];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date)) issues.push('The bill date is not read. Type it from the bill.');
  if (b.confidence < 0.8) issues.push('The reader is not sure of some values. Compare them with the bill.');
  if (b.notes && b.confidence < 0.9) issues.push(`Reader note: ${b.notes}`);
  if (opts.duplicateOf) issues.push(`This bill number is already booked (${opts.duplicateOf}). Do not book it again.`);
  if (opts.ambiguous) issues.push(opts.ambiguous);
  if (!known && !head.confirmed) issues.push(`The ledger "${head.expenseLedger}" is not confirmed in Tally.`);

  // GST ledgers by rate, as the books do (IGST Input - 18%, CGST Input - 9% …). Checked in the books on 4 Dec 2026: a bill billed to a
  // branch GSTIN (Amazon HR / KA / MH / TG) is booked on the same home ledgers and the plain Purchase-Expense type. A branch's own
  // ledger ("-<STATE>") is used only when Tally has one.
  const isCr = isCredit(b);
  const gstRate = b.taxable > 0 ? Math.round(((b.igst + b.cgst + b.sgst) / b.taxable) * 100) : 0;
  const byRate = (kind: 'igst' | 'cgst' | 'sgst') => {
    const m = t?.byRate?.[kind];
    if (!m) return undefined;
    const want = kind === 'igst' ? gstRate : gstRate / 2;
    return m[String(want)] ?? undefined;
  };
  const branchState = b.billedToGstin && b.billedToGstin !== HOME_GSTIN && isOwnGstin(b.billedToGstin) ? (STATE_BY_CODE[b.billedToGstin.slice(0, 2)] ?? '').toUpperCase() : '';
  const bg = branchState ? t?.byState?.[branchState] : undefined;
  // A bill billed to a branch GSTIN takes the same rate ledgers as home (Tally export of an HR bill: "CGST Input - 9%"); a branch ledger only when
  // Tally has no rate ledger.
  const gIgst = byRate('igst') ?? bg?.igst ?? t?.igst, gCgst = byRate('cgst') ?? bg?.cgst ?? t?.cgst, gSgst = byRate('sgst') ?? bg?.sgst ?? t?.sgst;
  // A bill whose supplier is not the head's party (a Shopify bill in the Shopflo folder) never takes the head's ledgers.
  const fits = supplierFitsHead(b.supplier, head) || !!b.learned?.partyLedger;
  const supplierWord = nameWords(b.supplier)[0];
  const ownExpense = !fits && supplierWord && known
    ? [...known].find((n) => n.toLowerCase().includes(supplierWord) && !/receivable|debtor|sales|prepaid|cod\b|payable|creditor/i.test(n)) : undefined;
  const expense = b.pastLedger?.ledger ?? (fits ? head.expenseLedger : ownExpense ?? PICK_LEDGER);
  if (!fits) issues.push(`This bill is from ${b.supplier}, not ${head.label}. Check the party and the expense ledger.`);
  const lines: Line[] = [];
  const add = (side: Line['side'], key: string, kind: Line['kind'], ledger: string, amount: number) => {
    const name = o.ledgers?.[key]?.trim() || ledger;
    lines.push({ side, key, kind, ledger: name, suggested: ledger, amount: r2(amount) });
  };
  // A bill with several fee lines (Amazon: storage, weight handling, pick and pack …) takes one expense ledger per kind of fee, as the
  // books do. Each line goes to the party's past ledger with the most words in common, else the main expense ledger.
  // Ad invoices (Meta, Google): campaign lines all go on the one ad ledger, as the books do (founder, 5 Dec 2026).
  const split = fits && !head.oneLedger ? splitItems(b, expense, opts.ctx?.known) : [{ ledger: expense, amount: b.taxable, unmatched: [] as string[] }];
  // GST with no input credit (a foreign online-services bill) is part of the cost: each expense line takes its share.
  const toCost = tax.gstToCost ? r2(b.igst + b.cgst + b.sgst) : 0;
  if (toCost) {
    let left = toCost;
    split.forEach((x, i) => { const share = i === split.length - 1 ? left : r2((toCost * x.amount) / (b.taxable || 1)); x.amount = r2(x.amount + share); left = r2(left - share); });
  }
  split.forEach((x, i) => add('Dr', i ? `expense-${i + 1}` : 'expense', 'expense', x.ledger, x.amount));
  for (const x of split.filter((y) => y.unmatched.length)) issues.push(`No past ledger fits ${x.unmatched.map((u) => `"${u}"`).join(', ')}. It is put on ${x.ledger}. Check it.`);
  const printed = r2(b.igst + b.cgst + b.sgst);
  if (tax.kind === 'igst') add('Dr', 'igst', 'gst', gIgst ?? t?.igst ?? 'Input IGST', b.igst || printed);
  if (tax.kind === 'cgst-sgst') {
    const c = b.cgst + b.sgst ? b.cgst : printed / 2;
    const sg = b.cgst + b.sgst ? b.sgst : printed / 2;
    add('Dr', 'cgst', 'gst', gCgst ?? t?.cgst ?? 'Input CGST', c);
    add('Dr', 'sgst', 'gst', gSgst ?? t?.sgst ?? 'Input SGST', sg);
  }
  // Domestic reverse charge (a GTA bill like Porter's): the books post no GST lines; the expense ledger is marked "reverse charge applicable"
  // and Tally works out the tax (Tally export of a Porter bill, 5 Dec 2026). Import of services keeps its RCM lines.
  const rcmLines = !(b.reverseCharge || head.rcm || head.rcmRate) || !!b.foreign;
  if (tax.kind === 'rcm-igst' && rcmLines) {
    const x = r2(b.taxable * tax.rate);
    add('Dr', 'rcm-igst', 'rcm', t?.rcmIgst ?? 'Input IGST (RCM)', x);
    add('Cr', 'rcm-igst-pay', 'rcm', t?.rcmIgstPayable ?? 'RCM IGST Payable', x);
  }
  if (tax.kind === 'rcm-cgst-sgst' && rcmLines) {
    const half = r2((b.taxable * tax.rate) / 2);
    add('Dr', 'rcm-cgst', 'rcm', t?.rcmCgst ?? 'Input CGST (RCM)', half);
    add('Dr', 'rcm-sgst', 'rcm', t?.rcmSgst ?? 'Input SGST (RCM)', half);
    add('Cr', 'rcm-cgst-pay', 'rcm', t?.rcmCgstPayable ?? 'RCM CGST Payable', half);
    add('Cr', 'rcm-sgst-pay', 'rcm', t?.rcmSgstPayable ?? 'RCM SGST Payable', half);
  }
  // TDS as the books do it for this kind of bill (rounded to the whole rupee, as every exported voucher shows): credit notes never (Meta and Amazon debit notes have none); a bill series the books
  // never deducted on (Amazon KA- / HR- fee bills) none; a series they deducted on (Amazon ADS- ads bills) the head's rule; a foreign
  // supplier or a bill paid by ad credit none.
  const seen = b.learned?.tdsSeen;
  const neverInBooks = !!seen && seen.with === 0 && seen.of >= (b.learned?.basis === 'series' ? 1 : 2);
  const usualInBooks = !!seen && seen.with > 0 && seen.with * 2 >= seen.of;
  const learnedSection = sectionOf(b.learned?.tdsLedger);
  // Ads-only heads (Flipkart): the base is the ad lines; a bill with none carries no TDS. The books never deducted, so learning is ignored.
  const isAdLedger = (n: string) => /\bads?\b|advert|marketing/i.test(n);
  const adBase = head.tdsOnAds ? r2(split.filter((r) => isAdLedger(r.ledger)).reduce((a, r) => a + r.amount, 0)) : null;
  const defaultTds = isCr || b.paidByCredit || b.foreign || isOidar(b.supplierGstin) || (neverInBooks && !head.tdsOnAds) || adBase === 0 ? null
    : head.tds ?? (usualInBooks && learnedSection ? tdsRuleOfLedger(b.learned?.tdsLedger) : null);
  // A TDS ledger picked by hand sets the section and rate (194J (Professional) = 10 %), unless a TDS choice was made from the list.
  const handLedger = o.ledgers?.tds;
  const tdsRule = o.tds !== undefined ? o.tds : handLedger ? (tdsRuleOfLedger(handLedger, defaultTds) ?? defaultTds) : defaultTds;
  // Paise kept, cut down to the paisa (founder, 5 Dec 2026: "keep the paise"; books: Shopflo ₹9,247 × 2 % = ₹184.94, Amazon ADS ₹5,828.12).
  const tdsBase = adBase ?? b.taxable;
  const tdsAmount = (rate: number) => Math.floor(tdsBase * rate * 100 + 1e-6) / 100;
  const tds = tdsRule ? { ...tdsRule, amount: tdsAmount(tdsRule.rate), base: r2(tdsBase) } : null;
  // 194J at 2 % = technical services: always the technical ledger (the learned one is the old 10 % professional ledger).
  const techJ = tds?.section === '194J' && Math.abs(tds.rate - 0.02) < 1e-9;
  const profJ = tds?.section === '194J' && Math.abs(tds.rate - 0.1) < 1e-9;
  if (tds) add('Cr', 'tds', 'tds', (techJ ? head.tdsLedger ?? TDS_194J_TECH : profJ ? TDS_194J_PROF : undefined) ?? (o.tds === undefined ? head.tdsLedger ?? b.learned?.tdsLedger : undefined) ?? t?.tds[tds.section] ?? `TDS Payable ${tds.section}`, tds.amount);
  // Amazon ADS bills: Amazon pays the TDS back, so the books debit "TDS (Amazon)" and the party keeps the full bill.
  const recover = tds && head.tdsRecover ? head.tdsRecover : undefined;
  if (tds && recover) add('Dr', 'tds-recover', 'tds', recover, tds.amount);
  const forwardGst = tax.kind === 'igst' || tax.kind === 'cgst-sgst' ? printed : 0;
  const party = r2(b.taxable + forwardGst + toCost - (tds && !recover ? tds.amount : 0));
  if ((tax.kind === 'igst' || tax.kind === 'cgst-sgst') && printed === 0) issues.push('The bill shows no GST, but the voucher takes input GST. Check the tax type.');
  // Fees taken from a payout settle against the head's collection ledger. Other bills go to the supplier's own ledger.
  const partyLedger = !fits ? b.supplier
    : head.settle === 'collection' ? head.partyLedger
    : b.learned?.partyLedger ?? (head.id === 'other' ? b.supplier : head.partyLedger);
  add('Cr', 'party', 'party', partyLedger, party);
  // A credit note reverses the bill: every line goes to the other side (Debit Note voucher).
  const credit = isCredit(b);
  if (credit) for (const l of lines) l.side = l.side === 'Dr' ? 'Cr' : 'Dr';

  if (lines.some((l) => l.ledger === PICK_LEDGER)) issues.push('No past voucher of this party. Pick the expense ledger.');
  // Every ledger is a Tally ledger: a name that matches one (case, punctuation, "A/c") takes the Tally name; else it is listed to create.
  const toCreate: string[] = [];
  if (known) {
    for (const l of lines) {
      if (l.ledger === PICK_LEDGER) continue;
      const hit = resolveLedger(l.ledger, known);
      if (hit) l.ledger = hit; else if (!toCreate.includes(l.ledger)) toCreate.push(l.ledger);
    }
    for (const n of toCreate) issues.push(`The ledger "${n}" is not in Tally. Create it in Tally (see "Ledgers to create"), or pick another ledger.`);
  }
  // Voucher type: what the party used before, else the head's type for the branch, else the home type. Only types Tally has.
  // Checked in the books (Oct–Nov 2026): every expense bill is "Purchase-Expense" (branch bills too), every credit note "Debit Note".
  const base = credit ? 'Debit Note' : 'Purchase-Expense';
  const wanted = o.voucherType?.trim();
  // A learned type counts only when it is of the right family (an older read learned "Sales-Amazon-HARYANA" from Amazon's sales
  // vouchers, which carry Amazon's GSTIN: that voucher imported as a SALE). A type picked by hand of the wrong family stays, as a problem.
  const learnedType = credit ? b.learned?.creditType : b.learned?.voucherType;
  const tries = wanted ? [wanted] : [learnedType && rightFamily(learnedType, credit) ? learnedType : undefined, base].filter((x): x is string => !!x);
  const vType = tries.map((t) => resolveType(t, opts.ctx?.types)).find((t): t is string => !!t) ?? tries[tries.length - 1];
  if (opts.ctx?.types?.length && !resolveType(vType, opts.ctx.types)) issues.push(`The voucher type "${vType}" is not in Tally. Pick a voucher type Tally has.`);
  if (!rightFamily(vType, credit)) issues.push(`The voucher type "${vType}" is not a ${credit ? 'Debit Note' : 'purchase'} type. A ${credit ? 'credit note' : 'bill'} must be a ${credit ? 'Debit Note' : 'Purchase-Expense'} voucher.`);

  if (b.paidByCredit) issues.unshift('Paid in full by advertising credit: no money paid. Not booked.');
  // Founder, 5 Dec 2026: a paper with no invoice number is not booked. If the reader missed the number, type it: the voucher comes back.
  const noInvoice = !b.billNo?.trim();
  if (noInvoice && !b.paidByCredit) issues.unshift('No invoice number: not booked. If the bill has one, type it in Bill no.');
  // Meta dates each bill the day after the spend: the voucher takes the spend day (founder, 5 Dec 2026). Credit notes keep their own date.
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(b.date);
  const date = head.billDayBefore && !credit && validDate ? dayBefore(b.date) : b.date;
  const otherMonth = !!opts.month && validDate && date.slice(0, 7) < opts.month;
  if (otherMonth) issues.unshift(`This bill is for spend on ${date}. It belongs to ${monthWord(date.slice(0, 7))}: book it there, not again here.`);
  const status: VoucherStatus = b.exportedIn ? 'exported' : opts.duplicateOf || b.paidByCredit || noInvoice || otherMonth ? 'skip'
    : opts.ambiguous || b.confidence < 0.9 ? 'ambiguous' : issues.length ? 'check' : 'review';
  return {
    id: b.id,
    bill: b,
    head,
    voucherType: vType,
    tax,
    tds,
    lines,
    date,
    otherMonth: otherMonth || undefined,
    status,
    issues,
    toCreate,
    tdsRecovered: !!recover,
    billWise: !opts.ctx?.billWise || opts.ctx.billWise.has(lines.find((l) => l.kind === 'party')?.ledger ?? ''),
    narration: o.narration?.trim() || (credit
      ? `${b.supplier} credit note ${b.billNo} dated ${b.date}${b.againstBill ? ` against bill ${b.againstBill}` : ''}. Read from ${b.file}.`
      : `${b.supplier} bill ${b.billNo} dated ${b.date}${date !== b.date ? ` (spend of ${date})` : ''}. ${SETTLE_WORDS[head.settle]}. Read from ${b.file}.`),
  };
}

export const drTotal = (v: Voucher) => r2(v.lines.filter((l) => l.side === 'Dr').reduce((a, l) => a + l.amount, 0));
export const crTotal = (v: Voucher) => r2(v.lines.filter((l) => l.side === 'Cr').reduce((a, l) => a + l.amount, 0));
export const balanced = (v: Voucher) => Math.abs(drTotal(v) - crTotal(v)) < 0.01;
export const gstOf = (b: Bill) => r2(b.igst + b.cgst + b.sgst);

/** "in Tally: <type no. on date>" when the books hold this bill number for this supplier (same party ledger or GSTIN), else null. */
export function bookedIn(b: Pick<Bill, 'billNo' | 'supplierGstin' | 'learned'> & { credit?: boolean }, refs: BookedRef[]): string | null {
  const no = b.billNo.trim().toUpperCase();
  if (!no) return null;
  const gst = (b.supplierGstin ?? '').toUpperCase();
  const party = b.learned?.partyLedger;
  const hit = refs.find((r) => r.ref === no && ((!!party && r.party === party) || (!!gst && r.gstin === gst)));
  return hit ? `in Tally: ${hit.label}` : null;
}

/** Build every voucher; a bill number seen twice for one supplier (or already in Tally) is a duplicate. */
export function buildVouchers(bills: Bill[], booked: Set<string> = new Set(), ctx?: Ctx, month?: string): Voucher[] {
  const seen = new Map<string, { file: string; total: number }>();
  return bills.map((b) => {
    const base = `${(b.supplierGstin ?? b.supplier).toUpperCase()}|${b.billNo.toUpperCase()}`;
    const key = `${base}|${isCredit(b) ? 'C' : 'B'}`;
    const inTally = ctx?.booked ? bookedIn(b, ctx.booked) : b.learned?.booked ? `in Tally: ${b.learned.booked}` : booked.has(base) ? 'in Tally' : null;
    const first = b.billNo ? seen.get(key) : undefined;
    if (b.billNo && !first) seen.set(key, { file: b.file, total: b.total });
    // Same number, same amount = the same bill twice: not booked. Same number, other amount = a person decides.
    const sameAmount = first && Math.abs(first.total - b.total) <= 1;
    const dup = inTally ?? (first && sameAmount ? first.file : null);
    const ambiguous = !inTally && first && !sameAmount
      ? `The same bill number is in ${first.file} with ${Math.abs(first.total).toFixed(2)} as the total. Check which one is right.` : null;
    return buildVoucher(b, { duplicateOf: dup, ambiguous, ctx, month });
  });
}

// ---------------------------------------------------------------------------------------------------------------------------
// Check guide: what the books should show after the import.

export interface LedgerMove { ledger: string; kind: Line['kind']; dr: number; cr: number; vouchers: number }
export function ledgerMoves(vs: Voucher[]): LedgerMove[] {
  const m = new Map<string, LedgerMove>();
  for (const v of vs) for (const l of v.lines) {
    const row = m.get(l.ledger) ?? { ledger: l.ledger, kind: l.kind, dr: 0, cr: 0, vouchers: 0 };
    if (l.side === 'Dr') row.dr = r2(row.dr + l.amount); else row.cr = r2(row.cr + l.amount);
    row.vouchers += 1;
    m.set(l.ledger, row);
  }
  const order: Line['kind'][] = ['expense', 'gst', 'rcm', 'tds', 'party'];
  return [...m.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.dr + b.cr - (a.dr + a.cr));
}

/** Credit notes count as minus in the totals. */
const sign = (v: Voucher) => (isCredit(v.bill) ? -1 : 1);
export interface HeadSum { head: Head; bills: number; taxable: number; gst: number; tds: number; total: number; check: number }
export function headSums(vs: Voucher[]): HeadSum[] {
  return HEADS.map((head) => {
    const mine = vs.filter((v) => v.head.id === head.id && v.status !== 'skip' && v.status !== 'exported');
    return {
      head,
      bills: mine.length,
      taxable: r2(mine.reduce((a, v) => a + sign(v) * v.bill.taxable, 0)),
      gst: r2(mine.reduce((a, v) => a + sign(v) * gstOf(v.bill), 0)),
      tds: r2(mine.reduce((a, v) => a + sign(v) * (v.tds?.amount ?? 0), 0)),
      total: r2(mine.reduce((a, v) => a + sign(v) * v.bill.total, 0)),
      check: mine.filter((v) => v.status === 'check').length,
    };
  }).filter((s) => s.bills > 0);
}

/** The steps to check the books after the import (ASD-STE100, one instruction a line). */
export function checkSteps(vs: Voucher[], month: string): string[] {
  const live = vs.filter((v) => v.status !== 'skip');
  const n = live.length;
  const types = [...new Set(live.map((v) => v.voucherType).filter(Boolean))];
  return [
    'Take a backup of the Tally company.',
    'Go to Gateway of Tally > Import > Transactions. Select the XML file.',
    `Make sure Tally says ${n} ${n === 1 ? 'voucher' : 'vouchers'} imported and 0 errors.`,
    `Open Day Book for ${month}. Filter by voucher type ${types.length ? types.join(' and ') : 'Purchase-Expense'}.`,
    'Compare each ledger total with the "Ledger totals" sheet. The difference must be 0.',
    'Open GSTR-2B reconciliation. Make sure each bill number pairs with the portal.',
    'Open the TDS report. Make sure each TDS line is in the correct section.',
    'Mark each bill as booked on the "Bills" sheet.',
  ];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Sample bills so the page can be reviewed before the reader is built. Replaced by the server read.

export const SAMPLE_MONTH = '2026-11';
export function sampleBills(): Bill[] {
  const b = (x: Partial<Bill> & Pick<Bill, 'id' | 'headId' | 'file' | 'supplier' | 'billNo' | 'taxable'>): Bill => {
    const igst = x.igst ?? 0, cgst = x.cgst ?? 0, sgst = x.sgst ?? 0;
    return {
      supplierGstin: null, billedToGstin: HOME_GSTIN, date: '2026-11-30', igst, cgst, sgst,
      total: r2(x.taxable + igst + cgst + sgst), confidence: 0.97, ...x,
    };
  };
  return [
    b({ id: 'a1', headId: 'amazon', file: 'AMZ-Fee-Nov26-1.pdf', supplier: 'Amazon Seller Services', supplierGstin: '29AAICA3918J1ZE', billNo: 'KA-ASSPL-26-1182', taxable: 184250, igst: 33165, pastLedger: { ledger: 'Amazon Fees', count: 7 } }),
    b({ id: 'a2', headId: 'amazon', file: 'AMZ-Fee-Nov26-2.pdf', supplier: 'Amazon Seller Services', supplierGstin: '09AAICA3918J1ZH', billNo: 'UP-ASSPL-26-0841', taxable: 61200, cgst: 5508, sgst: 5508 }),
    b({ id: 'a3', headId: 'amazon', file: 'AMZ-Ads-Nov26.pdf', supplier: 'Amazon Seller Services', supplierGstin: '29AAICA3918J1ZE', billNo: 'KA-ADS-26-5521', taxable: 248000, igst: 44640, pastLedger: { ledger: 'Cost of Advertising - Amazon', count: 4 } }),
    b({ id: 'f1', headId: 'flipkart', file: 'FK-Commission-Nov.pdf', supplier: 'Flipkart Internet', supplierGstin: '29AABCF8078M1ZK', billNo: 'FKI-26-77310', taxable: 9120, igst: 1641.6 }),
    b({ id: 'f2', headId: 'flipkart', file: 'FK-Ads-Nov.pdf', supplier: 'Flipkart Internet', supplierGstin: '29AABCF8078M1ZK', billNo: 'FKA-26-10221', taxable: 42500, igst: 7650, confidence: 0.72 }),
    b({ id: 'm1', headId: 'meta', file: 'Meta-Nov26.pdf', supplier: 'Facebook India Online Services', supplierGstin: '27AACCF3970N1ZY', billNo: 'FBADS-426-104552', taxable: 612000, igst: 110160 }),
    b({ id: 'g1', headId: 'google', file: 'Google-Ads-Nov26.pdf', supplier: 'Google India', supplierGstin: '29AACCG0527D1Z8', billNo: '5401928334', taxable: 205400, igst: 36972 }),
    b({ id: 's1', headId: 'snapmint', file: 'Snapmint-Nov26.pdf', supplier: 'Snapmint Financial Services', supplierGstin: '27AAHCS6113P1Z1', billNo: 'SFS/26-27/1144', taxable: 21300, igst: 3834 }),
    b({ id: 'e1', headId: 'easebuzz', file: 'Easebuzz-MDR-Nov.pdf', supplier: 'Easebuzz', supplierGstin: '27AAECE6563C1ZA', billNo: 'EBZ/1126/0091', taxable: 14820, igst: 2667.6 }),
    b({ id: 'r1', headId: 'shiprocket', file: 'SR-Inv-Nov-1.pdf', supplier: 'Bigfoot Retail Solutions', supplierGstin: '07AAFCB6045N1ZK', billNo: 'SR/26/309911', taxable: 96300, igst: 17334 }),
    b({ id: 'r2', headId: 'shiprocket', file: 'SR-Inv-Nov-1 (1).pdf', supplier: 'Bigfoot Retail Solutions', supplierGstin: '07AAFCB6045N1ZK', billNo: 'SR/26/309911', taxable: 96300, igst: 17334 }),
    b({ id: 'p1', headId: 'porter', file: 'Porter-Nov-trips.pdf', supplier: 'SmartShift Logistics', supplierGstin: '29AAPCS5426Q1ZU', billNo: 'PTR-NOV-26-0448', taxable: 18640 }),
    b({ id: 'p2', headId: 'porter', file: 'Porter-Nov-trips.pdf', page: 2, supplier: 'SmartShift Logistics', supplierGstin: '09AAPCS5426Q1ZT', billNo: 'PTR-NOV-26-0449', taxable: 6210 }),
    b({ id: 'h1', headId: 'shopflo', file: 'Shopflo-Nov.pdf', supplier: 'Shopflo Technologies', supplierGstin: '29ABDCS4561R1Z2', billNo: 'SF-2611-208', taxable: 35000, cgst: 3150, sgst: 3150 }),
    b({ id: 'o1', headId: 'other', file: 'Claude-Team-Nov.pdf', supplier: 'Anthropic PBC', billNo: 'INV-2026-11-8812', taxable: 16800, foreign: true, billedToGstin: null, confidence: 0.9 }),
  ];
}
