// HRMS: calls to server/src/routes/hrms.ts.
import type { Advance, Employee, MonthAttendance, PayAdjust, PayRules, DocRef, DocKind } from './model';
import type { CashLedgers, CashPaid } from './cash';

export interface HrSettings { holidays: string[]; signatory: string; signTitle: string; rules?: Partial<PayRules>; cash?: Partial<CashLedgers> }
export const DEFAULT_HR_SETTINGS: HrSettings = { holidays: [], signatory: 'Hargun Singh Chawla', signTitle: 'Director' };
export interface PayMonth { month: string; adjust: Record<string, PayAdjust>; locked: boolean; lockedAt?: string; lockedBy?: string; sentToVouchers?: { at: string; by?: string; people: number }; cash?: CashPaid | null }
export interface LogEntry { at: string; by?: string; what: string }

const BASE = '/api/hrms';
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}
async function toBase64(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

export const loadPeople = () => call<{ employees: Employee[]; settings: Partial<HrSettings> }>(`${BASE}/people`);
export const savePerson = (e: Employee) => call<{ updatedAt: string; employee: Employee }>(`${BASE}/people/${e.id}`, { method: 'PUT', body: JSON.stringify(e) });
export const savePeople = (employees: Employee[]) => call<{ added: number; changed: number; updatedAt: string }>(`${BASE}/people/bulk`, { method: 'POST', body: JSON.stringify({ employees }) });
export const removePerson = (id: string) => call<{ ok: true }>(`${BASE}/people/${id}`, { method: 'DELETE' });
export const saveHrSettings = (s: HrSettings) => call<{ ok: true }>(`${BASE}/settings`, { method: 'PUT', body: JSON.stringify(s) });

export const loadAttendance = (month: string) => call<MonthAttendance>(`${BASE}/attendance/${month}`);
export const saveAttendance = (a: MonthAttendance) => call<{ savedAt: string }>(`${BASE}/attendance/${a.month}`, { method: 'PUT', body: JSON.stringify({ marks: a.marks, minutes: a.minutes }) });

export const loadAdvances = () => call<{ advances: Advance[] }>(`${BASE}/advances`);
export const saveAdvance = (a: Advance) => call<{ ok: true }>(`${BASE}/advances/${a.id}`, { method: 'PUT', body: JSON.stringify(a) });
export const deleteAdvance = (id: string) => call<{ ok: true }>(`${BASE}/advances/${id}`, { method: 'DELETE' });

export const loadPayMonth = (month: string) => call<PayMonth>(`${BASE}/pay/${month}`);
export const savePayMonth = (month: string, b: { adjust?: Record<string, PayAdjust>; locked?: boolean }) => call<PayMonth>(`${BASE}/pay/${month}`, { method: 'PUT', body: JSON.stringify(b) });

export const saveCashPaid = (month: string, cash: CashPaid | null) => call<PayMonth>(`${BASE}/pay/${month}/cash`, { method: 'PUT', body: JSON.stringify({ cash }) });
export const uploadDoc = async (empId: string, kind: DocKind, file: File) =>
  call<DocRef>(`${BASE}/docs/${empId}`, { method: 'POST', body: JSON.stringify({ kind, name: file.name, mime: file.type, data: await toBase64(file) }) });
export const getDoc = (empId: string, docId: string) => call<DocRef & { data: string }>(`${BASE}/docs/${empId}/${docId}`);
export const unlinkDoc = (empId: string, docId: string) => call<{ ok: true }>(`${BASE}/docs/${empId}/${docId}`, { method: 'DELETE' });

export const sendToSalaryVouchers = (month: string, employees: unknown[]) =>
  call<{ savedAt: string }>(`${BASE}/to-salary-vouchers/${month}`, { method: 'POST', body: JSON.stringify({ employees }) });
export const loadHrLog = () => call<{ entries: LogEntry[] }>(`${BASE}/log`);
