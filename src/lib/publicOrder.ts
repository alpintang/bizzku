import { supabase } from './supabase';
import type { OrderSource, OrderStatus, PaymentStatus } from './db.types';

/**
 * What a customer may see through an order link. The database function returns
 * only these fields: no ids, no staff names, no payment details.
 */
export interface PublicOrderItem {
  name: string;
  quantity: number;
  price_sen: number;
  options: Array<{ name: string; price_delta_sen: number }>;
}

export interface PublicOrder {
  business_name: string;
  business_slug: string;
  order_number: number;
  source: OrderSource;
  status: OrderStatus;
  payment_status: PaymentStatus;
  total_sen: number;
  note: string | null;
  /** Set for a table order. */
  table_label: string | null;
  /** Set for a pickup order. */
  pickup_at: string | null;
  /** True when this held order can still be paid online. */
  online_payment: boolean;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  items: PublicOrderItem[];
}

export const publicOrderKey = (token: string) => ['public-order', token] as const;

/** Returns null when the token matches no order. */
export async function fetchPublicOrder(token: string): Promise<PublicOrder | null> {
  const result = await supabase.rpc('get_public_order', { p_token: token });
  if (result.error) throw new Error(result.error.message);
  const order = result.data as PublicOrder | null;
  return order ?? null;
}

/** The shareable link for one order, built from the current origin. */
export function orderStatusUrl(publicToken: string): string {
  return `${window.location.origin}/o/${publicToken}`;
}
