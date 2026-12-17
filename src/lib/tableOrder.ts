import { supabase } from './supabase';

/** Fields the database returns for one table QR. No ids beyond menu ids. */
export interface TableMenuOption {
  id: string;
  menu_item_id: string | null;
  category_id: string | null;
  name: string;
  price_delta_sen: number;
  sort_order: number;
}

export interface TableMenuItem {
  id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  price_sen: number;
  image_url: string | null;
  sort_order: number;
  is_alcoholic?: boolean;
}

export interface TableMenuCategory {
  id: string;
  name: string;
  sort_order: number;
}

export interface TableMenu {
  business_name: string;
  business_slug: string;
  logo_url: string | null;
  table_label: string;
  /** True when the plan is paid, the business is active and keys are saved. */
  online_payment: boolean;
  /** True when SST is added to orders. */
  tax_enabled?: boolean;
  categories: TableMenuCategory[];
  items: TableMenuItem[];
  options: TableMenuOption[];
}

export const tableMenuKey = (token: string) => ['table-menu', token] as const;

/** Null when the token is unknown, off, suspended or on the free plan. */
export async function fetchTableMenu(token: string): Promise<TableMenu | null> {
  const result = await supabase.rpc('get_table_menu', { p_token: token });
  if (result.error) throw new Error(result.error.message);
  return (result.data as TableMenu | null) ?? null;
}

export interface TableOrderLineInput {
  menu_item_id: string;
  quantity: number;
  option_ids: string[];
  note?: string | null;
}

export interface PlacedOrder {
  order_token: string;
  order_number: number;
  total_sen: number;
  tax_sen?: number;
  discount_sen?: number;
}

/**
 * The database reads every price from the menu, sets the daily order number and
 * keeps the order held until payment. A repeated requestId returns the first
 * order, so a double tap cannot create two.
 */
export async function submitTableOrder(
  token: string,
  lines: TableOrderLineInput[],
  note: string | null,
  requestId: string,
  couponCode: string | null = null,
): Promise<PlacedOrder> {
  const result = await supabase.rpc('place_table_order', {
    p_table_token: token,
    p_lines: lines,
    p_note: note,
    p_client_request_id: requestId,
    p_coupon_code: couponCode,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as PlacedOrder;
}

/** Asks the server for a Bayarcash page for one held order. */
export async function startOrderCheckout(
  orderToken: string,
  payerName: string,
  payerEmail: string,
): Promise<string> {
  const response = await supabase.functions.invoke('order-checkout', {
    body: { order_token: orderToken, payer_name: payerName, payer_email: payerEmail },
  });
  const payload = response.data as { url?: string; error?: string } | null;
  if (response.error) throw new Error(payload?.error ?? String(response.error));
  if (!payload?.url) throw new Error(payload?.error ?? 'The payment page did not open.');
  return payload.url;
}

/** True when an option is sold for this item (own item, its category or all items). */
export function optionApplies(option: TableMenuOption, item: TableMenuItem): boolean {
  if (option.menu_item_id === item.id) return true;
  return (
    option.menu_item_id === null &&
    (option.category_id === null || option.category_id === item.category_id)
  );
}
