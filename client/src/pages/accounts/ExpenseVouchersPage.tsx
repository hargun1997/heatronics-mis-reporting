// Expense vouchers (/accounts/expense-vouchers, founder 4 Dec 2026; opens from Book an invoice, palette-only).
// 3 steps as header tabs: Upload (files per head) · Check (one voucher per bill, GST / RCM found from the two GSTINs) ·
// Download (Tally XML + check guide). Expense parts only.
// Each file is read on the server (Claude reads every bill in it; the stored Tally Day Books give the party ledger, the
// expense ledger used before, the TDS ledger and bills already booked). The month's work is saved on the server.
// Data: data/expenseVouchers/model.ts (pure), exports.ts (XML + guide), api.ts. Server: routes/expenseVouchers.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Download, FileText, RotateCw, Upload, X } from 'lucide-react';
import { PageBody, PageHeader } from '../../components/ui/PageHeader';
import { BOOK_TABS, bookHref } from '../booking/bookTabs';
import { KpiTile } from '../../components/ui/KpiTile';
import { DataTable } from '../../components/ui/DataTable';
import { Drawer } from '../../components/ui/overlays';
import { Empty, ErrorBox, InfoTip, Loading, Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill, type PillTone } from '../../components/ui/StatusPill';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { askText, confirmDialog, toast } from '../../components/ui/feedback';
import { dayLabel, inrExact, inrShort } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import {
  balanced, buildVouchers, isCredit, ledgersToCreate, checkSteps, gstOf, HEADS, headSums, ledgerMoves, sampleBills,
  mergeOverride, SETTLE_WORDS, stateOf, TAX_WORDS, type Bill, type Ctx, type Head, type OverrideChange, type Voucher, type VoucherStatus,
} from '../../data/expenseVouchers/model';
import { checkGuide, exportable, tallyXml } from '../../data/expenseVouchers/exports';
import { SendToTally } from '../../components/accounts/SendToTally';
import { ExportHistory } from '../../components/accounts/ExportHistory';
import { expenseSendItems } from '../../data/tallySend/items';
import { getExport, getFile, loadContext, loadMonth, readFile, refreshFromTally, saveExport, saveMonth, type Context, type ExportRef, type GuideSheet, type UpFile } from '../../data/expenseVouchers/api';
import { exportFileName } from '../../utils/exportName';
import { TallyVoucher } from './expenseVoucherParts';

type Step = 'upload' | 'check' | 'download';
type Filter = 'todo' | 'ambiguous' | 'ready' | 'skip' | 'exported';

const STATUS: Record<VoucherStatus, { word: string; tone: PillTone }> = {
  review: { word: 'To approve', tone: 'info' },
  check: { word: 'Check', tone: 'warning' },
  ambiguous: { word: 'Ambiguous', tone: 'brand' },
  ready: { word: 'Approved', tone: 'positive' },
  skip: { word: 'Not booked', tone: 'neutral' },
  exported: { word: 'In XML', tone: 'neutral' },
};
const TAX_TONE: Record<Voucher['tax']['kind'], PillTone> = {
  igst: 'info', 'cgst-sgst': 'info', 'rcm-igst': 'brand', 'rcm-cgst-sgst': 'brand', none: 'neutral',
};
const monthWords = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const timeWords = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Waits for a person: to approve, to check, or ambiguous. */
const isTodo = (v: Voucher) => v.status === 'check' || v.status === 'review' || v.status === 'ambiguous';
const READ_AT_ONCE = 3;
const secs = (from: string | undefined, to: string | undefined, now: number) => (from ? Math.max(0, Math.round(((to ? Date.parse(to) : now) - Date.parse(from)) / 1000)) : 0);
const dur = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

function saveGuide(X: Awaited<ReturnType<typeof loadXlsx>>, sheets: GuideSheet[], name: string) {
  const wb = X.utils.book_new();
  for (const s of sheets) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(s.rows), s.name);
  X.writeFile(wb, name);
}
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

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
  const reading = files.filter((f) => f.state === 'reading' || f.state === 'waiting').length;
  const failed = files.filter((f) => f.state === 'failed').length;
  const pill = !files.length
    ? head.id === 'other' ? <StatusPill size="sm" dot>No files</StatusPill> : <StatusPill size="sm" toneName="warning" dot>Pending</StatusPill>
    : reading
      ? <StatusPill size="sm" toneName="info" dot>Reading {reading}</StatusPill>
      : failed
        ? <StatusPill size="sm" toneName="critical" dot>{failed} failed</StatusPill>
        : toCheck
          ? <StatusPill size="sm" toneName="warning" dot>{toCheck} to approve</StatusPill>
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

