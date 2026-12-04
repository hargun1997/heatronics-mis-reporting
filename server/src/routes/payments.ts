// ----------------------------------------------------------------------------
// Bulk payments (ICICI) — records only, signed in (htxGate). The tool PREPARES upload files in the browser; nothing
// here calls a bank or moves money. Stored in the ingest objectStore:
//   payments/payees            the CIB payee list (parsed in the browser) — FULL account numbers, needed for the files
//   payments/batches-index     one summary line per saved batch
//   payments/batch-<id>        one batch (rows, debit account, date, who / when)
//   GET  /api/payments/payees            → PayeeList (full numbers go to the signed-in page only)
//   PUT  /api/payments/payees  {payees, fileName}
//   GET  /api/payments/batches           → {batches: summaries}
//   GET  /api/payments/batches/:id       → one batch
//   POST /api/payments/batches {…}       → saved batch
//   POST /api/payments/payees/add {payees: NewPayee[], from?}  → new payees kept as "Pending registration" (salary page, New payees tab)
//   POST /api/payments/payees/sent {ids}  → those pending payees marked "Sent to ICICI" (after the Bene_Reg file is downloaded)
// A CIB payee upload (PUT) keeps the pending payees whose account it does not hold yet (mergeUpload).
// Account numbers are never logged (errors carry only counts / field names).
// ----------------------------------------------------------------------------

import { Router, type Request } from 'express';
import { readJson, updateJson, writeJson } from '../ingest/objectStore.js';

const PAYEES_KEY = 'payments/payees';
const INDEX_KEY = 'payments/batches-index';
const batchKey = (id: string) => `payments/batch-${id}`;

export const MAX_PAYEES = 5000;
export const MAX_BATCH_ROWS = 1000;
const MODES = new Set(['FT', 'NEFT', 'RTGS', 'IMPS']);
const ACC = /^\d{6,20}$/;
const PAYEE_ACC = /^[A-Z0-9]{6,20}$/; // some banks' accounts hold letters
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ID = /^PB\d{6}[A-Z0-9]{4}$/;

export interface StoredPayee {
  id: string; name: string; shortName: string; bankType: string; account: string; ifsc: string | null; status: string; activatedAt: string;
  /** Only on payees added here (not yet in a CIB export): for the Bene_Reg file. */
  email?: string; mobile?: string; addedAt?: string; addedBy?: string; from?: string; sentAt?: string;
}
export const PENDING = 'Pending registration';
export const SENT = 'Sent to ICICI';
export const isPendingPayee = (p: Pick<StoredPayee, 'status'>) => p.status === PENDING || p.status === SENT;
export interface StoredPayeeList { payees: StoredPayee[]; savedAt: string; fileName: string; by?: string; byVerified?: boolean }
export interface StoredBatchRow { payeeId: string; name: string; account: string; ifsc: string | null; amountPaise: number; mode: string; remark: string }
export interface StoredBatch {
  id: string; createdAt: string; by: string; byVerified: boolean; debitAccount: string; date: string;
  formatId: string; rows: StoredBatchRow[]; count: number; totalPaise: number; note?: string;
}
export type BatchSummary = Omit<StoredBatch, 'rows' | 'debitAccount'> & { debitLast4: string };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Check + clean a payee list from the page. Throws a message without any account number in it. */
export function cleanPayees(body: unknown): { payees: StoredPayee[]; fileName: string } {
  const b = (body ?? {}) as { payees?: unknown; fileName?: unknown };
  if (!Array.isArray(b.payees)) throw new Error('payees must be a list');
  if (b.payees.length > MAX_PAYEES) throw new Error(`At most ${MAX_PAYEES} payees`);
  let bad = 0;
  const payees: StoredPayee[] = [];
  for (const raw of b.payees as Record<string, unknown>[]) {
    const account = str(raw?.account, 20).toUpperCase();
    const name = str(raw?.name, 120);
    const ifscRaw = str(raw?.ifsc, 11).toUpperCase();
    if (!name || !PAYEE_ACC.test(account)) { bad++; continue; }
    payees.push({
      id: str(raw.id, 60) || `${account}|${ifscRaw}`,
      name,
      shortName: str(raw.shortName, 60),
      bankType: str(raw.bankType, 40),
      account,
      ifsc: IFSC.test(ifscRaw) ? ifscRaw : null,
      status: str(raw.status, 30) || 'Unknown',
      activatedAt: str(raw.activatedAt, 40),
    });
  }
  if (bad) throw new Error(`${bad} payee(s) have no name or a bad account number`);
  return { payees, fileName: str(b.fileName, 120) };
}

