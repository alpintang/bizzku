import { supabase } from './supabase';
import type { Coupon } from './db.types';

export interface CouponInput {
  businessId: string;
  code: string;
  kind: 'percent' | 'fixed';
  /** Percent (1-100) or ringgit amount in sen. */
  value: number;
  minSpendSen: number;
  maxUses: number | null;
  expiresAt: string | null;
}

export interface CouponPreview {
  valid: boolean;
  discount_sen: number;
  min_spend_sen: number;
  kind?: 'percent' | 'fixed';
  value?: number;
  message: string | null;
}

export const couponsKey = (businessId: string) => ['coupons', businessId] as const;

export async function fetchCoupons(businessId: string): Promise<Coupon[]> {
  const { data, error } = await supabase
    .from('coupons')
    .select('*')
    .eq('business_id', businessId)
    .order('created_at', { ascending: false })
    .returns<Coupon[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function createCoupon(input: CouponInput): Promise<void> {
  const { error } = await supabase.from('coupons').insert({
    business_id: input.businessId,
    code: input.code.trim().toUpperCase(),
    kind: input.kind,
    value: input.value,
    min_spend_sen: input.minSpendSen,
    max_uses: input.maxUses,
    expires_at: input.expiresAt,
  });
  if (error) throw new Error(error.message);
}

export async function setCouponActive(couponId: string, active: boolean): Promise<void> {
  const { error } = await supabase.from('coupons').update({ is_active: active }).eq('id', couponId);
  if (error) throw new Error(error.message);
}

export async function deleteCoupon(couponId: string): Promise<void> {
  const { error } = await supabase.from('coupons').delete().eq('id', couponId);
  if (error) throw new Error(error.message);
}

/** Staff preview of a coupon at the cashier. */
export async function previewCoupon(
  businessId: string,
  code: string,
  subtotalSen: number,
): Promise<CouponPreview> {
  const result = await supabase.rpc('preview_coupon', {
    p_business_id: businessId,
    p_code: code,
    p_subtotal_sen: subtotalSen,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as CouponPreview;
}

/** Customer preview of a coupon on the table or pickup page. */
export async function previewPublicCoupon(input: {
  slug?: string | null;
  tableToken?: string | null;
  code: string;
  subtotalSen: number;
}): Promise<CouponPreview> {
  const result = await supabase.rpc('preview_public_coupon', {
    p_slug: input.slug ?? null,
    p_table_token: input.tableToken ?? null,
    p_code: input.code,
    p_subtotal_sen: input.subtotalSen,
  });
  if (result.error) throw new Error(result.error.message);
  return result.data as CouponPreview;
}
