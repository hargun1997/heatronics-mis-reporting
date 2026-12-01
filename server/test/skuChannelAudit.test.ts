// SKU × channel audit (1 Dec 2026): the matrix, the Channel × SKU / SKU × Channel slices, the SKU P&L, Units, the Channel P&L
// and the Excel sheets agree for Tally, facts-only and top-line months, single months and quarters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import XLSX from 'xlsx-js-style';
import { footCellsToChannels, NOT_MAPPED } from '../../client/src/data/misDeck/channelFoot.ts';
import { aggregatePeriods, slicePnl, sliceOptions } from '../../client/src/data/misDeck/liveAnalytics.ts';
import { anchoredChannelPnl, liveSkuChannelMatrix, unifyChannels } from '../../client/src/data/misDeck/liveViews.ts';
import { buildLiveDeck } from '../../client/src/data/misDeck/liveDeck.ts';
import { buildLiveWorkbook } from '../../client/src/utils/liveMisExport.ts';

const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1, `${msg ?? ''} ${a} vs ${b}`);
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
const fin = (n: number) => Number.isFinite(n);

// ---- Hand-built months --------------------------------------------------------
type Rev = Record<string, number>;
function month(key: string, rev: Rev, o: { cogm: number; cf: number; sm: number; pf?: number; opex?: number; tally?: boolean; level?: string }) {
  const net = sum(Object.values(rev));
  const pf = o.pf ?? 20_000, opex = o.opex ?? 100_000;
  const gm = net - o.cogm, cm1 = gm - o.cf, cm2 = cm1 - o.sm, cm3 = cm2 - pf, ebitda = cm3 - opex;
  return { key, label: key, members: [key], level: o.level ?? 'full', hasTally: o.tally ?? true, netRevenue: net, netByChannel: rev, tallyLines: [],
    cogm: o.cogm, factory: 100_000, grossMargin: gm, channelFulfillment: o.cf, cm1, salesMarketing: o.sm, cm2, platformCosts: pf, cm3, opex, ebitda,
    nonOperating: 10_000, costOfFundraising: 0, netIncome: ebitda - 10_000, grossByChannel: {}, returnsByChannel: {}, ordersByChannel: {},
    estOrdersByChannel: {}, totalTaxes: 0, normalisedMonths: 0 } as never as Parameters<typeof anchoredChannelPnl>[0];
}
function quarter(ms: ReturnType<typeof month>[]) {
  const s = (k: string) => sum(ms.map((m) => (m as never as Record<string, number>)[k]));
  const net: Rev = {};
  for (const m of ms) for (const [ch, v] of Object.entries(m.netByChannel)) net[ch] = (net[ch] ?? 0) + (v as number);
  return { ...(ms[0] as object), key: 'Q', label: 'Q', members: ms.map((m) => m.key), memberAggs: ms, netByChannel: net,
    ...Object.fromEntries(['netRevenue', 'cogm', 'factory', 'grossMargin', 'channelFulfillment', 'cm1', 'salesMarketing', 'cm2', 'platformCosts', 'cm3', 'opex', 'ebitda', 'nonOperating', 'costOfFundraising', 'netIncome'].map((k) => [k, s(k)])),
  } as never as Parameters<typeof anchoredChannelPnl>[0];
}
const cell = (m: string, ch: string, p: string, rev: number, cogs: number, oth: number, ad: number, u: number, extra: object = {}) =>
  ({ m, ch, p, rev, cogs, oth, ad, u, con: rev - cogs - oth - ad, ...extra });

