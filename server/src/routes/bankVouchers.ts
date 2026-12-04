// Bank vouchers (/accounts/bank-vouchers, founder 4 Dec 2026). Login only (htxGate), like every page API.
//   GET  /context            bank ledgers, learned narration rules, open party bills, ledgers, voucher types (stored books)
//   GET  /lines?bank=        every Tally line on one bank ledger, with its bank date and UTR (stored Day Books)
//   GET  /work/:bank         saved work for one bank: statement lines, choices, uploaded files, past XML files
//   PUT  /work/:bank         save it (store bank-vouchers/<bank>); the file list and export history are kept as they are
//   POST /file/:bank         keep an uploaded statement file (bank-vouchers/files/<bank>/<id>)
//   GET  /file/:bank/:id     download it again
//   POST /export/:bank       keep a downloaded XML + its guide; GET /export/:bank/:id downloads it again
// READ ONLY on Tally. Nothing is posted to Tally; the page downloads an XML file a person imports.
import { Router, type Request, type Response } from 'express';
import { latestMonths, readMasters, readVouchers } from '../connectors/tally/bookStore.js';
import { readJson, updateJson, writeJson } from '../ingest/objectStore.js';
import {
  bankChargesLedger, bankLedgers, bankLines, bankVoucherTypes, billWiseLedgers, learnRules, openBills,
} from '../services/bankVouchers.js';

const router = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    console.error('bank-vouchers route error:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error.' });
  });
};
const who = (req: Request) => (req as Request & { htxUser?: string }).htxUser;
const SLUG = /^[a-z0-9-]{2,60}$/;
const SAFE = /^[a-z0-9-]{4,80}$/;
const BOOK_MONTHS = 12;

async function books() {
  const periods = await latestMonths(BOOK_MONTHS).catch(() => [] as string[]);
  const [masters, v] = await Promise.all([
    readMasters().catch(() => null),
    readVouchers(periods).catch(() => ({ vouchers: [], periods: [] as string[] })),
  ]);
  return { masters, vouchers: v.vouchers, periods: v.periods };
}

router.get('/context', h(async (_req, res) => {
  const { masters, vouchers, periods } = await books();
  const banks = bankLedgers(masters);
  const names = new Set(banks.map((b) => b.name));
  res.json({
    periods: periods.length ? [periods[periods.length - 1], periods[0]].sort() : [],
    banks,
    rules: learnRules(vouchers, names),
    openBills: openBills(vouchers, masters),
    ledgers: (masters?.ledgers ?? []).map((l) => ({ name: l.name, primary: l.primary })),
    billWise: billWiseLedgers(masters),
    voucherTypes: bankVoucherTypes(vouchers, names),
    chargesLedger: bankChargesLedger(masters) ?? null,
  });
}));

router.get('/lines', h(async (req, res) => {
  const bank = typeof req.query.bank === 'string' ? req.query.bank.slice(0, 160) : '';
  if (!bank) return res.status(400).json({ error: 'Name the bank ledger.' });
  const { vouchers, periods } = await books();
  res.json({ bank, periods, lines: bankLines(vouchers, bank) });
}));

interface ExportRef { id: string; at: string; by?: string; vouchers: number; total: number; ids: string[] }
interface FileRef { id: string; name: string; at: string; by?: string; lines: number; from: string; to: string }
interface WorkDoc { bank: string; savedAt: string; savedBy?: string; lines: unknown[]; choices: Record<string, unknown>; files: FileRef[]; exports: ExportRef[] }
const EMPTY = (bank: string): WorkDoc => ({ bank, savedAt: '', lines: [], choices: {}, files: [], exports: [] });
const ids = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 5000).map((s) => s.slice(0, 80)) : []);

router.get('/work/:bank', h(async (req, res) => {
  const bank = String(req.params.bank);
  if (!SLUG.test(bank)) return res.status(400).json({ error: 'Bad bank address.' });
  const doc = await readJson<WorkDoc>(`bank-vouchers/${bank}`, EMPTY(bank));
  res.json({ ...EMPTY(bank), ...doc });
}));

