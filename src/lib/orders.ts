import { supabase } from './supabase';
import { klDateKey } from './klTime';
import type { Order, OrderItem, OrderStatus, PaymentStatus } from './db.types';

/** Query key root for every order list of one business. */
export const ordersKey = (businessId: string) => ['orders', businessId] as const;

export interface OrderWithItems extends Order {
  order_items: OrderItem[];
}

export interface OrderWithBusiness extends Order {
  business_name: string;
}

export interface CartLine {
  menuItemId: string;
  name: string;
  priceSen: number;
  quantity: number;
  options: Array<{ name: string; price_delta_sen: number }>;
  note: string | null;
  isAlcoholic?: boolean;
}

const OPEN_STATUSES: OrderStatus[] = ['new', 'preparing', 'ready'];

/** Live board: everything the kitchen still has to cook. */
export async function fetchOpenOrders(businessId: string): Promise<OrderWithItems[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*)')
    .eq('business_id', businessId)
    .in('status', OPEN_STATUSES)
    .order('created_at', { ascending: true })
    .returns<OrderWithItems[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** One business day in Kuala Lumpur, newest first. */
export async function fetchOrders(
  businessId: string,
  businessDate: string = klDateKey(),
): Promise<OrderWithItems[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*)')
    .eq('business_id', businessId)
    .eq('business_date', businessDate)
    .order('created_at', { ascending: false })
    .returns<OrderWithItems[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * The newest orders across every shop the account owns, for the account log.
 * The owner's row-level policy allows each shop in the list.
 */
export async function fetchOrdersForShops(
  shops: Array<{ id: string; name: string }>,
  limit = 100,
): Promise<OrderWithBusiness[]> {
  if (shops.length === 0) return [];
  const ids = shops.map((shop) => shop.id);
  const names = new Map(shops.map((shop) => [shop.id, shop.name]));

  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .in('business_id', ids)
    .order('created_at', { ascending: false })
    .limit(limit)
    .returns<Order[]>();

  if (error) throw new Error(error.message);
  return (data ?? []).map((order) => ({
    ...order,
    business_name: names.get(order.business_id) ?? order.business_id,
  }));
}

/**
 * Cancels an open order. A paid cash order is marked refunded in the same step.
 * A paid online order must be refunded in Bayarcash first.
 */
export async function cancelOrder(orderId: string, reason: string | null): Promise<void> {
  const { error } = await supabase.rpc('cancel_order', {
    p_order_id: orderId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
}

export type CounterPayment = 'cash' | 'qr' | 'later';

export interface CreateOrderInput {
  businessId: string;
  createdBy: string;
  lines: CartLine[];
  note: string | null;
  /** Cash, static QR shown at the counter, or pay later. */
  payment: CounterPayment;
  couponCode: string | null;
}

/**
 * Creates a counter order and its lines. The database assigns the daily order
 * number and recalculates discount, SST and the total from the lines.
 *
 * A retry with the same clientRequestId cannot create a second order: the
 * unique index on (business_id, client_request_id) rejects it.
 */
export async function createOrder(
  input: CreateOrderInput,
  clientRequestId: string,
): Promise<OrderWithItems> {
  const { businessId, createdBy, lines, note, payment, couponCode } = input;

  const { data: order, error } = await supabase
    .from('orders')
    .insert({
      business_id: businessId,
      source: 'pos',
      status: 'new',
      // Lines are added while the order is unpaid. A paid order rejects new
      // lines, so the payment step comes after the lines.
      payment_status: 'unpaid',
      created_by: createdBy,
      note,
      client_request_id: clientRequestId,
      coupon_code: couponCode ? couponCode.trim().toUpperCase() : null,
    })
    .select('*')
    .returns<Order[]>()
    .single();

  if (error) throw new Error(error.message);

  const { data: items, error: itemError } = await supabase
    .from('order_items')
    .insert(
      lines.map((line) => ({
        order_id: order.id,
        business_id: businessId,
        menu_item_id: line.menuItemId,
        name: line.name,
        price_sen: line.priceSen,
        quantity: line.quantity,
        options: line.options,
        note: line.note,
        is_alcoholic: Boolean(line.isAlcoholic),
      })),
    )
    .select('*')
    .returns<OrderItem[]>();

  if (itemError) throw new Error(itemError.message);

  // Read the order again: the database has added discount, SST and the total.
  const { data: priced, error: readError } = await supabase
    .from('orders')
    .select('*')
    .eq('id', order.id)
    .eq('business_id', businessId)
    .returns<Order[]>()
    .single();
  if (readError) throw new Error(readError.message);

  let paymentStatus: Order['payment_status'] = 'unpaid';

  if (payment !== 'later') {
    const { error: payError } = await supabase
      .from('orders')
      .update({ payment_status: 'paid' })
      .eq('id', order.id)
      .eq('business_id', businessId);
    if (payError) throw new Error(payError.message);
    paymentStatus = 'paid';
    await recordCounterPayment(businessId, order.id, priced.total_sen, payment);
  }

  return { ...priced, payment_status: paymentStatus, order_items: items ?? [] };
}

export function totalOf(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.priceSen * line.quantity, 0);
}

/** Counter money taken once: cash or the static QR. One row per order. */
export async function recordCounterPayment(
  businessId: string,
  orderId: string,
  amountSen: number,
  method: 'cash' | 'qr' = 'cash',
): Promise<void> {
  const provider = method === 'cash' ? 'cash' : 'manual';
  const { error } = await supabase.from('payments').insert({
    business_id: businessId,
    order_id: orderId,
    provider,
    provider_ref: `${orderId}:${method}`,
    amount_sen: amountSen,
    status: 'paid',
  });
  if (error) throw new Error(error.message);
}

/** Confirms payment and releases a held customer order to the kitchen. */
export async function markOrderPaid(
  businessId: string,
  order: Order,
  amountSen: number,
): Promise<void> {
  const { error } = await supabase
    .from('orders')
    .update({
      payment_status: 'paid',
      status: order.status === 'awaiting_payment' ? 'new' : order.status,
    })
    .eq('id', order.id)
    .eq('business_id', businessId);
  if (error) throw new Error(error.message);

  await recordCounterPayment(businessId, order.id, amountSen, 'cash');
}

export async function setOrderStatus(
  businessId: string,
  orderId: string,
  status: OrderStatus,
): Promise<void> {
  const { error } = await supabase
    .from('orders')
    .update({ status })
    .eq('id', orderId)
    .eq('business_id', businessId);
  if (error) throw new Error(error.message);
}

export function isOpen(status: OrderStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

export function paymentLabel(status: PaymentStatus): 'paid' | 'unpaid' | 'refunded' {
  return status;
}
