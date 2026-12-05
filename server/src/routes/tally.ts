// ----------------------------------------------------------------------------
// Tally (cloud) — stored copies of the P&L and the books, taken whenever Tally is open (READ ONLY).
//   POST /api/tally/poll          open path (GitHub Actions every 30 min, .github/workflows/tally-poll.yml);
//                                 at most every 20 min; answers a status only, never figures
//   GET  /api/tally/status        last check / last success / stored months (signed in)
//   POST /api/tally/pull          check now, skipping the 20-min gap (signed in)
//   POST /api/tally/statements/pull {months?: YYYY-MM[]}  P&L + Trial Balance for the months (default: every month of the
//                                 last 13 not final yet), as a job: waits 25 s, then {status: running}; GET = the job state
//   Books (connectors/tally/books.ts + bookStore.ts), all signed in:
//   GET  /api/tally/books/status              what is stored (masters age, months)
//   POST /api/tally/books/pull {periods?, masters?}  pull masters + Day Books now; {masters:true} = masters/openings only
//   GET  /api/tally/books/health?months=3     Tally health checks over the newest stored months
//   GET  /api/tally/books/ledgers?q=          ledger master (+ voucher count in the stored months)
//   GET  /api/tally/books/opening?q=&group=&all=1  opening balance of every ledger, Dr/Cr, totals by primary group + difference
//   GET  /api/tally/books/tb?period=YYYY-MM       stored Trial Balance (FY start to month end), ledger + group rows
//   GET  /api/tally/books/ledger-statement?ledger=&from=YYYY-MM&to=YYYY-MM  one ledger's lines + running balance (stored Day Books)
//   GET  /api/tally/books/register?kind=purchase|sales&from=&to=&class=     GST register; purchases classed Raw material / Capital goods / Services
//   GET  /api/tally/books/tds-check?from=&to=&min=                          expense vouchers: party TDS nature vs TDS booked
//   GET  /api/tally/books/stock-items?q=                                     stock item masters (group, unit, HSN, GST rate)
//   GET  /api/tally/books/chart               groups → sub-groups → ledgers tree + hanging ledgers with where to move them
//   GET  /api/tally/books/vouchers?period=&q=&offset=&limit= vouchers of a month, filtered, paged (limit ≤ 2,000)
//   GET  /api/tally/books/raw-sample?tag=   up to 5 raw XML blocks of one tag from the last stored Day Book sample
//   POST /api/tally/books/ask {question, history?}  "Ask about Tally" (Claude, grounded in the stored books)
//   GET  /api/tally/summary             CEO summary (v1 months + v2 Cash Overwatch blocks); ?fresh=1 skips the 60 s cache
//   GET  /api/tally/channel-pnl|cashflow|balance-sheet|close-status|ledger-trend?ledger=|expenses?month=|watchlist
//                                        the v2 blocks one at a time (MCP tools mis_get_*), stored copies only
//   GET/PUT /api/tally/ledger-rules   name-pattern rules (Blinkit / Flipkart sales, brand investment, fundraising) + the stored
//                                     ledgers / P&L rows / narrations the client matches them against (health note)
// ----------------------------------------------------------------------------

import { Router, type Request, type Response } from 'express';
import { getEffectiveCredentials } from '../connectors/credentialStore.js';
import { isFinalCopy, pollTally, readTallySnapshot, readTallyState, readTallyTb, statementMonthsDue } from '../connectors/tally/snapshots.js';
import { startStatementsPull, statementsJob } from '../connectors/tally/statementsJob.js';
import { addDayToPartial, latestMonths, mergePartial, pullBooks, pullBooksSweep, pullDay, readBooks, readBooksState, readMasters, readPartial, readSweep, readVouchers } from '../connectors/tally/bookStore.js';
import { findVouchers, ledgerListText, tallyHealth, voucherLine, type HealthReport, type TallyVoucher } from '../connectors/tally/books.js';
import { buildChart, closingByLedger, type ChartReport } from '../connectors/tally/chart.js';
import { openingReport } from '../connectors/tally/opening.js';
import { ledgerStatement, monthsBetween, register, tdsCheck } from '../connectors/tally/audit.js';
import { ceoSummary } from '../connectors/tally/ceoSummary.js';
import { balanceOut, ceoSummaryV2, channelsOut, closeOut, costsOut, expensesOf, fyOut, ledgerTrend, watchOut } from '../connectors/tally/ceoSummaryV2.js';
import { summaryInput } from '../connectors/tally/ceoSummaryLoad.js';
import { pickPnlCopy } from '../connectors/tally/pnlCopies.js';
import { readPnlCopies } from '../connectors/tally/pnlCopiesLoad.js';
import { claudeChat, isClaudeConfigured } from '../services/claudeClient.js';
import { readJson, writeJson } from '../ingest/objectStore.js';
import { BUNDLED_HISTORY } from '../services/expenseMap.js';
import { tallyReachedAt } from '../connectors/tally/freshness.js';
import { scheduledSync } from '../services/tdsSync.js';
import { isAdmin, killedByEnv, readIndex, readLog, readSwitch, sendJob, SEND_TOOLS, startSend, type SendItem, type SendTool } from '../connectors/tally/send.js';

