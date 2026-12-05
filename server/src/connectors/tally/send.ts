// ----------------------------------------------------------------------------
// "Send to Tally": create approved vouchers in Tally over its network link, instead of a manual XML import.
// OFF by default (founder, 5 Dec 2026: "build this but keep it deactivated, I will activate it later").
//
// Rules (founder-approved, 5 Dec 2026):
//  1. Only approved vouchers are sent (the page sends only those; the person confirms count + ₹ first).
//  2. Just before sending, Tally is read LIVE for each voucher's date; a voucher already booked (same reference + party,
//     or same type + party + date + amount) is not sent. A date Tally does not answer for = those vouchers are not sent.
//  3. Create only: one VOUCHER with ACTION="Create" per request. Never alter / delete, never a ledger, group, voucher type,
//     stock item or any other master; no GUID / MASTERID / REMOTEID (those can make Tally alter an existing voucher).
//  4. Every send is logged (who, when, vouchers, Tally's answer): tally/send-log/<id> + tally/send-index.
//  5. A failed voucher comes back with Tally's error; the page keeps it to fix and send again.
//  6. Switch: tally/write-switch {enabled}, off unless an admin (TALLY_WRITE_ADMINS, default the founder) turns it on;
//     env TALLY_WRITE=off turns it off whatever the switch says.
// Every other Tally request in the MIS still goes through the read-only post() guard: this file has its own sender.
// ----------------------------------------------------------------------------

import { randomUUID } from 'node:crypto';
import type { Credentials } from '../types.js';
import { endpoint, tallyLineError, decode } from '../sources/tally.js';
import { readJson, writeJson } from '../../ingest/objectStore.js';
import { pullDay, storedDay } from './bookStore.js';
import { asPriority } from './yield.js';
import type { TallyVoucher } from './books.js';
import { withTallyLock } from './snapshots.js';

export const ADMINS = (process.env.TALLY_WRITE_ADMINS || 'hargun@heatronics.in').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export const SEND_TOOLS = ['expense', 'invoice', 'bank', 'salary'] as const;
export type SendTool = (typeof SEND_TOOLS)[number];

export interface WriteSwitch { enabled: boolean; by?: string; at?: string }
export const readSwitch = () => readJson<WriteSwitch>('tally/write-switch', { enabled: false });
export const killedByEnv = () => (process.env.TALLY_WRITE || '').toLowerCase() === 'off';
export async function sendEnabled(): Promise<boolean> {
  if (killedByEnv()) return false;
  return (await readSwitch()).enabled === true;
}
export const isAdmin = (user?: string) => !!user && ADMINS.includes(user.trim().toLowerCase());

// ---- the guard ------------------------------------------------------------------------------------------------------------

const MASTER_TAGS = /<\s*(LEDGER|GROUP|VOUCHERTYPE|STOCKITEM|STOCKGROUP|STOCKCATEGORY|GODOWN|UNIT|CURRENCY|COSTCENTRE|COSTCATEGORY|COMPANY|BUDGET|EMPLOYEE|ATTENDANCETYPE|TDLFILE|TDL|FUNCTION|COLLECTION|SYSTEM|TAXUNIT|GSTREGISTRATIONMASTER)[\s>/]/i;
const ID_TAGS = /<\s*(GUID|MASTERID|REMOTEID|ALTERID|VOUCHERKEY|VOUCHERRETAINKEY)[\s>/]/i;

/** Refuses anything but ONE new voucher in a Vouchers import. Throws with the reason. */
export function assertVoucherCreateOnly(xml: string): void {
  if (xml.length > 200_000) throw new Error('Blocked: the voucher XML is too large.');
  const req = /<TALLYREQUEST>\s*([^<]*?)\s*<\/TALLYREQUEST>/i.exec(xml)?.[1] ?? '';
  if (!/^import(\s+data)?$/i.test(req)) throw new Error(`Blocked: "${req || '?'}" is not a voucher import.`);
  const report = /<REPORTNAME>\s*([^<]*?)\s*<\/REPORTNAME>/i.exec(xml)?.[1] ?? '';
  if (!/^vouchers$/i.test(report)) throw new Error(`Blocked: import of "${report || '?'}" (only Vouchers).`);
  const vouchers = xml.match(/<\s*VOUCHER[\s>]/gi) ?? [];
  if (vouchers.length !== 1) throw new Error(`Blocked: ${vouchers.length} vouchers in one request (send one at a time).`);
  const actions = [...xml.matchAll(/ACTION\s*=\s*"([^"]*)"/gi)].map((m) => m[1].toLowerCase());
  if (actions.length !== 1 || actions[0] !== 'create') throw new Error('Blocked: only ACTION="Create" on the voucher.');
  if (!/<\s*VOUCHER\b[^>]*ACTION\s*=\s*"Create"/i.test(xml)) throw new Error('Blocked: the voucher has no ACTION="Create".');
  const master = MASTER_TAGS.exec(xml);
  if (master) throw new Error(`Blocked: the XML holds a ${master[1]} (masters are never made or changed).`);
  const id = ID_TAGS.exec(xml);
  if (id) throw new Error(`Blocked: the XML holds ${id[1]} (it can change a voucher that exists).`);
  if (/<\s*(ALTER|DELETE|CANCEL)\b/i.test(xml) || /ISCANCELLED>\s*Yes/i.test(xml) || /ISDELETED>\s*Yes/i.test(xml)) throw new Error('Blocked: alter / delete / cancel.');
}

