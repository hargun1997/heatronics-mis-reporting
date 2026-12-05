// HRMS (Employees page /hr, founder 5 Dec 2026). Login only (htxGate). People data (names, PAN, bank accounts, document scans)
// stays in the object store only: never in the repo, logs or the MCP. Aadhaar: only the last 4 digits are stored as data;
// the card itself is a document.
//   GET    /people                    employees + settings
//   PUT    /people/:id                add or change one employee (whole record)
//   POST   /people/bulk               add or change many people (Upload people)
//   DELETE /people/:id                remove a record made by mistake (only while Joining, with no documents)
//   GET/PUT /attendance/:month        marks + minutes for a month (store hrms/attendance-<YYYY-MM>)
//   GET    /advances                  every advance; PUT /advances/:id add or change one; DELETE /advances/:id
//   GET/PUT /pay/:month               hand adjustments (arrear, other deduction) + lock of a month's salary
//   PUT    /pay/:month/cash           off-roll cash paid (rounding carries to next month)
//   PUT    /settings                  holidays, letter signatory, pay rules
//   POST   /docs/:empId               keep a document scan; GET /docs/:empId/:docId download; DELETE /docs/:empId/:docId
//   POST   /to-salary-vouchers/:month put the on-roll salary into the Salary vouchers tool for that month
//   GET    /log                       last changes (who, what, when)
import { Router, type Request, type Response } from 'express';
import { readJson, updateJson, writeJson } from '../ingest/objectStore.js';

const router = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    console.error('hrms route error:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error.' });
  });
};
const who = (req: Request) => (req as Request & { htxUser?: string }).htxUser;
const MONTH = /^\d{4}-\d{2}$/;
const ID = /^[a-z0-9-]{4,80}$/;

type Rec = Record<string, unknown> & { id: string; updatedAt?: string; docs?: DocRef[]; status?: string; name?: string };
interface DocRef { id: string; kind: string; name: string; at: string; by?: string; mime?: string; size?: number }
interface PeopleDoc { employees: Rec[]; settings: Record<string, unknown>; savedAt?: string }
const EMPTY_PEOPLE: PeopleDoc = { employees: [], settings: {} };

async function log(req: Request, what: string) {
  const entry = { at: new Date().toISOString(), by: who(req), what: what.slice(0, 200) };
  await updateJson<{ entries: typeof entry[] }>('hrms/log', { entries: [] }, (cur) => ({ entries: [entry, ...(cur.entries ?? [])].slice(0, 500) })).catch(() => undefined);
}

/** Keep only the last 4 digits of an Aadhaar number, whatever was typed. */
export function cleanEmployee(b: Record<string, unknown>): Rec | string {
  if (typeof b.id !== 'string' || !ID.test(b.id)) return 'Bad employee id.';
  if (typeof b.name !== 'string') return 'The name is needed.';
  if (JSON.stringify(b).length > 60_000) return 'The record is too large.';
  const digits = String(b.aadhaarLast4 ?? '').replace(/\D/g, '');
  const out: Rec = { ...b, id: b.id, aadhaarLast4: digits.slice(-4) };
  delete (out as Record<string, unknown>).aadhaar;
  return out;
}

router.get('/people', h(async (_req, res) => {
  res.json({ ...EMPTY_PEOPLE, ...(await readJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE)) });
}));

router.put('/people/:id', h(async (req, res) => {
  const id = String(req.params.id);
  const rec = cleanEmployee({ ...(req.body ?? {}), id });
  if (typeof rec === 'string') return res.status(400).json({ error: rec });
  const updatedAt = new Date().toISOString();
  let isNew = false;
  const doc = await updateJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE, (cur) => {
    const list = cur.employees ?? [];
    const old = list.find((e) => e.id === id);
    isNew = !old;
    // Documents are owned by the server (upload / delete routes): a save never drops or adds them.
    const next: Rec = { ...rec, docs: old?.docs ?? [], updatedAt, updatedBy: who(req) };
    if (list.length >= 5000 && !old) throw new Error('Too many employees.');
    return { ...EMPTY_PEOPLE, ...cur, employees: old ? list.map((e) => (e.id === id ? next : e)) : [...list, next], savedAt: updatedAt };
  });
  await log(req, `${isNew ? 'Added' : 'Changed'} ${rec.name || id}`);
  res.json({ updatedAt, employee: doc.employees.find((e) => e.id === id) });
}));