const router = Router();
const creds = () => getEffectiveCredentials('tally', ['host', 'port', 'company']);
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  Promise.resolve(fn(req, res)).catch((err: unknown) => {
    if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Error.' });
  });
};
const PERIOD = /^\d{4}-\d{2}$/;

router.post('/poll', h(async (_req, res) => {
  const r = await pollTally(await creds());
  res.json({ status: r.status, months: r.months ?? [] });
  // The TDS sync rides on the poll too (5 Dec 2026): its own schedule (.github/workflows/tds-sync.yml) has failed on every run
  // since it was added, because the repo secret MIS_AUTO_PULL_TOKEN is not set. The poll is an open path with no token and runs
  // every 30 min, so the TDS full-year re-read goes on after each poll when it is due (syncDue). Runs after the answer
  // (Cloud Run --no-cpu-throttling); one at a time (runTdsSync joins a running one).
  if (r.status !== 'not_connected') void scheduledSync().catch(() => undefined);
}));

router.get('/status', h(async (_req, res) => {
  const s = await readTallyState();
  res.json({ ...s, connected: Boolean(((await creds()).host || '').trim()) });
}));

router.post('/pull', h(async (_req, res) => {
  res.json(await pollTally(await creds(), { force: true, skipBooks: true }));
}));

// ---------------------------------------------------------------- statements (Live Balance Sheet / Cash Flow)
// The stored month-end Trial Balances + the month's P&L copy (closing stock, depreciation, Nett Profit); the client
// builds the statements (client/src/data/statements/statements.ts).
router.get('/statements', h(async (_req, res) => {
  const [s, masters] = await Promise.all([readTallyState(), readMasters()]);
  const periods = [...new Set([...Object.keys(s.tbMonths ?? {}), ...Object.keys(s.months)])].sort().slice(-24);
  const copies = new Map((await readPnlCopies(periods)).map((c) => [c.period, c]));
  const months = await Promise.all(periods.map(async (period) => {
    const tb = await readTallyTb(period);
    // The newer of the poll copy and the committed close report (round 7 #10).
    const c = copies.get(period);
    const pnl = pickPnlCopy(c?.snapshot ?? null, c?.committed ?? null).copy;
    const rows = pnl?.ledgerRows ?? [];
    const stock = rows.filter((r) => /^closing stock$/i.test(r.name));
    return {
      period,
      asOf: tb?.asOf ?? pnl?.at ?? null,
      tb: tb ? { rows: tb.rows, difference: tb.difference, basis: tb.basis ?? null } : null,
      tbAsOf: tb?.asOf ?? null,
      pnlAsOf: pnl?.at ?? null,
      // A copy taken 5+ days after month end holds the month's final books; earlier = provisional (pull again).
      final: isFinalCopy(period, tb?.asOf) && isFinalCopy(period, pnl?.at),
      // Shown figures (pnl.ts): Closing Stock positive, an expense positive, a contra (write-back) negative → summed signed.
      closingStock: stock.length ? stock.reduce((a, r) => a + r.amount, 0) : null,
      depreciation: rows.filter((r) => /depreciat/i.test(r.name)).reduce((a, r) => a + r.amount, 0),
      nettProfit: pnl?.nettProfit ?? null,
    };
  }));
  // Parent of each group / ledger the TBs name (Tally masters, when stored), so the builder can tell a sub-group from
  // its own ledgers when Tally lists both under a primary group (no double counting) and find bank / cash / OD by group.
  const names = new Set(months.flatMap((m) => m.tb?.rows.map((r) => r.name) ?? []));
  const parents: Record<string, string> = {};
  for (const g of masters?.groups ?? []) if (g.parent) parents[g.name] = g.parent;
  for (const l of masters?.ledgers ?? []) if (names.has(l.name) && l.group) parents[l.name] = l.group;
  const job = statementsJob();
  res.json({
    months, parents, lastOkAt: s.lastOkAt, lastTryAt: s.lastTryAt, lastError: s.lastError,
    reachedAt: await tallyReachedAt().catch(() => null),
    due: statementMonthsDue(Date.now(), s),
    pulling: job.status === 'running',
    connected: Boolean(((await creds()).host || '').trim()),
  });
}));

