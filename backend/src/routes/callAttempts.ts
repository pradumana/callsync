import { Router, Response } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { CreateCallAttemptBody } from '../types';
import { buildWhatsAppUrl } from '../services/whatsappService';

const router = Router();

// ─── Create call attempt ──────────────────────────────────────────────────────
router.post('/contact/:contactId', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const body = req.body as CreateCallAttemptBody;

  if (!body.outcome) { res.status(400).json({ error: 'outcome is required' }); return; }

  // Verify contact belongs to user
  const { data: contact, error: conErr } = await supabaseAdmin
    .from('contacts')
    .select('id, name, phone_number, campaigns!inner(user_id)')
    .eq('id', req.params.contactId)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (conErr || !contact) { res.status(404).json({ error: 'Contact not found' }); return; }

  // Determine next attempt number
  const { data: existing } = await supabaseAdmin
    .from('call_attempts')
    .select('attempt_number')
    .eq('contact_id', req.params.contactId)
    .order('attempt_number', { ascending: false })
    .limit(1)
    .single();

  const nextAttemptNumber = existing ? existing.attempt_number + 1 : 1;

  // Insert attempt
  const { data: attempt, error: attErr } = await supabaseAdmin
    .from('call_attempts')
    .insert({
      contact_id: req.params.contactId,
      attempt_number: nextAttemptNumber,
      outcome: body.outcome,
      remarks: body.remarks || null,
      duration_seconds: body.duration_seconds || null,
      follow_up_at: body.follow_up_at || null,
      call_date: new Date().toISOString(),
    })
    .select()
    .single();

  if (attErr || !attempt) {
    res.status(500).json({ error: attErr?.message || 'Failed to save call attempt' });
    return;
  }

  // Update contact status
  const newStatus =
    body.outcome === 'completed' ? 'completed' :
    body.follow_up_at ? 'called' :
    'called';

  await supabaseAdmin
    .from('contacts')
    .update({
      status: newStatus,
      follow_up_at: body.follow_up_at || null,
    })
    .eq('id', req.params.contactId);

  // For no_answer / busy outcomes, include a WhatsApp deep-link so the agent
  // can drop a message to the student asking why they didn't pick up.
  const noAnswerOutcomes: Array<typeof body.outcome> = ['no_answer', 'busy'];
  const whatsappUrl = noAnswerOutcomes.includes(body.outcome)
    ? buildWhatsAppUrl({ name: contact.name, phoneNumber: contact.phone_number })
    : null;

  res.status(201).json({ ...attempt, whatsappUrl });
});

// ─── List call attempts for a contact ────────────────────────────────────────
router.get('/contact/:contactId', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  // Verify ownership
  const { data: contact } = await supabaseAdmin
    .from('contacts')
    .select('id, campaigns!inner(user_id)')
    .eq('id', req.params.contactId)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (!contact) { res.status(404).json({ error: 'Contact not found' }); return; }

  const { data, error } = await supabaseAdmin
    .from('call_attempts')
    .select('*')
    .eq('contact_id', req.params.contactId)
    .order('attempt_number', { ascending: true });

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

// ─── Pending recalls for the user ────────────────────────────────────────────
router.get('/pending-recalls', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  // Get all contacts with follow_up_at set that belong to the user
  const { data, error } = await supabaseAdmin
    .from('contacts')
    .select(`
      id, name, phone_number, follow_up_at, campaign_id,
      campaigns!inner(campaign_name, user_id)
    `)
    .eq('campaigns.user_id', req.userId!)
    .not('follow_up_at', 'is', null)
    .in('status', ['pending', 'called'])
    .order('follow_up_at', { ascending: true });

  if (error) { res.status(500).json({ error: error.message }); return; }
  res.json(data);
});

export default router;
