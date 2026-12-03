import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';

dotenv.config();

import campaignRoutes from './routes/campaigns';
import contactRoutes from './routes/contacts';
import callAttemptRoutes from './routes/callAttempts';
import whatsappRoutes from './routes/whatsapp';

const app = express();

// ─── CORS ─────────────────────────────────────────────────────────────────────
const allowedOrigins: RegExp[] = [
  /localhost:\d+$/,          // local dev (web + vite)
  /\.vercel\.app$/,         // deployed web app
  /\.expo\.dev$/,           // Expo Go
  /^exp:\/\//,              // Expo Go custom scheme
  /^https:\/\/exp\./,       // Expo updates
];

if (process.env.WEB_URL) {
  allowedOrigins.push(new RegExp(process.env.WEB_URL.replace(/https?:\/\//, '').replace(/\./g, '\\.')));
}

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, downloads)
    if (!origin) return callback(null, true);
    const allowed = allowedOrigins.some((p) => p.test(origin));
    if (allowed) return callback(null, true);
    return callback(null, false); // reject silently, no error thrown
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ─── Body limits ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ─── Rate limiting ────────────────────────────────────────────────────────────
// General API: 200 requests per minute per IP
app.use('/api', rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  message: { error: 'Too many requests — please slow down' },
}));

// Upload/parse endpoints are heavier: 20 per 5 minutes
const uploadLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  message: { error: 'Too many uploads — please wait a few minutes' },
});

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/campaigns/preview', uploadLimiter);
app.use('/api/campaigns/upload', uploadLimiter);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/call-attempts', callAttemptRoutes);
app.use('/api/whatsapp', whatsappRoutes);

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── 404 for unknown routes ───────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ─── Error handler ────────────────────────────────────────────────────────────
app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.stack);
  // Never leak stack traces to clients
  res.status(err.status || 500).json({ error: 'Internal server error' });
});

// ─── Local dev server ─────────────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'production' || process.env.VERCEL !== '1') {
  const PORT = process.env.PORT || 4000;
  app.listen(PORT, () => {
    console.log(`✅ CallSync API running on http://localhost:${PORT}`);
  });
}

export default app;
