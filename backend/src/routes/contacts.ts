import { Router, Response } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { UpdateContactStatusBody } from '../types';

const router = Router();

// ─── List contacts in a campaign ──────────────────────────────────────────────
router.get('/campaign/:campaignId', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  // Verify campaign belongs to user
  const { data: campaign, error: campErr } = await supabaseAdmin
    .from('campaigns')
    .select('id')
    .eq('id', req.params.campaignId)
    .eq('user_id', req.userId!)
    .single();

  if (campErr || !campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .select(`
      *,
      call_attempts (
        id, attempt_number, outcome, remarks, call_date, duration_seconds, follow_up_at
      )
    `)
    .eq('campaign_id', req.params.campaignId)
    .order('sort_order', { ascending: true });

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// ─── Get single contact ───────────────────────────────────────────────────────
router.get('/:id', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data, error } = await supabaseAdmin
    .from('contacts')
    .select(`
      *,
      campaigns!inner(user_id),
      call_attempts (
        id, attempt_number, outcome, remarks, call_date, duration_seconds, follow_up_at
      )
    `)
    .eq('id', req.params.id)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (error || !data) { res.status(404).json({ error: 'Contact not found' }); return; }
  res.json(data);
});

// ─── Update contact status / follow_up_at ────────────────────────────────────
router.patch('/:id/status', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const body = req.body as UpdateContactStatusBody;

  const VALID_STATUSES = ['pending', 'called', 'completed', 'skipped'];
  if (!body.status || !VALID_STATUSES.includes(body.status)) {
    res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    return;
  }
  if (body.follow_up_at !== undefined && body.follow_up_at !== null) {
    const d = new Date(body.follow_up_at);
    if (isNaN(d.getTime())) {
      res.status(400).json({ error: 'follow_up_at must be a valid ISO 8601 date string' });
      return;
    }
  }

  // Verify ownership
  const { data: contact, error: conErr } = await supabaseAdmin
    .from('contacts')
    .select('id, campaigns!inner(user_id)')
    .eq('id', req.params.id)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (conErr || !contact) { res.status(404).json({ error: 'Contact not found' }); return; }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .update({
      status: body.status,
      follow_up_at: body.follow_up_at || null,
    })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// ─── Update contact remarks ──────────────────────────────────────────────────
router.patch('/:id/remarks', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { original_remarks } = req.body as { original_remarks?: string };

  if (original_remarks === undefined) {
    res.status(400).json({ error: 'original_remarks is required' });
    return;
  }

  // Verify ownership
  const { data: contact, error: conErr } = await supabaseAdmin
    .from('contacts')
    .select('id, campaigns!inner(user_id)')
    .eq('id', req.params.id)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (conErr || !contact) { res.status(404).json({ error: 'Contact not found' }); return; }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .update({ original_remarks: original_remarks.trim() || null })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// ─── Get next pending contact in campaign ────────────────────────────────────
router.get('/campaign/:campaignId/next', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data: campaign } = await supabaseAdmin
    .from('campaigns')
    .select('id')
    .eq('id', req.params.campaignId)
    .eq('user_id', req.userId!)
    .single();

  if (!campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }

  // First check for overdue follow-ups
  const { data: followUp } = await supabaseAdmin
    .from('contacts')
    .select(`*, call_attempts(id, attempt_number, outcome, remarks, call_date, duration_seconds, follow_up_at)`)
    .eq('campaign_id', req.params.campaignId)
    .eq('status', 'called')
    .lte('follow_up_at', new Date().toISOString())
    .order('follow_up_at', { ascending: true })
    .limit(1)
    .single();

  if (followUp) { res.json(followUp); return; }

  // Then get next pending
  const { data, error } = await supabaseAdmin
    .from('contacts')
    .select(`*, call_attempts(id, attempt_number, outcome, remarks, call_date, duration_seconds, follow_up_at)`)
    .eq('campaign_id', req.params.campaignId)
    .eq('status', 'pending')
    .order('sort_order', { ascending: true })
    .limit(1)
    .single();

  if (error || !data) { res.status(404).json({ error: 'No more contacts to call' }); return; }
  res.json(data);
});

export default router;
