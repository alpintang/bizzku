/**
 * Starts an online payment for one customer order.
 *
 * The customer holds only the order link token. This function:
 *  1. finds the order by its public token (service role, no table access for anon),
 *  2. refuses anything that is not a held, unpaid customer order,
 *  3. checks the business is active, on the paid plan and has gateway keys,
 *  4. writes a pending payments row with a short reference,
 *  5. asks Bayarcash for a payment intent with the business's own keys,
 *  6. returns the checkout URL.
 *
 * verify_jwt is off: a customer at a table has no Supabase account. The order
 * token is the secret. Only a held order can be paid, and the amount comes from
 * the database, never from the browser.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import {
  BAYARCASH_PRODUCTION,
  BAYARCASH_SANDBOX,
  PAYMENT_INTENT_FIELDS,
  checksumFor,
} from '../_shared/bayarcash.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function shortRef(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const hex = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `ord_${hex}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const appOrigin = Deno.env.get('APP_ORIGIN') ?? 'http://localhost:5173';
  const base =
    (Deno.env.get('BAYARCASH_ENV') ?? 'sandbox') === 'production'
      ? BAYARCASH_PRODUCTION
      : BAYARCASH_SANDBOX;

  let body: { order_token?: string; payer_name?: string; payer_email?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return json({ error: 'Bad request body' }, 400);
  }

  const orderToken = (body.order_token ?? '').trim();
  if (orderToken.length < 16 || orderToken.length > 64) {
    return json({ error: 'Unknown order link' }, 400);
  }

  const payerName = (body.payer_name ?? '').trim().slice(0, 100) || 'Customer';
  const payerEmail = (body.payer_email ?? '').trim().toLowerCase();
  if (payerEmail && !EMAIL.test(payerEmail)) {
    return json({ error: 'That email address looks wrong' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey);

  // Cancel held orders that passed the 10-minute online payment window.
  const sweep = await admin.rpc('expire_stale_orders');
  if (sweep.error) return json({ error: sweep.error.message }, 500);

  const order = await admin
    .from('orders')
    .select('id, business_id, total_sen, status, payment_status, source, cancel_reason')
    .eq('public_token', orderToken)
    .maybeSingle();
  if (order.error) return json({ error: order.error.message }, 500);
  if (!order.data) return json({ error: 'Unknown order link' }, 404);

  const row = order.data;
  if (row.status !== 'awaiting_payment' || row.payment_status !== 'unpaid') {
    const timedOut = row.status === 'cancelled' && row.cancel_reason === 'Payment timed out after 10 minutes';
    return json(
      {
        error: timedOut
          ? 'Payment timed out after 10 minutes. This order was cancelled.'
          : 'This order cannot be paid online now',
      },
      409,
    );
  }
  if (!['table', 'pickup', 'preorder'].includes(row.source)) {
    return json({ error: 'This order is paid at the counter' }, 409);
  }

  const business = await admin
    .from('businesses')
    .select('name, status')
    .eq('id', row.business_id)
    .maybeSingle();
  if (business.error) return json({ error: business.error.message }, 500);
  if (!business.data || business.data.status !== 'active') {
    return json({ error: 'This business is not taking payments now' }, 409);
  }

  const plan = await admin.rpc('business_plan', { p_business_id: row.business_id });
  if (plan.error) return json({ error: plan.error.message }, 500);
  if (plan.data !== 'paid') {
    return json({ error: 'Online payment is a Pro feature' }, 403);
  }

  const gateway = await admin.rpc('get_gateway_credentials', { p_business_id: row.business_id });
  if (gateway.error) return json({ error: gateway.error.message }, 500);
  const keys = gateway.data as { pat?: string; portal_key?: string; secret_key?: string } | null;
  if (!keys?.pat || !keys.portal_key || !keys.secret_key) {
    return json({ error: 'This business has not set up online payment yet' }, 409);
  }

  // A customer who taps Pay twice gets a clear stop, not five payment pages.
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await admin
    .from('payments')
    .select('id', { count: 'exact', head: true })
    .eq('order_id', row.id)
    .eq('status', 'pending')
    .gte('created_at', since);
  if (recent.error) return json({ error: recent.error.message }, 500);
  if ((recent.count ?? 0) >= 3) {
    return json({ error: 'Too many payment attempts. Wait a few minutes.' }, 429);
  }

  const providerRef = shortRef();
  const payment = await admin.from('payments').insert({
    business_id: row.business_id,
    order_id: row.id,
    provider: 'bayarcash',
    provider_ref: providerRef,
    amount_sen: row.total_sen,
    status: 'pending',
  });
  if (payment.error) return json({ error: payment.error.message }, 500);

  const intent: Record<string, string> = {
    portal_key: keys.portal_key,
    payment_channel: '1',
    order_number: providerRef,
    amount: (row.total_sen / 100).toFixed(2),
    payer_name: payerName,
    payer_email: payerEmail || 'guest@dapurly.app',
    return_url: `${appOrigin}/o/${orderToken}?payment=return`,
    callback_url: `${supabaseUrl}/functions/v1/bayarcash-callback`,
  };
  intent.checksum = await checksumFor(keys.secret_key, PAYMENT_INTENT_FIELDS, intent);

  const response = await fetch(`${base}/payment-intents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${keys.pat}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Idempotency-Key': providerRef,
    },
    body: JSON.stringify(intent),
  });

  const text = await response.text();
  if (!response.ok) {
    await admin.from('payments').update({ status: 'failed' }).eq('provider_ref', providerRef);
    return json({ error: `Bayarcash refused the payment: ${text.slice(0, 300)}` }, 502);
  }

  let checkoutUrl = '';
  try {
    checkoutUrl = String((JSON.parse(text) as { url?: string }).url ?? '');
  } catch {
    await admin.from('payments').update({ status: 'failed' }).eq('provider_ref', providerRef);
    return json({ error: 'Bayarcash sent a response this app cannot read.' }, 502);
  }
  if (!checkoutUrl) {
    await admin.from('payments').update({ status: 'failed' }).eq('provider_ref', providerRef);
    return json({ error: 'Bayarcash sent no checkout URL.' }, 502);
  }

  return json({ url: checkoutUrl });
});
