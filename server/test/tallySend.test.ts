// Send to Tally (5 Dec 2026): create-only guard, Tally's answer, live duplicate check, the send run, and the OFF switch.
// Synthetic data only. The object store is local (never GCP).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.INGEST_STORE = 'local';
process.env.INGEST_STORE_DIR = mkdtempSync(join(tmpdir(), 'tally-send-'));

const S = await import('../src/connectors/tally/send.ts');

const voucher = (inner = '', action = 'Create') => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>`
  + `<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">`
  + `<VOUCHER VCHTYPE="Purchase-Expense" ACTION="${action}"><DATE>20261130</DATE><VOUCHERTYPENAME>Purchase-Expense</VOUCHERTYPENAME>`
  + `<PARTYLEDGERNAME>Test Supplier</PARTYLEDGERNAME>${inner}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

test('guard: one new voucher passes; masters, alter, delete, ids, two vouchers and exports are refused', () => {
  assert.doesNotThrow(() => S.assertVoucherCreateOnly(voucher('<ALLLEDGERENTRIES.LIST><LEDGERNAME>X</LEDGERNAME></ALLLEDGERENTRIES.LIST>')));
  assert.throws(() => S.assertVoucherCreateOnly(voucher('', 'Alter')), /Create/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher('', 'Delete')), /Create/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher('<GUID>abc</GUID>')), /GUID/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher('<MASTERID>12</MASTERID>')), /MASTERID/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher('<REMOTEID>12</REMOTEID>')), /REMOTEID/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher().replace('</TALLYMESSAGE>', '</TALLYMESSAGE><TALLYMESSAGE><LEDGER NAME="New" ACTION="Create"></LEDGER></TALLYMESSAGE>')), /./);
  assert.throws(() => S.assertVoucherCreateOnly(voucher('<VOUCHERTYPE NAME="New"></VOUCHERTYPE>')), /VOUCHERTYPE/);
  const two = voucher().replace('</TALLYMESSAGE>', '</TALLYMESSAGE><TALLYMESSAGE><VOUCHER ACTION="Create"></VOUCHER></TALLYMESSAGE>');
  assert.throws(() => S.assertVoucherCreateOnly(two), /2 vouchers|ACTION/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher().replace('Import Data', 'Export Data')), /not a voucher import/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher().replace('<REPORTNAME>Vouchers', '<REPORTNAME>All Masters')), /only Vouchers/);
  assert.throws(() => S.assertVoucherCreateOnly(voucher('<ISCANCELLED>Yes</ISCANCELLED>')), /cancel/);
});

test("Tally's answer: created, errors and line errors", () => {
  const ok = S.parseImportAnswer('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>5521</LASTVCHID><ERRORS>0</ERRORS></RESPONSE>');
  assert.deepEqual([ok.created, ok.errors, ok.lastVchId], [1, 0, '5521']);
  const bad = S.parseImportAnswer('<RESPONSE><CREATED>0</CREATED><ERRORS>1</ERRORS><LINEERROR>Ledger &apos;Nope&apos; does not exist!</LINEERROR></RESPONSE>');
  assert.equal(bad.errors, 1);
  assert.deepEqual(bad.messages, ["Ledger 'Nope' does not exist!"]);
});

const tv = (o: Record<string, unknown>) => ({ guid: 'g', date: '2026-11-30', type: 'Purchase-Expense', number: '7', party: 'Test Supplier', reference: '', cancelled: false, optional: false, narration: '', lines: [{ ledger: 'Test Supplier', amount: -1180 }, { ledger: 'Fees', amount: 1180 }], ...o }) as never;
const item = (o: Partial<import('../src/connectors/tally/send.ts').SendItem> = {}) => ({ key: 'k1', ref: 'INV-1', party: 'Test Supplier', date: '2026-11-30', type: 'Purchase-Expense', amount: 1180, xml: voucher(), ...o });

test('already booked: same reference + party, or same type + party + date + amount; a cancelled one does not count', () => {
  assert.ok(S.alreadyBooked(item(), [tv({ reference: 'inv-1' })]));
  assert.ok(S.alreadyBooked(item({ ref: undefined }), [tv({})]));
  assert.equal(S.alreadyBooked(item({ ref: 'INV-2', amount: 500 }), [tv({ reference: 'INV-1' })]), null);
  assert.equal(S.alreadyBooked(item(), [tv({ reference: 'INV-1', party: 'Other Party', lines: [{ ledger: 'Other Party', amount: 1 }] })]), null);
  assert.equal(S.alreadyBooked(item(), [tv({ reference: 'INV-1', cancelled: true })]), null);
});

test('send run: date not read = not sent; booked = skipped; a twin in the same send = skipped; Tally errors kept; bad XML refused', async () => {
  const posted: string[] = [];
  const deps = {
    pull: async (_c: unknown, day: string) => { if (day === '20261129') throw new Error('down'); return day === '20261130' ? [tv({ reference: 'INV-OLD' })] : []; },
    post: async (_c: unknown, xml: string) => { posted.push(xml); return xml.includes('BADLEDGER') ? { created: 0, altered: 0, deleted: 0, errors: 1, exceptions: 0, messages: ["Ledger 'BADLEDGER' does not exist!"] } : { created: 1, altered: 0, deleted: 0, errors: 0, exceptions: 0, lastVchId: '9', messages: [] }; },
    now: Date.now, lock: <T>(fn: () => Promise<T>) => fn(), save: async () => undefined,
  };
  const log = await S.runSend({ host: 'x' } as never, 'expense', '2026-11', [
    item({ key: 'a', ref: 'INV-OLD' }),
    item({ key: 'b', ref: 'INV-NEW', amount: 99 }),
    item({ key: 'b2', ref: 'INV-NEW', amount: 99 }),
    item({ key: 'c', ref: 'INV-X', date: '2026-11-29' }),
    item({ key: 'd', ref: 'INV-D', date: '2026-11-28', xml: voucher('<LEDGERNAME>BADLEDGER</LEDGERNAME>') }),
    item({ key: 'e', ref: 'INV-E', date: '2026-11-28', xml: voucher('', 'Alter') }),
  ], 'someone@test', deps);
  const st = Object.fromEntries(log.items.map((i) => [i.key, i.status]));
  assert.deepEqual(st, { e: 'refused', a: 'already', b: 'created', b2: 'already', c: 'not-checked', d: 'failed' });
  assert.equal(posted.length, 2, 'only b and d reach Tally');
  assert.match(log.items.find((i) => i.key === 'd')!.detail!, /BADLEDGER/);
});

test('live day read fails: a stored day read in the last 6 h stands in (said on the result); an old one does not; earlier sends count', async () => {
  const now = Date.parse('2026-12-05T08:00:00Z');
  let tries = 0;
  const base = {
    pull: async () => { tries++; throw new Error('Tally did not answer within 90 s.'); },
    post: async () => ({ created: 1, altered: 0, deleted: 0, errors: 0, exceptions: 0, lastVchId: '1', messages: [] }),
    now: () => now, lock: <T>(fn: () => Promise<T>) => fn(), save: async () => undefined,
  };
  const fresh = await S.runSend({ host: 'x' } as never, 'expense', '2026-11', [item({ key: 'a', ref: 'INV-A', amount: 500 }), item({ key: 'b', ref: 'INV-OLD' }), item({ key: 'c', ref: 'INV-SENT' })], 'x', {
    ...base,
    stored: async () => ({ vouchers: [tv({ reference: 'INV-OLD' })], asOf: '2026-12-05T05:00:00Z' }),
    sent: async () => [tv({ reference: 'INV-SENT' })],
  });
  assert.equal(tries, 2, 'one more live try before the stored copy');
  assert.deepEqual(Object.fromEntries(fresh.items.map((i) => [i.key, i.status])), { a: 'created', b: 'already', c: 'already' });
  assert.match(fresh.items.find((i) => i.key === 'a')!.detail!, /stored at 05:00 UTC.*did not answer within 90 s/);
  const old = await S.runSend({ host: 'x' } as never, 'expense', '2026-11', [item({ key: 'a', ref: 'INV-A' })], 'x', {
    ...base, stored: async () => ({ vouchers: [], asOf: '2026-12-04T20:00:00Z' }),
  });
  assert.equal(old.items[0].status, 'not-checked');
  assert.match(old.items[0].detail!, /within 90 s.*12 h old/);
});

test('switch: OFF by default; postVoucher refuses while off; env TALLY_WRITE=off wins over the switch', async () => {
  assert.equal(await S.sendEnabled(), false);
  await assert.rejects(() => S.postVoucher({ host: 'http://example.test' } as never, voucher(), 1000, (async () => { throw new Error('must not call'); }) as never), /turned off/);
  const { writeJson } = await import('../src/ingest/objectStore.ts');
  await writeJson('tally/write-switch', { enabled: true });
  assert.equal(await S.sendEnabled(), true);
  process.env.TALLY_WRITE = 'off';
  assert.equal(await S.sendEnabled(), false);
  delete process.env.TALLY_WRITE;
  await writeJson('tally/write-switch', { enabled: false });
  assert.equal(S.isAdmin('Hargun@Heatronics.in'), true);
  assert.equal(S.isAdmin('someone@heatronics.in'), false);
});

test('read-only guard of every other Tally request still refuses imports', async () => {
  const { assertTallyReadOnly } = await import('../src/connectors/sources/tally.ts');
  assert.throws(() => assertTallyReadOnly(voucher()), /Blocked/);
});

test('every voucher the tools would send passes the create-only guard (expense samples, salary one-per-employee)', async () => {
  const { buildVouchers, sampleBills } = await import('../../client/src/data/expenseVouchers/model.ts');
  const { expenseSendItems, salarySendItems } = await import('../../client/src/data/tallySend/items.ts');
  const vs = buildVouchers(sampleBills()).map((v) => (v.status === 'review' || v.status === 'check' ? { ...v, status: 'ready' as const } : v));
  const items = expenseSendItems(vs);
  assert.ok(items.length > 3, 'some sample vouchers go');
  for (const i of items) assert.doesNotThrow(() => S.assertVoucherCreateOnly(i.xml), i.label);
  const M = await import('../../client/src/data/salaryVouchers/model.ts');
  const emps = [
    { id: 'e1', name: 'ASHA DEVI', code: '1', gross: 15000, basic: 15000, pf: 1800, esi: 113, tds: 0, pt: 0, advance: 0, other: 0, net: 13087, days: 30, dept: '' },
    { id: 'e2', name: 'RAVI KUMAR', code: '2', gross: 30000, basic: 25000, pf: 3000, esi: 0, tds: 0, pt: 0, advance: 0, other: 0, net: 27000, days: 30, dept: '' },
  ] as never;
  const s = { ...M.DEFAULT_SETTINGS, onePerEmployee: true, leaveOut: [] };
  const v = M.buildSalaryVoucher(emps, s, { ledgers: ['Asha Devi', 'Ravi Kumar'] });
  const si = salarySendItems(v, s, '2026-11', 'November 2026');
  assert.equal(si.length, 2);
  for (const i of si) { assert.doesNotThrow(() => S.assertVoucherCreateOnly(i.xml)); assert.equal(i.date, '2026-11-30'); }
});

test('a live read is the truth: a voucher the MIS sent before and someone deleted in Tally is sent again', async () => {
  const log = await S.runSend({ host: 'x' } as never, 'expense', '2026-11', [item({ key: 'a', ref: 'INV-DEL', amount: 500 })], 'x', {
    pull: async () => [], post: async () => ({ created: 1, altered: 0, deleted: 0, errors: 0, exceptions: 0, lastVchId: '1', messages: [] }),
    now: Date.now, lock: <T>(fn: () => Promise<T>) => fn(), save: async () => undefined,
    sent: async () => [tv({ reference: 'INV-DEL', lines: [{ ledger: 'Test Supplier', amount: 500 }] })],
  });
  assert.equal(log.items[0].status, 'created');
});

test('a send goes before background Tally reads: the flag is up while a send waits for the lock', async () => {
  const Y = await import('../src/connectors/tally/yield.ts');
  const { withTallyLock } = await import('../src/connectors/tally/snapshots.ts');
  let release!: () => void;
  const background = withTallyLock(() => new Promise<void>((r) => { release = r; }));
  let seen = false;
  const send = Y.asPriority(() => withTallyLock(async () => 'sent'));
  await new Promise((r) => setTimeout(r, 5));
  seen = Y.sendWaiting();
  release();
  await background;
  assert.equal(await send, 'sent');
  assert.equal(seen, true, 'background loops see a waiting send');
  assert.equal(Y.sendWaiting(), false);
});
