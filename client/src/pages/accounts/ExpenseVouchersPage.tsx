// Expense vouchers (/accounts/expense-vouchers, founder 4 Dec 2026; opens from Book an invoice, palette-only).
// 3 steps as header tabs: Upload (files per head) · Check (one voucher per bill, GST / RCM found from the two GSTINs) ·
// Download (Tally XML + check guide). Expense parts only. UI stage: bills come from sampleBills() until the server reader
// (AI read of each PDF + past vouchers from the stored Day Books) is built; the page says "Sample data" while so.
// Data: data/expenseVouchers/model.ts (pure), data/expenseVouchers/exports.ts (XML + guide).
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Download, FileText, Upload, X } from 'lucide-react';
import { PageBody, PageHeader } from '../../components/ui/PageHeader';
import { KpiTile } from '../../components/ui/KpiTile';
import { DataTable } from '../../components/ui/DataTable';
import { Drawer } from '../../components/ui/overlays';
import { Empty, InfoTip, Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill, type PillTone } from '../../components/ui/StatusPill';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { toast } from '../../components/ui/feedback';
import { dayLabel, inrFull, inrShort } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import {
  balanced, buildVouchers, checkSteps, crTotal, drTotal, gstOf, HEADS, headSums, ledgerMoves, SAMPLE_MONTH, sampleBills,
  SETTLE_WORDS, stateOf, TAX_WORDS, type Bill, type Head, type Voucher, type VoucherStatus,
} from '../../data/expenseVouchers/model';
import { checkGuide, exportable, tallyXml } from '../../data/expenseVouchers/exports';

type Step = 'upload' | 'check' | 'download';
type Filter = 'check' | 'ready' | 'skip' | 'all';
interface UpFile { name: string; size: number; headId: string; state: 'read' | 'waiting' }

const STATUS: Record<VoucherStatus, { word: string; tone: PillTone }> = {
  ready: { word: 'Ready', tone: 'positive' },
  check: { word: 'Check', tone: 'warning' },
  skip: { word: 'Not booked', tone: 'neutral' },
};
const TAX_TONE: Record<Voucher['tax']['kind'], PillTone> = {
  igst: 'info', 'cgst-sgst': 'info', 'rcm-igst': 'brand', 'rcm-cgst-sgst': 'brand', none: 'neutral',
};
const monthWords = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------------------------------------------------------

