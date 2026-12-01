// Issues inbox (browser half): the server's items (books, feeds, scan) + the Live MIS items the deck already knows —
// tie breaches against Tally, products with no map or no BOM, months ready to lock. One shared open / done / snoozed state
// (POST /api/issues/state). Pure helpers (deckItems, isOpen) are tested in server/test/issuesInboxClient.test.ts.
import type { LiveDeckData } from '../misDeck/liveDeck';
import { overAttributions, overKind } from '../misDeck/channelAlloc';

export type InboxArea = 'books' | 'mis' | 'feeds' | 'products' | 'close';
export type InboxSeverity = 'high' | 'medium' | 'low';
export interface InboxItem {
  id: string; area: InboxArea; severity: InboxSeverity; title: string; detail: string; fix: string; href: string;
  count?: number; period?: string; sig: string;
}
export interface IssueStateEntry { status: 'done' | 'snoozed'; sig: string; until?: string; by: string; at: string; note?: string }
export type IssueState = Record<string, IssueStateEntry>;

export const AREA_LABEL: Record<InboxArea, string> = { books: 'Books (Tally)', mis: 'MIS numbers', feeds: 'Reports', products: 'Products', close: 'Month lock' };
export const SEV_RANK: Record<InboxSeverity, number> = { high: 0, medium: 1, low: 2 };

