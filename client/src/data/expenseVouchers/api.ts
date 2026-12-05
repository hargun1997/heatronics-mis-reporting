// Expense vouchers: calls to server/src/routes/expenseVouchers.ts. Files are read one at a time (each is one Claude call).
import { fileToAttachment } from '../bookingAssistant/bookingClient';
import { pdfText, usableText } from '../../utils/pdfText';
import type { Bill, BookedRef, TaxLedgers } from './model';

export interface UpFile { name: string; size: number; headId: string; state: 'read' | 'waiting' | 'reading' | 'failed'; error?: string; fileId?: string; at?: string;
  /** When reading started (ISO), and when the file was added. */ startedAt?: string; addedAt?: string }
export interface ExportRef { id: string; at: string; by?: string; vouchers: number; total: number; ids: string[] }
export interface Context { configured: boolean; periods: string[]; tax: TaxLedgers; ledgers: string[]; voucherTypes?: string[]; billWise?: string[];
  /** Bills already in the stored Tally books (worked out on each load). */ booked?: BookedRef[]; mastersAt?: string | null }
export interface MonthDoc { month: string; savedAt: string; savedBy?: string; files: UpFile[]; bills: Bill[]; accepted: string[]; skipped: string[]; exports: ExportRef[] }

const BASE = '/api/expense-vouchers';

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}

export const loadContext = () => call<Context>(`${BASE}/context`);
/** Read the ledger masters again from Tally, and the given days live (READ ONLY). */
export const refreshFromTally = (days: string[]) =>
  call<{ status: 'ok' | 'down' | 'not_connected'; masters?: boolean; error?: string | null; read?: string[]; failed?: string[]; detail?: string }>(`${BASE}/refresh`, { method: 'POST', body: JSON.stringify({ days }) });
export const loadMonth = (month: string) => call<MonthDoc>(`${BASE}/month/${month}`);
export const saveMonth = (doc: Omit<MonthDoc, 'savedAt' | 'savedBy' | 'exports'>) =>
  call<{ savedAt: string }>(`${BASE}/month/${doc.month}`, { method: 'PUT', body: JSON.stringify(doc) });

/** Read one file: every bill in it, with what the stored Tally books say about each. */
export async function readFile(month: string, headId: string, file: File, name = file.name): Promise<{ bills: Bill[]; fileId: string }> {
  const a = await fileToAttachment(file);
  if ((a.kind !== 'pdf' && a.kind !== 'image') || !a.data) throw new Error('Send a PDF or a photo.');
  // A PDF with a text layer goes to Claude as text (fewer tokens). The original PDF is still sent and kept.
  const t = a.kind === 'pdf' ? await pdfText(file) : null;
  return call<{ bills: Bill[]; fileId: string }>(`${BASE}/read`, {
    method: 'POST',
    body: JSON.stringify({ month, headId, file: { name, mime: a.mime, data: a.data, ...(usableText(t) ? { text: t.text.slice(0, 150000) } : {}) } }),
  });
}

/** An original uploaded file (kept on the server for every upload). */
export const getFile = (month: string, id: string) => call<{ name: string; mime: string; data: string }>(`${BASE}/file/${month}/${id}`);

type Cell = string | number;
export interface GuideSheet { name: string; rows: Cell[][] }
/** Keep a downloaded XML + its check guide; the bills in it are marked "In XML". */
export const saveExport = (month: string, x: { xml: string; guide: GuideSheet[]; ids: string[]; total: number }) =>
  call<ExportRef>(`${BASE}/export/${month}`, { method: 'POST', body: JSON.stringify(x) });
export const getExport = (month: string, id: string) => call<ExportRef & { xml: string; guide: GuideSheet[] }>(`${BASE}/export/${month}/${id}`);
