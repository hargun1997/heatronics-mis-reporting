// Expense vouchers (/accounts/expense-vouchers, founder 4 Dec 2026). Login only (htxGate), like every page API.
//   GET  /context          real GST / RCM / TDS ledger names, every Tally ledger name, voucher types in use
//   POST /read             one file of one head → Claude reads every bill in it → bills + what the stored books say
//   GET  /month/:month     the saved work for a month (files, bills, choices, past XML files)
//   PUT  /month/:month     save it (store expense-vouchers/<month>, never the repo); the export history is kept as is
//   GET  /file/:month/:id  an original uploaded file (every upload is kept: expense-vouchers/files/<month>/<id>)
//   POST /export/:month    keep a downloaded XML + its check guide (expense-vouchers/exports/<month>/<id>), listed on the month
//   GET  /export/:month/:id  download a past XML + guide again
//   POST /refresh          read the ledger masters again, and the given days live, from Tally (READ ONLY; Export Data only)
// READ ONLY on Tally: the stored Day Books and masters only. Nothing is posted to Tally; the page downloads an XML file.
import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { claudeCompleteText, isClaudeConfigured, stripJsonFence, type ClaudePart } from '../services/claudeClient.js';
import { latestMonths, pullBooks, pullDay, readBooksState, readMasters, readVouchers } from '../connectors/tally/bookStore.js';
import type { TallyVoucher } from '../connectors/tally/books.js';
import { getEffectiveCredentials } from '../connectors/credentialStore.js';
import { readJson, updateJson, writeJson } from '../ingest/objectStore.js';
import { billWiseLedgers, bookedRefs, learnForBill, withLiveDays, ledgerNames, metaCreditMemo, normaliseRead, READ_SYSTEM, taxLedgers, voucherTypes } from '../services/expenseVouchers.js';

const router = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    console.error('expense-vouchers route error:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error.' });
  });
};

export const HEAD_IDS = ['amazon', 'flipkart', 'blinkit', 'meta', 'google', 'snapmint', 'easebuzz', 'shiprocket', 'delhivery', 'porter', 'shopflo', 'bitespeed', 'ivr', 'other'];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SAFE = /^[a-z0-9-]{4,80}$/;
const IMAGE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_FILE = 30 * 1024 * 1024; // base64 chars (≈ 22 MB file)
// Token use (founder, 4 Dec 2026: "minimise the token usage"): (1) the same file read again reuses the stored answer (no Claude call);
// (2) a PDF with a text layer is read from its text by a small model; (3) a scan or photo goes to a mid model, never the default Opus.
const READ_TEXT_MODEL = process.env.EXPENSE_READ_TEXT_MODEL || 'claude-haiku-5-5';
const READ_IMAGE_MODEL = process.env.EXPENSE_READ_MODEL || 'claude-sonnet-5-5';
const READ_CACHE_VERSION = 3; // 2: credit notes + one item per document; 3: fee lines (4 Dec 2026)
// Flipkart only, 5 Dec 2026: the reader now lists a single fee line too ("Delivery Charges" picks its own ledger), so Flipkart files
// are read once more; other heads keep their stored answers (no extra tokens).
const cacheVersion = (headId: string) => (headId === 'flipkart' ? 4 : READ_CACHE_VERSION);
const BOOK_MONTHS = 12;

type LiveDays = Record<string, { at: string; vouchers: TallyVoucher[] }>;
const LIVE_DAYS = 'expense-vouchers/live-days';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function books() {
  const periods = await latestMonths(BOOK_MONTHS).catch(() => [] as string[]);
  const [masters, v, live, state] = await Promise.all([
    readMasters().catch(() => null),
    readVouchers(periods).catch(() => ({ vouchers: [], periods: [] as string[] })),
    readJson<LiveDays>(LIVE_DAYS, {}).catch(() => ({} as LiveDays)),
    readBooksState().catch(() => ({ months: {} as Record<string, string> })),
  ]);
  // A day read again on this page (a voucher deleted or added in Tally since the stored copy) wins over the stored copy.
  return { masters, vouchers: withLiveDays(v.vouchers, live, state.months), periods: v.periods };
}

router.get('/context', h(async (_req, res) => {
  const { masters, vouchers, periods } = await books();
  res.json({
    configured: isClaudeConfigured(),
    periods: periods.length ? [periods[periods.length - 1], periods[0]].sort() : [],
    tax: taxLedgers(masters, vouchers),
    ledgers: ledgerNames(masters),
    billWise: masters ? billWiseLedgers(masters) : undefined,
    voucherTypes: voucherTypes(vouchers),
    // Bills already in Tally, worked out on every load (never the flag saved when a file was read: a voucher deleted in Tally
    // since then must come back to the list).
    booked: bookedRefs(vouchers),
    mastersAt: masters?.asOf ?? null,
  });
}));