/** Small stable hash for the browser's items (the server uses sha1). */
export function sig(...parts: unknown[]): string {
  const s = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
const inr = (n: number) => `₹${Math.round(Math.abs(n)).toLocaleString('en-IN')}`;
const monthName = (k: string) => new Date(`${k}-01T00:00:00`).toLocaleString('en-IN', { month: 'short', year: '2-digit' });

/** Items only the Live MIS deck knows. */
export function deckItems(deck: Pick<LiveDeckData, 'completeness' | 'productGaps'> & Partial<Pick<LiveDeckData, 'liveFeed' | 'months'>>): InboxItem[] {
  const out: InboxItem[] = [];
  const feed = deck.liveFeed;
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);   // a feed problem marked Done comes back the next day if it still holds
  if (feed && !feed.ok) {
    out.push({ id: 'feed:live', area: 'feeds', severity: 'high', title: 'Live sales did not load: Live MIS shows uploads only',
      detail: feed.error ?? 'The pull failed.', fix: '1. Click Refresh on Live MIS. 2. If it fails again, check the sources on Setup.',
      href: '/reporting/mis/connectors', sig: `down:${today}` });
  }
  for (const x of feed?.sources ?? []) {
    // Flipkart refuses its API until the self-access app is approved: a wait, not a fault (the server lists it once, low).
    if (x.id === 'flipkart' && x.error && /not in approved state|not approved|approval pending/i.test(x.error)) continue;
    if (!x.ok && x.error && x.error !== 'not connected' && !x.partial) {
      out.push({ id: `feed:${x.id}`, area: 'feeds', severity: 'medium', title: `${x.label}: live pull failed`, detail: x.error,
        fix: '1. Open this source on Setup. 2. Click Pull. 3. If the error names the login or token, correct it.', href: `/reporting/mis/connectors?view=uploads#${x.id}`, sig: `${sig(x.error.slice(0, 60))}:${today}` });
    } else if (x.partial) {
      out.push({ id: `feed:${x.id}:partial`, area: 'feeds', severity: 'low', title: `${x.label}: numbers not complete yet`, detail: 'The source still prepares the data. The MIS pulls again within 5 minutes.',
        fix: 'Refresh Live MIS in 5 minutes.', href: '/reporting/mis/live', sig: `partial:${today}` });
    }
  }
  const thisMonth = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);
  const firstBooked = new Map<string, string>(); // channel → first month with sales on its own Tally ledger
  for (const [k, c] of Object.entries(deck.completeness ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    for (const ch of c.tie?.channels ?? []) if (ch.tally > 0.5 && !firstBooked.has(ch.channel)) firstBooked.set(ch.channel, k);
  }
  for (const [k, c] of Object.entries(deck.completeness ?? {})) {
    if (c.closed || c.locked || k > thisMonth) continue; // a month that hasn't happened can't be wrong yet
    const tie = c.tie;
    const blockers = c.closeBlockers ?? [];
    // What blocks the close besides the tie (its own item below): Tally incomplete, a channel with no data, stock not posted,
    // reports. A month with no Tally yet is not a problem by itself, but a channel missing from a finished month always is.
    const todo = blockers.filter((b) => (c.hasTally && (b.kind === 'tally-incomplete' || b.kind === 'stock' || b.kind === 'slot'))
      || (b.kind === 'channel-missing' && k < thisMonth));
    if (todo.length) {
      const hard = todo.some((b) => b.hard);
      out.push({ id: `close:${k}`, area: 'close', severity: hard ? 'high' : 'medium', period: k, count: todo.length,
        title: `${monthName(k)} cannot be locked: ${todo.length} to fix${c.tallyGaps?.length ? ' (Tally incomplete)' : c.missingChannels?.length ? ` (no data: ${c.missingChannels.map((x) => x.channel).join(', ')})` : ''}`,
        detail: todo.slice(0, 4).map((b, i) => `${i + 1}. ${b.text}`).join(' '),
        fix: todo[0].fix, href: `/reporting/mis/live?month=${k}#close`, sig: sig(todo.map((b) => `${b.kind}:${b.text.replace(/₹[\d,]+/g, '₹')}`)) });
    }
    if (tie?.breach && !c.tallyGaps?.length) {
      out.push({ id: `tie:${k}`, area: 'close', severity: 'high', period: k,
        title: `${monthName(k)} does not tie to Tally (worst ${tie.worstResidualPct?.toFixed(1) ?? '?'}%: ${tie.worstLabel ?? ''})`,
        detail: tie.breaches.slice(0, 3).join(' '),
        fix: '1. Open the month on Live MIS → Month close. 2. Find the gap: a missing report or a ledger on the wrong line. 3. Fix it. 4. Lock the month.',
        href: `/reporting/mis/live?month=${k}#close`, sig: sig(tie.breaches.map((b) => b.replace(/₹[\d,]+/g, '₹')), Math.round((tie.worstResidualPct ?? 0) * 2)) });
    } else if (c.ready) {
      out.push({ id: `lock:${k}`, area: 'close', severity: 'low', period: k, title: `${monthName(k)} is ready to lock`,
        detail: `Tally is complete, it ties (worst ${tie?.worstResidualPct?.toFixed(1) ?? '0'}%) and stock is posted.`, fix: '1. Check the month on Live MIS. 2. Click Lock.',
        href: `/reporting/mis/live?month=${k}#close`, sig: 'ready' });
    }
    // A channel with orders (≥ ₹10,000 ex-GST) but no sales booked in Tally, in a finished month, under the 5 % share
    // that blocks the close (tallyGaps): e.g. Flipkart invoices not imported yet (Nov 2026). The books win in every table,
    // so the channel shows ₹0 until they are booked.
    if (c.hasTally && k < thisMonth) {
      const gaps = new Set((c.tallyGaps ?? []).map((g) => g.channel));
      for (const ch of c.tie?.channels ?? []) {
        if (gaps.has(ch.channel) || ch.net == null || ch.net < 10_000 || Math.abs(ch.tally) > 0.5) continue;
        // Only from the first month Tally booked sales on this channel's ledger: before it, the channel's sales sat inside
        // another ledger (e.g. Flipkart inside "Ecommerce Sales" before Sep 2026).
        const first = firstBooked.get(ch.channel);
        if (!first || k < first) continue;
        out.push({ id: `unbooked:${k}:${ch.channel}`, area: 'close', severity: 'medium', period: k,
          title: `${monthName(k)}: ${ch.channel} sold about ${inr(ch.net)}, but Tally has no ${ch.channel} sales`,
          detail: `Orders from ${ch.sources.join(', ') || 'the connector'} show about ${inr(ch.net)} ex-GST. Tally has ₹0 on the ${ch.channel} sales ledger, so Live MIS shows ${ch.channel} at ₹0 for the month.`,
          fix: `1. Import the ${ch.channel} invoices for ${monthName(k)} into Tally. 2. Book them on the ${ch.channel} sales ledger. 3. Pull Tally on Setup.`,
          href: `/reporting/mis/live?month=${k}#close`, sig: sig(Math.round(ch.net / 5000)) });
      }
    }
    if (c.bom && !c.bom.exact) out.push({ id: `bom:${k}`, area: 'products', severity: 'low', period: k, title: `${monthName(k)} uses the BOM of another month`, detail: c.bom.note, fix: 'Pull the BOM pricing report for the month on Setup.', href: `/reporting/mis/connectors?view=uploads#tranzact`, sig: sig(c.bom.month) });
  }
  // A month the published workbook had, now shown from Tally (10 Nov 2026): say how far the two differ, once.
  for (const [k, c] of Object.entries(deck.completeness ?? {})) {
    const v = c.vsPublished;
    if (!v || (Math.abs(v.dNetRevenue) < 10_000 && Math.abs(v.dNetIncome) < 10_000)) continue;
    const sgn = (n: number) => `${n >= 0 ? '+' : '−'}${inr(Math.abs(n))}`;
    out.push({ id: `published:${k}`, area: 'close', severity: 'low', period: k,
      title: `${monthName(k)} from Tally: net revenue ${sgn(v.dNetRevenue)}, net profit ${sgn(v.dNetIncome)} vs published MIS`,
      detail: `Published MIS: net revenue ${inr(v.netRevenue)}, net profit ${inr(v.netIncome)}. Live MIS shows the Tally figures.`,
      fix: '1. Check that the change is correct (late entries in Tally). 2. Click Done.',
      href: `/reporting/mis/live?month=${k}`, sig: sig(Math.round(v.dNetRevenue / 1000), Math.round(v.dNetIncome / 1000)) });
  }
  // A report says more cost than Tally booked on the line: the Channel P&L caps it at Tally's total; accounts check the booking.
  for (const o of overAttributions(deck.months ?? [])) {
    const c = deck.completeness?.[o.month];
    if (c?.closed || c?.locked || o.month > thisMonth) continue;
    out.push({ id: `over:${o.month}:${o.lineKey}`, area: 'books', severity: o.excess >= 50_000 ? 'high' : 'medium', period: o.month,
      title: `${monthName(o.month)}: ${o.channel} ${overKind(o.cascadeLine)} in the report exceed Tally by ${inr(o.excess)}: check the books`,
      detail: `Report ${inr(o.reported)} vs Tally "${o.label}" ${inr(o.tally)}. The Channel P&L uses Tally's total.`,
      fix: '1. In Tally, open the entries of this month for the line. 2. Look for a missing bill, a bill in another month or a wrong ledger.',
      href: `/reporting/mis/live?month=${o.month}#close`, sig: sig(o.channel, Math.round(o.excess / 1000)) });
  }
  const g = deck.productGaps;
  if (g?.unmapped?.length) {
    const rev = g.unmapped.reduce((s, u) => s + u.revenue, 0);
    out.push({ id: 'products:unmapped', area: 'products', severity: rev > 100_000 ? 'high' : 'medium', count: g.unmapped.length,
      title: `${g.unmapped.length} sales item${g.unmapped.length === 1 ? '' : 's'} not mapped to a product (${inr(rev)})`,
      detail: g.unmapped.slice(0, 4).map((u) => u.name || u.key).join(', '),
      fix: '1. Open Live MIS → Product gaps. 2. Confirm the suggested product, or select one.', href: '/reporting/mis/live#product-gaps', sig: sig(g.unmapped.map((u) => u.key).sort()) });
  }
  const unconfirmed = (g?.noBom ?? []).filter((b) => !b.proxyConfirmed);
  if (unconfirmed.length) {
    out.push({ id: 'products:nobom', area: 'products', severity: 'medium', count: unconfirmed.length,
      title: `${unconfirmed.length} product${unconfirmed.length === 1 ? '' : 's'} sold without a BOM cost (estimated)`,
      detail: unconfirmed.slice(0, 4).map((b) => b.deckName).join(', '),
      fix: '1. Open Live MIS → Product gaps. 2. Confirm a similar product for the cost, or add the BOM in Tranzact.', href: '/reporting/mis/live#product-gaps', sig: sig(unconfirmed.map((b) => b.fgId).sort()) });
  }
  return out;
}

