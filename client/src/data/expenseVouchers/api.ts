// Expense vouchers: calls to server/src/routes/expenseVouchers.ts. Files are read one at a time (each is one Claude call).
import { fileToAttachment } from '../bookingAssistant/bookingClient';
import type { Bill, TaxLedgers } from './model';

export interface UpFile { name: string; size: number; headId: string; state: 'read' | 'waiting' | 'reading' | 'failed'; error?: string }
export interface Context { configured: boolean; periods: string[]; tax: TaxLedgers; ledgers: string[] }
export interface MonthDoc { month: string; savedAt: string; savedBy?: string; files: UpFile[]; bills: Bill[]; accepted: string[]; skipped: string[] }

const BASE = '/api/expense-vouchers';

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}

export const loadContext = () => call<Context>(`${BASE}/context`);
export const loadMonth = (month: string) => call<MonthDoc>(`${BASE}/month/${month}`);
export const saveMonth = (doc: Omit<MonthDoc, 'savedAt' | 'savedBy'>) =>
  call<{ savedAt: string }>(`${BASE}/month/${doc.month}`, { method: 'PUT', body: JSON.stringify(doc) });

/** Read one file: every bill in it, with what the stored Tally books say about each. */
export async function readFile(headId: string, file: File): Promise<Bill[]> {
  const a = await fileToAttachment(file);
  if ((a.kind !== 'pdf' && a.kind !== 'image') || !a.data) throw new Error('Send a PDF or a photo.');
  const r = await call<{ bills: Bill[] }>(`${BASE}/read`, {
    method: 'POST',
    body: JSON.stringify({ headId, file: { name: a.name, mime: a.mime, data: a.data } }),
  });
  return r.bills;
}
