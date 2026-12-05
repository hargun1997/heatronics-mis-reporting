import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFileName, partiesLabel, periodLabel, safeName } from '../../client/src/utils/exportName.ts';

test('export names: time first, party, period, count, what; only safe characters', () => {
  const at = new Date('2026-12-05T07:32:00Z'); // 13:02 IST
  assert.equal(exportFileName({ parties: ['Snapmint Collection'], dates: ['2026-11-30'], count: 1, what: 'Tally XML', at }), '2026-12-05 1302 Snapmint Collection 30 Nov 2026 1 voucher Tally XML');
  assert.equal(partiesLabel(['A', 'B', 'A']), 'A and B');
  assert.equal(partiesLabel(['A', 'B', 'C', 'D']), 'A B and 2 more');
  assert.equal(periodLabel(['2026-11-03', '2026-11-30']), 'Nov 2026');
  assert.equal(periodLabel(['2026-10-31', '2026-11-30']), 'Oct 2026 to Nov 2026');
  assert.equal(safeName('Jitin & Co. / Tax (Nov)'), 'Jitin and Co. Tax Nov');
});