export function isOpen(i: InboxItem, state: IssueState, nowIso = new Date().toISOString()): boolean {
  const s = state[i.id];
  if (!s) return true;
  if (s.status === 'done') return s.sig !== i.sig;
  return !(s.until && s.until > nowIso);
}
export function statusOf(i: InboxItem, state: IssueState, nowIso = new Date().toISOString()): 'open' | 'done' | 'snoozed' {
  if (isOpen(i, state, nowIso)) return 'open';
  return state[i.id].status;
}
export const sortItems = (a: InboxItem, b: InboxItem) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || (b.period ?? '').localeCompare(a.period ?? '') || a.title.localeCompare(b.title);

// ---- API ---------------------------------------------------------------------
export async function fetchInbox(fresh = false): Promise<{ items: InboxItem[]; state: IssueState }> {
  const r = await fetch(`/api/issues/inbox${fresh ? '?fresh=1' : ''}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Issues failed (${r.status}).`);
  return { items: j.items ?? [], state: j.state ?? {} };
}
export async function postIssueState(body: { op: 'done' | 'snooze' | 'reopen'; id: string; sig: string; days?: number; note?: string }): Promise<IssueState> {
  const r = await fetch('/api/issues/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Save failed (${r.status}).`);
  window.dispatchEvent(new Event('mis:issues'));
  return j.state ?? {};
}

/** Live MIS items (tie breaches, product gaps) counted with the server's Fix items. Kept in localStorage for 24 h
 * (UI pass, 22 Nov 2026): before, they lived 10 minutes in one tab, so the Tasks badge jumped between 80 and 110
 * depending on whether Live MIS was open. Now every page and tab counts the same items until the next deck load. */
const DECK_KEY = 'mis:deckItems';
const DECK_TTL = 24 * 3_600_000;
let deckCount: { at: number; items: InboxItem[] } | null = null;
export function rememberDeckItems(items: InboxItem[]) {
  deckCount = { at: Date.now(), items };
  try { localStorage.setItem(DECK_KEY, JSON.stringify(deckCount)); } catch { /* storage full or blocked: memory copy still works */ }
  window.dispatchEvent(new Event('mis:issues'));
}
export function cachedDeckItems(): InboxItem[] {
  if (!deckCount) {
    try { const raw = localStorage.getItem(DECK_KEY); if (raw) deckCount = JSON.parse(raw) as { at: number; items: InboxItem[] }; } catch { /* ignore */ }
  }
  return deckCount && Array.isArray(deckCount.items) && Date.now() - deckCount.at < DECK_TTL ? deckCount.items : [];
}
