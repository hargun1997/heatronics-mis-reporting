// Flipkart from Ops' stored copy (1 Dec 2026): live facts and the two close slots read Ops' BigQuery (Seller API
// orders every 30 minutes, Seller Hub ads feed). Pure mapper tests + the GST basis + the "sold but not in Tally" item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { FK_RATE, fkCommissionPct, fkFixedFee, fkLineFee, flipkartAdsFacts, flipkartOrderFacts } from '../src/connectors/slots/map/flipkart.js';
import { assertSelectOnly } from '../src/connectors/sources/opsAdsStore.js';
import { exGstOf } from '../../client/src/data/misDeck/gstBasis.ts';
import { deckItems } from '../../client/src/data/issues/inbox.ts';
import { UPLOAD_PARSERS } from '../../client/src/data/liveMis/uploadParsers.ts';
import { loadXlsx } from '../../client/src/utils/xlsxLazy.ts';

await loadXlsx();

test('rate card = Ops lib/pnl/rules.ts: commission 0 % to ₹1,000, 12 % before 14 Nov 2026 then 1 %; fixed fee by slab', () => {
  assert.equal(fkCommissionPct('2026-10-05', 999), 0);
  assert.equal(fkCommissionPct('2026-10-05', 1001), 12);
  assert.equal(fkCommissionPct('2026-11-13', 1500), 12);
  assert.equal(fkCommissionPct('2026-11-14', 1500), 1);
  assert.deepEqual([150, 250, 450, 1200, 5000].map(fkFixedFee), [29, 35, 14, 20, 32]);
  // 2 units at ₹1,388 a unit on 10 Oct: 12 % commission + ₹20 fixed fee each.
  assert.equal(fkLineFee('2026-10-10', 2776, 2), Math.round((2776 * 0.12 + 40) * 100) / 100);
  assert.equal(FK_RATE.reverseShipPerReturnInr, 300);
});

test('orders → facts: cancelled left out, returned = no sale but reverse shipping, revenue + gmv = customer paid', () => {
  const out = flipkartOrderFacts([
    { date: '2026-11-05', sku: 'hcore_XL_Heating_Belt', quantity: 1, status: 'RETURN_REQUESTED', price: 1644 }, // still a sale
    { date: '2026-11-05', sku: 'hcore_Foot_Warmer', quantity: 1, status: 'RTO_INITIATED', price: 2472 },     // courier return: no fee
    { date: '2026-11-06', sku: 'hcore_X_Heating_Belt_Lite', quantity: 1, status: 'SHIPPED', price: 799, cancelled: true }, // Ops filter type
    { date: '2026-11-07', sku: 'hCore_X_Heating_Belt_', quantity: 1, status: 'DELIVERED', price: 1261, lines: 3 },  // 3 identical lines
    { date: '2026-11-03', sku: 'hCore_Neck', quantity: 1, status: 'DELIVERED', price: 2488 },
    { date: '2026-11-03', sku: 'hCore_Neck', quantity: 1, status: 'SHIPPED', price: 2488 },
    { date: '2026-11-03', sku: 'hcore_X_Heating_Belt_Lite', quantity: 1, status: 'CANCELLED', price: 799 },
    { date: '2026-11-04', sku: 'hcore_Knee', quantity: 1, status: 'RETURNED', price: 1628 },
    { date: '2026-10-31', sku: 'hcore_Knee', quantity: 1, status: 'DELIVERED', price: 1628 }, // outside the window
  ], '2026-11-01', '2026-11-30');
  assert.equal(out.kept, 6);
  assert.equal(out.cancelled, 2);
  assert.equal(out.returned, 2);
  assert.equal(out.facts.find((f) => f.sku === 'hcore_XL_Heating_Belt')!.revenue, 1644);
  assert.ok(!out.facts.some((f) => f.sku === 'hcore_Foot_Warmer'));
  const x = out.facts.find((f) => f.sku === 'hCore_X_Heating_Belt_')!;
  assert.deepEqual({ rev: x.revenue, u: x.units, o: x.orders }, { rev: 3783, u: 3, o: 3 });
  const neck = out.facts.find((f) => f.sku === 'hCore_Neck')!;
  assert.deepEqual({ rev: neck.revenue, gmv: neck.gmv, u: neck.units, o: neck.orders, src: neck.source, ch: neck.channel },
    { rev: 4976, gmv: 4976, u: 2, o: 2, src: 'flipkart', ch: 'Flipkart' });
  assert.equal(neck.fees, Math.round((4976 * 0.12 + 64) * 100) / 100); // 3 Nov: before 14 Nov; ₹32 fixed fee above ₹1,500
  const knee = out.facts.find((f) => f.sku === 'hcore_Knee')!;
  assert.deepEqual({ rev: knee.revenue, u: knee.units, fees: knee.fees }, { rev: 0, u: 0, fees: 300 });
  assert.ok(!out.facts.some((f) => f.sku === 'hcore_X_Heating_Belt_Lite'));
});

