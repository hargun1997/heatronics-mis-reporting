// "Send to Tally" button for the voucher tools (Book an invoice, Expense vouchers, Bank vouchers, Salary vouchers).
// OFF until an admin turns it on (founder, 5 Dec 2026). When off, the button shows but does nothing; the XML download stays.
// The server reads Tally live and never sends a voucher that is already booked (server/src/connectors/tally/send.ts).

import { useCallback, useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { Button, confirmDialog, DataTable, InfoTip, Modal, StatusPill, toast } from '../ui';
import { inrExact } from '../../utils/money';
import { sendAndWait, sendStatus, setSendSwitch, STATUS_WORDS, type ItemStatus, type SendItem, type SendLog, type SendStatus, type SendTool } from '../../data/tallySend/api';

const TONE: Record<ItemStatus, 'positive' | 'warning' | 'critical' | 'info'> = { created: 'positive', already: 'info', failed: 'critical', 'not-checked': 'warning', refused: 'critical' };

export function SendToTally({ tool, month, items, onCreated }: {
  tool: SendTool; month: string; items: SendItem[];
  /** Keys Tally created, so the page marks them sent (they stay out of the next XML and the next send). */
  onCreated: (keys: string[], log: SendLog) => void | Promise<void>;
}) {
  const [st, setSt] = useState<SendStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<SendLog | null>(null);
  const load = useCallback(() => { sendStatus().then(setSt).catch(() => setSt(null)); }, []);
  // Read again when the person comes back to the tab: a status read while the server started can say "not connected" for a moment.
  useEffect(() => { load(); const f = () => load(); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, [load]);

  const total = items.reduce((a, i) => a + i.amount, 0);
  const send = async () => {
    if (!items.length) return;
    const ok = await confirmDialog({
      title: `Send ${items.length} voucher${items.length === 1 ? '' : 's'} to Tally?`,
      body: `Total ₹${inrExact(total)}. The MIS reads Tally first and does not send a voucher that Tally already has. Tally makes each voucher at once. The MIS cannot delete a voucher: to undo, delete it in Tally.`,
      confirm: 'Send to Tally',
    });
    if (!ok) return;
    setBusy('Sending');
    try {
      const l = await sendAndWait(tool, month, items, (done, of) => setBusy(`Sending ${done} of ${of}`));
      setLog(l);
      const created = l.items.filter((i) => i.status === 'created').map((i) => i.key);
      if (created.length) await onCreated(created, l);
      const bad = l.items.length - created.length;
      toast(bad ? `${created.length} created in Tally. ${bad} not created: see the list.` : `${created.length} created in Tally.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The send did not finish.');
    } finally { setBusy(null); }
  };
  const turn = async (on: boolean) => {
    const ok = await confirmDialog({
      title: on ? 'Turn on Send to Tally?' : 'Turn off Send to Tally?',
      body: on ? 'The MIS can then make vouchers in Tally for every person who can open this page. It never edits or deletes a voucher, and never makes a ledger.' : 'The button stops. The XML download stays.',
      confirm: on ? 'Turn on' : 'Turn off', danger: on,
    });
    if (!ok) return;
    try { await setSendSwitch(on); load(); toast(on ? 'Send to Tally is on.' : 'Send to Tally is off.'); } catch (e) { toast(e instanceof Error ? e.message : 'Not changed.'); }
  };

  const off = !st?.enabled;
  const why = !st ? 'Not read.' : st.killedByEnv ? 'Off on the server.' : !st.switch.enabled ? 'Off. An admin turns it on.' : !st.connected ? 'Tally is not connected (Setup → Tally).' : '';
  return (
    <span className="inline-flex items-center gap-1">
      <Button icon={<Send size={16} />} onClick={() => void send()} disabled={off || !st?.connected || !items.length || !!busy} busy={!!busy} busyLabel={busy ?? undefined}
        title={off ? why : undefined}>Send {items.length ? `${items.length} ` : ''}to Tally</Button>
      <InfoTip label="About Send to Tally" align="right" text={off ? 'Off' : undefined}>
        <ol className="list-decimal space-y-1 pl-4 text-sm text-slate-800">
          <li>Only approved vouchers go.</li>
          <li>The MIS reads Tally first. A voucher Tally has is not sent.</li>
          <li>The MIS only makes new vouchers. It never edits, deletes or makes a ledger.</li>
          <li>Every send is logged with who sent it.</li>
        </ol>
        {why && <p className="mt-2 text-sm font-medium text-slate-900">{why}</p>}
        {st?.canTurnOn && !st.killedByEnv && <div className="mt-2"><Button size="sm" onClick={() => void turn(!st.switch.enabled)}>{st.switch.enabled ? 'Turn off' : 'Turn on'}</Button></div>}
      </InfoTip>
      <Modal open={!!log} onClose={() => setLog(null)} title="Send to Tally: result" width={760}>
        {log && <DataTable label="Send result" rows={log.items} rowKey={(r) => r.key} limit={12}
          columns={[
            { key: 'v', label: 'Voucher', main: true, cell: (r) => <span><span className="block text-slate-900">{r.label || r.party}</span><span className="text-xs text-slate-500">{r.date}{r.ref ? ` · ${r.ref}` : ''}</span></span> },
            { key: 'a', label: '₹', num: true, cell: (r) => inrExact(r.amount) },
            { key: 's', label: 'Result', cell: (r) => <span><StatusPill size="sm" toneName={TONE[r.status]} dot>{STATUS_WORDS[r.status]}</StatusPill>{r.detail && <span className="mt-1 block text-xs text-slate-600">{r.detail}</span>}</span> },
          ]} />}
      </Modal>
    </span>
  );
}
