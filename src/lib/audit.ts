import { supabase } from './supabase';
import { klDateKey } from './klTime';

export interface AuditRow {
  id: number;
  business_id: string | null;
  actor_user_id: string | null;
  actor_role: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown> & { actor_email?: string | null };
  created_at: string;
}

export interface SalesSummary {
  orderCount: number;
  grossSen: number;
  paidSen: number;
  refundedSen: number;
  cancelledCount: number;
  cancelledSen: number;
  cashSen: number;
  onlineSen: number;
}

export const auditKey = (businessId: string, dateKey: string) =>
  ['audit', businessId, dateKey] as const;

/** The day in Malaysia starts at 00:00 at UTC+8. */
function dayRange(dateKey: string): { start: string; end: string } {
  const start = new Date(`${dateKey}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export async function fetchAuditLog(businessId: string, dateKey: string): Promise<AuditRow[]> {
  const { start, end } = dayRange(dateKey);
  const { data, error } = await supabase
    .from('audit_log')
    .select('*')
    .eq('business_id', businessId)
    .gte('created_at', start)
    .lt('created_at', end)
    .order('created_at', { ascending: false })
    .limit(500)
    .returns<AuditRow[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Sales for one business day, built from the orders and the payments. */
export async function fetchSalesSummary(
  businessId: string,
  dateKey: string = klDateKey(),
): Promise<SalesSummary> {
  const { start, end } = dayRange(dateKey);

  const [orders, payments] = await Promise.all([
    supabase
      .from('orders')
      .select('status, payment_status, total_sen')
      .eq('business_id', businessId)
      .eq('business_date', dateKey)
      .returns<Array<{ status: string; payment_status: string; total_sen: number }>>(),
    supabase
      .from('payments')
      .select('provider, status, amount_sen')
      .eq('business_id', businessId)
      .gte('created_at', start)
      .lt('created_at', end)
      .returns<Array<{ provider: string; status: string; amount_sen: number }>>(),
  ]);

  if (orders.error) throw new Error(orders.error.message);
  if (payments.error) throw new Error(payments.error.message);

  const summary: SalesSummary = {
    orderCount: 0,
    grossSen: 0,
    paidSen: 0,
    refundedSen: 0,
    cancelledCount: 0,
    cancelledSen: 0,
    cashSen: 0,
    onlineSen: 0,
  };

  for (const order of orders.data ?? []) {
    if (order.status === 'cancelled') {
      summary.cancelledCount += 1;
      summary.cancelledSen += order.total_sen;
      continue;
    }
    summary.orderCount += 1;
    summary.grossSen += order.total_sen;
    if (order.payment_status === 'paid') summary.paidSen += order.total_sen;
  }

  for (const payment of payments.data ?? []) {
    if (payment.status === 'paid') {
      if (payment.provider === 'cash') summary.cashSen += payment.amount_sen;
      else summary.onlineSen += payment.amount_sen;
    }
    if (payment.status === 'refunded') {
      summary.refundedSen += payment.amount_sen;
    }
  }

  return summary;
}