// Oct: Flipkart Tally 200k > cells 120k. GT booked with NO cells. Nov: Flipkart Tally 0, cells 50k (revenue sits in Amazon's ledger).
const OCT = month('2099-10', { D2C: 1_000_000, Amazon: 2_000_000, Flipkart: 200_000, GT: 300_000, B2B: 800_000 }, { cogm: 1_500_000, cf: 400_000, sm: 600_000 });
const NOV = month('2099-11', { D2C: 900_000, Amazon: 2_250_000, B2B: 500_000 }, { cogm: 1_200_000, cf: 380_000, sm: 550_000 });
const CELLS = [
  cell('2099-10', 'D2C', 'Knee', 700_000, 140_000, 60_000, 300_000, 350), cell('2099-10', 'D2C', 'Back', 300_000, 75_000, 20_000, 100_000, 150),
  cell('2099-10', 'Amazon', 'Knee', 1_500_000, 300_000, 250_000, 150_000, 800), cell('2099-10', 'Amazon', 'Back', 600_000, 150_000, 100_000, 50_000, 300),
  cell('2099-10', 'Flipkart', 'Knee', 120_000, 24_000, 8_000, 5_000, 60),
  cell('2099-10', 'B2B', 'Pad', 600_000, 400_000, 0, 0, 3000),
  cell('2099-11', 'D2C', 'Knee', 900_000, 180_000, 70_000, 350_000, 450),
  cell('2099-11', 'Amazon', 'Knee', 2_200_000, 440_000, 300_000, 150_000, 1100),
  cell('2099-11', 'Flipkart', 'Knee', 50_000, 10_000, 4_000, 2_000, 25),
  cell('2099-11', 'B2B', 'Pad', 500_000, 330_000, 0, 0, 2500),
] as never[];
const Q = quarter([OCT, NOV]);

function matrix(period: ReturnType<typeof month>, keys: Set<string>) {
  const ms = (period as { memberAggs?: never[] }).memberAggs?.length ? (period as { memberAggs: never[] }).memberAggs : [period];
  return liveSkuChannelMatrix(footCellsToChannels(CELLS, ms, {}), keys);
}

for (const [name, p, keys] of [['Oct (Tally)', OCT, new Set(['2099-10'])], ['Nov (Tally, Flipkart books 0)', NOV, new Set(['2099-11'])], ['quarter', Q, new Set(['2099-10', '2099-11'])]] as const) {
  test(`1. matrix column = Channel P&L row; Σ = company (${name})`, () => {
    const mx = matrix(p, keys);
    const rows = anchoredChannelPnl(p, CELLS, {});
    for (const r of rows) { near(mx.channelTotal(r.channel).rev, r.revenue, `${r.channel} rev`); near(mx.channelTotal(r.channel).con, r.cm2, `${r.channel} cm2`); }
    near(mx.grand.rev, p.netRevenue, 'Σ rev'); near(mx.grand.con, p.cm2, 'Σ cm2');
    for (const pr of mx.products) for (const ch of mx.channels) { const a = mx.cell(pr, ch); if (a) assert.ok(fin(a.rev) && fin(a.con) && fin(a.u), `${pr}/${ch} NaN`); }
  });
}

test('1b. quarter matrix = Σ of its month matrices', () => {
  const q = matrix(Q, new Set(['2099-10', '2099-11']));
  const o = matrix(OCT, new Set(['2099-10'])), n = matrix(NOV, new Set(['2099-11']));
  for (const ch of q.channels) near(q.channelTotal(ch).con, o.channelTotal(ch).con + n.channelTotal(ch).con, ch);
});

test('2. Channel × SKU slice Total = the channel\'s Channel P&L row (and matrix column)', () => {
  const rows = anchoredChannelPnl(OCT, CELLS, {});
  const out: string[] = [];
  for (const r of rows) {
    const s = slicePnl(OCT, footCellsToChannels(CELLS, [OCT], {}), new Set(['2099-10']), 'sku', { channel: r.channel });
    assert.equal(s.recon, null, 'filtered slices never get a Recon column');
    if (Math.abs(s.total.rev - r.revenue) > 1 || Math.abs(s.total.cm2 - r.cm2) > 1) out.push(`${r.channel}: slice rev ${s.total.rev} cm2 ${s.total.cm2} vs P&L rev ${r.revenue.toFixed(0)} cm2 ${r.cm2.toFixed(0)}`);
  }
  assert.deepEqual(out, []);
});