router.post('/statements/pull', h(async (req, res) => {
  const c = await creds();
  if (!(c.host || '').trim()) return res.json({ status: 'not_connected', detail: 'Enter the Tally host and port on Setup → Tally.' });
  const raw = Array.isArray(req.body?.months) ? (req.body.months as unknown[]) : null;
  const months = raw ? raw.filter((p): p is string => typeof p === 'string' && PERIOD.test(p)).slice(0, 24) : undefined;
  if (raw && !months?.length) return res.status(400).json({ error: 'months = YYYY-MM list' });
  res.json(await startStatementsPull(c, months));
}));

router.get('/statements/pull', h(async (_req, res) => {
  res.json(statementsJob());
}));

// ---------------------------------------------------------------- CEO summary (MCP gateway + Ops' CEO agent)
// Monthly sales / costs / profit + cash, debtors, creditors from the stored TBs and P&L copies (no Tally call).
// v1 fields (months, topExpenses, notes) unchanged; v2 (ceoSummaryV2.ts) adds fy, channels, costs, balance, cashflow,
// close, watch, amazonStock next to them — the "Cash Overwatch" blocks (founder, 7 Nov 2026).
router.get('/summary', h(async (req, res) => {
  const x = await summaryInput(req.query.fresh === '1');
  const v1 = ceoSummary(x.months.slice(-14), 13, { parents: x.parents, today: x.today });
  const v2 = ceoSummaryV2(x);
  res.json({ ...v1, ...v2, notes: [...v1.notes, ...v2.notes], lastOkAt: x.lastOkAt, unit: 'INR' });
}));

// ---------------------------------------------------------------- Cash Overwatch pieces (MCP tools mis_get_*; all signed in, stored data only)
router.get('/channel-pnl', h(async (req, res) => {
  const x = await summaryInput();
  const keep = Math.min(13, Math.max(2, Number(req.query.months) || 6));
  res.json({ channels: channelsOut(x.months, x.rules ?? null, keep), costs: costsOut(x.months, x.rules ?? null, keep), lastOkAt: x.lastOkAt, unit: 'INR' });
}));
router.get('/cashflow', h(async (_req, res) => {
  const x = await summaryInput();
  const { balance, cashflow } = balanceOut(x.months, x.parents);
  res.json({ cashflow, netCash: balance?.netCash ?? null, period: balance?.period ?? null, lastOkAt: x.lastOkAt, unit: 'INR' });
}));
router.get('/balance-sheet', h(async (_req, res) => {
  const x = await summaryInput();
  const { balance } = balanceOut(x.months, x.parents);
  res.json({ balance, fy: fyOut(x.months, x.parents, x.today), lastOkAt: x.lastOkAt, unit: 'INR' });
}));
router.get('/close-status', h(async (req, res) => {
  const x = await summaryInput();
  res.json({ close: closeOut(x, Math.min(12, Math.max(1, Number(req.query.months) || 4))), today: x.today, unit: 'INR' });
}));
router.get('/ledger-trend', h(async (req, res) => {
  const ledger = String(req.query.ledger || '').trim().slice(0, 120);
  if (!ledger) return res.status(400).json({ error: 'ledger=<part of a Tally ledger name>' });
  const x = await summaryInput();
  res.json({ query: ledger, ledgers: ledgerTrend(x.months, ledger), unit: 'INR' });
}));
router.get('/expenses', h(async (req, res) => {
  const x = await summaryInput();
  const withPnl = x.months.filter((m) => m.pnl?.ledgerRows.length).map((m) => m.period).sort();
  const month = String(req.query.month || withPnl[withPnl.length - 1] || '');
  if (!PERIOD.test(month)) return res.status(400).json({ error: 'month=YYYY-MM' });
  const r = expensesOf(x.months, month);
  if (!r) return res.json({ period: month, rows: [], total: null, note: `No Tally P&L copy for ${month}. Months with one: ${withPnl.join(', ') || 'none'}.`, unit: 'INR' });
  res.json({ ...r, unit: 'INR' });
}));
router.get('/watchlist', h(async (_req, res) => {
  const x = await summaryInput();
  const channels = channelsOut(x.months, x.rules ?? null);
  const costs = costsOut(x.months, x.rules ?? null);
  const { balance, cashflow } = balanceOut(x.months, x.parents);
  const close = closeOut(x);
  res.json({ watch: watchOut(x, { channels, balance, cashflow, close, costs }), today: x.today, unit: 'INR' });
}));

