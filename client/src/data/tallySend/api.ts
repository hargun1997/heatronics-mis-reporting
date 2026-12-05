// Send to Tally: calls to the /api/tally/send routes (server/src/connectors/tally/send.ts). OFF until an admin turns it on.

export type SendTool = 'expense' | 'invoice' | 'bank' | 'salary';
export interface SendItem { key: string; label?: string; ref?: string; party: string; date: string; type: string; amount: number; xml: string }
export type ItemStatus = 'created' | 'already' | 'failed' | 'not-checked' | 'refused';
export interface ItemResult { key: string; label?: string; ref?: string; party: string; date: string; amount: number; status: ItemStatus; detail?: string; vchId?: string }
export interface SendLog { id: string; at: string; finishedAt?: string; by?: string; tool: SendTool; month: string; items: ItemResult[] }
export type SendJob = { status: 'running'; id: string; startedAt: string; done: number; of: number } | { status: 'done'; id: string; log: SendLog } | { status: 'failed'; id: string; error: string };
export interface SendStatus { enabled: boolean; switch: { enabled: boolean; by?: string; at?: string }; killedByEnv: boolean; canTurnOn: boolean; connected: boolean }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `Request failed (${r.status}).`);
  return body as T;
}

export const sendStatus = () => call<SendStatus>('/api/tally/send/status');
export const setSendSwitch = (enabled: boolean) => call<{ enabled: boolean }>('/api/tally/send/switch', { method: 'PUT', body: JSON.stringify({ enabled }) });
export const startSend = (tool: SendTool, month: string, items: SendItem[]) => call<SendJob>('/api/tally/send', { method: 'POST', body: JSON.stringify({ tool, month, items }) });
export const sendJob = (id: string) => call<SendJob>(`/api/tally/send/job/${id}`);

/** Sends and waits: polls every 4 s until done (up to 6 min). `onStep` gets how many vouchers are done. */
export async function sendAndWait(tool: SendTool, month: string, items: SendItem[], onStep?: (done: number, of: number) => void): Promise<SendLog> {
  let j = await startSend(tool, month, items);
  const until = Date.now() + 6 * 60_000;
  while (j.status === 'running') {
    onStep?.(j.done, j.of);
    if (Date.now() > until) throw new Error('Tally is still working. Open the send log later.');
    await new Promise((r) => setTimeout(r, 4000));
    j = await sendJob(j.id);
  }
  if (j.status === 'failed') throw new Error(j.error);
  return j.log;
}

export const STATUS_WORDS: Record<ItemStatus, string> = {
  created: 'Created in Tally',
  already: 'Already in Tally: not sent',
  failed: 'Tally refused it',
  'not-checked': 'Not sent: not checked',
  refused: 'Not sent: blocked',
};
