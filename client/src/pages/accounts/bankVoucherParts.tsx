// Bank vouchers: the voucher drawer (one statement line Tally does not have → one Payment / Receipt / Contra).
import { ArrowRight, Check } from 'lucide-react';
import { Drawer } from '../../components/ui/overlays';
import { Panel, StepNo } from '../../components/ui/states';
import { Button } from '../../components/ui/Button';
import { StatusPill } from '../../components/ui/StatusPill';
import { BANK_STATUS } from './bankStatus';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { dayLabel, inrFull } from '../../utils/money';
import type { BankVoucher, BankVType, Choice, OpenBill } from '../../data/bankVouchers/model';

const FIELD = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm';

export function BankVoucherDrawer({ v, bank, left, bills, voucherTypes, onClose, onChoice, onApprove, onUnapprove, onSkip, onBook, onNext, onPutBack }: {
  v: BankVoucher | null; bank: string; left: number; bills: OpenBill[]; voucherTypes: string[];
  onClose: () => void; onChoice: (id: string, c: Partial<Choice> | null) => void; onApprove: (id: string) => void; onUnapprove: (id: string) => void;
  onSkip: (id: string) => void; onBook: (id: string) => void; onNext: () => void; onPutBack: (id: string) => void;
}) {
  if (!v) return null;
  const s = v.stmt;
  const moneyIn = s.amount > 0;
  const partyBills = bills.filter((b) => b.party === v.ledger && (moneyIn ? b.due < 0 : b.due > 0));
  const billLine = v.lines.find((l) => l.bill);
  const footer = v.status === 'exported' ? <>
    <Button onClick={() => onPutBack(v.id)}>Put back in the next XML</Button>
    <Button variant="primary" onClick={onClose}>Close</Button>
  </> : v.status === 'ready' ? <>
    <Button onClick={() => onUnapprove(v.id)}>Remove approval</Button>
    <Button variant="primary" icon={<ArrowRight size={16} />} onClick={onNext}>{left ? `Next (${left} to approve)` : 'Close'}</Button>
  </> : v.status === 'skip' ? <>
    <Button onClick={onClose}>Close</Button>
    <Button variant="primary" onClick={() => onBook(v.id)}>Book this line</Button>
  </> : <>
    <Button onClick={() => onSkip(v.id)}>Do not book</Button>
    <Button variant="primary" icon={<Check size={16} />} disabled={!v.ledger} title={v.ledger ? undefined : 'Pick the ledger first.'} onClick={() => onApprove(v.id)}>
      {left > 1 ? 'Approve and next' : 'Approve'}
    </Button>
  </>;
  return (
    <Drawer open onClose={onClose} width={560} title={`${moneyIn ? 'Money in' : 'Money out'} · ${inrFull(Math.abs(s.amount))}`}
      subtitle={`${dayLabel(s.date)} · ${bank}`}
      badges={<><StatusPill size="sm" toneName={BANK_STATUS[v.status].tone} dot>{BANK_STATUS[v.status].word}</StatusPill><StatusPill size="sm">{v.type}</StatusPill></>}
      footer={footer}>
      <div className="space-y-4 p-5">
        {v.status === 'check' && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Read the points below. Fix the voucher, or approve it if it is correct.</p>}
        {v.status === 'exported' && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">In an XML downloaded before. It stays out of the next XML.</p>}
        {v.issues.length > 0 && (
          <Panel title="Check these" count={v.issues.length}>
            <ol className="space-y-2">{v.issues.map((t, i) => <li key={i} className="flex gap-2 text-sm text-slate-800"><StepNo n={i + 1} />{t}</li>)}</ol>
          </Panel>
        )}
        <Panel title="Statement line">
          <p className="break-words font-mono text-sm text-slate-900">{s.narration || 'No narration'}</p>
          <p className="mt-1 text-xs text-slate-600">{s.ref ? `Ref ${s.ref} · ` : ''}{s.balance !== null ? `Balance after ${inrFull(s.balance)} · ` : ''}{s.file}</p>
          <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800"><span className="font-semibold">Suggestion: </span>{v.suggestion.why}</p>
        </Panel>
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Voucher as Tally will show it</h3>
          <SegmentedControl size="sm" aria-label="Voucher kind" value={v.type}
            onChange={(t: BankVType) => { if (v.status !== 'exported') onChoice(v.id, { type: t }); }}
            options={[{ id: 'Payment', label: 'Payment' }, { id: 'Receipt', label: 'Receipt' }, { id: 'Contra', label: 'Contra' }]} />
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs text-slate-600">Voucher type in Tally</span>
              {voucherTypes.length ? (
                <select className={FIELD} value={v.voucherType} disabled={v.status === 'exported'} onChange={(e) => onChoice(v.id, { voucherType: e.target.value })}>
                  {[...new Set([...voucherTypes, v.voucherType])].map((t) => <option key={t} value={t}>{t}{voucherTypes.includes(t) ? '' : ' (not in Tally)'}</option>)}
                </select>
              ) : <p className="min-h-9 py-2 text-sm text-slate-900">{v.voucherType}</p>}
            </label>
            <div><span className="text-xs text-slate-600">Date</span><p className="min-h-9 py-2 text-sm text-slate-900">{dayLabel(s.date)}</p></div>
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200">
            {v.lines.map((l, i) => (
              <div key={i} className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 last:border-b-0">
                <span className="w-7 text-xs font-semibold text-slate-600">{l.side}</span>
                {l.ledger === bank ? <span className="min-w-0 flex-1 truncate text-sm text-slate-900">{l.ledger}</span> : (
                  <input list="bv-ledgers" aria-label="Ledger" defaultValue={v.ledger ?? ''} key={`${v.id}-l-${v.ledger}`} placeholder="Pick a ledger"
                    disabled={v.status === 'exported'} className={`${FIELD} flex-1`}
                    onBlur={(e) => { const x = e.target.value.trim(); if (x !== (v.ledger ?? '')) onChoice(v.id, { ledger: x, bill: undefined }); }} />
                )}
                <span className="w-28 text-right text-sm tabular-nums text-slate-900">{inrFull(l.amount)}</span>
              </div>
            ))}
          </div>
          {billLine?.bill && (
            <label className="block">
              <span className="text-xs text-slate-600">Bill of {v.ledger}</span>
              <select className={FIELD} value={billLine.bill.name} disabled={v.status === 'exported'}
                onChange={(e) => onChoice(v.id, { bill: e.target.value || null })}>
                <option value="">On Account (no bill)</option>
                {partyBills.map((b) => <option key={b.bill} value={b.bill}>{b.bill} · {dayLabel(b.date)} · {inrFull(Math.abs(b.due))} open</option>)}
                {billLine.bill.name && !partyBills.some((b) => b.bill === billLine.bill?.name) && <option value={billLine.bill.name}>{billLine.bill.name}</option>}
              </select>
            </label>
          )}
          <label className="block">
            <span className="text-xs text-slate-600">Narration</span>
            <textarea rows={2} defaultValue={v.narration} key={`${v.id}-n-${v.narration}`} className={`${FIELD} py-1`} disabled={v.status === 'exported'}
              onBlur={(e) => { const x = e.target.value.trim(); if (x && x !== v.narration) onChoice(v.id, { narration: x }); }} />
          </label>
          {v.changed && v.status !== 'exported' && <Button size="sm" variant="text" onClick={() => onChoice(v.id, null)}>Undo my changes</Button>}
        </section>
      </div>
    </Drawer>
  );
}
