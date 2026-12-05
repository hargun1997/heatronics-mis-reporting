// Expense vouchers: the voucher as Tally shows it (type, date, supplier invoice, party, Dr / Cr lines, narration).
// Editable in the drawer (voucher type, ledger of every line, tax type, TDS, narration); read-only as cards in the "vouchers" view.
import { RotateCcw } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { StatusPill, type PillTone } from '../../components/ui/StatusPill';
import { dayLabel, inrExact } from '../../utils/money';
import {
  balanced, crTotal, DEFAULT_VOUCHER_TYPES, drTotal, TAX_WORDS, TDS_CHOICES, tdsChoiceId,
  type OverrideChange, type TaxKind, type Voucher, type VoucherStatus,
} from '../../data/expenseVouchers/model';

const STATUS: Record<VoucherStatus, { word: string; tone: PillTone }> = {
  review: { word: 'To approve', tone: 'info' },
  check: { word: 'Check', tone: 'warning' },
  ambiguous: { word: 'Ambiguous', tone: 'brand' },
  ready: { word: 'Approved', tone: 'positive' },
  skip: { word: 'Not booked', tone: 'neutral' },
  exported: { word: 'In XML', tone: 'neutral' },
};
const TAX_KINDS: TaxKind[] = ['igst', 'cgst-sgst', 'rcm-igst', 'rcm-cgst-sgst', 'none'];
const INPUT = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';