test('Flipkart facts are GST-inclusive: the MIS estimates ex-GST (5 %), the same as Amazon / Shopify', () => {
  const f = { source: 'flipkart', channel: 'Flipkart', date: '2026-11-03', revenue: 1050, gmv: 1050, units: 1, orders: 1, fees: 0 };
  const x = exGstOf(f);
  assert.equal(x.basis, 'estimated');
  assert.equal(Math.round(x.net), 1000);
});

test('the settlement upload carries gmv too, so a file and an Ops pull read on the same basis', () => {
  const p = UPLOAD_PARSERS.find((x) => x.sourceId === 'flipkart')!;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Payment Duration', '2026-10-01 - 2026-10-31']]), 'Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Order ID', 'Order Date', 'Seller SKU', 'Quantity', 'Sale Amount (Rs.)', 'Refund (Rs.)', 'Marketplace Fee (Rs.)'],
    ['OD1', '2026-10-05', 'hCore_Neck', 1, 2488, 0, -320],
  ]), 'Orders');
  const out = p.parse(wb);
  assert.equal(out.facts.length, 1);
  assert.equal(out.facts[0].gmv, 2488);
  assert.equal(exGstOf(out.facts[0]).basis, 'estimated');
});

test('ads: product rows per SKU spread one fact a day, campaign spend only on days no product report covers', () => {
  const out = flipkartAdsFacts(
    [{ from: '2026-11-25', to: '2026-12-04', sku: 'hcore_Knee', name: 'Knee', spend: 1000 }], // 6 of 10 days in Nov
    [{ from: '2026-11-24', to: '2026-11-24', spend: 200 }, { from: '2026-11-30', to: '2026-11-30', spend: 506 }],
    '2026-11-01', '2026-11-30',
  );
  const knee = out.facts!.filter((f) => f.sku === 'hcore_Knee');
  assert.equal(knee.length, 6);
  assert.equal(Math.round(knee.reduce((t, f) => t + (f.spend ?? 0), 0)), 600);
  assert.ok(knee.every((f) => f.source === 'flipkartads' && f.spend === 100));
  const noSku = out.facts!.filter((f) => !f.sku);
  assert.deepEqual(noSku.map((f) => [f.date, f.spend]), [['2026-11-24', 200]]); // 30 Nov is covered by the product report
});

test('ads: no rows = a valid empty month', () => {
  const out = flipkartAdsFacts([], [], '2026-11-01', '2026-11-30');
  assert.equal(out.facts!.length, 0);
  assert.equal(out.emptyOk, true);
});

test('the Ops queries are SELECT only (the guard refuses anything else)', () => {
  assert.doesNotThrow(() => assertSelectOnly('SELECT CAST(MAX(loaded_at) AS STRING) AS at FROM fk_order_items'));
  assert.throws(() => assertSelectOnly('DELETE FROM fk_order_items WHERE TRUE'));
});

