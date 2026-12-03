/**
 * WhatsApp routes
 *
 * POST /api/whatsapp/send-link
 *   Returns a wa.me deep-link URL for a contact so the mobile app can open
 *   WhatsApp with the "why didn't you pick up?" message pre-filled.
 *
 * POST /api/whatsapp/send-link/:contactId
 *   Same but looks up contact details from the database automatically.
 */

import { Router, Response } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { buildWhatsAppUrl } from '../services/whatsappService';

const router = Router();

// ─── Build WhatsApp link by contact ID ───────────────────────────────────────
router.post('/send-link/:contactId', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { contactId } = req.params;
  const { customMessage } = req.body as { customMessage?: string };

  // Verify the contact belongs to the authenticated user
  const { data: contact, error } = await supabaseAdmin
    .from('contacts')
    .select('id, name, phone_number, campaigns!inner(user_id)')
    .eq('id', contactId)
    .eq('campaigns.user_id', req.userId!)
    .single();

  if (error || !contact) {
    res.status(404).json({ error: 'Contact not found' });
    return;
  }

  const url = buildWhatsAppUrl({
    name: contact.name,
    phoneNumber: contact.phone_number,
    message: customMessage,
  });

  res.json({
    url,
    contactName: contact.name,
    phoneNumber: contact.phone_number,
  });
});

// ─── Build WhatsApp link from inline payload (no DB lookup needed) ────────────
router.post('/send-link', requireAuth, async (req: AuthRequest, res: Response): Promise<void> => {
  const { name, phoneNumber, message } = req.body as {
    name: string;
    phoneNumber: string;
    message?: string;
  };

  if (!name || !phoneNumber) {
    res.status(400).json({ error: 'name and phoneNumber are required' });
    return;
  }

  const url = buildWhatsAppUrl({ name, phoneNumber, message });

  res.json({ url, contactName: name, phoneNumber });
});

export default router;
