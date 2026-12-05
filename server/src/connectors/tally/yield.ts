// A person's Send to Tally goes before the background Tally reads (poll, books sweep, statements pull). Those jobs hold the one
// Tally lock for up to ~4 minutes; a send queued behind them looked stuck (5 Dec 2026: the voucher reached Tally minutes late).
// While a send waits, the background loops stop at their next safe point (between months / days, all resumable).
let waiting = 0;
export const sendWaiting = () => waiting > 0;
export async function asPriority<T>(fn: () => Promise<T>): Promise<T> {
  waiting++;
  try { return await fn(); } finally { waiting--; }
}