test('a finished month with channel orders but no Tally sales on that channel raises one Fix item', () => {
  const oct = { channel: 'Flipkart', sources: ['flipkart'], gmv: 75252, net: 71669, netBasis: 'estimated', tally: 62165, residual: -9504, judged: false };
  const completeness = {
    '2026-10': { level: 'full', hasTally: true, closed: true, locked: true, tallyGaps: [], tie: { channels: [oct], breaches: [] } },
    '2026-11': {
      level: 'full', hasTally: true, closed: false, locked: false, tallyGaps: [],
      tie: { periodKey: '2026-11', netRevenue: 0, profit: {}, worstResidualPct: 0, worstLabel: null, breach: false, breaches: [],
        channels: [
          { channel: 'Flipkart', sources: ['flipkart'], gmv: 85793, net: 81708, netBasis: 'estimated', tally: 0, residual: -81708, judged: false },
          { channel: 'Amazon', sources: ['amazon'], gmv: 500000, net: 476190, netBasis: 'estimated', tally: 470000, residual: -6190, judged: false },
          { channel: 'Blinkit', sources: ['blinkit'], gmv: 5000, net: 4762, netBasis: 'booked', tally: 0, residual: -4762 },
          { channel: 'D2C', sources: ['shopify'], gmv: 60000, net: 57142, netBasis: 'estimated', tally: -1200, residual: -58342, judged: false }, // credit notes only
        ] },
    },
  };
  const items = deckItems({ completeness, productGaps: [] } as never).filter((i) => i.id.startsWith('unbooked:'));
  assert.deepEqual(items.map((i) => i.id), ['unbooked:2026-11:Flipkart']);
  assert.match(items[0].title, /Flipkart sold about ₹81,708, but Tally has no Flipkart sales/);
});

test('before a channel has its own Tally sales ledger, no "sold but not in Tally" item (sales sat inside another ledger)', () => {
  const completeness = {
    '2026-08': { level: 'full', hasTally: true, closed: false, locked: false, tallyGaps: [],
      tie: { channels: [{ channel: 'Flipkart', sources: ['flipkart'], gmv: 30000, net: 28571, netBasis: 'estimated', tally: 0, residual: -28571, judged: false }], breaches: [] } },
  };
  assert.equal(deckItems({ completeness, productGaps: [] } as never).filter((i) => i.id.startsWith('unbooked:')).length, 0);
});

test('live Flipkart ad facts (source flipkartads) put ad spend on the Flipkart product cell in the deck (SKU × channel)', async () => {
  const { buildLiveDeck } = await import('../../client/src/data/misDeck/liveDeck.ts');
  const facts = [
    { source: 'flipkart', channel: 'Flipkart', date: '2026-11-25', sku: 'hcore_Knee', skuKind: 'sku' as const, revenue: 3256, gmv: 3256, units: 2, orders: 2, fees: 430 },
    { source: 'flipkartads', channel: 'Flipkart', date: '2026-11-25', sku: 'hcore_Knee', skuName: 'Knee', skuKind: 'sku' as const, revenue: 0, units: 0, orders: 0, fees: 0, spend: 175 },
    { source: 'flipkartads', channel: 'Flipkart', date: '2026-11-30', revenue: 0, units: 0, orders: 0, fees: 0, spend: 506 },
  ];
  const deck = buildLiveDeck([], facts as never);
  const knee = deck.skuCells.filter((c) => c.m === '2026-11' && c.ch === 'Flipkart' && /knee/i.test(c.p));
  assert.ok(knee.length > 0, 'a Flipkart Knee cell');
  // Product spend 175 on Knee + the campaign spend with no product (506), spread on the Flipkart cells by revenue (QA 2 Dec 2026).
  assert.equal(Math.round(knee.reduce((t, c) => t + (c.ad ?? 0), 0)), 175 + 506, 'the product report spend + the campaign spend sit on the only Flipkart cell');
  const nov = deck.months.find((m) => m.key === '2026-11')!;
  assert.ok((nov.marketingByPlatform?.['Flipkart Ads'] ?? 0) >= 681, 'Flipkart Ads = product + campaign spend');
});
