import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

import campaignRoutes from './routes/campaigns';
import contactRoutes from './routes/contacts';
import callAttemptRoutes from './routes/callAttempts';
import whatsappRoutes from './routes/whatsapp';

const app = express();

// ─── CORS ─────────────────────────────────────────────────────────────────────
const allowedOrigins = [
  /localhost:\d+/,
  /\.vercel\.app$/,
  /\.expo\.dev$/,
];

if (process.env.WEB_URL) {
  allowedOrigins.push(new RegExp(process.env.WEB_URL.replace(/https?:\/\//, '').replace(/\./g, '\\.')));
}

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl)
    if (!origin) return callback(null, true);
    const allowed = allowedOrigins.some((pattern) =>
      typeof pattern === 'string' ? pattern === origin : pattern.test(origin)
    );
    callback(null, allowed);
  },
  credentials: true,
}));

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/campaigns', campaignRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/call-attempts', callAttemptRoutes);
app.use('/api/whatsapp', whatsappRoutes);

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── Error handler ────────────────────────────────────────────────────────────
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Local dev server ─────────────────────────────────────────────────────────
// Vercel imports this file as a module and uses `export default app`
// so we only call listen() when running locally.
if (process.env.NODE_ENV !== 'production' || process.env.VERCEL !== '1') {
  const PORT = process.env.PORT || 4000;
  app.listen(PORT, () => {
    console.log(`✅ CallSync API running on http://localhost:${PORT}`);
  });
}

export default app;
