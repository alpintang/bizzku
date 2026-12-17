import { supabase } from './supabase';

export type PlanCode = 'monthly' | 'yearly';

export interface PlanPrice {
  code: PlanCode;
  label: string;
  amount_sen: number;
  months: number;
}

export interface InvoiceSummary {
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  created_at: string;
}

export interface Billing {
  /** Null when no subscription row exists yet. */
  paidUntil: string | null;
  plan: 'free' | 'paid';
  prices: PlanPrice[];
  /** The newest invoice, for the "waiting for Bayarcash" hint. */
  lastInvoice: InvoiceSummary | null;
}

interface PriceRow {
  code: PlanCode;
  label: string;
  amount_sen: number;
  months: number;
}

/** Pro follows the account, so billing is read per account id. */
export const billingKey = (userId: string) => ['billing', userId] as const;

export async function fetchBilling(userId: string): Promise<Billing> {
  const subscription = await supabase
    .from('subscriptions')
    .select('paid_until')
    .eq('user_id', userId)
    .maybeSingle<{ paid_until: string | null }>();
  if (subscription.error) throw new Error(subscription.error.message);

  const prices = await supabase
    .from('plan_prices')
    .select('code, label, amount_sen, months')
    .eq('is_active', true)
    .order('months')
    .returns<PriceRow[]>();
  if (prices.error) throw new Error(prices.error.message);

  const invoice = await supabase
    .from('subscription_invoices')
    .select('status, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .returns<InvoiceSummary[]>();

  const paidUntil = subscription.data?.paid_until ?? null;
  const paid = paidUntil !== null && new Date(paidUntil).getTime() > Date.now();

  return {
    paidUntil,
    plan: paid ? 'paid' : 'free',
    prices: prices.data ?? [],
    lastInvoice: invoice.data?.[0] ?? null,
  };
}

export const gatewayKey = (businessId: string) => ['gateway', businessId] as const;

/** True when the business already has Bayarcash keys in Vault. */
export async function fetchGatewayConfigured(businessId: string): Promise<boolean> {
  const result = await supabase.rpc('gateway_configured', { p_business_id: businessId });
  if (result.error) throw new Error(result.error.message);
  return result.data === true;
}

/**
 * Writes the business's own Bayarcash keys to Vault through a database
 * function. The browser sends them once and can never read them back.
 */
export async function saveGatewayKeys(
  businessId: string,
  pat: string,
  portalKey: string,
  secretKey: string,
): Promise<void> {
  const result = await supabase.rpc('set_gateway_credentials', {
    p_business_id: businessId,
    p_pat: pat,
    p_portal_key: portalKey,
    p_secret_key: secretKey,
  });
  if (result.error) throw new Error(result.error.message);
}

/** Asks the server to create the invoice and the Bayarcash payment page. */
export async function startCheckout(businessId: string, planCode: PlanCode): Promise<string> {
  const response = await supabase.functions.invoke('subscription-checkout', {
    body: { business_id: businessId, plan_code: planCode },
  });
  const payload = response.data as { url?: string; error?: string } | null;
  if (response.error) {
    // The function puts its own message in the body for handled errors.
    throw new Error(payload?.error ?? String(response.error));
  }
  if (!payload?.url) throw new Error(payload?.error ?? 'The payment page did not open.');
  return payload.url;
}
