/**
 * Bayarcash sends payment results here, server to server.
 *
 * Rules from the docs:
 *  - verify the checksum with the API Secret Key before trusting anything,
 *  - answer HTTP 200 once the result is saved, or Bayarcash sends it again,
 *  - check the transaction id so the same payment is applied only once.
 *
 * verify_jwt is off for this function: Bayarcash cannot send a Supabase token.
 * The checksum is the proof. Only the service role can change the invoice.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import {
  PRETRANSACTION_CALLBACK_FIELDS,
  TRANSACTION_CALLBACK_FIELDS,
  checksumFor,
  readCallbackBody,
  safeEqual,
} from '../_shared/bayarcash.ts';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Use POST', { status: 405 });

  const secretKey = Deno.env.get('BAYARCASH_SECRET_KEY') ?? '';
  if (!secretKey) return new Response('Missing BAYARCASH_SECRET_KEY', { status: 500 });

  let data: Record<string, string>;
  try {
    data = await readCallbackBody(req);
  } catch {
    return new Response('Bad body', { status: 400 });
  }

  const recordType = data.record_type ?? '';
  const fields =
    recordType === 'transaction'
      ? TRANSACTION_CALLBACK_FIELDS
      : recordType === 'pre_transaction'
        ? PRETRANSACTION_CALLBACK_FIELDS
        : TRANSACTION_CALLBACK_FIELDS;

  const expected = await checksumFor(secretKey, fields, data);
  if (!safeEqual(expected, (data.checksum ?? '').toLowerCase())) {
    return new Response('Bad checksum', { status: 403 });
  }

  // Only a final transaction changes anything. Everything else is ignored
  // on purpose, after the checksum passes.
  if (recordType !== 'transaction') return new Response('ok', { status: 200 });

  const orderNumber = data.order_number ?? '';
  const transactionId = data.transaction_id ?? '';
  if (!orderNumber || !transactionId) return new Response('ok', { status: 200 });

  const admin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );

  // The reference is either a Bizzku Pro invoice (sub_...) or one customer
  // order (ord_...). An unknown reference is not an error.
  const callback = { ...data, transaction_id: transactionId };
  const failed = data.status === '2' || data.status === '4' || data.status === '5';

  const invoice = await admin
    .from('subscription_invoices')
    .select('id, status')
    .eq('provider_ref', orderNumber)
    .maybeSingle();
  if (invoice.error) return new Response(invoice.error.message, { status: 500 });

  if (invoice.data) {
    if (data.status === '3') {
      const applied = await admin.rpc('apply_subscription_payment', {
        p_provider_ref: orderNumber,
        p_callback: callback,
      });
      if (applied.error) return new Response(applied.error.message, { status: 500 });
    } else if (failed) {
      const stopped = await admin.rpc('fail_subscription_invoice', {
        p_provider_ref: orderNumber,
        p_callback: callback,
      });
      if (stopped.error) return new Response(stopped.error.message, { status: 500 });
    }
    return new Response('ok', { status: 200 });
  }

  const payment = await admin
    .from('payments')
    .select('id, status')
    .eq('provider', 'bayarcash')
    .eq('provider_ref', orderNumber)
    .maybeSingle();
  if (payment.error) return new Response(payment.error.message, { status: 500 });

  if (payment.data) {
    if (data.status === '3') {
      const applied = await admin.rpc('apply_order_payment', {
        p_provider_ref: orderNumber,
        p_callback: callback,
      });
      if (applied.error) return new Response(applied.error.message, { status: 500 });
    } else if (failed) {
      const stopped = await admin.rpc('fail_order_payment', {
        p_provider_ref: orderNumber,
        p_callback: callback,
      });
      if (stopped.error) return new Response(stopped.error.message, { status: 500 });
    }
  }

  return new Response('ok', { status: 200 });
});
