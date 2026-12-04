// Step 2: type or paste new payees → checks → save them on the payee list as "Pending registration" and / or download the Bulk
// Payee Registration file (Bene_Reg_Format). Pending payees from any page (Salary vouchers → Pay too) are listed below with their file.
import { useState, type ClipboardEvent } from 'react';
import { BENE_REG_SHEET, NICK_MAX } from '../../data/payments/iciciFormats';
import {
  BLANK_NEW_PAYEE, PENDING, autoNick, buildBeneRows, findExisting, isBlankNewPayee, isPending, maskAccount, parsePastedPayees, payeeToNew, validateNewPayee,
  type NewPayee, type Payee, type PayeeList,
} from '../../data/payments/payees';
import { XLSX_MIME, downloadBlob, textWorkbook, workbookBytes } from '../../data/payments/workbook';
import { loadXlsx } from '../../utils/xlsxLazy';
import { addPayees, markPayeesSent } from '../../data/payments/api';
import { DataTable } from '../ui/DataTable';
import { Button } from '../ui/Button';
import { StatusPill } from '../ui/StatusPill';
import { fmtWhen } from './util';
import { Note, btnSecondary, input } from './shared';
import { InfoTip, Panel } from '../ui/states';
import { ScrollBox } from '../ui/phone';

const FIELDS: { k: keyof NewPayee; label: string; ph: string; mono?: boolean }[] = [
  { k: 'name', label: 'Name (as in bank)', ph: 'Payee name' },
  { k: 'nick', label: `Nick name (≤ ${NICK_MAX})`, ph: 'Auto from name' },
  { k: 'account', label: 'Account no', ph: 'Digits only', mono: true },
  { k: 'ifsc', label: 'IFSC', ph: 'ABCD0123456', mono: true },
  { k: 'email', label: 'Email (optional)', ph: '' },
  { k: 'mobile', label: 'Mobile (optional)', ph: '10 digits', mono: true },
];

