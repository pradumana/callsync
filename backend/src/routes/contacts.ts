import { Router, Response } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { UpdateContactStatusBody } from '../types';

const router = Router();

// ─── in_progress claim tracking ───────────────────────────────────────────────
// A contact picked via /next is claimed (status in_progress) so no other agent
// receives it. Claims expire after 15 minutes so an agent who closes the app
// without logging doesn't wedge a contact forever.
//
// The expiry timestamp is stored in contacts.locked_at (see the migration in
// supabase/schema.sql). Until that column is added, we fall back to an
// in-memory registry — which only holds on a single server instance, so
// running the migration is strongly recommended for serverless deploys.
const CLAIM_TTL_MS = 15 * 60 * 1000;
const claims = new Map<string, number>(); // contactId → claim timestamp

/** null = not yet probed; true/false after the first write attempt. */
let supportsLockedAt: boolean | null = null;

function isClaimStale(contactId: string, lockedAt?: string | null): boolean {
  if (lockedAt) {
    return Date.now() - new Date(lockedAt).getTime() > CLAIM_TTL_MS;
  }
  const t = claims.get(contactId);
  // Unknown claim (server restarted / different instance on an un-migrated
  // DB) — releasing is the safer failure mode.
  return t === undefined || Date.now() - t > CLAIM_TTL_MS;
}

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

  const VALID_STATUSES = ['pending', 'called', 'completed', 'skipped', 'in_progress'];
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
    .select('id, status, campaign_id, follow_up_at, campaigns!inner(user_id)')
    .eq('id', req.params.id)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (conErr || !contact) { res.status(404).json({ error: 'Contact not found' }); return; }

  // Only touch follow_up_at when the caller explicitly sends it, so a plain
  // skip/status change no longer wipes an existing recall.
  const patch: { status: string; follow_up_at?: string | null; sort_order?: number } = { status: body.status };
  if (body.follow_up_at !== undefined) {
    patch.follow_up_at = body.follow_up_at || null;
  }

  // Releasing a claimed (in_progress) contact:
  //  • A due recall goes back to 'called' with its follow-up pushed out 30
  //    minutes, so it resurfaces for any agent without bouncing straight
  //    back to the one who just skipped it.
  //  • A plain contact goes back to 'pending' requeued at the END of the
  //    campaign, so the skipping agent doesn't immediately receive it again.
  if (contact.status === 'in_progress') {
    claims.delete(req.params.id);
    const dueRecall = !!contact.follow_up_at && new Date(contact.follow_up_at).getTime() <= Date.now();
    if (body.status === 'pending' && dueRecall) {
      patch.status = 'called';
      if (patch.follow_up_at === undefined) {
        patch.follow_up_at = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      }
    } else if (body.status === 'pending') {
      const { data: maxRow } = await supabaseAdmin
        .from('contacts')
        .select('sort_order')
        .eq('campaign_id', contact.campaign_id)
        .order('sort_order', { ascending: false })
        .limit(1)
        .single();
      patch.sort_order = ((maxRow?.sort_order as number | undefined) ?? 0) + 1;
    }
  }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .update(patch)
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

  if (typeof original_remarks !== 'string') {
    res.status(400).json({ error: 'original_remarks must be a string' });
    return;
  }

  if (original_remarks.length > 5000) {
    res.status(400).json({ error: 'original_remarks must be at most 5000 characters' });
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
// Picks the next callable contact and atomically claims it by flipping its
// status to in_progress, so a second agent asking for /next never receives the
// same contact.
router.get('/campaign/:campaignId/next', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { data: campaign } = await supabaseAdmin
    .from('campaigns')
    .select('id')
    .eq('id', req.params.campaignId)
    .eq('user_id', req.userId!)
    .single();

  if (!campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }

  // ── Stale lock recovery ────────────────────────────────────────────────────
  // Release in_progress contacts whose claim expired (agent closed the app
  // without logging, or the backend restarted). Contacts that carried a
  // follow_up_at go back to 'called' so they resurface as overdue recalls;
  // plain ones go back to 'pending'.
  type StaleRow = { id: string; follow_up_at: string | null; locked_at?: string | null };
  type StaleResult = { data: StaleRow[] | null; error: { message: string } | null };

  let staleRes = (await supabaseAdmin
    .from('contacts')
    .select(supportsLockedAt === false ? 'id, follow_up_at' : 'id, follow_up_at, locked_at')
    .eq('campaign_id', req.params.campaignId)
    .eq('status', 'in_progress')
    .limit(50)) as unknown as StaleResult;

  // Un-migrated DB (no locked_at column) — retry the plain select.
  if (staleRes.error && /locked_at/i.test(staleRes.error.message || '')) {
    supportsLockedAt = false;
    staleRes = (await supabaseAdmin
      .from('contacts')
      .select('id, follow_up_at')
      .eq('campaign_id', req.params.campaignId)
      .eq('status', 'in_progress')
      .limit(50)) as unknown as StaleResult;
  } else if (!staleRes.error) {
    supportsLockedAt = true;
  }

  for (const c of staleRes.data || []) {
    if (isClaimStale(c.id, c.locked_at)) {
      claims.delete(c.id);
      const release: Record<string, unknown> = {
        status: c.follow_up_at ? 'called' : 'pending',
      };
      if (supportsLockedAt) release.locked_at = null;
      await supabaseAdmin
        .from('contacts')
        .update(release)
        .eq('id', c.id)
        .eq('status', 'in_progress'); // only release if nobody re-claimed it meanwhile
    }
  }

  const CONTACT_SELECT = `*, call_attempts(id, attempt_number, outcome, remarks, call_date, duration_seconds, follow_up_at)`;

  // ── Candidates: overdue follow-ups first, then fresh pending ───────────────
  // Only include contacts that are NOT completed (pending, called, in_progress, skipped all come back)
  const [followUpRes, pendingRes, skippedRes] = await Promise.all([
    supabaseAdmin
      .from('contacts')
      .select(CONTACT_SELECT)
      .eq('campaign_id', req.params.campaignId)
      .eq('status', 'called')
      .lte('follow_up_at', new Date().toISOString())
      .order('follow_up_at', { ascending: true })
      .limit(5),
    supabaseAdmin
      .from('contacts')
      .select(CONTACT_SELECT)
      .eq('campaign_id', req.params.campaignId)
      .eq('status', 'pending')
      .order('sort_order', { ascending: true })
      .limit(5),
    supabaseAdmin
      .from('contacts')
      .select(CONTACT_SELECT)
      .eq('campaign_id', req.params.campaignId)
      .eq('status', 'skipped')
      .order('sort_order', { ascending: true })
      .limit(5),
  ]);

  const candidates = [...(followUpRes.data || []), ...(pendingRes.data || []), ...(skippedRes.data || [])];

  // ── Atomically claim the first candidate still in its expected status ─────
  for (const candidate of candidates) {
    // Stamp the claim expiry into locked_at when the column exists; on an
    // un-migrated DB fall back to the in-memory registry.
    const claimPayload: Record<string, unknown> = { status: 'in_progress' };
    if (supportsLockedAt !== false) {
      claimPayload.locked_at = new Date().toISOString();
    }

    let claimRes = await supabaseAdmin
      .from('contacts')
      .update(claimPayload)
      .eq('id', candidate.id)
      .eq('status', candidate.status) // claim succeeds only if the row is still in the state we read
      .select(CONTACT_SELECT)
      .single();

    if (claimRes.error && supportsLockedAt !== false && /locked_at/i.test(claimRes.error.message || '')) {
      // Column missing — remember and retry without it (in-memory claim only).
      supportsLockedAt = false;
      delete claimPayload.locked_at;
      claimRes = await supabaseAdmin
        .from('contacts')
        .update(claimPayload)
        .eq('id', candidate.id)
        .eq('status', candidate.status)
        .select(CONTACT_SELECT)
        .single();
    } else if (!claimRes.error && supportsLockedAt === null) {
      supportsLockedAt = true;
    }

    if (claimRes.data) {
      claims.set(candidate.id, Date.now());
      // Prune expired entries so the map doesn't grow forever
      if (claims.size > 500) {
        for (const [id, t] of claims) {
          if (Date.now() - t > CLAIM_TTL_MS) claims.delete(id);
        }
      }
      res.json(claimRes.data);
      return;
    }
    const claimErr = claimRes.error;
    if (claimErr && claimErr.code !== 'PGRST116') {
      res.status(500).json({ error: claimErr.message });
      return;
    }
    // PGRST116 = row filtered out (another agent claimed it first) — try next.
  }

  res.status(404).json({ error: 'No more contacts to call' });
});

export default router;