// ---------------------------------------------------------------- books

router.get('/books/status', h(async (_req, res) => {
  const [s, m, c] = await Promise.all([readBooksState(), readMasters(), creds()]);
  res.json({
    connected: Boolean((c.host || '').trim()),
    mastersAt: m?.asOf ?? null,
    reachedAt: await tallyReachedAt().catch(() => null),
    ledgers: m?.ledgers.length ?? 0,
    groups: m?.groups.length ?? 0,
    stockItems: m?.stockItems.length ?? 0,
    warnings: m?.warnings ?? [],
    months: s.months,
    lastTryAt: s.lastTryAt,
    lastError: s.lastError,
    sweep: await readSweep(),
  });
}));

router.post('/books/pull', h(async (req, res) => {
  const c = await creds();
  if (!(c.host || '').trim()) return res.json({ status: 'not_connected', detail: 'Enter the Tally host and port on Setup → Tally.' });
  const periods = Array.isArray(req.body?.periods) ? (req.body.periods as unknown[]).filter((p): p is string => typeof p === 'string' && PERIOD.test(p)).slice(0, 6) : undefined;
  const masters = req.body?.masters === true; // {masters:true, periods:[]} = ledger masters + openings only
  // Budget 82 s: under the proxy cut (503 at ~90 s); a busy Tally took > 45 s for one day (13 Nov 2026). Every day is saved,
  // months resume. No periods = continue the FY sweep (April → this month, stored months read again; 22 Nov 2026).
  const r = periods || masters
    ? await pullBooks(c, { force: !periods && !masters, masters, budgetMs: 82_000, periods: masters && !periods ? [] : periods })
    : await pullBooksSweep(c, { budgetMs: 82_000 });
  res.json({ status: r.error && !r.masters && !r.months.length && !/pull again/i.test(r.error) ? 'down' : 'ok', ...r });
}));

export async function health(months: number): Promise<HealthReport & { asOf: Record<string, string>; mastersAt: string | null }> {
  const periods = await latestMonths(months);
  const [{ vouchers, periods: have }, masters, s] = await Promise.all([readVouchers(periods), readMasters(), readBooksState()]);
  const ist = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  return { ...tallyHealth(vouchers, masters, have, ist), asOf: Object.fromEntries(have.map((p) => [p, s.months[p]])), mastersAt: masters?.asOf ?? null };
}

router.get('/books/health', h(async (req, res) => {
  const n = Math.min(12, Math.max(1, Number(req.query.months) || 3));
  res.json(await health(n));
}));

router.get('/books/ledgers', h(async (req, res) => {
  const q = String(req.query.q || '').toLowerCase().trim();
  const [m, periods] = await Promise.all([readMasters(), latestMonths(3)]);
  const { vouchers } = await readVouchers(periods);
  const used = new Map<string, number>();
  for (const v of vouchers) for (const l of v.lines) used.set(l.ledger, (used.get(l.ledger) || 0) + 1);
  const rows = (m?.ledgers ?? [])
    .filter((l) => !q || `${l.name} ${l.group} ${l.gstin}`.toLowerCase().includes(q))
    .map((l) => ({ ...l, vouchers: used.get(l.name) || 0 }));
  res.json({ asOf: m?.asOf ?? null, periods, total: m?.ledgers.length ?? 0, rows: rows.slice(0, 500) });
}));

router.get('/books/opening', h(async (req, res) => {
  const m = await readMasters();
  const r = openingReport(m?.ledgers ?? [], { q: String(req.query.q || ''), group: String(req.query.group || ''), all: req.query.all === '1' });
  res.json({ asOf: m?.asOf ?? null, ...r });
}));

router.get('/books/tb', h(async (req, res) => {
  const s = await readTallyState();
  const stored = Object.keys(s.tbMonths ?? {}).sort();
  const period = String(req.query.period || stored[stored.length - 1] || '');
  if (!PERIOD.test(period)) return res.status(400).json({ error: 'period=YYYY-MM', stored });
  const tb = await readTallyTb(period);
  if (!tb) return res.status(404).json({ error: `No stored Trial Balance for ${period}.`, stored });
  const level = String(req.query.level || '');
  const rows = tb.rows.filter((r) => !level || r.level === level);
  res.json({ period, asOf: tb.asOf, basis: tb.basis ?? 'month-start', totalDebit: tb.totalDebit, totalCredit: tb.totalCredit, difference: tb.difference, warnings: tb.warnings, stored, rows });
}));

