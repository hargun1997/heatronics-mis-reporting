// Salary vouchers (/accounts/salary-vouchers, founder 4 Dec 2026). Login only (htxGate).
//   GET  /context              ledger names + the ledgers past salary Journals used (stored Day Books, 12 months)
//   GET  /month/:month         saved work: employees, choices, settings, approval, files, past XML files
//   PUT  /month/:month         save it (store salary-vouchers/<YYYY-MM>); files and export history are kept as they are
//   PUT  /settings             ledgers + leave-out list for next months (store salary-vouchers/settings)
//   POST /file/:month          keep an uploaded sheet; GET /file/:month/:id downloads it again
//   POST /export/:month        keep a downloaded XML + its guide; GET /export/:month/:id downloads it again
// READ ONLY on Tally. Salary sheets name people and pay: they stay in the object store only, never in the repo or logs.
import { Router, type Request, type Response } from 'express';
import { latestMonths, readMasters, readVouchers } from '../connectors/tally/bookStore.js';
import { readJson, updateJson, writeJson } from '../ingest/objectStore.js';
import { salaryLedgerPicks } from '../services/salaryVouchers.js';
import { voucherTypes } from '../services/expenseVouchers.js';

const router = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    console.error('salary-vouchers route error:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error.' });
  });
};
const who = (req: Request) => (req as Request & { htxUser?: string }).htxUser;
const MONTH = /^\d{4}-\d{2}$/;
const SAFE = /^[a-z0-9-]{4,80}$/;

router.get('/context', h(async (_req, res) => {
  const periods = await latestMonths(12).catch(() => [] as string[]);
  const [masters, v, settings] = await Promise.all([
    readMasters().catch(() => null),
    readVouchers(periods).catch(() => ({ vouchers: [], periods: [] as string[] })),
    readJson<Record<string, unknown> | null>('salary-vouchers/settings', null).catch(() => null),
  ]);
  res.json({
    ledgers: (masters?.ledgers ?? []).map((l) => l.name),
    picks: salaryLedgerPicks(v.vouchers, masters),
    voucherTypes: voucherTypes(v.vouchers),
    settings,
    periods: v.periods.length ? [v.periods[v.periods.length - 1], v.periods[0]].sort() : [],
  });
}));

interface FileRef { id: string; name: string; kind: 'salary' | 'advances'; at: string; by?: string; rows: number }
interface ExportRef { id: string; at: string; by?: string; employees: number; gross: number; net: number }
interface MonthDoc {
  month: string; savedAt: string; savedBy?: string;
  employees: unknown[]; advances: unknown[]; leave: Record<string, boolean>; settings: Record<string, unknown> | null;
  approved: boolean; exportedIn?: { id: string; at: string } | null; files: FileRef[]; exports: ExportRef[];
  /** Employee id → saved ICICI payee id (chosen on the Pay step). */
  payLinks?: Record<string, string>;
  /** The salary payment files made on the Pay step (bulk payment batch ids). */
  payBatches?: { id: string; at: string; count: number; totalPaise: number }[];
}
const cleanLinks = (v: unknown): Record<string, string> => {
  if (!v || typeof v !== 'object') return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 3000)
    .filter(([k, x]) => typeof x === 'string' && k.length <= 80 && x.length <= 60).map(([k, x]) => [k, x as string]));
};
const EMPTY = (month: string): MonthDoc => ({ month, savedAt: '', employees: [], advances: [], leave: {}, settings: null, approved: false, exportedIn: null, files: [], exports: [] });

router.get('/month/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  res.json({ ...EMPTY(month), ...(await readJson<MonthDoc>(`salary-vouchers/${month}`, EMPTY(month))) });
}));

router.put('/month/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as Partial<MonthDoc>;
  if (!Array.isArray(b.employees)) return res.status(400).json({ error: 'employees is needed.' });
  if (b.employees.length > 3000) return res.status(413).json({ error: 'Too many employees.' });
  const savedAt = new Date().toISOString();
  await updateJson<MonthDoc>(`salary-vouchers/${month}`, EMPTY(month), (cur) => ({
    ...EMPTY(month), ...cur, month, savedAt, savedBy: who(req),
    employees: b.employees as unknown[], advances: Array.isArray(b.advances) ? b.advances : [],
    leave: typeof b.leave === 'object' && b.leave ? b.leave : {}, settings: typeof b.settings === 'object' ? b.settings ?? null : null,
    approved: b.approved === true, exportedIn: b.exportedIn ?? null,
    ...(b.payLinks !== undefined ? { payLinks: cleanLinks(b.payLinks) } : {}),
  }));
  res.json({ savedAt });
}));

