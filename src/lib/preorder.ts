import { supabase } from './supabase';
import type { PlacedOrder, TableMenu, TableOrderLineInput } from './tableOrder';

/** The menu for one business slug, with the pickup state. */
export interface PublicMenu extends TableMenu {
  /** The owner turned pickup on. */
  preorder_enabled: boolean;
  /** True when the shop can take table reservations (Pro plan). */
  reservation_enabled?: boolean;
}

export interface PickupOrder extends PlacedOrder {
  pickup_at: string | null;
}

export const publicMenuKey = (slug: string) => ['public-menu', slug] as const;
export const pickupSlotsKey = (slug: string) => ['pickup-slots', slug] as const;
export const preorderSettingsKey = (businessId: string) =>
  ['preorder-settings', businessId] as const;
export const aiImportKey = (businessId: string) => ['ai-import', businessId] as const;

/** Null when the shop is unknown, suspended or on the free plan. */
export async function fetchPublicMenu(slug: string): Promise<PublicMenu | null> {
  const result = await supabase.rpc('get_public_menu', { p_slug: slug });
  if (result.error) throw new Error(result.error.message);
  return (result.data as PublicMenu | null) ?? null;
}

/** Bookable pickup times, ISO strings in UTC. Empty when pickup is off. */
export async function fetchPickupSlots(slug: string): Promise<string[]> {
  const result = await supabase.rpc('get_pickup_slots', { p_slug: slug });
  if (result.error) throw new Error(result.error.message);
  return (result.data as string[] | null) ?? [];
}

/**
 * The database reads every price from the menu, checks the slot and keeps the
 * order held until payment. A repeated requestId returns the first order.
 */
export async function submitPickupOrder(
  slug: string,
  lines: TableOrderLineInput[],
  pickupAt: string,
  customerName: string,
  customerPhone: string | null,
  note: string | null,
  requestId: string,
  couponCode: string | null = null,
): Promise<PickupOrder> {
  const result = await supabase.rpc('place_pickup_order', {
    p_slug: slug,
    p_lines: lines,
    p_pickup_at: pickupAt,
    p_customer_name: customerName,
    p_customer_phone: customerPhone,
    p_note: note,
    p_client_request_id: requestId,
    p_coupon_code: couponCode,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as PickupOrder;
}

export interface PreorderSettings {
  is_enabled: boolean;
  open_time: string;
  last_order_time: string;
  lead_minutes: number;
  max_days: number;
}

const DEFAULT_PREORDER: PreorderSettings = {
  is_enabled: false,
  open_time: '10:00',
  last_order_time: '20:30',
  lead_minutes: 30,
  max_days: 2,
};

/** Owner only. A business with no row yet gets the defaults. */
export async function fetchPreorderSettings(businessId: string): Promise<PreorderSettings> {
  const { data, error } = await supabase
    .from('preorder_settings')
    .select('is_enabled, open_time, last_order_time, lead_minutes, max_days')
    .eq('business_id', businessId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return DEFAULT_PREORDER;
  return {
    is_enabled: Boolean(data.is_enabled),
    open_time: String(data.open_time).slice(0, 5),
    last_order_time: String(data.last_order_time).slice(0, 5),
    lead_minutes: Number(data.lead_minutes),
    max_days: Number(data.max_days),
  };
}

export async function savePreorderSettings(
  businessId: string,
  settings: PreorderSettings,
): Promise<void> {
  const result = await supabase.rpc('set_preorder_settings', {
    p_business_id: businessId,
    p_is_enabled: settings.is_enabled,
    p_open_time: settings.open_time,
    p_last_order_time: settings.last_order_time,
    p_lead_minutes: settings.lead_minutes,
    p_max_days: settings.max_days,
  });
  if (result.error) throw new Error(result.error.message);
}

/** Imports left this month: 1 on Free, 5 on Pro. */
export async function fetchAiImportRemaining(businessId: string): Promise<number> {
  const result = await supabase.rpc('ai_import_remaining', { p_business_id: businessId });
  if (result.error) throw new Error(result.error.message);
  return typeof result.data === 'number' ? result.data : 0;
}

export interface ImportedMenuItem {
  category: string;
  name: string;
  price_sen: number;
  description: string | null;
}

/** Sends one menu photo to the server. Nothing is saved until the owner confirms. */
export async function readMenuPhoto(
  businessId: string,
  image: string,
  mimeType: string,
): Promise<{ items: ImportedMenuItem[]; remaining: number }> {
  const response = await supabase.functions.invoke('menu-import', {
    body: { business_id: businessId, image, mime_type: mimeType },
  });
  const payload = response.data as {
    items?: ImportedMenuItem[];
    remaining?: number;
    error?: string;
  } | null;
  if (response.error) throw new Error(payload?.error ?? String(response.error));
  if (payload?.error) throw new Error(payload.error);
  if (!payload?.items?.length) throw new Error('No menu rows were found in that photo.');
  return { items: payload.items, remaining: payload.remaining ?? 0 };
}

/** The public link a shop can share for pickup orders. */
export function pickupUrl(slug: string): string {
  return `${window.location.origin}/p/${slug}`;
}
