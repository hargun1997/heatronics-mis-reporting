// Bank vouchers (/accounts/bank-vouchers, founder 4 Dec 2026; opens from Expense vouchers, palette-only).
// 3 steps as header tabs: Statement (upload the bank statement, month by month statement vs Tally) · Approve (one Payment /
// Receipt / Contra for each statement line Tally does not have) · Download (Tally XML + check guide).
// Matching and suggestions are pure (data/bankVouchers/model.ts); the stored Tally Day Books give the bank lines, open party
// bills and the ledgers used before for the same payee. Tally does not change until a person imports the XML.
import { SendToTally } from '../../components/accounts/SendToTally';
import { bankSendItems } from '../../data/tallySend/items';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Download, Upload } from 'lucide-react';
import { PageBody, PageHeader } from '../../components/ui/PageHeader';
import { BOOK_TABS, bookHref } from '../booking/bookTabs';
import { KpiTile } from '../../components/ui/KpiTile';
import { DataTable } from '../../components/ui/DataTable';
import { Empty, ErrorBox, InfoTip, Loading, Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill } from '../../components/ui/StatusPill';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { dayLabel, inrFull, inrShort } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import { mergeLines, parseStatement, type Cell, type StmtLine } from '../../data/bankVouchers/parse';
import { buildBankVoucher, matchLines, monthRows, type BankCtx, type BankVoucher, type Choice, type TallyBankLine } from '../../data/bankVouchers/model';
import { bankGuide, bankSteps, bankTallyXml, exportableBank, type GuideSheet } from '../../data/bankVouchers/exports';
import { exportFileName } from '../../utils/exportName';
import {
  getExport, getFile, keepFile, loadBankContext, loadTallyLines, loadWork, saveExport, saveWork,
  type BankContext, type ExportRef, type FileRef,
} from '../../data/bankVouchers/api';
import { BankVoucherDrawer } from './bankVoucherParts';
import { BANK_STATUS } from './bankStatus';

type Step = 'statement' | 'approve' | 'download';
type Filter = 'todo' | 'ready' | 'skip' | 'exported' | 'all';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const monthWords = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const timeWords = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function saveGuide(sheets: GuideSheet[], name: string) {
  const X = await loadXlsx();
  const wb = X.utils.book_new();
  for (const s of sheets) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(s.rows), s.name.slice(0, 31));
  X.writeFile(wb, name);
}
async function readRows(file: File): Promise<Cell[][]> {
  const X = await loadXlsx();
  const wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const rows: Cell[][] = [];
  for (const n of wb.SheetNames) rows.push(...X.utils.sheet_to_json<Cell[]>(wb.Sheets[n], { header: 1, raw: true, defval: '' }));
  return rows;
}
const cleanChoice = (c: Choice): Choice | null => {
  const x = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined && v !== false)) as Choice;
  return Object.keys(x).length ? x : null;
};

