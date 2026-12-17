/**
 * Starts a Bizzku Pro payment.
 *
 * The browser sends { business_id, plan_code }. This function:
 *  1. checks that the caller owns the business (inside a database function),
 *  2. creates a pending invoice with a short reference,
 *  3. asks Bayarcash for a payment intent (API v3, FPX),
 *  4. returns the checkout URL.
 *
 * Secrets: BAYARCASH_PAT, BAYARCASH_SECRET_KEY, BAYARCASH_PORTAL_KEY,
 *          BAYARCASH_ENV ('sandbox' or 'production'), APP_ORIGIN.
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
  return `sub_${hex}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const pat = Deno.env.get('BAYARCASH_PAT') ?? '';
  const secretKey = Deno.env.get('BAYARCASH_SECRET_KEY') ?? '';
  const portalKey = Deno.env.get('BAYARCASH_PORTAL_KEY') ?? '';
  const appOrigin = Deno.env.get('APP_ORIGIN') ?? 'http://localhost:5173';
  const base =
    (Deno.env.get('BAYARCASH_ENV') ?? 'sandbox') === 'production'
      ? BAYARCASH_PRODUCTION
      : BAYARCASH_SANDBOX;

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ error: 'Sign in first' }, 401);
  if (!pat || !secretKey || !portalKey) {
    return json(
      {
        error:
          'Bayarcash keys are not set. Add BAYARCASH_PAT, BAYARCASH_SECRET_KEY and BAYARCASH_PORTAL_KEY.',
      },
      500,
    );
  }

  let body: { business_id?: string; plan_code?: string };
  try {
    body = (await req.json()) as { business_id?: string; plan_code?: string };
  } catch {
    return json({ error: 'Bad request body' }, 400);
  }

  const businessId = body.business_id ?? '';
  const planCode = body.plan_code ?? '';
  if (!businessId || !planCode)
    return json({ error: 'business_id and plan_code are required' }, 400);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user?.email) return json({ error: 'Sign in first' }, 401);

  const providerRef = shortRef();
  const invoice = await userClient.rpc('create_subscription_invoice', {
    p_business_id: businessId,
    p_code: planCode,
    p_provider_ref: providerRef,
  });
  if (invoice.error) return json({ error: invoice.error.message }, 400);

  const row = (
    invoice.data as Array<{ invoice_id: string; amount_sen: number; months: number }>
  )[0];
  if (!row) return json({ error: 'The invoice was not created' }, 500);

  const admin = createClient(supabaseUrl, serviceKey);
  const business = await admin.from('businesses').select('name').eq('id', businessId).maybeSingle();
  if (business.error) return json({ error: business.error.message }, 500);

  const intent: Record<string, string> = {
    portal_key: portalKey,
    payment_channel: '1',
    order_number: providerRef,
    amount: (row.amount_sen / 100).toFixed(2),
    payer_name: String(business.data?.name ?? 'Bizzku merchant').slice(0, 150),
    payer_email: user.email,
    // Pro belongs to the account, so the payer lands back on the account page.
    return_url: `${appOrigin}/account?payment=return`,
    callback_url: `${supabaseUrl}/functions/v1/bayarcash-callback`,
  };
  intent.checksum = await checksumFor(secretKey, PAYMENT_INTENT_FIELDS, intent);

  const response = await fetch(`${base}/payment-intents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${pat}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Idempotency-Key': providerRef,
    },
    body: JSON.stringify(intent),
  });

  const text = await response.text();
  if (!response.ok) {
    return json({ error: `Bayarcash refused the payment: ${text.slice(0, 300)}` }, 502);
  }

  let checkoutUrl = '';
  try {
    checkoutUrl = String((JSON.parse(text) as { url?: string }).url ?? '');
  } catch {
    return json({ error: 'Bayarcash sent a response this app cannot read.' }, 502);
  }
  if (!checkoutUrl) return json({ error: 'Bayarcash sent no checkout URL.' }, 502);

  return json({ url: checkoutUrl, invoice_id: row.invoice_id });
});