const MONTH = /^\d{4}-\d{2}$/;
/** from / to as YYYY-MM (default: FY start → newest stored month); only stored months are read. */
async function monthRange(req: Request): Promise<{ months: string[]; missing: string[]; from: string; to: string }> {
  const st = await readBooksState();
  const stored = Object.keys(st.months ?? {}).sort();
  const now = new Date();
  const fy = `${now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1}-04`;
  const from = MONTH.test(String(req.query.from || '')) ? String(req.query.from) : fy;
  const to = MONTH.test(String(req.query.to || '')) ? String(req.query.to) : (stored[stored.length - 1] ?? from);
  const want = monthsBetween(from, to);
  return { months: want.filter((p) => stored.includes(p)), missing: want.filter((p) => !stored.includes(p)), from, to };
}

router.get('/books/ledger-statement', h(async (req, res) => {
  const name = String(req.query.ledger || '').trim();
  if (!name) return res.status(400).json({ error: 'ledger is required' });
  const [m, r] = await Promise.all([readMasters(), monthRange(req)]);
  const lower = name.toLowerCase();
  const ledgers = m?.ledgers ?? [];
  const ledger = ledgers.find((l) => l.name.toLowerCase() === lower) ?? ledgers.find((l) => l.name.toLowerCase().includes(lower));
  const { vouchers } = await readVouchers(r.months);
  const fyStart = r.from.endsWith('-04');
  const st = ledgerStatement(vouchers, ledger, name, fyStart ? ledger?.opening ?? 0 : 0);
  res.json({ ...st, openingNote: fyStart ? '1 April opening from the ledger master' : 'opening not carried: from is not April, balance starts at 0', months: r.months, missingMonths: r.missing, matches: ledger ? undefined : ledgers.filter((l) => l.name.toLowerCase().includes(lower.split(' ')[0])).slice(0, 10).map((l) => l.name), rows: st.rows.slice(-800) });
}));

router.get('/books/register', h(async (req, res) => {
  const kind = req.query.kind === 'sales' ? 'sales' : 'purchase';
  const [m, r] = await Promise.all([readMasters(), monthRange(req)]);
  const { vouchers } = await readVouchers(r.months);
  const reg = register(vouchers, m, kind, String(req.query.class || '') || undefined);
  res.json({ ...reg, months: r.months, missingMonths: r.missing, total: reg.rows.length, rows: reg.rows.slice(0, 600) });
}));

router.get('/books/tds-check', h(async (req, res) => {
  const [m, r] = await Promise.all([readMasters(), monthRange(req)]);
  const { vouchers } = await readVouchers(r.months);
  const out = tdsCheck(vouchers, m, Number(req.query.min) || 0);
  res.json({ ...out, months: r.months, missingMonths: r.missing, total: out.rows.length, rows: out.rows.slice(0, 600) });
}));

router.get('/books/stock-items', h(async (req, res) => {
  const q = String(req.query.q || '').toLowerCase().trim();
  const m = await readMasters();
  const items = (m?.stockItems ?? []).filter((i) => !q || `${i.name} ${i.group} ${i.hsn}`.toLowerCase().includes(q));
  res.json({ asOf: m?.asOf ?? null, total: m?.stockItems?.length ?? 0, noHsn: (m?.stockItems ?? []).filter((i) => !i.hsn).length, rows: items.slice(0, 600) });
}));

/** The chart of accounts with closings from the newest stored Trial Balance (also read by /api/issues). */
export async function chartReport(): Promise<(ChartReport & { mastersAt: string | null; tbPeriod: string | null }) | null> {
  const [m, s] = await Promise.all([readMasters(), readTallyState()]);
  if (!m?.groups?.length) return null;
  const tbPeriod = Object.keys(s.tbMonths ?? {}).sort().pop() ?? null;
  const tb = tbPeriod ? await readTallyTb(tbPeriod) : null;
  return { ...buildChart(m, tb ? closingByLedger(tb.rows) : null), mastersAt: m.asOf ?? null, tbPeriod: tb ? tbPeriod : null };
}

router.get('/books/chart', h(async (_req, res) => {
  const r = await chartReport();
  if (!r) return res.json({ tree: [], hanging: [], emptyGroups: [], summary: null, mastersAt: null, tbPeriod: null });
  res.json(r);
}));

