import { supabase } from './supabase';

export interface AdminBusiness {
  business_id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  plan: 'free' | 'paid';
  paid_until: string | null;
  created_at: string;
  owner_email: string | null;
  orders_today: number;
  sales_today_sen: number;
}

export const adminKey = ['admin-businesses'] as const;
export const adminPlansKey = ['admin-paid-plans'] as const;

/** One paying account: Pro belongs to the person, not to a shop. */
export interface AdminPaidPlan {
  user_id: string;
  email: string | null;
  display_name: string | null;
  plan: 'free' | 'paid';
  paid_until: string | null;
  businesses: number;
  invoices_paid: number;
  total_paid_sen: number;
  last_paid_at: string | null;
}

/**
 * Row check only, so the page can show the MFA QR before aal2 exists.
 * Every admin call still needs is_platform_admin() (which requires aal2).
 */
export async function isPlatformAdmin(): Promise<boolean> {
  const result = await supabase.rpc('is_platform_admin_member');
  if (result.error) return false;
  return result.data === true;
}

export async function adminListBusinesses(): Promise<AdminBusiness[]> {
  const result = await supabase.rpc('admin_list_businesses');
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []) as AdminBusiness[];
}

export async function adminListPaidPlans(): Promise<AdminPaidPlan[]> {
  const result = await supabase.rpc('admin_list_paid_plans');
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []) as AdminPaidPlan[];
}

export async function adminSetPaidUntil(businessId: string, paidUntilIso: string): Promise<void> {
  const result = await supabase.rpc('admin_set_paid_until', {
    p_business_id: businessId,
    p_paid_until: paidUntilIso,
  });
  if (result.error) throw new Error(result.error.message);
}

export async function adminSetBusinessStatus(
  businessId: string,
  status: 'active' | 'suspended',
): Promise<void> {
  const result = await supabase.rpc('admin_set_business_status', {
    p_business_id: businessId,
    p_status: status,
  });
  if (result.error) throw new Error(result.error.message);
}

/** Adds whole months to the later of now and the current paid-until date. */
export function extendByMonths(paidUntil: string | null, months: number): string {
  const base =
    paidUntil && new Date(paidUntil).getTime() > Date.now() ? new Date(paidUntil) : new Date();
  const next = new Date(base);
  next.setMonth(next.getMonth() + months);
  return next.toISOString();
}