export function TallyVoucher({ v, edit, voucherTypes = [], ledgers = [], onChange, onReset }: {
  v: Voucher;
  edit?: boolean;
  voucherTypes?: string[];
  /** Tally ledger names: the TDS line picks from the TDS payable ones (a list, so every section shows, not only the typed text). */
  ledgers?: string[];
  onChange?: (change: OverrideChange) => void;
  onReset?: () => void;
}) {
  const b = v.bill;
  const party = v.lines.find((l) => l.kind === 'party');
  // Only Tally's own voucher types (from the stored Day Books). Without Tally data the usual names are offered.
  const types = voucherTypes.length ? [...new Set([...voucherTypes, v.voucherType])] : [...new Set([v.voucherType, ...DEFAULT_VOUCHER_TYPES])];
  const ok = balanced(v);
  const tdsLedgers = ledgers.filter((n) => /^tds payable/i.test(n.trim())).sort();
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        {edit ? (
          <label className="flex min-w-0 items-center gap-2 text-xs text-slate-600">
            <span className="shrink-0">Voucher type</span>
            <select value={v.voucherType} className={`${INPUT} min-w-52 font-semibold text-slate-900`}
              onChange={(e) => onChange?.({ voucherType: e.target.value || undefined })}>
              {types.map((t) => <option key={t} value={t}>{t}{voucherTypes.length && !voucherTypes.includes(t) ? ' (not in Tally)' : ''}</option>)}
            </select>
          </label>
        ) : <span className="text-sm font-semibold text-slate-900">{v.voucherType}</span>}
        <span className="flex items-center gap-2 text-xs text-slate-600">
          No. Auto · {v.date ? dayLabel(v.date) : 'No date'}{v.date && b.date && v.date !== b.date ? ` (bill ${dayLabel(b.date)})` : ''}
          {!edit && <StatusPill size="sm" toneName={STATUS[v.status].tone} dot>{STATUS[v.status].word}</StatusPill>}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3 py-2 text-xs">
        <dt className="text-slate-600">Voucher date</dt><dd className="font-medium text-slate-900">{v.date ? dayLabel(v.date) : 'No date'}</dd>
        <dt className="text-slate-600">Supplier invoice</dt><dd className="font-mono text-slate-900">{b.billNo || 'Not read'}{b.date ? <span className="font-sans text-slate-600"> · dated {dayLabel(b.date)}</span> : null}</dd>
        <dt className="text-slate-600">Party A/c name</dt><dd className="truncate text-slate-900">{party?.ledger}</dd>
      </dl>
      <div className="border-t border-slate-200">
        <div className="grid grid-cols-[2.5rem_1fr_7rem_7rem] gap-2 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600">
          <span /><span>Particulars</span><span className="text-right">Debit (₹)</span><span className="text-right">Credit (₹)</span>
        </div>
        {v.lines.map((l) => {
          const changed = l.ledger !== l.suggested;
          return (
            <div key={l.key} className="grid grid-cols-[2.5rem_1fr_7rem_7rem] items-center gap-2 border-t border-slate-100 px-3 py-1.5 text-sm">
              <span className="text-xs font-semibold text-slate-500">{l.side}</span>
              {edit && l.kind === 'tds' && tdsLedgers.length > 0 ? (
                <span className="min-w-0">
                  <select value={l.ledger} aria-label="TDS ledger" className={`${INPUT} ${changed ? 'border-accent-500' : ''}`}
                    onChange={(e) => onChange?.({ ledger: { key: l.key, name: e.target.value, suggested: l.suggested } })}>
                    {[...new Set([l.ledger, ...tdsLedgers])].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <span className="block truncate text-xs text-slate-600">{changed ? `Suggested: ${l.suggested}. ` : ''}The rate follows the ledger. {v.tds ? `${Math.round(v.tds.rate * 1000) / 10}% of ${inrExact(v.tds.base ?? 0)}.` : ''}</span>
                </span>
              ) : edit ? (
                <span className="min-w-0">
                  <input list="ev-ledgers" defaultValue={l.ledger} key={`${b.id}-${l.key}-${l.ledger}`} aria-label={`Ledger for ${l.key}`}
                    className={`${INPUT} ${changed ? 'border-accent-500' : ''}`}
                    onBlur={(e) => { if (e.target.value.trim() !== l.ledger) onChange?.({ ledger: { key: l.key, name: e.target.value, suggested: l.suggested } }); }} />
                  {changed && <span className="block truncate text-xs text-slate-600">Suggested: {l.suggested}</span>}
                </span>
              ) : <span className="truncate text-slate-900">{l.ledger}</span>}
              <span className="text-right tabular-nums">{l.side === 'Dr' ? inrExact(l.amount) : ''}</span>
              <span className="text-right tabular-nums">{l.side === 'Cr' ? inrExact(l.amount) : ''}</span>
            </div>
          );
        })}
        <div className="grid grid-cols-[2.5rem_1fr_7rem_7rem] gap-2 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold">
          <span /><span className="flex items-center gap-2">Total {ok ? <StatusPill size="sm" toneName="positive" dot>Debit = Credit</StatusPill> : <StatusPill size="sm" toneName="critical" dot>Not balanced</StatusPill>}</span>
          <span className="text-right tabular-nums">{inrExact(drTotal(v))}</span><span className="text-right tabular-nums">{inrExact(crTotal(v))}</span>
        </div>
      </div>
      {edit ? (
        <div className="space-y-3 border-t border-slate-200 p-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-slate-600">GST type
              <select className={`${INPUT} mt-1`} value={v.tax.kind} onChange={(e) => onChange?.({ tax: e.target.value as TaxKind })}>
                {TAX_KINDS.map((k) => <option key={k} value={k}>{TAX_WORDS[k]}</option>)}
              </select>
            </label>
            <label className="block text-xs text-slate-600">TDS
              <select className={`${INPUT} mt-1`} value={tdsChoiceId(v.tds)} onChange={(e) => onChange?.({ tds: TDS_CHOICES.find((c) => c.id === e.target.value)?.tds ?? null })}>
                {TDS_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-xs text-slate-600">Narration
            <textarea rows={2} defaultValue={v.narration} key={`n-${b.id}-${v.narration}`} className={`${INPUT} mt-1 py-1.5`}
              onBlur={(e) => { if (e.target.value.trim() !== v.narration) onChange?.({ narration: e.target.value.trim() || undefined }); }} />
          </label>
          {b.override && <Button size="sm" variant="text" icon={<RotateCcw size={14} />} onClick={onReset}>Undo my changes</Button>}
        </div>
      ) : <p className="truncate border-t border-slate-200 px-3 py-2 text-xs text-slate-600">{v.narration}</p>}
    </div>
  );
}