export function BankVouchersPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const step = (['statement', 'approve', 'download'].includes(params.get('step') ?? '') ? params.get('step') : 'statement') as Step;
  const go = (s: Step) => setParams((p) => { p.set('step', s); return p; }, { replace: true });

  const [context, setContext] = useState<BankContext | null>(null);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const banks = useMemo(() => (context?.banks ?? []).filter((b) => b.kind !== 'cash'), [context]);
  const bank = params.get('bank') && banks.some((b) => b.name === params.get('bank')) ? params.get('bank')! : banks[0]?.name ?? '';
  const setBank = (b: string) => setParams((p) => { p.set('bank', b); return p; }, { replace: true });

  const [lines, setLines] = useState<StmtLine[]>([]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [files, setFiles] = useState<FileRef[]>([]);
  const [exportsDone, setExportsDone] = useState<ExportRef[]>([]);
  const [tally, setTally] = useState<TallyBankLine[]>([]);
  const [periods, setPeriods] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [reading, setReading] = useState(0);
  const [filter, setFilter] = useState<Filter>('todo');
  const [openId, setOpenId] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lastSaved = useRef('');
  const linesRef = useRef<StmtLine[]>([]);
  useEffect(() => { linesRef.current = lines; }, [lines]);

  useEffect(() => { loadBankContext().then((c) => { setContext(c); setCtxError(null); }).catch((e: Error) => setCtxError(e.message)); }, []);

  const load = useCallback(() => {
    if (!bank) return;
    Promise.all([loadWork(bank), loadTallyLines(bank)]).then(([w, t]) => {
      setLoadError(null);
      setLines(w.lines ?? []); setChoices(w.choices ?? {}); setFiles(w.files ?? []); setExportsDone(w.exports ?? []);
      setSavedAt(w.savedAt || null);
      setTally(t.lines ?? []); setPeriods(t.periods ?? []);
      lastSaved.current = JSON.stringify([w.lines ?? [], w.choices ?? {}]);
      setLoaded(bank);
    }).catch((e: Error) => setLoadError(e.message));
  }, [bank]);
  useEffect(load, [load]);

  useEffect(() => {
    if (loaded !== bank) return;
    const now = JSON.stringify([lines, choices]);
    if (now === lastSaved.current) return;
    const t = setTimeout(() => {
      saveWork(bank, { lines, choices }).then((r) => { lastSaved.current = now; setSavedAt(r.savedAt); }).catch((e: Error) => toast(`Not saved: ${e.message}`));
    }, 1500);
    return () => clearTimeout(t);
  }, [lines, choices, loaded, bank]);

  const ctx: BankCtx | null = useMemo(() => (context ? {
    bank, banks: context.banks, rules: context.rules, openBills: context.openBills, ledgers: context.ledgers,
    billWise: new Set(context.billWise), chargesLedger: context.chargesLedger,
  } : null), [context, bank]);

  const covered = useMemo(() => new Set(periods), [periods]);
  const match = useMemo(() => matchLines(lines, tally), [lines, tally]);
  const months = useMemo(() => monthRows(lines, tally, match), [lines, tally, match]);
  const vouchers = useMemo(() => (ctx ? lines.filter((s) => !match.stmt.has(s.id)).map((s): BankVoucher => {
    const v = buildBankVoucher(s, ctx, choices[s.id], context?.voucherTypes ?? []);
    if (!covered.has(s.date.slice(0, 7)) && v.status !== 'exported' && v.status !== 'skip') {
      return { ...v, status: v.status === 'ready' ? 'ready' : 'check', issues: [`Tally books for ${monthWords(s.date.slice(0, 7))} are not stored here. Check in Tally that this line is not booked.`, ...v.issues] };
    }
    return v;
  }) : []), [lines, match, ctx, choices, context, covered]);

  const n = {
    todo: vouchers.filter((v) => v.status === 'check' || v.status === 'review').length,
    check: vouchers.filter((v) => v.status === 'check').length,
    ready: vouchers.filter((v) => v.status === 'ready').length,
    skip: vouchers.filter((v) => v.status === 'skip').length,
    exported: vouchers.filter((v) => v.status === 'exported').length,
  };
  const inFile = exportableBank(vouchers);
  const inTotal = inFile.reduce((a, v) => a + Math.abs(v.stmt.amount), 0);
  const shown = vouchers.filter((v) => filter === 'all' || (filter === 'todo' ? v.status === 'check' || v.status === 'review' : v.status === filter));
  const range = lines.length ? `${dayLabel(lines[0].date)} to ${dayLabel(lines[lines.length - 1].date)}` : '';
  const extra = match.unmatchedTally.filter((t) => lines.length && t.date >= lines[0].date && t.date <= lines[lines.length - 1].date);

  // --- choices --------------------------------------------------------------------------------------------------------------
  const setChoice = (id: string, change: (c: Choice) => Choice) => setChoices((cur) => {
    const next = cleanChoice(change(cur[id] ?? {}));
    const x = { ...cur };
    if (next) x[id] = next; else delete x[id];
    return x;
  });
  const nextTodo = (after: string) => {
    const order = shown.map((v) => v.id);
    const at = order.indexOf(after);
    const list = vouchers.filter((v) => (v.status === 'check' || v.status === 'review') && v.id !== after);
    return list.find((v) => order.indexOf(v.id) > at)?.id ?? list[0]?.id ?? null;
  };
  const approve = (id: string) => { setChoice(id, (c) => ({ ...c, approved: true, skipped: undefined })); setOpenId(nextTodo(id)); };
  const unapprove = (id: string) => setChoice(id, (c) => ({ ...c, approved: undefined }));
  const skip = (id: string) => { setChoice(id, (c) => ({ ...c, skipped: true, approved: undefined, book: undefined })); setOpenId(null); };
  const book = (id: string) => setChoice(id, (c) => ({ ...c, skipped: undefined, book: true }));
  /** Any change takes the approval away. null = back to the suggestion. */
  const change = (id: string, c: Partial<Choice> | null) => setChoice(id, (cur) => (c
    ? { ...cur, ...c, approved: undefined }
    : { book: cur.book, skipped: cur.skipped, exportedIn: cur.exportedIn }));
  const putBack = async (id: string) => {
    if (!(await confirmDialog({ title: 'Put this line back in the next XML?', body: 'Do this only if the old XML was not imported into Tally. Else the line is booked twice.', confirm: 'Put back' }))) return;
    setChoice(id, (c) => ({ ...c, exportedIn: undefined }));
    setOpenId(null);
  };

  // --- files ----------------------------------------------------------------------------------------------------------------
  const addFiles = async (list: FileList) => {
    if (!bank) return;
    for (const f of [...list]) {
      if (/\.pdf$/i.test(f.name)) { toast(`${f.name}: a PDF cannot be read. Download the statement as Excel or CSV from net banking.`); continue; }
      setReading((x) => x + 1);
      try {
        const got = parseStatement(await readRows(f), f.name);
        if (got.error || !got.lines.length) { toast(`${f.name}: ${got.error ?? 'No statement lines found.'}`); continue; }
        const m = mergeLines(linesRef.current, got.lines);
        linesRef.current = m.lines;
        setLines(m.lines);
        const added = m.added;
        const from = got.lines[0].date, to = got.lines[got.lines.length - 1].date;
        toast(`${f.name}: ${plural(got.lines.length, 'line')} read, ${added || 'none'} new.`);
        keepFile(bank, f, { lines: got.lines.length, from, to }).then((ref) => setFiles((cur) => [...cur, ref]))
          .catch((e: Error) => toast(`The original file was not kept: ${e.message}`));
      } catch (e) {
        toast(`${f.name}: ${e instanceof Error ? e.message : 'The file did not read.'}`);
      } finally { setReading((x) => x - 1); }
    }
  };
  const openOriginal = async (f: FileRef) => {
    try {
      const x = await getFile(bank, f.id);
      save(x.name, Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0)), x.mime || 'application/octet-stream');
    } catch (e) { toast(e instanceof Error ? e.message : 'The file did not download.'); }
  };
  const clearLines = async () => {
    if (!(await confirmDialog({ title: `Clear the statement of ${bank}?`, body: 'This removes every statement line and choice from the page. The original files and the XML history stay stored. Tally does not change.', confirm: 'Clear', danger: true }))) return;
    setLines([]); setChoices((cur) => Object.fromEntries(Object.entries(cur).filter(([, c]) => c.exportedIn)));
  };

  // --- downloads ------------------------------------------------------------------------------------------------------------
  const exportNow = async (withGuide: boolean) => {
    if (!inFile.length) return;
    const xml = bankTallyXml(vouchers);
    const guide = bankGuide(bank, vouchers, months, extra);
    const ids = inFile.map((v) => v.id);
    const i = exportsDone.length + 1;
    const nameOf = (what: 'Tally XML' | 'Check guide') => exportFileName({ prefix: bank, parties: inFile.map((v) => v.ledger ?? ''), dates: inFile.map((v) => v.stmt.date), count: inFile.length, what });
    save(`${nameOf('Tally XML')}.xml`, xml, 'application/xml');
    if (withGuide) await saveGuide(guide, `${nameOf('Check guide')}.xlsx`);
    try {
      const ref = await saveExport(bank, { xml, guide, ids, total: inTotal });
      setExportsDone((cur) => [...cur, ref]);
      setChoices((cur) => { const x = { ...cur }; for (const id of ids) x[id] = { ...x[id], exportedIn: { id: ref.id, at: ref.at } }; return x; });
      toast(`XML ${i} with ${plural(ids.length, 'voucher')} downloaded and kept. These lines stay out of the next XML.`);
    } catch (e) {
      toast(`Downloaded, but not kept: ${e instanceof Error ? e.message : 'save failed'}. Do not import it twice.`);
    }
  };
  const recordSent = async (keys: string[]) => {
    const done = new Set(keys);
    const sent = inFile.filter((v) => done.has(v.id));
    try {
      const ref = await saveExport(bank, { xml: bankTallyXml(sent), guide: bankGuide(bank, sent, months, extra), ids: keys, total: sent.reduce((a, v) => a + Math.max(0, ...v.lines.map((l) => Math.abs(l.amount))), 0) });
      setExportsDone((cur) => [...cur, ref]);
      setChoices((cur) => { const x = { ...cur }; for (const id of keys) x[id] = { ...x[id], exportedIn: { id: ref.id, at: ref.at } }; return x; });
    } catch (e) { toast(`Sent to Tally, but the record was not kept: ${e instanceof Error ? e.message : 'save failed'}.`); }
  };
  const pastDownload = async (r: ExportRef, what: 'xml' | 'guide', i: number) => {
    try {
      const x = await getExport(bank, r.id);
      const name = exportFileName({ prefix: `${bank} bank vouchers ${i}`, parties: [], dates: [], count: r.ids?.length ?? 0, what: what === 'xml' ? 'Tally XML' : 'Check guide', at: new Date(r.at) });
      if (what === 'xml') save(`${name}.xml`, x.xml, 'application/xml');
      else await saveGuide(x.guide, `${name}.xlsx`);
    } catch (e) { toast(e instanceof Error ? e.message : 'The file did not download.'); }
  };

  // --- render ---------------------------------------------------------------------------------------------------------------
  const open = vouchers.find((v) => v.id === openId) ?? null;
  const primary = step === 'statement'
    ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => go('approve')} disabled={!lines.length}>Next: Approve</Button>
    : step === 'approve'
      ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => go('download')}>Next: Download</Button>
      : <Button variant="primary" icon={<Download size={16} />} onClick={() => void exportNow(true)} disabled={!inFile.length}>Download both files</Button>;
  const status = reading ? <StatusPill toneName="info" dot>Reading {reading}</StatusPill>
    : !context ? <StatusPill toneName="neutral" dot>Opening</StatusPill>
      : <StatusPill toneName={periods.length ? 'positive' : 'warning'} dot>
        {periods.length ? `Tally books ${monthWords(periods[0])} to ${monthWords(periods[periods.length - 1])}` : 'No Tally books stored'}{savedAt ? ` · Saved ${timeWords(savedAt)}` : ''}
      </StatusPill>;

  if (ctxError) return <><PageHeader title="Bank vouchers" tabs={BOOK_TABS} tab="bank" onTab={(id) => nav(bookHref(id))} /><PageBody><ErrorBox onRetry={() => window.location.reload()}>The Tally bank ledgers did not load. {ctxError}</ErrorBox></PageBody></>;

  return (
    <>
      <PageHeader
        title="Bank vouchers"
        status={status}
        description="Upload a bank statement. Approve a voucher for each line Tally does not have. Download the Tally XML and the check guide."
        help={<ul className="list-disc space-y-1 pl-4">
          <li>Each statement line is matched to a Tally line on the same bank: same amount, Tally date up to 7 days before or 3 days after.</li>
          <li>A line with no match gets a Payment, Receipt or Contra. A person approves each one. Only approved vouchers go in the XML.</li>
          <li>A payment of an open party bill goes to the party against that bill, not to the expense ledger.</li>
          <li>Easebuzz, Shiprocket, Amazon, Flipkart and Snapmint payouts are not booked here. The plugin books them.</li>
          <li>Money from our own other bank is not booked here. Book it from the statement of the bank that paid.</li>
          <li>Every uploaded file and every XML you download is kept. Lines in an XML stay out of the next one.</li>
        </ul>}
        actions={<>
          <label className="sr-only" htmlFor="bv-bank">Bank</label>
          <select id="bv-bank" value={bank} onChange={(e) => setBank(e.target.value)} disabled={!banks.length || reading > 0}
            className="min-h-10 max-w-64 rounded-lg border border-slate-200 bg-white px-3 text-sm">
            {!banks.length && <option value="">No bank ledger in Tally</option>}
            {banks.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
          </select>
          {primary}
        </>}
        tabs={BOOK_TABS}
        tab="bank"
        onTab={(id) => nav(bookHref(id))}
      />
      <PageBody>
        <div className="mb-4">
          <SegmentedControl aria-label="Step" value={step} onChange={(s: Step) => go(s)} options={[
            { id: 'statement', label: `1. Statement · ${lines.length}` },
            { id: 'approve', label: `2. Approve · ${n.todo}` },
            { id: 'download', label: '3. Download' },
          ]} />
        </div>
        {!context ? <Loading label="Opening the Tally bank ledgers" />
          : !banks.length ? <Empty title="No bank ledger found" hint="The stored Tally masters have no ledger under Bank Accounts or Bank OD A/c. Pull Tally on the Tally health page." />
            : loadError ? <ErrorBox onRetry={load}>The saved work for {bank} did not load. {loadError}</ErrorBox>
              : loaded !== bank ? <Loading label={`Opening ${bank}`} />
                : <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <KpiTile label="Statement lines" value={lines.length} sub={range || 'No statement yet'} />
                    <KpiTile label="Already in Tally" value={match.stmt.size} sub={`${months.reduce((a, m) => a + m.reconciled, 0)} reconciled in Tally`} />
                    <KpiTile label="To approve" value={n.todo} tone={n.check ? 'warning' : 'default'} sub={`${n.check} to check · ${n.skip} not booked`} />
                    <KpiTile label="Approved for XML" value={inrShort(inTotal)} sub={plural(inFile.length, 'voucher')} />
                  </div>

                  {step === 'statement' && (
                    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                      <div className="space-y-4">
                        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                          onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); }}
                          className={`rounded-xl border border-dashed p-4 transition-colors ${over ? 'border-accent-500 bg-accent-50' : 'border-slate-300 bg-white'}`}>
                          <p className="text-sm font-semibold text-slate-900">Drop the {bank} statement here</p>
                          <p className="mt-1 text-xs text-slate-600">Excel or CSV from net banking. Many files are fine. A line read twice is kept once.</p>
                          <div className="mt-3 flex gap-2">
                            <Button size="sm" icon={<Upload size={14} />} onClick={() => input.current?.click()}>Add statement</Button>
                            {lines.length > 0 && <Button size="sm" variant="text" onClick={() => void clearLines()}>Clear</Button>}
                          </div>
                          <input ref={input} type="file" multiple accept=".xls,.xlsx,.csv" className="hidden"
                            onChange={(e) => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value = ''; }} />
                        </div>
                        <Panel title="Files kept" count={files.length}>
                          {files.length ? (
                            <ul className="divide-y divide-slate-200">
                              {files.map((f) => (
                                <li key={f.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                                  <span className="min-w-0"><span className="block truncate font-medium text-slate-900">{f.name}</span>
                                    <span className="text-xs text-slate-600">{plural(f.lines, 'line')} · {f.from ? `${dayLabel(f.from)} to ${dayLabel(f.to)}` : ''} · {stamp(f.at)}</span></span>
                                  <Button size="sm" variant="text" onClick={() => void openOriginal(f)}>Original</Button>
                                </li>
                              ))}
                            </ul>
                          ) : <p className="text-sm text-slate-600">No file yet. Each uploaded file is kept here.</p>}
                        </Panel>
                      </div>
                      <div className="space-y-4 lg:col-span-2">
                        <Panel title="Statement vs Tally by month" count={months.length} flush
                          action={<InfoTip label="How to read this">Not in Tally = statement lines with no Tally voucher. In Tally only = Tally lines with no statement line: wrong bank, wrong amount or a duplicate.</InfoTip>}>
                          <DataTable label="Statement vs Tally" rows={months} rowKey={(m) => m.month} minWidth={760}
                            empty="Upload a statement to see each month."
                            columns={[
                              { key: 'month', label: 'Month', main: true, cell: (m) => <span>{monthWords(m.month)}{!covered.has(m.month) && <span className="block text-xs text-amber-700">Tally books not stored</span>}</span> },
                              { key: 'stmt', label: 'Statement', num: true, cell: (m) => <span><span className="block">{plural(m.stmtLines, 'line')}</span><span className="text-xs text-slate-500">+{inrShort(m.stmtIn)} / −{inrShort(m.stmtOut)}</span></span> },
                              { key: 'tally', label: 'Tally', num: true, wideOnly: true, cell: (m) => <span><span className="block">{plural(m.tallyLines, 'line')}</span><span className="text-xs text-slate-500">+{inrShort(m.tallyIn)} / −{inrShort(m.tallyOut)}</span></span> },
                              { key: 'matched', label: 'Matched', num: true, cell: (m) => <span><span className="block">{m.matched}</span><span className="text-xs text-slate-500">{m.reconciled} reconciled</span></span> },
                              { key: 'missing', label: 'Not in Tally', num: true, emph: true, cell: (m) => (m.missing ? <span><span className="block">{m.missing}</span><span className="text-xs text-slate-500">{inrShort(m.missingAmt)}</span></span> : '0') },
                              { key: 'extra', label: 'In Tally only', num: true, cell: (m) => (m.extra ? <span><span className="block">{m.extra}</span><span className="text-xs text-slate-500">{inrShort(m.extraAmt)}</span></span> : '0') },
                              { key: 'close', label: 'Closing (₹)', num: true, wideOnly: true, quiet: true, cell: (m) => (m.closingStmt !== null ? inrShort(m.closingStmt) : '–') },
                            ]} />
                        </Panel>
                        {extra.length > 0 && (
                          <Panel title="In Tally, not on the statement" count={extra.length} flush>
                            <DataTable label="In Tally only" rows={extra} rowKey={(t) => t.guid} limit={6} minWidth={640}
                              columns={[
                                { key: 'date', label: 'Date', main: true, cell: (t) => <span><span className="block">{dayLabel(t.date)}</span><span className="text-xs text-slate-500">{t.type} {t.number}</span></span> },
                                { key: 'other', label: 'Other side', cell: (t) => t.other.join(', ') },
                                { key: 'amt', label: 'Amount (₹)', num: true, emph: true, cell: (t) => (t.amount > 0 ? `+${inrFull(t.amount)}` : `−${inrFull(-t.amount)}`) },
                              ]} />
                          </Panel>
                        )}
                      </div>
                    </div>
                  )}

                  {step === 'approve' && (
                    <Panel className="mt-4" title="Lines Tally does not have" count={shown.length} flush
                      action={<SegmentedControl size="sm" aria-label="Show" value={filter} onChange={setFilter} options={[
                        { id: 'todo', label: `To approve ${n.todo}` },
                        { id: 'ready', label: `Approved ${n.ready}` },
                        { id: 'skip', label: `Not booked ${n.skip}` },
                        { id: 'exported', label: `In XML ${n.exported}` },
                        { id: 'all', label: 'All' },
                      ]} />}>
                      {shown.length ? (
                        <DataTable label="Bank vouchers" rows={shown} rowKey={(v) => v.id} onRow={(v) => setOpenId(v.id)} minWidth={820}
                          columns={[
                            { key: 'date', label: 'Date', cell: (v) => dayLabel(v.stmt.date) },
                            { key: 'line', label: 'Statement line', main: true, cell: (v) => <span className="block max-w-md truncate font-mono text-xs text-slate-800" title={v.stmt.narration}>{v.stmt.narration || v.stmt.ref}</span> },
                            { key: 'ledger', label: 'Voucher', cell: (v) => <span><span className="block text-slate-900">{v.ledger ?? 'Pick a ledger'}</span><span className="text-xs text-slate-500">{v.type}{v.changed ? ' · changed' : ''}</span></span> },
                            { key: 'amt', label: 'Amount (₹)', num: true, cell: (v) => (v.stmt.amount > 0 ? `+${inrFull(v.stmt.amount)}` : `−${inrFull(-v.stmt.amount)}`) },
                            { key: 'status', label: 'Status', emph: true, cell: (v) => <StatusPill size="sm" toneName={BANK_STATUS[v.status].tone} dot>{BANK_STATUS[v.status].word}</StatusPill> },
                          ]} />
                      ) : <div className="p-4"><Empty title={!lines.length ? 'No statement yet' : filter === 'todo' ? 'Nothing to approve' : 'No lines'}
                        hint={!lines.length ? 'Go to step 1 and upload the statement.' : filter === 'todo' ? 'Every line is in Tally, approved or set aside. Go to step 3.' : undefined} /></div>}
                    </Panel>
                  )}

                  {step === 'download' && (
                    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                      <div className="space-y-4">
                        <Panel title="Two files">
                          <ul className="space-y-3">
                            <li className="flex items-center justify-between gap-3">
                              <span className="text-sm text-slate-800"><span className="block font-semibold text-slate-900">Tally XML</span>{plural(inFile.length, 'voucher')}, reconciled on the statement date</span>
                              <Button size="sm" icon={<Download size={14} />} onClick={() => void exportNow(false)} disabled={!inFile.length}>XML</Button>
                            </li>
                            <li className="flex items-center justify-between gap-3">
                              <span className="text-sm text-slate-800"><span className="block font-semibold text-slate-900">Or send to Tally</span>Makes the vouchers in Tally, no import</span>
                              <SendToTally tool="bank" month={(inFile[0]?.stmt.date ?? '').slice(0, 7)} items={bankSendItems(inFile)} onCreated={recordSent} />
                            </li>
                            <li className="flex items-center justify-between gap-3">
                              <span className="text-sm text-slate-800"><span className="block font-semibold text-slate-900">Check guide</span>Excel, 5 sheets, with the month view</span>
                              <Button size="sm" icon={<Download size={14} />} onClick={() => void saveGuide(bankGuide(bank, vouchers, months, extra), `Bank check guide ${bank}.xlsx`)} disabled={!lines.length}>Excel</Button>
                            </li>
                          </ul>
                          {n.todo + n.skip > 0 && <p className="mt-3 text-xs text-slate-600">Only approved vouchers go in the XML. Out of it: {n.todo} not approved, {n.skip} not booked.</p>}
                        </Panel>
                        <Panel title="XML files downloaded" count={exportsDone.length}>
                          {exportsDone.length ? (
                            <ul className="divide-y divide-slate-200">
                              {exportsDone.map((r, i) => (
                                <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                                  <span className="min-w-0"><span className="block font-medium text-slate-900">XML {i + 1} · {stamp(r.at)}</span>
                                    <span className="text-xs text-slate-600">{plural(r.vouchers, 'voucher')} · {inrShort(r.total)}{r.by ? ` · ${r.by}` : ''}</span></span>
                                  <span className="flex shrink-0 gap-1">
                                    <Button size="sm" variant="text" onClick={() => void pastDownload(r, 'xml', i + 1)}>XML</Button>
                                    <Button size="sm" variant="text" onClick={() => void pastDownload(r, 'guide', i + 1)}>Guide</Button>
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : <p className="text-sm text-slate-600">No XML downloaded for {bank} yet. Each download is kept here.</p>}
                        </Panel>
                      </div>
                      <div className="space-y-4 lg:col-span-2">
                        <Panel title="Import and check">
                          <ol className="space-y-2">
                            {bankSteps(bank, inFile, vouchers.filter((v) => v.status === 'skip' && v.suggestion.skip).length).map((s, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{s}</li>)}
                          </ol>
                        </Panel>
                        <Panel title="Vouchers in the XML" count={inFile.length} flush>
                          <DataTable label="Vouchers in the XML" rows={inFile} rowKey={(v) => v.id} limit={8} empty="No approved voucher yet."
                            columns={[
                              { key: 'date', label: 'Date', cell: (v) => dayLabel(v.stmt.date) },
                              { key: 'type', label: 'Type', quiet: true, cell: (v) => v.voucherType },
                              { key: 'ledger', label: 'Ledger', main: true, cell: (v) => v.ledger },
                              { key: 'amt', label: 'Amount (₹)', num: true, emph: true, cell: (v) => (v.stmt.amount > 0 ? `+${inrFull(v.stmt.amount)}` : `−${inrFull(-v.stmt.amount)}`) },
                            ]} />
                        </Panel>
                      </div>
                    </div>
                  )}
                </>}
      </PageBody>
      <datalist id="bv-ledgers">{(context?.ledgers ?? []).map((l) => <option key={l.name} value={l.name} />)}</datalist>
      <BankVoucherDrawer v={open} bank={bank} left={n.todo - (open && (open.status === 'check' || open.status === 'review') ? 1 : 0)}
        bills={context?.openBills ?? []} voucherTypes={context?.voucherTypes ?? []}
        onClose={() => setOpenId(null)} onChoice={change} onApprove={approve} onUnapprove={unapprove} onSkip={skip} onBook={book}
        onNext={() => setOpenId(nextTodo(openId ?? ''))} onPutBack={(id) => void putBack(id)} />
    </>
  );
}

export default BankVouchersPage;
