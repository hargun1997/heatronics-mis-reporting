// Bank vouchers: status words and pill tones (shared by the page and the drawer).
import type { PillTone } from '../../components/ui/StatusPill';
import type { BankStatus } from '../../data/bankVouchers/model';

export const BANK_STATUS: Record<BankStatus, { word: string; tone: PillTone }> = {
  review: { word: 'To approve', tone: 'info' },
  check: { word: 'Check', tone: 'warning' },
  ready: { word: 'Approved', tone: 'positive' },
  skip: { word: 'Not booked', tone: 'neutral' },
  exported: { word: 'In XML', tone: 'neutral' },
};
