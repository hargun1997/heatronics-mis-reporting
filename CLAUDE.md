# heatronics-mis-reporting

## Login
Every page and API needs a Heatronics login. server/src/htxGate.ts (mounted in server/src/app.ts) asks the master portal
(`https://portal.heatronics.in/api/auth/check?portal=mis`) whether the visitor's `htx_session`
cookie may open this tool (cached 60s), and otherwise redirects to the portal's login or "no access"
page (APIs get 401/403 JSON). The `.run.app` address redirects to mis.heatronics.in.
Who has access is managed at https://portal.heatronics.in/admin (Hargun only). **People & teams (13 Nov 2026):** the check may also send
`pages` (menu page ids). `htxGate({catalog: HTX_PAGES})` refuses pages not granted (APIs stay open to anyone who can open the MIS; Today goes to
the first granted page), serves `/.well-known/htx-pages.json` and `GET /api/htx/pages`; the sidebar, ⌘K and MainLayout (notice on a client-side
move) read it (`client/src/components/shell/useHtxPages.ts`). `server/src/htxPages.ts` is GENERATED from `client/src/nav/config.ts`:
`node --experimental-strip-types scripts/gen-htx-pages.mjs` (test `server/test/htxPages.test.ts`). No `pages` = everything opens.
Endpoints that skip the login (machine callers with their own token): `/api/work/reminders/run`, `/api/ownership/reminders/run` (cron), `/api/expenses` (read by production.heatronics.in, own token), `/api/tally/poll`, `/api/tds/sync/run` (TDS invoice sync, same token, hourly `.github/workflows/tds-sync.yml`) and `/api/connectors/auto-pull/run` (GitHub Actions daily; Bearer = secret `mis-auto-pull-token` / env MIS_AUTO_PULL_TOKEN, repo secret MIS_AUTO_PULL_TOKEN; no token on Cloud Run = refused; a token call only starts the once-a-day run and answers counts). Never add pages there.
Set `HTX_GATE=off` only for local testing; never on Cloud Run.
**Security rules (9 Nov 2026, `server/test/security.test.ts`):** the app is built in `server/src/app.ts` (index.ts only listens) so the test lists
EVERY registered route and asserts a 401 without a login (also with a forged `Host` / `X-Forwarded-Host: localhost`); a new open path fails it
until added there and here. Open paths match EXACTLY (no prefix, no `..` / `//` / `%2e`); the localhost bypass and `HTX_GATE=off` are ignored
when `K_SERVICE` is set (Cloud Run). On open paths the gate sets `req.htxAuthed` (signed-in person vs machine): unauthenticated reminder runs
only do the once-a-day scheduled send and answer counts only; `/api/expenses` needs `EXPENSES_API_TOKEN` (Bearer) or a login on Cloud Run
(no token = refused). Store keys: ingest connector / slot ids must be slugs (`SAFE_ID`), the local backend refuses keys outside its folder.
SSRF (`connectors/safeUrl.ts`): the Tally host may not be internal (metadata server, loopback, private ranges) on Cloud Run; the Delhivery
`feedUrl` (carries `x-feed-token`) must be https on heatronics.in — both checked on save and before each request. Raw Tally master exports
(`/Master*.json`: party GSTINs / PANs) are git-ignored.

**AI usage feed** `GET /api/ai/usage?months=<n>` (`routes/aiUsage.ts`, pure `services/aiUsageFeed.ts`, test `test/aiUsageFeed.test.ts`; manifest tool `mis_get_ai_usage`): schema 1 of `heatronics-portal/mcp/ai-usage-feed.md` from the stored `usage/<day>/<id>.json` records (`recordApiUsage`), per IST month newest first, vendor = gemini-* → gemini else claude, purposes = feature, ₹ at `USD_INR` 88. Login only (the MIS has no roles). The MIS makes no Gemini calls any more (`ledgerVision` runs on Claude).


## Design: follow design-system/GUIDE.md
- `design-system/GUIDE.md` (the Heatronics portal guide, v5, 22 Nov 2026) is the rule book for pages, parts and words; where EMBER.md or
  MASTER.md differ, GUIDE.md wins. Tokens: `client/src/index.css` + `client/tailwind.config.js` (8 text sizes `text-xs|label|sm|base|lg|2xl|3xl|5xl`
  = 12/13/14/16/18/24/28/44; z levels `z-sticky|shell|scrim|drawer|modal|pop|toast` = 40/50/80/90/100/110/130; ONE `shadow-pop`, cards flat;
  `max-w-page` 1440; motion `settle`; old blue / violet / indigo names render grey, orange renders amber).
- Kit (`client/src/components/ui/index.ts`, guide names): `Button` / `buttonClass` (Button.tsx; `BTN` / `BTN_PRIMARY` are its looks), `Modal`,
  `Drawer`, `Popover` (`kind="menu"` = Menu) in overlays.tsx on `components/shell/useOverlay.ts` (stack, Esc, focus trap + return, scroll lock,
  phone bottom sheet), `confirmDialog` / `askText` / `toast` (feedback.tsx, `<FeedbackHost />` in App.tsx; never window.alert / confirm /
  prompt), `ViewSwitch` (= SegmentedControl, white thumb), `Tabs` (= PageTabs), `Pill` / `Count` (= StatusPill / CountPill; `dot` shows the sign
  ✓ ! × •), `NumberTile` (= KpiTile; no value = "Not read"), `DataTable`, `SourceChip`, `Empty`, `ErrorBox`, `Skeleton` / `Loading`. The AI
  assistant = `components/chat/ChatPanel.tsx` (FloatingChat, SopChat wrap it). Icons: Lucide only.
- `server/test/designGuide.test.ts` (in `npm test`) fails on raw hex / rgb in components, `text-[Npx]`, z-index off the scale, `uppercase`,
  old colour names, browser dialogs, `fixed inset-0` outside the kit, and contractions / em dashes / "please" / "successfully" / "e.g." in UI
  text. Old lines sit in `server/test/design-allowlist.json` (counts may only go down).

## Design & menu
- Heatronics "Ember" design system (spec `design-system/EMBER.md`, MIS rules `design-system/heatronics-mis/MASTER.md`; tokens in
  `client/src/index.css`, Tailwind names map onto them: slate/gray = Ember neutrals, white = surface, brand / accent / indigo = the
  heat ramp, `bg-cta text-on-cta` = the one primary action, `chart-*` / `CHART` = obsidian + grey + one heat; DM Sans).
  No indigo, no gradients, no raw hex in components, scrims `bg-scrim/x`.
- **Themes** (EMBER.md "Themes", 11 Nov 2026): Ember (default: obsidian sidebar, light pages, ignores system dark) · Light (white
  sidebar) · Dark. Picker = segmented "Theme" control in the sidebar footer (always visible; icons on the collapsed rail; in the phone
  drawer). `localStorage htx.theme.mis` (old `mis.theme` dark → dark, else ember); `client/index.html` boot script sets
  `<html data-htx-theme>` + `data-theme` (dark only for Dark) before paint; sidebar colours = `--nav-*` tokens per theme
  (`:root[data-htx-theme="light"]` in `index.css`); print stays light (`prefs.ts applyStoredTheme`).
- Menu = `client/src/nav/config.ts` only (sidebar `components/shell/AppNav.tsx`, ⌘K `CommandPalette`). Adding a page = a route in
  `App.tsx` + a line in nav/config; `server/test/nav.test.ts` checks both.
- **Simplified structure (founder, 11 Nov 2026: "text overload… a page should not be more than 2 scrolls… modals, pills and menus";
  plan `/home/claude/ember/simplify/MIS-PLAN.md`):** **Home = Today** (`HOME`). Sidebar = 4 sections, 14 pages, no Tools section:
  Reporting (Today · Live MIS · AI insights) · Accounts (Tasks · Book voucher · Bulk payments · TDS · GST refund · Cash runway · Tally health ·
  Handbook) · Planning (5-year plan · Round planner · Price floors; Round planner in the menu per founder) · Admin (Setup). Not in the sidebar (palette + a button on the page they belong to):
  Send report (Live MIS header), People and reminders (Tasks gear, Setup header), Data rulebook
  (Live MIS About popover), Amazon to Tranzact. Removed: Month close (old) page (`/reporting/mis/close` → Setup), All tools hub
  (`/tools` → Today), Ask the MIS page (`/reporting/mis/chat` → AI insights, which has the chat). Short addresses: `/live`, `/cash`,
  `/tds`, `/payments`, `/booking`, `/floors`, `/setup`.
