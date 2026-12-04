// Salary vouchers: calls to server/src/routes/salaryVouchers.ts.
import type { EmployeePattern, AdvanceRow, Employee, GuideSheet, SalarySettings } from './model';

export interface SalaryPicks {
  expense?: string; payable?: string; pf?: string; esi?: string; tds?: string; pt?: string; advance?: string; other?: string; perEmployee?: boolean; pastVouchers: number;
  onePerEmployee?: boolean; patterns?: Record<string, EmployeePattern>;
}
export interface SalaryContext { ledgers: string[]; voucherTypes?: string[]; picks: SalaryPicks; settings: Partial<SalarySettings> | null; periods: string[] }
export interface FileRef { id: string; name: string; kind: 'salary' | 'advances'; at: string; by?: string; rows: number }
export interface ExportRef { id: string; at: string; by?: string; employees: number; gross: number; net: number }
export interface SalaryMonth {
  month: string; savedAt: string; savedBy?: string; employees: Employee[]; advances: AdvanceRow[]; leave: Record<string, boolean>;
  settings: Partial<SalarySettings> | null; approved: boolean; exportedIn?: { id: string; at: string } | null; files: FileRef[]; exports: ExportRef[];
  payLinks?: Record<string, string>; payBatches?: PayBatchRef[];
}
export interface PayBatchRef { id: string; at: string; count: number; totalPaise: number }

const BASE = '/api/salary-vouchers';
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}
async function toBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

export const loadSalaryContext = () => call<SalaryContext>(`${BASE}/context`);
export const loadSalaryMonth = (month: string) => call<SalaryMonth>(`${BASE}/month/${month}`);
export const saveSalaryMonth = (month: string, doc: Pick<SalaryMonth, 'employees' | 'advances' | 'leave' | 'settings' | 'approved' | 'exportedIn' | 'payLinks'>) =>
  call<{ savedAt: string }>(`${BASE}/month/${month}`, { method: 'PUT', body: JSON.stringify(doc) });
export const savePayBatch = (month: string, b: { id: string; count: number; totalPaise: number }) =>
  call<PayBatchRef>(`${BASE}/pay-batch/${month}`, { method: 'POST', body: JSON.stringify(b) });
export const saveSalarySettings = (s: SalarySettings) => call<{ ok: true }>(`${BASE}/settings`, { method: 'PUT', body: JSON.stringify(s) });
export const keepSalaryFile = async (month: string, file: File, kind: 'salary' | 'advances', rows: number) =>
  call<FileRef>(`${BASE}/file/${month}`, { method: 'POST', body: JSON.stringify({ name: file.name, mime: file.type, data: await toBase64(file), kind, rows }) });
export const getSalaryFile = (month: string, id: string) => call<{ name: string; mime: string; data: string }>(`${BASE}/file/${month}/${id}`);
export const saveSalaryExport = (month: string, x: { xml: string; guide: GuideSheet[]; employees: number; gross: number; net: number }) =>
  call<ExportRef>(`${BASE}/export/${month}`, { method: 'POST', body: JSON.stringify(x) });
export const getSalaryExport = (month: string, id: string) => call<ExportRef & { xml: string; guide: GuideSheet[] }>(`${BASE}/export/${month}/${id}`);
