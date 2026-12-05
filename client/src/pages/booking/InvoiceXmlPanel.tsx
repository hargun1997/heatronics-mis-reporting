// Book an invoice → "Upload and make XML" (founder, 4 Dec 2026): upload one or more invoices, read each with Claude (the same reader
// and Tally learning as Monthly expense vouchers), see each voucher as Tally will show it, approve it, then download the Tally XML and
// the check guide. Work stays in this browser (localStorage); the original files are kept on the server by the reader.
import { SendToTally } from '../../components/accounts/SendToTally';
import { expenseSendItems } from '../../data/tallySend/items';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, RotateCw, Upload, X } from 'lucide-react';
import { Empty, InfoTip, Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill, type PillTone } from '../../components/ui/StatusPill';
import { confirmDialog, toast } from '../../components/ui/feedback';
import { dayLabel, inrExact } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import {
  balanced, buildVouchers, checkSteps, HEADS, mergeOverride, type Bill, type Ctx, type OverrideChange, type Voucher, type VoucherStatus,
} from '../../data/expenseVouchers/model';
import { checkGuide, exportable, tallyXml } from '../../data/expenseVouchers/exports';
import { exportFileName } from '../../utils/exportName';
import { loadContext, readFile, type Context } from '../../data/expenseVouchers/api';
import { TallyVoucher } from '../accounts/expenseVoucherParts';