// Founder, 5 Dec 2026: "tell us if a new ledger is to be created, then reload the ledgers and allow us to move ahead; sometimes we
// delete but it is not up to date". Reads Tally's ledger masters again, and up to 6 days live (the days of bills the page shows as
// already in Tally). READ ONLY: Export Data only, through the same reader as the books pull.
router.post('/refresh', h(async (req, res) => {
  const c = await getEffectiveCredentials('tally', ['host', 'port', 'company']);
  if (!(c.host || '').trim()) return res.json({ status: 'not_connected', detail: 'Enter the Tally host and port on Setup.' });
  const days = Array.isArray(req.body?.days) ? [...new Set((req.body.days as unknown[]).filter((d): d is string => typeof d === 'string' && DAY.test(d)))].sort().slice(0, 6) : [];
  const started = Date.now();
  const m = await pullBooks(c, { masters: true, periods: [], budgetMs: 40_000 });
  const read: string[] = [], failed: string[] = [];
  const got: LiveDays = {};
  for (const day of days) {
    if (Date.now() - started > 70_000) { failed.push(day); continue; }
    try {
      got[day] = { at: new Date().toISOString(), vouchers: await pullDay(c, day.replace(/-/g, ''), 30_000) };
      read.push(day);
    } catch { failed.push(day); }
  }
  if (read.length) {
    await updateJson<LiveDays>(LIVE_DAYS, {}, (cur) => {
      const next = { ...cur, ...got };
      // Keep the newest 60 days read.
      return Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 60));
    });
  }
  res.json({ status: m.masters || read.length ? 'ok' : 'down', masters: m.masters, error: m.error, read, failed });
}));