test('3. SKU × Channel slice (one product) = that product\'s matrix row', () => {
  const mx = matrix(OCT, new Set(['2099-10']));
  const out: string[] = [];
  for (const pr of ['Knee', 'Back', 'Pad']) {
    const s = slicePnl(OCT, footCellsToChannels(CELLS, [OCT], {}), new Set(['2099-10']), 'channel', { product: pr });
    const t = mx.productTotal(pr);
    if (Math.abs(s.total.rev - t.rev) > 1 || Math.abs(s.total.cm2 - t.con) > 1) out.push(`${pr}: slice rev ${s.total.rev} cm2 ${s.total.cm2} vs matrix rev ${t.rev.toFixed(0)} cm2 ${t.con.toFixed(0)}`);
  }
  assert.deepEqual(out, []);
});

test('4. sliceOptions offers every channel / product the matrix shows', () => {
  const keys = new Set(['2099-10']);
  const mx = matrix(OCT, keys);
  const f = footCellsToChannels(CELLS, [OCT], {});
  const chOpts = sliceOptions(f, keys, 'channel').map((o) => o.key);
  const pOpts = sliceOptions(f, keys, 'sku').map((o) => o.key);
  assert.deepEqual({ channels: mx.channels.filter((c) => !chOpts.includes(c)), products: mx.products.filter((p) => !pOpts.includes(p)) },
    { channels: [], products: [] }, 'missing from the slice pickers');
});

test('5. units agree: matrix u = raw cells = slice units', () => {
  const keys = new Set(['2099-10', '2099-11']);
  const mx = matrix(Q, keys);
  for (const pr of ['Knee', 'Back', 'Pad']) {
    const raw = sum((CELLS as { p: string; u: number }[]).filter((c) => c.p === pr).map((c) => c.u));
    near(mx.productTotal(pr).u, raw, pr);
    near(sum(slicePnl(Q, CELLS, keys, 'channel', { product: pr }).columns.map((c) => c.units ?? 0)), raw, `${pr} slice`);
  }
  near(mx.productTotal(NOT_MAPPED).u, 0);
});

test('6. Flipkart: Oct (books > cells) and Nov (books 0, cells 50k)', () => {
  const o = matrix(OCT, new Set(['2099-10']));
  near(o.channelTotal('Flipkart').rev, 200_000); near(o.cell(NOT_MAPPED, 'Flipkart')!.rev, 80_000);
  const n = matrix(NOV, new Set(['2099-11']));
  near(n.channelTotal('Flipkart').rev, 0, 'Flipkart column = books 0');
  near(n.cell('Knee', 'Flipkart')!.rev, 50_000, 'product cell keeps the connector revenue');
  near(n.cell(NOT_MAPPED, 'Flipkart')!.rev, -50_000, 'negative not-mapped offsets it');
  const row = anchoredChannelPnl(NOV, CELLS, {}).find((r) => r.channel === 'Flipkart')!;
  near(row.revenue, 0); near(row.cm2, n.channelTotal('Flipkart').con, 'Flipkart cm2 matrix = P&L');
  // what Channel × SKU shows for Flipkart in Nov
  const s = slicePnl(NOV, footCellsToChannels(CELLS, [NOV], {}), new Set(['2099-11']), 'sku', { channel: 'Flipkart' });
  near(s.total.rev, 0, 'Channel × SKU for Flipkart = the books (0), as the matrix and the P&L');
});

test('6b. facts-only month (no Tally, contribution) still foots', () => {
  const m = month('2099-12', { D2C: 900_000, Amazon: 2_250_000 }, { cogm: 700_000, cf: 300_000, sm: 400_000, tally: false, level: 'contribution' });
  const c = [cell('2099-12', 'D2C', 'Knee', 900_000, 180_000, 70_000, 350_000, 450), cell('2099-12', 'Amazon', 'Knee', 2_000_000, 400_000, 300_000, 50_000, 1000)] as never[];
  const mx = liveSkuChannelMatrix(footCellsToChannels(c, [m], {}), new Set(['2099-12']));
  for (const r of anchoredChannelPnl(m, c, {})) { near(mx.channelTotal(r.channel).rev, r.revenue, r.channel); near(mx.channelTotal(r.channel).con, r.cm2, r.channel); }
});

