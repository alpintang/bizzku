/**
 * Bayarcash API v3 helpers.
 * Source: https://docs.bayarcash.com/callbacks-and-checksum and
 * https://api-reference.bayarcash.com (POST /v3/payment-intents).
 *
 * Checksum rule: take the listed fields, sort them by name, join the values
 * with "|", then HMAC-SHA256 with the API Secret Key. The result is lowercase
 * hex.
 */

export const BAYARCASH_SANDBOX = 'https://api.console.bayarcash-sandbox.com/v3';
export const BAYARCASH_PRODUCTION = 'https://api.console.bayar.cash/v3';

/** Fields that sign a create-payment-intent request. */
export const PAYMENT_INTENT_FIELDS = [
  'payment_channel',
  'order_number',
  'amount',
  'payer_name',
  'payer_email',
] as const;

/** Fields that sign a transaction callback. */
export const TRANSACTION_CALLBACK_FIELDS = [
  'record_type',
  'transaction_id',
  'exchange_reference_number',
  'exchange_transaction_id',
  'order_number',
  'currency',
  'amount',
  'payer_name',
  'payer_email',
  'payer_bank_name',
  'status',
  'status_description',
  'datetime',
] as const;

/** Fields that sign a pre-transaction callback. */
export const PRETRANSACTION_CALLBACK_FIELDS = [
  'record_type',
  'exchange_reference_number',
  'order_number',
] as const;

export async function hmacHex(secret: string, text: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(text));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Builds a checksum over the given fields. Missing fields count as ''. */
export async function checksumFor(
  secret: string,
  fields: readonly string[],
  data: Record<string, string>,
): Promise<string> {
  const text = [...fields]
    .sort()
    .map((field) => data[field] ?? '')
    .join('|');
  return hmacHex(secret, text);
}

/** Compares two hex strings without leaking where they differ. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

/** The callback body, as form fields or as JSON, read into plain strings. */
export async function readCallbackBody(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const json = (await req.json()) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(json)) {
      out[key] = value === null || value === undefined ? '' : String(value);
    }
    return out;
  }
  const form = await req.formData();
  const out: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    out[key] = typeof value === 'string' ? value : '';
  }
  return out;
}