router.post('/read', h(async (req, res) => {
  if (!isClaudeConfigured()) return res.status(503).json({ error: 'Claude is not connected. Set ANTHROPIC_API_KEY on the server.' });
  const body = (req.body ?? {}) as { month?: unknown; headId?: unknown; file?: { name?: unknown; mime?: unknown; data?: unknown } };
  const month = typeof body.month === 'string' && MONTH.test(body.month) ? body.month : null;
  if (!month) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const headId = typeof body.headId === 'string' && HEAD_IDS.includes(body.headId) ? body.headId : null;
  const name = typeof body.file?.name === 'string' ? body.file.name.slice(0, 160) : '';
  const mime = typeof body.file?.mime === 'string' ? body.file.mime : '';
  const data = typeof body.file?.data === 'string' ? body.file.data : '';
  if (!headId) return res.status(400).json({ error: 'Unknown head.' });
  if (!name || !data) return res.status(400).json({ error: 'Send one file with its name and data.' });
  if (data.length > MAX_FILE) return res.status(413).json({ error: 'The file is too large. Split it into smaller PDFs.' });
  const pdfTextLayer = typeof (body.file as { text?: unknown } | undefined)?.text === 'string' ? String((body.file as { text: string }).text).slice(0, 150000) : '';
  let part: ClaudePart;
  if (mime === 'application/pdf') part = pdfTextLayer ? { text: `Text of the PDF (page by page):\n${pdfTextLayer}` } : { pdf: { data } };
  else if (IMAGE.has(mime)) part = { image: { mimeType: mime, data } };
  else return res.status(415).json({ error: 'Send a PDF or a photo (PNG, JPEG, WEBP).' });

  const hash = createHash('sha256').update(`${cacheVersion(headId)}|${headId}|${data}`).digest('hex').slice(0, 40);
  // A Meta credit memo is read from its text layer by rule (no Claude): page 1 only.
  const memo = pdfTextLayer ? metaCreditMemo(pdfTextLayer) : null;
  const cached = memo ? { text: JSON.stringify({ bills: [memo] }) } : await readJson<{ text: string } | null>(`expense-vouchers/read-cache/${hash}`, null).catch(() => null);
  const text = cached?.text ?? await claudeCompleteText({
    system: READ_SYSTEM,
    parts: [{ text: `File: ${name}. Head: ${headId}.` }, part, { text: 'Read every bill in this file. Return the JSON object only.' }],
    model: pdfTextLayer ? READ_TEXT_MODEL : READ_IMAGE_MODEL,
    maxTokens: 16000,
    effort: 'low',
    feature: 'expense-vouchers-read',
  });
  let raw: unknown;
  try { raw = JSON.parse(stripJsonFence(text)); } catch { return res.status(502).json({ error: 'The reader gave an answer that is not JSON. Try again.' }); }
  const idPrefix = `${headId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  // Keep the original: the bills can always be checked against it, months later.
  await writeJson(`expense-vouchers/files/${month}/${idPrefix}`, { name, mime, data, headId, at: new Date().toISOString(), by: who(req) });
  if (!cached && !memo) await writeJson(`expense-vouchers/read-cache/${hash}`, { text, at: new Date().toISOString() }).catch(() => undefined);
  const bills = normaliseRead(raw, { headId, file: name, idPrefix });
  const { masters, vouchers } = await books();
  for (const b of bills) {
    b.learned = learnForBill(b, vouchers, masters);
    if (b.learned.pastLedger) b.pastLedger = b.learned.pastLedger;
  }
  res.json({ bills, fileId: idPrefix });
}));

router.get('/file/:month/:id', h(async (req, res) => {
  const month = String(req.params.month), id = String(req.params.id);
  if (!MONTH.test(month) || !SAFE.test(id)) return res.status(400).json({ error: 'Bad file address.' });
  const f = await readJson<{ name: string; mime: string; data: string } | null>(`expense-vouchers/files/${month}/${id}`, null);
  if (!f) return res.status(404).json({ error: 'The original file is not stored.' });
  res.json(f);
}));

const who = (req: Request) => (req as Request & { htxUser?: string }).htxUser;

interface ExportRef { id: string; at: string; by?: string; vouchers: number; total: number; ids: string[] }
interface MonthDoc { month: string; savedAt: string; savedBy?: string; files: unknown[]; bills: unknown[]; accepted: string[]; skipped: string[]; exports: ExportRef[] }
const EMPTY = (month: string): MonthDoc => ({ month, savedAt: '', files: [], bills: [], accepted: [], skipped: [], exports: [] });
const ids = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 2000).map((s) => s.slice(0, 80)) : []);

router.get('/month/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const doc = await readJson<MonthDoc>(`expense-vouchers/${month}`, EMPTY(month));
  res.json({ ...doc, exports: doc.exports ?? [] });
}));

router.put('/month/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as Partial<MonthDoc>;
  if (!Array.isArray(b.bills) || !Array.isArray(b.files)) return res.status(400).json({ error: 'bills and files must be lists.' });
  if (b.bills.length > 2000 || b.files.length > 1000) return res.status(413).json({ error: 'Too many bills for one month.' });
  const savedAt = new Date().toISOString();
  const files = b.files.map((f) => {
    const x = (f ?? {}) as Record<string, unknown>;
    return {
      name: String(x.name ?? '').slice(0, 160), size: Number(x.size) || 0,
      headId: HEAD_IDS.includes(String(x.headId)) ? String(x.headId) : 'other',
      state: ['read', 'waiting', 'failed'].includes(String(x.state)) ? String(x.state) : 'read',
      error: typeof x.error === 'string' ? x.error.slice(0, 200) : undefined,
      fileId: typeof x.fileId === 'string' && SAFE.test(x.fileId) ? x.fileId : undefined,
      at: typeof x.at === 'string' ? x.at.slice(0, 30) : undefined,
    };
  });
  let tooBig = false;
  await updateJson<MonthDoc>(`expense-vouchers/${month}`, EMPTY(month), (cur) => {
    const doc: MonthDoc = { month, savedAt, savedBy: who(req), files, bills: b.bills as unknown[], accepted: ids(b.accepted), skipped: ids(b.skipped), exports: cur.exports ?? [] };
    if (JSON.stringify(doc).length > 4_000_000) { tooBig = true; return cur; }
    return doc;
  });
  if (tooBig) return res.status(413).json({ error: 'The month is too large to save.' });
  const doc = { savedAt };
  res.json({ savedAt: doc.savedAt });
}));

router.post('/export/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as { xml?: unknown; guide?: unknown; ids?: unknown; total?: unknown };
  if (typeof b.xml !== 'string' || !b.xml.startsWith('<?xml') || b.xml.length > 8_000_000) return res.status(400).json({ error: 'Send the XML file text.' });
  const list = ids(b.ids);
  const ref: ExportRef = {
    id: `x-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(), by: who(req), vouchers: list.length, total: Math.round((Number(b.total) || 0) * 100) / 100, ids: list,
  };
  await writeJson(`expense-vouchers/exports/${month}/${ref.id}`, { ...ref, xml: b.xml, guide: Array.isArray(b.guide) ? b.guide : [] });
  await updateJson<MonthDoc>(`expense-vouchers/${month}`, EMPTY(month), (cur) => ({ ...cur, month, exports: [...(cur.exports ?? []), ref] }));
  res.json(ref);
}));

router.get('/export/:month/:id', h(async (req, res) => {
  const month = String(req.params.month), id = String(req.params.id);
  if (!MONTH.test(month) || !SAFE.test(id)) return res.status(400).json({ error: 'Bad file address.' });
  const x = await readJson<(ExportRef & { xml: string; guide: unknown[] }) | null>(`expense-vouchers/exports/${month}/${id}`, null);
  if (!x) return res.status(404).json({ error: 'This XML file is not stored.' });
  res.json(x);
}));

export default router;
