import { Router, Response } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { CreateCallAttemptBody } from '../types';
import { buildWhatsAppUrl } from '../services/whatsappService';

const router = Router();

// ─── Validation helpers ───────────────────────────────────────────────────────

const VALID_OUTCOMES = [
  'connected', 'no_answer', 'busy', 'wrong_number', 'callback', 'completed',
] as const;

const MAX_REMARKS_LENGTH = 5000;

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  const d = new Date(value);
  return !isNaN(d.getTime()) && d.getTime() > 0;
}

interface ValidatedAttempt {
  outcome: string;
  remarks: string | null;
  duration_seconds: number | null;
  follow_up_at: string | null;
}

/** Returns an error message, or null when the body is valid. */
function validateAttemptBody(body: CreateCallAttemptBody): string | null {
  if (!body.outcome || !VALID_OUTCOMES.includes(body.outcome as typeof VALID_OUTCOMES[number])) {
    return `outcome must be one of: ${VALID_OUTCOMES.join(', ')}`;
  }
  if (body.remarks !== undefined && body.remarks !== null) {
    if (typeof body.remarks !== 'string') return 'remarks must be a string';
    if (body.remarks.length > MAX_REMARKS_LENGTH) {
      return `remarks must be at most ${MAX_REMARKS_LENGTH} characters`;
    }
  }
  if (body.duration_seconds !== undefined && body.duration_seconds !== null) {
    if (typeof body.duration_seconds !== 'number' || !Number.isFinite(body.duration_seconds)) {
      return 'duration_seconds must be a number';
    }
    if (body.duration_seconds < 0 || body.duration_seconds > 86400) {
      return 'duration_seconds must be between 0 and 86400 (24h)';
    }
  }
  if (body.follow_up_at !== undefined && body.follow_up_at !== null) {
    if (!isValidIsoDate(body.follow_up_at)) {
      return 'follow_up_at must be a valid ISO 8601 date string';
    }
  }
  // A callback with no scheduled time can never surface in recalls — require it.
  if (body.outcome === 'callback' && !body.follow_up_at) {
    return 'callback outcome requires a follow_up_at recall time';
  }
  return null;
}

// ─── Create call attempt ──────────────────────────────────────────────────────
router.post('/contact/:contactId', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const body = req.body as CreateCallAttemptBody;

  const validationError = validateAttemptBody(body);
  if (validationError) { res.status(400).json({ error: validationError }); return; }

  // Verify contact belongs to user
  const { data: contact, error: conErr } = await supabaseAdmin
    .from('contacts')
    .select('id, name, phone_number, campaigns!inner(user_id)')
    .eq('id', req.params.contactId)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (conErr || !contact) { res.status(404).json({ error: 'Contact not found' }); return; }

  const clean: ValidatedAttempt = {
    outcome: body.outcome,
    remarks: (typeof body.remarks === 'string' && body.remarks.trim()) ? body.remarks.trim() : null,
    duration_seconds: typeof body.duration_seconds === 'number' ? Math.round(body.duration_seconds) : null,
    follow_up_at: isValidIsoDate(body.follow_up_at) ? new Date(body.follow_up_at as string).toISOString() : null,
  };

  // ── Insert with conflict retry ────────────────────────────────────────────
  // Two clients saving simultaneously can read the same max attempt_number.
  // The DB unique constraint catches the collision; we retry with a fresh
  // number so the second save still succeeds instead of erroring out.
  const MAX_RETRIES = 3;
  let attempt = null;
  let lastInsertError = '';

  for (let i = 0; i < MAX_RETRIES; i++) {
    // Determine next attempt number (fresh read each retry)
    const { data: existing } = await supabaseAdmin
      .from('call_attempts')
      .select('attempt_number')
      .eq('contact_id', req.params.contactId)
      .order('attempt_number', { ascending: false })
      .limit(1)
      .single();

    const nextAttemptNumber = existing ? (existing.attempt_number as number) + 1 : 1;

    const { data: inserted, error: attErr } = await supabaseAdmin
      .from('call_attempts')
      .insert({
        contact_id: req.params.contactId,
        attempt_number: nextAttemptNumber,
        outcome: clean.outcome,
        remarks: clean.remarks,
        duration_seconds: clean.duration_seconds,
        follow_up_at: clean.follow_up_at,
        call_date: new Date().toISOString(),
      })
      .select()
      .single();

    if (inserted) {
      attempt = inserted;
      break;
    }

    lastInsertError = attErr?.message || 'insert failed';
    // Only retry on unique-constraint collision (code 23505); other errors abort
    if (!attErr || attErr.code !== '23505') break;
  }

  if (!attempt) {
    res.status(500).json({ error: lastInsertError || 'Failed to save call attempt' });
    return;
  }

  // ── Update contact status ─────────────────────────────────────────────────
  // wrong_number is terminal — the contact should leave the queue.
  // completed is terminal. Everything else keeps the contact in circulation.
  const newStatus =
    clean.outcome === 'completed' || clean.outcome === 'wrong_number' ? 'completed' :
    'called';

  await supabaseAdmin
    .from('contacts')
    .update({
      status: newStatus,
      follow_up_at: clean.follow_up_at,
    })
    .eq('id', req.params.contactId);

  // For no_answer / busy outcomes, include a WhatsApp deep-link so the agent
  // can drop a message to the student asking why they didn't pick up.
  const noAnswerOutcomes = ['no_answer', 'busy'];
  const whatsappUrl = noAnswerOutcomes.includes(clean.outcome)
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
// Returns contacts with a scheduled follow-up. Each row carries an is_overdue
// flag so clients can visually separate "due now" from "scheduled later".
router.get('/pending-recalls', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const now = new Date().toISOString();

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

  const withFlags = (data || []).map((r: { follow_up_at?: string | null } & Record<string, unknown>) => ({
    ...r,
    is_overdue: !!r.follow_up_at && r.follow_up_at <= now,
  }));

  res.json(withFlags);
});

export default router;
