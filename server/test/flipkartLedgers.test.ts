// Flipkart in the MIS (30 Nov 2026): Tally is the truth for Flipkart totals and fees. Ledgers named for Flipkart are
// given to the Flipkart channel by name (not spread over every consumer channel); the ad fee is marketing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupLedger, SEED_LEDGER_MAP } from '../../client/src/data/monthClose/ledgerMap.ts';
import { namedChannelSplit } from '../../client/src/data/monthClose/compute.ts';
import { tagTallyLines } from '../../client/src/data/misDeck/expenseTagging.ts';
import type { LedgerNode, TallyBucketLine } from '../../client/src/data/monthClose/schema.ts';

const node = (name: string, path: string[], amount: number): LedgerNode =>
  ({ name, path, amount, depth: path.length, isLeaf: true, provenance: { verified: true } as LedgerNode['provenance'] });

test('Flipkart fee ledgers map: commission and fixed fee = channel fees, ad services fee = marketing, sales = Flipkart', () => {
  const fees = ['Indirect Expenses', 'Channel Fees & Commissions', 'Flipkart Channel Fees'];
  assert.equal(lookupLedger(node('Flipkart -Commision Fees', fees, 332), {}, SEED_LEDGER_MAP).lineKey, 'ff_channel_fees');
  assert.equal(lookupLedger(node('Fixed Fees-Flipkart', fees, 124), {}, SEED_LEDGER_MAP).lineKey, 'ff_channel_fees');
  assert.equal(lookupLedger(node('Flipkart Ad Services Fee', fees, 1004), {}, SEED_LEDGER_MAP).lineKey, 'sm_total');
  assert.equal(lookupLedger(node('GST Sales (Flipkart)', ['Sales Accounts'], 62164.72), {}, SEED_LEDGER_MAP).lineKey, 'rev_flipkart');
});

test('a ledger named for Flipkart goes to the Flipkart channel; the rest of the line stays blended', () => {
  const fees = ['Indirect Expenses', 'Channel Fees & Commissions', 'Flipkart Channel Fees'];
  const line = {
    lineKey: 'ff_channel_fees', label: 'Channel fees', bucket: 'fulfillment' as const, amount: 10456, effect: -10456, verified: true,
    contributors: [
      { node: node('Flipkart -Commision Fees', fees, 332), lineKey: 'ff_channel_fees', fromOverride: false },
      { node: node('Fixed Fees-Flipkart', fees, 124), lineKey: 'ff_channel_fees', fromOverride: false },
      { node: node('Amazon Channel Fees', ['Indirect Expenses', 'Channel Fees & Commissions'], 10000), lineKey: 'ff_channel_fees', fromOverride: false },
    ],
  };
  assert.deepEqual(namedChannelSplit(line as never), { Flipkart: 456 });
  const t: TallyBucketLine = { lineKey: 'ff_channel_fees', label: 'Channel fees', bucket: 'fulfillment', cascadeLine: 'channelFulfillment' as never,
    total: -10456, byChannel: {}, blended: -10456, named: { Flipkart: 456 } };
  const [out] = tagTallyLines([t], { byLineChannel: {}, bySalesByLine: {} } as never, { Amazon: 100000, Flipkart: 5000 });
  assert.equal(out.byChannel.Flipkart, -456);
  assert.equal(out.blended, -10000);
  // reports that already say more for Flipkart win over the name
  const [more] = tagTallyLines([t], { byLineChannel: { ff_channel_fees: { Flipkart: 900 } }, bySalesByLine: {} } as never, { Flipkart: 5000 });
  assert.equal(more.byChannel.Flipkart, -900);
});

test('no Flipkart ledger = the line is unchanged', () => {
  const t: TallyBucketLine = { lineKey: 'sm_total', label: 'S&M', bucket: 'marketing', cascadeLine: 'salesMarketing' as never, total: -100, byChannel: {}, blended: -100 };
  assert.deepEqual(tagTallyLines([t], { byLineChannel: {}, bySalesByLine: {} } as never, {})[0], t);
});

test('a group skipped for its mapped children still counts a child with no line of its own (it takes the group line)', async () => {
  const { pickNodes } = await import('../../client/src/data/monthClose/ledgerMap.ts');
  const grp = node('Channel Fees & Commissions', ['Indirect Expenses'], 1500);
  const kids = [
    node('Flipkart Ad Services Fee', ['Indirect Expenses', 'Channel Fees & Commissions'], 1000),
    node('Flipkart Collection Fee XYZ', ['Indirect Expenses', 'Channel Fees & Commissions'], 500), // unknown name
  ];
  const nodes = [{ ...grp, isLeaf: false, depth: 1 }, ...kids.map((k) => ({ ...k, depth: 2 }))];
  const map = { ...SEED_LEDGER_MAP, 'channel fees & commissions': 'ff_channel_fees' };
  const { picked, unmapped } = pickNodes(nodes, {}, map);
  assert.deepEqual(picked.map((p) => [p.node.name, p.lineKey]).sort(), [['Flipkart Ad Services Fee', 'sm_total'], ['Flipkart Collection Fee XYZ', 'ff_channel_fees']]);
  assert.equal(unmapped.length, 0);
});