// ---- Tally's answer -------------------------------------------------------------------------------------------------------

export interface ImportAnswer { created: number; altered: number; deleted: number; errors: number; exceptions: number; lastVchId?: string; messages: string[] }

export function parseImportAnswer(text: string): ImportAnswer {
  const n = (tag: string) => Number(new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`, 'i').exec(text)?.[1] ?? 0);
  const messages = [...text.matchAll(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/gi)].map((m) => decode(m[1]).trim()).filter(Boolean);
  const last = /<LASTVCHID>\s*([^<]*)<\/LASTVCHID>/i.exec(text)?.[1]?.trim();
  return { created: n('CREATED'), altered: n('ALTERED'), deleted: n('DELETED'), errors: n('ERRORS'), exceptions: n('EXCEPTIONS'), lastVchId: last || undefined, messages };
}

/** The only path in the MIS that writes to Tally. */
export async function postVoucher(creds: Credentials, xml: string, timeoutMs = 30_000, f: typeof fetch = fetch): Promise<ImportAnswer> {
  assertVoucherCreateOnly(xml);
  if (!(await sendEnabled())) throw new Error('Send to Tally is turned off.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await f(endpoint(creds), { method: 'POST', headers: { 'Content-Type': 'text/xml;charset=utf-8' }, body: xml, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`Tally returned ${res.status}: ${text.slice(0, 200)}`);
    const a = parseImportAnswer(text);
    const only = tallyLineError(text);
    if (only && !a.created) a.messages = [...new Set([...a.messages, only])];
    return a;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error(`Tally did not answer within ${Math.round(timeoutMs / 1000)} s.`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ---- duplicates -----------------------------------------------------------------------------------------------------------

export interface SendItem { key: string; label?: string; ref?: string; party: string; date: string; type: string; amount: number; xml: string }
const norm = (s: string | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const amt = (v: TallyVoucher) => Math.max(...v.lines.map((l) => Math.abs(l.amount)), 0);

/** A voucher of the books that is this item: same reference + party, or same type + party + date + amount (±₹1). */
export function alreadyBooked(item: SendItem, books: TallyVoucher[]): TallyVoucher | null {
  const p = norm(item.party);
  const ref = norm(item.ref);
  for (const v of books) {
    if (v.cancelled) continue;
    const vp = norm(v.party) || norm(v.lines.find((l) => norm(l.ledger) === p)?.ledger);
    if (vp !== p) continue;
    if (ref && (norm(v.reference) === ref || norm(v.number) === ref)) return v;
    if (v.date === item.date && norm(v.type) === norm(item.type) && Math.abs(amt(v) - Math.abs(item.amount)) <= 1) return v;
  }
  return null;
}

// ---- the send job ---------------------------------------------------------------------------------------------------------

export type ItemStatus = 'created' | 'already' | 'failed' | 'not-checked' | 'refused';
export interface ItemResult { key: string; label?: string; ref?: string; party: string; date: string; amount: number; status: ItemStatus; detail?: string; vchId?: string }
export interface SendLog { id: string; at: string; finishedAt?: string; by?: string; tool: SendTool; month: string; items: ItemResult[]; error?: string }

export type SendJob = { status: 'running'; id: string; startedAt: string; done: number; of: number } | { status: 'done'; id: string; log: SendLog } | { status: 'failed'; id: string; error: string };
const jobs = new Map<string, SendJob>();
export const sendJob = (id: string) => jobs.get(id) ?? null;

export const WAIT_MS = Number(process.env.TALLY_SEND_WAIT_MS) || 25_000;
const BUDGET_MS = Number(process.env.TALLY_SEND_BUDGET_MS) || 240_000;

export interface SendDeps {
  pull: (creds: Credentials, day: string, timeoutMs: number) => Promise<TallyVoucher[]>;
  post: (creds: Credentials, xml: string) => Promise<ImportAnswer>;
  now: () => number; lock: <T>(fn: () => Promise<T>) => Promise<T>; save: (log: SendLog) => Promise<void>;
  /** Stored copy of a day (YYYYMMDD) and when it was read: used when Tally does not answer the live day read. */
  stored?: (day: string) => Promise<{ vouchers: TallyVoucher[]; asOf: string | null } | null>;
  /** Vouchers the MIS created in earlier sends (so a voucher sent after the stored copy is still seen). */
  sent?: () => Promise<TallyVoucher[]>;
}
const realDeps: SendDeps = { pull: pullDay, post: (c, x) => postVoucher(c, x), now: Date.now, lock: (fn) => asPriority(() => withTallyLock(fn)), save: saveLog, stored: storedDay, sent: sentBefore };

/** A stored day may stand in for the live read only when it was read in the last STORED_MAX_AGE_MS (6 h; founder 5 Dec 2026: the live
 *  month-end day read timed out while TallyPrime was busy with the books sweep). */
export const STORED_MAX_AGE_MS = Number(process.env.TALLY_SEND_STORED_MAX_AGE_MS) || 6 * 3600_000;
const DAY_READ_MS = 90_000;

/** Reads each date live, then sends the vouchers that are not booked, one by one. Never throws: every item gets a status. */
export async function runSend(creds: Credentials, tool: SendTool, month: string, items: SendItem[], by: string | undefined, deps: SendDeps = realDeps, onStep?: (done: number) => void): Promise<SendLog> {
  const start = deps.now();
  const log: SendLog = { id: randomUUID(), at: new Date(start).toISOString(), by, tool, month, items: [] };
  const push = (r: ItemResult) => { log.items.push(r); onStep?.(log.items.length); };
  const base = (i: SendItem) => ({ key: i.key, label: i.label, ref: i.ref, party: i.party, date: i.date, amount: i.amount });
  const ok: SendItem[] = [];
  for (const i of items) {
    try { assertVoucherCreateOnly(i.xml); ok.push(i); } catch (e) { push({ ...base(i), status: 'refused', detail: e instanceof Error ? e.message : String(e) }); }
  }
  await deps.lock(async () => {
    const books = new Map<string, TallyVoucher[] | null>();
    const why = new Map<string, string>();
    const basis = new Map<string, string>();
    const sentNow: TallyVoucher[] = [];
    // Earlier sends count only when a stored copy stands in: a live read is the truth (a voucher deleted in Tally is gone).
    let sentEarlier: TallyVoucher[] | null = null;
    for (const d of [...new Set(ok.map((i) => i.date))].sort()) {
      const ymd = d.replace(/-/g, '');
      let err = '';
      // Live read; one more try when the first fails early (TallyPrime busy); a heavy month-end day needs up to 90 s.
      for (let attempt = 0; attempt < 2 && !books.get(d); attempt++) {
        if (deps.now() - start > BUDGET_MS - DAY_READ_MS - 30_000) { err = err || 'no time left for the live read'; break; }
        try { books.set(d, await deps.pull(creds, ymd, DAY_READ_MS)); } catch (e) { err = e instanceof Error ? e.message : String(e); }
        if (deps.now() - start > 100_000) break;
      }
      if (books.get(d)) continue;
      // Fallback: a fresh stored copy of the day (+ every voucher the MIS sent before), said on the result.
      const st = await (deps.stored?.(ymd) ?? Promise.resolve(null)).catch(() => null);
      const age = st?.asOf ? deps.now() - Date.parse(st.asOf) : Infinity;
      if (st && age <= STORED_MAX_AGE_MS) {
        sentEarlier ??= await (deps.sent?.() ?? Promise.resolve([])).catch(() => []);
        books.set(d, [...st.vouchers, ...sentEarlier.filter((v) => v.date === d)]);
        basis.set(d, `Checked against the books stored at ${new Date(st.asOf as string).toISOString().slice(11, 16)} UTC (Tally did not answer the live check: ${err}).`);
      } else {
        books.set(d, null);
        why.set(d, err + (st ? ` Stored copy is ${Math.round(age / 3600_000)} h old (6 h at most).` : ' No stored copy of that day.'));
      }
    }
    for (const i of ok) {
      const day = books.get(i.date);
      if (!day) { push({ ...base(i), status: 'not-checked', detail: `Tally did not answer for ${i.date} (${(why.get(i.date) ?? '').trim()}). Not sent: the MIS cannot check it is not booked. Open TallyPrime at Gateway of Tally, close any open voucher, then send again.` }); continue; }
      const dup = alreadyBooked(i, [...day, ...sentNow]);
      if (dup) { push({ ...base(i), status: 'already', detail: `Tally has it: ${dup.type} ${dup.number} of ${dup.date}${dup.reference ? `, ref. ${dup.reference}` : ''}.` }); continue; }
      if (deps.now() - start > BUDGET_MS) { push({ ...base(i), status: 'not-checked', detail: 'Time ran out before this voucher. Send again.' }); continue; }
      try {
        const a = await deps.post(creds, i.xml);
        if (a.created === 1 && !a.errors && !a.altered && !a.deleted) {
          push({ ...base(i), status: 'created', vchId: a.lastVchId, ...(basis.get(i.date) ? { detail: basis.get(i.date) } : {}) });
          sentNow.push({ party: i.party, date: i.date, type: i.type, reference: i.ref ?? '', number: '', cancelled: false, lines: [{ ledger: i.party, amount: i.amount }] } as unknown as TallyVoucher);
        } else {
          const what = a.altered || a.deleted ? `Tally changed ${a.altered + a.deleted} voucher(s) instead. Check Tally now.` : a.messages.join(' ') || `Tally created ${a.created}, errors ${a.errors}.`;
          push({ ...base(i), status: 'failed', detail: what });
        }
      } catch (e) {
        push({ ...base(i), status: 'failed', detail: e instanceof Error ? e.message : String(e) });
      }
    }
  });
  log.finishedAt = new Date(deps.now()).toISOString();
  await deps.save(log).catch(() => undefined);
  return log;
}

/** Starts a send and waits up to WAIT_MS. One send per instance at a time. */
let busy = false;
export async function startSend(creds: Credentials, tool: SendTool, month: string, items: SendItem[], by: string | undefined, waitMs = WAIT_MS): Promise<SendJob> {
  if (busy) throw new Error('A send to Tally is running. Its result shows when Tally answers (a scheduled Tally read stops first). Wait for it.');
  busy = true;
  const id = randomUUID();
  jobs.set(id, { status: 'running', id, startedAt: new Date().toISOString(), done: 0, of: items.length });
  const run = runSend(creds, tool, month, items, by, realDeps, (done) => { const j = jobs.get(id); if (j?.status === 'running') jobs.set(id, { ...j, done }); })
    .then((log) => { jobs.set(id, { status: 'done', id, log }); })
    .catch((e: unknown) => { jobs.set(id, { status: 'failed', id, error: e instanceof Error ? e.message : String(e) }); })
    .finally(() => { busy = false; });
  await Promise.race([run, new Promise((r) => setTimeout(r, waitMs))]);
  return jobs.get(id)!;
}

// ---- the log --------------------------------------------------------------------------------------------------------------

interface IndexRow { id: string; at: string; by?: string; tool: SendTool; month: string; created: number; failed: number; already: number }
async function saveLog(log: SendLog): Promise<void> {
  await writeJson(`tally/send-log/${log.id}`, log);
  const idx = await readJson<IndexRow[]>('tally/send-index', []);
  const c = (s: ItemStatus) => log.items.filter((i) => i.status === s).length;
  idx.unshift({ id: log.id, at: log.at, by: log.by, tool: log.tool, month: log.month, created: c('created'), failed: c('failed') + c('refused') + c('not-checked'), already: c('already') });
  await writeJson('tally/send-index', idx.slice(0, 300));
}
export const readIndex = () => readJson<IndexRow[]>('tally/send-index', []);

/** Vouchers the MIS created in its last 30 sends, shaped for alreadyBooked. */
async function sentBefore(): Promise<TallyVoucher[]> {
  const idx = (await readIndex()).slice(0, 30);
  const logs = await Promise.all(idx.map((r) => readLog((r as { id: string }).id).catch(() => null)));
  return logs.flatMap((l) => (l?.items ?? []).filter((it) => it.status === 'created').map((it) => ({
    party: it.party, date: it.date, type: '', reference: it.ref ?? '', number: '', cancelled: false, lines: [{ ledger: it.party, amount: it.amount }],
  }) as unknown as TallyVoucher));
}
export const readLog = (id: string) => readJson<SendLog | null>(`tally/send-log/${id}`, null);