// Up to 5 raw XML blocks of one tag from the last stored Day Book sample (checks Tally's tag names, e.g. BANKALLOCATIONS.LIST).
router.get('/books/raw-sample', h(async (req, res) => {
  const tag = String(req.query.tag || 'VOUCHER');
  if (!/^[A-Z0-9_.]{2,60}$/.test(tag)) return res.status(400).json({ error: 'tag=TAGNAME' });
  const raw = await readJson<{ at?: string; daybook?: string } | null>('tally/raw-books', null);
  const xml = raw?.daybook ?? '';
  const re = new RegExp(`<${tag.replace(/\./g, '\\.')}(\\s[^>]*)?>[\\s\\S]*?</${tag.replace(/\./g, '\\.')}>`, 'g');
  res.json({ at: raw?.at ?? null, bytes: xml.length, blocks: (xml.match(re) ?? []).slice(0, 5).map((b) => b.slice(0, 4_000)) });
}));

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const matches = (v: TallyVoucher, q: string) => !q || `${v.type} ${v.number} ${v.party} ${v.reference} ${v.narration} ${v.lines.map((l) => l.ledger).join(' ')}`.toLowerCase().includes(q);

router.get('/books/vouchers', h(async (req, res) => {
  const period = String(req.query.period || '');
  if (!PERIOD.test(period)) return res.status(400).json({ error: 'period=YYYY-MM' });
  const q = String(req.query.q || '').toLowerCase().trim();
  const [doc, part] = await Promise.all([readBooks(period), readPartial(period)]);
  // Days read since the stored copy (a pull that has not finished the month yet) are fresher: shown on top of it.
  const { vouchers: all, freshDays } = mergePartial(doc?.vouchers ?? [], part);
  const rows = all.filter((v) => matches(v, q));
  // ?offset=&limit= (≤ 2,000) pages through every stored voucher of the month (books audit export); default = the first 400.
  const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? '0'), 10) || 0);
  const limit = Math.min(2_000, Math.max(1, Number.parseInt(String(req.query.limit ?? '400'), 10) || 400));
  res.json({ period, asOf: doc?.asOf ?? null, freshDays: freshDays.length, total: all.length, matched: rows.length, offset, rows: rows.slice(offset, offset + limit) });
}));

// One day straight from Tally (READ ONLY export; Tally must be open). ?date=YYYY-MM-DD&q= . Also fills that day into a
// month that is being read, so a heavy day can be fetched on its own.
router.get('/books/day', h(async (req, res) => {
  const date = String(req.query.date || '');
  if (!DAY.test(date)) return res.status(400).json({ error: 'date=YYYY-MM-DD' });
  const q = String(req.query.q || '').toLowerCase().trim();
  const c = await creds();
  if (!(c.host || '').trim()) return res.json({ status: 'not_connected', date, detail: 'Enter the Tally host and port on Setup → Tally.' });
  let vouchers: TallyVoucher[];
  try {
    vouchers = await pullDay(c, date.replace(/-/g, ''), 78_000); // under the proxy cut (~90 s)
  } catch (e) {
    return res.json({ status: 'down', date, error: e instanceof Error ? e.message : String(e) });
  }
  // An empty answer is usually Tally with no company (or another company) loaded: never save it, say so.
  if (!vouchers.length) {
    const stored = mergePartial((await readBooks(date.slice(0, 7)))?.vouchers ?? [], await readPartial(date.slice(0, 7))).vouchers.filter((v) => v.date === date).length;
    return res.json({ status: 'empty', date, total: 0, matched: 0, rows: [], storedThatDay: stored,
      detail: stored ? `Tally sent no vouchers for ${date}, but the stored copy has ${stored}. Check that the company is open in Tally, then try again.` : `Tally sent no vouchers for ${date}.` });
  }
  const savedToPartial = await addDayToPartial(date.replace(/-/g, ''), vouchers);
  const rows = vouchers.filter((v) => matches(v, q));
  res.json({ status: 'ok', date, asOf: new Date().toISOString(), savedToPartial, total: vouchers.length, matched: rows.length, rows: rows.slice(0, 400) });
}));