/** Check + clean a batch against the saved payees (the stored rows copy name / account / IFSC from the saved list). */
export function cleanBatch(body: unknown, saved: StoredPayee[], who: { by: string; byVerified: boolean }, now = new Date()): StoredBatch {
  const b = (body ?? {}) as Record<string, unknown>;
  const id = str(b.id, 20);
  if (!ID.test(id)) throw new Error('Bad batch id');
  const debitAccount = str(b.debitAccount, 20);
  if (!ACC.test(debitAccount)) throw new Error('Debit account must be 6–20 digits');
  const date = str(b.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Bad payment date');
  if (!Array.isArray(b.rows) || !b.rows.length) throw new Error('No rows');
  if (b.rows.length > MAX_BATCH_ROWS) throw new Error(`At most ${MAX_BATCH_ROWS} rows`);
  const byId = new Map(saved.map((p) => [p.id, p]));
  const rows: StoredBatchRow[] = (b.rows as Record<string, unknown>[]).map((r, i) => {
    const p = byId.get(str(r?.payeeId, 60));
    if (!p) throw new Error(`Row ${i + 1}: payee not in the saved list`);
    const amountPaise = Number(r.amountPaise);
    if (!Number.isInteger(amountPaise) || amountPaise <= 0 || amountPaise > 1e11) throw new Error(`Row ${i + 1}: bad amount`);
    const mode = str(r.mode, 4);
    if (!MODES.has(mode)) throw new Error(`Row ${i + 1}: bad mode`);
    return { payeeId: p.id, name: p.name, account: p.account, ifsc: p.ifsc, amountPaise, mode, remark: str(r.remark, 60) };
  });
  return {
    id, createdAt: now.toISOString(), ...who, debitAccount, date, formatId: str(b.formatId, 40), rows,
    count: rows.length, totalPaise: rows.reduce((a, r) => a + r.amountPaise, 0), note: str(b.note, 200) || undefined,
  };
}

const MOBILE = /^[6-9]\d{9}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NICK = /^[A-Za-z0-9 ]{1,20}$/;
const nickOf = (name: string) => name.replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20).trim();

/** New payees typed on a page → added to the saved list as "Pending registration". A payee whose account the list
 *  already holds is not added again (counted in `already`). Throws a message without any account number. */
export function addPayees(saved: StoredPayee[], body: unknown, who: { by: string }, now = new Date()): { payees: StoredPayee[]; added: StoredPayee[]; already: number } {
  const b = (body ?? {}) as { payees?: unknown; from?: unknown };
  if (!Array.isArray(b.payees) || !b.payees.length) throw new Error('No payees');
  if (b.payees.length > 500) throw new Error('At most 500 payees at a time');
  const from = str(b.from, 40);
  const have = new Set(saved.map((p) => p.account));
  const added: StoredPayee[] = [];
  let already = 0;
  (b.payees as Record<string, unknown>[]).forEach((raw, i) => {
    const name = str(raw?.name, 70);
    const account = str(raw?.account, 20).replace(/[\s-]/g, '');
    const ifsc = str(raw?.ifsc, 11).replace(/\s/g, '').toUpperCase();
    const nick = str(raw?.nick, 20) || nickOf(name);
    const email = str(raw?.email, 120);
    const mobile = str(raw?.mobile, 14).replace(/[\s-]/g, '').replace(/^(\+91|91)(?=\d{10}$)/, '');
    if (!name) throw new Error(`Row ${i + 1}: name is missing`);
    if (!ACC.test(account)) throw new Error(`Row ${i + 1}: account no must be 6–20 digits`);
    if (!IFSC.test(ifsc)) throw new Error(`Row ${i + 1}: IFSC looks wrong`);
    if (!NICK.test(nick)) throw new Error(`Row ${i + 1}: nick name: letters and numbers only, up to 20`);
    if (email && !EMAIL.test(email)) throw new Error(`Row ${i + 1}: email looks wrong`);
    if (mobile && !MOBILE.test(mobile)) throw new Error(`Row ${i + 1}: mobile must be 10 digits`);
    if (have.has(account)) { already++; return; }
    have.add(account);
    added.push({
      id: `new|${account}|${ifsc}`, name, shortName: nick, bankType: ifsc.startsWith('ICIC') ? 'ICICI Bank' : 'Other Bank', account, ifsc,
      status: PENDING, activatedAt: '', ...(email ? { email } : {}), ...(mobile ? { mobile } : {}),
      addedAt: now.toISOString(), addedBy: who.by, ...(from ? { from } : {}),
    });
  });
  return { payees: [...saved, ...added], added, already };
}

/** A fresh CIB payee list replaces the saved one, but keeps the pending payees CIB does not hold yet. */
export function mergeUpload(old: StoredPayee[], fresh: StoredPayee[]): StoredPayee[] {
  const inCib = new Set(fresh.map((p) => p.account));
  return [...fresh, ...old.filter((p) => isPendingPayee(p) && !inCib.has(p.account))];
}