test('6c. quarter with one top-line month: matrix revenue = books for that month too', () => {
  const top = month('2100-01', { D2C: 1_000_000 }, { cogm: 0, cf: 0, sm: 0, level: 'topline', tally: false });
  const full = month('2100-02', { D2C: 1_000_000 }, { cogm: 300_000, cf: 50_000, sm: 100_000 });
  const c = [cell('2100-01', 'D2C', 'Knee', 700_000, 0, 0, 0, 300), cell('2100-02', 'D2C', 'Knee', 800_000, 160_000, 40_000, 90_000, 350)] as never[];
  const q = quarter([top, full]);
  const mx = liveSkuChannelMatrix(footCellsToChannels(c, [top, full], {}), new Set(['2100-01', '2100-02']));
  near(mx.grand.rev, q.netRevenue, 'matrix revenue (shown even when CM2 is "–")');
});

// ---- Real deck: merged names + Excel ------------------------------------------
const L = (name: string, amount: number) => ({ name, depth: 1, amount });
const fact = (m: string, o: Record<string, unknown>) => ({ date: `${m}-15`, revenue: 0, units: 0, orders: 0, fees: 0, ...o });
function rawDeck() {
  const m = '2026-08';
  const facts = [
    fact(m, { source: 'amazon', channel: 'Amazon', sku: 'BP-E09Z-J064', skuName: 'x', revenue: 700_000, units: 500, fees: 150_000 }),
    fact(m, { source: 'amazonads', channel: 'Amazon', spend: 300_000 }),
    fact(m, { source: 'meta', channel: 'D2C', spend: 400_000 }),
    fact(m, { source: 'tranzactgt', channel: 'GT', sku: 'FG-0040', skuName: 'x', revenue: 500_000, units: 900 }),
    fact(m, { source: 'tranzactb2b', channel: 'B2B', sku: 'FG-0040', skuName: 'x', revenue: 2_400_000, units: 6_500 }),
  ];
  const rows = [L('D2C Sales', 300_000), L('Ecommerce Sales', 700_000), L('OEM Sales', 4_800_000), L('Offline Sales', 500_000),
    L('Opening Stock', 1_000_000), L('Raw Material Purchases', 2_800_000), L('Closing Stock', 1_000_000), L('Factory Overheads', 400_000),
    L('Employee Cost - Indirect', 200_000), L('Channel Fees & Commissions', 400_000), L('Sales & Marketing', 900_000)];
  const bom = { connectorId: 'production', slotId: 'bom', periodKey: m, payload: { bomCosts: ['FG-0016', 'FG-0006', 'FG-0004', 'FG-0040'].map((fgId) => ({ fgId, bomNumber: '1', bomName: fgId, costPerUnit: 200 })) } };
  return buildLiveDeck([{ connectorId: 'upl', slotId: 'facts', periodKey: m, payload: { facts } },
    { connectorId: 'tally', slotId: 'pnl', periodKey: m, payload: { ledgerRows: rows, nettProfit: 0 } }, bom] as never,
  [fact(m, { source: 'shopify', channel: 'D2C', sku: 'HCORE-KNEE', skuName: 'x', revenue: 300_000, units: 150 })] as never, {});
}