router.post('/books/ask', h(async (req, res) => {
  if (!isClaudeConfigured()) return res.status(503).json({ error: 'Claude is not connected on this server (ANTHROPIC_API_KEY).' });
  const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 4000) : '';
  if (!question) return res.status(400).json({ error: 'question is required' });
  const past = Array.isArray(req.body?.history) ? (req.body.history as { role?: string; content?: string }[]).slice(-8)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content!.slice(0, 6000) })) : [];
  const periods = await latestMonths(6);
  const [{ vouchers }, masters, rep] = await Promise.all([readVouchers(periods), readMasters(), health(3)]);
  const hits = findVouchers(vouchers, [question, ...past.filter((m) => m.role === 'user').map((m) => m.content)].join(' '), 80);
  const system = `You are the Tally expert for Heatronics Medical Devices Private Limited (TallyPrime). You help the accounts team understand and fix their books, in plain, short answers: what is wrong, why it matters, and exactly how to fix it in TallyPrime (menu path, keys, which ledger / voucher type). You only READ Tally — never suggest the MIS writes to it; the team makes the change in Tally themselves.
Ground every answer in the data below: name real ledgers and vouchers (date, type, number). If the data does not show it, say so and say what to pull or check. Amounts in ₹ with Indian grouping.
Standing rules from Hargun: Heatronics does not book RCM currently; Shopify and Claude/Anthropic bills are not booked for now; ask Hargun before deleting or merging anything.

=== STORED BOOKS ===
Months with Day Books: ${periods.join(', ') || 'none yet'}; masters taken ${masters?.asOf?.slice(0, 16) ?? 'never'}.

=== TALLY HEALTH (newest 3 months) ===
${rep.issues.map((i) => `- [${i.severity}] ${i.title}: ${i.count}. e.g. ${i.samples.slice(0, 5).map((s) => [s.date, s.type, s.number, s.party || s.ledger, s.detail].filter(Boolean).join(' ')).join(' / ')}`).join('\n') || 'No issues found (or no books stored yet).'}

=== VOUCHERS MATCHING THE QUESTION (${hits.length}) ===
${hits.map(voucherLine).join('\n') || 'None matched.'}

=== LEDGERS (name | group | GSTIN | registration | state | TDS | tax) ===
${ledgerListText(masters, 1500) || 'Not pulled yet.'}

=== HOW HEATRONICS BOOKS (Hargun's pattern) ===
${BUNDLED_HISTORY}`;
  const turns: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of [...past, { role: 'user' as const, content: question }]) {
    if (!turns.length && m.role !== 'user') continue; // must start with the user
    if (turns.length && turns[turns.length - 1].role === m.role) turns[turns.length - 1].content += `\n\n${m.content}`;
    else turns.push({ ...m });
  }
  const reply = await claudeChat({ system, messages: turns, feature: 'tally-ask', maxTokens: 4000 });
  res.json({ reply, vouchersUsed: hits.length, periods });
}));

// ---- Send to Tally (create vouchers; OFF until an admin turns it on; see connectors/tally/send.ts) -------------------------
const user = (req: Request) => (req as Request & { htxUser?: string }).htxUser;
router.get('/send/status', h(async (req, res) => {
  const sw = await readSwitch();
  const c = await creds();
  res.json({ enabled: sw.enabled && !killedByEnv(), switch: sw, killedByEnv: killedByEnv(), canTurnOn: isAdmin(user(req)), connected: !!(c.host || '').trim() });
}));
router.put('/send/switch', h(async (req, res) => {
  if (!isAdmin(user(req))) return res.status(403).json({ error: 'Only an admin can turn Send to Tally on or off.' });
  const enabled = req.body?.enabled === true;
  const sw = { enabled, by: user(req), at: new Date().toISOString() };
  await writeJson('tally/write-switch', sw);
  res.json({ ...sw, killedByEnv: killedByEnv() });
}));
router.post('/send', h(async (req, res) => {
  const sw = await readSwitch();
  if (!sw.enabled || killedByEnv()) return res.status(409).json({ error: 'Send to Tally is turned off. Download the XML and import it in Tally.' });
  const tool = String(req.body?.tool) as SendTool;
  const month = String(req.body?.month || '');
  if (!SEND_TOOLS.includes(tool)) return res.status(400).json({ error: 'tool' });
  if (!/^\d{4}-\d{2}$/.test(month) && month !== '') return res.status(400).json({ error: 'month=YYYY-MM' });
  const raw = Array.isArray(req.body?.items) ? req.body.items as Partial<SendItem>[] : [];
  if (!raw.length || raw.length > 400) return res.status(400).json({ error: 'Send 1 to 400 vouchers.' });
  const items: SendItem[] = [];
  for (const r of raw) {
    if (typeof r.xml !== 'string' || typeof r.key !== 'string' || typeof r.party !== 'string' || !DAY.test(String(r.date)) || typeof r.type !== 'string' || !Number.isFinite(Number(r.amount))) {
      return res.status(400).json({ error: 'Each voucher needs key, party, date (YYYY-MM-DD), type, amount and xml.' });
    }
    items.push({ key: r.key.slice(0, 200), label: typeof r.label === 'string' ? r.label.slice(0, 200) : undefined, ref: typeof r.ref === 'string' ? r.ref.slice(0, 100) : undefined, party: r.party.slice(0, 200), date: String(r.date), type: r.type.slice(0, 100), amount: Number(r.amount), xml: r.xml });
  }
  const c = await creds();
  if (!(c.host || '').trim()) return res.status(409).json({ error: 'Tally is not connected. Enter the host on Setup → Tally.' });
  try {
    res.json(await startSend(c, tool, month, items, user(req)));
  } catch (e) {
    res.status(409).json({ error: e instanceof Error ? e.message : String(e) });
  }
}));
router.get('/send/job/:id', h(async (req, res) => {
  const j = sendJob(String(req.params.id));
  if (j) return res.json(j);
  const log = await readLog(String(req.params.id).replace(/[^a-f0-9-]/gi, ''));
  return log ? res.json({ status: 'done', id: log.id, log }) : res.status(404).json({ error: 'No such send.' });
}));
router.get('/send/log', h(async (req, res) => {
  const tool = String(req.query.tool || '');
  const month = String(req.query.month || '');
  const rows = (await readIndex()).filter((r) => (!tool || r.tool === tool) && (!month || r.month === month));
  res.json({ rows: rows.slice(0, 50) });
}));