export function NewPayeesSection({ saved, onList }: { saved: Payee[]; onList: (l: PayeeList) => void }) {
  const [rows, setRows] = useState<NewPayee[]>([{ ...BLANK_NEW_PAYEE }, { ...BLANK_NEW_PAYEE }, { ...BLANK_NEW_PAYEE }]);
  const [done, setDone] = useState('');

  const set = (i: number, k: keyof NewPayee, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  function onPaste(i: number, e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text)) return;
    e.preventDefault();
    const pasted = parsePastedPayees(text);
    setRows((r) => {
      const next = [...r];
      pasted.forEach((p, j) => { next[i + j] = p; });
      return next.map((x) => x ?? { ...BLANK_NEW_PAYEE });
    });
  }

  const filled = rows.map((r, i) => ({ r, i })).filter(({ r }) => !isBlankNewPayee(r));
  const checks = filled.map(({ r, i }) => ({ i, errors: validateNewPayee(r), existing: findExisting(r, saved) }));
  const errorRows = checks.filter((c) => c.errors.length).length;
  const dupRows = checks.filter((c) => c.existing).length;

  const waiting = saved.filter(isPending);
  const notSent = waiting.filter((p) => p.status === PENDING);

  async function saveToList() {
    try {
      const r = await addPayees(filled.map(({ r: x }) => x), 'Bulk payments');
      onList(r.list);
      setRows([{ ...BLANK_NEW_PAYEE }, { ...BLANK_NEW_PAYEE }, { ...BLANK_NEW_PAYEE }]);
      setDone(`${r.added} payee(s) saved as "${PENDING}".${r.already ? ` ${r.already} were on the list already.` : ''} Download their payee file below.`);
    } catch (e) { setDone(e instanceof Error ? e.message : 'Not saved.'); }
  }
  async function downloadPending(list: Payee[], mark: boolean) {
    await loadXlsx();
    downloadBlob(workbookBytes(textWorkbook(buildBeneRows(list.map(payeeToNew)), BENE_REG_SHEET)), `Bene_Reg_Format-${new Date().toISOString().slice(0, 10)}.xlsx`, XLSX_MIME);
    if (!mark) return;
    try { const r = await markPayeesSent(list.map((p) => p.id)); if (r.list) onList(r.list); } catch { /* the file is downloaded; the mark is retried next time */ }
  }

  async function download() {
    await loadXlsx();
    const out = buildBeneRows(filled.map(({ r }) => r));
    downloadBlob(workbookBytes(textWorkbook(out, BENE_REG_SHEET)), `Bene_Reg_Format-${new Date().toISOString().slice(0, 10)}.xlsx`, XLSX_MIME);
    setDone(`File downloaded with ${filled.length} payee(s). Upload it in CIB → Bulk Payee Registration.`);
  }

  return (
    <Panel title="New payees" count={filled.length || null}
      action={<InfoTip label="How to add new payees" align="right">
        <ol className="list-decimal space-y-1 pl-4">
          <li>Type each new payee. Or copy rows from Excel and paste them in the first box.</li>
          <li>Columns: name, nick name, account, IFSC, email, mobile.</li>
          <li>Fix each field in red.</li>
          <li>Download the file. Upload it in CIB → <b>Bulk Payee Registration</b>.</li>
        </ol>
        <p>The nick name limit of {NICK_MAX} letters is not confirmed. If CIB refuses a row, make the nick name shorter.</p>
      </InfoTip>}>
    <div className="space-y-4">

      <ScrollBox className="rounded-lg border border-slate-200">
        <table className="w-full min-w-[900px] text-label">
          <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
            <tr><th className="w-8 px-2 py-2">#</th>{FIELDS.map((f) => <th key={f.k} className="px-2 py-2">{f.label}</th>)}<th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              return (
                <tr key={i} className="border-t border-slate-100 align-top">
                  <td className="px-2 py-2 text-slate-500">{i + 1}</td>
                  {FIELDS.map((f) => (
                    <td key={f.k} className="px-1 py-1.5">
                      <input
                        className={`${input} ${f.mono ? 'font-mono' : ''}`}
                        value={r[f.k]}
                        placeholder={f.k === 'nick' && r.name ? autoNick(r.name) : f.ph}
                        aria-label={`${f.label}, row ${i + 1}`}
                        onChange={(e) => set(i, f.k, e.target.value)}
                        onPaste={(e) => onPaste(i, e)}
                        inputMode={f.k === 'account' || f.k === 'mobile' ? 'numeric' : undefined}
                      />
                    </td>
                  ))}
                  <td className="px-1 py-1.5">
                    <button type="button" className="min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:bg-slate-100" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>×</button>
                  </td>
                </tr>
              );
            }).flatMap((tr, i) => {
              const c = checks.find((x) => x.i === i);
              if (!c || (!c.errors.length && !c.existing)) return [tr];
              return [tr, (
                <tr key={`m${i}`}><td /><td colSpan={7} className="px-2 pb-2 text-xs">
                  {c.errors.length > 0 && <span className="text-red-700">Fix: {c.errors.join(' · ')}</span>}
                  {c.existing && <span className="ml-2 text-amber-700">Already saved as "{c.existing.name}" ({maskAccount(c.existing.account)})</span>}
                </td></tr>
              )];
            })}
          </tbody>
        </table>
      </ScrollBox>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btnSecondary} onClick={() => setRows((r) => [...r, { ...BLANK_NEW_PAYEE }])}>Add row</button>
        <Button variant="primary" onClick={() => void saveToList()} disabled={!filled.length || errorRows > 0 || dupRows > 0}>Save to the payee list</Button>
        <button type="button" className={btnSecondary} onClick={() => void download()} disabled={!filled.length || errorRows > 0}>Download payee file only</button>
        <span className="text-sm text-slate-600">
          {filled.length} payee(s){errorRows ? <span className="text-red-700"> · {errorRows} to fix</span> : ''}{dupRows ? <span className="text-amber-700"> · {dupRows} already saved</span> : ''}
        </span>
      </div>
      {done && <Note tone="ok">{done}</Note>}
      {waiting.length > 0 && (
        <div className="space-y-2 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Waiting for ICICI · {waiting.length}</h3>
            <InfoTip label="About these payees">Saved here, not yet Active in CIB. They are paid after you upload a CIB payee list that shows them Active.</InfoTip>
            <span className="flex-1" />
            <Button variant="primary" disabled={!notSent.length} onClick={() => void downloadPending(notSent, true)}>Download payee file ({notSent.length})</Button>
            <Button onClick={() => void downloadPending(waiting, false)}>Download all again</Button>
          </div>
          <DataTable label="Payees waiting for ICICI" rows={waiting} rowKey={(p) => p.id} limit={10} minWidth={640} columns={[
            { key: 'name', label: 'Name', main: true, cell: (p) => p.name },
            { key: 'acc', label: 'Account', cell: (p) => <span className="font-mono">{maskAccount(p.account)}</span> },
            { key: 'ifsc', label: 'IFSC', cell: (p) => <span className="font-mono">{p.ifsc}</span> },
            { key: 'from', label: 'Added from', wideOnly: true, cell: (p) => `${p.from ?? ''}${p.addedAt ? ` · ${fmtWhen(p.addedAt)}` : ''}` },
            { key: 'st', label: 'Status', cell: (p) => <StatusPill size="sm" toneName={p.status === PENDING ? 'warning' : 'info'} dot>{p.status}{p.sentAt ? ` · ${fmtWhen(p.sentAt)}` : ''}</StatusPill> },
          ]} />
        </div>
      )}
    </div>
    </Panel>
  );
}
