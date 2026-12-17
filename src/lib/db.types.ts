/**
 * Hand-written subset of database row types for phase 1.
 * Replace with `pnpm db:types` output once the local database runs.
 */
export type MembershipRole = 'owner' | 'cashier' | 'kitchen';
export type MembershipStatus = 'invited' | 'active' | 'removed' | 'pending';
export type BusinessStatus = 'active' | 'suspended';
export type OrderStatus =
  'awaiting_payment' | 'new' | 'preparing' | 'ready' | 'completed' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid' | 'refunded';
export type OrderSource = 'pos' | 'table' | 'pickup' | 'preorder';

export interface Business {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  /** Header logo height in pixels. */
  logo_size?: number;
  status: BusinessStatus;
  ui_theme?: 'dapurly' | 'minimal' | 'liquid_glass';
  category_layout?: 'list' | 'boxes';
  /** SST at 6% (8% on alcoholic items) is added to every order. */
  tax_enabled?: boolean;
  /** Static DuitNow QR image shown at the cashier. */
  static_qr_url?: string | null;
  created_at: string;
}

export interface Membership {
  id: string;
  business_id: string;
  user_id: string | null;
  invited_email: string | null;
  role: MembershipRole;
  status: MembershipStatus;
  created_at: string;
}

export interface Subscription {
  user_id: string;
  paid_until: string | null;
}

export interface MenuTab {
  id: string;
  business_id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface MenuCategory {
  id: string;
  business_id: string;
  tab_id: string | null;
  name: string;
  color?: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

export interface StockItem {
  id: string;
  business_id: string;
  name: string;
  unit: string;
  quantity: number;
  created_at: string;
  updated_at: string;
}

export interface MenuItem {
  id: string;
  business_id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  price_sen: number;
  image_url: string | null;
  color: string | null;
  track_stock: boolean;
  stock_quantity: number;
  stock_item_id?: string | null;
  stock_per_unit?: number;
  is_alcoholic?: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
}

export interface ItemOption {
  id: string;
  business_id: string;
  /** Null when the option is a universal add-on. */
  menu_item_id: string | null;
  /** Set when a universal add-on applies to one category. */
  category_id: string | null;
  name: string;
  price_delta_sen: number;
  sort_order: number;
  is_active: boolean;
}

export interface DiningTable {
  id: string;
  business_id: string;
  label: string;
  token: string;
  is_active: boolean;
  token_rotated_at: string | null;
  created_at: string;
}

export interface OrderItem {
  id: string;
  order_id: string;
  business_id: string;
  menu_item_id: string | null;
  name: string;
  price_sen: number;
  quantity: number;
  options: Array<{ name: string; price_delta_sen: number }>;
  note: string | null;
  is_alcoholic?: boolean;
}

export interface Payment {
  id: string;
  business_id: string;
  order_id: string;
  provider: 'bayarcash' | 'cash' | 'manual';
  provider_ref: string;
  amount_sen: number;
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  created_at: string;
}

export interface Order {
  id: string;
  business_id: string;
  order_number: number;
  business_date: string;
  source: OrderSource;
  status: OrderStatus;
  payment_status: PaymentStatus;
  total_sen: number;
  /** Coupon code, its discount and the SST part of the total. */
  coupon_code?: string | null;
  discount_sen?: number;
  tax_sen?: number;
  public_token: string;
  client_request_id: string | null;
  table_id: string | null;
  /** Pickup time for a pre-order. Null for counter and table orders. */
  pickup_at: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface Coupon {
  id: string;
  business_id: string;
  code: string;
  kind: 'percent' | 'fixed';
  /** Percent (1-100) or ringgit amount in sen. */
  value: number;
  min_spend_sen: number;
  max_uses: number | null;
  used_count: number;
  is_active: boolean;
  expires_at: string | null;
  created_at: string;
}

export interface TableReservation {
  id: string;
  business_id: string;
  customer_name: string;
  customer_phone: string;
  reserved_date: string;
  reserved_time: string;
  party_size: number;
  note: string | null;
  status: 'pending' | 'confirmed' | 'seated' | 'cancelled';
  created_at: string;
}

export interface Shift {
  id: string;
  business_id: string;
  user_id: string;
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  start_minute: number;
  end_minute: number;
  created_by: string | null;
  created_at: string;
}

export interface ShiftClock {
  id: string;
  business_id: string;
  user_id: string;
  shift_id: string | null;
  clock_in_at: string;
  clock_out_at: string | null;
  created_at: string;
}
