import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

import campaignRoutes from './routes/campaigns';
import contactRoutes from './routes/contacts';
import callAttemptRoutes from './routes/callAttempts';
import whatsappRoutes from './routes/whatsapp';

const app = express();
const PORT = process.env.PORT || 4000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:3000', /\.expo\.dev$/, /localhost:\d+/],
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/campaigns', campaignRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/call-attempts', callAttemptRoutes);
app.use('/api/whatsapp', whatsappRoutes);

// ─── Health check ────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── Error handler ────────────────────────────────────────────────────────────
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`✅ CallSync API running on http://localhost:${PORT}`);
});

export default app;
