// Read back a Tally XML file the MIS wrote (expense, bank, salary vouchers), so a past download can be checked
// voucher by voucher on the page: type, number, date, reference, party, every ledger line, narration.
// Pure (regex, no DOMParser), so it runs in tests. Tally's sign rule: a negative AMOUNT is Dr, a positive one Cr.

export interface XmlLine { ledger: string; side: 'Dr' | 'Cr'; amount: number; bills: string[] }
export interface XmlVoucher {
  type: string;
  date: string;          // YYYY-MM-DD, '' when absent
  number: string;        // VOUCHERNUMBER, '' = Tally numbers it
  reference: string;     // REFERENCE (supplier bill no.)
  party: string;         // PARTYLEDGERNAME
  narration: string;
  utr: string;           // INSTRUMENTNUMBER of a bank line, '' when none
  lines: XmlLine[];
  dr: number;
  cr: number;
}

const unesc = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');

const tag = (body: string, name: string) => {
  const m = body.match(new RegExp(`<${name.replace(/\./g, '\\.')}>([\\s\\S]*?)</${name.replace(/\./g, '\\.')}>`));
  return m ? unesc(m[1].trim()) : '';
};

/** Removes every nested *.LIST block (bill / bank / tax allocations), so a field read after it is the outer one. */
const stripLists = (body: string) => {
  let out = body, prev = '';
  while (out !== prev) { prev = out; out = out.replace(/<([A-Z0-9_]+(?:\.[A-Z0-9_]+)*\.LIST)\b[^>]*>[\s\S]*?<\/\1>/g, ''); }
  return out;
};

const isoDay = (d: string) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '');
const round2 = (n: number) => Math.round(n * 100) / 100;

export function parseTallyXml(xml: string): XmlVoucher[] {
  const out: XmlVoucher[] = [];
  for (const m of xml.matchAll(/<VOUCHER\b([^>]*)>([\s\S]*?)<\/VOUCHER>/g)) {
    const attrs = m[1], body = m[2];
    const head = stripLists(body);
    const lines: XmlLine[] = [];
    let utr = '';
    for (const e of body.matchAll(/<(ALLLEDGERENTRIES\.LIST|LEDGERENTRIES\.LIST)>([\s\S]*?)<\/\1>/g)) {
      const own = stripLists(e[2]);
      const amt = Number(tag(own, 'AMOUNT')) || 0;
      const bills = [...e[2].matchAll(/<BILLALLOCATIONS\.LIST>([\s\S]*?)<\/BILLALLOCATIONS\.LIST>/g)]
        .map((b) => [tag(b[1], 'BILLTYPE'), tag(b[1], 'NAME')].filter(Boolean).join(' ')).filter(Boolean);
      if (!utr) { const b = e[2].match(/<BANKALLOCATIONS\.LIST>([\s\S]*?)<\/BANKALLOCATIONS\.LIST>/); if (b) utr = tag(b[1], 'INSTRUMENTNUMBER'); }
      lines.push({ ledger: tag(own, 'LEDGERNAME'), side: amt < 0 ? 'Dr' : 'Cr', amount: round2(Math.abs(amt)), bills: [...new Set(bills)] });
    }
    const type = tag(head, 'VOUCHERTYPENAME') || (attrs.match(/VCHTYPE="([^"]*)"/)?.[1] ? unesc(attrs.match(/VCHTYPE="([^"]*)"/)![1]) : '');
    out.push({
      type, date: isoDay(tag(head, 'DATE')), number: tag(head, 'VOUCHERNUMBER'), reference: tag(head, 'REFERENCE'),
      party: tag(head, 'PARTYLEDGERNAME'), narration: tag(head, 'NARRATION'), utr, lines,
      dr: round2(lines.filter((l) => l.side === 'Dr').reduce((a, l) => a + l.amount, 0)),
      cr: round2(lines.filter((l) => l.side === 'Cr').reduce((a, l) => a + l.amount, 0)),
    });
  }
  return out;
}

/** True when the text matches the voucher's number, reference, party, UTR, narration or a ledger (case ignored). */
export function voucherMatches(v: XmlVoucher, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [v.number, v.reference, v.party, v.utr, v.narration, v.type, ...v.lines.map((l) => l.ledger)].some((x) => x.toLowerCase().includes(s));
}
