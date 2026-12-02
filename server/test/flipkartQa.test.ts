// Flipkart QA (2 Dec 2026). Synthetic data only.
//   1. Every Flipkart seller SKU Ops stores maps to a product (the 4th grey bed warmer, "Grey Single Digital", added).
//   2. Flipkart Ads per product reach the SKU cells in full: a product with ad spend and no sales that month keeps its
//      spend on a ₹0-revenue cell, and campaign spend with no product is spread on the Flipkart cells by revenue.
//   3. Tally: Flipkart booked inside "Ecommerce Sales" moves to its own line from the stored Day Books.
//   4. The Ops BigQuery SQL uses no reserved word as an alias ("AS at" broke every Flipkart order read).
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { lookupSku } from '../../client/src/data/monthClose/skuMap.ts';
import { buildLiveDeck } from '../../client/src/data/misDeck/liveDeck.ts';
import { flipkartAdsFacts, flipkartOrderFacts } from '../src/connectors/slots/map/flipkart.js';
import { splitChannelLedgers } from '../src/connectors/tally/pnl.js';
import { channelOfLedger } from '../src/connectors/tally/ceoSummaryV2.js';
import { lookupLedger, SEED_LEDGER_MAP } from '../../client/src/data/monthClose/ledgerMap.ts';

const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 0.05, `${msg ?? ''} ${a} vs ${b}`);
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

// The 13 seller SKUs in fk_order_items_latest / fk_ads_product on 2 Dec 2026, plus the 4th grey bed warmer.
const SKUS: Record<string, string> = {
  hCore_X_Heating_Belt_: 'FG-0003', hcore_X_Heating_Belt_Lite: 'FG-0004', hcore_XL_Heating_Belt: 'FG-0002',
  hcore_XL_Lite_Heating_Belt: 'FG-0001', hcore_Knee: 'FG-0006', hCore_Neck: 'FG-0008', hcore_Foot_Warmer: 'FG-0010',
  'hcore Bed Warmer Solo': 'FG-0012', hcore_Bed_Warmer_Dual: 'FG-0014', hcore_Rest: 'FG-0016',
  'Grey Single Analog': 'FG-0011', 'Grey Single Digital': 'FG-0012', 'Grey Double Analog': 'FG-0013', 'Grey Double Digital': 'FG-0014',
};

test('every Flipkart seller SKU maps to its FG', () => {
  for (const [sku, fg] of Object.entries(SKUS)) {
    const hit = lookupSku('flipkart', sku);
    assert.ok(hit, `${sku} is not mapped`);
    assert.equal(hit!.baseFgId, fg, sku);
  }
});

test('Flipkart ads: a product with no sales keeps its spend; campaign spend is spread; Σ cell ads = report total', () => {
  const m = '2026-11';
  const sales = flipkartOrderFacts([
    { date: `${m}-22`, sku: 'hcore_Knee', quantity: 1, status: 'DELIVERED', price: 1208 },
    { date: `${m}-24`, sku: 'hcore_Foot_Warmer', quantity: 3, status: 'DELIVERED', price: 5838 },
  ], `${m}-01`, `${m}-30`).facts;
  // Product report 22–28 Nov (Knee, Foot, Rest; Rest sold nothing) + campaign spend on 30 Nov (no product report that day).
  const ads = flipkartAdsFacts(
    [{ from: `${m}-22`, to: `${m}-28`, sku: 'hcore_Knee', spend: 175 }, { from: `${m}-22`, to: `${m}-28`, sku: 'hcore_Foot_Warmer', spend: 730.27 },
      { from: `${m}-22`, to: `${m}-28`, sku: 'hcore_Rest', spend: 37 }],
    [{ from: `${m}-30`, to: `${m}-30`, spend: 506 }], `${m}-01`, `${m}-30`).facts!;
  near(sum(ads.map((f) => f.spend ?? 0)), 175 + 730.27 + 37 + 506, 'ads facts total');
  const deck = buildLiveDeck([], [...sales, ...ads] as never, {});
  const fk = deck.skuCells.filter((c) => c.m === m && c.ch === 'Flipkart');
  const rest = fk.find((c) => c.p === 'hCore Rest');
  assert.ok(rest, 'hCore Rest has a Flipkart cell for its ad spend');
  near(rest!.ad ?? 0, 37); assert.equal(rest!.rev, 0); assert.equal(rest!.u, 0); near(rest!.con, -37);
  near(sum(fk.map((c) => c.ad ?? 0)), 175 + 730.27 + 37 + 506, 'Σ Flipkart cell ads');
  // Campaign spend follows revenue (Knee and Foot only); measured spend stays on its product.
  const knee = fk.find((c) => c.p === 'hCore Knee')!;
  const foot = fk.find((c) => c.p === 'hCore Foot')!;
  const pool = 506;
  near((knee.ad ?? 0) - 175, pool * knee.rev / (knee.rev + foot.rev), 'knee share of campaign spend');
  near((foot.ad ?? 0) - 730.27, pool * foot.rev / (knee.rev + foot.rev), 'foot share of campaign spend');
  // Units are never touched by ads.
  assert.equal(sum(fk.map((c) => c.u)), 4);
});