// Many people at once (Upload people: the template or Jitin's salary sheet). Same rules as PUT /people/:id: documents stay
// as the server holds them; at most 2,000 rows a call.
router.post('/people/bulk', h(async (req, res) => {
  const list = (req.body ?? {}).employees;
  if (!Array.isArray(list) || !list.length) return res.status(400).json({ error: 'No people in the file.' });
  if (list.length > 2000) return res.status(413).json({ error: 'More than 2,000 people. Split the file.' });
  const recs: Rec[] = [];
  for (const b of list) {
    const r = cleanEmployee(b && typeof b === 'object' ? b as Record<string, unknown> : {});
    if (typeof r === 'string') return res.status(400).json({ error: `${String((b as Record<string, unknown>)?.name ?? 'A row')}: ${r}` });
    recs.push(r);
  }
  const updatedAt = new Date().toISOString();
  let added = 0, changed = 0;
  await updateJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE, (cur) => {
    const byId = new Map((cur.employees ?? []).map((e) => [e.id, e]));
    added = 0; changed = 0;
    for (const r of recs) {
      const old = byId.get(r.id);
      if (old) changed++; else added++;
      byId.set(r.id, { ...r, docs: old?.docs ?? [], updatedAt, updatedBy: who(req) });
    }
    if (byId.size > 5000) throw new Error('Too many employees.');
    return { ...EMPTY_PEOPLE, ...cur, employees: [...byId.values()], savedAt: updatedAt };
  });
  await log(req, `Upload: ${added} added, ${changed} changed`);
  res.json({ added, changed, updatedAt });
}));

router.delete('/people/:id', h(async (req, res) => {
  const id = String(req.params.id);
  let refused = '', name = '';
  await updateJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE, (cur) => {
    const e = (cur.employees ?? []).find((x) => x.id === id);
    if (!e) { refused = 'Not found.'; return cur; }
    if (e.status !== 'joining' || (e.docs ?? []).length) { refused = 'Only a Joining record with no documents can be removed. Use Exit for a person who worked here.'; return cur; }
    name = String(e.name ?? id);
    return { ...cur, employees: cur.employees.filter((x) => x.id !== id) };
  });
  if (refused) return res.status(409).json({ error: refused });
  await log(req, `Removed the record of ${name}`);
  res.json({ ok: true });
}));

router.put('/settings', h(async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (JSON.stringify(b).length > 20_000) return res.status(413).json({ error: 'Settings too large.' });
  await updateJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE, (cur) => ({ ...EMPTY_PEOPLE, ...cur, settings: { ...b, savedAt: new Date().toISOString(), savedBy: who(req) } }));
  await log(req, 'Changed the settings');
  res.json({ ok: true });
}));

// ---------- Attendance ----------
router.get('/attendance/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  res.json(await readJson(`hrms/attendance-${month}`, { month, marks: {}, minutes: {} }));
}));

const CODE = new Set(['P', 'A', 'HD', 'WO', 'HO', 'CL', 'EL', 'LWP', '']);
router.put('/attendance/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { marks?: Record<string, unknown>; minutes?: Record<string, unknown> };
  if (!b.marks || typeof b.marks !== 'object') return res.status(400).json({ error: 'marks is needed.' });
  const marks: Record<string, string[]> = {}, minutes: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(b.marks).slice(0, 5000)) {
    if (!ID.test(k) || !Array.isArray(v)) continue;
    marks[k] = v.slice(0, 31).map((c) => (CODE.has(String(c)) ? String(c) : ''));
  }
  for (const [k, v] of Object.entries(b.minutes ?? {}).slice(0, 5000)) {
    if (!ID.test(k) || !Array.isArray(v)) continue;
    minutes[k] = v.slice(0, 31).map((m) => Math.max(-1440, Math.min(1440, Math.round(Number(m) || 0))));
  }
  const pay = await readJson<{ locked?: boolean }>(`hrms/pay-${month}`, {});
  if (pay.locked) return res.status(409).json({ error: 'The salary of this month is locked. Unlock it first.' });
  const savedAt = new Date().toISOString();
  await writeJson(`hrms/attendance-${month}`, { month, marks, minutes, savedAt, savedBy: who(req) });
  res.json({ savedAt });
}));

// ---------- Advances ----------
interface AdvDoc { advances: (Record<string, unknown> & { id: string })[] }
router.get('/advances', h(async (_req, res) => { res.json(await readJson<AdvDoc>('hrms/advances', { advances: [] })); }));
router.put('/advances/:id', h(async (req, res) => {
  const id = String(req.params.id);
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (!ID.test(id) || typeof b.empId !== 'string' || !ID.test(b.empId)) return res.status(400).json({ error: 'Bad advance.' });
  const amount = Number(b.amount);
  if (!(amount > 0) || amount > 10_000_000) return res.status(400).json({ error: 'Write the amount.' });
  if (typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) return res.status(400).json({ error: 'Write the date.' });
  const rec = { ...b, id, amount, perMonth: Math.max(0, Number(b.perMonth) || 0), updatedAt: new Date().toISOString(), by: who(req) };
  await updateJson<AdvDoc>('hrms/advances', { advances: [] }, (cur) => {
    const list = cur.advances ?? [];
    return { advances: list.some((a) => a.id === id) ? list.map((a) => (a.id === id ? rec : a)) : [...list, rec].slice(-10000) };
  });
  await log(req, `Advance ₹${amount} (${String(b.paidBy ?? '')})`);
  res.json({ ok: true });
}));
router.delete('/advances/:id', h(async (req, res) => {
  const id = String(req.params.id);
  await updateJson<AdvDoc>('hrms/advances', { advances: [] }, (cur) => ({ advances: (cur.advances ?? []).filter((a) => a.id !== id) }));
  await log(req, 'Deleted an advance');
  res.json({ ok: true });
}));

