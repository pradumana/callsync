import { Router, Response } from 'express';
import multer from 'multer';
import { supabaseAdmin } from '../lib/supabase';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { parseContactFile, buildCampaignExcel, buildTemplateExcel, buildCampaignCSV, ExportContact } from '../services/excelService';
import { Contact, CallAttempt } from '../types';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// ─── List campaigns ───────────────────────────────────────────────────────────
router.get('/', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data, error } = await supabaseAdmin
    .from('campaigns')
    .select('*, contacts(count)')
    .eq('user_id', req.userId!)
    .order('created_at', { ascending: false });

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// ─── Download blank upload template (public, no auth) ─────────────────────────
router.get('/template', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const buffer = await buildTemplateExcel();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="contact_list_template.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Failed to generate template' });
  }
});

// ─── Get single campaign ──────────────────────────────────────────────────────
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data, error } = await supabaseAdmin
    .from('campaigns')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.userId!)
    .single();

  if (error || !data) { res.status(404).json({ error: 'Campaign not found' }); return; }
  res.json(data);
});

// ─── Preview file (parse without saving) ─────────────────────────────────────
router.post(
  '/preview',
  requireAuth,
  upload.single('file'),
  async (req: AuthRequest, res: Response): Promise<void> => {
    if (!req.file) { res.status(400).json({ error: 'No file uploaded' }); return; }
    try {
      const rows = await parseContactFile(
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname
      );
      res.json({ rows, count: rows.length });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Parse error';
      res.status(400).json({ error: msg });
    }
  }
);

// ─── Upload + create campaign ─────────────────────────────────────────────────
router.post(
  '/upload',
  requireAuth,
  upload.single('file'),
  async (req: AuthRequest, res: Response): Promise<void> => {
    if (!req.file) { res.status(400).json({ error: 'No file uploaded' }); return; }
    const { campaign_name } = req.body as { campaign_name?: string };
    const trimmedName = (campaign_name || '').trim();
    if (!trimmedName) {
      res.status(400).json({ error: 'campaign_name is required' });
      return;
    }
    if (trimmedName.length > 120) {
      res.status(400).json({ error: 'campaign_name must be at most 120 characters' });
      return;
    }

    try {
      const rows = await parseContactFile(
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname
      );

      if (rows.length === 0) {
        res.status(400).json({ error: 'No valid contacts found in the file' });
        return;
      }

      // Create campaign
      const { data: campaign, error: campErr } = await supabaseAdmin
        .from('campaigns')
        .insert({ user_id: req.userId!, campaign_name: trimmedName })
        .select()
        .single();

      if (campErr || !campaign) {
        res.status(500).json({ error: campErr?.message || 'Failed to create campaign' });
        return;
      }

      // Insert contacts (chunked to stay within Supabase insert limits)
      const contactInserts = rows.map((r, idx) => ({
        campaign_id: campaign.id,
        name: r.name,
        phone_number: r.phone,
        original_remarks: r.remarks ? r.remarks.substring(0, 5000) : null,
        status: 'pending',
        sort_order: idx,
      }));

      let contactErr: { message?: string } | null = null;
      const CHUNK = 500;
      for (let i = 0; i < contactInserts.length; i += CHUNK) {
        const { error } = await supabaseAdmin
          .from('contacts')
          .insert(contactInserts.slice(i, i + CHUNK));
        if (error) { contactErr = error; break; }
      }

      if (contactErr) {
        // Rollback the campaign so a retry never creates duplicates
        await supabaseAdmin.from('campaigns').delete().eq('id', campaign.id);
        res.status(500).json({
          error: `Contact import failed: ${contactErr.message}. The campaign was removed — it is safe to retry the upload.`,
        });
        return;
      }

      res.status(201).json({ campaign, contact_count: contactInserts.length });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload error';
      res.status(400).json({ error: msg });
    }
  }
);

// ─── Delete campaign ──────────────────────────────────────────────────────────
router.delete('/:id', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { error } = await supabaseAdmin
    .from('campaigns')
    .delete()
    .eq('id', req.params.id)
    .eq('user_id', req.userId!);

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json({ success: true });
});

