// Bank vouchers: calls to server/src/routes/bankVouchers.ts.
import type { StmtLine } from './parse';
import type { BankLedger, Choice, OpenBill, Rules, TallyBankLine } from './model';
import type { GuideSheet } from './exports';

export interface BankContext {
  periods: string[]; banks: BankLedger[]; rules: Rules; openBills: OpenBill[];
  ledgers: { name: string; primary: string }[]; billWise: string[]; voucherTypes: string[]; chargesLedger: string | null;
}
export interface FileRef { id: string; name: string; at: string; by?: string; lines: number; from: string; to: string }
export interface ExportRef { id: string; at: string; by?: string; vouchers: number; total: number; ids: string[] }
export interface WorkDoc { bank: string; savedAt: string; savedBy?: string; lines: StmtLine[]; choices: Record<string, Choice>; files: FileRef[]; exports: ExportRef[] }

const BASE = '/api/bank-vouchers';
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}

/** The address of a bank ledger in the store: "HDFC Bank A/c 1234" → "hdfc-bank-a-c-1234". */
export const bankSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'bank';

export const loadBankContext = () => call<BankContext>(`${BASE}/context`);
export const loadTallyLines = (bank: string) => call<{ bank: string; periods: string[]; lines: TallyBankLine[] }>(`${BASE}/lines?bank=${encodeURIComponent(bank)}`);
export const loadWork = (bank: string) => call<WorkDoc>(`${BASE}/work/${bankSlug(bank)}`);
export const saveWork = (bank: string, doc: { lines: StmtLine[]; choices: Record<string, Choice> }) =>
  call<{ savedAt: string }>(`${BASE}/work/${bankSlug(bank)}`, { method: 'PUT', body: JSON.stringify(doc) });

async function toBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
/** Keep the original statement file on the server. */
export async function keepFile(bank: string, file: File, meta: { lines: number; from: string; to: string }) {
  return call<FileRef>(`${BASE}/file/${bankSlug(bank)}`, { method: 'POST', body: JSON.stringify({ name: file.name, mime: file.type, data: await toBase64(file), ...meta }) });
}
export const getFile = (bank: string, id: string) => call<{ name: string; mime: string; data: string }>(`${BASE}/file/${bankSlug(bank)}/${id}`);
export const saveExport = (bank: string, x: { xml: string; guide: GuideSheet[]; ids: string[]; total: number }) =>
  call<ExportRef>(`${BASE}/export/${bankSlug(bank)}`, { method: 'POST', body: JSON.stringify(x) });
export const getExport = (bank: string, id: string) => call<ExportRef & { xml: string; guide: GuideSheet[] }>(`${BASE}/export/${bankSlug(bank)}/${id}`);
