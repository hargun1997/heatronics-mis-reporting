// The Express app (routes + login gate), without listen() — index.ts starts it; tests import it.
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import path from 'path';
import { fileURLToPath } from 'url';

// Routes
import dictionaryRoutes from './routes/dictionary.js';
import checklistRoutes from './routes/checklist.js';
import misRoutes from './routes/mis.js';
import driveRoutes from './routes/drive.js';
import expenseBookingRoutes from './routes/expenseBooking.js';
import sopVisualsRoutes from './routes/sopVisuals.js';
import monthCloseRoutes from './routes/monthClose.js';
import connectorRoutes from './routes/connectors.js';
import tallyRoutes from './routes/tally.js';
import productMapRoutes from './routes/productMap.js';
import paymentsRoutes from './routes/payments.js';
import tdsRoutes from './routes/tds.js';
import gstRefundRoutes from './routes/gstRefund.js';
import ingestRoutes from './routes/ingest.js';
import chatRoutes from './routes/chat.js';
import usageRoutes from './routes/usage.js';
import aiUsageRoutes from './routes/aiUsage.js';
import todayRoutes from './routes/today.js';
import misBridgeRoutes from './routes/misBridge.js';
import cashRoutes from './routes/cash.js';
import issuesRoutes from './routes/issues.js';
import stockRoutes from './routes/stock.js';
import ownershipRoutes from './routes/ownership.js';
import workRoutes from './routes/work.js';
import reportRoutes from './routes/report.js';
import bookingAssistantRoutes from './routes/bookingAssistant.js';
import expenseVouchersRoutes from './routes/expenseVouchers.js';
import bankVouchersRoutes from './routes/bankVouchers.js';
import salaryVouchersRoutes from './routes/salaryVouchers.js';
import hrmsRoutes from './routes/hrms.js';
import priceFloorsRoutes from './routes/priceFloors.js';
import roundPlannerRoutes from './routes/roundPlanner.js';
import planningRoutes from './routes/planning.js';
import expensesRoutes from './routes/expenses.js';
import { htxGate } from './htxGate.js';
import { HTX_PAGES } from './htxPages.js';
import { portalManifest } from './portalManifest.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Middleware
// gzip every response over 1 KB (JSON APIs and the built JS / CSS): Live MIS loaded 1.2 MB of raw JSON and 0.7 MB of raw JS.
app.use(compression({ threshold: 1024 }));
app.use(helmet({
  contentSecurityPolicy: false // Disable for development with React
}));
// Public API list for the portal's Systems map — before the login gate on purpose (static, no data).
app.get('/.well-known/portal.json', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=60').json(portalManifest);
});
// Heatronics login: every page and API needs a portal.heatronics.in login (see htxGate.ts).
app.use(htxGate({
  portal: 'mis',
  host: 'mis.heatronics.in',
  catalog: HTX_PAGES, // People & teams on portal.heatronics.in: which pages each person may open
  openPaths: [
    '/api/work/reminders/run',      // hourly GitHub Actions cron (.github/workflows/task-reminders.yml)
    '/api/ownership/reminders/run', // reminder scheduler
    '/api/expenses',                // read by production.heatronics.in; checks EXPENSES_API_TOKEN when set
    '/api/tally/poll',              // GitHub Actions every 30 min (.github/workflows/tally-poll.yml); status only, no figures
    '/api/connectors/auto-pull/run', // GitHub Actions daily (.github/workflows/slot-auto-pull.yml); once-a-day run, counts only
    '/api/tds/sync/run',            // GitHub Actions hourly (.github/workflows/tds-sync.yml); own token, once-a-day TDS invoice sync, counts only
  ],
}));
app.use(cors());
app.use(morgan('combined'));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// API Routes
app.use('/api/dictionary', dictionaryRoutes);
app.use('/api/checklist', checklistRoutes);
app.use('/api/mis', misRoutes);
app.use('/api/drive', driveRoutes);
app.use('/api/expense-booking', expenseBookingRoutes);
app.use('/api/sop-visuals', sopVisualsRoutes);
app.use('/api/month-close', monthCloseRoutes);
app.use('/api/connectors', connectorRoutes);
app.use('/api/tally', tallyRoutes);
app.use('/api/mis', productMapRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/tds', tdsRoutes);
app.use('/api/gst-refund', gstRefundRoutes);
app.use('/api/ingest', ingestRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/usage', usageRoutes);
app.use('/api/ai/usage', aiUsageRoutes);
app.use('/api/today', todayRoutes);
app.use('/api/mis/bridge', misBridgeRoutes);
app.use('/api/cash', cashRoutes);
app.use('/api/issues', issuesRoutes);
app.use('/api/stock', stockRoutes);
app.use('/api/ownership', ownershipRoutes);
app.use('/api/work', workRoutes);
app.use('/api/report', reportRoutes);
app.use('/api/booking-assistant', bookingAssistantRoutes);
app.use('/api/expense-vouchers', expenseVouchersRoutes);
app.use('/api/bank-vouchers', bankVouchersRoutes);
app.use('/api/salary-vouchers', salaryVouchersRoutes);
app.use('/api/hrms', hrmsRoutes);
app.use('/api/price-floors', priceFloorsRoutes);
app.use('/api/round-planner', roundPlannerRoutes);
app.use('/api/planning', planningRoutes);
app.use('/api/expenses', expensesRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Serve static files from React build in production
if (process.env.NODE_ENV === 'production') {
  // In Docker, the path is relative to the app root
  // In local development with npm run build, it's relative to server/dist
  const clientBuildPath = process.env.CLIENT_BUILD_PATH
    || path.join(__dirname, '../../client/dist');

  console.log(`Serving static files from: ${clientBuildPath}`);
  // Vite's /assets files carry a content hash in their name: cache them for a year (a missing one is a 404, not
  // index.html). index.html (and anything unhashed) is revalidated on every load so a deploy is picked up at once
  // (the page chunks are lazy: App.tsx).
  app.use('/assets', express.static(path.join(clientBuildPath, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(clientBuildPath, { index: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

  // Handle React routing - serve index.html for all non-API routes
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientBuildPath, 'index.html'));
    }
  });
}

export default app;