// A salary payment file was made on the Pay step: kept on the month (the batch itself lives in payments/batch-<id>).
router.post('/pay-batch/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { id?: unknown; count?: unknown; totalPaise?: unknown };
  const id = typeof b.id === 'string' && /^PB\d{6}[A-Z0-9]{4}$/.test(b.id) ? b.id : '';
  if (!id) return res.status(400).json({ error: 'Bad batch id.' });
  const ref = { id, at: new Date().toISOString(), count: Number(b.count) || 0, totalPaise: Number(b.totalPaise) || 0 };
  await updateJson<MonthDoc>(`salary-vouchers/${month}`, EMPTY(month), (cur) => ({ ...EMPTY(month), ...cur, payBatches: [...(cur.payBatches ?? []), ref].slice(-20) }));
  res.json(ref);
}));

router.put('/settings', h(async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (JSON.stringify(b).length > 50_000) return res.status(413).json({ error: 'Settings too large.' });
  await writeJson('salary-vouchers/settings', { ...b, savedAt: new Date().toISOString(), savedBy: who(req) });
  res.json({ ok: true });
}));

router.post('/file/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { name?: unknown; mime?: unknown; data?: unknown; kind?: unknown; rows?: unknown };
  if (typeof b.name !== 'string' || typeof b.data !== 'string' || !b.data) return res.status(400).json({ error: 'Send the file name and data.' });
  if (b.data.length > 20 * 1024 * 1024) return res.status(413).json({ error: 'The file is too large.' });
  const ref: FileRef = {
    id: `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: b.name.slice(0, 160),
    kind: b.kind === 'advances' ? 'advances' : 'salary', at: new Date().toISOString(), by: who(req), rows: Number(b.rows) || 0,
  };
  await writeJson(`salary-vouchers/files/${month}/${ref.id}`, { ...ref, mime: typeof b.mime === 'string' ? b.mime : '', data: b.data });
  await updateJson<MonthDoc>(`salary-vouchers/${month}`, EMPTY(month), (cur) => ({ ...EMPTY(month), ...cur, files: [...(cur.files ?? []), ref] }));
  res.json(ref);
}));

router.get('/file/:month/:id', h(async (req, res) => {
  const month = String(req.params.month), id = String(req.params.id);
  if (!MONTH.test(month) || !SAFE.test(id)) return res.status(400).json({ error: 'Bad file address.' });
  const f = await readJson<{ name: string; mime: string; data: string } | null>(`salary-vouchers/files/${month}/${id}`, null);
  if (!f) return res.status(404).json({ error: 'The file is not stored.' });
  res.json(f);
}));

router.post('/export/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { xml?: unknown; guide?: unknown; employees?: unknown; gross?: unknown; net?: unknown };
  if (typeof b.xml !== 'string' || !b.xml.startsWith('<?xml') || b.xml.length > 4_000_000) return res.status(400).json({ error: 'Send the XML file text.' });
  const ref: ExportRef = {
    id: `x-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), by: who(req),
    employees: Number(b.employees) || 0, gross: Number(b.gross) || 0, net: Number(b.net) || 0,
  };
  await writeJson(`salary-vouchers/exports/${month}/${ref.id}`, { ...ref, xml: b.xml, guide: Array.isArray(b.guide) ? b.guide : [] });
  await updateJson<MonthDoc>(`salary-vouchers/${month}`, EMPTY(month), (cur) => ({ ...EMPTY(month), ...cur, exports: [...(cur.exports ?? []), ref], exportedIn: { id: ref.id, at: ref.at } }));
  res.json(ref);
}));

router.get('/export/:month/:id', h(async (req, res) => {
  const month = String(req.params.month), id = String(req.params.id);
  if (!MONTH.test(month) || !SAFE.test(id)) return res.status(400).json({ error: 'Bad file address.' });
  const x = await readJson<(ExportRef & { xml: string; guide: unknown[] }) | null>(`salary-vouchers/exports/${month}/${id}`, null);
  if (!x) return res.status(404).json({ error: 'This XML file is not stored.' });
  res.json(x);
}));

export default router;