/** Pending payees in the Bene_Reg file just downloaded → "Sent to ICICI". */
export function markSent(saved: StoredPayee[], ids: unknown, now = new Date()): { payees: StoredPayee[]; marked: number } {
  const want = new Set(Array.isArray(ids) ? ids.map((x) => str(x, 60)) : []);
  let marked = 0;
  const payees = saved.map((p) => {
    if (!want.has(p.id) || p.status !== PENDING) return p;
    marked++;
    return { ...p, status: SENT, sentAt: now.toISOString() };
  });
  return { payees, marked };
}

export const summarise = ({ rows: _r, debitAccount, ...rest }: StoredBatch): BatchSummary => ({ ...rest, debitLast4: debitAccount.slice(-4) });

function who(req: Request): { by: string; byVerified: boolean } {
  const email = (req as unknown as { htxUser?: string }).htxUser;
  if (email) return { by: email, byVerified: true };
  return { by: str((req.body as Record<string, unknown> | undefined)?.by, 60) || 'unknown', byVerified: false };
}

const fail = (res: import('express').Response, e: unknown, code = 400) =>
  res.status(code).json({ error: e instanceof Error ? e.message : 'Error.' });

const router = Router();
const readPayees = () => readJson<StoredPayeeList | null>(PAYEES_KEY, null);

router.get('/payees', async (_req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json((await readPayees()) ?? { payees: [], savedAt: '', fileName: '' });
  } catch (e) { fail(res, e, 500); }
});

router.put('/payees', async (req, res) => {
  let clean: ReturnType<typeof cleanPayees>;
  try { clean = cleanPayees(req.body); } catch (e) { return fail(res, e); }
  try {
    const w = who(req);
    const doc = await updateJson<StoredPayeeList | null>(PAYEES_KEY, null, (cur) => ({
      payees: mergeUpload(cur?.payees ?? [], clean.payees), fileName: clean.fileName, savedAt: new Date().toISOString(), by: w.by, byVerified: w.byVerified,
    }));
    res.set('Cache-Control', 'no-store');
    res.json(doc);
  } catch (e) { fail(res, e, 500); }
});

router.post('/payees/add', async (req, res) => {
  try {
    const w = who(req);
    let out: ReturnType<typeof addPayees> | null = null;
    let bad: unknown = null;
    const doc = await updateJson<StoredPayeeList | null>(PAYEES_KEY, null, (cur) => {
      try { out = addPayees(cur?.payees ?? [], req.body, w); } catch (e) { bad = e; return cur; }
      return { payees: out.payees, fileName: cur?.fileName ?? '', savedAt: cur?.savedAt ?? '', by: cur?.by, byVerified: cur?.byVerified };
    });
    if (bad || !out) return fail(res, bad);
    const r = out as ReturnType<typeof addPayees>;
    res.set('Cache-Control', 'no-store');
    res.json({ list: doc, added: r.added.length, already: r.already });
  } catch (e) { fail(res, e, 500); }
});

router.post('/payees/sent', async (req, res) => {
  try {
    let marked = 0;
    const doc = await updateJson<StoredPayeeList | null>(PAYEES_KEY, null, (cur) => {
      if (!cur) return cur;
      const r = markSent(cur.payees, (req.body as { ids?: unknown } | undefined)?.ids);
      marked = r.marked;
      return { ...cur, payees: r.payees };
    });
    res.set('Cache-Control', 'no-store');
    res.json({ list: doc, marked });
  } catch (e) { fail(res, e, 500); }
});

router.get('/batches', async (_req, res) => {
  try { res.json({ batches: await readJson<BatchSummary[]>(INDEX_KEY, []) }); } catch (e) { fail(res, e, 500); }
});

router.get('/batches/:id', async (req, res) => {
  if (!ID.test(req.params.id)) return fail(res, new Error('Bad batch id'));
  try {
    const b = await readJson<StoredBatch | null>(batchKey(req.params.id), null);
    if (!b) return res.status(404).json({ error: 'No such batch' });
    res.set('Cache-Control', 'no-store');
    res.json(b);
  } catch (e) { fail(res, e, 500); }
});

router.post('/batches', async (req, res) => {
  try {
    const saved = (await readPayees())?.payees ?? [];
    let batch: StoredBatch;
    try { batch = cleanBatch(req.body, saved, who(req)); } catch (e) { return fail(res, e); }
    await writeJson(batchKey(batch.id), batch);
    const index = (await readJson<BatchSummary[]>(INDEX_KEY, [])).filter((x) => x.id !== batch.id);
    await writeJson(INDEX_KEY, [summarise(batch), ...index].slice(0, 500));
    res.json(summarise(batch));
  } catch (e) { fail(res, e, 500); }
});

export default router;