router.put('/work/:bank', h(async (req, res) => {
  const bank = String(req.params.bank);
  if (!SLUG.test(bank)) return res.status(400).json({ error: 'Bad bank address.' });
  const b = (req.body ?? {}) as Partial<WorkDoc>;
  if (!Array.isArray(b.lines) || typeof b.choices !== 'object' || b.choices === null) return res.status(400).json({ error: 'lines and choices are needed.' });
  if (b.lines.length > 20000) return res.status(413).json({ error: 'Too many statement lines.' });
  const savedAt = new Date().toISOString();
  let tooBig = false;
  await updateJson<WorkDoc>(`bank-vouchers/${bank}`, EMPTY(bank), (cur) => {
    const doc: WorkDoc = { ...EMPTY(bank), ...cur, bank, savedAt, savedBy: who(req), lines: b.lines as unknown[], choices: b.choices as Record<string, unknown> };
    if (JSON.stringify(doc).length > 8_000_000) { tooBig = true; return cur; }
    return doc;
  });
  if (tooBig) return res.status(413).json({ error: 'The work for this bank is too large to save.' });
  res.json({ savedAt });
}));

router.post('/file/:bank', h(async (req, res) => {
  const bank = String(req.params.bank);
  if (!SLUG.test(bank)) return res.status(400).json({ error: 'Bad bank address.' });
  const b = (req.body ?? {}) as { name?: unknown; mime?: unknown; data?: unknown; lines?: unknown; from?: unknown; to?: unknown };
  if (typeof b.name !== 'string' || typeof b.data !== 'string' || !b.data) return res.status(400).json({ error: 'Send the file name and data.' });
  if (b.data.length > 30 * 1024 * 1024) return res.status(413).json({ error: 'The file is too large.' });
  const ref: FileRef = {
    id: `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: b.name.slice(0, 160), at: new Date().toISOString(), by: who(req),
    lines: Number(b.lines) || 0, from: String(b.from ?? '').slice(0, 10), to: String(b.to ?? '').slice(0, 10),
  };
  await writeJson(`bank-vouchers/files/${bank}/${ref.id}`, { ...ref, mime: typeof b.mime === 'string' ? b.mime : '', data: b.data });
  await updateJson<WorkDoc>(`bank-vouchers/${bank}`, EMPTY(bank), (cur) => ({ ...EMPTY(bank), ...cur, files: [...(cur.files ?? []), ref] }));
  res.json(ref);
}));

router.get('/file/:bank/:id', h(async (req, res) => {
  const bank = String(req.params.bank), id = String(req.params.id);
  if (!SLUG.test(bank) || !SAFE.test(id)) return res.status(400).json({ error: 'Bad file address.' });
  const f = await readJson<{ name: string; mime: string; data: string } | null>(`bank-vouchers/files/${bank}/${id}`, null);
  if (!f) return res.status(404).json({ error: 'The file is not stored.' });
  res.json(f);
}));

router.post('/export/:bank', h(async (req, res) => {
  const bank = String(req.params.bank);
  if (!SLUG.test(bank)) return res.status(400).json({ error: 'Bad bank address.' });
  const b = (req.body ?? {}) as { xml?: unknown; guide?: unknown; ids?: unknown; total?: unknown };
  if (typeof b.xml !== 'string' || !b.xml.startsWith('<?xml') || b.xml.length > 8_000_000) return res.status(400).json({ error: 'Send the XML file text.' });
  const list = ids(b.ids);
  const ref: ExportRef = {
    id: `x-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), by: who(req),
    vouchers: list.length, total: Math.round((Number(b.total) || 0) * 100) / 100, ids: list,
  };
  await writeJson(`bank-vouchers/exports/${bank}/${ref.id}`, { ...ref, xml: b.xml, guide: Array.isArray(b.guide) ? b.guide : [] });
  await updateJson<WorkDoc>(`bank-vouchers/${bank}`, EMPTY(bank), (cur) => ({ ...EMPTY(bank), ...cur, exports: [...(cur.exports ?? []), ref] }));
  res.json(ref);
}));

router.get('/export/:bank/:id', h(async (req, res) => {
  const bank = String(req.params.bank), id = String(req.params.id);
  if (!SLUG.test(bank) || !SAFE.test(id)) return res.status(400).json({ error: 'Bad file address.' });
  const x = await readJson<(ExportRef & { xml: string; guide: unknown[] }) | null>(`bank-vouchers/exports/${bank}/${id}`, null);
  if (!x) return res.status(404).json({ error: 'This XML file is not stored.' });
  res.json(x);
}));

export default router;