/** What the reader is doing now: the files being read, the files that wait, and what each finished file gave. */
function ReadingPanel({ files, bills, now: nowMs, onRetry, onOpenHead }: {
  files: UpFile[]; bills: Bill[]; now: number; onRetry: (f: UpFile) => void; onOpenHead: (headId: string) => void;
}) {
  const live = files.filter((f) => f.state === 'reading' || f.state === 'waiting');
  const since = live.length
    ? live.reduce((m, f) => (f.addedAt && f.addedAt < m ? f.addedAt : m), live[0].addedAt ?? '')
    : new Date(nowMs - 15 * 60 * 1000).toISOString();
  const batch = files.filter((f) => (live.length ? (f.addedAt ?? '') >= since || live.includes(f) : !!f.at && f.at >= since && !!f.addedAt));
  if (!batch.length) return null;
  const now = batch.filter((f) => f.state === 'reading');
  const next = batch.filter((f) => f.state === 'waiting');
  const done = batch.filter((f) => f.state === 'read' || f.state === 'failed').sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  const failed = done.filter((f) => f.state === 'failed');
  const timed = done.filter((f) => f.state === 'read' && f.startedAt && f.at).map((f) => secs(f.startedAt, f.at, nowMs));
  const avg = timed.length ? timed.reduce((a, b) => a + b, 0) / timed.length : 0;
  const left = avg && (next.length + now.length) ? Math.round(((next.length + now.length) * avg) / READ_AT_ONCE) : 0;
  const pct = Math.round((done.length / batch.length) * 100);
  const head = (id: string) => HEADS.find((h) => h.id === id)?.label ?? id;
  const billsOf = (f: UpFile) => bills.filter((b) => b.file === f.name && b.headId === f.headId);
  return (
    <Panel className="mb-4" title={live.length ? 'Reading the files' : 'Files read'} count={batch.length}
      action={<StatusPill size="sm" toneName={live.length ? 'info' : failed.length ? 'warning' : 'positive'} dot>
        {done.length} of {batch.length} done{failed.length ? ` · ${failed.length} failed` : ''}
      </StatusPill>}>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Files read">
        <div className="h-full rounded-full bg-accent-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-xs text-slate-600">
        {live.length
          ? `${READ_AT_ONCE} files at a time.${left ? ` About ${dur(left)} left.` : ''} Keep this page open until the reading ends. A reload stops the files that wait.`
          : `All files are read.${failed.length ? ' Try the failed files again, or add them again.' : ''}`}
      </p>
      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section>
          <h3 className="mb-1 text-xs font-semibold text-slate-700">Reading now · {now.length}</h3>
          {now.length ? <ul className="space-y-1">{now.map((f) => (
            <li key={`${f.headId}|${f.name}`} className="flex items-center gap-2 text-sm">
              <RotateCw size={14} className="shrink-0 animate-spin text-accent-600" />
              <span className="min-w-0 flex-1 truncate text-slate-900" title={f.name}>{f.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-slate-600">{head(f.headId)} · {dur(secs(f.startedAt, undefined, nowMs))}</span>
            </li>))}</ul> : <p className="text-sm text-slate-600">Nothing.</p>}
        </section>
        <section>
          <h3 className="mb-1 text-xs font-semibold text-slate-700">Next · {next.length}</h3>
          {next.length ? <ul className="space-y-1">{next.slice(0, 5).map((f, i) => (
            <li key={`${f.headId}|${f.name}`} className="flex items-center gap-2 text-sm">
              <span className="w-5 shrink-0 text-xs tabular-nums text-slate-500">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-slate-800" title={f.name}>{f.name}</span>
              <span className="shrink-0 text-xs text-slate-600">{head(f.headId)}</span>
            </li>))}
            {next.length > 5 && <li className="text-xs text-slate-600">And {next.length - 5} more.</li>}
          </ul> : <p className="text-sm text-slate-600">Nothing waits.</p>}
        </section>
        <section>
          <h3 className="mb-1 text-xs font-semibold text-slate-700">Done · {done.length}</h3>
          {done.length ? <ul className="space-y-1">{done.slice(0, 6).map((f) => {
            const got = billsOf(f);
            const amt = got.reduce((a, b) => a + b.total, 0);
            return (
              <li key={`${f.headId}|${f.name}`} className="flex items-center gap-2 text-sm">
                {f.state === 'failed' ? <X size={14} className="shrink-0 text-red-600" /> : <Check size={14} className="shrink-0 text-emerald-600" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-slate-900" title={f.name}>{f.name}</span>
                  <span className={`block truncate text-xs ${f.state === 'failed' ? 'text-red-700' : 'text-slate-600'}`}>
                    {f.state === 'failed' ? f.error ?? 'Read failed.' : `${plural(got.length, 'bill')} · ${inrShort(amt)}${got[0] ? ` · ${got[0].supplier}` : ''}${f.startedAt && f.at ? ` · ${dur(secs(f.startedAt, f.at, nowMs))}` : ''}`}
                  </span>
                </span>
                {f.state === 'failed' && <Button size="sm" variant="text" onClick={() => onRetry(f)}>Try again</Button>}
              </li>
            );
          })}
            {done.length > 6 && <li><Button size="sm" variant="text" onClick={() => onOpenHead(done[6].headId)}>See every file by head</Button></li>}
          </ul> : <p className="text-sm text-slate-600">No file finished yet.</p>}
        </section>
      </div>
    </Panel>
  );
}

/** Tick what goes in the next XML: all, a whole head, or single vouchers. Only approved vouchers are listed. */
function PickList({ vouchers, unpicked, setUnpicked }: { vouchers: Voucher[]; unpicked: Set<string>; setUnpicked: (s: Set<string>) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [by, setBy] = useState<'head' | 'party'>('head');
  const partyOf = (v: Voucher) => v.lines.find((l) => l.kind === 'party')?.ledger ?? v.bill.supplier;
  const groups = by === 'head'
    ? HEADS.map((h) => ({ head: { id: h.id, label: h.label }, list: vouchers.filter((v) => v.head.id === h.id) })).filter((g) => g.list.length)
    : [...new Set(vouchers.map(partyOf))].sort().map((p) => ({ head: { id: `p:${p}`, label: p }, list: vouchers.filter((v) => partyOf(v) === p) }));
  const toggle = (ids: string[], on: boolean) => { const x = new Set(unpicked); for (const id of ids) { if (on) x.delete(id); else x.add(id); } setUnpicked(x); };
  const sum = (list: Voucher[]) => list.reduce((a, v) => a + (isCredit(v.bill) ? -v.bill.total : v.bill.total), 0);
  if (!vouchers.length) return <p className="text-sm text-slate-600">No approved voucher yet. Approve vouchers in step 2.</p>;
  const picked = vouchers.filter((v) => !unpicked.has(v.id)).length;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-sm">
        <span className="font-medium text-slate-900">{picked} of {vouchers.length} selected</span>
        <Button size="sm" variant="text" onClick={() => setUnpicked(new Set())}>Select all</Button>
        <Button size="sm" variant="text" onClick={() => setUnpicked(new Set(vouchers.map((v) => v.id)))}>Clear</Button>
        <span className="ml-auto"><SegmentedControl size="sm" aria-label="Group by" value={by} onChange={(x) => { setBy(x); setOpen(null); }} options={[{ id: 'head', label: 'By head' }, { id: 'party', label: 'By party' }]} /></span>
      </div>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
        {groups.map(({ head, list }) => {
          const on = list.filter((v) => !unpicked.has(v.id)).length;
          return (
            <li key={head.id} className="px-3 py-2">
              <div className="flex items-center gap-2">
                <input type="checkbox" aria-label={`Select every ${head.label} voucher`} className="h-4 w-4 accent-accent-600"
                  checked={on === list.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < list.length; }}
                  onChange={(e) => toggle(list.map((v) => v.id), e.target.checked)} />
                <span className="min-w-0 flex-1 text-sm font-medium text-slate-900">{head.label}</span>
                <span className="text-xs tabular-nums text-slate-600">{on} of {list.length} · {inrExact(sum(list.filter((v) => !unpicked.has(v.id))))}</span>
                <Button size="sm" variant="text" onClick={() => setOpen(open === head.id ? null : head.id)}>{open === head.id ? 'Hide' : 'Show'}</Button>
              </div>
              {open === head.id && (
                <ul className="mt-1 space-y-1 pl-6">
                  {list.map((v) => (
                    <li key={v.id}>
                      <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <input type="checkbox" className="h-4 w-4 accent-accent-600" checked={!unpicked.has(v.id)} onChange={(e) => toggle([v.id], e.target.checked)} />
                        <span className="min-w-0 flex-1 truncate text-slate-800">{v.bill.supplier} · <span className="font-mono text-xs">{v.bill.billNo}</span> · {v.date ? dayLabel(v.date) : 'No date'}{isCredit(v.bill) ? ' · credit note' : ''}</span>
                        <span className="text-xs tabular-nums text-slate-600">{isCredit(v.bill) ? '−' : ''}{inrExact(v.bill.total)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm tabular-nums';

function VoucherDrawer({ v, left, ledgers, voucherTypes, onClose, onAccept, onUnapprove, onNext, onSkip, onEdit, onOverride, onBookAgain, onRemove, tallyDay, onCheckTally, checking }: {
  v: Voucher | null; left: number; ledgers: string[]; voucherTypes: string[]; onClose: () => void; onAccept: (id: string) => void;
  onUnapprove: (id: string) => void; onNext: () => void; onSkip: (id: string) => void;
  onBookAgain: (id: string) => void;
  onRemove: (id: string) => void;
  /** The day of the bill the stored books hold (null when not in Tally); Check Tally again reads it live. */
  tallyDay: string | null; onCheckTally: (days: string[]) => void; checking: boolean;
  onEdit: (id: string, change: Partial<Bill>) => void; onOverride: (id: string, change: OverrideChange | null) => void;
}) {
  if (!v) return null;
  const b = v.bill;
  const money = (k: 'taxable' | 'igst' | 'cgst' | 'sgst', label: string) => (
    <label className="block">
      <span className="text-xs text-slate-600">{label}</span>
      <input type="number" step="0.01" defaultValue={b[k]} key={`${b.id}-${k}-${b[k]}`} className={FIELD}
        onBlur={(e) => { const n = Number(e.target.value) || 0; if (n !== b[k]) onEdit(b.id, { [k]: n }); }} />
    </label>
  );
  return (
    <Drawer open onClose={onClose} width={580} title={b.supplier} subtitle={`Bill ${b.billNo || 'not read'} · ${b.date ? dayLabel(b.date) : 'no date'}${v.date && v.date !== b.date ? ` · voucher ${dayLabel(v.date)}` : ''}`}
      badges={<><StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill><StatusPill size="sm" toneName={TAX_TONE[v.tax.kind]}>{TAX_WORDS[v.tax.kind]}</StatusPill></>}
      footer={v.status === 'exported' ? <>
        <Button onClick={() => onBookAgain(v.id)}>Put back in the next XML</Button>
        <Button variant="primary" onClick={onClose}>Close</Button>
      </> : v.status === 'ready' ? <>
        <Button variant="text" icon={<X size={16} />} onClick={() => onRemove(v.id)}>Remove voucher</Button>
        <Button onClick={() => onUnapprove(v.id)}>Remove approval</Button>
        <Button variant="primary" icon={<ArrowRight size={16} />} onClick={onNext}>{left ? `Next (${left} to approve)` : 'Close'}</Button>
      </> : <>
        <Button variant="text" icon={<X size={16} />} onClick={() => onRemove(v.id)}>Remove voucher</Button>
        {v.status !== 'skip' ? <Button onClick={() => onSkip(v.id)}>Do not book</Button> : <Button onClick={onClose}>Close</Button>}
        <Button variant="primary" icon={<Check size={16} />} disabled={!balanced(v)} title={balanced(v) ? undefined : 'Debit and credit are not equal.'} onClick={() => onAccept(v.id)}>
          {v.status === 'skip' ? 'Book and approve' : left > 1 ? 'Approve and next' : 'Approve'}
        </Button>
      </>}>
      <div className="space-y-4 p-5">
        {v.status === 'ambiguous' && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">The reader is not sure of this bill. Compare it with the file. Correct it, then approve it, or select Do not book.</p>}
        {v.status === 'check' && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Read the {plural(v.issues.length, 'problem')} below. Fix the voucher, or approve it if it is correct.</p>}
        {tallyDay && v.status === 'skip' && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">
            <span className="min-w-0 flex-1">The stored Tally books have this bill on {dayLabel(tallyDay)}. If you deleted it in Tally, read that day again.</span>
            <Button size="sm" icon={<RotateCw size={14} />} disabled={checking} onClick={() => onCheckTally([tallyDay])}>{checking ? 'Reading Tally' : 'Check Tally again'}</Button>
          </div>
        )}
        {b.exportedIn && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">In the XML downloaded on {stamp(b.exportedIn.at)}. It stays out of the next XML.</p>}
        {v.issues.length > 0 && (
          <Panel title="Check these" count={v.issues.length}>
            <ol className="space-y-2">
              {v.issues.map((t, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{t}</li>)}
            </ol>
          </Panel>
        )}
        <section>
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Voucher as Tally will show it</h3>
          <TallyVoucher v={v} ledgers={ledgers} edit voucherTypes={voucherTypes}
            onChange={(c) => onOverride(b.id, c)} onReset={() => onOverride(b.id, null)} />
          <datalist id="ev-ledgers">{ledgers.map((n) => <option key={n} value={n} />)}</datalist>
          <p className="mt-2 text-xs text-slate-600">
            {b.learned?.pastLedger ? `Expense ledger used in ${b.learned.pastLedger.count} of ${b.learned.pastVouchers} past vouchers of this party.`
              : b.learned ? 'No past voucher of this party. Head default used.' : 'Head default used.'}
            {b.learned?.partyLedger ? ` Party in Tally: ${b.learned.partyLedger} (by ${b.learned.partyHow === 'gstin' ? 'GSTIN' : 'name'}).` : ''}
          </p>
        </section>
        <Panel title="Read from the bill" action={<span className="flex items-center gap-1 text-xs text-slate-600"><FileText size={14} />{b.file}{b.page ? ` · page ${b.page}` : ''}</span>}>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs text-slate-600">Bill number</span>
              <input defaultValue={b.billNo} key={`${b.id}-no-${b.billNo}`} className={`${FIELD} font-mono`} onBlur={(e) => { const x = e.target.value.trim(); if (x !== b.billNo) onEdit(b.id, { billNo: x }); }} />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600">Bill date</span>
              <input type="date" defaultValue={b.date} key={`${b.id}-d-${b.date}`} className={FIELD} onBlur={(e) => { if (e.target.value !== b.date) onEdit(b.id, { date: e.target.value }); }} />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600">Supplier GSTIN {stateOf(b.supplierGstin) ? `· ${stateOf(b.supplierGstin)}` : b.foreign ? '· Outside India' : ''}</span>
              <input defaultValue={b.supplierGstin ?? ''} key={`${b.id}-g-${b.supplierGstin}`} className={`${FIELD} font-mono`}
                onBlur={(e) => { const x = e.target.value.trim().toUpperCase() || null; if (x !== b.supplierGstin) onEdit(b.id, { supplierGstin: x }); }} />
            </label>
            <div>
              <span className="text-xs text-slate-600">Billed to</span>
              <p className="min-h-9 py-2 font-mono text-sm text-slate-900">{b.billedToGstin ?? 'Not shown'}</p>
            </div>
            {money('taxable', 'Taxable (₹)')}
            {money('igst', 'IGST (₹)')}
            {money('cgst', 'CGST (₹)')}
            {money('sgst', 'SGST (₹)')}
          </div>
          <p className="mt-3 flex justify-between text-sm"><span className="text-slate-600">Bill total · {SETTLE_WORDS[v.head.settle]}</span><span className="font-semibold tabular-nums">{inrExact(b.total)}</span></p>
          <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800"><span className="font-semibold">{TAX_WORDS[v.tax.kind]}: </span>{v.tax.why}</p>
          {isCredit(b) && <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800"><span className="font-semibold">Credit note: </span>it lowers the expense{b.againstBill ? ` of bill ${b.againstBill}` : ''}. The voucher is a Debit Note.</p>}
          {b.notes && b.confidence >= 0.9 && <p className="mt-2 text-xs text-slate-600">Reader note: {b.notes}</p>}
        </Panel>
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------

/** The party a voucher credits (its Tally party ledger), else the supplier read from the bill. */
const partyOfVoucher = (v: Voucher) => v.lines.find((l) => l.kind === 'party')?.ledger ?? v.bill.supplier;

export function ExpenseVouchersPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const step = (['upload', 'check', 'download'].includes(params.get('step') ?? '') ? params.get('step') : 'upload') as Step;
  const go = (s: Step) => setParams((p) => { p.set('step', s); return p; }, { replace: true });
  /** Approve and Download open only when every file is read (founder, 4 Dec 2026). */
  const goStep = (s: Step) => {
    if (s !== 'upload' && reading) { toast('Wait until every file is read. Then approve.'); return; }
    go(s);
  };

  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : lastMonth()));
  const [bills, setBills] = useState<Bill[]>([]);
  const [files, setFiles] = useState<UpFile[]>([]);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>('todo');
  const [toRemove, setToRemove] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [unpicked, setUnpicked] = useState<Set<string>>(new Set());
  const [view, setView] = useState<'bills' | 'parties'>('bills');
  const [party, setParty] = useState<string | null>(null);
  const [asCards, setAsCards] = useState(false);
  const [cardLimit, setCardLimit] = useState(12);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openHead, setOpenHead] = useState<string | null>(null);
  const [sample, setSample] = useState(false);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [context, setContext] = useState<Context | null>(null);
  const [exportsDone, setExportsDone] = useState<ExportRef[]>([]);
  const pending = useRef<Map<string, File>>(new Map());
  const waiting = useRef<{ headId: string; name: string; month: string }[]>([]);
  const active = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastSaved = useRef('');
  const snap = (f: UpFile[], b: Bill[], a: Iterable<string>, k: Iterable<string>) => JSON.stringify([f, b, [...a], [...k]]);

  useEffect(() => { loadContext().then(setContext).catch(() => setContext(null)); }, []);

  const load = useCallback(() => {
    loadMonth(month).then((doc) => {
      setLoadError(null); setSample(false);
      setBills(doc.bills ?? []);
      setFiles((doc.files ?? []).map((f) => (f.state === 'reading' || f.state === 'waiting' ? { ...f, state: 'failed', at: f.at ?? new Date().toISOString(), error: 'Reading stopped when the page closed. Add the file again.' } : f)));
      setAccepted(new Set(doc.accepted ?? []));
      setExportsDone(doc.exports ?? []);
      setSkipped(new Set(doc.skipped ?? []));
      setSavedAt(doc.savedAt || null);
      lastSaved.current = snap(doc.files ?? [], doc.bills ?? [], doc.accepted ?? [], doc.skipped ?? []);
      setLoaded(month);
    }).catch((e: Error) => setLoadError(e.message));
  }, [month]);
  useEffect(load, [load]);

  // Save the month 1.5 s after the last change (not the sample, not before the first load).
  useEffect(() => {
    if (loaded !== month || sample) return;
    const now = snap(files, bills, accepted, skipped);
    if (now === lastSaved.current) return;
    const t = setTimeout(() => {
      saveMonth({ month, files: files.map((f) => ({ ...f })), bills, accepted: [...accepted], skipped: [...skipped] })
        .then((r) => { lastSaved.current = now; setSavedAt(r.savedAt); })
        .catch((e: Error) => toast(`Not saved: ${e.message}`));
    }, 1500);
    return () => clearTimeout(t);
  }, [bills, files, accepted, skipped, loaded, month, sample]);

  const ctx: Ctx | undefined = useMemo(() => (context && !sample ? { booked: context.booked, tax: context.tax, known: new Set(context.ledgers), types: context.voucherTypes ?? [], billWise: context.billWise ? new Set(context.billWise) : undefined } : undefined), [context, sample]);
  const vouchers = useMemo(() => buildVouchers(bills, new Set(), ctx, sample ? undefined : month).map((v): Voucher => {
    if (skipped.has(v.id)) return { ...v, status: 'skip' };
    if (v.status === 'exported' || v.otherMonth) return v;
    if (accepted.has(v.id)) return { ...v, status: 'ready' };
    return v;
  }), [bills, accepted, skipped, ctx, month, sample]);

  const n = {
    check: vouchers.filter((v) => v.status === 'check').length,
    ambiguous: vouchers.filter((v) => v.status === 'ambiguous').length,
    todo: vouchers.filter((v) => isTodo(v)).length,
    ready: vouchers.filter((v) => v.status === 'ready').length,
    skip: vouchers.filter((v) => v.status === 'skip').length,
    exported: vouchers.filter((v) => v.status === 'exported').length,
  };
  const inFile = exportable(vouchers);
  const blocked = vouchers.filter((v) => v.status === 'ready' && !inFile.includes(v));
  /** What goes in the next XML: the approved vouchers that are ticked. */
  const picked = inFile.filter((v) => !unpicked.has(v.id));
  const pickedIds = new Set(picked.map((v) => v.id));
  const inFileIds = new Set(inFile.map((v) => v.id));
  const scope = vouchers.filter((v) => !inFileIds.has(v.id) || pickedIds.has(v.id));
  const total = inFile.reduce((a, v) => a + v.bill.total, 0);
  const label = monthWords(month);
  const reading = files.filter((f) => f.state === 'reading' || f.state === 'waiting').length;

  // A link to step 2 or 3 while files are read goes back to step 1.
  useEffect(() => { if (reading && step !== 'upload') go('upload'); }, [reading, step]); // eslint-disable-line react-hooks/exhaustive-deps
  // While files are read, redraw each second so the reading time moves.
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [reading]);

  const setFile = (f: { name: string; headId: string }, change: Partial<UpFile>) =>
    setFiles((cur) => cur.map((x) => (x.name === f.name && x.headId === f.headId ? { ...x, ...change } : x)));

  /** Files are read 3 at a time (each is one Claude call on the server), in the order they were added. */
  const readOne = (headId: string, file: File, name: string) => {
    pending.current.set(`${headId}|${name}`, file);
    waiting.current.push({ headId, name, month });
    pump();
  };
  const pump = () => {
    while (active.current < READ_AT_ONCE && waiting.current.length) {
      const job = waiting.current.shift()!;
      const file = pending.current.get(`${job.headId}|${job.name}`);
      if (!file) continue;
      active.current++;
      setFile(job, { state: 'reading', error: undefined, startedAt: new Date().toISOString() });
      readFile(job.month, job.headId, file, job.name).then((got) => {
        setBills((cur) => [...cur.filter((b) => !(b.file === job.name && b.headId === job.headId)), ...got.bills]);
        setFile(job, got.bills.length ? { state: 'read', fileId: got.fileId, at: new Date().toISOString() } : { state: 'failed', fileId: got.fileId, at: new Date().toISOString(), error: 'No bill found in this file.' });
      }).catch((e: unknown) => {
        setFile(job, { state: 'failed', at: new Date().toISOString(), error: e instanceof Error ? e.message : 'Read failed.' });
      }).finally(() => { active.current--; pump(); });
    }
  };
  /** A second file with the same name never replaces the first: it gets " (2)", " (3)" … */
  const uniqueName = (headId: string, name: string, taken: Set<string>) => {
    if (!taken.has(`${headId}|${name}`)) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    let i = 2;
    while (taken.has(`${headId}|${base} (${i})${ext}`)) i++;
    return `${base} (${i})${ext}`;
  };

  const addFiles = (headId: string, list: FileList) => {
    if (sample) { toast('Close the sample first. Select Clear sample.'); return; }
    if (context && !context.configured) { toast('Claude is not connected on the server. Files cannot be read.'); return; }
    const taken = new Set(files.map((f) => `${f.headId}|${f.name}`));
    const add = [...list].map((f) => { const name = uniqueName(headId, f.name, taken); taken.add(`${headId}|${name}`); return { f, name }; });
    const addedAt = new Date().toISOString();
    setFiles((cur) => [...cur, ...add.map(({ f, name }) => ({ name, size: f.size, headId, state: 'waiting' as const, addedAt }))]);
    add.forEach(({ f, name }) => readOne(headId, f, name));
    if (add.some(({ f, name }) => f.name !== name)) toast('A file with the same name is already here. The new file is kept as a copy. Nothing is replaced.');
    toast(`Reading ${plural(add.length, 'file')} for ${HEADS.find((h) => h.id === headId)?.label}.`);
  };
  const retry = (f: UpFile) => {
    const file = pending.current.get(`${f.headId}|${f.name}`);
    if (file) readOne(f.headId, file, f.name); else toast('Add the file again. The page does not keep the file after a reload.');
  };
  const openOriginal = async (f: UpFile) => {
    if (!f.fileId) return;
    try {
      const x = await getFile(month, f.fileId);
      const bytes = Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0));
      save(x.name, bytes, x.mime);
    } catch (e) { toast(e instanceof Error ? e.message : 'The file did not download.'); }
  };
  const removeFile = async (f: UpFile) => {
    const n = bills.filter((b) => b.file === f.name && b.headId === f.headId).length;
    if (n && !(await confirmDialog({ title: `Remove ${f.name}?`, body: `Its ${plural(n, 'voucher')} leave this page. The original file stays stored.`, confirm: 'Remove', danger: true }))) return;
    setFiles((cur) => cur.filter((x) => !(x.name === f.name && x.headId === f.headId)));
    setBills((cur) => cur.filter((b) => !(b.file === f.name && b.headId === f.headId)));
  };
  /** After vouchers are removed, a file with no bill left leaves the Upload step too (its original stays stored). */
  const dropEmptyFiles = (removed: Bill[], left: Bill[]) => {
    const touched = new Set(removed.map((b) => `${b.headId}|${b.file}`));
    const still = new Set(left.map((b) => `${b.headId}|${b.file}`));
    setFiles((cur) => cur.filter((f) => { const k = `${f.headId}|${f.name}`; return !touched.has(k) || still.has(k); }));
  };
  /** Remove one voucher from the page (founder, 5 Dec 2026: "a double lock remove mechanism"): a confirm, then the bill number typed.
   *  A voucher already in an XML or sent to Tally cannot be removed here (it would be booked again from a new read). */
  const removeVoucher = async (id: string) => {
    const b = bills.find((x) => x.id === id);
    if (!b) return;
    if (b.exportedIn) { toast('This voucher is in an XML or in Tally. It cannot be removed here.'); return; }
    if (!(await confirmDialog({ title: `Remove the voucher for ${b.supplier} ${b.billNo || ''}?`, body: 'It leaves this page and the next XML. A file with no bill left also leaves the Upload step. The original file stays stored. Tally does not change.', confirm: 'Next', danger: true }))) return;
    const key = (b.billNo || 'REMOVE').trim();
    const typed = await askText({ title: 'Type to confirm', label: `Type ${key} to remove this voucher`, confirm: 'Remove voucher' });
    if (typed == null) return;
    if (typed.trim().toUpperCase() !== key.toUpperCase()) { toast('The text does not match. Nothing was removed.'); return; }
    dropEmptyFiles([b], bills.filter((x) => x.id !== id));
    setBills((cur) => cur.filter((x) => x.id !== id));
    setAccepted((cur) => { const n = new Set(cur); n.delete(id); return n; });
    setSkipped((cur) => { const n = new Set(cur); n.delete(id); return n; });
    setOpenId(null);
    toast('Voucher removed.');
  };
  /** Remove many Not booked vouchers in one go (founder, 5 Dec 2026). Same double lock: a confirm, then the count typed. */
  const removeMany = async (ids: string[]) => {
    const list = bills.filter((b) => ids.includes(b.id) && !b.exportedIn);
    if (!list.length) return;
    const total = list.reduce((a, b) => a + (b.credit ? -b.total : b.total), 0);
    if (!(await confirmDialog({ title: `Remove ${plural(list.length, 'voucher')}?`, body: `Total ₹${inrExact(total)}. They leave this page and the next XML. Files with no bill left also leave the Upload step. The original files stay stored. Tally does not change.`, confirm: 'Next', danger: true }))) return;
    const typed = await askText({ title: 'Type to confirm', label: `Type ${list.length} to remove ${plural(list.length, 'voucher')}`, confirm: 'Remove vouchers' });
    if (typed == null) return;
    if (typed.trim() !== String(list.length)) { toast('The number does not match. Nothing was removed.'); return; }
    const gone = new Set(list.map((b) => b.id));
    dropEmptyFiles(list, bills.filter((x) => !gone.has(x.id)));
    setBills((cur) => cur.filter((x) => !gone.has(x.id)));
    setAccepted((cur) => new Set([...cur].filter((id) => !gone.has(id))));
    setSkipped((cur) => new Set([...cur].filter((id) => !gone.has(id))));
    setToRemove(new Set());
    toast(`${plural(list.length, 'voucher')} removed.`);
  };
  /** Read a file again from the stored original (no new upload). Refused when one of its bills is already in an XML or in Tally. */
  const readAgain = async (f: UpFile) => {
    if (bills.some((b) => b.file === f.name && b.headId === f.headId && b.exportedIn)) { toast('A bill of this file is in an XML or in Tally. Read again is off for this file.'); return; }
    const mem = pending.current.get(`${f.headId}|${f.name}`);
    if (mem) { readOne(f.headId, mem, f.name); return; }
    if (!f.fileId) { toast('The original is not stored. Add the file again.'); return; }
    try {
      const x = await getFile(month, f.fileId);
      const bytes = Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0));
      readOne(f.headId, new File([bytes], f.name, { type: x.mime }), f.name);
      toast('Reading the file again.');
    } catch (e) { toast(e instanceof Error ? e.message : 'The file did not load.'); }
  };
  /** The next voucher waiting for approval after this one, in the order shown (wraps round). */
  const nextTodo = (after: string | null) => {
    const list = vouchers.filter((v) => isTodo(v) && v.id !== after);
    if (!list.length) return null;
    const order = shown.map((v) => v.id);
    const at = after ? order.indexOf(after) : -1;
    return list.find((v) => order.indexOf(v.id) > at)?.id ?? list[0].id;
  };
  const accept = (id: string) => {
    setAccepted((s) => new Set(s).add(id));
    setSkipped((s) => { const x = new Set(s); x.delete(id); return x; });
    setOpenId(nextTodo(id));
  };
  const unapprove = (id: string) => setAccepted((s) => { const x = new Set(s); x.delete(id); return x; });
  const skip = (id: string) => { setSkipped((s) => new Set(s).add(id)); setOpenId(null); };
  // Any change to an approved voucher takes the approval away: it must be approved again.
  const edit = (id: string, change: Partial<Bill>) => { unapprove(id); setBills((cur) => cur.map((b) => {
    if (b.id !== id) return b;
    const x = { ...b, ...change };
    if ('taxable' in change || 'igst' in change || 'cgst' in change || 'sgst' in change) x.total = r2(x.taxable + x.igst + x.cgst + x.sgst);
    if ('billNo' in change || 'date' in change || 'taxable' in change) x.confidence = Math.max(x.confidence, 0.9);
    return x;
  })); };

  const override = (id: string, change: OverrideChange | null) => { unapprove(id); setBills((cur) => cur.map((b) => {
    if (b.id !== id) return b;
    const next = change ? mergeOverride(b.override, change) : undefined;
    const x = { ...b };
    if (next) x.override = next; else delete x.override;
    return x;
  })); };

  const showSample = () => {
    const s = sampleBills();
    const seen = new Set<string>();
    setSample(true);
    setBills(s);
    setFiles(s.filter((b) => !seen.has(b.file) && seen.add(b.file)).map((b) => ({ name: b.file, size: 0, headId: b.headId, state: 'read' as const })));
    setAccepted(new Set()); setSkipped(new Set());
  };
  /** Clear one head (work in phases): its files and bills leave the page. Bills already in an XML stay, so they are never booked twice. */
  const clearHead = async (headId: string) => {
    const label0 = HEADS.find((h) => h.id === headId)?.label ?? headId;
    const mine = bills.filter((b) => b.headId === headId);
    const kept = mine.filter((b) => b.exportedIn).length;
    if (!(await confirmDialog({ title: `Clear ${label0}?`, body: `This removes the ${label0} files and ${mine.length - kept} bills from the page.${kept ? ` ${kept} bills already in an XML stay.` : ''} The original files stay stored. Tally does not change.`, confirm: `Clear ${label0}`, danger: true }))) return;
    const gone = new Set(mine.filter((b) => !b.exportedIn).map((b) => b.id));
    const keepFiles = new Set(mine.filter((b) => b.exportedIn).map((b) => b.file));
    setFiles((cur) => cur.filter((f) => f.headId !== headId || keepFiles.has(f.name)));
    setBills((cur) => cur.filter((b) => !gone.has(b.id)));
    setAccepted((cur) => new Set([...cur].filter((id) => !gone.has(id))));
    setSkipped((cur) => new Set([...cur].filter((id) => !gone.has(id))));
    setOpenHead(null);
  };
  const clearMonth = async () => {
    if (sample) { load(); return; }
    if (!(await confirmDialog({ title: `Clear ${label}?`, body: 'This removes every file and voucher of this month from the page. The original files and the XML history stay stored. Tally does not change.', confirm: 'Clear month', danger: true }))) return;
    setFiles([]); setBills([]); setAccepted(new Set()); setSkipped(new Set());
  };

  /** Download the XML (and the guide), keep both on the server, and mark the bills "In XML" so the next file leaves them out. */
  const exportNow = async (withGuide: boolean) => {
    if (!picked.length) return;
    const xml = tallyXml(scope);
    const guide = checkGuide(scope, label);
    const ids = picked.map((v) => v.id);
    const total = picked.reduce((a, v) => a + (isCredit(v.bill) ? -v.bill.total : v.bill.total), 0);
    const n0 = exportsDone.length + 1;
    const nameOf = (what: 'Tally XML' | 'Check guide') => exportFileName({ parties: picked.map(partyOfVoucher), dates: picked.map((v) => v.bill.date), count: picked.length, what });
    save(`${nameOf('Tally XML')}.xml`, xml, 'application/xml');
    if (withGuide) saveGuide(await loadXlsx(), guide, `${nameOf('Check guide')}.xlsx`);
    if (sample) { toast(`Sample XML with ${plural(ids.length, 'voucher')} downloaded. Sample files are not kept.`); return; }
    try {
      const ref = await saveExport(month, { xml, guide, ids, total });
      setExportsDone((cur) => [...cur, ref]);
      const mark = new Set(ids);
      setBills((cur) => cur.map((b) => (mark.has(b.id) ? { ...b, exportedIn: { id: ref.id, at: ref.at } } : b)));
      toast(`XML ${n0} with ${plural(ids.length, 'voucher')} downloaded and kept. These bills stay out of the next XML.`);
    } catch (e) {
      toast(`Downloaded, but not kept: ${e instanceof Error ? e.message : 'save failed'}. Do not import it twice.`);
    }
  };
  /** Tally made these vouchers (Send to Tally): keep the same record as a download, so they stay out of the next XML and send. */
  const recordSent = async (keys: string[]) => {
    if (sample) return;
    const done = new Set(keys);
    const sent = scope.filter((v) => done.has(v.id));
    try {
      const ref = await saveExport(month, { xml: tallyXml(sent), guide: checkGuide(sent, label), ids: keys, total: sent.reduce((a, v) => a + (isCredit(v.bill) ? -v.bill.total : v.bill.total), 0) });
      setExportsDone((cur) => [...cur, ref]);
      setBills((cur) => cur.map((b) => (done.has(b.id) ? { ...b, exportedIn: { id: ref.id, at: ref.at } } : b)));
    } catch (e) { toast(`Sent to Tally, but the record was not kept: ${e instanceof Error ? e.message : 'save failed'}.`); }
  };
  const downloadGuide = async () => { saveGuide(await loadXlsx(), checkGuide(scope, label), `Check guide ${label}.xlsx`); toast('Check guide downloaded.'); };
  const loadXml = useCallback(async (id: string) => (await getExport(month, id)).xml, [month]);
  const pastDownload = async (r: ExportRef, what: 'xml' | 'guide', i: number) => {
    try {
      const x = await getExport(month, r.id);
      const ids = new Set(r.ids);
      const vs = vouchers.filter((v) => ids.has(v.id));
      const name = exportFileName({ parties: vs.map(partyOfVoucher), dates: vs.length ? vs.map((v) => v.bill.date) : [`${month}-01`], count: r.vouchers || vs.length, what: what === 'xml' ? 'Tally XML' : 'Check guide', at: new Date(r.at), prefix: vs.length ? '' : `Expense vouchers ${label} ${i}` });
      if (what === 'xml') save(`${name}.xml`, x.xml, 'application/xml');
      else saveGuide(await loadXlsx(), x.guide, `${name}.xlsx`);
    } catch (e) { toast(e instanceof Error ? e.message : 'The file did not download.'); }
  };
  const bookAgain = async (id: string) => {
    if (!(await confirmDialog({ title: 'Put this bill back in the next XML?', body: 'Do this only if the old XML was not imported into Tally. Else the bill is booked twice.', confirm: 'Put back' }))) return;
    setBills((cur) => cur.map((b) => { if (b.id !== id) return b; const x = { ...b }; delete x.exportedIn; return x; }));
    setOpenId(null);
  };

  const primary = step === 'upload'
    ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => goStep('check')} disabled={!bills.length || reading > 0} title={reading ? 'Wait until every file is read.' : undefined}>{reading ? `Reading ${reading}` : 'Next: Approve'}</Button>
    : step === 'check'
      ? <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => go('download')}>Next: Download</Button>
      : <Button variant="primary" icon={<Download size={16} />} onClick={() => void exportNow(true)} disabled={!picked.length}>Download {picked.length ? `${picked.length} vouchers` : 'XML'}</Button>;

  const status = sample
    ? <StatusPill toneName="info" dot>Sample data · {label}</StatusPill>
    : reading
      ? <StatusPill toneName="info" dot>Reading {reading} · {label}</StatusPill>
      : <StatusPill toneName={context?.ledgers.length ? 'positive' : 'warning'} dot>
        {label} · {context?.ledgers.length ? `${context.ledgers.length} Tally ledgers` : 'Tally ledgers not read'}{savedAt ? ` · Saved ${timeWords(savedAt)}` : ''}
      </StatusPill>;

  const partyOf = (v: Voucher) => v.lines.find((l) => l.kind === 'party')?.ledger ?? v.bill.supplier;
  const shown = vouchers.filter((v) => (filter === 'todo' ? v.status === 'check' || v.status === 'review' : v.status === filter) && (!party || partyOf(v) === party));
  const byParty = [...shown.reduce((m, v) => { const k = partyOf(v); const r = m.get(k) ?? { party: k, list: [] as Voucher[] }; r.list.push(v); return m.set(k, r); }, new Map<string, { party: string; list: Voucher[] }>()).values()]
    .sort((a, b) => b.list.length - a.list.length);
  const toCreate = ledgersToCreate(vouchers.filter((v) => v.status !== 'skip' && v.status !== 'exported'));
  // The day of each bill the stored books already hold: Check Tally again reads those days live.
  const tallyDayOf = (b: Bill): string | null => {
    const no = b.billNo.trim().toUpperCase(), gst = (b.supplierGstin ?? '').toUpperCase(), party = b.learned?.partyLedger;
    return context?.booked?.find((r) => r.ref === no && ((!!party && r.party === party) || (!!gst && r.gstin === gst)))?.date ?? null;
  };
  const tallyDays = [...new Set(vouchers.filter((v) => v.status === 'skip').map((v) => tallyDayOf(v.bill)).filter((d): d is string => !!d))].sort();
  /** Reads the ledger masters again and the given days live from Tally (READ ONLY), then loads the context again. */
  const refreshTally = async (days: string[]) => {
    setRefreshing(true);
    try {
      const r = await refreshFromTally(days);
      if (r.status === 'not_connected') { toast(r.detail || 'Tally is not connected.'); return; }
      if (r.status === 'down') { toast(`Tally did not answer. Open TallyPrime with the company, then try again.${r.error ? ` (${r.error})` : ''}`); return; }
      setContext(await loadContext());
      const parts = [r.masters ? 'Ledgers read again' : 'Ledgers not read', r.read?.length ? `${plural(r.read.length, 'day')} read again` : '', r.failed?.length ? `${plural(r.failed.length, 'day')} not read` : ''].filter(Boolean);
      toast(`${parts.join('. ')}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Tally could not be read.');
    } finally { setRefreshing(false); }
  };
  const headFiles = openHead ? files.filter((f) => f.headId === openHead) : [];
  const moves = ledgerMoves(picked);

  return (
    <>
      <PageHeader
        title="Monthly expense vouchers"
        status={status}
        description="Upload the month's expense bills by head. Approve each voucher. Download the Tally XML and the check guide."
        help={<ul className="list-disc space-y-1 pl-4">
          <li>One voucher per bill. Sales stay with Tranzact and the plugins.</li>
          <li>A person approves each voucher. Only approved vouchers go in the XML. A change after approval needs a new approval.</li>
          <li>GST type comes from the supplier GSTIN and the GSTIN the bill is billed to.</li>
          <li>Transporter bills with no GST go on reverse charge (RCM).</li>
          <li>The ledger comes from past vouchers of the same party in the stored Tally books ({context?.periods.length ? context.periods.join(' to ') : 'none stored'}).</li>
          <li>A bill number that is already booked in Tally is not booked again.</li>
          <li>The work of each month is saved. Tally does not change until you import the XML.</li>
          <li>Every uploaded file is kept. A file with the same name is added as a copy, never replaced.</li>
          <li>Every XML you download is kept with its guide. Its bills stay out of the next XML.</li>
        </ul>}
        actions={<>
          <label className="sr-only" htmlFor="ev-month">Month</label>
          <input id="ev-month" type="month" value={month} disabled={reading > 0} title={reading ? 'Wait until the files are read.' : undefined} onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          {primary}
        </>}
        tabs={BOOK_TABS}
        tab="expenses"
        onTab={(id) => nav(bookHref(id))}
      />
      <PageBody>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <SegmentedControl aria-label="Step" value={step} onChange={(s: Step) => goStep(s)} options={[
            { id: 'upload', label: `1. Upload · ${files.length}` },
            { id: 'check', label: reading ? '2. Approve · after reading' : `2. Approve · ${n.todo}` },
            { id: 'download', label: '3. Download' },
          ]} />
          {reading > 0 && <span className="text-xs text-slate-600">Approve opens when every file is read. {reading} left.</span>}
        </div>
        {loadError ? <ErrorBox onRetry={load}>The saved work for {label} did not load. {loadError}</ErrorBox>
          : loaded !== month && !sample ? <Loading label={`Opening ${label}`} />
            : <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiTile label="Files" value={files.length} sub={`${new Set(files.map((f) => f.headId)).size} heads`} />
                <KpiTile label="Bills read" value={bills.length} sub={`${n.skip} not booked`} />
                <KpiTile label="To approve" value={n.todo} tone={n.check ? 'warning' : 'default'} sub={n.todo ? `${n.check} to check · ${n.ambiguous} ambiguous · ${n.ready} approved` : `${n.ready} approved`} />
                <KpiTile label="Approved for XML" value={inrShort(total)} sub={plural(inFile.length, 'voucher')} />
              </div>

              {step === 'upload' && (
                <div className="mt-4">
                  {!sample && <ReadingPanel files={files} bills={bills} now={nowMs} onRetry={retry} onOpenHead={setOpenHead} />}
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">Drop the bills on their head</h2>
                    <InfoTip label="What the reader takes">PDF or photo, many files a head, up to 20 MB each. A PDF with many bills gives one voucher per bill.</InfoTip>
                    <span className="ml-auto flex gap-1">
                      {!files.length && !sample && <Button size="sm" variant="text" onClick={showSample}>Try sample bills</Button>}
                      {(files.length > 0 || sample) && <Button size="sm" variant="text" onClick={() => void clearMonth()}>{sample ? 'Clear sample' : 'Clear month'}</Button>}
                    </span>
                  </div>
                  {(() => {
                    const waiting = HEADS.filter((h) => h.id !== 'other' && !files.some((f) => f.headId === h.id));
                    return files.length > 0 && waiting.length > 0 && !sample
                      ? <p className="mb-2 text-sm text-amber-800">Bills pending for {plural(waiting.length, 'head')}: {waiting.map((h) => h.label).join(', ')}. Add them, or leave them out when the head had no bill this month.</p>
                      : null;
                  })()}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {HEADS.map((h) => (
                      <HeadCard key={h.id} head={h}
                        files={files.filter((f) => f.headId === h.id)}
                        bills={bills.filter((b) => b.headId === h.id).length}
                        toCheck={vouchers.filter((v) => v.head.id === h.id && isTodo(v)).length}
                        onAdd={addFiles} onOpen={() => setOpenHead(h.id)} />
                    ))}
                  </div>
                </div>
              )}

              {step === 'check' && toCreate.length > 0 && (
                <Panel className="mt-4" title="Ledgers to create in Tally" count={toCreate.length}
                  action={<span className="flex items-center gap-2">
                    <Button size="sm" icon={<RotateCw size={14} />} disabled={refreshing} onClick={() => void refreshTally([])}>{refreshing ? 'Reading Tally' : 'Reload ledgers from Tally'}</Button>
                    <InfoTip label="Why">The tool never makes a ledger or a voucher type. Create these in TallyPrime, then select Reload ledgers from Tally. The vouchers then leave Check.</InfoTip>
                  </span>}>
                  <ul className="divide-y divide-slate-200">
                    {toCreate.map((t) => (
                      <li key={t.ledger} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                        <span className="min-w-0 flex-1 font-medium text-slate-900">{t.ledger}</span>
                        <StatusPill size="sm">{t.kind === 'party' ? 'Party ledger' : t.kind === 'expense' ? 'Expense ledger' : t.kind === 'tds' ? 'TDS ledger' : 'GST ledger'}</StatusPill>
                        <span className="text-xs text-slate-600">{plural(t.vouchers.length, 'voucher')} wait: {t.vouchers.slice(0, 3).map((v) => v.bill.billNo || v.bill.supplier).join(', ')}{t.vouchers.length > 3 ? ' …' : ''}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
              {step === 'check' && (
                <Panel className="mt-4" title="Vouchers" count={shown.length} flush
                  action={<span className="flex flex-wrap items-center gap-2">
                    <SegmentedControl size="sm" aria-label="Show" value={filter} onChange={(f) => { setFilter(f); setCardLimit(12); setToRemove(new Set()); }} options={[
                      { id: 'todo', label: `To approve ${n.todo - n.ambiguous}` },
                      { id: 'ambiguous', label: `Ambiguous ${n.ambiguous}` },
                      { id: 'ready', label: `Approved ${n.ready}` },
                      { id: 'skip', label: `Not booked ${n.skip}` },
                      { id: 'exported', label: `In XML ${n.exported}` },
                    ]} />
                    <SegmentedControl size="sm" aria-label="Group" value={view} onChange={(x) => { setView(x); if (x === 'parties') setParty(null); }} options={[
                      { id: 'bills', label: 'Bills' }, { id: 'parties', label: 'By party' },
                    ]} />
                    {party && <Button size="sm" variant="text" onClick={() => setParty(null)}>Party: {party} ×</Button>}
                    {filter === 'skip' && tallyDays.length > 0 && <Button size="sm" variant="text" icon={<RotateCw size={14} />} disabled={refreshing} title="Reads Tally again for the days of the bills marked as already in Tally."
                      onClick={() => void refreshTally(tallyDays.slice(-6))}>{refreshing ? 'Reading Tally' : `Check Tally again (${plural(Math.min(6, tallyDays.length), 'day')})`}</Button>}
                    {view === 'bills' && <Button size="sm" variant="text" onClick={() => setAsCards((x) => !x)}>{asCards ? 'Show as table' : 'Show as vouchers'}</Button>}
                  </span>}>
                  {view === 'parties' && shown.length ? (
                    <DataTable label="Vouchers by party" rows={byParty} rowKey={(g) => g.party} onRow={(g) => { setParty(g.party); setView('bills'); }} minWidth={760}
                      columns={[
                        { key: 'party', label: 'Party (Tally ledger)', main: true, cell: (g) => <span><span className="block font-medium text-slate-900">{g.party}</span><span className="text-xs text-slate-500">{[...new Set(g.list.map((v) => v.voucherType))].join(', ')}</span></span> },
                        { key: 'n', label: 'Vouchers', num: true, cell: (g) => g.list.length },
                        { key: 'taxable', label: 'Taxable (₹)', num: true, cell: (g) => inrExact(g.list.reduce((a, v) => a + (isCredit(v.bill) ? -1 : 1) * v.bill.taxable, 0)) },
                        { key: 'gst', label: 'GST (₹)', num: true, cell: (g) => inrExact(g.list.reduce((a, v) => a + (isCredit(v.bill) ? -1 : 1) * gstOf(v.bill), 0)) },
                        { key: 'tds', label: 'TDS (₹)', num: true, wideOnly: true, cell: (g) => inrExact(g.list.reduce((a, v) => a + (v.tds?.amount ?? 0), 0)) },
                        { key: 'chk', label: 'To check', emph: true, cell: (g) => { const c = g.list.filter((v) => v.status === 'check' || v.status === 'ambiguous').length; return c ? <StatusPill size="sm" toneName="warning" dot>{c}</StatusPill> : <StatusPill size="sm" toneName="positive" dot>0</StatusPill>; } },
                      ]} />
                  ) : shown.length && asCards ? (
                    <div className="p-4">
                      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        {shown.slice(0, cardLimit).map((v) => (
                          <div key={v.id} role="button" tabIndex={0} aria-label={`Open voucher ${v.bill.billNo || v.bill.supplier}`}
                            onClick={() => setOpenId(v.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(v.id); } }}
                            className="cursor-pointer rounded-xl outline-none transition-shadow hover:shadow-pop focus-visible:ring-2 focus-visible:ring-accent-500">
                            <TallyVoucher v={v} />
                          </div>
                        ))}
                      </div>
                      {shown.length > cardLimit && <Button className="mt-3" size="sm" onClick={() => setCardLimit((x) => x + 12)}>Show {Math.min(12, shown.length - cardLimit)} more of {shown.length - cardLimit}</Button>}
                    </div>
                  ) : shown.length ? (
                    <>
                    {filter === 'skip' && (
                      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2 text-sm">
                        <span className="text-slate-700">{toRemove.size} of {shown.length} selected</span>
                        <Button size="sm" variant="text" onClick={() => setToRemove(new Set(shown.map((v) => v.id)))}>Select all</Button>
                        {toRemove.size > 0 && <Button size="sm" variant="text" onClick={() => setToRemove(new Set())}>Clear</Button>}
                        <Button size="sm" icon={<X size={14} />} disabled={!toRemove.size} onClick={() => void removeMany([...toRemove])}>Remove selected</Button>
                      </div>
                    )}
                    <DataTable label="Vouchers" rows={shown} rowKey={(v) => v.id} onRow={(v) => setOpenId(v.id)} minWidth={860}
                      columns={[
                        ...(filter === 'skip' ? [{ key: 'pick', label: 'Select', cell: (v: Voucher) => (
                          <input type="checkbox" aria-label={`Select ${v.bill.billNo || v.bill.supplier}`} checked={toRemove.has(v.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setToRemove((cur) => { const n = new Set(cur); if (e.target.checked) n.add(v.id); else n.delete(v.id); return n; })}
                            className="h-4 w-4 accent-current" />
                        ) }] : []),
                        { key: 'bill', label: 'Bill', main: true, cell: (v) => <span><span className="block font-medium text-slate-900">{v.bill.supplier}</span><span className="font-mono text-xs text-slate-600">{v.bill.billNo || 'No bill number'}</span></span> },
                        { key: 'date', label: 'Date', cell: (v) => <span><span className="block tabular-nums">{v.date ? dayLabel(v.date) : 'No date'}</span>{v.date && v.bill.date && v.date !== v.bill.date && <span className="text-xs text-slate-500">bill {dayLabel(v.bill.date)}</span>}</span> },
                        { key: 'type', label: 'Voucher type', quiet: true, wideOnly: true, cell: (v) => <span><span className="block">{v.voucherType}</span><span className="text-xs text-slate-500">{v.head.label}{v.bill.override ? ' · changed' : ''}</span></span> },
                        { key: 'tax', label: 'Tax', cell: (v) => <StatusPill size="sm" toneName={TAX_TONE[v.tax.kind]}>{TAX_WORDS[v.tax.kind]}</StatusPill> },
                        { key: 'taxable', label: 'Taxable (₹)', num: true, cell: (v) => (isCredit(v.bill) ? `−${inrExact(v.bill.taxable)}` : inrExact(v.bill.taxable)) },
                        { key: 'gst', label: 'GST (₹)', num: true, cell: (v) => inrExact(gstOf(v.bill)) },
                        { key: 'tds', label: 'TDS (₹)', num: true, wideOnly: true, cell: (v) => (v.tds ? inrExact(v.tds.amount) : '–') },
                        { key: 'status', label: 'Status', emph: true, cell: (v) => <StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill> },
                      ]}
                      total={{
                        bill: 'Total',
                        taxable: inrExact(shown.reduce((a, v) => a + v.bill.taxable, 0)),
                        gst: inrExact(shown.reduce((a, v) => a + gstOf(v.bill), 0)),
                        tds: inrExact(shown.reduce((a, v) => a + (v.tds?.amount ?? 0), 0)),
                      }} />
                    </>
                  ) : <div className="p-4"><Empty title={!bills.length ? 'No bills yet' : filter === 'todo' ? 'Nothing to approve' : 'No vouchers'} hint={!bills.length ? 'Go to step 1 and upload the bills.' : filter === 'todo' ? 'Every voucher is approved or set aside. Go to step 3.' : undefined} /></div>}
                </Panel>
              )}

              {step === 'download' && (
                <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <div className="space-y-4">
                    <Panel title="Choose and download" count={picked.length}>
                      <PickList vouchers={inFile} unpicked={unpicked} setUnpicked={setUnpicked} />
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant="primary" icon={<Download size={16} />} onClick={() => void exportNow(true)} disabled={!picked.length}>XML and guide</Button>
                        <Button icon={<Download size={16} />} onClick={() => void exportNow(false)} disabled={!picked.length}>XML only</Button>
                        <Button icon={<Download size={16} />} onClick={() => void downloadGuide()} disabled={!picked.length}>Guide only</Button>
                        {!sample && <SendToTally tool="expense" month={month} items={expenseSendItems(scope).filter((i) => pickedIds.has(i.key))} onCreated={recordSent} />}
                      </div>
                      {n.todo + n.skip + n.exported > 0 && <p className="mt-3 text-xs text-slate-600">Only approved vouchers go in the XML. Out of it: {n.todo} not approved, {n.skip} not booked, {n.exported} in an earlier XML.</p>}
                      {blocked.length > 0 && <p className="mt-2 text-xs text-amber-800">{blocked.length} approved voucher(s) are not in the XML: {blocked.slice(0, 3).map((v) => v.bill.billNo || v.bill.file).join(', ')}{blocked.length > 3 ? ' …' : ''}. Create the ledgers in Tally first (see "Ledgers to create"), or fix the voucher type.</p>}
                    </Panel>
                    <ExportHistory tool="expense" rows={exportsDone.map((r) => ({ id: r.id, at: r.at, summary: `${plural(r.vouchers, 'voucher')} · ${inrShort(r.total)}${r.by ? ` · ${r.by}` : ''}` }))}
                      empty={`No XML downloaded for ${label} yet. Each download is kept here.`} load={loadXml}
                      onDownload={(id, what, n) => { const r = exportsDone.find((x) => x.id === id); if (r) void pastDownload(r, what, n); }} />
                    <Panel title="Import and check">
                      <ol className="space-y-2">
                        {checkSteps(picked, label).map((s, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{s}</li>)}
                      </ol>
                    </Panel>
                  </div>
                  <div className="space-y-4 lg:col-span-2">
                    <Panel title="Ledger totals after import" count={moves.length} flush>
                      <DataTable label="Ledger totals" rows={moves} rowKey={(m) => m.ledger} limit={10} empty="No vouchers in the file yet."
                        columns={[
                          { key: 'ledger', label: 'Ledger', main: true, cell: (m) => m.ledger },
                          { key: 'vouchers', label: 'Vouchers', num: true, quiet: true, wideOnly: true, cell: (m) => m.vouchers },
                          { key: 'dr', label: 'Debit (₹)', num: true, cell: (m) => (m.dr ? inrExact(m.dr) : '–') },
                          { key: 'cr', label: 'Credit (₹)', num: true, cell: (m) => (m.cr ? inrExact(m.cr) : '–') },
                        ]}
                        total={{ ledger: 'Total', dr: inrExact(moves.reduce((a, m) => a + m.dr, 0)), cr: inrExact(moves.reduce((a, m) => a + m.cr, 0)) }} />
                    </Panel>
                    <Panel title="By head" flush>
                      <DataTable label="By head" rows={headSums(inFile)} rowKey={(s) => s.head.id} limit={0} empty="No vouchers in the file yet."
                        columns={[
                          { key: 'head', label: 'Head', main: true, cell: (s) => s.head.label },
                          { key: 'bills', label: 'Bills', num: true, cell: (s) => s.bills },
                          { key: 'taxable', label: 'Taxable (₹)', num: true, cell: (s) => inrExact(s.taxable) },
                          { key: 'gst', label: 'GST (₹)', num: true, cell: (s) => inrExact(s.gst) },
                          { key: 'total', label: 'Bill total (₹)', num: true, emph: true, cell: (s) => inrExact(s.total) },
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
                  {step === 'upload' ? 'Next: Approve' : 'Next: Download'}
                </Button>}
              </div>
            </>}
      </PageBody>

      <VoucherDrawer v={vouchers.find((v) => v.id === openId) ?? null} ledgers={context?.ledgers ?? []} voucherTypes={context?.voucherTypes ?? []}
        left={n.todo - (vouchers.find((v) => v.id === openId && isTodo(v)) ? 1 : 0)}
        onNext={() => setOpenId(nextTodo(openId))} onUnapprove={unapprove}
        onClose={() => setOpenId(null)} onAccept={accept} onSkip={skip} onEdit={edit} onOverride={override} onBookAgain={(id) => void bookAgain(id)} onRemove={(id) => void removeVoucher(id)}
        tallyDay={(() => { const ov = vouchers.find((x) => x.id === openId); return ov ? tallyDayOf(ov.bill) : null; })()} onCheckTally={(d) => void refreshTally(d)} checking={refreshing} />

      <Drawer open={!!openHead} onClose={() => setOpenHead(null)} title={HEADS.find((h) => h.id === openHead)?.label} subtitle={`${plural(headFiles.length, 'file')}. Select a bill to see its voucher.`} width={560}>
        <ul className="divide-y divide-slate-200">
          {headFiles.map((f) => {
            const read = bills.filter((b) => b.file === f.name && b.headId === f.headId).length;
            const fileVouchers = vouchers.filter((v) => v.bill.file === f.name && v.bill.headId === f.headId);
            return (
              <li key={f.name} className="py-2">
                <div className="flex items-center gap-3">
                <FileText size={16} className="shrink-0 text-slate-500" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-slate-900" title={f.name}>{f.name}</span>
                  <span className={`text-xs ${f.state === 'failed' ? 'text-red-700' : 'text-slate-600'}`}>
                    {f.state === 'read' ? `${plural(read, 'bill')} read` : f.state === 'failed' ? f.error ?? 'Read failed.' : f.state === 'reading' ? `Reading · ${dur(secs(f.startedAt, undefined, nowMs))}` : 'Waiting to read'}
                  </span>
                </span>
                {f.state === 'failed' && <Button size="sm" variant="text" icon={<RotateCw size={14} />} onClick={() => retry(f)}>Try again</Button>}
                {f.state === 'read' && f.fileId && <Button size="sm" variant="text" icon={<RotateCw size={14} />} aria-label={`Read ${f.name} again`} onClick={() => void readAgain(f)}>Read again</Button>}
                {f.fileId && <Button size="sm" variant="text" icon={<Download size={14} />} aria-label={`Download ${f.name}`} onClick={() => void openOriginal(f)}>Original</Button>}
                <Button size="sm" variant="text" icon={<X size={14} />} aria-label={`Remove ${f.name}`} onClick={() => void removeFile(f)}>Remove</Button>
                </div>
                {fileVouchers.length > 0 && (
                  <ul className="ml-7 mt-1 space-y-1">
                    {fileVouchers.map((v) => (
                      <li key={v.id}>
                        <Button size="sm" variant="text" className="!h-auto w-full !justify-between !px-2 !py-1 text-left" onClick={() => setOpenId(v.id)}>
                          <span className="min-w-0 truncate font-normal text-slate-800"><span className="font-mono text-xs">{v.bill.billNo || 'No bill number'}</span> · {v.date ? dayLabel(v.date) : 'No date'}{isCredit(v.bill) ? ' · credit note' : ''}</span>
                          <span className="flex shrink-0 items-center gap-2 font-normal"><span className="tabular-nums text-slate-700">{isCredit(v.bill) ? '−' : ''}{inrExact(v.bill.total)}</span><StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill></span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {openHead && headFiles.length > 0 && <Button className="mt-4" size="sm" variant="text" onClick={() => void clearHead(openHead)}>Clear {HEADS.find((h) => h.id === openHead)?.label}</Button>}
      </Drawer>
    </>
  );
}

export default ExpenseVouchersPage;