// ─── Helper: fetch contacts + attempts for a campaign ────────────────────────
async function fetchExportContacts(campaignId: string): Promise<ExportContact[] | { error: string }> {
  const { data: contacts, error: conErr } = await supabaseAdmin
    .from('contacts')
    .select('id, name, phone_number, original_remarks, sort_order')
    .eq('campaign_id', campaignId)
    .order('sort_order', { ascending: true });

  if (conErr || !contacts) return { error: conErr?.message ?? 'Failed to fetch contacts' };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const contactIds = (contacts as any[]).map((c) => c.id as string);
  let attempts: Pick<CallAttempt, 'contact_id' | 'attempt_number' | 'remarks'>[] = [];

  if (contactIds.length > 0) {
    const { data: att, error: attErr } = await supabaseAdmin
      .from('call_attempts')
      .select('contact_id, attempt_number, remarks')
      .in('contact_id', contactIds)
      .order('attempt_number', { ascending: true });

    if (attErr) return { error: attErr.message };
    attempts = att || [];
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (contacts as any[]).map((c) => ({
    name: c.name as string,
    phone_number: c.phone_number as string,
    original_remarks: c.original_remarks as string | null,
    sort_order: c.sort_order as number,
    attempts: attempts
      .filter((a) => a.contact_id === c.id)
      .map((a) => ({ attempt_number: a.attempt_number, remarks: a.remarks })),
  }));
}

// ─── Helper: upload buffer to Supabase Storage and return a 5-minute signed URL ──
async function uploadAndSign(
  userId: string,
  filename: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  const BUCKET = 'exports';
  const path = `${userId}/${filename}`;

  // Upsert so repeated downloads don't pile up stale files
  const { error: upErr } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(path, buffer, { contentType, upsert: true });

  if (upErr) throw new Error(`Storage upload failed: ${upErr.message}`);

  const { data: signedData, error: signErr } = await supabaseAdmin.storage
    .from(BUCKET)
    .createSignedUrl(path, 300, { // 5-minute window
      download: filename,         // sets Content-Disposition: attachment; filename="..."
    });

  if (signErr || !signedData?.signedUrl) throw new Error(`Could not sign URL: ${signErr?.message}`);
  return signedData.signedUrl;
}

// ─── Download Excel ────────────────────────────────────────────────────────────
router.get('/:id/download', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data: campaign, error: campErr } = await supabaseAdmin
    .from('campaigns')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.userId!)
    .single();

  if (campErr || !campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }

  const exportContacts = await fetchExportContacts(req.params.id);
  if ('error' in exportContacts) { res.status(500).json(exportContacts); return; }

  try {
    const buffer = await buildCampaignExcel(exportContacts);
    const safeName = campaign.campaign_name.replace(/[^a-z0-9]/gi, '_');
    const filename = `${safeName}_${req.params.id}_export.xlsx`;
    const url = await uploadAndSign(
      req.userId!,
      filename,
      buffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.json({ url, filename: `${safeName}_export.xlsx` });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Export failed';
    res.status(500).json({ error: msg });
  }
});

// ─── Download CSV (for Google Sheets) ─────────────────────────────────────────
router.get('/:id/download/csv', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data: campaign, error: campErr } = await supabaseAdmin
    .from('campaigns')
    .select('*')
    .eq('id', req.params.id)
    .eq('user_id', req.userId!)
    .single();

  if (campErr || !campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }

  const exportContacts = await fetchExportContacts(req.params.id);
  if ('error' in exportContacts) { res.status(500).json(exportContacts); return; }

  try {
    const csvString = buildCampaignCSV(exportContacts);
    const buffer = Buffer.from(csvString, 'utf-8');
    const safeName = campaign.campaign_name.replace(/[^a-z0-9]/gi, '_');
    const filename = `${safeName}_${req.params.id}_export.csv`;
    const url = await uploadAndSign(req.userId!, filename, buffer, 'text/csv; charset=utf-8');
    res.json({ url, filename: `${safeName}_export.csv` });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Export failed';
    res.status(500).json({ error: msg });
  }
});

export default router;