- **Page template (every page):** `components/ui/PageHeader` = title · status pill · actions (ONE primary) · About "i" popover (owner,
  how often, what to do from `PAGE_OWNER`, optional `help` = "How this works", Pin to sidebar) → ONE sentence (≤ 25 words) → optional
  underline `tabs`. No breadcrumbs (only for palette-only pages), no icon tile, no owner line on the page. Body = `PageBody` (max-w-page = 1440,
  same gutters). Shared pieces `components/ui/states.tsx`: `Loading`, `ErrorBox` (with Try again), `Empty`, `Panel` (the one titled card),
  `InfoTip` (a note behind an "i"; `text` gives it visible words), `ShowAll` (first rows + modal), `StepNo`, `BTN` / `BTN_PRIMARY`.
  KPI band = `KpiTile` (4–6 tiles, visible without scroll; the plan's `Stat` wraps it). `PageHeader` ends with ONE 16 px gap (with or without tabs):
  bodies never add their own top padding. Secondary header buttons go in `HeaderMore` (inline from `sm`, a "…" menu on phones); the About "i"
  sits next to the title on phones. `Popover` renders in a portal with fixed coordinates (flips up, stays in the window, Esc closes only
  the popover), so drawers and scroll areas never clip an InfoTip. `SectionCard` = the `Panel` look; its `description` is an InfoTip. Budget: ≤ 2 screens at 1440 × 900 in the default state (measured: every
  page ≤ 1,670 px); detail goes into Modal / Drawer / Popover (`components/ui/overlays`), a tab, or a `Views` switch.
- **Shared UI parts (UI pass, 22 Nov 2026; plan artifact "MIS UI plan"):** ONE count of open work `data/issues/useWorkCount.ts`
  (Fix items server + Live MIS, still open + tasks late + due today, every person; urgent = high Fix + late) read by the sidebar badge
  (`useIssueCount`), Today (line, To fix / Tasks late tiles, list count) and Tasks; Live MIS items persist 24 h in localStorage
  `mis:deckItems`; a Done fires `mis:issues` / `mis:work`. ₹ and dates on pages = `utils/money.ts` (`inrShort`, `inrFull`, `dayLabel`; export
  builders keep their own). Pills = `components/ui/StatusPill.tsx` (`StatusPill`, `CountPill`) + `pill.ts` (`PILL_TONE`, `pillClass` for a pill
  that is a button / popover trigger); no hand-made `rounded-full bg-*-50` pills. To-do rows = `ItemRow` (+ `itemText.ts firstStep`: a Fix how-to
  shows step 1 only). Plain number tables = `DataTable` (sticky head, right numbers, phone cards, total row). Overview tiles open their page
  (`KpiTile href`). Tally age = ONE server time `connectors/tally/freshness.ts tallyReachedAt` (newest of the P&L poll, masters, Day Books),
  said with `ageWords` = the client's `ago()` (test `server/test/tallyFreshness.test.ts`); pages show it with `FreshnessPill`.
  Data rulebook = P&L lines + Sheets only; each source's files and rules sit in its Setup drawer (`components/ingest/SourceRules.tsx`).
  5-year plan = 5 header tabs (Overview incl. Business plan parts · Revenue incl. Roll-out / D2C customers / Seasons · Costs and P&L incl.
  Capacity / Monthly P&L · Cash and funding · Plan vs actual), one row of parts each (`components/planning/outputs/parts.ts`, views take `part`).
  Tally health Chart of accounts = ONE tree; opens on "Hanging N" with Move to + why behind an "i". Round planner embed restyled to Ember
  (pass 3 CSS block at the end of `public/embed/round-planner.html`; maths untouched).
- **Writing = ASD-STE100:** one instruction per sentence, steps ≤ 20 words, active voice, digits, no idioms, no em dashes in UI text,
  one word per idea: Setup (not Connectors), Pull (API) vs Upload (file), Report (not slot), Lock (a month), Fix (a problem) vs Task
  (work with a due date), Not connected, No data, Refresh, Download. Notes under charts / tables are `Note` popovers
  (`components/liveMis/shared.tsx`), never paragraphs.
- **Live MIS layout:** header pill "Locked to <month> · N ready" (popover = the old completeness banner), tabs in the header, one row
  of period filters, Download menu (Excel / PDF), Send report. A stack of charts = ONE card with pills (`Views` wrapping the old
  `Fold`s; `tab` = pill label; choice remembered in `livemis:views:<id>`). Month lock bar = one row: status pill, "Check with Tally"
  (modal with the tie table), "Cost basis" note, `Lock <month>`; a lock with open items asks for the reason in a modal.
- **Tasks:** shared header (pill "N with no owner"), Fix rows are one line (select a row for detail; Open · Done · 7 days), the Fix
  list shows 12 then "Show all". People and reminders = header tabs (People · Roles · Reminder email · Heads · Email templates; old
  `#roles` / `#emails` / `#heads` links select the tab).
- **Setup:** two panels (Reports by month · Pull the reports for 1 month) then ONE list of sources grouped by type (row: name, reports,
  API / Claude task / Manual upload pill, status pill, Open / Connect / Upload → the same drawer). The password-store notice is a pill
  with a popover. `IngestWorkspace` component removed (only the two panels remain in that file).
- **5-year plan:** views are header tabs; Setup (the 11 sections, unchanged) opens in a right drawer (`SetupPanel embedded`); scenario
  select + Save in the header, the rest (Compare with, Save as new, Undo, Download Excel, Round planner, Delete) in the "…" menu.
  Round planner's embedded page scrolls inside its frame (page = 1 screen).
- **Bundle:** (loading pass 11 Nov 2026: `vite.config.ts` gives Rollup's CommonJS helpers their own `cjs-helpers` chunk — they sat
  inside `xlsx-style-codepages`, so every page downloaded 433 kB; `FloatingChat` imports the deck + context on first open;
  `pages/work/lazyParts.tsx` loads TaskPanel / TaskEditor (handbook, TDS parts, Excel writer) when a row or the Add task modal opens;
  `handbookAnchors` split out of `taskModel`. Today 1,240 → 322 kB of JS, Tasks 1,784 → 613, Live MIS 1,430 → 743. `xlsx` loads on demand everywhere
  (`utils/xlsxLazy.ts`); Tasks, Setup and the 5-year plan do not load the `liveDeck` chunk at open (25 Nov 2026).)
  Every page is `lazyPage(() => import(...), 'Name')` in `App.tsx` (own chunk; `<Suspense>` around the `<Outlet />` in
  `MainLayout`; a missing chunk after a deploy reloads once). Keep `xlsx-js-style` / `jspdf` out of page chunks: import the
  builders (`liveMisExport`, `liveMisPdf`, `misFormatExport`, `planningExport`, `priceFloorsExport`) with `await import()` on
  click; the Live MIS page reads options / the MIS-format source from `utils/liveMisSource.ts`. `/assets/*` is served
  `immutable, max-age=1y`, `index.html` `no-cache` (`server/src/index.ts`). Every response over 1 KB goes out gzipped (`compression` in `server/src/app.ts`, test
  `server/test/compression.test.ts`): before 25 Nov 2026 nothing was compressed (Live MIS = 1.2 MB raw JSON + 0.7 MB raw JS).

## Live connectors & shared secrets
- `server/src/connectors/sharedSecrets.ts`: connectors fill blank fields from the SAME Secret Manager entries Ops uses
  (project gen-lang-client-0101319357, read with the Cloud Run identity, 5-min cache): Amazon `spapi-lwa-client-id|secret`,
  `spapi-refresh-token-in`; Amazon Ads `adsapi-lwa-client-id|secret`, `adsapi-refresh-token-in`; Google Ads `google-ads-*`
  (customer default 4927002413); Meta `meta-access-token`, `meta-ad-account-id`; Flipkart `flipkart-app-id|secret`;
  Shiprocket `shiprocket-email|password` (**shared only**: `SHARED_ONLY` in sharedSecrets.ts, a value saved on the Connectors page is ignored and a save is refused;  a refused login pauses Shiprocket logins with that password for 6 h (`shiprocketLoginGuard.ts`, same file in Ops, MIS, Warranty, Packing Hub; a new secret value is tried at once): Shiprocket locks the account after a few refused logins, which happened daily from 12 Nov 2026. Never log a Shiprocket request (body = password).); Easebuzz `easebuzz-merchant-key|salt|merchant-email` (optional); Delhivery `delhivery-api-token` +
  `warranty-feed-token` (optional; = the Warranty Manager's DELHIVERY_API_TOKEN / FEED_TOKEN). Precedence: saved on the Connectors page < shared < `CONNECTOR_<ID>_<FIELD>` env (shared wins so a stale saved token never masks it).
  Never put values in code — this repo is public.
- Amazon Ads (`sources/amazonAds.ts`) and Flipkart (`sources/flipkart.ts`) are ports of Ops' clients and are READ ONLY
  (a guard runs before every request). Amazon Ads reports are async: a pull waits ≤ `AMAZON_ADS_WAIT_MS` (12 s), only asks for days
  Amazon keeps (SP 94 d, SB/SD 59 d) and finishes the rest in the background. Flipkart waits ≤ `FLIPKART_PULL_MS` (20 s),
  newest windows first. Both feed `/api/connectors/facts`, which the Live MIS page awaits on load — keep them fast. Flipkart has no fees in its API — the settlement upload stays for the close.
- **Flipkart from Ops' stored copy (1 Dec 2026; test `server/test/flipkartOps.test.ts`):** live facts AND the two Flipkart close slots read Ops'
  BigQuery (`sources/opsFlipkart.ts`, SELECT only via `opsBq.ts`): `fk_order_items_latest` (Ops reads the Seller API every 30 min), `fk_ads_product`
  / `fk_ads_campaign` (the Mac Chrome Seller Hub feed, daily) and the monthly Earnings Summary row in `fk_settlement` (`earnings-YYYY-MM`, a
  cross-check only). Pure mapper `slots/map/flipkart.ts`: per order day × seller SKU, cancelled (status or Ops' filter type) left out, RETURNED = no
  sale + ₹300 reverse shipping a return, RTO* = no sale and no fee, RETURN_REQUESTED stays a sale, revenue = gmv = customer paid incl. GST, fees ESTIMATED from the Seller Hub rate card `FK_RATE` (= Ops `lib/pnl/rules.ts`:
  commission 0 % to ₹1,000 an item, 12 % before 14 Nov 2026 then 1 %; fixed fee by slab; fees before GST). Oct 2026 check: estimate ₹7,498 vs
  Earnings Summary ₹7,571 commission + fixed fee. Ads: product rows per SKU spread one fact a day, campaign spend only on days no product report
  covers (facts with no SKU). `sources/flipkart.ts fetchFacts` tries Ops first, the Seller API is the fallback; the Ops path also returns
  the Flipkart Ads facts (source `flipkartads`, 2 Dec 2026), so SKU × channel gets Flipkart ad spend per product without a saved pull (a saved pull /
  upload for the month still wins). The Mac Chrome task posts last week's spend per seller SKU (Ads → campaign → ad group → Listings) to `fk_ads_product`. `flipkart` is in
  `GST_INCLUSIVE_UNSPLIT` (client gstBasis.ts + server ceoSummaryLoad.ts) and the settlement upload sets `gmv`, so Flipkart ex-GST is estimated (5 %)
  and its order total is shown, not judged, in the tie. Marketing by platform: "Flipkart Ads" = max(ads reports, Tally ledgers named for Flipkart
  on S&M). Fix item `unbooked:<month>:<channel>` (client `issues/inbox.ts`): a finished month where a channel's orders are ≥ ₹10,000 ex-GST and
  Tally has ₹0 on its sales ledger (under the 5 % share that blocks the close), only from the first month that channel had sales on its own
  ledger. `opsQuery` refuses an answer that comes in more than one page (callers group in SQL).
  **QA 2 Dec 2026 (test `server/test/flipkartQa.test.ts`):** (1) never use a BigQuery reserved word as an alias (`AS at` made
  every Ops Flipkart order read fail, so live facts fell back to the Seller API and the settlement slot pull failed; the test scans
  `sources/ops*.ts`). (2) Flipkart Ads on a product with no sales that month = a ₹0-revenue cell carrying the spend; campaign spend
  with no product is spread on the Flipkart cells by revenue; ad facts resolve with the same overrides as `computeSku`. (3) Tally's
  P&L prints a sales sub-group as one line: `pnl.ts splitChannelLedgers` (called by the poll, `snapshots.ts withChannelSplit`) moves
  a ledger named for another channel ("GST Sales (Flipkart)" inside "Ecommerce Sales") to that channel's line ("Flipkart Sales")
  from the stored Day Books; totals unchanged. (4) Flipkart SKU "Grey Single Digital" → FG-0012.
- **One SKU × channel basis (1 Dec 2026 audit; test `server/test/skuChannelAudit.test.ts`):** the matrix, the SKU × Channel and Channel × SKU
  slices, the SKU P&L and the "SKU Cells" Excel sheet all read the SAME footed cells (`footCellsToChannels`): a channel's slice = its Channel
  P&L to CM2, a product's slice = its matrix row, the slice pickers (`sliceOptions` on footed cells) offer channels with booked sales but no SKU
  data and the "Not mapped (books vs SKU data)" row. In a whole-company slice of footed cells (`slicePnl`) the Tally total splits COGM like the
  cells (BOM material vs the rest), so "Recon → Tally" stays about 0. Top-line months (not costed to CM2) are footed on revenue only
  (`footChannelRevenue`), so a quarter's Revenue matches the books. Units are never footed. Only the Channels tab's Bottom-up view keeps raw
  connector cells plus its Recon column.
- **Ledger groups (1 Dec 2026, `pickNodes`):** a group skipped because some children map to other lines gives its line to the children that
  have none, so a new sibling ledger (e.g. a new Flipkart fee next to "Flipkart Ad Services Fee") never drops out of the cascade.
- API versions: `GOOGLE_ADS_API_VERSION` (default v25), `META_GRAPH_VERSION` (default v25.0), same env names as Ops.
- `/api/connectors/facts` runs every source in parallel (Live MIS run-rate). The month-end close is fed per slot (below).

## Close slots: automatic vs manual (`server/src/connectors/slots/**`)
- Every close report slot (`client/src/data/ingest/catalog.ts`) has ONE source in `slots/catalog.ts` `SLOT_SOURCES`:
  `api` (the MIS's own connector), `sheet` (Tranzact daily Google Sheet), `claude_task` (a named Claude scheduled task) or
  `upload` (manual, with the one-line reason). Test `server/test/slots.test.ts` fails if a client slot has no entry (adding a
  slot = a catalog line). `GET /api/connectors/slots` → badge + line per slot and `FEED_TASKS` (Connectors page "Month-end
  close: how each report is fed" + "Scheduled feeds"; badge + line + "Pull now" on each close slot).
- **Pull = the upload's output, same commit.** A pull returns either `facts` in the exact shape the slot's upload parser emits
  (pure mappers `slots/map/*`, conventions copied from `uploadParsers.ts`) or sheet `rows` that the browser runs through the SAME
  parser. The browser stages it like a dropped file (checks → review → `POST /api/ingest/commit`, raw file =
  `api-pull-…json` / `sheet-pull-…json`), so `computeClose` never sees a difference. Equivalence tests build the upload sheet from
  the same synthetic data and run the real client parser. Upload stays as the fallback on every slot.
- `POST /api/connectors/slots/:connectorId/:slotId/pull {periodKey, force?}` runs the pull as an in-memory job (`slots/jobs.ts`):
  waits ≤ 25 s (`SLOT_PULL_WAIT_MS`), then `{status: running}` and the browser polls `GET …/pull/:periodKey`; job budget 270 s
  (`SLOT_PULL_BUDGET_MS`), result reused 10 min. Missing creds = `{status: not_connected}` with what to add (not an error).
  Close page "Pull & save all for <month>" pulls every connected automatic slot and saves only clean pulls (no fail / warn).
- **Automatic slots** (all READ ONLY; a guard runs before every request):
  - Amazon · Unified Transaction → SP-API Finances v0 `GET /finances/v0/financialEvents` for the month in 7-day windows, paced
    0.5 rps burst 30, PostedBefore ≥ 3 min ago (`spapiGet`, GET only). Mapper `map/amazonFinances.ts`: Principal / Shipping /
    GiftWrap + promotions = revenue, every item fee = fees, per day × base MSKU; no-SKU ads payments = spend; storage / removals /
    coupons / SAFE-T = channel fees; transfers / loans / TCS / TDS / retrocharges excluded; dated by the posted UTC day (as the
    report). Settlement reports (`GET_V2_SETTLEMENT_REPORT_DATA_FLAT_FILE_V2`) are NOT used (windows straddle months). Unverified
    against a live month: whether the IN report's "selling fees" include GST on fees exactly as the fee events do — reconcile the
    first pulled month with its upload.
  - Amazon Ads · Advertised Product → FIRST Ops' stored copy (`sources/opsAdsStore.ts`: BigQuery dataset `ops`, asia-south1,
    `ads_sp_product` sku / asin / cost per day + `ads_sb_campaign` / `ads_sd_campaign` cost; one SELECT via jobs.query,
    `assertSelectOnly`; Cloud Run identity, scope bigquery.readonly) when every table holds the month's last finished day
    (running month: yesterday). Else reporting v3 `spAdvertisedProduct` (groupBy advertiser, DAILY) + `sbCampaigns` /
    `sdCampaigns` totals (SKU-less channel spend, as the upload) via `pullAdvertisedProduct()` in `sources/amazonAds.ts` (same
    guard: GET or POST /reporting/reports) — a fresh month-long report sat "pending" for hours on 2 Nov 2026; if Amazon is still
    preparing, Ops' partial copy comes back with a warning. Months older than Amazon keeps (SP 94 d, SB/SD 59 d) are refused → upload.
  - Meta · campaign × ad set × product → Graph `GET /act_…/insights` `level=ad&breakdowns=product_id` + `level=account` total;
    residual = total − product rows (spread by revenue, as the upload). `metaInsights()` (GET insights only). The product_id value
    format ("<id>, <name>") is assumed equal to Ads Manager's export — unverified.
  - Google Ads · Campaign report / Shopping products → `googleAds:searchStream` (guarded: never `:mutate`): `campaign`
    cost_micros total, and `shopping_performance_view` cost per `segments.product_item_id` (variant = last `_` part).
  - Shiprocket · Wallet passbook → `api`, COMPUTED from shipment charges: "Computed from shipment charges (freight + COD + RTO),
    not the wallet statement — compare with the passbook once". The wallet statement API (`/account/details/statement`) was
    dropped: live for Oct 2026 it gave one money-in line and 0 debits. `sources/shiprocket.ts computedCharges`: `GET /v1/external/
    orders?page&per_page=100&from&to&sort=ASC&sort_by=id` (Ops' live D2C call; + login POST only, guard: GETs) for orders created
    from 20 days before the month to its end → `map/shiprocket.ts`: per order `awb_data.charges` (Ops' sr_shipments fields):
    freight_charges (else applied_weight_amount / the shipment's freight_charges), cod_charges, charged_weight_amount_rto (else
    rto_charges / applied_weight_amount_rto), booked once per order on its first shipment with an AWB. Dated: freight + COD on the
    AWB assign day (else pickup, else order created; IST), RTO on the RTO initiated day (else AWB day, warned). No AWB / cancelled
    before pickup (status 8 / 16) = no charge. Facts = the passbook parser's (day × channel from the Channel Order Id suffix,
    `fees`). Not in it: weight-dispute debits, refunds / credits, adhoc wallet lines; whether the API amounts include the 18 % GST
    the passbook debits carry is UNVERIFIED. Note: the passbook parser counts debits only (refund credits are skipped as money in).
  - Easebuzz · Settlement / MDR → settlements API from Easebuzz's own PHP kit (easebuzz/paywitheasebuzz-php-lib `payout.php`):
    `POST https://dashboard.easebuzz.in/settlements/v1/retrieve`, JSON `{merchant_key, hash, payout_date: {start_date, end_date}
    (DD-MM-YYYY), merchant_email?}`, hash = SHA-512 `key|start_date|end_date|salt` (email not hashed). Easebuzz answers at most
    20 settlements per call (live: every month came back with exactly 20, the newest) → `payoutsSplit` halves any range that answers
    20 and asks again (down to one day; a full single day = warning), deduped by payout id. Shared
    secrets `easebuzz-merchant-key`, `easebuzz-salt` (+ optional `easebuzz-merchant-email`); missing = "Not connected". Answer
    field names UNVERIFIED (mapper reads several key names).
  - Tranzact · BOM pricing → `api` from the Production portal: `GET https://production.heatronics.in/api/costs?month=` (machine
    endpoint; Bearer = optional shared secret `production-costs-token`; `sources/production.ts`, guard GET /api/costs only; a month
    without costs falls back to Production's newest, warned). `map/costs.ts productionBomCosts`: FG-… items → `bomCosts` rows
    (`fgId`, `bomNumber`, `bomName`, `costPerUnit` = `material` = the BOM at its parts' latest purchase invoices, ex-GST; conversion
    NOT added — Tally holds overheads). The pull returns `bomCosts` (SlotPull), staged like `runBomChecks`. Differs from the upload:
    invoice prices instead of Tranzact default prices.
  - Amazon · Business Report → `api`: ONE SP-API `createReport` GET_SALES_AND_TRAFFIC_REPORT (dateGranularity MONTH,
    asinGranularity CHILD, the month in IST) per month asked; report id held 2 h in memory so a re-pull reuses it; polled every
    15 s; document gunzipped. `assertSpapiPostAllowed`: createReport is the ONLY SP-API POST the MIS makes (test). Rows
    (`map/costs.ts salesTrafficRows`, header the `amazonbiz` reader knows) go through the client's Business Report reader.
  - Delhivery · Wallet report → `api`, COMPUTED freight (Delhivery has no wallet / ledger API): "Computed freight (Delhivery
    tracking + charge calculator), not the wallet ledger — compare with the wallet once". `sources/delhivery.ts`
    `computedFreight`: (1) the month's Delhivery AWBs from the Warranty Manager `GET https://warranty.heatronics.in/api/feeds/
    delhivery-shipments?month=YYYY-MM` (header `x-feed-token`; non-PII rows: awb, direction forward|reverse, createdAt, orderId,
    sheetRow, originPin, destinationPin, paymentMode, declaredWeightG; `feedUrl` overrides the host) → (2) tracking `GET
    track.delhivery.com/api/v1/packages/json/?waybill=a,b,…&token=` (≤ 50 per call — batch size unverified; same call the
    Warranty Manager makes live) → whitelisted `trackSummary` (status, charged weight, picked up, consignee PIN only) → (3)
    charge calculator `GET /api/kinko/v1/invoice/charges/.json?md=S|E&ss=Delivered|RTO|DTO&d_pin&o_pin&cgm&pt=Pre-paid`
    (header `Authorization: Token`; params from public client libraries, Delhivery's docs are behind a login: UNVERIFIED),
    `total_amount` (GST incl.) else `gross_amount`, one call per distinct query (lane × weight × status × mode).
    Paced per pull (`dlClient`): tracking 2/s, calculator 1 per 2 s, each doubling its gap after a 429; a 429 waits Retry-After or
    the body's "available in N seconds" and retries ≤ 4 times. Budget (SLOT_PULL_BUDGET_MS, 3 s reserve) runs out → priced AWBs
    kept, the AWBs left booked at the same-direction average of the priced ones (warning "… left unpriced … ESTIMATE"); tests
    inject fetch + a fake clock. Rules (`map/delhivery.ts
    chargePlan`): cancelled / not picked up = no freight; forward RTO → ss=RTO, else Delivered (in transit = estimate, warned);
    reverse pickup → ss=DTO (customer pin → return warehouse pin); weight = charged weight, else product weight, else 500 g.
    Facts = the wallet parser's (`parseDelhivery`): source `delhivery`, D2C, net ₹ per IST day of the label's creation, in
    `fees`. Guard `assertDelhiveryReadOnly`: GET only, to exactly those two Delhivery paths + the feed path (create / edit /
    cancel / pickup / waybill refused, test). Missing token = "Not connected — create secret delhivery-api-token". Not in the
    estimate: weight disputes, re-attempts, adhoc wallet debits / credits; AWBs the warranty sheet no longer holds (a regenerated
    label replaces the old AWB). Reconcile the first month with the wallet upload.
  - Tranzact · Sales Invoice Register (GT / B2B) → `sheet`: Google Sheets v4 `spreadsheets.values.get` (GET only,
    `sources/sheets.ts`) of sheet `1Ze3E5WLTMUaVkTOvtOsbuh0caj4IT6-Eze8nsAB1gPQ` (Drive folder "Tranzact feed", shared as Viewer
    with 559416687588-compute@developer.gserviceaccount.com), token from the metadata server with scope spreadsheets.readonly (no
    secret; needs the Sheets API enabled). `map/feeds.ts tranzactSheetForMonth`: header found like the parser, rows filtered to the
    month, Document Date written ISO (day-first for DD-MM-YYYY), then the client's `parseTranzactSales`. Empty sheet = "No data in
    the sheet yet" (fail check, upload fallback). Product Price & Inventory / Purchase Invoice Register ids are in `TRANZACT_SHEETS`
    (not read yet).
- **Tranzact register rules (10 Nov 2026, round 9 A9-1/3/4/6/7, B5; test `server/test/tranzactParser.test.ts`):** the upload parser
    (`parseTranzactSales`) and the sheet pull (`tranzactSheetForMonth`) skip **cancelled** lines (Document Status "Cancelled", or a
    Cancelled column 1 / Yes; same aliases as Ops) and say "N cancelled line(s) ₹X skipped" in the trace; no status column = a trace
    note. Non-FG items (SFG / RM / spares / accessories) with a value COUNT for the channel as unmapped products (they show in Product
    gaps); charge lines are dropped, ₹ traced (`TRANZACT_CHARGE_LINE`, same pattern in the sheet pull, test-checked): freight, transport,
    cartage, courier, insurance, forwarding, round-off always; service / delivery / loading / installation / labour / packing /
    packaging / shipping / handling ONLY with "charge(s)" ("Service kit", "Delivery bag", "Loading tray" stay products); **tooling /
    development charges / mould (whole word, not "Moulded") / NRE lines = B2B channel revenue with NO product and no units** (sku-less fact). "FG 0006" = FG-0006. Totals rows ("3 (530)") are
    skipped. Text dates are day-first (`toISODate`: ISO, then dd/mm/yyyy built with Date.UTC; free text read on the local day); undated
    lines are counted with ₹. "(5,000)" = −5,000 in the Tranzact reader only (`numSigned`; other parsers keep `num`). Server `isoDay` also reads YYYY/MM/DD. The Amazon-customer transfer rule applies only to rows with no known series (a GTD /
    OEM invoice to Amazon stays that series' sale, as Tally books it). Tranzact's per-series Tally ledgers are in the seed map: GT -
    Dealer / Retailer / CNF Sales, Physio Channel Sales, MT Sales, B2C Offline Sales → `rev_gt`; **Internal Transfer Sales → `rev_str`**
    (stock transfer, never revenue; mirrored in `ceoSummaryV2.ts SEED_CHANNEL`).
    **GT definition (MIS):** GT = Tranzact series GTD + GTR + GTC + PHY + MT + B2C (`client/src/data/tranzact/rules.ts`), which ties to
    Tally Offline Sales. Ops' `/gt` page uses GTD + GTR + CNF + PHY (no MT / B2C; "CNF" is not a Tranzact prefix, C&F is GTC), so the
    two portals can show different GT sales — not changed here (Ops-side fix: CNF → GTC, decide MT / B2C).
- **Claude task (indirect):** the BOM costs Production serves come from the "Portal feeds: Mac Chrome" Claude task (its Tranzact part runs on the 18th).
  - Tally · P&L → `api`, READ ONLY, from STORED snapshots (Tally answers only while TallyPrime is open on Thakur Hardsoft's cloud
    with the company loaded). `.github/workflows/tally-poll.yml` POSTs `/api/tally/poll` (open path, status only) every 30 min Mon–Sat;
    **WHOLE-FY RULE (founder, 22 Nov 2026): every Tally pull re-reads the financial year from 1 April to this month, stored months
    included (back-dated / edited entries); a fresh answer replaces the stored month, an empty answer never does.**
    `tally/snapshots.ts scheduledDue`: any day Mon–Sat 10:00–19:00 IST, ≥ 20 min apart; while a Day Books FY pass runs every check
    continues it, after a finished pass the next starts 2 h later (`PASS_GAP_MS`). Each poll stores the P&L + TB of EVERY FY month
    (`monthsToPull` = `fyMonthsTo`, April → this month, oldest first; ≈ 3 s a month live) as
    `tally/pnl-<YYYY-MM>` (+ `tally/state`, `tally/raw-last`). Request = Tally's "Profit and Loss" report exploded
    (`tally/pnl.ts`); every request passes `assertTallyReadOnly` (Export only). Real answer shape (checked on July 2026): group =
    DSPACCNAME + PLAMT/BSMAINAMT, line = DSPACCNAME + PLAMT/PLSUBAMT, ledger = BSNAME + BSAMT/BSSUBAMT; amounts carry the group's
    sign (shown = value × sign of group; contras negative); no Nett Profit row → Σ group totals; Purchase Accounts collapsed → split
    into Stock Transfer (= Stock Transfers sale) + Raw Material Purchases like the Excel reader. The slot reads the snapshot (a forced
    poll if none), warns when the copy was taken < 5 days after month end. Host / port / company on the Connectors → Tally card (never
    in the repo). `POST /api/tally/pull` = signed-in Pull now. **Slot pulls re-read Tally (22 Nov 2026):** a stored copy that is not
    final (`isFinalCopy`: taken < 5 days after month end, or none) is pulled again for that month (P&L + TB, `pullStatements`); Tally
    closed = the stored copy + a warning. Before, a stored copy was always returned, so the 2 Nov copies of Sep / Oct never changed.
  - Tally · Trial Balance → `api`, stored by the SAME poll after each month's P&L (`tally/tb.ts`: "Trial Balance" exploded,
    closing DSPCLDRAMTA / DSPCLCRAMTA per DSPACCNAME, checked live 2 Nov 2026; exploded ledgers come UNWRAPPED after their group, so the poll asks twice — EXPLODEFLAG No = group names + totals, Yes = groups + ledgers, a name in the groups set = group;
    Dr ≠ Cr or no rows = warning) as `tally/tb-<YYYY-MM>` (+ `tally/tb-raw-last`). A TB that doesn't
    tie shows as a warning (the live Oct 2026 one didn't). A TB failure never undoes the P&L copy. The pull returns
    `trialBalance` (staged + committed as a record; `liveDeck` ignores any ledgerRows on the trial-balance slot, screenshot
    included, so a TB never enters the P&L cascade).
  - Shopify · Sales by variant → `api`: the connector's own `fetchFacts` (orders by day × variant, read only) for the month,
    committed so the close is frozen (an upload / pull for source+month wins over the live facts in `buildLiveDeck`).
- **Day Books FY sweep (22 Nov 2026, `bookStore.ts pullBooksSweep` / `sweepOrder` / `advanceSweep`, store `tally/books-sweep`, tests
  `tallyBooks.test.ts` + `tallyStatementsPull.test.ts`):** one Day Book request per day (5–11 s live), so a FY (~240 days) = 20–45 min of
  Tally time = several runs. ONE pass shared by the poll (books in what is left of 230 s) and "Pull Tally now" (82 s): April → this month in order, a cut month
  resumes from `tally/books-partial-<m>`, a finished month replaces `tally/books-<m>` (emptied-day / empty-month guards unchanged), after
  the last month the next pass starts at April. A month with no new day read for `SWEEP_MAX_TRIES` (4) runs is skipped this pass
  (`sweep.skipped`, stored copy kept). `GET /api/tally/books/status` returns `sweep`. `booksToPull` is gone. The TDS sync runs its OWN whole-FY
  pass (`supplierInvoices.passMonths`, this month first, #447); both passes write the same `tally/books-*` store, so a month either one
  reads counts as fresh for the other (the poll's sweep may re-read a month the TDS sync just read: extra Tally time, no harm).
- **Tally books (Tally health page `/tally`, READ ONLY):** `connectors/tally/books.ts` (pure: Day Book + "List of Accounts"
  Ledgers / Groups / Stock Items envelopes — Export Data only, `assertTallyReadOnly`; tolerant parsers; `tallyHealth` rules with
  "how to fix in TallyPrime"; voucher search) + `bookStore.ts` (`tally/masters`, `tally/books-<YYYY-MM>`, `tally/books-state`,
  `tally/raw-books` sample). The scheduled poll refreshes them after the P&L (masters daily, Day Books ≤ 6 h old for this + last
  month, then backfill to 12 months) within ~4 min; "Pull Tally now" on the page forces it. Routes `/api/tally/books/*` incl.
  `ask` (Claude grounded in health + matching vouchers + ledger list + Hargun's booking pattern). The XML shape of the Day Book /
  masters answers is UNVERIFIED until the first live pull — check `tally/raw-books`.
- **Live Balance Sheet + Cash Flow** (Live MIS tabs, READ ONLY): the poll also back-fills a Trial Balance for up to 3 of
  the last 13 months per run (`state.tbMonths`). **Statements pull (22 Nov 2026, test `server/test/tallyStatementsPull.test.ts`):**
  `POST /api/tally/statements/pull {months?}` (signed in) = `snapshots.ts pullStatements`: P&L + TB per month in the order given, default
  `statementMonthsDue` (the whole FY April → this month every time, then months before April in the last 13 that are missing or not
  final, newest first), no P&L copy needed first; Setup slot pulls of Tally P&L / TB re-read the whole FY (a FY read < 2 min old is
  reused); stops between months (45 s left), the rest = `remaining`. Runs as ONE in-memory job (`tally/statementsJob.ts`: waits 25 s, then
  `{status: running}`, `GET` polls; budget 240 s). `withTallyLock` = one Tally request stream per instance (poll, Pull now, statements
  pull, slot refresh; Silver is single-user; the books pull is NOT in the lock). The TB-basis reset now runs only after Tally answers (a
  failed poll used to empty `tbMonths`). `GET /api/tally/statements` adds per month `tbAsOf` / `pnlAsOf` / `final`, and `lastTryAt`,
  `lastError`, `reachedAt`, `due`, `pulling`. Note: Tally health "Pull Tally now" pulls the books only (masters + Day Books), not P&L / TB. **Statements status row (PR 2, 22 Nov
  2026, `StatementsTabs.tsx StatementsStatus`, store `useStatements.ts`, test `server/test/statementsStatus.test.ts`):** one row above the
  Balance sheet / Cash flow sections: "As of <newest month end with a TB>" (running month = today, "month so far"), "Tally last synced
  <reachedAt>", Tally `FreshnessPill`, pills "Tally offline: stored copy" (`tallyOffline`) and "Last month not final", and the
  "Pull from Tally" button (`pullFromTally`: POST then polls GET every 5 s, up to 6 min; toast `pullMessage`). One page-wide store, so
  both sections and the row share the copy and the pull. Offline = the statements still show from the last stored TBs. `GET /api/tally/statements` = stored TBs + each month's P&L copy (closing stock,
  depreciation, Nett Profit); pure builder `client/src/data/statements/statements.ts` (BS from Tally's primary groups + closing
  stock + FY profit to date; indirect cash flow from consecutive BSs, sections sum to Δ cash & bank; `misCashRows` fills the MIS
  Sheet cash rows). Tests `server/test/statements.test.ts`. The TB is asked from 1 April (`tbEnvelope`, snapshot `basis:
  'fy-to-date'`; a state with another `tbBasis` empties `tbMonths` so every TB is re-pulled) so P&L groups are FY-to-date; any
  stock the TB carries as an asset (Tally's opening stock) is swapped for the P&L copy's closing stock; `parents` (Tally masters)
  nest sub-group ledgers so nothing counts twice; April's carry-forward into P&L A/c is netted, other P&L A/c moves = "Prior-period
  entries"; "Unexplained" ≥ ₹10,000 and monthly profit ≠ the P&L copy's Nett Profit are warned. UNVERIFIED until a live pull: what
  the FY-start TB shows for stock (Opening Stock row vs Stock-in-Hand) and whether Detailed lists sub-groups and their ledgers.
- **Exports + ledger rules + product gaps (3 Nov 2026):**
  - Live MIS Excel / PDF now include Balance Sheet, Cash Flow (last 12 months, from `useStatements`) and MIS Sheet (company, cash rows via
    `misSourceWithCash`; the MIS Sheet tab download uses it too). `buildLiveWorkbook(deck, o, statements?)`, `buildLivePdf(deck, o, statements?)`;
    no stored Trial Balance = a sheet that says so.
  - **Ledger name rules** `client/src/data/monthClose/ledgerRules.ts` (pure): after the seed map, `lookupLedger` tries an editable rule table
    (Blinkit/Zepto/Instamart sales → `rev_blinkit`, Flipkart sales → `rev_flipkart`, brand agencies/shoots/influencers → `pf_platform`,
    bankers/valuation/allotment/business development → `nl_fundraising`). Stored in objectStore `tally/ledger-rules` (`GET/PUT /api/tally/ledger-rules`,
    which also returns ledger masters, newest P&L rows and expense-ledger voucher narrations); loaded by `loadLiveDeck`. Tally health page → "Ledger rules":
    matched per line, unmatched sales ledgers, brand/fundraising candidates, narration hits (listed only, a ledger is never split by narration), one click
    adds an exact-name rule. A combined "Ecommerce Sales" is never split.
  - **Product gaps** `productSuggest.ts`: unmapped rows (B2B Tranzact items, Meta ids) and no-BOM products (`MISSING_BOM_FGS`) get name-similarity suggestions;
    `deck.productGaps` → `ProductGapsPanel` on Live MIS; a click stores the confirmation (`mis/product-map`, `/api/mis/product-map`: `sku` overrides + `bomProxy`).
    A product with no BOM is costed from its confirmed proxy, else ESTIMATED from the closest costed product (`costEstimated`, cell flag `costEst`/`noCost`),
    and the month stays "uncosted" until confirmed: never a silent 100% margin.
- **Tasks = the one place for accounts work (founder, 3 Nov 2026; Issues + Tally health overlapped):** `/tasks` (sidebar Accounts, first;
  badge = open Fix items + tasks late / due today, `data/issues/useIssueCount.ts`). Views To do · **Fix** · Calendar · All tasks; To do opens with
  the worst open Fix items (`FixPreview`), `?view=fix` = the full list (`components/issues/IssuesInbox.tsx`, one load per page `useInbox`).
  `/reporting/mis/issues` redirects there. Fix items: server `services/issuesInbox.ts serverItems` (Tally health checks, hanging ledgers per
  kind, TB that doesn't tie, Tally not reached, `MANUAL_SLOTS` missing for last month, the anomaly scan grouped per check, future months
  skipped) → `GET /api/issues/inbox` / `count`; browser `data/issues/inbox.ts deckItems` (tie breach, ready to lock, BOM from another month,
  unmapped / no-BOM products). Shared state `issues/state` (`POST /api/issues/state`): Done holds until the item's `sig` changes.
  Tally health keeps only tools (Chart of accounts default, Ask, Ledgers, Vouchers, Ledger rules) + a line pointing to Tasks → Fix.
  **Calendar v2** (`closeCalendar.ts`, `CALENDAR_VERSION` 3 since TDS planning): `cal-m10-mis` = the five no-API uploads + lock (checklist); new
  `cal-m02-stock` "Closing stock into Tally" with `live: 'amazon-stock'` → `AmazonStockPanel` on the task: `GET /api/stock/amazon?month=`
  (`routes/stock.ts`: Ops `amz_ledger_daily_fc_latest` balances for both month ends via `sources/opsBq.ts opsQuery` + Production costs
  incl. `conversion`) → pure `client/src/data/stock/amazonStock.ts buildValuation` (per FG via `skuToFgMapping`, sellable + unsellable +
  FC-to-FC transit, value = units × (material + conversion), nearest earlier day warned, unmapped SKUs unvalued) + Excel. Brand account
  only (Supernode's stock is theirs). Test `server/test/amazonStock.test.ts`. **Setup = ONE list** (founder, 3 Nov 2026: "three classifications per connector, no duplicates"): every connector card tagged
  Connected (API) / Automated (Claude) / Manual upload (`feedOf` in `ConnectorsPage.tsx`: any `upload` slot → manual, else any `claude_task` /
  `claudeTask` → Claude, else API), filter chips by tag, the card's drawer holds its upload steppers (manual first, automatic as fallback) +
  credentials; "Where we are" + "Pull & save all" on top. No Uploads tab: `?view=uploads#<connector>` and `/reporting/mis/ingest` still open
  that connector's drawer; Round planner under Planning; Data rulebook palette-only. Sidebar: one scrolling list, current page in view.
- **Chart of accounts** (Tally health → Chart of accounts, `GET /api/tally/books/chart`, pure `connectors/tally/chart.ts`, READ ONLY): groups →
  sub-groups → ledgers tree with closings from the newest stored TB; hanging ledgers = on a parent group with sub-groups (not Sundry Debtors /
  Creditors / Duties & Taxes / banks), in a carry-over / old group (Busy Carryover, "- Busy"), no group, or in another channel's group; each with a
  suggested existing group (`MOVE_RULES` by name, else the sub-group of look-alike ledgers; never across the books). Handbook c2 lists the sub-groups
  and the moves found on 3 Nov 2026. Tests `server/test/chart.test.ts`, `issuesInbox*.test.ts`.
- **Amazon price floors, live (`/tools/price-floors`, 3 Nov 2026):** fees, prices, units and returns come from Ops' stored Amazon data, not
  the Seller Central upload. `services/priceFloorsLive.ts`: 4 SELECTs on Ops BigQuery via the shared `opsQuery` (`sources/opsAdsStore.ts`,
  `assertSelectOnly`): `amz_fin_events` (kind order / refund, aggregated per order item then per seller SKU), `amz_orders_items_latest`
  (SKU → ASIN), `ads_sp_product` (spend per ASIN), storage fees → pure `mapFloorRows` = the fee report's `ParsedSkuRow` shape per ASIN over
  the last 30 full IST days: sales / ASP incl. GST (Principal + Tax), FBA / closing per unit charged, refund admin (RefundCommission) per
  refund item, referral % = Commission ÷ GST-incl price of the items that paid it (only when ≥ 80 % of units did), fees incl. their GST
  (itemised `fee_gst` ratio, else + 18 %, noted). `GET /api/price-floors/live` (cached 6 h in `price-floors-live`, `?force=1`; a failure
  keeps the last good copy). The page merges it with the same `mergeReport` as an upload (once per new report id, then saves the
  settings); the upload stays behind "Upload a fee report instead". Inbound placement / transport stay settings (account-level fees).
  UNVERIFIED until the first live run: Amazon IN fee type names (FBA / closing regexes) and whether fee GST is itemised. Tests
  `server/test/priceFloorsLive.test.ts`.
  **v2 (9 Nov 2026, `client/src/utils/priceFloors.ts`, tests `server/test/priceFloorsV2.test.ts`):** `solve()` now = `setup()` + `gstAt()` +
  `linesAt()` (same maths; `marginAt(price)` = the lines at any price). (1) **₹1,000 band** `bandAdvice()`: margin ₹ at ₹999 (no referral, low
  closing) and `deadTo` = lowest whole ₹ ≥ the band earning at least that (bisection, ≤ 5× band); `priceAtBelow` = target floor ≤ ₹999 AND today's
  ASP sits in ₹1,000…deadTo−1 → Action "Price at ₹999" (page + PDF); every SKU detail / PDF waterfall shows `bandLine()` ("Band: ₹999 keeps ₹X;
  avoid ₹1,000–₹Y"). An ASP below ₹999 keeps the normal Raise / OK action. (2) **FBM**: `withSpecs` copies `route` + `chargeKg` from Production's
  specs (FBM SKUs get no FBA storage / freight and are left out of the storage-volume average); `asCharged()` swaps an FBM SKU's FBA fee for the
  courier `fbmCourier` = max(`fbmMin` 70, `fbmPerKg` 45 × chargeKg), incl. GST, inbound and storage 0, closing fee as today (Easy Ship /
  self-ship); waterfall row "Amazon fees + courier (FBM)", detail "Courier per order (FBM, X kg…)". (3) `global.unsell` (Settings "Share of
  returns that can't be resold, %", default 0) = `unsellOf()`, used by the table, SKU detail, "Selling below target" and the PDF, named in the
  table caption and `assumptionsLine`. (4) **1P**: `global.ownPays3p` (Settings checkbox "Own-brand sales pay 3P margin", default on = old
  behaviour) and per-SKU `firstParty` ("Sold by us (1P)"; null = follow the default) → `resellerOf()` 0, reseller row hidden for that SKU;
  `routeTag()` = "FBA|FBM · 1P" on rows, titles and the PDF.
- **Bulk payments (ICICI) (`/tools/bulk-payments`, founder 7 Nov 2026): FILES ONLY — no bank API, never moves money**; the accounts team
  uploads in ICICI CIB (BizPay360) and a second user authorises there. Formats in ONE place `client/src/data/payments/iciciFormats.ts`:
  payee export ("Manage Bene", BIFF8 .xls, sheet CounterPartyListUX3, header row found by text "Bene Name" + "Account Number", junk rows
  / page footers skipped, accounts kept as text; "Not Available" IFSC = ICICI payee) parsed in the browser (`payees.ts parsePayeeRows`,
  `workbook.ts readPayeeWorkbook`); Bulk Payee Registration = Bene_Reg_Format (BNF_NAME, "BENE_ NICK_NAME" with the space, BENE_ACC_NO,
  BENE_IFSC, BENE_EMAIL, BENE_MOBILE; all text cells; nick ≤ 20 UNVERIFIED); **bulk PAYMENT format = PLACEHOLDER `PAYMENT_FORMAT`
  (`verified: false`, ICICI customised bulk columns PYMT_PROD_TYPE_CODE … ADDL_INFO5) — confirm in BizPay360 → File Format Settings
  and run "Validate File for Upload" before "Payment File Upload"**. Mode default (`batch.ts defaultMode`): ICIC IFSC / ICICI Bank → FT,
  ≥ ₹2 lakh → RTGS, else NEFT; only Active payees payable. Storage (ingest objectStore): `payments/payees` (FULL account numbers — needed
  for the files; the signed-in page gets them, the UI shows ••••1234; never log them), `payments/batch-<id>` + `payments/batches-index`
  (records only, no bank status; who = `req.htxUser`, else self-reported, flagged). Routes `server/src/routes/payments.ts`
  (`GET/PUT /api/payments/payees`, `GET/POST /api/payments/batches`, `GET /api/payments/batches/:id`). Debit account in localStorage
  `mis.payments.debitAccount` only. Tests `server/test/payments.test.ts` (synthetic data; the repo is public — never commit real payees).
- **TDS planning (`/accounts/tds`, sidebar Accounts; founder 9 Nov 2026), READ ONLY from the STORED Tally Day Books:** `GET /api/tds?month=`
  (`routes/tds.ts`, pure `services/tdsFeed.ts`: months FY April → month + 1 / quarter end, only vouchers touching a /TDS/ ledger + their ledger
  masters) → pure engine `client/src/data/tds/tds.ts buildTds` (in the browser): TDS PAYABLE ledgers (not receivable / 194O / TCS / Current
  Assets), section from the ledger name (`sectionOf`: 192, 194A/C/H/Q, 194I(a/b), 194J(a/b), 195, else "Other" = rename the ledger), amount
  paid = the voucher's Dr lines ex-GST / tax / bank, deductee = party (PAN from masters), rate check (194C 1 % / 2 % by PAN 4th letter,
  194J 2 / 10, 194H 2, 194I 2 / 10, 194Q 0.1, no PAN = 20 % 206AA), threshold notes, challans = TDS debits with a bank line booked in the
  NEXT month (assumption), FIFO late-deposit interest 1.5 % / month-or-part, 234E ₹200 / day capped, challan head 0020 company / 0021 other,
  due 7th (March → 30 Apr), quarter 26Q / 24Q / 27Q rows (BSR / serial read from the challan narration "BSR 1234567 Challan 12345").
  Rates / limits = 1961 Act after Finance Act 2025 — UNVERIFIED for FY 2026-27 (Income-tax Act 2025 renumbers sections). Excel layout in ONE
  place `client/src/data/tds/tdsFormats.ts` (Pay this month · Deductee detail · 26Q prep) — **match to Heatronics' existing TDS file when the
  founder sends it**. **Supplier invoices + the accounts team's TDS report (22 Nov 2026, test `server/test/supplierInvoices.test.ts`):**
  pure `services/supplierInvoices.ts` (`invoiceRows` = every live supplier bill of the stored Day Books: Purchase / Purchase-Expense /
  Debit Note, plus Journal / Payment vouchers booking an expense / asset against a party or crediting TDS; `mergeMemory` keeps each bill
  across syncs with firstSeen / lastSeen, a change log and 'removed' when a fresh COMPLETE month no longer has it; `duplicateBills`;
  `syncDue` / `syncMonths`) + `services/tdsSync.ts` (store `tds/invoices-<YYYY-MM>`, `tds/sync-state`; `memoryFor` merges a stored Day
  Book newer than the memory on every read, so Tally health pulls and the P&L poll reach it too). Sync = `bookStore.pullBooks` for the
  months, then merge. **Every sync (hourly and the button) re-reads the WHOLE financial year from 1 April** (founder, 22 Nov 2026: old
  bills get edited or back-dated): `passMonths` = FY months not yet read since `state.passStartedAt`, this month first, then April up; a pass
  spans runs (Tally answers one day per request, 240 s per run, `pullBooks` resumes partial months) and resumes 10 min after a good run
  (`RESUME_MS`), 50 min after a failed one; it is a good sync only when every FY month was read after the pass began (then `lastOkDay`,
  and `finalFor[last month]` when the pass began on / after the 5th). Tally answers only while TallyPrime is open on the host, so a failed
  try retries every 50 min (06:00–23:00 IST) only when Tally is closed (Tally reached in the last hour = go on at the 10 min pace);
  **5 Dec 2026 (founder: "TDS is not live"; last good full pass was 22 Nov):** the scheduler fires every 15 min (was hourly: a pass
  of ~240 Day Book days needed 6–12 hourly runs), `passMonths` reads this month, then last month, then April up; "Tally offline" only when
  the last try failed AND Tally answered nothing in the last hour (`tallyOffline(s, reachedAt)`), else a "The last sync stopped: <error>"
  line; the header pill shows when this month's bills were read. The page shows "Tally offline, showing last synced data as of <date>" + what is waiting
  (`tallyOffline`, `waitingFor`, "full-year re-read: N month(s) left" from `passLeft`); an empty or cut answer never replaces stored books.
  **button** "Sync with Tally" (`POST /api/tds/sync`, waits 25 s then the page polls `GET /api/tds/sync`). Scheduled caller: `POST /api/tds/sync/run` (open path, token
  `mis-auto-pull-token`, counts only), GitHub Actions hourly 06:37–22:37 IST. Page: TDS → TDS bills tab (founder, 5 Dec 2026: only TDS bills; client `data/tds/invoices.ts tdsBills`: a Tranzact TDS journal
  folds into its purchase bill, goods purchases (Purchase-RM / Capital / STR), credit notes without TDS and journals of parties with no
  TDS nature left out; tiles TDS bills · TDS on bills · No TDS booked · Changed; "Booked twice?" skips TDS journal + bill pairs
  (`isTdsJournal`); drawer with the change log), Tally `FreshnessPill` in the header. **Download TDS report** = the accounts team's file layout ("Tds Report
  Oct 2026-27.xlsx", sheet "October-2026"; `tdsFormats.ts tdsReportSheet`): ONE sheet per month named `<Month>-<YYYY>`, title rows
  "HEATRONICS MEDICAL DEVICES (P) LTD" / "Month <Month-YY>", blocks in order 194C job work @1 % (PAN 4th letter P / H, else booked rate
  < 1.5 %) · 194C others @2 % · 194H · 194I rent · 194J professional (+ "OTHER SECTIONS" only when a month has 194Q / 194A / 192 …),
  headers S.NO | PARTY NAME | PAN NO | DATE | BILL NO | AMOUNT | TDS DEDUCT | INTREST 1.5% (spelled as theirs; holds the row's TDS rate
  0.01 / 0.02 / 0.1), AMOUNT = taxable, real date cells dd-mm-yyyy, Total per block, Grand Total, "TDS PAYABLE <Month-YY>" lines
  PROFESSIONAL · RENT · COMMISSION · ADVERTISEMENT · JOB WORK · TOTAL PAYABLE · NET PAYABLE (= total). "Download working file" (Quarter tab) =
  Supplier invoices + the three planning sheets. MCP tool `mis_get_tds_invoices`. **Rules checked against the team's filed Apr–Oct 2026 reports (22 Nov 2026):** TDS = TDS
  PAYABLE ledgers only (not "TDS (Amazon)" / receivables / interest on TDS: an Amazon ads bill carries both); PAN from the master, else
  GSTIN chars 3–12; a Journal with only party + TDS (Tranzact job-work TDS) = amount TDS ÷ rate from the narration ("Document Number:
  090 … TDS: 1.00 %"), bill no. from the narration, matched to its purchase bill (same party + bill no.) for the exact amount; report
  TDS DEDUCT = amount × rate to 2 decimals (`reportTds`; Tally books whole ₹, the team pays these figures), rate snapped to 0.1/1/2/5/10/20 %
  (`reportRate`); ONE 194C ledger holds 1 % and 2 %, so `blockOf`: 194C at 1 %, or 2 % not ads / freight / courier / platform
  (`OTHERS_194C`), = JOB WORK, else OTHERS; 194J keeps 2 % technical bills; rows of a block = headline rate first; platform collection
  ledgers renamed to the legal party (`PARTY_NAMES`). **History tab** (`GET /api/tds/history`, `monthState`: ok / stale = copied before the
  7th of the next month / partial / missing / running; `fyMonths`): per month data state, TDS, compare with the filed report
  (`client/src/data/tds/filedReports.ts` FILED_REPORTS: block totals only, no party rows; `compareFiled` ±₹1 per block), Download per month
  and Download all months (`historySheets`: one sheet per month, a "DATA STALE / NO DATA …" row under the title when not OK). **Filing rule (founder, 22 Nov 2026): a FILED month = the accounts team's report as filed, Tally only checks it; an unfiled month = Tally.**
  History → "Upload filed report": the browser reads their .xlsx (`client/src/data/tds/filed.ts parseFiledWorkbook`: one doc per month from
  the sheet name or title row; their quirks: blank / #REF! S.NO, serial or dd/mm/yyyy dates, extra columns, placeholder rows skipped and
  counted, subtotal / Total rows skipped, the TDS PAYABLE lines kept as filed incl. hand adjustments) → confirm modal → `PUT
  /api/tds/filed/:month` (`services/filedReports.ts sanitizeFiled`, store `tds/filed-<YYYY-MM>`, never the repo; `DELETE` = back to Tally;
  `GET /api/tds/filed?month=`; history months carry `filed`). `matchFiled`: each filed bill takes one Tally bill (PAN or party name +
  bill no. = Tally reference or voucher no., else amount ±₹1; same month first) → deviations per month: moved (Tally month ≠ filed month,
  Tally date shown), not-in-tally, tds-differs (> ₹1), not-filed (Tally bill of a filed month no filing holds), filed-elsewhere (Tally bill of
  an unfiled month already filed: left out of that month's report) + section totals filed vs Tally. Report download (month and all months,
  also the header button) = `historyExportSheets`: per month the report sheet (filed rows + their summary via `buildReportSheet`, or Tally
  rows) + a "Deviations from Tally" table sheet (`deviationsSheet`, styled by `styledTableSheet`); the team's sheet is never changed. History
  columns: Source (Filed / Tally state), TDS (filed = NET PAYABLE), Tally check (deviation count; months without an upload keep the
  `FILED_REPORTS` totals compare); a row opens a drawer with sections + deviations + Remove. Tests `server/test/filedReports.test.ts`.
  **Styling** (founder, 22 Nov 2026: "bold headers and borders, matching Ashi's"): `utils/tdsReportExport.ts` (xlsx-js-style, loaded on
  click) styles every TDS report sheet by `reportRowKinds` (tdsFormats.ts): bold merged title rows, bold block titles, bold boxed header row,
  thin black borders on every block cell, bold Total / Grand Total, boxed summary with bold title and totals; no fills; #,##0.00, rate 0.00,
  dates dd-mm-yyyy. Calendar v3: `cal-m07-tds-pay` (7th, every month but April; `cadence: 'quarterly'` + `months` = those months),
  `cal-m04-tds-march` (30 Apr), both `live: 'tds'` → `pages/work/TdsTaskPanel.tsx`; `cal-q-tds-return` (31 Jan / May / Jul / Oct). Tests
  `server/test/tds.test.ts`.
- **Live MIS = five tabs of expandable sections (founder, 5 Nov 2026: "expandable … declutter … the P&L is the MIS"):** `pages/mis/LiveMisPage.tsx`
  Overview (Headline · Revenue & growth · Run-rate — whole business) · **P&L** (the MIS sheet `LiveMisSheetTab` with Show ₹ Lac | % of net
  revenue and **Basis Actual | Normalised** — ONE basis switch (`LiveView.basis`, default normalised) drives the Margin ladder & cost structure,
  Detailed P&L and By channel sections below it; "Download (this format)" writes what is shown, `MisFormatSource.percent` / `rows`) · Channels
  (Channel mix · SKU × channel) · Products (SKU P&L · Units sold) · Statements (Balance sheet · Cash flow; **same period row as the P&L since PR 3,
  22 Nov 2026**: Monthly / Quarterly / Yearly / Range incl. custom months; pure `data/statements/statementPeriods.ts statementsForCols`
  (test `server/test/statementPeriods.test.ts`): Balance sheet = position at each column's last month end with a TB (later member without a
  TB named in a note), Cash flow = Σ its months' flows (opening = first, closing = last; a member with no flow is named), columns with no data
  dropped; KPI tiles = the selected period; Excel / PDF Balance Sheet + Cash Flow follow the same columns, the MIS Sheet cash rows keep the
  monthly flows (`LiveStatements.monthFlows`); the Channel names control is hidden on Statements). `Section` in
  `components/liveMis/shared.tsx` (open state in localStorage `mis-live-folds-v1`, first section of a tab open). Old tab ids (`?tab=missheet` …)
  map in `LEGACY_TABS`; `/reporting/mis/deck` redirects here (MISDeck.tsx deleted). Data freshness + uploads live on Setup only; repeat purchase /
  cohorts live in Ops → D2C → Customers (one link line).
  - **Normalised COGM basis (founder, 5 Nov 2026: "we should see some normalisation with revenue" — the flat FY blend is retired):** pure
    `liveViews.ts normaliseLiveMonths(months, completeness, deck?)` → `{months, note, skipped, estimated}`. Normalised COGM for a month = BOM cost
    of the units sold + factory overhead, i.e. the live month restated by its `channelRecon.cogmVariance` (Tally COGM − Σ SkuCell COGS − factory):
    `cogm − v`, GM / CM1 / CM2 / CM3 / EBITDA / net income `+ v`, everything else actual; `v` is kept on the month as `stockVariance` (summed into
    `PeriodAgg.stockVariance` / `normalisedMonths`) and shown as the signed memo line **"Stock build / drawdown (purchase timing)"** (positive =
    stock built) under GM% on the MIS sheet (`MIS_SHEET_ROWS_NORMALISED`, `MisPoint.stockVariance`), in the Detailed P&L, the cost-structure
    table and the Excel / PDF P&L + MIS sheets (`normaliseCogm` option), so a full year still reconciles: Σ normalised net income − Σ memo = Tally
    net income. **As-booked fallback, never an FY average:** static history / published months, top-line months, months without a recon and
    months whose every SKU cell has no BOM cost stay as booked and are named in the note ("Dec 23–Jul 26 shown as booked — no BOM costing for
    them"); a facts-only month costed to CM2 is already on this basis (variance 0). `blendLiveMonths` / `blendedMonths` / `fyBlendedGMRates`
    were deleted (code-health pass, 9 Nov 2026). Tests `server/test/normalisedCogm.test.ts`.
    **Conversion cost is inside the normalised COGM (10 Nov 2026, audit A1):** the BOM is material only, so normalised COGM = BOM material of the
    units sold + ALL conversion cost booked that month in Tally's Direct Expenses (`misDeck/conversion.ts conversionCost`: factory overheads +
    manufacturing costs + inward freight + any other COGM ledger that is not raw material / stock movement; `MonthlyMIS.conversion`,
    `PeriodAgg.conversion`; `factory` is still the Factory Overheads ledger). `cogmVariance` = raw-material purchases + stock movement − BOM
    material of the units sold, so the memo line holds ONLY material purchase timing (before: ≈ ₹40.8 L of manufacturing cost + freight over
    Apr–Oct 2026 sat in the memo and normalised GM was that much too high). Bridge: "Product cost (BOM)" = normalised COGM − conversion, new step
    "Manufacturing cost and inward freight" (`direct_other`). A month whose Tally closing stock = opening stock with purchases booked
    (`stockUnposted`) is listed as "estimated" in the note (`NormalisedMonths.stockEstimated`): its memo is not final. Raw SKU cells carry factory overhead only (`SkuCell.fac`); the SKU × channel views foot them to the Channel P&L (`channelFoot.ts`).
    **Sales with no BOM cost are never ₹0 in the normalised COGM (10 Nov 2026, audit A6-1 / A6-9):** `misDeck/uncosted.ts uncostedEstimate`:
    `noCost` cells + `MonthlyMIS.unmappedRevenue` (sales no product map knows, set in `buildMonth`) are costed at the month's own BOM material
    rate (Σ cogs ÷ Σ rev of the costed cells); the estimate is taken out of the memo (`v − est`), so the identity still holds, and listed in
    `NormalisedMonths.uncosted` + the note ("Not costed by BOM …: ₹X L of sales in Sep 26 — material estimated …"). A month where more than
    half of its product sales have no cost (`UNCOSTED_SKIP_SHARE`) stays as booked ("most sales have no BOM cost"). Facts-only months are unchanged.
- **Published history on the live basis (10 Nov 2026, founder-approved audit fixes; `data/misDeck/publishedBasis.ts`, test
  `server/test/publishedBasis.test.ts`):** every reader (Live MIS, legacy analytics, MIS sheet, exports, chat) takes `PUBLISHED_MONTHS` /
  `PUBLISHED_CELLS`, never the raw `MONTHLY_MIS` / `SKU_CELLS`. (1) The workbook's channel rows carried GST (Σ channels − net revenue =
  the month's `totalTaxes`, exact to Dec 2025): `exGstChannels` scales each month's channel rows by net revenue ÷ Σ channels (≈ 100/105,
  all products at 5 % GST; the per-month ratio is used instead of a flat rate because it is exact and also covers the restated Jan–Mar
  2026 months), so Σ channels = net revenue to the paisa; the customer-paid figure is kept as `gmvByChannel`. FY25-26 Σ channels was
  ₹6.13 Cr vs ₹5.83 Cr net revenue. (2) `reclassifyEarlyAmazon` is deleted: Amazon Dec 2023 – Sep 2024 (₹1.01 Cr incl. GST) shows as
  Amazon, not OEM/B2B; `recutAmazonCells` takes it back out of the OEM model SKU cell (cost = revenue × Amazon's own Oct 2024 – Mar 2025 cost rate ≈ 24 %, units = revenue ÷
  its revenue per unit, flagged `costEst` / `uEst`; the OEM part keeps the model's 67.7 % and is flagged too; the model's cost on the Amazon
  revenue, ₹45.4 L from units that never existed, is dropped, not moved to OEM: Amazon GM ≈ 76 %, OEM ≈ 29 % in those months). SKU cells cut from the workbook rows (OEM, Offline, early Amazon, some Blinkit months: Σ cells = the GST-incl row)
  are scaled to the ex-GST row by `exGstCells`; cells from other sources (Amazon net proceeds from Oct 2024, Shopify per product) are already
  ex-GST and stay as booked, so they do not foot exactly to the channel row (different source).
  (3) Like-for-like compares only months that have a year-ago month. (4) Chat / AI context (`data/chat/misContext.ts`) = the built deck
  (`buildLiveMisContext`; fiscal years summed from the deck by `fySummaryOf`); the stale `FY_SUMMARY` / `buildMisContext` are no longer
  read. (5) A published month replaced by a full Tally close carries `completeness.vsPublished` (₹ change): chip `PublishedGapChip` in
  the Live MIS status strip + a low Fix item `published:<month>` when net revenue or net profit moved ≥ ₹10,000.
- **Published history tied to the audited accounts (10 Nov 2026, audit recon + review; pure `data/misDeck/auditTie.ts`, applied in
  `PUBLISHED_MONTHS`, test `server/test/auditTie.test.ts`):** FY24-25 and FY25-26 company net revenue (ex inter-branch), gross margin
  (revenue − material), EBITDA, PBT and net income equal the audited statements (FY25 within ₹2,000: the workbook's revenue is ₹1,920 short;
  FY26 within ₹100). (1) FY24-25 material was a flat 30.97 % proxy: COGM line "Audit true-up: material (audit adjustment)" −₹11.70 L, spread
  over Apr 24–Mar 25 by each month's "Raw Materials & Inventory" line (each month flagged `auditNote`); GM / CM1–CM3 / EBITDA move, opex does
  not; channels take it via `cogsWeights`, SKU × channel cells via the COGM rest in `fac` (FY25 GM 63.55 % → 66.63 %, EBITDA ₹27.20 L →
  ₹39.18 L). FY26 the same for +₹8,940. (2) Other income = opex line "Other income" (FY25 ₹0.28 L new; FY26 ₹1.47 L was netted into opex,
  now its own line, opex total unchanged); tax = Non-operating line "Tax (incl. deferred)" in March (FY25 ₹2.95 L, FY26 −₹0.86 L credit) so
  Net income = PAT; FY26 finance-cost true-up ₹5,215. Every published month < Apr 2026 carries `nonOpLines` ("Interest & depreciation";
  audited-year months a ₹0 tax line, so tax shows 0 there; Dec 23–Mar 24 and live months without a tax ledger show "no data"). MIS sheet rows
  added: Interest, depreciation & other · Profit before tax · Tax (incl. deferred) · Net income (company only; `auditTie.belowEbitda`,
  `taxOf`); the legacy MIS-format company point splits payroll / prof fee / other income out of OpEx too. (3) Jan–Mar 2026 inter-branch scaled
  to the books (₹8.97 L → ₹11.93 L; FY26 turnover = audited ₹6.93 Cr); ×1.0659 kept; gross / returns / GST = the channel rows' build-up so it
  foots to the restated net (`footBuildUp`). (4) Dec 23–Mar 24: depreciation 4/12 of the year spread over the 4 months (was the full ₹13.88 L
  in Mar 24); FY bucket label "FY23-24 (Dec 23–Mar 24, 4 months)" (`fyBucketLabel`). (5) Detailed P&L note per FY: "audited revenue includes
  ₹X inter-branch transfers; MIS excludes them" (`PeriodAgg.interBranch`, `interBranchNote`).
- **SKU layer foots (10 Nov 2026, audit R6 / R8 / R10; pure `data/misDeck/skuLayer.ts`, tests `server/test/skuLayer.test.ts`):**
  (1) sales no product map knows get one **"Not mapped (sales with no product)"** cell per channel (`NO_PRODUCT_LABEL`) and month (`notMappedCells`, `noCost`; `uncostedEstimate` skips it
  because `unmappedRevenue` already counts it), so SKU P&L / Units sold never drop them; a Tranzact `FG-dddd` the FG master does not list is
  its own product under its Tranzact name (`skuRollup.ts tranzactFgHit`), costed by its BOM. (2) Workbook OEM / Offline / Blinkit cells are
  `modelled` (product + units assumed): SKU P&L / SKU × channel rank products by measured revenue, a mostly-modelled column says "(modelled)",
  Units sold shows estimated units (modelled or `uEst`) as "≈" and ranks by counted units; accessories, "Amazon (no SKU split)" and unmapped sales rank last (`rankLast`). (3) Static cells on the books' basis
  (`bookedStaticCells` in `liveDeck staticHistory`): D2C ads ex-GST (`D2C_AD_SPEND` ÷ `D2C_COSTS` meta + google, the feed's Google carried
  18 % GST); Σ ad ≤ booked S&M and Σ fees ≤ what is left of booked C&F + S&M (ads kept, fees give way) — FY25-26 cells cf + ads were
  ₹56.1 L above the P&L, now ≤ it every month. (4)–(5) Channel COGM weights and period = sum of months now come from #409 (`channelAlloc.ts cogsWeights` / `sumChannelRows`);
  the SKU P&L below CM2 (`slicePnl`) is also summed month by month. (6) "Why it moved": cells ≠ books is "Sales not in
  product detail", never a top reason (also "Other / rounding"). (7) Meta product rows above the account total are scaled down to it (upload
  parser + slot mapper; stored months need a re-pull). (8) Plan vs actual: Amazon settled cell units × the month's Business Report units ordered ÷ settled (`amazonOrderedRatio`, deck `traffic`),
  else × `AMAZON_ORDERED_PER_SETTLED` 1.205 (measured Oct 25–Jun 26, labelled estimate), to the plan's ordered basis, noted on the page. Left: Mar 26 Amazon cells vs row (−₹2.44 L, which side is wrong is
  unknown), Jan–Mar 26 restated quarter (×1.0659, data decision), plan Jul–Sep 26 last-year units (re-import the sheet), B6-4 legacy COGM by month.
- **MIS sheet + periods (10 Nov 2026, audit round 7 #4–#6 #12–#14 / round 10 #4; pure `data/misDeck/misPeriods.ts`, tests
  `server/test/misSheetPeriods.test.ts`):** Payroll / Professional fee / Other income are split out of OpEx for legacy months too
  (`opexSplit`: Payroll…, Salar…, Professional Fees, Legal & CA…, Other Income…; no matching line = blank, never 0; FY23-24–FY25-26 ₹116.22 L
  payroll + ₹22.80 L fees were in Other Expense). A period's EBITDA Burn = max(0, −Σ EBITDA) (FY25-26 was 33.97 L, now 0.97 L) and is gated;
  payroll / prof fee / other income are blank in a total whose Other Expense is, the stock memo in one whose COGS is. Range presets and the Excel Summary end on the newest
  COMPLETE month (`anchorMonth` / `isCompleteMonth`: closed, published, or a full close of a finished month), not the running / half-booked
  newest; "YTD" = Indian FY to date, labelled "FY26-27 to date"; the Summary names the newest month separately. Cash rows (`MisSheetRow.cash`)
  stay ₹ Lac in the % view / % export. FY cash = the months with a stored cash flow (`cashOverMonths`), named in the total header ("cash
  Oct–Nov"). The unused `FY_SUMMARY` was deleted.
- **Live MIS speed:** facts through `connectors/factsCache.ts` (per source × month, closed months 24 h / recent 15 min, stale
  served + background refresh, Refresh = force); `readAllExtracted` cached behind a version marker written on every save /
  delete; the client shares one deck load per tab (`loadLiveDeck`, 2 min).
- **Month close: lock, ties, BOM, factory** (Live MIS, `data/misDeck/closeTies.ts` pure + `MonthClosePanel`):
  - **Close & lock** = shared stored lock (`close-locks` + audit `close-locks-audit` in the ingest object store; `GET /api/ingest/locks`,
    `POST /api/ingest/locks/:YYYY-MM {action: lock|unlock, worstResidualPct, overrideReason|reason}`; `ingest/closeLocks.ts`; who = the
    portal email when `auth/check` returns one (htxGate sets `req.htxUser`), else the self-reported name, flagged unverified).
    Only frozen history (< `LIVE_BOUNDARY`) and locked months are `closed`; `completeThrough` = the contiguous closed run from the first
    month (a month with no data or not locked stops it). A full Tally month (P&L with net revenue > 0; with none it is only to-CM2 / top line)
    is `ready` until locked. Published months are not closed until locked either.
  - **Month completeness (10 Nov 2026, pure `data/misDeck/monthCompleteness.ts`, tests `server/test/monthCompleteness.test.ts`):**
    (1) a Tally copy with no sales ledger (stock carry-forward only) is ignored when connectors sold (`tallyIgnored`); facts-only months
    book connector sales ex-GST (`gstBasis.ts exGstOf`: reported, else GMV ÷ 1.05 estimated → `exGstEstimated`, else as booked).
    (2) `full` needs every channel with ≥ 5 % of the month's connector sales to have a Tally ledger ≥ half of it (`tallyGaps`).
    (3) a channel with ≥ 5 % (and ≥ ₹10,000) of the previous 3 months' sales (published months count; OEM/Offline folded into B2B/GT)
    and no sales this month = `missingChannels` (`applyChannelHistory`, skips locked months): SOFT blocker ("stopped, or not booked?"),
    level kept so it can be locked with a reason; only (2) is hard. Named channels show "no data" in the channel P&L
    (`channelNoData`), never ₹0. Tie: an orders-GMV estimate (Sales API) is shown but not judged; a breach says which side is lower
    and by how much. Server `ceoSummaryLoad.ts ASSUMED_GST_RATE` = the same 5 % (test). (4) `ready` = full + no
    `closeBlockers` (month over, tie ≤ 1 %, closing stock ≠ opening when the month bought or sold, required reports not missing /
    empty / partial). Blockers show on the Month close panel (numbered) and as one Fix item `close:<YYYY-MM>`; soft ones (tie, report)
    can be locked with a written reason.
  - **Tie** (`completeness.tie`, Tally-backed live months): Tally Nett Profit vs the cascade's net income (engine residual) + per channel
    connector sales ex-GST vs Tally's channel sales ledgers (Amazon, D2C/Shopify, Flipkart, Blinkit, GT, B2B). Residual > 1% of net revenue
    (`TIE_LIMIT_PCT`) = breach: locking needs a written reason (server 422 without), kept on the lock. Channels with no connector are shown, not judged.
  - **GMV vs ex-GST**: facts may carry `gmv` (customer-paid incl. GST) and `netExGst`. Shopify `fetchFacts` fills both (`shopifyLineSales`: `taxes_included`
    + line `tax_lines`); Amazon Sales-API facts carry `gmv` only (no tax split → ex-GST ESTIMATED at the product GST rate, `gstBasis.ts DEFAULT_GST_RATE` = 5 % since 10 Nov 2026, labelled); Finances/settlement and
    other feeds are taken as booked (Principal is ex-GST). `revenue` itself is unchanged.
  - **Channel P&L** (`anchoredChannelPnl` → `tallyAnchoredRows`) where Tally exists: revenue = Tally channel ledgers; channel fees / marketing /
    platform = connector-attributed `tallyLines.byChannel` + revenue share of the unattributed rest (foots to Tally); COGM by BOM-COGS share; opex and
    non-operating by revenue share (Tally books them company-wide). Months without Tally keep the order-share split (`row.basis`).
    **Cost allocation rules (10 Nov 2026, pure `data/misDeck/channelAlloc.ts`, tests `server/test/channelAlloc.test.ts`):** (1) Marketing sits where
    it was spent: connector ad spend for live months, the published ad feeds (`channelAdWeight`) for locked / published months (per month AND per channel the larger of the two — `PeriodAgg.smTagsByMonth` holds each month's report tags — then summed over the period, so a quarter mixing a feed-only and a tags-only month keeps both); the rest of
    Tally's S&M goes ONLY to the consumer channels (D2C, Amazon, Flipkart, Blinkit) by ad spend, else by their revenue (`row.basis:
    'estimated'`), never to B2B / OEM / GT / Export unless something attributes it there (a period with no consumer channel at all falls
    back to revenue, estimated). (2) A report can't put more on a channel than Tally booked: `capTallyLines` (per month, per line, in
    `buildLiveDeck`) scales the channels down pro rata, keeps the cut on `TallyBucketLine.over`, and `deckItems` raises the Fix item
    "<Month>: Amazon fees in the report exceed Tally by ₹X — check the booking"; `spreadWithCap` does the same per period so a negative
    rest is never spread. (3) Σ channels = company for every line (tested). Months without Tally use the same rule: no ad spend = consumer channels by revenue, not every channel.
    **One channel method (10 Nov 2026, audit rounds 8 + 9; `channelAlloc.ts`, `channelFoot.ts`, tests `server/test/channelSplits.test.ts`):**
    (4) a year / quarter / range = Σ its months' rows (`anchoredChannelPnl` sums `memberAggs`; was split once at period level: FY24-25 B2B CM2
    off ₹18.95 L). (5) The MIS Sheet channel view (`liveMisPoint`) takes the same anchored row; the legacy revenue-share `channelPnl` is only
    the fallback (B2B showed the company GM %: FY25-26 COGS ₹30.99 L → ₹56.22 L). (6) COGM weights `cogsWeights`: each channel's SKU material
    per ₹ applied to its BOOKED revenue (cells covering part of Tally's OEM scale up), no-BOM sales at the month's material rate, a channel with
    booked sales and no cells at that rate — flagged `row.estimatedLines` 'cogm' + `row.notes`. (7) Channel & fulfilment and Platform & Payment
    (`allocateChannelCost`): report tags (published months: the larger of tags and the fee feeds `feedFees` / `feedPlatform`) capped at the books,
    the rest ONLY to the consumer channels by revenue (B2B / GT get none unless a report tags them; was ₹14.68 L on B2B / GT in FY25-26);
    'fees' / 'platform' in `estimatedLines` when > 1 % went by revenue. Legacy `channelPnl` follows the same rules and no longer puts the S&M
    leftover on Blinkit (₹10.6 L). (8) SKU × channel (`footCellsToChannels`, matrix + Excel): each channel-month's cells foot to its anchored
    row to CM2 — material per cell, the rest of COGM (factory, manufacturing, inward freight, stock true-up, no-BOM sales) in `fac` by material,
    fees / ads scaled to the books (Amazon ads inside published fees move to marketing; fees above the books capped: FY25-26 cf + S&M ₹277.6 L →
    ₹221.5 L = the P&L), booked sales the SKU data lacks in a "Not mapped (books vs SKU data)" cell; cells carry `footed`. (9) Ledger
    "Operations Platform Subscriptions" (Shopflo) + gateway charge ledgers → `pf_platform` (Platform & Payment was ₹0 in Tally months).
  - **Factory overhead** = Tally's Factory Overheads ledger where the month has it (`MonthlyMIS.factory`, `factoryBasis: 'tally'`, `SkuCell.fac`,
    `PeriodAgg.factory`); the 10 % convention only as a labelled fallback (`'assumed'`; static history keeps 10 %). Views use `cellFactory()`.
  - **BOM per month** (`pickBom`): each month prices COGS with its own BOM report (the slot pull's `periodKey`, `production.ts` month param), else the
    nearest month's (tie → earlier), shown as `completeness.bom` with a note. Meta/Google live facts (`channel: 'Meta Ads' | 'Google Ads'`) now map to D2C
    (`toSalesChannel`). MIS Sheet cash rows are labelled ₹ lakh (values were already lakh, not Cr).
- **Marketing efficiency** (Live MIS → P&L section `pnl-marketing`, founder 25 Nov 2026: "the MIS shows only MER and CAC; ad detail lives in
  Ops"): pure `data/misDeck/marketingEfficiency.ts efficiencyCols` per P&L column: MER = net revenue ÷ Tally S&M; website MER = D2C net ÷
  (Google + Meta from `marketingByPlatform`, live months only); CAC = Google + Meta ÷ new website buyers (`planning-d2c-history` via
  `GET /api/planning/history`, every member month needed, the month the history was taken in left out; refreshed once a day by the
  auto-pull run: `planning/historyJob.ts refreshHistoryIfDue` from 07:00 IST when the stored copy is not from today, same job as the 5-year
  plan's Refresh button; test `server/test/historyDaily.test.ts`). No value = "No data", never 0.
  Each ad platform links to its Ops page (`OPS_AD_LINKS`: /d2c/ads/google, /d2c/ads/meta, /amazon/ads, /flipkart/ads); CPM, CTR, creatives and
  ROAS by ad are NOT copied into the MIS. View `components/liveMis/MarketingEfficiency.tsx`. Test `server/test/marketingEfficiency.test.ts`.
- **Why it moved** (Live MIS Overview section `ov-why`, 9 Nov 2026): pure `client/src/data/misDeck/bridge.ts buildBridge()` = EBITDA bridge month vs previous month / same month last year: volume · price & product mix · channel mix · returns · other revenue, then BOM cost · stock timing (normalised basis, `stockVariance`) · factory · channel fees · ads (by platform) · payment fees · opex, in ₹ lakh with sign; steps sum to the change ("Other / rounding" if not). Missing = `not_enough_data` / unsplit step, never 0. `topReasons()` = 3 lines ≤ 10 words, no LLM. View `components/liveMis/WhyItMoved.tsx` + `whyData.ts`. Client-only (the deck is built in the browser), so the page saves the pure bridge output (numbers only) via `POST /api/mis/bridge` (`routes/misBridge.ts`, `services/bridgeSnapshot.ts`: whitelist + 60k cap, objectStore `mis/bridge-latest` + `mis/bridge-<YYYY-MM>`, one write per content hash); `GET /api/mis/bridge?month=` = MCP `mis_get_margin_bridge` (null when none, `asOf` = last save). Tests `server/test/bridge.test.ts`, `bridgeSnapshot.test.ts`.
- **Feeds & pulls (10 Nov 2026, test `server/test/feedsAndPulls.test.ts`):**
  - Amazon Sales API (`sources/amazon.ts orderMetricsFacts`): a range is asked in ≤ 365-day windows (`salesWindows`) and merged — one call over
    > 821 days failed the whole source ("Metrics Interval … exceeded limit for Granularity day"); an old window Amazon refuses is left out with a note.
  - Facts cache: every pull records `facts-status/<source>` (okAt, error, errorAt); a failed background refresh is no longer swallowed:
    `/api/connectors/facts` sources carry `staleError` / `staleErrorAt` (deck `liveFeed.sources`), and `liveFactsHealth` → Fix item
    `live:<id>` "X live numbers are N days old" (> 2 h low, ≥ 1 day medium, ≥ 3 days high; Flipkart approval wait = one low item).
  - Missing reports (`issuesInbox slotItems`, server copy of the slot list `slots/closeSlots.ts`, tested equal to the client catalog): EVERY close
    slot × unlocked month from its first stored month (else its connector's; never-loaded connectors low) to last month, missing / empty (0 rows) / partial (dates short of the month), one item per
    connector naming each slot (sig = the set of missing slot × month pairs, so Done holds until a new one goes missing); replaces the 5-slot `MANUAL_SLOTS` check (kept only as a fallback when no reports are passed).
  - Daily auto-pull (`slots/autoPull.ts`, `POST /api/connectors/auto-pull/run`, `.github/workflows/slot-auto-pull.yml`): once per IST day after
    07:00, every connected automatic slot whose pull needs no browser reader (facts / BOM costs / Trial Balance) for last month (missing, empty,
    partial, or re-pulled daily up to the 8th) and this month to date (not Amazon / Amazon Ads / Meta / Google Ads / Shopify / Flipkart, whose
    saved pull would freeze the live run-rate); saves only clean pulls (no warning, all rows in the month, finished month covered), never over an
    upload or into a locked month. Sheet / Business Report / Tally P&L stay on "Pull & save all". State `auto-pull/state`; `GET /api/connectors/auto-pull`.
- **Manual uploads (reason shown on the slot):** Blinkit payout (no API), Snapmint (no API or scheduled export; emailed), Shopflo invoice (one PDF a month: Shopflo's tools have no
  billing data).
- Tests: `npm test` (node:test via tsx, `server/test/*.test.ts`, no network; a test that reaches the object store sets
  `INGEST_STORE=local` + `INGEST_STORE_DIR` before importing it, so it never probes GCP or writes the real bucket — see
  `factsCache.test.ts`; `INGEST_STORE=local` is ignored when `K_SERVICE` is set, i.e. on Cloud Run). Checks before a push: `npm test`,
  `npm run lint` (client + server; server `no-explicit-any` is a warning only under `src/connectors/**`),
  `npm run typecheck --workspace=client|server`, `npm run build`.
- **CI** `.github/workflows/ci.yml` (every PR + push to main, Node 20 = Dockerfile): client `npm run lint` (0 errors; warnings allowed) +
  `tsc -b && vite build`, server `tsc`, `npm test`. Keep it green before merging: Cloud Build only checks after the merge.

- **Server books readers fixed (audit rounds 7 + 10, 10 Nov 2026; `connectors/tally/tbRows.ts` shared, tests `server/test/serverBooks.test.ts`):**
  TB sales / purchases exclude Stock Transfers (`salesPurchases`: v1 `months[].sales`, `fy.sales`, GM / EBITDA %, Today sales tile; GM ₹ unchanged);
  v1 balances come from the Balance Sheet builder with masters (sub-groups are `ledger` rows in a real TB; `subTotal`), loans = Loans (Liability)
  only (v1 = v2); finance cost / depreciation = leaf ledgers only (`leafDr`); Bank Charges / Interest on TDS stay opex (`other`). Cash runway,
  the `cash_runway` watch / "Cash lasts" tile and the MIS-sheet cash rows all use NET cash (bank − OD) and whole months only
  (`booksComplete`: ended + copy ≥ 5 days after month end; `netCashMonths` → `netCashFlows`, calendar neighbours only); `misCashRows(flows,
  period, today?)` on `openingNetCash` / `closingNetCash`; tiles say "books as of 2 Nov". v1 months carry `stockTransfers` + `complete`.
  A TB month without its P&L copy and no TB stock = `stockUnknown` (no Closing Stock line, no cash flow for it or the next month); the TB
  backfill pulls only months with a P&L copy (`tbBackfill`); an empty Tally answer never overwrites a stored copy (`keepCopy`). Two P&L
  copies: statements + summary read the newer (`pnlCopies.ts pickPnlCopy`, committed `savedAt` vs snapshot `asOf`); Fix item
  `pnl-copies:<m>` when their Nett Profit differs > ₹1,000. Cost buckets use the `/api/expenses` `NOT_EXPENSE` ("Sales & Marketing" =
  marketing; Direct / Indirect Expenses group rows not added to their ledgers); "After-Sales & Warranty" is not a sales ledger. Anomaly
  scan: cost spike (≥ 3× the 3-month median and ≥ ₹1 L), negative sales ledger, "sales ledger" wording; the inbox skips the running month.
  Monthly email labels its figure "Sales in stored reports" (no live Shopify).

## Page sweep fixes (25 Nov 2026; findings doc "MIS page sweep: findings and fixes")
- **Speed:** gzip on every response (`compression`); `/api/today` and the Fix inbox cached 60 s with in-flight dedupe; chat status /
  usage memoised per tab; Live MIS side calls start with the reports call; Day Books / masters cached per instance by the
  `tally/books-state` version (`bookStore.versioned`, 15 s state cache, writes drop the copy); `writeJson` writes compact JSON; Live MIS
  period totals cached per month set (`cachedAgg`); Book an invoice sends the handbook once per server copy (`handbookHash`, 409
  `needHandbook`) and only the newest file's bytes.
- **Safe saves:** `objectStore.updateJson(name, fallback, change)` = per-instance lock per doc + GCS `ifGenerationMatch` retry; used by
  Tasks (save / delete / Done), Fix list state, TDS claims. Price floors settings send `ifUpdatedAt` (409 + current copy when stale).
- **Feel:** route change scrolls to top, top bar after 120 ms + page skeleton; `PartBoundary` around Live MIS sections, chat and ⌘K;
  `utils/sessionGuard.ts` (401 from our API → "Your login ended", reload ≤ once a minute; offline / online toasts); IST helpers
  `utils/ist.ts`; Fix list Done is optimistic.
- **One rule each:** Setup → Reports by month = `closeSlots.monthCoverage` via `GET /api/ingest/coverage` (same check as Tasks → Fix);
  Today's list, "N more" and header line count the server brief; TDS tabs read the stored complete books only.
- **Design guard:** `designGuide.test.ts` also counts `hand-button` (`<button className=` outside `components/ui/`), `hand-table`,
  `card-shadow`; baseline in `design-allowlist.json` (may only go down).

## Summary truth fixes (23 Nov 2026, founder; test `server/test/misSummaryTruth.test.ts`)
- **Internal transfers are transfers, not sales:** `tbRows.internalTransfers` (Internal Transfer Sales inside Sales Accounts; group and
  same-name ledger counted once) comes out of `salesPurchases().sales` (NOT purchases: no inward leg, unlike Stock Transfers); summary
  months carry `internalTransfers` + a note. The monthly sales figure now equals the channel table (it was ₹1,54,180 higher in Oct + Nov).
- **Last year:** FY25-26 is not in this Tally company (books start 1 Apr 2026; Tally answers earlier dates with opening balances).
  `fyOut` takes last year from the published MIS (`connectors/tally/publishedMonths.ts`, GENERATED by `node --import tsx
  scripts/export-published-months.ts` from client `PUBLISHED_MONTHS`, test fails when stale) when the Tally TB has no sales; never ₹0
  (`FyBlock.source` tally | published). FY to date ends on the newest WHOLE month (`booksComplete`) so both years cover the same months.
  Summary months before `TALLY_BOOKS_START` are blank with a note. Depreciation is booked once a year (founder): not flagged.
- **Close status:** `closeOut` = locked | ready | open with `blockers[]`: ready only when the month is over, has Tally sales, a P&L
  copy ≥ 5 days after month end, a tied TB, no missing upload and report sales within `CLOSE_GAP_PCT` 5 % of Tally.
- **MCP tables:** channel / cost months and ledger-trend rows also carry flat columns (Amazon, D2C …; employee, marketing …; "2026-10")
  because the gateway's table view drops nested objects (that is why per-month figures showed as missing).

## Book an invoice (`/booking`, 23 Nov 2026)
`POST /api/booking-assistant/chat` (`routes/bookingAssistant.ts`). Step 1: with a photo / PDF attached, `services/bookingInvoice.ts readInvoice` (Claude,
effort low) reads vendor, GSTIN, invoice no., date, taxable, GST, total; `normaliseInvoice` keeps typed fields only. Step 2: pure
`services/bookingEvidence.ts buildEvidence` on the STORED Tally books: party ledger by GSTIN (exact) else name (`findParty`), or named in a typed
case (`partyInText`); its last 15 vouchers from 12 months of Day Books, its FY bill total (TDS limits), TDS ledgers used, 25 similar vouchers.
The evidence goes into the LAST user turn (the system prompt stays cached). The system prompt carries the live Tally masters (`ledgerListText`,
else the bundled list the page sends) + Tally groups, and rules for cases in words (Voucher 1, 2 …), "New ledger needed" / "New party ledger"
blocks and "<name> (new)". After the answer `checkLedgers` lists table ledgers not in the masters. Response adds `invoice`, `evidence`,
`ledgerCheck`; the page shows an "Invoice read" card (adds up or not), a "Based on" pill (party, past vouchers) and "N not in Tally".
Phones: Photo button (`capture="environment"`); every photo is drawn upright at ≤ 2000 px JPEG 0.85 before it is sent (`bookingClient.ts
shrinkImage`; Claude's image limit is 5 MB). Test `server/test/bookingEvidence.test.ts` (synthetic data).

## GST refund (`/accounts/gst-refund`, founder 23 Nov 2026; own sidebar item under Accounts since 5 Dec 2026, no longer a TDS button)
Inverted duty refund (section 54(3)(ii), Rule 89(5) as substituted by Notification 05/2026-CT, in force 1 Nov 2026), one month at a time,
READ ONLY from the STORED Day Books (the hourly TDS sync re-reads the whole FY, so the claim recalculates live). Pure engine
`server/src/services/gstRefund.ts buildRefundMonth` (test `server/test/gstRefund.test.ts`): home GSTIN only (a voucher type or GST ledger
ending "-<STATE>" belongs to that state's GSTIN; settings `gst-refund/settings` homeState UTTAR PRADESH + GSTIN, default = the factory's
UP GSTIN 09AAGCH6109J1ZE (founder, 23 Nov 2026; NOT 29… Karnataka or 06… Haryana, those are warehouse registrations; a saved empty GSTIN never hides it)); bills sorted by signals
(saved rule bill / party / ledger → stock items, Purchase Accounts / Fixed Assets ledger → goods word in an expense ledger, Tranzact PO in
the narration → voucher type; capital / blocked win; doubts go to Check); left out with the reason: capital goods (until ITC from 1 Apr 2027),
blocked 17(5) words, RCM, unregistered, no GST, own stock transfers (Purchase-STR-<home>, Circular 135), input services before 1 Nov 2026,
not in GSTR-2B, a row with an error. Formula: max refund = inverted turnover × Net ITC ÷ adjusted total turnover − tax payable (an output
rate is inverted when goods ITC carries a higher rate); claim = min(max, credit ledger balance entered). Scanner (each issue has a fix in
ASD-STE100): GSTIN check digit, IGST vs CGST + SGST by supplier state, missing / future invoice no. or date, tax ≥ taxable (portal refuses),
rate vs ledger rate, duplicates, 2B differs / not in 2B / in 2B not booked, input GST outside purchase vouchers. Ties: GST Input / Output
ledgers = the rows. AI second opinion `services/gstRefundAi.ts` (Claude, feature `gst-refund`, suggestions only; acceptance saves a rule).
Routes `routes/gstRefund.ts`: `GET /api/gst-refund?month=`, `GET/PUT /rules`, `PUT /settings`, `PUT/DELETE /2b/:month` (rows read in the
browser by `client/src/data/gstRefund/gstRefund.ts gstr2bRows`: sheets B2B + B2B-CDNR, 2-row header), `PUT /month/:month` ({ecl}, {filed:
{arn}} snapshot → `drift` after filing, {unfile}), `POST /ai/:month`. Store `gst-refund/*` only (never the repo). Download = Statement 1A in
the portal offline utility's columns (RFD_STMT01A v2.0: inward row beside outward row, dd-mm-yyyy text dates, positive values with Debit /
Credit Note types, 10,000 rows per sheet) + Working + Left out + Checks (`statementSheets`, test `server/test/gstRefundClient.test.ts`). MCP
tool `mis_get_gst_refund`. UNVERIFIED: RFD-01 Declaration A still says no input service credit for inverted refunds (CA to confirm); 2B Excel
headers taken from the portal's current layout.

## TDS claim back (TDS page → "Claim back" tab, founder 23 Nov 2026)
Pure `server/src/services/tdsClaims.ts buildClaims` (test `server/test/tdsClaims.test.ts`) over the FY's STORED Day Books: (1) **reimburse** =
TDS we deducted on bills of platforms that take the full amount (`PLATFORMS`: Amazon, Meta, Google, Porter, Shiprocket, Flipkart by party name;
any other party whose FY payments ≥ bills − TDS + 80 % of the TDS = "paid in full"), same bills / amounts as the TDS page (`invoiceRows`), per
FY quarter; received = refunds booked in Tally (narration TDS + refund / reimburse, or a credit to a "TDS Reimbursement" ledger) or marked
received; state wait (before the certificate date: Q1 15 Aug, Q2 15 Nov, Q3 15 Feb, Q4 15 Jun) / ready / claimed / received. (2) **credit** = TDS
deducted FROM us (Dr to a TDS receivable ledger outside purchases, e.g. "Amazon TDS-TCS" 194-O) = credit in the tax return, never claimed from
the platform. `older` = 1 April balances of "TDS Reimbursement From Parties" / year-named receivable ledgers (not split by party). Routes
`GET /api/tds/claims?fy=` (adds company name / GSTIN / PAN from the GST refund GSTIN), `PUT /api/tds/claims/:platform|YYYY-Qn` (claimed /
received / clear, store `tds/claims`), `GET/PUT /api/tds/claims-settings` (TAN, Meta ad account, Google customer ID, Porter account, contact;
store only). Client `client/src/data/tds/claims.ts`: `playbookFor` (where, steps, refund form, attachments; researched 23 Nov 2026: Meta Business
Help Centre TDS refund form → ad credits; Google `tds.certificates@google.com` → ad credits (UNVERIFIED against Google's own help page);
Amazon Seller Central case "TDS reimbursement"; Porter Enterprise dashboard Help & Support → wallet; others UNVERIFIED), `claimMessage`
(subject + body with PAN / GSTIN / TAN / period / invoices / TDS), `billListRows` (Excel). View `pages/accounts/tdsClaims.tsx` (4 tiles, party
table, How to claim modal with copy buttons, quarters with Mark as claimed / received). Certificate = Form No. 131 (old 16A), quarter return
Form No. 140 (old 26Q) under the Income-tax Act 2025. MCP tool `mis_get_tds_claims`. Test `server/test/tdsClaimsClient.test.ts`.

## 5-year plan (`/planning`)
- Port of the Google Sheet "Heatronics Projection and Deployment Plan" (1j75EvRvD5mX-SSBNiwr_Lu2uhjmD-21SOpIRQz3RVUE), run live
  and extended Oct-26 → Mar-31. Engine `client/src/data/planning/engine.ts` (pure); Base = `base-plan.json`, written by
  `scripts/import-projection-plan.py <sheet.xlsx>` (re-run after the sheet changes; it also writes `base-plan-check.json`).
- `server/test/planning.test.ts` proves Base gives the sheet's own numbers for M1–M18 at an 18-month horizon (revenue, CM1–3,
  EBITDA, PAT, GST asset, inventory, NWC, cash, 12M/18M peak deficit). Keep it green when touching the engine.
- After the base: units = same month a year earlier × (1 + channel growth for that FY); lines with `repeat` run as in the same
  calendar month of the base's last 12 months; fixed amounts get inflation (+ team growth for people groups).
- Saved scenarios: `/api/planning/scenarios` (objectStore `planning-index` + `planning-scenario-<id>`), shared by everyone.
- D2C customer model (`plan.d2c`, default mode `cohorts`): D2C revenue = new buyers × AOV + repeat orders by cohort
  (same-month, next-month, months 2–11, year 2+ with fade, × seasonality × boost). In base months new buyers are back-solved
  from the sheet's D2C revenue (so parity holds); after the base they grow with the D2C growth lever. After the base, D2C ROAS
  lines pay for new-buyer revenue only (scaled by the same-month base year's new share). Rates are learned in
  `data/planning/history.ts` (seed = Shopify analytics pulled 2 Nov 2026; AOV at order time, before returns).
- `POST /api/planning/history/refresh` pages every Shopify order (READ ONLY, fields id/created_at/cancelled_at/test/total_price/
  customer) → `planning-d2c-history` (monthly new vs repeat + cohorts; NO customer ids stored; orders > ₹2 lakh skipped).
- Seasonality per SKU (`plan.skuSeason`) is learned from the sheet's "Units : Last Year" rows; lever `seasonShape: 'history'`
  makes FY29+ = last FY total × growth spread by those curves. Old saved scenarios are upgraded by `upgradePlan()`.
- **Founder decisions (Nov 2026)** = `plan.fx` (`PlanFx`, engine.ts; defaults `founderFx()` in basePlan.ts; `resolveFx()`): each is a switch
  with a test in planning.test.ts. **`fx.sheetParity` (UI: Setup → Starting point → Plan basis "Sheet parity") ignores every switch, forces monthly tax and sets placeholder
  products aside → M1–M18 equal the sheet** (tests wrap `basePlan()` with `setSheetParity`; a plan saved before `fx` has `fx` undefined = unchanged,
  "Apply the founder decisions" adds it). Switches: `gstServicesAsCost` (stuck services GST expensed in CM1, `gstServicesCost`; ≈ ₹12 Cr over 54 mo),
  `revenueExGst` (P&L on ex-GST revenue, default ON: lowers EBITDA by the output GST), GMV + ex-GST revenue always reported; `gtNetRealisation`
  (GT revenue = list less distributor margin, margin line zeroed, %-of-revenue costs still sized on list); `seed` (₹8 Cr equity, round-cost line e378
  = fee % × seed; the Ask shows "still to raise after the seed"); `opening` (cash, receivables, payables, inventory, GST asset, debt, accumulated
  losses; `opening.ts openingFromTally` maps the Sep-26 balance sheet from `/api/tally/statements`, READ ONLY); `ventureDebt` (replaces the event
  flagged `venture`: moratorium + equal instalments, own rate/fee; repayments feed `cumulativeNeed`, which sizes the Ask) and `overdraft` (interest on
  last month's negative cash) — **placeholders carry `confirmed:false`**; tax by FY with opening accumulated losses (`levers.taxMode='fy'`);
  `d2cDiscount` (% of D2C list revenue; Shopify history now records `total_discounts` per month, `discountPctOf`; AOV is grossed up so discounts aren't
  taken twice); `depreciationOnce` (new capex straight-line over `lifeYears` from the next month, D&A lines no longer inflate); `skuTweaks` (hGo/hPulse
  volume, price). Placeholder products (lotion, oil: `placeholder:true`). SKUs launched in the base's last year (hPulse, hBoots) keep their run-rate after the base.
- **Page = ONE Setup, then outputs (founder, 3 Nov 2026: "should have just 1 setup thing...and then just outputs"; contract
  `docs/planning/ONE-SETUP.md`):** `components/planning/setup/SetupPanel.tsx` = a right drawer (simplification pass 2: numbered sections, one part at a time via sub-tabs, field help in "i" popovers; output views use header tabs + sub-tabs, `components/planning/ui.tsx` PlanCard / SubTabs / Stat, Costs = one group table with a lines modal) with 11 numbered collapsible sections
  (Starting point · Assumptions · Products & categories · D2C customers & seasonality · Offline retail & stores · Team & hiring · Capacity,
  sites & capex · Funding · Targets · Business plan text · Sheet lines), each `setup/<Section>.tsx` exporting `SECTION` (`setup/types.ts`:
  `{id, title, blurb, Section, summary}`) with its pure helpers + `summary(plan)` in `data/planning/setup/<section>.ts` (tests
  `server/test/setup-*.test.ts`; `setup-sections.test.ts` checks every summary). Shared pieces `setup/shared.tsx`. Every input lives in
  Setup; the views below (`components/planning/outputs/*`: Overview, Business plan, Revenue, Costs, Monthly P&L = `PnlGrid`, Cash & funding,
  Products & customers) are read-only (no input / `update` in them — grep-checked). ONE primary button on the page: Setup → Targets →
  "Fit the plan to these targets" (`data/planning/setup/targets.ts fitToTargets` = `solvePath` or `solveForTarget`, then `fundTheGap`).
  "Plan basis" (Starting point, `setup/mode.ts planMode/setPlanMode`: Sheet parity | My plan) replaced the Sheet-parity checkbox, the
  "Growth builder on" switch and "Use my products in the plan". Funding → "Benchmarks (Indian D2C)" = `setup/fundingDefaults.ts
  FUNDING_DEFAULTS` from `docs/planning/funding-defaults.json` (research `docs/planning/D2C-RAISE-BENCHMARKS.md`, 3 Nov 2026: Series A ≈ ₹40 Cr
  at ₹40 Cr ARR, 3.5×; B ≈ ₹150 Cr at ₹150 Cr ARR, 4×; C ≈ ₹300 Cr at ₹350 Cr ARR, 4.5×; venture debt 25–30 % of a round); "Add these
  rounds as a starting point" writes `bench-` rounds that `fundTheGap` keeps. Lint: `react-refresh/only-export-components` is off for
  `setup/**` (eslint.config.js). Panel / section open state in localStorage `planning-setup-v1`.
- **Pain-care plan (founder, 3 Nov 2026)** = `data/planning/painCare.ts buildPainCarePlan(base)` (Setup → Starting point → "Load the pain-care plan",
  then Save as scenario; test `server/test/painCare.test.ts`): "Zanskar route" for 12 months — online only (Amazon, Flipkart, D2C incl. quick
  commerce, which rides in the D2C share), topicals (cream Feb-27, roll-on Apr-27, oil Jul-27) + hGo as the only device launch, sheet device
  volumes ×1.2 / hGo ×1.5 (`skuTweaks`); new lines' `chStart.G/P` and `retailStart` = `NEXT_ROUND_MONTH` (16 = Jan-28, the next round); GT /
  pharmacy+physio / MT outlets, new devices (TENS M22, massager M28, hot–cold M34), nutra and the offline team from that month; branding ₹50 L
  (placeholder) + ₹17.5 L capex in Q1; path FY29 100 → FY30 250 → FY31 500 Cr (FY28 left to the launches: a target there makes `solvePath` zero
  the topicals); Series A `bench-a` ₹35 Cr at M16 priced at 3.5 × trailing-12-month net revenue (≥ ₹50 Cr), the rest by `fundTheGap`. Known: cash
  bottoms ≈ −₹6 Cr in Nov-27 before the round — needs a bridge / earlier close.
- **Business plan (founder, 18 Nov 2026)** = `data/planning/businessPlan.ts buildBusinessPlan(base)` (Setup → Starting point → "Load the business plan",
  then Save as scenario; test `server/test/businessPlan.test.ts`): the 5-year plan sent to investors, on top of the pain-care plan's team, capacity,
  capex and outlets. Devices = sheet SKUs to FY28, then `DEVICE_GROWTH` per FY; topicals / nutra / TENS revenue per FY = `BUSINESS_PLAN_TARGETS`
  (`fitLines` scales each line's `unitsByFy`, FY by FY, ±0.3 %); OEM line `bp-oem` stops after Sep-27 (`NewProduct.lastMonth`, new: units 0 after it,
  typed FY units spread over the months on sale). Capacity: base 52,000 units/mo (founder: ~2,000 a day × 26), second shift +40,000 from Jan-30 (built M31), Plant 2 +60,000 (M37, 6-month lead); test keeps every month ≤ 100 %. Rounds Series A ₹30 Cr Jan-28, Series B ₹100 Cr Jul-29 (pre-money placeholders); cash dips to about −₹3.6 Cr in Nov-27 before the A (overdraft). FY27 H1 actuals are the
  `fy27H1Revenue` lever (enter in Assumptions). Excel download (… menu) offers 1 year / 18 months / 3 years / 5 years (`downloadPlanWorkbook(plan, r, months)`
  re-runs the plan to that horizon) and adds "Products by year" (revenue, units, ₹ per unit by line: `data/planning/byYear.ts linesByYear`) and
  "Capital by year" (EBITDA, capex, net cash flow before funding, equity, debt, closing / lowest cash, the rounds: `capitalByYear`).
- **Growth layer** (`plan.growth`, `data/planning/growth.ts` + hooks in `runPlan`; absent / off / sheet parity = no
  change, test `server/test/growth.test.ts`): new product lines are `plan.products` with `category` (device | topical | nutra), `inHouse`,
  `launchCost` / `launchCapex` (launch month), `marketingPct` and `growthLine`; `hires` (dept → Factory Payroll else Corporate Salaries,
  + benefits %, one-off hiring % of a year's CTC, yearly increment); `capacity` blocks (capex in month, + units and running cost after the
  lead time; utilisation = in-house units ÷ capacity, core SKUs count as in-house); `capex` items; `rounds` (equity in month, fee to
  Fundraise Costs, dilution table with the seed's `seedPreMoney`); `stores` (revenue ramp per opening, Retail Stores opex, Store Fit-out
  capex; store revenue is outside the 5 channels: `storeRevenue`). Exit ARR here = last 3 months' P&L revenue × 4 (`runRateArr`).
  `solveForTarget` scales growth lines' launch volumes to `targetArr`; `fundTheGap` sizes unconfirmed `auto-` rounds (≥ ₹15 Cr, next 12
  months above ₹5 Cr, from seed month + 3, pre-money 4× run-rate ARR, placeholder). Consumables repeat (`repeatPct` of a month's buyers
  reorder next month, kept `repeatDecay` a month; launch volume = NEW buyers). Offline `retail` types (GT / MT / pharmacy): outlets added by
  month with a ramp × units per outlet per family (split over that family's live growth lines), invoiced at list × (1 − trade margin) as
  `retailRevenue` (outside the 5 channels), schemes → Revenue Deductions, listing fee per new outlet → Channel Commission, servicing per
  outlet → Fulfilment & Delivery, material = list × cogsPct. `path` (FY → P&L revenue) + `solvePath` sets `push` per FY (× new buyers of
  growth lines). `build500Cr` = the example growth plan ₹30 → 100 → 250 → 500 Cr FY28–FY31 (all placeholders; Setup → Starting point → "Load
  the example growth plan"). Excel export mirrors the sheet: Overview, Business Plan, 1. Revenue Planning, 2. Expense Calendar, 3. P&L,
  4. Cash Flow & Fundraise (months + FY columns), Growth builder.
  Per product `chStart` / `chGrowth` (channel starts its month, its share grows by its own rate a year; units = launch volume × live
  shares) and `retailStart`. Hires with `scale {by: revenue|units|outlets, every, type?}` = max(count, ceil(metric / every)) from last
  month's ARR / units or this month's outlets, never shrinking, hiring cost on each increase. `overheads` (site: sq ft × rent + running,
  deposit → Intangibles & Deposits, fit-out → Plant & Machinery; fixed ₹/mo escalating yearly; % of list revenue). `funding` rules feed
  `fundTheGap`; `roundStats` = cash before, burn / mo (next 12) and runway per round.
- **Products & categories** (Setup section; `setup/Products.tsx`, pure `data/planning/setup/products.ts`): categories
  (`growth.categories: CategoryDef[]`, defaults `defaultCategories()` device / topical / nutra; add / rename / remove when empty) → products
  in each ("+ Add product") → per-product volumes and expenses. A product leaves a field unset to inherit its category (`resolveProduct`:
  material %, marketing %, repeat, kept, in-house, channel split). Volume = launch + growth, or `unitsByFy` (typed units per FY, spread over
  the months on sale × seasonality; `push` skips typed years). `expenses: ProductExpense[]` (oneoff / capex in the start month, monthly from
  start with + % a year until `end`, pct = share of the product's revenue) → group `EXPENSE_GROUP[kind]` unless set (opex group "Product
  Running Costs"). Current sheet SKUs = "Current range" (skuTweaks). Excel: categories, typed units and product expenses on the Growth
  builder sheet. Tests in `server/test/growth.test.ts`.
- Business Plan + Overview (`plan.business`, `data/planning/summary.ts`): headline 12M/18M/full, Exit ARR (TTM × min(L3M ÷ same
  3M a year earlier, cap 2); pre-plan prior = `exitPriorL3M`), The Ask (peak deficit × (1 + contingency) − venture debt; 12M uses
  `business.contingency12`, 18M/full `cash.contingencyPct`), use of funds + capital deployment from lines tagged with a milestone,
  assumptions / risks / themes & milestones / team text. Tested against the sheet (Exit ARR, equity 12M/18M, deployment by theme).
- **Plan vs actual (Planning → "Plan vs actual", 9 Nov 2026):** the Base (or a saved) plan is the budget, Live MIS months are the actuals.
  Pure `client/src/data/planning/planVsActual.ts` (byte-identical copy `server/src/planning/planVsActual.ts`, test-checked): per month plan, actual,
  gap ₹ / %, status (within 5% = on track / behind / ahead), no data = null never 0, the running month AND a finished month whose books
  are not complete (`ActualMonth.complete` = `isCompleteMonth`, else level full; state `partial`, 10 Nov 2026) shown but not counted, year to date, exit
  ARR pace (last 3 closed months × 4 vs plan, gap carried to FY end), behind list. Deck side `planVsActualLive.ts` (normalised basis; units from
  SkuCells). View `components/planning/outputs/PlanVsActual.tsx`. Server: `GET /api/planning/vs-actual?scenario=` (MCP `mis_get_plan_vs_actual`);
  Base plan months = generated `server/src/planning/basePlanMonths.ts` (`node --import tsx scripts/export-base-plan-months.ts`; test fails when stale);
  a saved scenario carries `summary` months written by the Planning page on Save (older scenarios: open + Save once); actuals = what the browser last
  stored (`POST /api/planning/actuals`, written when the view opens), because the deck is built client side. Tests `server/test/planVsActual.test.ts`.

## Morning page (`/today`, 9 Nov 2026; home since 11 Nov 2026)
`GET /api/today` (`routes/today.ts`, pure `services/morningBrief.ts`, test `test/morningBrief.test.ts`; manifest tool `mis_get_morning_brief`): status (act / watch / ok), 5 tiles (net cash, months of cash, sales, to fix, tasks late), "Needs you" (Tally watch items + open Fix items + late / due-today tasks, high first), "What changed" vs the last saved day, "Coming up". Stored data only, no AI. The first read of each IST day saves ONE small snapshot `morning/snap-<day>` (+ `morning/index`, last 45 days). Page `pages/today/TodayPage.tsx` (11 Nov 2026 layout: 5 KPI tiles, then "Do these first" as a numbered list beside "What changed" and "Due soon"; 1 screen).

## Cash runway (`/accounts/cash-runway`, 9 Nov 2026)
`GET /api/cash/runway` (`routes/cash.ts`, pure `services/cashRunway.ts`, test `test/cashRunway.test.ts`; manifest tool `mis_get_cash_runway`): net cash now (newest TB, bank − overdraft) moved forward 13 weeks at the last ≤ 3 months' change in NET cash less new loans (`netCashFlows`, from consecutive stored TBs) — Usual (average), Worst month repeats, Best month repeats. GST / salaries / suppliers are inside that pattern (no extra lump). Week each case goes below zero / reaches the overdraft limit. `PUT /api/cash/settings {odLimit}` (store `cash/settings`). Stored books only; NOT a sales forecast (says so on the page).

## Page owners + sources (9 Nov 2026)
Every sidebar page names its owner (role + person where known), how often and what to do: `PAGE_OWNER` in `client/src/nav/config.ts`, shown in the page's About "i" popover by `PageHeader` (test: every sidebar page has one, `server/test/nav.test.ts`). Every number says where it comes from and when it last updated: `components/ui/SourceChip.tsx` (pill "Tally books · 3 h ago", popover with each source + notes; amber past `staleAfterH`). Notes and page status live in the chip / a header status pill, not in banners; inline boxes only for blocking errors.

## Expense vouchers (`/accounts/expense-vouchers`, founder 4 Dec 2026; opens from Book an invoice, palette-only)
Month expense bills (expense parts only: purchase-type vouchers; sales stay with Tranzact / the plugins) → Tally XML + check guide.
Header tabs = 3 steps: Upload (one card per head: Amazon, Flipkart, Blinkit, Meta, Google, Snapmint, Easebuzz, Shiprocket, Porter,
Shopflo, Other; many files a head) · Check (one voucher per bill; drawer edits bill no. / date / GSTIN / amounts / expense ledger,
Accept / Do not book) · Download (XML + 5-sheet Excel guide: Steps · Ledger totals · By head · Bills · Not in the file).
Pure client model `client/src/data/expenseVouchers/model.ts` (`HEADS` with party / expense ledger, settle kind, TDS; `detectTax`:
supplier GSTIN state vs the billed-to Heatronics GSTIN → IGST / CGST + SGST, wrong tax type flagged; transporter (`rcm`) bill with no
GST → RCM 5 %; foreign → RCM IGST 18 %; a branch GSTIN → `Purchase-Services-<STATE>`; `buildVoucher`: fees taken from a payout
(`settle: 'collection'`) credit the head's collection ledger, others the supplier's Tally ledger; TDS off the party; with the Tally
context every ledger not in the masters sends the voucher to Check; a bill number seen twice or already in Tally = Not booked) +
`exports.ts` (`tallyXml`: only ready, balanced vouchers with bill no. + date; Dr ISDEEMEDPOSITIVE Yes / negative AMOUNT; bill no.
in REFERENCE + New Ref bill allocation; no voucher number). Server `routes/expenseVouchers.ts` + pure `services/expenseVouchers.ts`:
`GET /context` (real Input IGST / CGST / SGST, RCM and TDS-by-section ledger names = the master used most on past purchases,
`taxLedgers`; every ledger name), `POST /read` (one file → Claude `READ_SYSTEM` reads EVERY bill in it → `normaliseRead`; then
`learnForBill` on 12 months of STORED Day Books: party by GSTIN else name, most-used expense ledger, TDS ledger, bill no. already
booked), `GET/PUT /month/:month` (store `expense-vouchers/<YYYY-MM>`; the page saves 1.5 s after a change). READ ONLY on Tally.
"Try sample bills" = `sampleBills()` (synthetic, never saved). Tests `server/test/expenseVouchers.test.ts`, `expenseVouchersServer.test.ts`.
**Edit + see every voucher (4 Dec 2026):** `pages/accounts/expenseVoucherParts.tsx TallyVoucher` = the voucher as Tally shows it (type, No. Auto,
date, supplier invoice, party, Dr / Cr Particulars, total, narration); editable in the drawer, read-only cards in Check → "Show as vouchers".
Hand changes = `Bill.override` (`voucherType`, `tax`, `tds` (null = none, `TDS_CHOICES`), `ledgers` by line `key`, `narration`; `mergeOverride`
drops a ledger set back to its suggestion; each `Line` keeps `suggested`); a changed voucher goes to Check once more; "Undo my changes".
Voucher types offered = defaults + the ones the stored books use (`voucherTypes`, `/context`).
**Nothing is lost (4 Dec 2026):** every upload's original is kept (`expense-vouchers/files/<month>/<fileId>`, `GET /file/:month/:id`, "Original"
in the head drawer); a file with a name already on the head is added as "name (2)", never replacing; every XML download is kept with its guide
(`POST /export/:month` → `expense-vouchers/exports/<month>/<id>` + `exports[]` on the month doc, which the month PUT never drops; `GET /export/:month/:id`)
and its bills get `exportedIn` = status "In XML": out of the next XML (no double import) until "Put back in the next XML" (confirm).
**Approval (founder, 4 Dec 2026): a person approves EVERY voucher; only approved ones go in the XML.** Model status `review` (no problem
found) / `check` (problems) / `ready` (= approved; the page's `accepted` set, saved as `accepted` on the month) / `skip` / `exported`. Step 2 is
"Approve"; drawer = Approve and next (opens the next voucher to approve) · Do not book; an approved voucher shows Remove approval; ANY edit to a
bill or its override drops its approval. Drawer order: problems → voucher as Tally shows it → read from the bill.
**Checked against the books (4 Dec 2026, Oct–Nov vouchers):** every expense bill = `Purchase-Expense` (branch-billed Amazon bills too, no
"-<STATE>" type), every credit note = `Debit Note` with NO TDS; input GST by rate (`TaxLedgers.byRate` from names like "IGST Input - 18%",
"CGST Input - 9%"; a branch ledger only when Tally has one); Porter = party "Porter", "Freight Inward - Porter/Transport", 194C, no RCM;
Delhivery = "Warranty Shipping - DelhiveryOne"; Shiprocket = "Freight Charges (Shiprocket)"; Flipkart fees against "Flipkart Seller A/c".
Fee lines: the reader returns `items` (fee lines before tax) and `learnForBill` returns `expenseLedgers`; `splitItems` puts each line on the
party's past ledger with most words in common (one Dr line per ledger), a line with no match goes on the main ledger + an issue; lines that do
not add up to the taxable value = one line. Read cache version 3.
**November end-to-end run (4 Dec 2026; the accountant's import showed an Amazon fee bill as "Sales Amazon HARYANA"):** cause = `learnForBill`
counted every voucher with the supplier's GSTIN, and the plugin's marketplace SALES vouchers carry Amazon's GSTIN. Now: only bill types
(`isBillType`: Purchase… / Debit Note / Journal; the voucher type from Purchase… / Debit Note only); the party = the one the books used for
that GSTIN (Amazon's KA GSTIN is also on a debtor ledger); learning by bill series first (`billSeries`: ADS- vs KA- / HR-) with `tdsSeen`
(Amazon fee bills: no TDS in the books, ADS bills: 194C) and `expenseLedgers` incl. the other ledgers of the same groups; `isTaxLedger` used
"cess" without a word boundary ("Processig" was dropped). Client: `rightFamily` (a learned or typed Sales / Journal type on a bill = problem,
never used from learning), `exportable` refuses a wrong family or any ledger to create and puts bills before credit notes; `reverseCharge`
on the bill → RCM at `head.rcmRate` (Porter's monthly GTA invoice, 5 % IGST: Input Igst RCM / RCM PAYABLE IGST); OIDAR / foreign supplier
that charged IGST (Shopify, GSTIN "99…") → no RCM, no ITC, GST into the expense, no TDS; `paidByCredit` (Meta "Advertising credit", no
invoice no.) → Not booked; a supplier that does not fit the head (`supplierFitsHead`: a Shopify bill in the Shopflo folder) never takes the
head's party or expense; fee-line matching shares 7-letter stems ("Processig"). `pdfText.readableText`: a scrambled text layer (Porter) goes
as the PDF. Bank vouchers: `bankFamily`; salary: Journal only. Tests "Nov run" in `server/test/expenseVouchers.test.ts`.
**XML = Tally's own export (5 Dec 2026, founder sent the export of a booked Up-series Amazon bill):** `voucherXml` writes the same layout:
OBJVIEW / PERSISTEDVIEW "Invoice Voucher View", VCHENTRYMODE "Accounting Invoice", ISINVOICE Yes, LEDGERENTRIES.LIST, STATENAME (supplier's
state from its GSTIN), PLACEOFSUPPLY + CONSIGNEESTATENAME + VCHSTATUSTAXUNIT (our registration), GSTREGISTRATIONTYPE Regular, PARTYNAME,
CONSIGNEEGSTIN, GSTREGISTRATION / CMPGSTIN / CMPGSTSTATE (confirmed by the export). Bill allocation only when the party ledger keeps bill-wise
details (`/context` `billWise`, `Ctx.billWise`, `Voucher.billWise`; "Amazon Expenses (Creditors)" has none). Lines, signs, ledgers and tags of
that bill compared one to one: all equal. Never GUID / MASTERID / ALTERID / REMOTEID. **Import fixes (5 Dec 2026, first live import):** the PARTY line
is written FIRST (Tally's invoice view takes the first ledger line as the party; with it last, the expense ledger vanished and GST was recalculated);
VOUCHERNUMBER = the supplier invoice number (founder: Purchase-Expense numbers "Automatic (Manual Override)", duplicates allowed; no number = blank).
One invoice and the monthly tool: a bill under Other bills whose books party is a head party books as that head (`headForParty`).
**8 more Tally exports (5 Dec 2026: KA / HR Amazon, ADS, Meta invoice + debit note, Delhivery, Porter, Shiprocket):** rebuilt one by one;
6 equal line for line, signs and bill allocations included. Rules taken from them: (TDS rounding superseded: founder, 5 Dec 2026, "keep the paise": every TDS = base × rate cut down to the paisa); Amazon ADS TDS goes Cr TDS
Payable 194C + Dr "TDS (Amazon)" (`Head.tdsRecover`) and the party keeps the full bill (`Voucher.tdsRecovered`); a
bill-wise party gets New Ref = full bill + a minus New Ref for the TDS; every non-party line sits on the side opposite the party
(ISDEEMEDPOSITIVE Yes with a plus amount for the TDS line of a bill); a branch-billed bill uses the same rate ledgers ("CGST Input - 9%"),
not branch ledgers; domestic reverse charge (Porter GTA) posts NO GST / RCM lines (the expense ledger carries "reverse charge applicable");
Amazon's default expense ledger = "Amazon Fees (Generic)" (no "Amazon Fees" ledger). Not copied: Porter's allocation that holds the RCM GST
(₹21,527.10 / −₹1,435.10, same net) and the Meta debit note's −₹0.45 allocation (the tool writes the full note). Tally exports are UTF-16.
**TDS link (5 Dec 2026, Bitespeed / Shopflo / Receipt / Contra exports + the 194C ones):** every 194C bill in the books carries, on the TDS
line, `TAXOBJECTALLOCATIONS` (CATEGORY = nature of payment, TAXTYPE TDS, PARTYLEDGER, EXPENSES, REFTYPE New Ref, SUBCATEGORY Income Tax with
DUTYLEDGER, TAXRATE, ASSESSABLEAMOUNT, TAX); `exports.ts tdsLinkXml` writes the same (`TDS_NATURE`: 194C "Payment to Contractor-194C", 194H
"Commission/Brokerage - 194H"; Flipkart names the ad ledger and the ad lines as the base, `Voucher.tds.base`). A section and rate with no nature in the map gets no link (the export of Shopflo / Bitespeed shows only a stub on the party line with category 194H: their party masters carry
nature 194H while the TDS ledger is 194J; Blinkit's master too, with no TDS). Never TAXNAME (an internal id). Each expense line the TDS is on (Flipkart: the ad lines) also carries `TDSEXPENSEALLOCATIONS` (NATUREOFPAYMENT +
TDSASSESSABLEVALUE = the line's signed amount, as the Delhivery export): without it Tally asked "TDS Nature of Payment Details" on the expense
line of the first sent voucher (Snapmint 52592, 5 Dec 2026).
**194J technical (founder, 5 Dec 2026):** Tally now has nature "TDS - 194J (Technical Services)" (2 %) and ledger
`TDS Payable - 194J(Technical Services)` (no space before the bracket). Shopflo, BiteSpeed, IVR (`Head.tdsLedger`) and any 194J 2 % bill post
there with the link (`TDS_NATURE['194J@2']`, `natureOf`), even when past vouchers used "TDS Payable - 194J (Professional)" (10 %, nature
"194J-Legal/Professional Charges", `194J@10`; a 194J 10 % bill always posts to "TDS Payable - 194J (Professional)", `TDS_194J_PROF`). Older bills on the Professional ledger: re-link later (Tally audit task). Calendar v8.
TDS per head checked on the 31 Oct 2026 Day Book: 194C 2 % Meta, Google, Porter, Shiprocket, Delhivery; 194H 2 % Snapmint and Easebuzz (Easebuzz had none before). **Flipkart, Blinkit, Shopflo exports (5 Dec 2026):** Flipkart fee bill = party "Flipkart Seller Account" (not "Seller A/c"), lines Fixed
Fees-Flipkart / Flipkart -Commision Fees / Flipkart Ad Services Fee; TDS 194C 2 % on the AD lines only (`Head.tdsOnAds`, founder 5 Dec 2026: commission and fees carry no TDS under 194-O / CBDT Circular 20/2023, ads do; the books had none); Blinkit = the state party "Blink Commerce Private Limited
(<State>)" (found by GSTIN), NO TDS; Shopflo = 194J 2 % with paise (₹184.94). Fee-line words: "Ad",
"Ads", "Advertising", "Marketing" = one word (`wordsOf`), and an item named exactly like a ledger takes it. All 3 rebuilt: Flipkart same,
Blinkit same lines (the books' bill reference also clears a UP credit note), Shopflo differs only by the TDS paise.
**BiteSpeed, IVR, parity (5 Dec 2026):** head `bitespeed` = the books Apr–Nov 2026 (party "Actartly Technology Pvt. Ltd. (Bite Speed)",
Dr Bitespeed Communication Charges, IGST, 194J 2 %; plan lines → "Bitespeed Subscription" via `Head.extraLedgers`); head `ivr` (invoice
from Krishna, CX) `confirmed: false`: no IVR voucher in the books, party guessed "Cityline Telecommunications Private Limited" (UP creditor,
0 vouchers), ledger "IVR Charges" to create, TDS to confirm. The 3rd expense task checklist (`closeCalendar.ts`, `CALENDAR_VERSION` 7) and
the Accounts Handbook (c27 table, each vendor's TDS line, the TDS rule callout) say the same TDS rule as `HEADS`: keep them in step when a head changes.

**Porter always RCM, TDS rate from the ledger, XML history view (5 Dec 2026):** a head with `rcmRate` (Porter GTA) is ALWAYS domestic reverse
charge in `detectTax`: Porter's invoice prints the 5 % GST we pay on RCM (total = taxable), so no input GST line, party = taxable − TDS; a bill
that adds GST to its total is flagged. TDS rate follows the TDS ledger (`tdsRuleOfLedger`: 194J (Professional) 10 %, (Technical Services) 2 %):
a party learned on the Professional ledger gets 10 % (was a flat 2 %); a TDS ledger picked by hand sets the rate; a choice from the TDS list
drops a hand ledger (`mergeOverride`). The TDS line is a list of Tally's "TDS Payable …" ledgers (`TallyVoucher ledgers`). "XML files
downloaded" on Expense / Bank / Salary vouchers = `components/accounts/ExportHistory.tsx`: foldable (localStorage `mis.exports.open.<tool>`),
newest first, a row opens a drawer with every voucher read back from the stored XML (`data/tallySend/xmlVouchers.ts parseTallyXml`: type,
number, date, reference, party, UTR, Dr / Cr lines, bill refs, narration; search). Tests `xmlVouchers.test.ts`, `expenseVouchers.test.ts`.

**Meta bills dated the day before (founder, 5 Dec 2026):** Meta dates each bill the day after the spend, so `Head.billDayBefore` (meta) makes
`Voucher.date` = bill date − 1 (XML DATE / EFFECTIVEDATE, send check; REFERENCEDATE keeps the bill date; credit notes keep their date). With the
month being booked (`buildVouchers(..., month)`), a voucher dated in an earlier month (the bill of the 1st) is `otherMonth` → Not booked ("belongs
to October"), never approved. October's books still carry each bill on its own date (rule from November). Calendar v9, handbook c27, prompt.

**Store probe retries (5 Dec 2026):** a new Cloud Run instance whose metadata server did not give the project in time settled on the local
file store for good, so every connector read "Not connected" (Send to Tally disabled with Tally open). `resolveStore` now retries that case
like a failed probe (`STORE_RETRY_MS`, only with `K_SERVICE`); `POST /api/connectors/refresh-store` re-probes at once. The Send button reads its
status again on window focus.

**TDS sync after each Tally poll (5 Dec 2026):** `tds-sync.yml` and `slot-auto-pull.yml` have failed on EVERY run: the repo secret
`MIS_AUTO_PULL_TOKEN` is not set (the job stops at "Repo secret MIS_AUTO_PULL_TOKEN is not set"), so no scheduled TDS sync or auto-pull
ever reached the app. `POST /api/tally/poll` (open path, works) now calls `scheduledSync()` after its answer (when Tally is configured),
so the TDS full-year re-read goes on every poll. Set the repo secret (= Secret Manager `mis-auto-pull-token`) to get the 15-min TDS runs
and the daily auto-pull.

**Credentials read again, last good Tally connection (5 Dec 2026, founder: "the sync if i click gives up"):** on Cloud Run some instances
read the Tally card as empty (TDS sync and day check "Add the host on Setup") while the P&L poll on another instance reached Tally.
`credentialStore.getEffectiveCredentials`: an empty or failed stored read on Cloud Run re-probes the store once (`refreshStore`, at most once a
minute per connector) and reads again; the plain connection fields in `LAST_GOOD_FIELDS` (Tally host / port / company, no secrets) are kept in
the ingest store `connectors/last-good-<id>` after every good read and used when an instance reads none; removing the card clears that copy.

**Meta credit memos (5 Dec 2026, founder: "ambiguous on every debit note"):** a Meta credit memo PDF = page 1 the memo ("Refunded X INR",
Subtotal, IGST, original invoice ID / date), then the ORIGINAL tax invoice reprinted under the same memo ID with the original's total: the
reader mixed them (two totals for one number = ambiguous). `services/expenseVouchers.ts metaCreditMemo` reads page 1 from the text layer by
rule (no Claude, not cached): credit note, amounts from page 1 (no Subtotal line = split at 18 %), `againstBill` = "ADS" + the original ID;
the reprint is ignored. The READ_SYSTEM prompt says the same for scans. Test `metaCreditMemo.test.ts`.

**Dates, remove a voucher, read again (5 Dec 2026):** Approve list has a Date column (voucher date, bill date under it when they differ), the pick
list and voucher cards show the voucher date. The head drawer lists each file's bills (bill no., date, ₹, status; select = the voucher drawer) and
"Read again" (from the stored original; off when a bill of the file is in an XML / Tally). "Remove voucher" in the voucher drawer = double lock
(confirm, then type the bill number); refused for a voucher in an XML or sent to Tally. Not booked filter: tick boxes + Select all + "Remove selected"
(`removeMany`: confirm with count and ₹, then type the count; vouchers in an XML / Tally are never removed). A file left with no bill after a remove also leaves the Upload step (`dropEmptyFiles`; original kept).

**Flipkart lines (5 Dec 2026):** fee-line words collapse doubled letters (`wordsOf`: "Commission" = Tally's "Commision"), so the Commission
line no longer falls on Fixed Fees; `Head.itemLedgers` (Flipkart: delivery / shipping / courier → "Flipkart Delivery Charges", to create in
Tally) is checked first, also for a one-line bill (Flipkart India's Delivery Charges bill, 5 % GST, went to Commission). Calendar v10.

**Flipkart one-line bills, reload ledgers, live "in Tally" (5 Dec 2026, founder: "delivery charges still go into some ledger … reload the
ledgers and allow us to move ahead; sometimes we delete but it is not up to date"):** `normaliseRead` keeps a single fee line (it dropped
it, so a Flipkart "Delivery Charges" bill fell on the commission ledger) and the reader prompt asks for every line; Flipkart files only are
read once more (`cacheVersion` 4). "Already in Tally" = `/context` `booked` (`bookedRefs`: live bill vouchers of the stored books by
supplier invoice no.) matched on every load (`model.ts bookedIn`: same bill no. + party ledger or GSTIN), never the `learned.booked` flag
saved when the file was read (now only a fallback with no context). `POST /api/expense-vouchers/refresh {days}` (READ ONLY) reads the
ledger masters again (`pullBooks masters`) and up to 6 days live (`pullDay`), kept in `expense-vouchers/live-days` and used over the stored
copy until a newer stored copy (`withLiveDays`). Page: "Reload ledgers from Tally" on "Ledgers to create", "Check Tally again" on Not
booked and in the drawer of a bill the books hold. Tests in `server/test/expenseVouchersServer.test.ts`.

## Send to Tally (founder, 5 Dec 2026: "build this but keep it deactivated, I will activate it later")
The ONLY path in the MIS that writes to Tally: `server/src/connectors/tally/send.ts` (own sender `postVoucher`; every other request still
goes through the read-only `post()` guard). OFF by default: store `tally/write-switch {enabled}`, turned on / off only by an admin
(`TALLY_WRITE_ADMINS`, default hargun@heatronics.in = `req.htxUser`), from the "i" next to the button; env `TALLY_WRITE=off` wins over the
switch. Rules: (1) only the vouchers the page's XML would hold (approved; `client/src/data/tallySend/items.ts`, one envelope each), the
person confirms count + ₹; (2) the server reads each date LIVE (`pullDay`) and skips a voucher already booked (`alreadyBooked`: same
reference + party, or type + party + date + amount ±₹1, also against vouchers made earlier in the same send); a date Tally does not answer
for = not sent; (3) `assertVoucherCreateOnly`: Import Data / Vouchers, exactly one VOUCHER ACTION="Create", no master tags (LEDGER, GROUP,
VOUCHERTYPE, STOCKITEM, TDL …), no GUID / MASTERID / REMOTEID / ALTERID, no alter / delete / cancel; (4) log `tally/send-log/<id>` +
`tally/send-index` (who, items, Tally's answer `parseImportAnswer`: CREATED / ALTERED / ERRORS / LINEERROR); (5) a failed voucher stays on
the page with Tally's error; (6) Tally closed or off = button disabled, XML download unchanged. Runs as an in-memory job inside
`withTallyLock` (wait 25 s, page polls). Routes `GET /api/tally/send/status`, `PUT /send/switch`, `POST /send {tool, month, items}`,
`GET /send/job/:id`, `GET /send/log`. Button `components/accounts/SendToTally.tsx` on Book an invoice, Expense vouchers, Bank vouchers and
Salary vouchers; created vouchers get the same record as a download (`saveExport` → "In XML", out of the next XML and send). Test
`server/test/tallySend.test.ts`. **Day check fallback (5 Dec 2026, first live try: "Tally did not answer for 2026-11-30"):** the live day read
gets 90 s and one more try; when Tally still does not answer, a stored copy of that day read in the last 6 h (`storedDay`: partial file, else
the stored month; `STORED_MAX_AGE_MS`) stands in, plus every voucher the MIS created in its last 30 sends (`sentBefore`, ONLY with a stored copy: a live read is the truth, so a voucher deleted in Tally is sent again); the result says which
copy was used. Older or no copy = not sent, with Tally's error and what to do. Voucher rules (TDS by head, 194J technical vs professional)
are the same in the expense tool, the booking assistant prompt, the expense advisor, `expenseMap.ts`, the handbook and the task checklist.
**Send goes first (5 Dec 2026: a send waited ~minutes behind the poll's books sweep inside `withTallyLock`):** a send takes the lock through
`yield.ts asPriority`; while it waits, the poll's month loop, its books sweep (not started, or stopped between days) and the statements pull
stop at their next safe point (`sendWaiting`, all resumable). UNVERIFIED until the first live send: Tally's answer tags over HTTP for an import.

## Bank vouchers (`/accounts/bank-vouchers`, founder 4 Dec 2026; opens from Expense vouchers, palette-only)
Bank statement → the Payment / Receipt / Contra vouchers Tally does not have → Tally XML + check guide. READ ONLY on Tally.
Header tabs = 3 steps: Statement (upload Excel / CSV per bank ledger; month table statement vs Tally: lines, in / out, matched,
reconciled, not in Tally, in Tally only, closing balance) · Approve (one voucher per unmatched line; drawer = Approve and next,
Do not book, Book this line, Remove approval; any change drops the approval) · Download (XML + 5-sheet guide: Steps · By month ·
Vouchers · Not in the file · In Tally not on statement; every XML kept, its lines stay out of the next XML until "Put back").
Pure client: `client/src/data/bankVouchers/parse.ts` (header found by its words: Central Bank, HDFC, ICICI, Amount + Dr/Cr; day-first
dates; line id = hash, a line read twice is kept once), `model.ts` (`matchLines`: same bank, amount ±₹0.5, Tally date 7 days before
to 3 days after, UTR in the narration first, then the Tally bank date, then nearest; `monthRows`; `suggest`: plugin payouts
(Easebuzz, Shiprocket, Snapmint, Amazon, Flipkart) = Not booked, own-bank transfers = Contra (money in from our own bank = Not
booked: book it from the paying bank), ATM / cash = Contra to cash, an open party bill of the amount (or after TDS 1 / 2 / 10 %)
= Payment / Receipt to the party Agst Ref, bank charges ≤ ₹25,000, learned payee words, and a party with booked bills wins over
its expense ledger; `buildBankVoucher`), `exports.ts` (BANKALLOCATIONS with BANKERSDATE = statement date, UNVERIFIED until the first
import). Server `routes/bankVouchers.ts` + pure `services/bankVouchers.ts` (`bankLedgers`, `bankLines` with bank date / UTR,
`learnRules`, `openBills`): `GET /context`, `GET /lines?bank=`, `GET/PUT /work/:bank` (store `bank-vouchers/<slug>`), `POST/GET
/file/:bank(/:id)` (originals kept), `POST/GET /export/:bank(/:id)`. Statement months whose Day Books are not stored go to Check.
Test `server/test/bankVouchers.test.ts` (synthetic data).
**Like the books (5 Dec 2026, October Day Book 29–31 Oct):** Payment = Accounting Voucher View, narration = the bank statement
line as it is, UP registration tags (GSTREGISTRATION / CMPGSTIN / VCHSTATUSTAXUNIT), PARTYLEDGERNAME = the party when the other side
is a party ledger (Sundry / bill-wise / bank), else the bank (an expense or a salary ledger); ISPARTYLEDGER Yes on bank and party
lines, No on an expense line; the bank line's BANKALLOCATIONS = DATE, INSTRUMENTDATE, BANKERSDATE, TRANSACTIONTYPE Others,
PAYMENTFAVOURING + BANKPARTYNAME (the other ledger), INSTRUMENTNUMBER = UTR (`utrOf`: reference column, else the number after IMPS /
UPI / NEFT / RTGS, else the longest 10+ digit run), PAYMENTMODE Transacted. Never GUID / UNIQUEREFERENCENUMBER / VOUCHERNUMBER. The
Receipt 283 export (5 Dec 2026) = the Payment layout. Contra 9 export: the paying (Cr) bank first and in PARTYLEDGERNAME,
PAYMENTFAVOURING = the company on both bank lines, no BANKPARTYNAME. UTR keeps its bank letters ("/XUTR/HDFCH…", "…-IN1260…"). Money in:
the sender part of "NEFT CR-<IFSC>-<sender>-<us>-…" decides "our own account" (our name as receiver is not a transfer).


## Book pages (founder, 4 Dec 2026)
Menu item "Book voucher" (founder, 5 Dec 2026; was "Book an invoice"). ONE row of header tabs (`pages/booking/bookTabs.ts BOOK_TABS`): One invoice (`/booking-assistant`) · Monthly expense vouchers ·
Bank vouchers; each page's steps are a ViewSwitch under the header. Book an invoice = "Upload and make XML" (`pages/booking/InvoiceXmlPanel.tsx`:
same reader + model as expense vouchers, approve each voucher, XML + guide; work kept in localStorage `mis.book-invoice.v1`) | "Ask how to book"
(the old assistant, `?view=ask`). Expense vouchers reads 3 files at a time (`READ_AT_ONCE`), shows "Reading the files" (now / next / done with
bills, ₹, time, failed + Try again) and Approve / Download stay shut until every file is read. **Token use:** `routes/expenseVouchers.ts /read`
reuses the stored answer for the same file (`expense-vouchers/read-cache/<sha256>`), reads a PDF with a text layer from its text
(`client/src/utils/pdfText.ts`, pdf.js in the browser) with `claude-haiku-5-5` (`EXPENSE_READ_TEXT_MODEL`), and scans / photos with
`claude-sonnet-5-5` (`EXPENSE_READ_MODEL`), never the default Opus. The original file is always kept.
**Bill reading fixes (4 Dec 2026, November files):** credit notes (Amazon "-C-" numbers, Meta credit memos, minus amounts, reader
`docType` credit note) = `Bill.credit` / `isCredit` → Debit Note voucher, every line on the other side, Agst Ref the original bill
(`againstBill`), minus in head totals; the same number on more pages of ONE file = one bill (`normaliseRead`); a branch-GSTIN bill is
not a problem (branch voucher type + branch input GST ledgers `TaxLedgers.byState`, names ending "-<STATE>"; none found = Check); a
reader note sends a voucher to Check only below confidence 0.9; GST % check skipped under ₹10 taxable; Delhivery head added; Blinkit
payout Excel files are not bills (PDF tax invoices only). Read cache version 2 (old answers are read again once).
**Pick, ambiguous, paise (4 Dec 2026):** Download step = `PickList` (tick all, a whole head, or single approved vouchers; `unpicked`
set); the XML, the guide and "In XML" marks cover only the ticked ones. Status `ambiguous` (reader confidence < 0.9, or the same
bill number again with another amount; same amount = Not booked) has its own filter; a person decides. Voucher amounts show paise
(`utils/money.ts inrExact`), never ₹0 for 5 paise. Heads with no file show "Pending" + one line naming them. Book an invoice opens
on "Ask how to book" (`?view=xml` = upload).

## Salary vouchers + voucher tools on Tasks (founder, 4 Dec 2026)
`/accounts/salary-vouchers` (4th Book tab, palette-only): salary sheet (Excel / CSV; header found by its words: name, earned gross over the
rate, basic, employee PF / ESI (employer columns ignored), TDS, PT, advance, other, net; total rows skipped) + advances sheet (recovery this
month, used when the sheet has no advance) → ONE Journal dated the last day: Dr salary expense (department ledgers optional), Cr employee PF,
ESI, TDS 192, PT, other, advance (the employee's own advance ledger when Tally has one), net pay (one Salary Payable, or each employee's own
ledger). Directors / off-roll staff left out by the leave-out list (default Hargun, Jagjit) or by unticking. Employer PF / ESI and the
Jitin & Co. / Saurabh JVs are NOT in it (own task, by hand). Pure `client/src/data/salaryVouchers/model.ts`; server `routes/salaryVouchers.ts`
(store `salary-vouchers/<YYYY-MM>`, `salary-vouchers/settings` = ledgers kept for next month on Approve, originals + XML history) + pure
`services/salaryVouchers.ts salaryLedgerPicks` (ledgers past salary Journals used). Test `server/test/salaryVouchers.test.ts` (synthetic).
**Like the books (4 Dec 2026, checked on the November sheet):** the books book salary as ONE Journal per employee ("Journal - Manf.
Salary"; office staff once "Jounral - Office Salary", typo matched): Dr Manufacturing Wages / Salary and Wages, Cr EPF Payable, ESI Payable,
Late Coming Deduction (MISC), Cr the employee's ledger; an advance is NOT in the Journal (it sits as a Dr on the employee ledger, the payment
is the net). `salaryLedgerPicks` learns `onePerEmployee` + `patterns` (each employee ledger's last salary Journal: type, expense, PF, ESI,
late) → `buildSalaryVoucher` with `onePerEmployee` returns `parts` (one Journal each; `lines` = their sum), `salaryXml` writes one VOUCHER
per part. Reader: two-row headers ("DEDUCTIONS" / "NET" over the column), basic earned = the last Basic column, MISC, EC, PD;
`pickSalarySheet` reads the "ON ROLL SALARY SHEET" of a workbook (off-roll / contractor sheets are not booked per employee).
`employeeLedger`: near spellings (doubled vowels, v / w), bracket words ignored, advance ledgers never; two fits = the one with last
month's Journal, else "Pick one" (`ledgerFor` by hand on the page).
**Tasks (calendar v5):** `live` panels (`pages/work/VoucherTaskPanels.tsx`): 3rd expense invoices → `expense-vouchers`, weekly bank + 4th
banks → `bank-vouchers`, 5th salary → `salary-vouchers` (each shows that month's work + opens the tool with `?month=` / `?bank=`); new task
`cal-m05-statutory-jv` "Employer PF and ESI, and the Jitin and Saurabh JVs" (by hand, after the salary task). `LIVE_KINDS` in workStore.ts.
**Salary → Bulk payments (founder, 4 Dec 2026: "salary booking should work in tandem with bulk payments"):** step 4 "Pay" on Salary vouchers
(`pages/accounts/SalaryPayPanel.tsx`, pure `data/salaryVouchers/pay.ts`, test `server/test/salaryPay.test.ts`). The salary sheet's bank columns
(account as text, IFSC) are read into `Employee.account` / `ifsc`. Each employee links to a saved ICICI payee: the choice on the page (`payLinks` on the
month doc; a `new|<account>|<ifsc>` id follows its account once CIB gives the payee its own id), else the same account, else a clear name (≥ 0.85, 0.1 above
the next; never a name to a different sheet account). States: Ready to pay (Active) · Bank details saved (Pending registration) · Sent to ICICI · not Active
· No bank details. "Add bank details" → `POST /api/payments/payees/add` (pure `addPayees` in routes/payments.ts: checked, an account already on the list is not
added, saved as "Pending registration" with email / mobile / from); "Download payee file" = Bene_Reg_Format of the pending ones → `POST /api/payments/payees/sent`
("Sent to ICICI"); a CIB payee upload (`PUT /payees`, `mergeUpload`) keeps pending payees CIB does not hold yet. "Download payment file" (voucher approved
first) = the Bulk payments file for Active payees only, net pay, remark "Salary <Mon YYYY>", saved as a normal batch (`note`) + `POST
/api/salary-vouchers/pay-batch/:month` (`payBatches` on the month; a second file asks first). Bulk payments → New payees: "Save to the payee list" (same
pending flow) + "Waiting for ICICI" table with its payee file. Shared client calls `data/payments/api.ts`; debit account = the same localStorage key.
**Only Tally's own masters (founder, 4 Dec 2026: "you will not create new voucher types or ledgers"):** every voucher tool takes ledgers from
the Tally masters (Tally health) and voucher types from the stored Day Books (`voucherTypes` = every type used, 12 months; the voucher type is a
select, never free text). Expense vouchers: voucher type = the party's past type (`Learned.voucherType` / `creditType`) → `Purchase-Expense<-STATE>`
→ `Purchase-Expense` (credit notes: Debit Note); head ledgers = the Accounts Handbook names (3rd expense task checklist), matched to the masters by
`resolveLedger` (case, punctuation, "A/c", "Pvt Ltd" ignored); a ledger Tally lacks is never made: `Voucher.toCreate` → "Ledgers to create in
Tally" panel on Approve (also Salary vouchers `toCreate`); Other bills with no past voucher = "Pick the expense ledger". Approve list + Download
pick list group "By party". Bank / Salary: a voucher type Tally lacks = Check.

## Employees / HRMS (`/hr`, sidebar Admin; founder 5 Dec 2026)
One list of on-roll, off-roll and contractor staff (off-roll kept under their OWN names: no masking under other employees), header tabs
People · Attendance · Salary · Advances. Pure model `client/src/data/hrms/model.ts` (test `server/test/hrms.test.ts`, synthetic people):
- **Pay = Jitin & Co.'s sheet rules (checked on the Oct 2026 sheet to the rupee):** PD = present (half day ½) + WO + HO + paid leave; earned
  part = rate × PD ÷ days in month, each part rounded; hourly = gross rate ÷ days ÷ 8; minutes → hours `otHours` (whole hours, 30–44 min
  = ½, ≥ 45 = 1, sign kept); + hours = INC, − hours = MISC (late cut); EPF = round(12 % × earned basic); ESI = ceil(0.75 % × earned BASIC)
  (Jitin's basis; the ESI Act uses wages incl. HRA: confirm with Jitin before changing `PayRules`); off-roll / contractor no PF / ESI;
  contractor rows carry no advance (paid by Samarth; the rows only check its bill).
- Attendance `hrms/attendance-<YYYY-MM>` {marks: id → codes P A HD WO HO CL EL LWP, minutes: id → ±min}; blank month = Sundays WO +
  settings holidays HO; "Read Jitin sheet" (`readAttendanceSheet`: numbers = present with minutes, A/P = HD, A+90 = A, names matched incl.
  "Vishaka (Jyoti)"); Download = his layout. Saves 1 s after a change; refused while the month's salary is locked.
- Advances `hrms/advances` (paid by Bank / Cash / Director personal; recovery from a month, ₹ a month or all at once; hand repayments) →
  `advanceLedger` / `advanceDeduction` / `advanceBalance`. Pay month `hrms/pay-<YYYY-MM>` {adjust: arrear / other deduction, locked}.
- Salary tab: Excel in Jitin's layout (5 sheets), off-roll wage register (signature column; book ONE cash voucher to the off-roll wages
  ledger), payslips, "Check against Jitin sheet" (net per name ±₹1), **"Send on-roll to Salary vouchers"** = `toVoucherEmployees` →
  `POST /api/hrms/to-salary-vouchers/:month` writes the Salary vouchers month doc's employees (refused when that voucher is approved / in XML).
- People: `hrms/people` {employees, settings}. Aadhaar: ONLY the last 4 digits as data (`cleanEmployee` strips the rest); scans
  `hrms/files/<empId>/<docId>` (unlink keeps the file). Required documents by type (`requiredDocs`: PF / ESI forms only when on).
  Status Joining → Active (docs) → On notice (exit started) → Left. Only a Joining record with no documents can be deleted.
- Letters `client/src/data/hrms/letters.ts`: full A4 HTML on the letterhead (Plot 18, Sector 140A; CIN / GSTIN / PAN), printed in a new tab
  (`utils/printHtml.ts`): joining checklist, application (no caste / religion), offer, appointment + CTC annexure, joining report, nomination,
  PF and ESI details for Jitin, confirmation, probation extension, resignation acceptance, no dues, F&F statement + receipt, relieving,
  experience, payslip. Hindi for the worker forms. One notice period / probation from the record (the old kit's offer and appointment
  letters disagreed). Government forms (PF 11, PF 2, ESIC 1, Gratuity F) print blank from the Drive joining kit.
- F&F `fullAndFinal`: last month NET pay (its advance recovery already taken) + EL × basic ÷ 26 (leave policy) + gratuity (≥ 5 years,
  15 ÷ 26 × basic × years, ≥ 6 months = a year) + bonus due − notice not served (gross ÷ 30 a day; resigned / absconded) − advance balance.
- **Upload people** (People tab "…" menu / empty state; `pages/hr/UploadPeopleModal.tsx`, pure `data/hrms/bulk.ts readPeopleWorkbook`, test
  `server/test/hrmsBulk.test.ts`): Jitin's monthly workbook as it is (its ON ROLL / OFF ROLL / CONTRACTOR SALARY SHEET; attendance and ex gratia
  sheets ignored; on-roll first so off-roll gets the next free codes; header "DESIGANTION" is his spelling; a skill word there = Grade, a post =
  Designation; the RATE block, not the earned block; EPF / ESI > 0 = PF / ESI on; new = Active, no DOJ / grade / department guessed) or the
  template (`templateSheet` + "How to fill"; new = Joining). Match by EC, else name; an update only fills given cells (never empties; documents,
  exit, status untouched); same EC twice in a file = second skipped. Preview New / Update / No change, then `POST /api/hrms/people/bulk`.
- **Off-roll cash pay** (Salary tab → "Pay in cash", `pages/hr/CashPayModal.tsx`, pure `data/hrms/cash.ts`, test `server/test/hrmsCash.test.ts`;
  founder 5 Dec 2026: "ask us to withdraw cash", ICICI): each off-roll net rounded to the nearest ₹10 (`roundTo10`, half up); total = "Withdraw
  from ICICI" with the note count (`notesFor` per person and in all, ₹500 down to ₹10); the difference (`carry` = net − paid) goes into next
  month's pay (`carryFrom` → `buildPayroll(..., carry)`: + = arrear, − = other deduction; the page reads the previous month's pay doc). Cash pay
  sheet on the letterhead (`cashSheetHtml`, signature / thumb column); Tally XML `cashXml` = Contra (Dr cash, Cr ICICI) on the withdrawal day +
  Payment (Dr off-roll wages, Cr cash) on the pay day; ledgers from the Tally masters (`pickCashLedgers`, choice kept in `settings.cash`).
  "Mark cash paid" (`PUT /api/hrms/pay/:month/cash`, month must be locked; `{cash: null}` clears) stores `cash` on `hrms/pay-<month>`.
  Calendar v6 task `cal-m05-offroll-cash` (5th, after the salary).
- Routes `server/src/routes/hrms.ts` (login only, change log `hrms/log`). People data never in the repo, logs or the MCP.
