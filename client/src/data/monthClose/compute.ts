// ----------------------------------------------------------------------------
// Month close — the cascade.
//
// Pure and deterministic: ledger nodes in, a MonthlyMIS-shaped result plus a
// reconciliation out. No I/O, no React, so it can be pinned by a fixture test
// (scripts/verify-month-close.ts reproduces the committed Jul-2026 close from
// its ledgers and fails the build if a number moves).
//
// Two conventions carried over from the June and July closes, both of which
// cost a round of back-and-forth when they were implicit:
//
//   Stock transfers are contra. They are stripped from both Sales and
//   Purchases, because they are the same rupees moving between our own
//   locations. The two legs rarely tie to the paisa, and that asymmetry is a
//   named reconciling item rather than something to bury.
//
//   Stock movement is Opening − Closing, and it belongs inside COGM. A flat
//   Closing = Opening — which is what Tally prints before stock is valued —
//   makes COGM look like pure purchases and flatters gross margin, so the
//   dashboard flags it.
// ----------------------------------------------------------------------------

import type { MonthlyMIS, SalesChannel } from '../misDeck/misDeckData';
import {
  BUCKET_CASCADE,
  CLOSE_GROUPS,
  CLOSE_LINES,
  RECONCILE_TOLERANCE,
  type Bucket,
  type FieldValue,
  type LedgerNode,
  type MonthCloseSession,
  type TallyBucketLine,
} from './schema';
import { pickNodes, SEED_LEDGER_MAP, type PickedNode } from './ledgerMap';
import { computeSku, unmappedSummary, type SkuResult } from './skuRollup';

export interface LineTotal {
  lineKey: string;
  label: string;
  bucket: Bucket;
  /** Sum as Tally prints it — debits positive. */
  amount: number;
  /** Signed effect on profit: costs negative, income positive. */
  effect: number;
  contributors: PickedNode[];
  /** True when every contributing figure has been confirmed by a human. */
  verified: boolean;
}

export type BlockerKind = 'unmapped' | 'unverified' | 'reconcile' | 'missing' | 'anomaly';

export interface Blocker {
  kind: BlockerKind;
  message: string;
  /** Ledger path or line key the blocker attaches to. */
  ref?: string;
  /** Anomalies are advisory; everything else stops the emit. */
  advisory?: boolean;
  /**
   * Which emit this stops. The P&L close does not depend on the SKU layer, so
   * an unassigned SKU must not hold up a month that is otherwise complete —
   * it only withholds the SKU cells.
   */
  scope?: 'close' | 'sku';
}

export interface ReconcileItem {
  label: string;
  amount: number;
  explanation: string;
}

export interface Reconciliation {
  /** Net income the cascade produced. */
  computedNet: number;
  /** Nett Profit/Loss as the Tally P&L screen prints it, when supplied. */
  tallyNett: number | null;
  /** computedNet − tallyNett. */
  difference: number | null;
  /** Structural differences the engine can name and justify. */
  items: ReconcileItem[];
  /** Difference left after the named items. Must be within tolerance. */
  residual: number | null;
  ok: boolean;
}

