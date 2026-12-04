// Bulk payments: calls to server/src/routes/payments.ts, shared by the Bulk payments page and the Salary vouchers page.
// Files only: nothing here reaches a bank.
import { PAYMENT_FORMAT } from './iciciFormats';
import type { BatchRow } from './batch';
import type { NewPayee, PayeeList } from './payees';

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}

export const EMPTY_LIST: PayeeList = { payees: [], savedAt: '', fileName: '' };
export const loadPayees = () => call<PayeeList>('/api/payments/payees');
/** New payees → saved as "Pending registration". `already` = accounts the list holds. */
export const addPayees = (payees: NewPayee[], from: string) =>
  call<{ list: PayeeList; added: number; already: number }>('/api/payments/payees/add', { method: 'POST', body: JSON.stringify({ payees, from }) });
/** After the Bene_Reg file is downloaded: those pending payees → "Sent to ICICI". */
export const markPayeesSent = (ids: string[]) =>
  call<{ list: PayeeList | null; marked: number }>('/api/payments/payees/sent', { method: 'POST', body: JSON.stringify({ ids }) });
export const saveBatch = (b: { id: string; debitAccount: string; date: string; rows: BatchRow[]; note?: string }) =>
  call<{ id: string; count: number; totalPaise: number }>('/api/payments/batches', { method: 'POST', body: JSON.stringify({ ...b, formatId: PAYMENT_FORMAT.id }) });
