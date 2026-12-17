import { supabase } from './supabase';
import { klDateKey } from './klTime';

export type SalesRange = 'day' | 'month' | 'year';

export interface SalesPoint {
  key: string;
  label: string;
  orders: number;
  salesSen: number;
}

/** One line on the sales graph: all points for one shop. */
export interface ShopSeries {
  businessId: string;
  businessName: string;
  points: SalesPoint[];
  orders: number;
  salesSen: number;
}

const MONEY_ROWS = 'business_date, total_sen, status, payment_status';

interface SalesRow {
  business_date: string;
  total_sen: number;
}

interface ShopSalesRow extends SalesRow {
  business_id: string;
  business_name: string;
}

function startKey(range: SalesRange, today: string): string {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  if (range === 'day') {
    const start = new Date(Date.UTC(year, month - 1, day - 13));
    return start.toISOString().slice(0, 10);
  }
  if (range === 'month') {
    const start = new Date(Date.UTC(year, month - 12, 1));
    return start.toISOString().slice(0, 10);
  }
  return `${year - 4}-01-01`;
}

function monthLabel(dateKey: string): string {
  const [year, month] = dateKey.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-MY', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function dayLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-MY', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/** Every bucket for the range, empty or not. */
function emptyBuckets(range: SalesRange): SalesPoint[] {
  const buckets: SalesPoint[] = [];
  if (range === 'day') {
    for (let offset = 13; offset >= 0; offset -= 1) {
      const [year, month, day] = klDateKey().split('-').map(Number) as [number, number, number];
      const date = new Date(Date.UTC(year, month - 1, day - offset));
      const key = date.toISOString().slice(0, 10);
      buckets.push({ key, label: dayLabel(key), orders: 0, salesSen: 0 });
    }
  } else if (range === 'month') {
    for (let offset = 11; offset >= 0; offset -= 1) {
      const [year, month] = klDateKey().split('-').map(Number) as [number, number];
      const date = new Date(Date.UTC(year, month - 1 - offset, 1));
      const key = date.toISOString().slice(0, 7);
      buckets.push({ key, label: monthLabel(`${key}-01`), orders: 0, salesSen: 0 });
    }
  } else {
    const year = Number(klDateKey().slice(0, 4));
    for (let offset = 4; offset >= 0; offset -= 1) {
      const key = String(year - offset);
      buckets.push({ key, label: key, orders: 0, salesSen: 0 });
    }
  }
  return buckets;
}

function bucketKey(businessDate: string, range: SalesRange): string {
  return range === 'day'
    ? businessDate
    : range === 'month'
      ? businessDate.slice(0, 7)
      : businessDate.slice(0, 4);
}

/** Rows of paid orders, grouped into day, month or year buckets. */
export function buildSeries(rows: SalesRow[], range: SalesRange): SalesPoint[] {
  const buckets = new Map(emptyBuckets(range).map((point) => [point.key, point]));

  rows.forEach((row) => {
    const bucket = buckets.get(bucketKey(row.business_date, range));
    if (!bucket) return;
    bucket.orders += 1;
    bucket.salesSen += row.total_sen;
  });

  return [...buckets.values()];
}

/** One series per shop, each with the full set of buckets. */
function buildShopSeries(rows: ShopSalesRow[], range: SalesRange): ShopSeries[] {
  const byShop = new Map<string, { name: string; rows: SalesRow[] }>();
  rows.forEach((row) => {
    const entry = byShop.get(row.business_id) ?? { name: row.business_name, rows: [] };
    entry.rows.push({ business_date: row.business_date, total_sen: row.total_sen });
    byShop.set(row.business_id, entry);
  });

  return [...byShop.entries()]
    .map(([businessId, entry]) => {
      const points = buildSeries(entry.rows, range);
      return {
        businessId,
        businessName: entry.name,
        points,
        orders: points.reduce((sum, point) => sum + point.orders, 0),
        salesSen: points.reduce((sum, point) => sum + point.salesSen, 0),
      };
    })
    .sort((a, b) => b.salesSen - a.salesSen || a.businessName.localeCompare(b.businessName));
}

/** Every business at once, for the admin console. */
export async function fetchPlatformSalesSeries(range: SalesRange): Promise<ShopSeries[]> {
  const { data, error } = await supabase
    .rpc('admin_sales_rows', { p_range: range })
    .returns<ShopSalesRow[]>();

  if (error) throw new Error(error.message);
  return buildShopSeries((data ?? []) as ShopSalesRow[], range);
}

/** Paid sales for one business, grouped by day, month or year. */
export async function fetchSalesSeries(
  businessId: string,
  range: SalesRange,
): Promise<SalesPoint[]> {
  const today = klDateKey();
  const start = startKey(range, today);

  const { data, error } = await supabase
    .from('orders')
    .select(MONEY_ROWS)
    .eq('business_id', businessId)
    .gte('business_date', start)
    .lte('business_date', today)
    .eq('payment_status', 'paid')
    .neq('status', 'cancelled')
    .returns<Array<{ business_date: string; total_sen: number }>>();

  if (error) throw new Error(error.message);

  return buildSeries(data ?? [], range);
}

/** One series per selected shop, for the owner's all-shops view. */
export async function fetchShopsSalesSeries(
  shops: Array<{ id: string; name: string }>,
  range: SalesRange,
): Promise<ShopSeries[]> {
  if (shops.length === 0) return [];
  const today = klDateKey();
  const start = startKey(range, today);
  const ids = shops.map((shop) => shop.id);

  const { data, error } = await supabase
    .from('orders')
    .select('business_id, business_date, total_sen, status, payment_status')
    .in('business_id', ids)
    .gte('business_date', start)
    .lte('business_date', today)
    .eq('payment_status', 'paid')
    .neq('status', 'cancelled')
    .returns<Array<SalesRow & { business_id: string }>>();

  if (error) throw new Error(error.message);

  const names = new Map(shops.map((shop) => [shop.id, shop.name]));
  const rows: ShopSalesRow[] = (data ?? []).map((row) => ({
    business_id: row.business_id,
    business_name: names.get(row.business_id) ?? row.business_id,
    business_date: row.business_date,
    total_sen: row.total_sen,
  }));
  return buildShopSeries(rows, range);
}

/** Adds the shops together bucket by bucket, for the totalled summary. */
export function combineSeries(series: ShopSeries[]): SalesPoint[] {
  if (series.length === 0) return [];
  return series[0]!.points.map((point, index) => ({
    key: point.key,
    label: point.label,
    orders: series.reduce((sum, shop) => sum + (shop.points[index]?.orders ?? 0), 0),
    salesSen: series.reduce((sum, shop) => sum + (shop.points[index]?.salesSen ?? 0), 0),
  }));
}

/** Distinct colours for the shop lines. */
export const SHOP_COLORS = [
  '#B3261E',
  '#17493B',
  '#B7791F',
  '#2563EB',
  '#7C3AED',
  '#0F766E',
  '#C2410C',
  '#475569',
];

export function shopColor(index: number): string {
  return SHOP_COLORS[index % SHOP_COLORS.length]!;
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Downloads rows as a CSV file that opens in a spreadsheet. */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): void {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Sales rows for one or more shops: one row per shop and period. */
export function exportSalesCsv(series: ShopSeries[], range: SalesRange): void {
  const rows: Array<Array<string | number>> = [];
  series.forEach((shop) => {
    shop.points.forEach((point) => {
      rows.push([shop.businessName, point.label, point.orders, (point.salesSen / 100).toFixed(2)]);
    });
  });
  if (series.length > 1) {
    rows.push([
      'All shops',
      'Total',
      series.reduce((sum, shop) => sum + shop.orders, 0),
      (series.reduce((sum, shop) => sum + shop.salesSen, 0) / 100).toFixed(2),
    ]);
  }
  downloadCsv(
    `bizzku-sales-${range}-${klDateKey()}.csv`,
    ['Business', 'Period', 'Paid orders', 'Paid sales (RM)'],
    rows,
  );
}

export const salesKey = (businessId: string, range: SalesRange) =>
  ['sales-series', businessId, range] as const;

export const allShopsSalesKey = (ids: string, range: SalesRange) =>
  ['sales-series-all', ids, range] as const;

export const platformSalesKey = (range: SalesRange) => ['platform-sales', range] as const;
