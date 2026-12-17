import { supabase } from './supabase';

/** One active staff member of a shop, as the safe RPC returns it. */
export interface CrmStaff {
  user_id: string | null;
  email: string | null;
  name: string | null;
  role: string;
  invited_email: string | null;
}

/** One customer made from the orders that carry a name or a phone number. */
export interface CrmCustomer {
  key: string;
  name: string;
  phone: string;
  orders: number;
  paidSen: number;
  lastAt: string;
}

interface OrderContactRow {
  customer_name: string | null;
  customer_phone: string | null;
  total_sen: number;
  status: string;
  payment_status: string;
  created_at: string;
}

export const staffKey = (businessId: string) => ['crm-staff', businessId] as const;
export const customersKey = (businessId: string) => ['crm-customers', businessId] as const;

/** Staff names and emails for one shop. Owners, cashiers and kitchen may read. */
export async function fetchBusinessStaff(businessId: string): Promise<CrmStaff[]> {
  const result = await supabase.rpc('business_staff', { p_business_id: businessId });
  if (result.error) throw new Error(result.error.message);
  return (result.data as CrmStaff[] | null) ?? [];
}

/**
 * Customers for one shop, built from the newest orders that carry a customer
 * name or phone number. A phone number is the customer key when one is given.
 */
export async function fetchBusinessCustomers(businessId: string): Promise<CrmCustomer[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('customer_name, customer_phone, total_sen, status, payment_status, created_at')
    .eq('business_id', businessId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(1000)
    .returns<OrderContactRow[]>();

  if (error) throw new Error(error.message);

  const byKey = new Map<string, CrmCustomer>();

  for (const row of data ?? []) {
    const name = (row.customer_name ?? '').trim();
    const phone = (row.customer_phone ?? '').trim();
    if (!name && !phone) continue;

    const key = phone ? `p:${phone}` : `n:${name.toLowerCase()}`;
    const found = byKey.get(key);
    const paid = row.payment_status === 'paid' ? row.total_sen : 0;

    if (found) {
      found.orders += 1;
      found.paidSen += paid;
      if (!found.name && name) found.name = name;
      if (!found.phone && phone) found.phone = phone;
      continue;
    }

    byKey.set(key, {
      key,
      name,
      phone,
      orders: 1,
      paidSen: paid,
      lastAt: row.created_at,
    });
  }

  return [...byKey.values()]
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
    .slice(0, 25);
}
