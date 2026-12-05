// Names for the Tally XML and check-guide downloads (founder, 5 Dec 2026: "file names relevant to what we export; one party = that
// party's name; some chronology"). Shape: "<when exported> <party or parties> <period> <n vouchers> <what>", for example
// "2026-12-05 1302 Snapmint Collection 30 Nov 2026 1 voucher Tally XML.xml". The time first keeps a folder in export order.
// Only letters, digits, spaces and . _ - (the desktop app changes other characters). Pure. Tested in server/test/exportName.test.ts.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Letters of any language, digits, spaces and . _ - only; runs of anything else become one space. */
export function safeName(s: string): string {
  return s.replace(/&/g, ' and ').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** "2026-12-05 1302" in India time. */
export function stampIst(at: Date = new Date()): string {
  const t = new Date(at.getTime() + 5.5 * 3600_000).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 13)}${t.slice(14, 16)}`;
}

/** One party = its name; 2 = both; more = the first 2 and "N more". */
export function partiesLabel(parties: string[]): string {
  const u = [...new Set(parties.map((p) => safeName(p)).filter(Boolean))];
  if (!u.length) return '';
  if (u.length === 1) return u[0];
  if (u.length === 2) return `${u[0]} and ${u[1]}`;
  return `${u[0]} ${u[1]} and ${u.length - 2} more`;
}

/** Dates YYYY-MM-DD → "30 Nov 2026" (one day), "Nov 2026" (one month), "Oct 2026 to Nov 2026" (more). */
export function periodLabel(dates: string[]): string {
  const ds = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!ds.length) return '';
  const day = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const mon = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const first = ds[0], last = ds[ds.length - 1];
  if (first === last) return day(first);
  if (first.slice(0, 7) === last.slice(0, 7)) return mon(first);
  return `${mon(first)} to ${mon(last)}`;
}

export interface NameParts { parties: string[]; dates: string[]; count: number; what: 'Tally XML' | 'Check guide'; at?: Date; prefix?: string }

/** The file name without the extension. */
export function exportFileName(p: NameParts): string {
  const n = `${p.count} ${p.count === 1 ? 'voucher' : 'vouchers'}`;
  return safeName([stampIst(p.at), p.prefix ?? '', partiesLabel(p.parties), periodLabel(p.dates), n, p.what].filter(Boolean).join(' ')).slice(0, 150).trim();
}