// ---- Tally: Flipkart booked inside "Ecommerce Sales" ---------------------------------------------------------------

test('P&L copy: "GST Sales (Flipkart)" inside Ecommerce Sales moves to its own Flipkart line (total unchanged)', () => {
  const month = { period: '2026-10', periodLabel: 'Oct 2026', warnings: [], nettProfit: 0, ledgerRows: [
    { name: 'Ecommerce Sales', depth: 1, amount: 625_090, confidence: 1 },
    { name: 'D2C Sales', depth: 1, amount: 334_431, confidence: 1 },
    { name: 'Flipkart Channel Fees', depth: 1, amount: 9_000, confidence: 1 },
  ] };
  const ledgers = [
    { name: 'GST Sales (Flipkart)', group: 'Ecommerce Sales' }, { name: 'Amazon Sales', group: 'Ecommerce Sales' },
    { name: 'Flipkart Ad Services Fee', group: 'Flipkart Channel Fees' }, { name: 'Flipkart CashBack', group: 'Other Income' },
  ];
  const v = (date: string, ledger: string, amount: number, extra: object = {}) => ({ date, lines: [{ ledger, amount }, { ledger: 'Flipkart Seller A/c', amount: -amount }], ...extra });
  const vouchers = [
    v('2026-10-01', 'GST Sales (Flipkart)', -80_000), v('2026-10-14', 'GST Sales (Flipkart)', 17_835.28), // sale, credit note
    v('2026-10-20', 'GST Sales (Flipkart)', -5_000, { cancelled: true }), v('2026-09-30', 'GST Sales (Flipkart)', -1_000), // ignored
    v('2026-10-05', 'Flipkart Ad Services Fee', 9_000),
  ];
  const out = splitChannelLedgers(month as never, vouchers, ledgers, (n) => channelOfLedger(n));
  const row = (n: string) => out.ledgerRows.find((r) => r.name === n)?.amount;
  near(row('Flipkart Sales')!, 62_164.72);
  near(row('Ecommerce Sales')!, 625_090 - 62_164.72);
  near(row('Flipkart Channel Fees')!, 9_000, 'fees untouched');
  near(sum(out.ledgerRows.map((r) => r.amount)), sum(month.ledgerRows.map((r) => r.amount)), 'total unchanged');
  assert.equal(out.warnings.length, 1);
  // Both readers send the new line to Flipkart.
  assert.equal(channelOfLedger('Flipkart Sales'), 'Flipkart');
  assert.equal(lookupLedger({ name: 'Flipkart Sales', depth: 1, amount: 1, path: [] } as never, {}, SEED_LEDGER_MAP).lineKey, 'rev_flipkart');
  // No books → copy unchanged; an amount bigger than the line → nothing moves.
  assert.equal(splitChannelLedgers(month as never, [], ledgers, (n) => channelOfLedger(n)), month);
  const big = splitChannelLedgers(month as never, [v('2026-10-02', 'GST Sales (Flipkart)', -700_000)], ledgers, (n) => channelOfLedger(n));
  assert.equal(big, month);
});

// ---- BigQuery reserved words ---------------------------------------------------------------------------------------
// "AS at" made every Ops Flipkart order read fail in production ("Syntax error: Unexpected keyword AT"), so the live MIS
// fell back to the Seller API (2 lines for Oct–Nov instead of ~100) and the settlement slot pull failed.
const RESERVED = new Set(('all and any array as asc assert_rows_modified at between by case cast collate contains create cross cube current ' +
  'default define desc distinct else end enum escape except exclude exists extract false fetch following for from full group grouping groups ' +
  'hash having if ignore in inner intersect interval into is join lateral left like limit lookup merge natural new no not null nulls of on or ' +
  'order outer over partition preceding proto qualify range recursive respect right rollup rows select set some struct tablesample then to ' +
  'treat true unbounded union unnest using when where window with within').split(' '));

test('Ops BigQuery SQL in the MIS uses no reserved word as a column alias', () => {
  const dir = new URL('../src/connectors/sources/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => /^ops.*\.ts$/.test(n))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/\bAS\s+([A-Za-z_]+)\b/g)) {
      if (/^(STRING|INT64|FLOAT64|NUMERIC|DATE|BOOL|TIMESTAMP)$/.test(m[1])) continue; // CAST(x AS type)
      assert.ok(!RESERVED.has(m[1].toLowerCase()), `${f}: alias "${m[1]}" is a BigQuery reserved word`);
    }
  }
});
