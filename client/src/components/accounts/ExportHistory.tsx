// "XML files downloaded" on the voucher tools (expense, bank, salary): a foldable list of every kept XML.
// Select a row to see the vouchers inside that file as Tally will show them (type, number, date, reference,
// party, Dr / Cr lines, narration), read back from the stored XML itself, so what is checked is what was sent.
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Download, FileText } from 'lucide-react';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/overlays';
import { Empty, ErrorBox, Loading, Panel } from '../ui/states';
import { StatusPill } from '../ui/StatusPill';
import { dayLabel, inrExact } from '../../utils/money';
import { parseTallyXml, voucherMatches, type XmlVoucher } from '../../data/tallySend/xmlVouchers';

export interface ExportRow { id: string; at: string; summary: string }

const FOLD_KEY = 'mis.exports.open';
const readOpen = (id: string) => { try { return localStorage.getItem(`${FOLD_KEY}.${id}`) === '1'; } catch { return false; } };
const writeOpen = (id: string, v: boolean) => { try { localStorage.setItem(`${FOLD_KEY}.${id}`, v ? '1' : '0'); } catch { /* storage off */ } };

const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function ExportHistory({ tool, rows, empty, load, onDownload }: {
  /** Remembers fold state per tool. */
  tool: string;
  rows: ExportRow[];
  empty: string;
  /** Returns the stored XML text of one download. */
  load: (id: string) => Promise<string>;
  onDownload: (id: string, what: 'xml' | 'guide', n: number) => void;
}) {
  const [open, setOpen] = useState(() => readOpen(tool));
  const [view, setView] = useState<{ id: string; n: number } | null>(null);
  const toggle = () => setOpen((o) => { writeOpen(tool, !o); return !o; });
  const newestFirst = useMemo(() => rows.map((r, i) => ({ r, n: i + 1 })).reverse(), [rows]);

  return (
    <>
      <Panel title="XML files downloaded" count={rows.length}
        action={rows.length > 0 && <Button size="sm" variant="text" icon={open ? <ChevronUp size={16} /> : <ChevronDown size={16} />} onClick={toggle} aria-expanded={open}>{open ? 'Hide' : 'Show'}</Button>}>
        {!rows.length ? <p className="text-sm text-slate-600">{empty}</p> : open ? (
          <ul className="divide-y divide-slate-200">
            {newestFirst.map(({ r, n }) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <Button variant="text" size="sm" className="min-w-0 !h-auto !justify-start !px-0 text-left" onClick={() => setView({ id: r.id, n })}>
                  <span className="min-w-0"><span className="block font-medium text-slate-900">XML {n} · {stamp(r.at)}</span>
                    <span className="block truncate text-xs font-normal text-slate-600">{r.summary}</span></span>
                </Button>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" variant="text" onClick={() => setView({ id: r.id, n })}>Vouchers</Button>
                  <Button size="sm" variant="text" onClick={() => onDownload(r.id, 'xml', n)}>XML</Button>
                  <Button size="sm" variant="text" onClick={() => onDownload(r.id, 'guide', n)}>Guide</Button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>
      {view && <ExportDrawer key={view.id} row={rows.find((r) => r.id === view.id)} n={view.n} load={load} onClose={() => setView(null)} onDownload={onDownload} />}
    </>
  );
}

function ExportDrawer({ row, n, load, onClose, onDownload }: {
  row?: ExportRow; n: number; load: (id: string) => Promise<string>; onClose: () => void;
  onDownload: (id: string, what: 'xml' | 'guide', n: number) => void;
}) {
  const [state, setState] = useState<{ vouchers?: XmlVoucher[]; error?: string }>({});
  const [q, setQ] = useState('');
  const [tick, setTick] = useState(0);
  const id = row?.id ?? '';
  useEffect(() => {
    let live = true;
    load(id).then((xml) => { if (live) setState({ vouchers: parseTallyXml(xml) }); })
      .catch((e: unknown) => { if (live) setState({ error: e instanceof Error ? e.message : 'The XML did not load.' }); });
    return () => { live = false; };
  }, [id, load, tick]);
  const shown = (state.vouchers ?? []).filter((v) => voucherMatches(v, q));
  return (
    <Drawer open onClose={onClose} width={680} icon={<FileText size={18} />}
      title={`XML ${n}${row ? ` · ${stamp(row.at)}` : ''}`}
      subtitle={state.vouchers ? `${state.vouchers.length} voucher(s) in this file` : row?.summary}
      footer={<div className="flex flex-wrap gap-2">
        <Button icon={<Download size={16} />} onClick={() => onDownload(id, 'xml', n)}>Download XML</Button>
        <Button icon={<Download size={16} />} onClick={() => onDownload(id, 'guide', n)}>Download guide</Button>
      </div>}>
      {state.error ? <ErrorBox onRetry={() => { setState({}); setTick((t) => t + 1); }}>{state.error}</ErrorBox>
        : !state.vouchers ? <Loading />
          : (
            <div className="space-y-3">
              {state.vouchers.length > 3 && (
                <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a voucher"
                  placeholder="Find by number, bill no., party, UTR or ledger"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
              )}
              {shown.length ? shown.map((v, i) => <XmlVoucherCard key={i} v={v} />)
                : <Empty title="No voucher matches" hint="Change the search text." />}
            </div>
          )}
    </Drawer>
  );
}

function XmlVoucherCard({ v }: { v: XmlVoucher }) {
  const ok = Math.abs(v.dr - v.cr) < 0.01;
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <span className="text-sm font-semibold text-slate-900">{v.type || 'Voucher'}</span>
        <span className="text-xs text-slate-600">No. {v.number || 'Auto'} · {v.date ? dayLabel(v.date) : 'No date'}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3 py-2 text-xs">
        <dt className="text-slate-600">Voucher date</dt><dd className="font-medium text-slate-900">{v.date ? dayLabel(v.date) : 'No date'}</dd>
        {v.reference && <><dt className="text-slate-600">Supplier invoice</dt><dd className="font-mono text-slate-900">{v.reference}</dd></>}
        {v.party && <><dt className="text-slate-600">Party A/c name</dt><dd className="truncate text-slate-900">{v.party}</dd></>}
        {v.utr && <><dt className="text-slate-600">UTR</dt><dd className="font-mono text-slate-900">{v.utr}</dd></>}
      </dl>
      <div className="border-t border-slate-200">
        <div className="grid grid-cols-[2.5rem_1fr_7rem_7rem] gap-2 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600">
          <span /><span>Particulars</span><span className="text-right">Debit (₹)</span><span className="text-right">Credit (₹)</span>
        </div>
        {v.lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[2.5rem_1fr_7rem_7rem] items-start gap-2 border-t border-slate-100 px-3 py-1.5 text-sm">
            <span className="text-xs font-semibold text-slate-500">{l.side}</span>
            <span className="min-w-0"><span className="block truncate text-slate-900">{l.ledger}</span>
              {l.bills.length > 0 && <span className="block truncate text-xs text-slate-600">{l.bills.join(' · ')}</span>}</span>
            <span className="text-right tabular-nums">{l.side === 'Dr' ? inrExact(l.amount) : ''}</span>
            <span className="text-right tabular-nums">{l.side === 'Cr' ? inrExact(l.amount) : ''}</span>
          </div>
        ))}
        <div className="grid grid-cols-[2.5rem_1fr_7rem_7rem] gap-2 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold">
          <span /><span className="flex items-center gap-2">Total {ok ? <StatusPill size="sm" toneName="positive" dot>Debit = Credit</StatusPill> : <StatusPill size="sm" toneName="critical" dot>Not balanced</StatusPill>}</span>
          <span className="text-right tabular-nums">{inrExact(v.dr)}</span><span className="text-right tabular-nums">{inrExact(v.cr)}</span>
        </div>
      </div>
      {v.narration && <p className="border-t border-slate-200 px-3 py-2 text-xs text-slate-700"><span className="text-slate-600">Narration: </span>{v.narration}</p>}
    </div>
  );
}
