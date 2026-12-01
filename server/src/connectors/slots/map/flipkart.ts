// ----------------------------------------------------------------------------
// Flipkart from Ops' stored copy (BigQuery dataset `ops`) → MIS facts. Pure.
//
// Ops (ops.heatronics.in) reads the Flipkart Seller API every 30 minutes into `fk_order_items`, and the daily Mac
// Chrome task posts the Seller Hub ads report (`fk_ads_campaign`, `fk_ads_product`) and the monthly Earnings Summary
// (`fk_settlement`, order id `earnings-YYYY-MM`). The shapes below are the upload parsers' (uploadParsers.ts
// parseFlipkartSettlement / parseFlipkartAds), so a pull and a file give the same kind of facts:
//   sales  source 'flipkart', channel 'Flipkart', per order day × seller SKU: revenue + gmv = customer-paid (incl. 5 %
//          GST), units, orders, fees = Flipkart fees ESTIMATED from the Seller Hub rate card (no fee API).
//   ads    source 'flipkartads', channel 'Flipkart', per seller SKU (product report), plus one SKU-less fact for
//          campaign spend on days no product report covers.
// Lines counted: not cancelled and not returned (RETURNED / RETURN_REQUESTED leave the sale, as in the settlement; a
// return still costs the reverse-shipping fee).
// ----------------------------------------------------------------------------

import type { DailyFact } from '../../facts.js';
import type { SlotPull } from '../types.js';
import { inr, r2 } from './common.js';

// ---- Seller Hub rate card (same as Ops lib/pnl/rules.ts DEFAULT; read 30 Nov 2026) ---------------------------------
// Commission: 0 % on an item up to ₹1,000; above it 12 % before 14 Nov 2026 and 1 % from then. Fixed fee by item price.
// Collection fee 0, forward shipping 0. Fees are before GST on fees (Tally books them ex-GST; the GST is input credit).
export const FK_RATE = {
  commissionFreeBelowInr: 1000,
  commissionHistory: [{ before: '2026-11-14', pct: 12 }] as { before: string; pct: number }[],
  commissionPct: 1,
  reverseShipPerReturnInr: 300,
  fixedFeeSlabs: [
    { upTo: 200, fee: 29 }, { upTo: 300, fee: 35 }, { upTo: 500, fee: 14 }, { upTo: 1500, fee: 20 }, { upTo: Infinity, fee: 32 },
  ],
};

export function fkCommissionPct(day: string, unitPrice: number): number {
  if (unitPrice <= FK_RATE.commissionFreeBelowInr) return 0;
  for (const h of FK_RATE.commissionHistory) if (day < h.before) return h.pct;
  return FK_RATE.commissionPct;
}

export function fkFixedFee(unitPrice: number): number {
  for (const s of FK_RATE.fixedFeeSlabs) if (unitPrice <= s.upTo) return s.fee;
  return 0;
}

/** Estimated Flipkart fees (commission + fixed fee) for one order line, ₹ before GST. */
export function fkLineFee(day: string, price: number, qty: number): number {
  if (qty <= 0 || price <= 0) return 0;
  const unit = price / qty;
  return r2(unit * qty * (fkCommissionPct(day, unit) / 100) + fkFixedFee(unit) * qty);
}

// ---- Orders → sales facts ------------------------------------------------------------------------------------------

/** One stored order line (fk_order_items_latest). `price` = customer price for the whole line (else selling price). */
export interface FkOrderLine { date: string; sku: string | null; quantity: number; status: string; price: number }

export const FK_CANCELLED = /^CANCELL?ED$/i;
export const FK_RETURNED = /^(RETURNED|RETURN_REQUESTED|RETURN_APPROVED|RTO.*)$/i;