export default router;

// ---------------------------------------------------------------- ledger-name rules (client/src/data/monthClose/ledgerRules.ts)
// The rule table is data (objectStore `tally/ledger-rules`); matching runs in the browser with the same module the close uses.
// GET also hands over what to match: ledger master names, the newest stored P&L ledger rows, and voucher narrations on
// expense ledgers (brand / fundraising words are looked for client-side; nothing is changed in Tally).
const RULE_LINES = new Set(['rev_blinkit', 'rev_flipkart', 'pf_platform', 'nl_fundraising']);
export function cleanRules(input: unknown): { rules: Record<string, unknown>[]; dropped: string[] } {
  const rules: Record<string, unknown>[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(input) ? input.slice(0, 200) : []) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const id = String(r.id ?? '').trim().slice(0, 60);
    const pattern = String(r.pattern ?? '').trim().slice(0, 600);
    if (!id || !pattern || !RULE_LINES.has(String(r.line)) || seen.has(id)) { dropped.push(id || '(no id)'); continue; }
    try { new RegExp(pattern, 'i'); if (r.group) new RegExp(String(r.group), 'i'); } catch { dropped.push(`${id} (invalid pattern)`); continue; }
    seen.add(id);
    rules.push({ id, line: r.line, pattern, ...(r.group ? { group: String(r.group).slice(0, 120) } : {}), ...(r.note ? { note: String(r.note).slice(0, 200) } : {}), ...(r.enabled === false ? { enabled: false } : {}) });
  }
  return { rules, dropped };
}

router.get('/ledger-rules', h(async (_req, res) => {
  const [stored, masters, s] = await Promise.all([readJson<{ rules: unknown[] } | null>('tally/ledger-rules', null), readMasters(), readTallyState()]);
  const periods = Object.keys(s.months).sort().slice(-3);
  const pnl = (await Promise.all(periods.map(async (period) => ({ period, snap: await readTallySnapshot(period) }))))
    .filter((x) => x.snap).map((x) => ({ period: x.period, rows: (x.snap!.ledgerRows ?? []).map((r) => ({ name: r.name, amount: r.amount })) }));
  const books = await readVouchers(await latestMonths(3));
  const expense = new Set((masters?.ledgers ?? []).filter((l) => /expense/i.test(`${l.primary} ${l.group}`)).map((l) => l.name));
  const narrations = books.vouchers.filter((v) => !v.cancelled && !v.optional && v.narration.trim())
    .flatMap((v) => v.lines.filter((l) => expense.has(l.ledger) && l.amount > 0)
      .map((l) => ({ date: v.date, type: v.type, number: v.number, ledger: l.ledger, amount: l.amount, narration: v.narration.slice(0, 160) })))
    .slice(0, 3000);
  res.json({
    rules: stored?.rules ?? null,
    ledgers: (masters?.ledgers ?? []).map((l) => ({ name: l.name, group: l.group, primary: l.primary })),
    pnl, narrations, mastersAt: masters?.asOf ?? null,
  });
}));

router.put('/ledger-rules', h(async (req, res) => {
  if (req.body?.reset === true) { await writeJson('tally/ledger-rules', { rules: null, at: new Date().toISOString() }); return res.json({ ok: true, rules: null }); }
  const { rules, dropped } = cleanRules(req.body?.rules);
  if (!rules.length) return res.status(400).json({ error: 'No valid rule in the request.', dropped });
  await writeJson('tally/ledger-rules', { rules, at: new Date().toISOString() });
  res.json({ ok: true, rules, dropped });
}));
