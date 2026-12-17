import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PAYMENT_INTENT_FIELDS,
  TRANSACTION_CALLBACK_FIELDS,
  checksumFor,
  safeEqual,
} from '../../supabase/functions/_shared/bayarcash';

const SECRET = 'test-api-secret-key';

/**
 * The expected value is made with node:crypto, not with the function under
 * test, so this compares two independent HMAC implementations.
 */
function expected(fields: readonly string[], data: Record<string, string>): string {
  const text = [...fields]
    .sort()
    .map((field) => data[field] ?? '')
    .join('|');
  return createHmac('sha256', SECRET).update(text).digest('hex');
}

describe('Bayarcash checksum', () => {
  it('sorts the fields by name and joins the values with a pipe', async () => {
    const data = {
      payment_channel: '1',
      order_number: 'INV-1001',
      amount: '10.00',
      payer_name: 'Ahmad bin Abdullah',
      payer_email: 'ahmad@example.com',
    };

    // Sorted names: amount, order_number, payer_email, payer_name, payment_channel
    expect(await checksumFor(SECRET, PAYMENT_INTENT_FIELDS, data)).toBe(
      expected(PAYMENT_INTENT_FIELDS, data),
    );
  });

  it('uses an empty value for a missing field instead of skipping it', async () => {
    const data = {
      record_type: 'transaction',
      transaction_id: 'trx_1',
      exchange_reference_number: 'ref',
      exchange_transaction_id: 'ex_1',
      order_number: 'sub_abc',
      currency: 'MYR',
      amount: '39.00',
      payer_name: 'Ahmad',
      payer_email: 'ahmad@example.com',
      status: '3',
      status_description: 'Successful',
      datetime: '2026-12-13 10:00:00',
      // payer_bank_name is missing on purpose.
    };

    expect(await checksumFor(SECRET, TRANSACTION_CALLBACK_FIELDS, data)).toBe(
      expected(TRANSACTION_CALLBACK_FIELDS, data),
    );
  });

  it('compares hex strings safely', () => {
    expect(safeEqual('abc123', 'abc123')).toBe(true);
    expect(safeEqual('abc123', 'abc124')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