export function flipkartOrderFacts(lines: FkOrderLine[], from: string, to: string): { facts: DailyFact[]; trace: string[]; kept: number; cancelled: number; returned: number; fees: number } {
  const by = new Map<string, DailyFact>();
  let cancelled = 0, returned = 0, kept = 0, gross = 0, fees = 0;
  for (const l of lines) {
    if (!l.date || l.date < from || l.date > to) continue;
    if (FK_CANCELLED.test(l.status)) { cancelled++; continue; }
    const sku = l.sku || 'unknown';
    const k = `${l.date}|${sku}`;
    const f = by.get(k) ?? { source: 'flipkart', channel: 'Flipkart', date: l.date, sku, skuKind: 'sku' as const, revenue: 0, units: 0, orders: 0, fees: 0, gmv: 0 };
    if (FK_RETURNED.test(l.status)) {
      // The sale leaves; Flipkart charges reverse shipping on the return (rate card).
      returned++;
      const rev = r2(FK_RATE.reverseShipPerReturnInr * Math.max(1, l.quantity));
      f.fees = r2(f.fees + rev);
      by.set(k, f);
      fees += rev;
      continue;
    }
    kept++;
    const fee = fkLineFee(l.date, l.price, l.quantity);
    f.revenue = r2(f.revenue + l.price);
    f.gmv = r2((f.gmv ?? 0) + l.price);
    f.units += l.quantity;
    f.orders += 1;
    f.fees = r2(f.fees + fee);
    by.set(k, f);
    gross += l.price; fees += fee;
  }
  const facts = [...by.values()].filter((f) => f.revenue !== 0 || f.fees !== 0 || f.units !== 0).sort((a, b) => a.date.localeCompare(b.date) || String(a.sku).localeCompare(String(b.sku)));
  return {
    facts, kept, cancelled, returned, fees: r2(fees),
    trace: [
      `${kept} Flipkart order line(s) kept, ${cancelled} cancelled and ${returned} returned left out (${from} → ${to})`,
      `Sales ${inr(gross)} (customer paid, incl. GST); Flipkart fees ${inr(fees)} estimated from the Seller Hub rate card (commission, fixed fee, ₹${FK_RATE.reverseShipPerReturnInr} reverse shipping a returned unit)`,
    ],
  };
}

// ---- Ads → ad spend facts ------------------------------------------------------------------------------------------

/** fk_ads_product / fk_ads_campaign row (one report row; spend spread evenly over its days, as Ops does). */
export interface FkAdsRow { from: string; to: string; sku?: string | null; name?: string | null; spend: number }

const dayList = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), e = Date.parse(`${to}T00:00:00Z`); t <= e; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

/**
 * Product rows give spend per seller SKU; campaign spend counts only on days no product report covers (no SKU). The
 * facts are dated on the last covered day of the month, like the upload's "End Time".
 */
export function flipkartAdsFacts(product: FkAdsRow[], campaign: FkAdsRow[], first: string, last: string): SlotPull {
  const covered = new Set<string>();
  const bySku = new Map<string, { name: string; spend: number }>();
  let through = '';
  for (const r of product) {
    const days = dayList(r.from, r.to);
    if (!days.length || !(r.spend > 0)) continue;
    const inMonth = days.filter((d) => d >= first && d <= last);
    for (const d of inMonth) covered.add(d);
    if (!inMonth.length) continue;
    const part = r.spend * (inMonth.length / days.length);
    const sku = (r.sku || '').trim();
    const key = sku || '';
    const e = bySku.get(key) ?? { name: (r.name || sku || '').trim(), spend: 0 };
    e.spend += part;
    bySku.set(key, e);
    const end = inMonth[inMonth.length - 1];
    if (end > through) through = end;
  }
  let campaignSpend = 0;
  let campaignDays = 0;
  for (const r of campaign) {
    const days = dayList(r.from, r.to);
    if (!days.length || !(r.spend > 0)) continue;
    const open = days.filter((d) => d >= first && d <= last && !covered.has(d));
    if (!open.length) continue;
    campaignSpend += r.spend * (open.length / days.length);
    campaignDays += open.length;
    const end = open[open.length - 1];
    if (end > through) through = end;
  }
  const date = through || last;
  const facts: DailyFact[] = [];
  let noSku = 0;
  for (const [sku, { name, spend }] of bySku) {
    if (r2(spend) <= 0) continue;
    if (!sku) { noSku += spend; continue; }
    facts.push({ source: 'flipkartads', channel: 'Flipkart', date, sku, skuName: name || sku, skuKind: 'sku', revenue: 0, units: 0, orders: 0, fees: 0, spend: r2(spend) });
  }
  const channel = r2(campaignSpend + noSku);
  if (channel > 0) facts.push({ source: 'flipkartads', channel: 'Flipkart', date, revenue: 0, units: 0, orders: 0, fees: 0, spend: channel });
  const total = r2(facts.reduce((s, f) => s + (f.spend ?? 0), 0));
  return {
    facts,
    rowCount: product.length + campaign.length,
    trace: [
      `${product.length} product report row(s) → ${facts.filter((f) => f.sku).length} product(s) with spend`,
      `Campaign spend ${inr(campaignSpend)} on ${campaignDays} day(s) with no product report stays channel-level (no product)`,
      `Total Flipkart ad spend ${inr(total)}, dated ${date}`,
    ],
    warnings: [],
    emptyOk: facts.length === 0,
  };
}
