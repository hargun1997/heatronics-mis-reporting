// Expense vouchers (/accounts/expense-vouchers, founder 4 Dec 2026). Login only (htxGate), like every page API.
//   GET  /context          real GST / RCM / TDS ledger names + every Tally ledger name (for the page's check)
//   POST /read             one file of one head → Claude reads every bill in it → bills + what the stored books say
//   GET  /month/:month     the saved work for a month (files, bills, choices)
//   PUT  /month/:month     save it (store expense-vouchers/<month>, never the repo)
// READ ONLY on Tally: the stored Day Books and masters only. Nothing is posted to Tally; the page downloads an XML file.
import { Router, type Request, type Response } from 'express';
import { claudeCompleteText, isClaudeConfigured, stripJsonFence, type ClaudePart } from '../services/claudeClient.js';
import { latestMonths, readMasters, readVouchers } from '../connectors/tally/bookStore.js';
import { readJson, writeJson } from '../ingest/objectStore.js';
import { learnForBill, ledgerNames, normaliseRead, READ_SYSTEM, taxLedgers } from '../services/expenseVouchers.js';

const router = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    console.error('expense-vouchers route error:', err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal error.' });
  });
};

export const HEAD_IDS = ['amazon', 'flipkart', 'blinkit', 'meta', 'google', 'snapmint', 'easebuzz', 'shiprocket', 'porter', 'shopflo', 'other'];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const IMAGE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_FILE = 30 * 1024 * 1024; // base64 chars (≈ 22 MB file)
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
  res.json({
    configured: isClaudeConfigured(),
    periods: periods.length ? [periods[periods.length - 1], periods[0]].sort() : [],
    tax: taxLedgers(masters, vouchers),
    ledgers: ledgerNames(masters),
  });
}));

router.post('/read', h(async (req, res) => {
  if (!isClaudeConfigured()) return res.status(503).json({ error: 'Claude is not connected. Set ANTHROPIC_API_KEY on the server.' });
  const body = (req.body ?? {}) as { headId?: unknown; file?: { name?: unknown; mime?: unknown; data?: unknown } };
  const headId = typeof body.headId === 'string' && HEAD_IDS.includes(body.headId) ? body.headId : null;
  const name = typeof body.file?.name === 'string' ? body.file.name.slice(0, 160) : '';
  const mime = typeof body.file?.mime === 'string' ? body.file.mime : '';
  const data = typeof body.file?.data === 'string' ? body.file.data : '';
  if (!headId) return res.status(400).json({ error: 'Unknown head.' });
  if (!name || !data) return res.status(400).json({ error: 'Send one file with its name and data.' });
  if (data.length > MAX_FILE) return res.status(413).json({ error: 'The file is too large. Split it into smaller PDFs.' });
  let part: ClaudePart;
  if (mime === 'application/pdf') part = { pdf: { data } };
  else if (IMAGE.has(mime)) part = { image: { mimeType: mime, data } };
  else return res.status(415).json({ error: 'Send a PDF or a photo (PNG, JPEG, WEBP).' });

  const text = await claudeCompleteText({
    system: READ_SYSTEM,
    parts: [{ text: `File: ${name}. Head: ${headId}.` }, part, { text: 'Read every bill in this file. Return the JSON object only.' }],
    maxTokens: 16000,
    effort: 'low',
    feature: 'expense-vouchers-read',
  });
  let raw: unknown;
  try { raw = JSON.parse(stripJsonFence(text)); } catch { return res.status(502).json({ error: 'The reader gave an answer that is not JSON. Try again.' }); }
  const idPrefix = `${headId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const bills = normaliseRead(raw, { headId, file: name, idPrefix });
  const { masters, vouchers } = await books();
  for (const b of bills) {
    b.learned = learnForBill(b, vouchers, masters);
    if (b.learned.pastLedger) b.pastLedger = b.learned.pastLedger;
  }
  res.json({ bills });
}));

interface MonthDoc { month: string; savedAt: string; savedBy?: string; files: unknown[]; bills: unknown[]; accepted: string[]; skipped: string[] }
const EMPTY = (month: string): MonthDoc => ({ month, savedAt: '', files: [], bills: [], accepted: [], skipped: [] });
const ids = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 2000).map((s) => s.slice(0, 80)) : []);

router.get('/month/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  res.json(await readJson<MonthDoc>(`expense-vouchers/${month}`, EMPTY(month)));
}));

router.put('/month/:month', h(async (req, res) => {
  const month = String(req.params.month);
  if (!MONTH.test(month)) return res.status(400).json({ error: 'Month must be YYYY-MM.' });
  const b = (req.body ?? {}) as Partial<MonthDoc>;
  if (!Array.isArray(b.bills) || !Array.isArray(b.files)) return res.status(400).json({ error: 'bills and files must be lists.' });
  if (b.bills.length > 2000 || b.files.length > 1000) return res.status(413).json({ error: 'Too many bills for one month.' });
  const doc: MonthDoc = {
    month,
    savedAt: new Date().toISOString(),
    savedBy: (req as Request & { htxUser?: string }).htxUser,
    files: b.files.map((f) => {
      const x = (f ?? {}) as Record<string, unknown>;
      return { name: String(x.name ?? '').slice(0, 160), size: Number(x.size) || 0, headId: HEAD_IDS.includes(String(x.headId)) ? String(x.headId) : 'other', state: ['read', 'waiting', 'failed'].includes(String(x.state)) ? String(x.state) : 'read', error: typeof x.error === 'string' ? x.error.slice(0, 200) : undefined };
    }),
    bills: b.bills,
    accepted: ids(b.accepted),
    skipped: ids(b.skipped),
  };
  if (JSON.stringify(doc).length > 4_000_000) return res.status(413).json({ error: 'The month is too large to save.' });
  await writeJson(`expense-vouchers/${month}`, doc);
  res.json({ savedAt: doc.savedAt });
}));

export default router;
