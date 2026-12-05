// "Book" pages share one row of header tabs (founder, 4 Dec 2026): One invoice · Monthly expense vouchers · Bank vouchers · Salary vouchers.
// Each page keeps its own address; a tab moves to the page.
import type { PageTab } from '../../components/ui/PageHeader';

export const BOOK_TABS: (PageTab & { href: string })[] = [
  { id: 'invoice', label: 'One invoice', href: '/booking-assistant' },
  { id: 'expenses', label: 'Monthly expense vouchers', href: '/accounts/expense-vouchers' },
  { id: 'bank', label: 'Bank vouchers', href: '/accounts/bank-vouchers' },
  { id: 'salary', label: 'Salary vouchers', href: '/accounts/salary-vouchers' },
];
export const bookHref = (id: string) => BOOK_TABS.find((t) => t.id === id)?.href ?? '/booking-assistant';