export interface ComputedClose {
  lines: Record<string, LineTotal>;
  netByChannel: Partial<Record<SalesChannel, number>>;
  netRevenue: number;
  /** Signed, MonthlyMIS convention: costs negative. */
  cogmLines: Record<string, number>;
  cogm: number;
  grossMargin: number;
  channelFulfillment: number;
  cm1: number;
  salesMarketing: number;
  cm2: number;
  platformCosts: number;
  cm3: number;
  opexLines: Record<string, number>;
  opex: number;
  ebitda: number;
  nonOperating: number;
  costOfFundraising: number;
  netIncome: number;
  stockMovement: number;
  reconciliation: Reconciliation;
  /**
   * Tally's below-gross-margin cost blocks, broken out into their own ledger
   * lines with Tally's authoritative total. Built purely from the deduped
   * ledger `lines` — no connector facts — so the headline cascade is
   * untouched; channel attribution is filled by the tagging layer downstream.
   */
  tallyLines: TallyBucketLine[];
  /** Per-product, per-channel rollup from any platform exports supplied. */
  sku: SkuResult;
  blockers: Blocker[];
  unmapped: LedgerNode[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Labels used in the emitted cogmLines / opexLines, matching the committed months. */
const COGM_LABELS: Record<string, string> = {
  cogm_rm: 'Raw Material Purchases',
  cogm_factory: 'Factory Overheads',
  cogm_mfg: 'Manufacturing Costs (job work, wages, addl. charges)',
  cogm_freight_in: 'Inward Freight',
};

const OPEX_LABELS: Record<string, string> = {
  op_payroll: 'Payroll (Employee Cost – Indirect)',
  op_professional: 'Professional Fees',
  op_admin: 'Admin & General Expenses',
  op_warranty: 'After-Sales & Warranty',
  op_welfare: 'Staff Welfare',
  op_bank: 'Bank Charges',
  op_finadj: 'Financial Adjustments (net)',
  op_other: 'Other Operating Expenses',
  op_other_income: 'Other Income (Indirect Incomes)',
};

/**
 * Lines that carry a balance rather than a movement, and so are always a
 * positive magnitude. Sources disagree about the sign: the Trading Account
 * prints closing stock as "Less: Closing Stock (14,45,78,24)" because it is a
 * deduction, while a group summary prints the same figure positive. Stock on
 * hand is never negative, so take the magnitude and let `stockMovement` decide
 * the direction.
 */
const MAGNITUDE_LINES = new Set(['cogm_open', 'cogm_close']);

/**
 * Income-like buckets keep Tally's sign; expense-like buckets are negated so
 * that `effect` is always "what this did to profit".
 */
function effectOf(bucket: Bucket, amount: number): number {
  switch (bucket) {
    case 'revenue':
    case 'otherIncome':
      return amount;
    case 'contra':
    case 'ignore':
      return 0;
    default:
      return -amount;
  }
}

/**
 * Break the below-gross-margin cost blocks (channel & fulfilment, sales &
 * marketing, platform, non-operating, fundraising) into their own Tally ledger
 * lines, in display order, each carrying Tally's authoritative total as a
 * signed effect (costs negative). COGM and operating expenses are already
 * itemised on MonthlyMIS (cogmLines / opexLines), so they are not repeated.
 *
 * Pure: no connector facts, so it cannot move the headline cascade. byChannel
 * starts empty and blended equals the whole total; the tagging layer fills them
 * in downstream from the platform exports.
 */
/** Channels whose Tally ledgers are named for them and are given to that channel by name. Only Flipkart: Amazon and
 *  Blinkit keep their report-based split (changing them would move published months). */
const NAMED_CHANNELS: { channel: 'Flipkart'; re: RegExp }[] = [{ channel: 'Flipkart', re: /\bflipkart\b/i }];

/** ₹ magnitude of a line booked on ledgers named for a channel (the ledger itself or a parent group). */
export function namedChannelSplit(line: LineTotal): TallyBucketLine['named'] {
  const out: NonNullable<TallyBucketLine['named']> = {};
  for (const c of line.contributors) {
    const names = [c.node.name, ...(c.node.path ?? [])];
    const hit = NAMED_CHANNELS.find((n) => names.some((x) => n.re.test(x)));
    if (!hit) continue;
    const amount = MAGNITUDE_LINES.has(line.lineKey) ? Math.abs(c.node.amount) : c.node.amount;
    out[hit.channel] = r2((out[hit.channel] ?? 0) + Math.abs(effectOf(line.bucket, amount)));
  }
  return Object.keys(out).length ? out : undefined;
}

function buildTallyLines(lines: Record<string, LineTotal>): TallyBucketLine[] {
  const out: TallyBucketLine[] = [];
  for (const group of CLOSE_GROUPS) {
    for (const def of group.lines) {
      const cascadeLine = BUCKET_CASCADE[def.bucket];
      if (!cascadeLine) continue;
      const line = lines[def.key];
      if (!line) continue;
      out.push({
        lineKey: def.key,
        label: def.label,
        bucket: def.bucket,
        cascadeLine,
        total: line.effect,
        byChannel: {},
        blended: line.effect,
        ...(namedChannelSplit(line) ? { named: namedChannelSplit(line) } : {}),
      });
    }
  }
  return out;
}

export function computeClose(
  session: MonthCloseSession,
  map: Record<string, string> = SEED_LEDGER_MAP,
): ComputedClose {
  const allNodes = session.sources.flatMap((s) => s.nodes);
  const { picked, unmapped } = pickNodes(allNodes, session.overrides, map);

  // ---- Fold contributors onto lines ---------------------------------------
  const lines: Record<string, LineTotal> = {};

  const addTo = (lineKey: string, rawAmount: number, contributor?: PickedNode, verified = true) => {
    const def = CLOSE_LINES[lineKey];
    if (!def) return;
    const amount = MAGNITUDE_LINES.has(lineKey) ? Math.abs(rawAmount) : rawAmount;
    const existing = lines[lineKey];
    if (existing) {
      existing.amount = r2(existing.amount + amount);
      existing.effect = r2(existing.effect + effectOf(def.bucket, amount));
      if (contributor) existing.contributors.push(contributor);
      existing.verified = existing.verified && verified;
    } else {
      lines[lineKey] = {
        lineKey,
        label: def.label,
        bucket: def.bucket,
        amount: r2(amount),
        effect: r2(effectOf(def.bucket, amount)),
        contributors: contributor ? [contributor] : [],
        verified,
      };
    }
  };

  for (const p of picked) {
    addTo(p.lineKey, p.node.amount, p, p.node.provenance.verified);
  }

  // Manual entry wins over anything ingested for the same line — it is the
  // override of last resort and the user has seen both.
  for (const [lineKey, fv] of Object.entries(session.manual)) {
    const def = CLOSE_LINES[lineKey];
    if (!def) continue;
    const value = MAGNITUDE_LINES.has(lineKey) ? Math.abs(fv.value) : fv.value;
    lines[lineKey] = {
      lineKey,
      label: def.label,
      bucket: def.bucket,
      amount: r2(value),
      effect: r2(effectOf(def.bucket, value)),
      contributors: [],
      verified: fv.provenance.verified,
    };
  }

  const amt = (k: string) => lines[k]?.amount ?? 0;

  // ---- Revenue -------------------------------------------------------------
  const netByChannel: Partial<Record<SalesChannel, number>> = {};
  for (const line of Object.values(lines)) {
    if (line.bucket !== 'revenue') continue;
    const ch = CLOSE_LINES[line.lineKey]?.channel;
    if (!ch) continue;
    netByChannel[ch] = r2((netByChannel[ch] ?? 0) + line.amount);
  }
  const netRevenue = r2(Object.values(netByChannel).reduce((s, v) => s + (v ?? 0), 0));

  // ---- COGM ----------------------------------------------------------------
  const stockMovement = r2(amt('cogm_open') - amt('cogm_close'));

  const cogmLines: Record<string, number> = {};
  for (const [key, label] of Object.entries(COGM_LABELS)) {
    if (lines[key]) cogmLines[label] = r2(-amt(key));
  }
  if (amt('cogm_open') !== 0 || amt('cogm_close') !== 0) {
    cogmLines['Stock movement (Opening − Closing)'] = r2(-stockMovement);
  }
  const cogm = r2(-Object.values(cogmLines).reduce((s, v) => s + v, 0));
  cogmLines['TOTAL COGM'] = r2(-cogm);

  const grossMargin = r2(netRevenue - cogm);

  // ---- Contribution ladder -------------------------------------------------
  const sumBucket = (b: Bucket) =>
    r2(Object.values(lines).filter((l) => l.bucket === b).reduce((s, l) => s + l.amount, 0));

  const channelFulfillment = sumBucket('fulfillment');
  const cm1 = r2(grossMargin - channelFulfillment);

  const salesMarketing = sumBucket('marketing');
  const cm2 = r2(cm1 - salesMarketing);

  const platformCosts = sumBucket('platform');
  const cm3 = r2(cm2 - platformCosts);

  // ---- Opex ----------------------------------------------------------------
  const opexLines: Record<string, number> = {};
  for (const [key, label] of Object.entries(OPEX_LABELS)) {
    if (lines[key]) opexLines[label] = r2(lines[key].effect);
  }
  const opex = r2(-Object.values(opexLines).reduce((s, v) => s + v, 0));
  opexLines['TOTAL OPERATING EXPENSES'] = r2(-opex);

  const ebitda = r2(cm3 - opex);

  const nonOperating = sumBucket('nonOperating');
  const costOfFundraising = sumBucket('fundraising');
  const netIncome = r2(ebitda - nonOperating - costOfFundraising);

  // ---- Tally expense buckets (authoritative totals, pre-attribution) -------
  const tallyLines = buildTallyLines(lines);

  // ---- Reconciliation ------------------------------------------------------
  const reconciliation = reconcile(netIncome, session.anchor.nettProfit, lines);

  // ---- SKU layer -----------------------------------------------------------
  const sku = computeSku(session);

  // ---- Blockers ------------------------------------------------------------
  const blockers = collectBlockers({
    session,
    sku,
    lines,
    unmapped,
    reconciliation,
    netRevenue,
    stockMovement,
    hasClosingStock: lines['cogm_close'] !== undefined,
  });

  return {
    lines,
    netByChannel,
    netRevenue,
    cogmLines,
    cogm,
    grossMargin,
    channelFulfillment,
    cm1,
    salesMarketing,
    cm2,
    platformCosts,
    cm3,
    opexLines,
    opex,
    ebitda,
    nonOperating,
    costOfFundraising,
    netIncome,
    stockMovement,
    reconciliation,
    tallyLines,
    sku,
    blockers,
    unmapped,
  };
}

/**
 * Tie the cascade back to Tally's own bottom line.
 *
 * The cascade and Tally legitimately differ by the stock-transfer asymmetry:
 * we strip both legs, Tally nets them, and the two legs are booked from
 * different documents so they seldom match exactly. That gap is named. Anything
 * beyond it is unexplained and blocks the close.
 */
function reconcile(
  computedNet: number,
  anchor: FieldValue | null,
  lines: Record<string, LineTotal>,
): Reconciliation {
  const strSales = lines['rev_str']?.amount ?? 0;
  const strPurchase = lines['cogm_str_in']?.amount ?? 0;

  const items: ReconcileItem[] = [];
  const strAsymmetry = r2(strPurchase - strSales);
  if (strAsymmetry !== 0) {
    items.push({
      label: 'Stock-transfer asymmetry',
      amount: strAsymmetry,
      explanation:
        `Inward ${fmt(strPurchase)} against internal sales ${fmt(strSales)}. Both legs are ` +
        'stripped from the cascade; Tally nets them, so the difference lands here.',
    });
  }

  if (!anchor) {
    return { computedNet, tallyNett: null, difference: null, items, residual: null, ok: false };
  }

  const difference = r2(computedNet - anchor.value);
  const named = r2(items.reduce((s, i) => s + i.amount, 0));
  const residual = r2(difference - named);

  return {
    computedNet,
    tallyNett: anchor.value,
    difference,
    items,
    residual,
    ok: Math.abs(residual) <= RECONCILE_TOLERANCE,
  };
}

function collectBlockers(ctx: {
  session: MonthCloseSession;
  sku: SkuResult;
  lines: Record<string, LineTotal>;
  unmapped: LedgerNode[];
  reconciliation: Reconciliation;
  netRevenue: number;
  stockMovement: number;
  hasClosingStock: boolean;
}): Blocker[] {
  const out: Blocker[] = [];

  for (const node of ctx.unmapped) {
    out.push({
      kind: 'unmapped',
      ref: [...node.path, node.name].join(' > '),
      message: `"${node.name}" (${fmt(node.amount)}) is not in the ledger map. Assign it a line before closing.`,
    });
  }

  for (const line of Object.values(ctx.lines)) {
    if (line.verified) continue;
    out.push({
      kind: 'unverified',
      ref: line.lineKey,
      message: `${line.label} — ${fmt(line.amount)} was read off an image and has not been confirmed.`,
    });
  }

  if (ctx.netRevenue === 0) {
    out.push({ kind: 'missing', message: 'No revenue lines were found. Add the Tally P&L or enter channel revenue.' });
  }

  if (ctx.reconciliation.tallyNett === null) {
    out.push({
      kind: 'missing',
      message: "Enter Tally's own Nett Profit / Loss so the close can be tied back to it.",
    });
  } else if (!ctx.reconciliation.ok) {
    out.push({
      kind: 'reconcile',
      message:
        `${fmt(ctx.reconciliation.residual ?? 0)} of the gap to Tally is unexplained. ` +
        'Either a ledger is mis-bucketed or one is missing.',
    });
  }

  // ---- SKU layer -----------------------------------------------------------
  for (const u of unmappedSummary(ctx.sku.unmapped)) {
    out.push({
      kind: 'unmapped',
      scope: 'sku',
      ref: `sku:${u.platform}:${u.key}`,
      message:
        `${u.platform} SKU "${u.key}"${u.name ? ` (${u.name})` : ''} — ${fmt(u.revenue)} across ` +
        `${u.rows} row${u.rows === 1 ? '' : 's'} — is not in the SKU map. Assign it a product.`,
    });
  }

  // A product flagged on two channels is one decision, so it is raised once
  // with the revenue pooled. Two blockers sharing a ref also gave React two
  // siblings with the same key, which it reconciled by keeping stale rows.
  const unconfirmedByFg = new Map<string, { deckName: string; revenue: number; channels: Set<string> }>();
  for (const a of ctx.sku.unconfirmed) {
    const entry = unconfirmedByFg.get(a.fgId) ?? { deckName: a.deckName, revenue: 0, channels: new Set<string>() };
    entry.revenue = r2(entry.revenue + a.revenue);
    entry.channels.add(a.channel);
    unconfirmedByFg.set(a.fgId, entry);
  }
  for (const [fgId, v] of unconfirmedByFg) {
    out.push({
      kind: 'unmapped',
      scope: 'sku',
      ref: `fg:${fgId}`,
      message:
        `${fgId} → "${v.deckName}" is inferred from the Tranzact naming convention, not confirmed. ` +
        `${fmt(v.revenue)} of ${[...v.channels].join(' and ')} revenue rests on it — confirm the product ` +
        'before emitting SKU cells.',
    });
  }

  if (ctx.sku.basisForked.length > 0 && !ctx.session.costBasis) {
    const revenue = r2(ctx.sku.basisForked.reduce((t, a) => t + a.revenue, 0));
    out.push({
      kind: 'unmapped',
      scope: 'sku',
      ref: 'costBasis',
      message:
        `${fmt(revenue)} of revenue is on products Tranzact holds twice — once under the legacy HTR-* ` +
        'item codes and once under the later hCore-* ones, at standard costs up to 44% apart. ' +
        'Pick which generation prices a unit before emitting SKU cells.',
    });
  }

  const uncostedByFg = new Map<string, { deckName: string; revenue: number; channels: Set<string> }>();
  for (const a of ctx.sku.uncosted) {
    const entry = uncostedByFg.get(a.fgId) ?? { deckName: a.deckName, revenue: 0, channels: new Set<string>() };
    entry.revenue = r2(entry.revenue + a.revenue);
    entry.channels.add(a.channel);
    uncostedByFg.set(a.fgId, entry);
  }
  for (const [fgId, v] of uncostedByFg) {
    const a = { fgId, deckName: v.deckName, revenue: v.revenue, channel: [...v.channels].join(' and ') };
    out.push({
      kind: 'unmapped',
      scope: 'sku',
      ref: `cost:${a.fgId}`,
      message:
        `No BOM prices ${a.fgId} ("${a.deckName}"), so ${fmt(a.revenue)} of ${a.channel} revenue ` +
        'would emit at 100% margin. Add it to the Tranzact BOM export, or assign the product a ' +
        'finished good that is priced.',
    });
  }

  if (ctx.sku.costBook.ambiguous.length > 0) {
    out.push({
      kind: 'anomaly',
      advisory: true,
      message:
        `${ctx.sku.costBook.ambiguous.join(', ')} ${
          ctx.sku.costBook.ambiguous.length === 1 ? 'is' : 'are'
        } priced by more than one BOM — an OEM variant of the same finished good, usually. ` +
        'The cheapest is being used; check that is the one you make for this channel.',
    });
  }

  // Advisory: revenue the SKU layer sees against what the ledgers say.
  if (ctx.sku.hasSkuSources && ctx.netRevenue > 0) {
    const gap = r2(ctx.sku.totalRevenue - ctx.netRevenue);
    if (Math.abs(gap) > Math.max(1, ctx.netRevenue * 0.02)) {
      out.push({
        kind: 'anomaly',
        advisory: true,
        message:
          `The platform exports total ${fmt(ctx.sku.totalRevenue)} against ${fmt(ctx.netRevenue)} of ` +
          `net revenue in Tally — a gap of ${fmt(gap)}. Expect some difference (timing, returns, ` +
          'channels with no export), but a large one means a missing or duplicated file.',
      });
    }
  }

  // Advisory: the flat-stock trap that flattered July's first pass.
  if (ctx.hasClosingStock && ctx.stockMovement === 0) {
    out.push({
      kind: 'anomaly',
      advisory: true,
      ref: 'cogm_close',
      message:
        'Closing stock equals opening stock — Tally prints this before stock is valued. ' +
        'Gross margin is overstated until the real closing figure is entered.',
    });
  }

  const payroll = ctx.lines['op_payroll'];
  if (payroll && payroll.amount < 0) {
    out.push({
      kind: 'anomaly',
      advisory: true,
      ref: 'op_payroll',
      message:
        `Payroll is a net credit of ${fmt(Math.abs(payroll.amount))}. That is a reversal or a ` +
        'wrongly-signed entry — drill into the group summary and take the debit total.',
    });
  }

  return out;
}

function fmt(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Project a computed close into the shape misDeckData.ts stores. */
export function toMonthlyMIS(
  session: MonthCloseSession,
  c: ComputedClose,
  restated?: string,
): MonthlyMIS {
  const [yearStr, monthStr] = session.periodKey.split('-');
  return {
    key: session.periodKey,
    label: session.periodLabel,
    month: Number(monthStr),
    year: Number(yearStr),
    netByChannel: c.netByChannel,
    grossByChannel: {},
    returnsByChannel: {},
    totalGrossRevenue: 0,
    totalReturns: 0,
    totalTaxes: 0,
    netRevenue: c.netRevenue,
    interBranch: 0,
    turnover: 0,
    grossMargin: c.grossMargin,
    cm1: c.cm1,
    cm2: c.cm2,
    cm3: c.cm3,
    ebitda: c.ebitda,
    netIncome: c.netIncome,
    cogm: c.cogm,
    channelFulfillment: c.channelFulfillment,
    salesMarketing: c.salesMarketing,
    platformCosts: c.platformCosts,
    opex: c.opex,
    nonOperating: c.nonOperating,
    costOfFundraising: c.costOfFundraising,
    cogmLines: c.cogmLines,
    opexLines: c.opexLines,
    ...(restated ? { restated } : {}),
  };
}