const KEY = 'mis.book-invoice.v1';
const STATUS: Record<VoucherStatus, { word: string; tone: PillTone }> = {
  review: { word: 'To approve', tone: 'info' },
  check: { word: 'Check', tone: 'warning' },
  ambiguous: { word: 'Ambiguous', tone: 'brand' },
  ready: { word: 'Approved', tone: 'positive' },
  skip: { word: 'Not booked', tone: 'neutral' },
  exported: { word: 'In XML', tone: 'neutral' },
};
interface Saved { bills: Bill[]; accepted: string[] }
interface Job { name: string; state: 'reading' | 'failed'; error?: string; file: File; headId: string }
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
function readSaved(): Saved {
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null; return x && Array.isArray(x.bills) ? x : { bills: [], accepted: [] }; } catch { return { bills: [], accepted: [] }; }
}
function save(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function InvoiceXmlPanel() {
  const [saved] = useState(readSaved);
  const [bills, setBills] = useState<Bill[]>(saved.bills);
  const [accepted, setAccepted] = useState<Set<string>>(new Set(saved.accepted));
  const [jobs, setJobs] = useState<Job[]>([]);
  const [headId, setHeadId] = useState('other');
  const [context, setContext] = useState<Context | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { loadContext().then(setContext).catch(() => setContext(null)); }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ bills, accepted: [...accepted] })); } catch { /* storage full or off */ } }, [bills, accepted]);

  const ctx: Ctx | undefined = useMemo(() => (context ? { tax: context.tax, known: new Set(context.ledgers), types: context.voucherTypes ?? [], billWise: context.billWise ? new Set(context.billWise) : undefined } : undefined), [context]);
  const vouchers = useMemo(() => buildVouchers(bills, new Set(), ctx).map((v): Voucher => (v.status !== 'exported' && accepted.has(v.id) ? { ...v, status: 'ready' } : v)), [bills, accepted, ctx]);
  const inFile = exportable(vouchers);
  const reading = jobs.filter((j) => j.state === 'reading').length;
  const todo = vouchers.filter((v) => v.status === 'review' || v.status === 'check' || v.status === 'ambiguous').length;

  const read = (file: File, head: string) => {
    setJobs((cur) => [...cur.filter((j) => j.name !== file.name), { name: file.name, state: 'reading', file, headId: head }]);
    readFile(thisMonth(), head, file).then((got) => {
      if (!got.bills.length) throw new Error('No bill found in this file.');
      setBills((cur) => [...cur.filter((b) => b.file !== file.name), ...got.bills]);
      setJobs((cur) => cur.filter((j) => j.name !== file.name));
    }).catch((e: unknown) => setJobs((cur) => cur.map((j) => (j.name === file.name ? { ...j, state: 'failed', error: e instanceof Error ? e.message : 'Read failed.' } : j))));
  };
  const add = (list: FileList) => {
    if (context && !context.configured) { toast('Claude is not connected on the server. Files cannot be read.'); return; }
    [...list].forEach((f) => read(f, headId));
  };
  const unapprove = (id: string) => setAccepted((s) => { const x = new Set(s); x.delete(id); return x; });
  const approve = (id: string) => setAccepted((s) => new Set(s).add(id));
  const override = (id: string, change: OverrideChange | null) => {
    unapprove(id);
    setBills((cur) => cur.map((b) => {
      if (b.id !== id) return b;
      const next = change ? mergeOverride(b.override, change) : undefined;
      const x = { ...b };
      if (next) x.override = next; else delete x.override;
      return x;
    }));
  };
  const remove = (id: string) => { unapprove(id); setBills((cur) => cur.filter((b) => b.id !== id)); };
  const clear = async () => {
    if (!(await confirmDialog({ title: 'Clear every invoice?', body: 'This removes the invoices and vouchers from this page. The original files stay stored. Tally does not change.', confirm: 'Clear', danger: true }))) return;
    setBills([]); setAccepted(new Set()); setJobs([]);
  };
  const download = async (guideToo: boolean) => {
    if (!inFile.length) return;
    const party = (v: Voucher) => v.lines.find((l) => l.kind === 'party')?.ledger ?? v.bill.supplier;
    const nameOf = (what: 'Tally XML' | 'Check guide') => exportFileName({ parties: inFile.map(party), dates: inFile.map((v) => v.bill.date), count: inFile.length, what });
    save(`${nameOf('Tally XML')}.xml`, tallyXml(vouchers), 'application/xml');
    if (guideToo) {
      const X = await loadXlsx();
      const wb = X.utils.book_new();
      for (const s of checkGuide(vouchers, 'these invoices')) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(s.rows), s.name);
      X.writeFile(wb, `${nameOf('Check guide')}.xlsx`);
    }
    const at = new Date().toISOString();
    const ids = new Set(inFile.map((v) => v.id));
    setBills((cur) => cur.map((b) => (ids.has(b.id) ? { ...b, exportedIn: { id: `local-${at}`, at } } : b)));
    toast(`XML with ${plural(ids.size, 'voucher')} downloaded. These invoices stay out of the next XML.`);
  };

  return (
    <div className="space-y-4">
      <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) add(e.dataTransfer.files); }}
        className={`flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4 transition-colors ${over ? 'border-accent-500 bg-accent-50' : 'border-slate-300 bg-white'}`}>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900">Drop the invoice here</p>
          <p className="text-xs text-slate-600">PDF or photo. One voucher for each bill in the file. The ledger comes from past vouchers of the same party in Tally.</p>
        </div>
        <label className="text-xs text-slate-600" htmlFor="bi-head">Head</label>
        <select id="bi-head" value={headId} onChange={(e) => setHeadId(e.target.value)} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
          {HEADS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
        </select>
        <Button icon={<Upload size={16} />} onClick={() => input.current?.click()}>Add invoice</Button>
        <input ref={input} type="file" multiple accept=".pdf,image/*" className="hidden"
          onChange={(e) => { if (e.target.files?.length) add(e.target.files); e.target.value = ''; }} />
      </div>

      {jobs.length > 0 && (
        <Panel title={reading ? 'Reading' : 'Not read'} count={jobs.length}>
          <ul className="space-y-1">
            {jobs.map((j) => (
              <li key={j.name} className="flex items-center gap-2 text-sm">
                {j.state === 'reading' ? <RotateCw size={14} className="shrink-0 animate-spin text-accent-600" /> : <X size={14} className="shrink-0 text-red-600" />}
                <span className="min-w-0 flex-1 truncate text-slate-900">{j.name}</span>
                <span className={`text-xs ${j.state === 'failed' ? 'text-red-700' : 'text-slate-600'}`}>{j.state === 'reading' ? 'Reading' : j.error}</span>
                {j.state === 'failed' && <Button size="sm" variant="text" onClick={() => read(j.file, j.headId)}>Try again</Button>}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {vouchers.length ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {vouchers.map((v) => (
              <Panel key={v.id} title={`${v.bill.supplier} · ${v.bill.billNo || 'no bill number'} · ${v.date ? dayLabel(v.date) : 'no date'}`}
                action={<StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill>}>
                {v.issues.length > 0 && (
                  <ol className="mb-3 space-y-1">{v.issues.map((t, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{t}</li>)}</ol>
                )}
                <TallyVoucher v={v} ledgers={context?.ledgers ?? []} edit={v.status !== 'exported'} voucherTypes={context?.voucherTypes ?? []}
                  onChange={(c) => override(v.id, c)} onReset={() => override(v.id, null)} />
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="text" icon={<X size={14} />} onClick={() => remove(v.id)}>Remove</Button>
                  {v.status === 'ready'
                    ? <Button size="sm" onClick={() => unapprove(v.id)}>Remove approval</Button>
                    : v.status !== 'exported' && <Button size="sm" variant="primary" icon={<Check size={14} />} disabled={!balanced(v)} onClick={() => approve(v.id)}>Approve</Button>}
                </div>
              </Panel>
            ))}
            <datalist id="ev-ledgers">{(context?.ledgers ?? []).map((n) => <option key={n} value={n} />)}</datalist>
          </div>
          <div className="space-y-4">
            <Panel title="Download" action={<InfoTip label="What goes in the XML">Only approved vouchers with a bill number and a date, debit equal to credit.</InfoTip>}>
              <p className="text-sm text-slate-800">{plural(inFile.length, 'voucher')} approved · {inrExact(inFile.reduce((a, v) => a + v.bill.total, 0))}</p>
              {todo > 0 && <p className="mt-1 text-xs text-slate-600">{todo} still to approve.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" icon={<Download size={16} />} disabled={!inFile.length || reading > 0} onClick={() => void download(true)}>XML and guide</Button>
                <Button icon={<Download size={16} />} disabled={!inFile.length || reading > 0} onClick={() => void download(false)}>XML only</Button>
                <SendToTally tool="invoice" month="" items={reading > 0 ? [] : expenseSendItems(vouchers)} onCreated={(keys, log) => {
                  const ids = new Set(keys);
                  setBills((cur) => cur.map((b) => (ids.has(b.id) ? { ...b, exportedIn: { id: `tally-${log.id}`, at: log.at } } : b)));
                }} />
              </div>
              <Button className="mt-3" size="sm" variant="text" onClick={() => void clear()}>Clear invoices</Button>
            </Panel>
            <Panel title="Import and check">
              <ol className="space-y-2">{checkSteps(inFile, 'these invoices').map((s, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{s}</li>)}</ol>
            </Panel>
          </div>
        </div>
      ) : !jobs.length && <Empty title="No invoice yet" hint="Add an invoice. Approve its voucher. Download the XML and the guide." />}
    </div>
  );
}
