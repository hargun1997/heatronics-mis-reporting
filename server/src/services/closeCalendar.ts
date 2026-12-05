// ============================================================================
// ACCOUNTING CALENDAR — Hargun's monthly close, as tasks on the Tasks page.
//
//   Daily     Tranzact → Tally · Shopify orders + Easebuzz payouts
//   Weekly    bank statements (Central, HDFC, ICICI) · contra · platform
//             collection ledgers (after each settlement is imported)
//   1st       Shiprocket COD remittance · Snapmint settlement
//   3rd       Amazon MTR / STR / Settlement · expense invoices · JVs
//   4th       clear all bank statements
//   5th       attendance + salary booking
//   6th       TDS report to the CA
//   7th       pay last month's TDS (March: 30 April) — TDS planning page shown live
//   31st      Jan / May / Jul / Oct: TDS returns 26Q / 24Q for the last quarter
//   8th–9th   GSTR-1 data (discrepancies, e-invoice, e-way bill)
//   2nd       closing stock into Tally (Amazon FBA valuation shown live)
//   10th      no-API reports + lock the month in the MIS
//   14th      GSTR-2B reconciliation
//   17th      GSTR-3B data and preparation
//
// Applied once per CALENDAR_VERSION: tasks are upserted by id (owners and
// edits the team made are kept), and the older tasks this replaces are
// switched off (not deleted — history stays).
// ============================================================================

import type { WorkTask } from './workStore.js';

// v2 (3 Nov 2026): the MIS is live, so the 10th task is only the no-API uploads + the lock; new task "Closing stock into Tally"
// with the Amazon stock valuation shown live on it; the inbox of things to fix sits at the top of Tasks.
// v3 (9 Nov 2026): TDS planning — pay last month's TDS by the 7th (March by 30 April) with the TDS plan shown live, and the
// quarterly 26Q / 24Q return.
// v4 (30 Nov 2026): Flipkart is in Tally (totals) + the Flipkart Seller API (product split), so its two uploads leave the 10th checklist.
// v5 (4 Dec 2026): the voucher tools sit on their tasks — 3rd expense invoices = Monthly expense vouchers, weekly + 4th bank tasks =
// Bank vouchers, 5th salary = Salary vouchers (each task shows that month's work live); employer PF / ESI and the Jitin / Saurabh JVs
// are their own 5th task, by hand.
// v7 (5 Dec 2026): the 3rd expense checklist says the TDS rule of each head exactly as the expense voucher tool books it (founder: tasks and
// handbook in parity with the tool); TDS keeps the paise; BiteSpeed and IVR (invoice from Krishna) are heads of the tool.
export const CALENDAR_VERSION = 10;

const H = (id: string) => `/handbook#${id}`;
const BANKS = [
  { id: 'central', label: 'Central Bank CC', link: H('c9-central-cc') },
  { id: 'hdfc', label: 'HDFC Bank', link: H('c9-hdfc') },
  { id: 'icici', label: 'ICICI Bank CC', link: H('c9-icici') },
];

const base: Partial<WorkTask> = { ownerIds: [], active: true, source: 'calendar', remindDaysBefore: 1 };