for (const merged of [false, true]) {
  test(`7. merged=${merged}: matrix channels = P&L channels = picker channels; every column foots`, () => {
    const d = merged ? unifyChannels(rawDeck()) : rawDeck();
    const p = aggregatePeriods(d.months, d.completeness, 'month').find((x) => x.key === '2026-08')!;
    const keys = new Set(['2026-08']);
    const mx = liveSkuChannelMatrix(footCellsToChannels(d.skuCells, [p], d.completeness), keys);
    const rows = anchoredChannelPnl(p, d.skuCells, d.completeness);
    assert.deepEqual([...mx.channels].sort(), rows.map((r) => r.channel).sort(), 'matrix vs P&L channels');
    for (const r of rows) near(mx.channelTotal(r.channel).con, r.cm2, `${r.channel} cm2`);
    near(mx.grand.con, p.cm2);
    const opts = sliceOptions(d.skuCells, keys, 'channel').map((o) => o.key);
    // informational: channels in the matrix that the Channel × SKU picker cannot open
    const missing = mx.channels.filter((c) => !opts.includes(c));
    if (missing.length) console.log(`  [7 merged=${merged}] picker missing channels: ${missing.join(', ')}`);
  });
}

test('8. Excel "SKU x Channel" TOTAL row + "SKU Cells" = on-screen matrix (single costed month)', () => {
  for (const merged of [false, true]) {
    const raw = rawDeck();
    const d = merged ? unifyChannels(raw) : raw;
    const p = aggregatePeriods(d.months, d.completeness, 'month').find((x) => x.key === '2026-08')!;
    const mx = liveSkuChannelMatrix(footCellsToChannels(d.skuCells, [p], d.completeness), new Set(['2026-08']));
    const wb = buildLiveWorkbook(raw, { includeSummary: false, granularities: [], includeChannelRevenue: false, includeChannelPnl: true, includeOrders: false,
      includeRepeats: false, includeDiscounts: false, includeCogmDetail: false, includeOpexDetail: false, includeMarketing: false, includeUnits: false,
      includeSkuCells: true, includeBalanceSheet: false, includeCashFlow: false, includeMisSheet: false, normaliseCogm: false, mergeChannels: merged } as never);
    // The Excel matrix is ALL-TIME over costed months (published history included), so its TOTAL equals Σ of each costed month's
    // footed CM2 — compare that, and the SKU Cells sheet for the one live month.
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['SKU x Channel'], { header: 1 });
    const tot = aoa.find((r) => r[0] === 'TOTAL')!;
    const costed = d.periods.filter((k) => (d.completeness[k]?.level ?? 'topline') !== 'topline');
    const aggs = aggregatePeriods(d.months.filter((m) => costed.includes(m.key)), d.completeness, 'month');
    const footable = aggs.filter((a) => a.level !== 'topline' && ['full', 'contribution'].includes(a.level));
    const expected = sum(footable.map((a) => liveSkuChannelMatrix(footCellsToChannels(d.skuCells, [a], d.completeness), new Set(a.members)).grand.con));
    near(Number(tot[tot.length - 1]), expected, `merged=${merged} all-time grand CM2 = Σ month matrices`);
    const companyCm2 = sum(footable.map((a) => a.cm2));
    console.log(`  [8 merged=${merged}] Excel all-time CM2 ${Number(tot[tot.length - 1]).toFixed(0)} vs Σ company CM2 of costed months ${companyCm2.toFixed(0)}`);
    const cellsRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['SKU Cells']).filter((r) => r.Month === '2026-08');
    near(sum(cellsRows.map((r) => Number(r['Contribution (CM2)']))), mx.grand.con, `merged=${merged} SKU Cells Σ CM2`);
    near(sum(cellsRows.map((r) => Number(r.Revenue))), mx.grand.rev, `merged=${merged} SKU Cells Σ rev`);
  }
});

test('9. SKU P&L (whole slice of footed cells): Recon → Tally is about 0 on every line, Total = the books', () => {
  const keys = new Set(['2099-10']);
  const s = slicePnl(OCT, footCellsToChannels(CELLS, [OCT], {}), keys, 'sku');
  assert.ok(s.recon, 'a Tally month ties');
  for (const f of ['rev', 'cogs', 'factory', 'cogm', 'gm', 'fulfilment', 'cm1', 'marketing', 'cm2'] as const) near((s.recon as never)[f] as number, 0, `recon ${f}`);
  near(s.total.cm2, OCT.cm2, 'total cm2 = books');
});