function HeadCard({ head, files, bills, toCheck, onAdd, onOpen }: {
  head: Head; files: UpFile[]; bills: number; toCheck: number; onAdd: (h: string, f: FileList) => void; onOpen: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pill = !files.length
    ? <StatusPill size="sm" dot>No files</StatusPill>
    : toCheck
      ? <StatusPill size="sm" toneName="warning" dot>{toCheck} to check</StatusPill>
      : files.some((f) => f.state === 'waiting')
        ? <StatusPill size="sm" toneName="info" dot>Waiting to read</StatusPill>
        : <StatusPill size="sm" toneName="positive" dot>Read</StatusPill>;
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) onAdd(head.id, e.dataTransfer.files); }}
      className={`flex min-h-32 flex-col rounded-xl border bg-white p-3 transition-colors ${over ? 'border-accent-500 bg-accent-50' : files.length ? 'border-slate-200' : 'border-dashed border-slate-300'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-900">{head.label}</p>
          <p className="truncate text-xs text-slate-600">{head.files}</p>
        </div>
        {pill}
      </div>
      <div className="mt-auto flex items-end justify-between gap-2 pt-3">
        <p className="text-2xl font-semibold tabular-nums text-slate-900">
          {files.length}<span className="ml-1 text-xs font-normal text-slate-600">{files.length === 1 ? 'file' : 'files'} · {plural(bills, 'bill')}</span>
        </p>
        <div className="flex gap-1">
          {files.length > 0 && <Button size="sm" variant="text" onClick={onOpen}>Open</Button>}
          <Button size="sm" icon={<Upload size={14} />} onClick={() => input.current?.click()}>Add</Button>
        </div>
      </div>
      <input ref={input} type="file" multiple accept=".pdf,image/*" className="hidden"
        onChange={(e) => { if (e.target.files?.length) onAdd(head.id, e.target.files); e.target.value = ''; }} />
    </div>
  );
}

function VoucherDrawer({ v, onClose, onAccept, onSkip, onLedger }: {
  v: Voucher | null; onClose: () => void; onAccept: (id: string) => void; onSkip: (id: string) => void; onLedger: (id: string, l: string) => void;
}) {
  if (!v) return null;
  const b = v.bill;
  const exp = v.lines.find((l) => l.kind === 'expense');
  const choices = [...new Set([exp?.ledger, v.head.expenseLedger, b.pastLedger?.ledger].filter(Boolean) as string[])];
  return (
    <Drawer open onClose={onClose} width={560} title={b.supplier} subtitle={`Bill ${b.billNo} · ${dayLabel(b.date)}`}
      badges={<><StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill><StatusPill size="sm" toneName={TAX_TONE[v.tax.kind]}>{TAX_WORDS[v.tax.kind]}</StatusPill></>}
      footer={v.status === 'skip' ? <Button onClick={onClose}>Close</Button> : <>
        <Button onClick={() => onSkip(v.id)}>Do not book</Button>
        <Button variant="primary" icon={<Check size={16} />} disabled={!balanced(v)} onClick={() => onAccept(v.id)}>
          {v.status === 'ready' ? 'Keep in file' : 'Accept voucher'}
        </Button>
      </>}>
      <div className="space-y-4">
        {v.issues.length > 0 && (
          <Panel title="Check these" count={v.issues.length}>
            <ol className="space-y-2">
              {v.issues.map((t, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{t}</li>)}
            </ol>
          </Panel>
        )}
        <Panel title="Read from the bill" action={<span className="flex items-center gap-1 text-xs text-slate-600"><FileText size={14} />{b.file}{b.page ? ` · page ${b.page}` : ''}</span>}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-600">Supplier GSTIN</dt><dd className="font-mono text-slate-900">{b.supplierGstin ?? (b.foreign ? 'Outside India' : 'None')}<span className="block font-sans text-xs text-slate-600">{stateOf(b.supplierGstin) ?? ''}</span></dd>
            <dt className="text-slate-600">Billed to</dt><dd className="font-mono text-slate-900">{b.billedToGstin ?? 'Not shown'}<span className="block font-sans text-xs text-slate-600">{stateOf(b.billedToGstin) ?? ''}</span></dd>
            <dt className="text-slate-600">Taxable</dt><dd className="tabular-nums">{inrFull(b.taxable)}</dd>
            <dt className="text-slate-600">GST on bill</dt><dd className="tabular-nums">{inrFull(gstOf(b))}</dd>
            <dt className="text-slate-600">Bill total</dt><dd className="font-semibold tabular-nums">{inrFull(b.total)}</dd>
            <dt className="text-slate-600">Settled as</dt><dd>{SETTLE_WORDS[v.head.settle]}</dd>
          </dl>
          <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800"><span className="font-semibold">{TAX_WORDS[v.tax.kind]}: </span>{v.tax.why}</p>
        </Panel>
        <Panel title={`Voucher · ${v.voucherType}`} flush
          action={balanced(v) ? <StatusPill size="sm" toneName="positive" dot>Debit = Credit</StatusPill> : <StatusPill size="sm" toneName="critical" dot>Not balanced</StatusPill>}>
          <DataTable label="Voucher lines" limit={0} rowKey={(l, i) => l.ledger + i} rows={v.lines}
            columns={[
              { key: 'ledger', label: 'Ledger', main: true, cell: (l) => l.ledger },
              { key: 'dr', label: 'Debit (₹)', num: true, cell: (l) => (l.side === 'Dr' ? inrFull(l.amount) : '') },
              { key: 'cr', label: 'Credit (₹)', num: true, cell: (l) => (l.side === 'Cr' ? inrFull(l.amount) : '') },
            ]}
            total={{ ledger: 'Total', dr: inrFull(drTotal(v)), cr: inrFull(crTotal(v)) }} />
          <div className="border-t border-slate-200 p-4">
            <label className="block text-label font-medium text-slate-700" htmlFor="exp-ledger">Expense ledger</label>
            <select id="exp-ledger" value={exp?.ledger} onChange={(e) => onLedger(v.id, e.target.value)}
              className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm">
              {choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <p className="mt-1 text-xs text-slate-600">
              {b.pastLedger ? `Used in ${b.pastLedger.count} past vouchers of this party.` : 'No past voucher of this party. Head default used.'}
            </p>
          </div>
        </Panel>
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------

export function ExpenseVouchersPage() {
  const [params, setParams] = useSearchParams();
  const step = (['upload', 'check', 'download'].includes(params.get('step') ?? '') ? params.get('step') : 'upload') as Step;
  const go = (s: Step) => setParams((p) => { p.set('step', s); return p; }, { replace: true });

  const [month, setMonth] = useState(SAMPLE_MONTH);
  const [bills, setBills] = useState<Bill[]>(() => sampleBills());
  const [files, setFiles] = useState<UpFile[]>(() => {
    const seen = new Set<string>();
    return sampleBills().filter((b) => !seen.has(b.file) && seen.add(b.file)).map((b) => ({ name: b.file, size: 0, headId: b.headId, state: 'read' as const }));
  });
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>('check');
  const [openId, setOpenId] = useState<string | null>(null);
  const [openHead, setOpenHead] = useState<string | null>(null);
  const sample = true; // until the server reader is built

  const vouchers = useMemo(() => buildVouchers(bills).map((v): Voucher => {
    if (skipped.has(v.id)) return { ...v, status: 'skip' };
    if (accepted.has(v.id) && v.status === 'check') return { ...v, status: 'ready' };
    return v;
  }), [bills, accepted, skipped]);

  const n = {
    check: vouchers.filter((v) => v.status === 'check').length,
    ready: vouchers.filter((v) => v.status === 'ready').length,
    skip: vouchers.filter((v) => v.status === 'skip').length,
  };
  const inFile = exportable(vouchers);
  const total = inFile.reduce((a, v) => a + v.bill.total, 0);
  const label = monthWords(month);

  const addFiles = (headId: string, list: FileList) => {
    const add = [...list].map((f) => ({ name: f.name, size: f.size, headId, state: 'waiting' as const }));
    setFiles((cur) => [...cur.filter((x) => !add.some((a) => a.name === x.name && a.headId === headId)), ...add]);
    toast(`${add.length} file${add.length > 1 ? 's' : ''} added to ${HEADS.find((h) => h.id === headId)?.label}. The reader is not live yet.`);
  };
  const removeFile = (f: UpFile) => {
    setFiles((cur) => cur.filter((x) => !(x.name === f.name && x.headId === f.headId)));
    setBills((cur) => cur.filter((b) => !(b.file === f.name && b.headId === f.headId)));
  };
  const accept = (id: string) => { setAccepted((s) => new Set(s).add(id)); setSkipped((s) => { const x = new Set(s); x.delete(id); return x; }); setOpenId(null); };
  const skip = (id: string) => { setSkipped((s) => new Set(s).add(id)); setOpenId(null); };
  const setLedger = (id: string, ledger: string) => setBills((cur) => cur.map((b) => (b.id === id ? { ...b, pastLedger: { ledger, count: b.pastLedger?.count ?? 0 } } : b)));

  const downloadXml = () => {
    save(`Expense vouchers ${label}.xml`, tallyXml(vouchers), 'application/xml');
    toast(`Tally XML with ${inFile.length} vouchers downloaded.`);
  };
  const downloadGuide = async () => {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    for (const s of checkGuide(vouchers, label)) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(s.rows), s.name);
    X.writeFile(wb, `Check guide ${label}.xlsx`);
    toast('Check guide downloaded.');
  };

  const primary = step === 'upload'
    ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => go('check')} disabled={!bills.length}>Check {vouchers.length} vouchers</Button>
    : step === 'check'
      ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => go('download')}>Next: Download</Button>
      : <Button variant="primary" icon={<Download size={16} />} onClick={() => { downloadXml(); void downloadGuide(); }} disabled={!inFile.length}>Download both files</Button>;

  const shown = vouchers.filter((v) => filter === 'all' || v.status === filter);
  const headFiles = openHead ? files.filter((f) => f.headId === openHead) : [];
  const moves = ledgerMoves(inFile);

  return (
    <>
      <PageHeader
        title="Expense vouchers"
        status={sample ? <StatusPill toneName="info" dot>Sample data · {label}</StatusPill> : <StatusPill dot>{label}</StatusPill>}
        description="Upload the month's expense bills by head. Check each voucher. Download the Tally XML and the check guide."
        help={<ul className="list-disc space-y-1 pl-4">
          <li>One voucher per bill. Sales stay with Tranzact and the plugins.</li>
          <li>GST type comes from the supplier GSTIN and the GSTIN the bill is billed to.</li>
          <li>Transporter bills with no GST go on reverse charge (RCM).</li>
          <li>The ledger comes from past vouchers of the same party in Tally.</li>
          <li>A bill number that is already booked is not booked again.</li>
        </ul>}
        actions={<>
          <label className="sr-only" htmlFor="ev-month">Month</label>
          <input id="ev-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)}
            className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          {primary}
        </>}
        tabs={[
          { id: 'upload', label: '1. Upload', count: files.length },
          { id: 'check', label: '2. Check', count: n.check },
          { id: 'download', label: '3. Download' },
        ]}
        tab={step}
        onTab={(id) => go(id as Step)}
      />
      <PageBody>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiTile label="Files" value={files.length} sub={`${new Set(files.map((f) => f.headId)).size} heads`} />
          <KpiTile label="Bills read" value={bills.length} sub={`${n.skip} not booked`} />
          <KpiTile label="To check" value={n.check} tone={n.check ? 'warning' : 'default'} sub={n.check ? 'Open step 2' : 'All clear'} />
          <KpiTile label="In the XML" value={inrShort(total)} sub={`${inFile.length} vouchers`} />
        </div>

        {step === 'upload' && (
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Drop the bills on their head</h2>
              <InfoTip label="What the reader takes">PDF or photo, many files a head, up to 20 MB each. A PDF with many bills is split by page.</InfoTip>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {HEADS.map((h) => (
                <HeadCard key={h.id} head={h}
                  files={files.filter((f) => f.headId === h.id)}
                  bills={bills.filter((b) => b.headId === h.id).length}
                  toCheck={vouchers.filter((v) => v.head.id === h.id && v.status === 'check').length}
                  onAdd={addFiles} onOpen={() => setOpenHead(h.id)} />
              ))}
            </div>
          </div>
        )}

        {step === 'check' && (
          <Panel className="mt-4" title="Vouchers" count={shown.length} flush
            action={<SegmentedControl size="sm" aria-label="Show" value={filter} onChange={setFilter} options={[
              { id: 'check', label: `To check ${n.check}` },
              { id: 'ready', label: `Ready ${n.ready}` },
              { id: 'skip', label: `Not booked ${n.skip}` },
              { id: 'all', label: 'All' },
            ]} />}>
            {shown.length ? (
              <DataTable label="Vouchers" rows={shown} rowKey={(v) => v.id} onRow={(v) => setOpenId(v.id)} minWidth={860}
                columns={[
                  { key: 'bill', label: 'Bill', main: true, cell: (v) => <span><span className="block font-medium text-slate-900">{v.bill.supplier}</span><span className="font-mono text-xs text-slate-600">{v.bill.billNo}</span></span> },
                  { key: 'head', label: 'Head', quiet: true, wideOnly: true, cell: (v) => v.head.label },
                  { key: 'tax', label: 'Tax', cell: (v) => <StatusPill size="sm" toneName={TAX_TONE[v.tax.kind]}>{TAX_WORDS[v.tax.kind]}</StatusPill> },
                  { key: 'taxable', label: 'Taxable (₹)', num: true, cell: (v) => inrFull(v.bill.taxable) },
                  { key: 'gst', label: 'GST (₹)', num: true, cell: (v) => inrFull(gstOf(v.bill)) },
                  { key: 'tds', label: 'TDS (₹)', num: true, wideOnly: true, cell: (v) => (v.tds ? inrFull(v.tds.amount) : '–') },
                  { key: 'status', label: 'Status', emph: true, cell: (v) => <StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill> },
                ]}
                total={{
                  bill: 'Total',
                  taxable: inrFull(shown.reduce((a, v) => a + v.bill.taxable, 0)),
                  gst: inrFull(shown.reduce((a, v) => a + gstOf(v.bill), 0)),
                  tds: inrFull(shown.reduce((a, v) => a + (v.tds?.amount ?? 0), 0)),
                }} />
            ) : <div className="p-4"><Empty title={filter === 'check' ? 'Nothing to check' : 'No vouchers'} hint={filter === 'check' ? 'Go to step 3 and download the files.' : undefined} /></div>}
          </Panel>
        )}

        {step === 'download' && (
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="space-y-4">
              <Panel title="Two files">
                <ul className="space-y-3">
                  <li className="flex items-center justify-between gap-3">
                    <span className="min-w-0 text-sm text-slate-800"><span className="block font-semibold text-slate-900">Tally XML</span>{plural(inFile.length, 'voucher')}, debit = credit</span>
                    <Button size="sm" icon={<Download size={14} />} onClick={downloadXml} disabled={!inFile.length}>XML</Button>
                  </li>
                  <li className="flex items-center justify-between gap-3">
                    <span className="min-w-0 text-sm text-slate-800"><span className="block font-semibold text-slate-900">Check guide</span>Excel, 5 sheets</span>
                    <Button size="sm" icon={<Download size={14} />} onClick={() => void downloadGuide()} disabled={!inFile.length}>Excel</Button>
                  </li>
                </ul>
                {n.check + n.skip > 0 && <p className="mt-3 text-xs text-slate-600">{n.check} to check and {n.skip} not booked stay out of the XML.</p>}
              </Panel>
              <Panel title="Import and check">
                <ol className="space-y-2">
                  {checkSteps(inFile, label).map((s, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{s}</li>)}
                </ol>
              </Panel>
            </div>
            <div className="space-y-4 lg:col-span-2">
              <Panel title="Ledger totals after import" count={moves.length} flush>
                <DataTable label="Ledger totals" rows={moves} rowKey={(m) => m.ledger} limit={10}
                  columns={[
                    { key: 'ledger', label: 'Ledger', main: true, cell: (m) => m.ledger },
                    { key: 'vouchers', label: 'Vouchers', num: true, quiet: true, wideOnly: true, cell: (m) => m.vouchers },
                    { key: 'dr', label: 'Debit (₹)', num: true, cell: (m) => (m.dr ? inrFull(m.dr) : '–') },
                    { key: 'cr', label: 'Credit (₹)', num: true, cell: (m) => (m.cr ? inrFull(m.cr) : '–') },
                  ]}
                  total={{ ledger: 'Total', dr: inrFull(moves.reduce((a, m) => a + m.dr, 0)), cr: inrFull(moves.reduce((a, m) => a + m.cr, 0)) }} />
              </Panel>
              <Panel title="By head" flush>
                <DataTable label="By head" rows={headSums(inFile)} rowKey={(s) => s.head.id} limit={0}
                  columns={[
                    { key: 'head', label: 'Head', main: true, cell: (s) => s.head.label },
                    { key: 'bills', label: 'Bills', num: true, cell: (s) => s.bills },
                    { key: 'taxable', label: 'Taxable (₹)', num: true, cell: (s) => inrFull(s.taxable) },
                    { key: 'gst', label: 'GST (₹)', num: true, cell: (s) => inrFull(s.gst) },
                    { key: 'total', label: 'Bill total (₹)', num: true, emph: true, cell: (s) => inrFull(s.total) },
                  ]} />
              </Panel>
            </div>
          </div>
        )}

        <div className="mt-4 flex justify-between">
          {step !== 'upload'
            ? <Button icon={<ArrowLeft size={16} />} onClick={() => go(step === 'download' ? 'check' : 'upload')}>Back</Button>
            : <span />}
          {step !== 'download' && <Button icon={<ArrowRight size={16} />} onClick={() => go(step === 'upload' ? 'check' : 'download')}>
            {step === 'upload' ? 'Next: Check' : 'Next: Download'}
          </Button>}
        </div>
      </PageBody>

      <VoucherDrawer v={vouchers.find((v) => v.id === openId) ?? null} onClose={() => setOpenId(null)} onAccept={accept} onSkip={skip} onLedger={setLedger} />

      <Drawer open={!!openHead} onClose={() => setOpenHead(null)} title={HEADS.find((h) => h.id === openHead)?.label} subtitle={`${headFiles.length} files`} width={460}>
        <ul className="divide-y divide-slate-200">
          {headFiles.map((f) => {
            const read = bills.filter((b) => b.file === f.name && b.headId === f.headId).length;
            return (
              <li key={f.name} className="flex items-center gap-3 py-2">
                <FileText size={16} className="shrink-0 text-slate-500" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-slate-900">{f.name}</span>
                  <span className="text-xs text-slate-600">{f.state === 'read' ? `${read} bill${read === 1 ? '' : 's'} read` : 'Waiting to read'}</span>
                </span>
                <Button size="sm" variant="text" icon={<X size={14} />} aria-label={`Remove ${f.name}`} onClick={() => removeFile(f)}>Remove</Button>
              </li>
            );
          })}
        </ul>
      </Drawer>
    </>
  );
}
export default ExpenseVouchersPage;