export const CALENDAR_TASKS: Partial<WorkTask>[] = [
  // --- Daily -----------------------------------------------------------------
  {
    ...base,
    id: 'cal-d-tranzact',
    title: 'Daily · Tranzact → Tally (sales and purchases)',
    area: 'Daily books',
    roleLabel: 'Accountant',
    cadence: 'daily',
    howTo: 'c14-d1-tranzact',
    description: 'Push every approved Tranzact document (sales invoices, purchases, job work) to Tally; Pending and Approved should both read 0.',
    remindDaysBefore: 0,
  },
  {
    ...base,
    id: 'cal-d-shopify',
    title: 'Daily · Shopify orders and Easebuzz payouts',
    area: 'Daily books',
    roleLabel: 'Accountant',
    cadence: 'daily',
    howTo: 'c14-d2-shopify-easebuzz',
    description: 'Import yesterday’s Shopify orders, then the Easebuzz payouts, so each payout matches its orders in Easebuzz Collection.',
    remindDaysBefore: 0,
  },

  // --- Weekly ----------------------------------------------------------------
  {
    ...base,
    id: 'cal-w-banks',
    title: 'Weekly · Bank statements → reconcile with books',
    area: 'Weekly reconciliation',
    roleLabel: 'Accountant',
    cadence: 'weekly',
    dueWeekday: 1,
    howTo: 'c9',
    description: 'Download last week’s statement for each bank. Upload it on Bank vouchers. Approve the lines Tally does not have and import the XML. Every line should be matched or explained.',
    live: 'bank-vouchers',
    links: [{ label: 'Bank vouchers', url: '/accounts/bank-vouchers' }],
    checklist: BANKS.map((b) => ({ ...b, hint: 'Statement downloaded and reconciled' })),
  },
  {
    ...base,
    id: 'cal-w-contra',
    title: 'Weekly · Reconcile contra (bank-to-bank) entries',
    area: 'Weekly reconciliation',
    roleLabel: 'Accountant',
    cadence: 'weekly',
    dueWeekday: 1,
    howTo: 'c9',
    description:
      'A transfer between our own banks is booked once: a payment or receipt voucher in one bank, so it shows in the other. Check every transfer appears in both bank ledgers, none is booked twice and none is missing.',
    dependsOn: ['cal-w-banks'],
  },
  {
    ...base,
    id: 'cal-w-platforms',
    title: 'Weekly · Reconcile platform collection ledgers',
    area: 'Weekly reconciliation',
    roleLabel: 'Accountant',
    cadence: 'weekly',
    dueWeekday: 2,
    howTo: 'c21',
    description: 'Only after each platform’s own settlement has been imported. Compare the platform report with its collection ledger; the difference should be only payouts still in transit.',
    dependsOn: ['cal-d-shopify', 'cal-m01-cod', 'cal-m01-snapmint', 'cal-m03-amazon'],
    checklist: [
      { id: 'easebuzz', label: 'Easebuzz ↔ Easebuzz Collection', hint: 'After the daily Shopify + Easebuzz import', link: H('c14-d2-shopify-easebuzz') },
      { id: 'snapmint', label: 'Snapmint ↔ Snapmint Collection', hint: 'After the Snapmint settlement (1st)', link: H('c16-m3-snapmint') },
      { id: 'shiprocket', label: 'Shiprocket ↔ Shiprocket Collection', hint: 'After the COD remittance settlement (1st)', link: H('c16-m2-shiprocket') },
      { id: 'amazon', label: 'Amazon ↔ Amazon Bank', hint: 'After the Amazon settlement report (3rd)', link: H('c16-m1-amazon') },
    ],
  },

  // --- Monthly ---------------------------------------------------------------
  {
    ...base,
    id: 'cal-m01-cod',
    title: '1st · Shiprocket COD remittance settlement',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 1,
    arrears: true,
    howTo: 'c16-m2-shiprocket',
    links: [{ label: 'Setup', url: '/reporting/mis/connectors?view=uploads' }],
  },
  {
    ...base,
    id: 'cal-m01-snapmint',
    title: '1st · Snapmint settlement (Group Daily Merchant Report)',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 1,
    arrears: true,
    howTo: 'c16-m3-snapmint',
  },
  {
    ...base,
    id: 'cal-m03-amazon',
    title: '3rd · Amazon MTR, STR and Settlement report',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 3,
    arrears: true,
    howTo: 'c16-m1-amazon',
    checklist: [
      { id: 'mtr', label: 'MTR (B2B + B2C) imported' },
      { id: 'str', label: 'STR (stock transfers) imported' },
      { id: 'settlement', label: 'Settlement report imported' },
    ],
  },
  {
    ...base,
    id: 'cal-m03-expenses',
    title: '3rd · Book all expense invoices',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 3,
    arrears: true,
    howTo: 'c27-overview',
    description: 'Upload every expense invoice for last month on Monthly expense vouchers. Approve each voucher. Import the XML into Tally.',
    live: 'expense-vouchers',
    links: [
      { label: 'Monthly expense vouchers', url: '/accounts/expense-vouchers' },
      { label: 'Amazon fee invoices', url: 'https://sellercentral.amazon.in/tax/seller-fee-invoices' },
      { label: 'Shiprocket bills', url: 'https://app.shiprocket.in/seller/bills/invoices' },
      { label: 'Easebuzz invoices', url: 'https://dashboard.easebuzz.in/payouts/invoices' },
      { label: 'Snapmint invoices', url: 'https://emis.snapmint.com/merchants/monthly_invoices' },
      { label: 'Shopflo invoices', url: 'https://dashboard.shopflo.com/billing#invoices' },
      { label: 'Bitespeed billing', url: 'https://marketing.bitespeed.co/settings' },
      {
        label: 'Meta paid invoices',
        url: 'https://business.facebook.com/latest/billing_hub/payment_activity?business_id=488618164122715&asset_id=2294012640954204&payment_account_id=2294012640954204',
      },
      { label: 'Google Ads invoices', url: 'https://ads.google.com/aw/billing/documents?ocid=1525533322' },
      { label: 'Blinkit invoices', url: 'https://seller.blinkit.com/dashboard/billing?billing=invoices' },
      { label: 'Flipkart report centre (Invoices)', url: 'https://seller.flipkart.com/index.html#dashboard/metrics/report-centre' },
      { label: 'Booking assistant', url: '/booking-assistant' },
    ],
    checklist: [
      { id: 'shopflo', label: 'Shopflo', hint: 'Dr Checkout Fee - Shopflo + IGST · Cr SHOPFLO TECHNOLOGIES PVT LTD · TDS 194J 2 % on TDS Payable - 194J(Technical Services)', link: H('c27-shopflo') },
      { id: 'shiprocket', label: 'Shiprocket', hint: 'Download Invoices, Debit Notes AND Credit Notes · Purchase-Expense: Dr freight/RTO/fee ledgers + IGST Input - 18%, Cr ShipRocket Collection, TDS 194C 2 % · credit notes → Debit Note, no TDS', link: H('c27-shiprocket') },
      { id: 'easebuzz', label: 'Easebuzz', hint: 'Purchase-Expense · Dr PG Transaction Fee - Easebuzz + IGST · Cr Easebuzz Collection A/c · TDS 194H 2 % on the monthly invoice (as the books, Oct 2026)', link: H('c27-easebuzz') },
      { id: 'snapmint', label: 'Snapmint', hint: 'Invoice PDF + Working CSV · Purchase-Expense: Dr BNPL Processing Fee - Snapmint + IGST, Cr Snapmint Collection, TDS 194H 2 %', link: H('c27-snapmint') },
      { id: 'amazon', label: 'Amazon — all GSTs, TDS and TCS entries', hint: 'Download ALL seller fee invoices · Merchant VAT → selling-fee ledgers, FBA Tax Invoice → FBA ledgers, Product Ads → Amazon Ads, Credit Note → Debit Note · Cr Amazon Expenses (Creditors) · book on the GSTIN shown · fee bills: no TDS · Ads bills: TDS 194C 2 % + Dr TDS (Amazon) (Amazon pays it back)', link: H('c27-amazon') },
      { id: 'facebook', label: 'Facebook (Meta ads)', hint: 'Billing hub → Payment activity, status Paid → download every FBADS VAT invoice · Dr Meta Ads (Direct) · Cr Facebook India Online Services Private Limited · GST · TDS 194C 2 % · Date each voucher 1 day before the bill date (the bill of the 1st = spend of the last day of last month: book it in last month) · Debit Notes: Meta Ads (Direct), no TDS', link: H('c27-facebook') },
      { id: 'google', label: 'Google (Ads)', hint: 'Billing → Documents → one invoice per month · Dr Google Ads (Direct) · Cr Google India Pvt Ltd · GST · TDS 194C 2 %', link: H('c27-google') },
      { id: 'bitespeed', label: 'Bitespeed (Actartly)', hint: 'Invoice + Billing Breakdown (list shows ₹0 for top-ups) · Dr Bitespeed Communication Charges · Cr Actartly Technology Pvt. Ltd. (Bite Speed) · IGST · TDS 194J 2 % on TDS Payable - 194J(Technical Services) · plan lines → Bitespeed Subscription', link: H('c27-bitespeed') },
      { id: 'ivr', label: 'IVR invoice', hint: 'Ask Krishna (CX) for the monthly IVR invoice · upload it on the IVR head of Monthly expense vouchers · party and ledger to confirm' },
      { id: 'blinkit', label: 'Blinkit (all states)', hint: 'Billing → Invoices, every state — fee invoices only (Transfer invoices = sales, already booked from Tranzact) · Purchase-Expense: Dr Commission / Storage Fee / Shipping Fee / Logistics / Returns - Blinkit (or Blinkit Advertising) + GST · Cr Blink Commerce Private Limited (<state>) · no TDS (as the books) · credit notes → Debit Note', link: H('c27-blinkit') },
      { id: 'flipkart', label: 'Flipkart', hint: 'Report centre → Invoices → Commission Invoice + Transaction Details (ready ~8th — tick when booked) · Dr Flipkart -Commision Fees / Fixed Fees-Flipkart / Flipkart Ad Services Fee + GST, one line per fee · Flipkart India Delivery Charges bill (5 % GST) → Flipkart Delivery Charges · Cr Flipkart Seller Account · TDS 194C 2 % on the Ad Services line only (commission and fees: no TDS, 194-O)', link: H('c27-flipkart') },
      { id: 'digistex', label: 'Digistex', hint: 'Purchase-Expense · Dr Media Buying Agency - Google/FB + GST · Cr Digistex4u · deduct TDS', link: H('c27-digistex') },
      { id: 'gcloud', label: 'Google Cloud', hint: 'No ledger yet — to confirm (create “Google Cloud” under Operations Platform Subscriptions?)', link: H('c27-gcloud') },
    ],
  },
  {
    ...base,
    id: 'cal-m03-jv',
    title: '3rd · Pass JVs: Amazon settlement, bank and other ledgers',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 3,
    arrears: true,
    howTo: 'c6-monthly-jv',
    description: 'The monthly Amazon expense JV, plus special-case JVs on bank and other ledgers.',
    dependsOn: ['cal-m03-amazon'],
    links: [{ label: 'Platform invoices', url: H('c16-m4-platform-invoices') }],
  },
  {
    ...base,
    id: 'cal-m04-banks',
    title: '4th · Clear all bank statements',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 4,
    arrears: true,
    howTo: 'c16-m5-close',
    description: 'Every line of last month’s statements is booked and reconciled; nothing left in Suspense. Bank vouchers shows what is still not in Tally.',
    live: 'bank-vouchers',
    links: [{ label: 'Bank vouchers', url: '/accounts/bank-vouchers' }],
    checklist: BANKS.map((b) => ({ ...b, hint: 'All lines booked, closing balance matches' })),
  },
  {
    ...base,
    id: 'cal-m05-salary',
    title: '5th · Attendance sharing and salary expense booking',
    area: 'Month-end close',
    roleLabel: 'Accountant / HR',
    cadence: 'monthly',
    dueDay: 5,
    arrears: true,
    description: 'Upload the salary sheet and the advances on Salary vouchers. Approve the voucher (salary, PF, ESI, TDS, advances). Import the XML into Tally.',
    live: 'salary-vouchers',
    links: [{ label: 'Salary vouchers', url: '/accounts/salary-vouchers' }],
    checklist: [
      { id: 'attendance', label: 'Attendance shared' },
      { id: 'salary', label: 'Salary voucher imported' },
    ],
  },
  {
    ...base,
    id: 'cal-m05-offroll-cash',
    title: '5th · Withdraw cash and pay off-roll wages',
    area: 'Month-end close',
    roleLabel: 'Accountant / HR',
    cadence: 'monthly',
    dueDay: 5,
    arrears: true,
    description: 'Open Employees, Salary, Off-roll. Select Pay off-roll in cash. Withdraw the amount it shows from ICICI. Pack each person by the note count. Get the cash pay sheet signed. Import the cash XML into Tally. Select Mark cash paid.',
    links: [{ label: 'Employees · Salary', url: '/hr?tab=salary' }],
    checklist: [
      { id: 'withdraw', label: 'Cash withdrawn from ICICI' },
      { id: 'signed', label: 'Cash pay sheet signed by each person' },
      { id: 'xml', label: 'Cash XML imported into Tally' },
      { id: 'marked', label: 'Mark cash paid selected on the page' },
    ],
  },
  {
    ...base,
    id: 'cal-m05-statutory-jv',
    title: '5th · Employer PF and ESI, and the Jitin and Saurabh JVs',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 5,
    arrears: true,
    description: 'Book the employer PF and ESI share. Pass the JVs for the payments to Jitin & Co. (PF / ESI) and Saurabh (TDS) against the challans. Enter these by hand in Tally.',
    dependsOn: ['cal-m05-salary'],
    checklist: [
      { id: 'pf', label: 'Employer PF booked' },
      { id: 'esi', label: 'Employer ESI booked' },
      { id: 'jitin', label: 'Jitin & Co. payment JV against the PF / ESI challans' },
      { id: 'saurabh', label: 'Saurabh payment JV against the TDS challan' },
    ],
  },
  {
    ...base,
    id: 'cal-m06-tds',
    title: '6th · Share TDS report with the CA (all clearances)',
    area: 'GST & TDS',
    roleLabel: 'Accountant / CA',
    cadence: 'monthly',
    dueDay: 6,
    arrears: true,
    howTo: 'c8',
  },
  {
    ...base,
    id: 'cal-m07-tds-pay',
    title: '7th · Pay last month’s TDS (challan ITNS 281)',
    area: 'GST & TDS',
    roleLabel: 'Accountant',
    // Every month except April (March’s TDS is due 30 April: next task). "quarterly" with a months list = those months only.
    cadence: 'quarterly',
    months: [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12],
    dueDay: 7,
    arrears: true,
    howTo: 'c8',
    live: 'tds',
    remindDaysBefore: 3,
    description:
      'TDS deducted last month must reach the government by the 7th. The amount per section is shown below, from the Tally Day Book. Pay one challan per section on incometax.gov.in, then book the challan in Tally.',
    links: [{ label: 'TDS planning', url: '/accounts/tds' }, { label: 'e-Pay Tax', url: 'https://www.incometax.gov.in' }],
    checklist: [
      { id: 'check', label: 'Flags on the TDS page checked (rate, PAN)', link: '/accounts/tds' },
      { id: 'paid', label: 'Challan paid for every section', hint: 'Save each challan: BSR code, date, serial no.' },
      { id: 'tally', label: 'Challans booked in Tally against the TDS ledgers' },
    ],
  },
  {
    ...base,
    id: 'cal-m04-tds-march',
    title: '30 April · Pay March’s TDS (challan ITNS 281)',
    area: 'GST & TDS',
    roleLabel: 'Accountant',
    cadence: 'quarterly',
    months: [4],
    dueDay: 30,
    arrears: true,
    howTo: 'c8',
    live: 'tds',
    remindDaysBefore: 5,
    description: 'TDS deducted in March is due by 30 April (not the 7th). The amount per section is shown below.',
    links: [{ label: 'TDS planning', url: '/accounts/tds' }],
    checklist: [
      { id: 'paid', label: 'Challan paid for every section', hint: 'Save each challan: BSR code, date, serial no.' },
      { id: 'tally', label: 'Challans booked in Tally against the TDS ledgers' },
    ],
  },
  {
    ...base,
    id: 'cal-q-tds-return',
    title: 'File TDS returns 26Q / 24Q for last quarter',
    area: 'GST & TDS',
    roleLabel: 'Accountant / CA',
    cadence: 'quarterly',
    months: [1, 5, 7, 10],
    dueDay: 31,
    howTo: 'c8',
    remindDaysBefore: 7,
    description:
      'Q1 (Apr–Jun) by 31 Jul · Q2 by 31 Oct · Q3 by 31 Jan · Q4 by 31 May. Download "26Q prep" from the TDS page, fill the RPU, check it with the FVU, upload on incometax.gov.in. Late fee ₹200 a day (capped at the TDS).',
    penalty: '234E: ₹200 a day until filed, capped at the TDS in the return; 271H: ₹10,000–₹1,00,000 if over a year late or wrong.',
    links: [{ label: 'TDS planning → 26Q prep', url: '/accounts/tds' }, { label: 'Protean RPU / FVU', url: 'https://www.protean-tinpan.com' }],
    checklist: [
      { id: 'challans', label: 'Every challan of the quarter has BSR, date and serial no.' },
      { id: 'pan', label: 'Every deductee has a valid PAN' },
      { id: '26q', label: '26Q filed (non-salary)' },
      { id: '24q', label: '24Q filed (salary)', hint: 'Skip if no salary TDS this quarter' },
      { id: '16a', label: 'Form 16A downloaded from TRACES and sent', hint: 'About 15 days after the return' },
    ],
  },
  {
    ...base,
    id: 'cal-m09-gstr1',
    title: '8th–9th · GSTR-1: resolve discrepancies, e-invoice and e-way bill check, share data',
    area: 'GST & TDS',
    roleLabel: 'Accountant / CA',
    cadence: 'monthly',
    startDay: 8,
    dueDay: 9,
    arrears: true,
    howTo: 'c7-monthly-cycle',
    checklist: [
      { id: 'discrepancies', label: 'All discrepancies resolved' },
      { id: 'einvoice', label: 'E-invoices checked' },
      { id: 'ewaybill', label: 'E-way bills checked' },
      { id: 'shared', label: 'Data shared with the CA' },
    ],
  },
  {
    ...base,
    id: 'cal-m02-stock',
    title: '2nd · Closing stock into Tally (Amazon FBA + warehouse)',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 2,
    arrears: true,
    howTo: 'c10',
    live: 'amazon-stock',
    description:
      'Enter last month’s closing stock in Tally (it is next month’s opening). Amazon FBA stock is shown below, live: units from Amazon’s own month-end balance per SKU, valued at Production’s cost (material ex-GST + conversion). Warehouse stock comes from Tranzact’s closing stock report. Supernode’s stock is theirs (sold to them at dispatch), so it is not ours.',
    checklist: [
      { id: 'amazon', label: 'Amazon FBA closing stock entered', hint: 'Value from the panel below; download it as the working' },
      { id: 'warehouse', label: 'Warehouse closing stock entered', hint: 'Tranzact → Inventory → closing stock at month end' },
      { id: 'tranzact', label: 'Tranzact Amazon warehouse reconciled', hint: '“Tranzact file” below → Tranzact → Physical Stock Reconciliation upload (replaces the Amazon → Tranzact tool)' },
    ],
  },
  {
    ...base,
    id: 'cal-m10-mis',
    title: '10th · Upload the no-API reports and lock last month in the MIS',
    area: 'Month-end close',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 10,
    arrears: true,
    howTo: 'c28-overview',
    description:
      '1. Upload the 3 reports that have no API. 2. Clear the Fix items for last month (Tasks → Fix). 3. Lock last month on Live MIS. It must tie to Tally.',
    links: [
      { label: 'Setup', url: '/reporting/mis/connectors?view=uploads' },
      { label: 'Tasks → Fix', url: '/tasks?view=fix' },
      { label: 'Live MIS → Month close', url: '/reporting/mis/live#close' },
    ],
    checklist: [
      { id: 'blinkit', label: 'Blinkit payout', link: '/reporting/mis/connectors?view=uploads#blinkit' },
      { id: 'snapmint', label: 'Snapmint settlement', link: '/reporting/mis/connectors?view=uploads#snapmint' },
      { id: 'shopflo', label: 'Shopflo invoice', link: '/reporting/mis/connectors?view=uploads#shopflo' },
      { id: 'lock', label: 'Month ties to Tally and is locked', link: '/reporting/mis/live#close' },
    ],
  },
  {
    ...base,
    id: 'cal-m14-2b',
    title: '14th · GSTR-2B reconciliation',
    area: 'GST & TDS',
    roleLabel: 'Accountant',
    cadence: 'monthly',
    dueDay: 14,
    arrears: true,
    howTo: 'c7-monthly-cycle',
  },
  {
    ...base,
    id: 'cal-m17-3b',
    title: '17th · GSTR-3B data sharing and preparation',
    area: 'GST & TDS',
    roleLabel: 'Accountant / CA',
    cadence: 'monthly',
    dueDay: 17,
    arrears: true,
    howTo: 'c7-monthly-cycle',
    dependsOn: ['cal-m14-2b'],
  },
];

/** Older tasks the calendar replaces — switched off, not deleted. */
export const REPLACED_TASK_IDS = [
  'cmp-operations-ops-d1-tranzact-to-tally',
  'cmp-operations-ops-d2-shopify-easebuzz',
  'cmp-operations-ops-w1-weekly-checks',
  'cmp-operations-ops-m1-amazon-reports',
  'cmp-operations-ops-m2-shiprocket-cod',
  'cmp-operations-ops-m3-snapmint',
  'cmp-operations-ops-m4-platform-invoices-jv',
  'cmp-operations-ops-m5-banks-statutory-close',
  'cmp-accounts-acc-mis-close',
  'cmp-accounts-acc-gstr2b-recon',
];