// ---------- Pay month (adjustments + lock) ----------
interface PayDoc { month: string; adjust: Record<string, unknown>; locked: boolean; lockedAt?: string; lockedBy?: string; sentToVouchers?: { at: string; by?: string; people: number }; cash?: Record<string, unknown> | null }
router.get('/pay/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  res.json(await readJson<PayDoc>(`hrms/pay-${month}`, { month, adjust: {}, locked: false }));
}));
router.put('/pay/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { adjust?: Record<string, unknown>; locked?: boolean };
  if (JSON.stringify(b).length > 200_000) return res.status(413).json({ error: 'Too large.' });
  const adjust: Record<string, { arrear: number; otherDed: number; note: string }> = {};
  for (const [k, v] of Object.entries(b.adjust ?? {})) {
    if (!ID.test(k) || !v || typeof v !== 'object') continue;
    const x = v as Record<string, unknown>;
    adjust[k] = { arrear: Math.round(Number(x.arrear) || 0), otherDed: Math.round(Number(x.otherDed) || 0), note: String(x.note ?? '').slice(0, 200) };
  }
  const now = new Date().toISOString();
  const doc = await updateJson<PayDoc>(`hrms/pay-${month}`, { month, adjust: {}, locked: false }, (cur) => {
    if (cur.locked && b.locked !== false) throw Object.assign(new Error('The month is locked. Unlock it first.'), { status: 409 });
    return { ...cur, month, adjust: b.adjust ? adjust : cur.adjust ?? {}, locked: !!b.locked, ...(b.locked && !cur.locked ? { lockedAt: now, lockedBy: who(req) } : {}) };
  }).catch((e: Error & { status?: number }) => { if (e.status === 409) return null; throw e; });
  if (!doc) return res.status(409).json({ error: 'The month is locked. Unlock it first.' });
  if (typeof b.locked === 'boolean') await log(req, `${b.locked ? 'Locked' : 'Unlocked'} the salary of ${month}`);
  res.json(doc);
}));

// Off-roll cash paid for a month (Salary → Pay off-roll in cash → Mark cash paid). Its per-person rounding carries to next month.
// Body {cash: {withdrawnOn, paidOn, bank, total, rows: [{empId, net, pay, carry}]}} or {cash: null} to clear. Needs the month locked.
router.put('/pay/:month/cash', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = ((req.body ?? {}) as { cash?: Record<string, unknown> | null }).cash;
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  let cash: Record<string, unknown> | null = null;
  if (b) {
    if (typeof b.withdrawnOn !== 'string' || !DAY.test(b.withdrawnOn) || typeof b.paidOn !== 'string' || !DAY.test(b.paidOn)) return res.status(400).json({ error: 'Write the withdrawal and pay dates.' });
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 3000).map((r) => {
      const x = (r ?? {}) as Record<string, unknown>;
      return { empId: String(x.empId ?? ''), net: Math.round(Number(x.net) || 0), pay: Math.round(Number(x.pay) || 0), carry: Math.round(Number(x.carry) || 0) };
    }).filter((r) => ID.test(r.empId) && Math.abs(r.carry) <= 10) : [];
    if (!rows.length) return res.status(400).json({ error: 'No cash rows.' });
    cash = { withdrawnOn: b.withdrawnOn, paidOn: b.paidOn, bank: String(b.bank ?? '').slice(0, 120), total: rows.reduce((s, r) => s + r.pay, 0), rows, at: new Date().toISOString(), by: who(req) };
  }
  let refused = '';
  const doc = await updateJson<PayDoc>(`hrms/pay-${month}`, { month, adjust: {}, locked: false }, (cur) => {
    if (cash && !cur.locked) { refused = 'Lock the salary of this month first.'; return cur; }
    return { ...cur, month, cash };
  });
  if (refused) return res.status(409).json({ error: refused });
  await log(req, cash ? `Cash paid for ${month}: ₹${cash.total as number}` : `Cleared the cash paid for ${month}`);
  res.json(doc);
}));

