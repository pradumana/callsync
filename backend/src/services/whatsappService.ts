/**
 * WhatsApp messaging service.
 *
 * Uses the wa.me deep-link scheme — no Twilio or third-party API required.
 * The mobile app opens the generated URL, which launches WhatsApp on the device
 * with the message pre-filled for the agent to send with one tap.
 */

export interface WhatsAppMessageOptions {
  /** Contact's name, used to personalise the message */
  name: string;
  /** Phone number in any format — will be normalised to E.164-ish digits only */
  phoneNumber: string;
  /** Optional custom message; a default is used when omitted */
  message?: string;
}

/**
 * Strips everything except digits. wa.me deep links must NOT contain a
 * leading '+' — `https://wa.me/+9198…` is invalid, so the plus is dropped.
 */
function normalisePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  // Drop insignificant leading zeros (some exports pad numbers)
  return digits.replace(/^0+/, '');
}

/**
 * Returns a wa.me deep-link URL with the message pre-filled.
 * Opening this URL on mobile launches WhatsApp with the contact and message ready.
 */
export function buildWhatsAppUrl(options: WhatsAppMessageOptions): string {
  const { name, phoneNumber, message } = options;

  const phone = normalisePhone(phoneNumber);

  const defaultMessage =
    `Hi ${name}, we tried calling you but couldn't reach you. ` +
    `Could you let us know a convenient time to call back, or the reason you were unable to pick up? ` +
    `We'll be happy to assist you. Thank you!`;

  const text = message ?? defaultMessage;

  const encoded = encodeURIComponent(text);
  return `https://wa.me/${phone}?text=${encoded}`;
}