// ---------- Documents ----------
const KINDS = new Set(['application', 'photo', 'aadhaar', 'pan', 'bank', 'address', 'education', 'prev-relieving', 'prev-payslips', 'resume', 'offer-signed',
  'appointment-signed', 'joining-report', 'pf-form-11', 'pf-form-2', 'esic-form-1', 'gratuity-form-f', 'nomination', 'resignation', 'no-dues', 'fnf-receipt',
  'relieving', 'experience', 'other']);
router.post('/docs/:empId', h(async (req, res) => {
  const empId = String(req.params.empId);
  const b = (req.body ?? {}) as { kind?: unknown; name?: unknown; mime?: unknown; data?: unknown };
  if (!ID.test(empId)) return res.status(400).json({ error: 'Bad employee id.' });
  if (typeof b.kind !== 'string' || !KINDS.has(b.kind)) return res.status(400).json({ error: 'Pick the document type.' });
  if (typeof b.name !== 'string' || typeof b.data !== 'string' || !b.data) return res.status(400).json({ error: 'Send the file name and data.' });
  if (b.data.length > 14 * 1024 * 1024) return res.status(413).json({ error: 'The file is too large (10 MB at most).' });
  const ref: DocRef = {
    id: `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, kind: b.kind, name: b.name.slice(0, 160), at: new Date().toISOString(), by: who(req),
    mime: typeof b.mime === 'string' ? b.mime.slice(0, 80) : '', size: Math.round(b.data.length * 0.75),
  };
  let found = false, name = '';
  await updateJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE, (cur) => ({
    ...cur, employees: (cur.employees ?? []).map((e) => { if (e.id !== empId) return e; found = true; name = String(e.name ?? ''); return { ...e, docs: [...(e.docs ?? []), ref] }; }),
  }));
  if (!found) return res.status(404).json({ error: 'Save the employee first.' });
  await writeJson(`hrms/files/${empId}/${ref.id}`, { ...ref, data: b.data });
  await log(req, `Document "${ref.kind}" for ${name}`);
  res.json(ref);
}));
router.get('/docs/:empId/:docId', h(async (req, res) => {
  const empId = String(req.params.empId), docId = String(req.params.docId);
  if (!ID.test(empId) || !ID.test(docId)) return res.status(400).json({ error: 'Bad document address.' });
  const f = await readJson<(DocRef & { data: string }) | null>(`hrms/files/${empId}/${docId}`, null);
  if (!f) return res.status(404).json({ error: 'The document is not stored.' });
  res.json(f);
}));
router.delete('/docs/:empId/:docId', h(async (req, res) => {
  const empId = String(req.params.empId), docId = String(req.params.docId);
  if (!ID.test(empId) || !ID.test(docId)) return res.status(400).json({ error: 'Bad document address.' });
  // The file stays in the store (nothing is lost); only the link on the employee goes.
  await updateJson<PeopleDoc>('hrms/people', EMPTY_PEOPLE, (cur) => ({
    ...cur, employees: (cur.employees ?? []).map((e) => (e.id === empId ? { ...e, docs: (e.docs ?? []).filter((d) => d.id !== docId) } : e)),
  }));
  await log(req, 'Removed a document link');
  res.json({ ok: true });
}));

// ---------- Hand-off to Salary vouchers ----------
interface SalaryMonthDoc { month: string; employees?: unknown[]; approved?: boolean; exportedIn?: unknown; [k: string]: unknown }
router.post('/to-salary-vouchers/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { employees?: unknown };
  if (!Array.isArray(b.employees) || !b.employees.length || b.employees.length > 3000) return res.status(400).json({ error: 'No on-roll salary rows.' });
  let refused = '';
  const savedAt = new Date().toISOString();
  await updateJson<SalaryMonthDoc>(`salary-vouchers/${month}`, { month, employees: [] }, (cur) => {
    if (cur.approved || cur.exportedIn) { refused = 'The salary voucher of this month is already approved or in an XML. Remove the approval in Salary vouchers first.'; return cur; }
    return { files: [], exports: [], advances: [], leave: {}, settings: null, ...cur, month, employees: b.employees as unknown[], approved: false, savedAt, savedBy: who(req) };
  });
  if (refused) return res.status(409).json({ error: refused });
  await updateJson<PayDoc>(`hrms/pay-${month}`, { month, adjust: {}, locked: false }, (cur) => ({ ...cur, sentToVouchers: { at: savedAt, by: who(req), people: (b.employees as unknown[]).length } }));
  await log(req, `Sent the ${month} on-roll salary to Salary vouchers`);
  res.json({ savedAt });
}));

router.get('/log', h(async (_req, res) => { res.json(await readJson('hrms/log', { entries: [] })); }));

export default router;
