import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  allShopsSalesKey,
  combineSeries,
  exportSalesCsv,
  fetchShopsSalesSeries,
  type SalesRange,
} from '@/lib/salesReport';
import { fetchOrdersForShops } from '@/lib/orders';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime } from '@/lib/klTime';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { SalesLineChart } from '@/components/SalesLineChart';
import { Skeleton, useSkeleton } from '@/components/ui/Skeleton';

type ReportTab = 'sales' | 'orders';

const RANGES: Array<{ key: SalesRange; label: TranslationKey }> = [
  { key: 'day', label: 'sales.byDay' },
  { key: 'month', label: 'sales.byMonth' },
  { key: 'year', label: 'sales.byYear' },
];

/**
 * The owner's account-wide reports. Sales and order logs cover every business
 * the account owns, not only the shop open in the app.
 */
export function AccountReports({ shops }: { shops: Array<{ id: string; name: string }> }) {
  const [tab, setTab] = useState<ReportTab>('sales');

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('account.reports')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('account.reportsBody')}</p>
      </header>

      <div
        role="tablist"
        aria-label={t('account.reports')}
        className="flex w-fit flex-wrap gap-1 rounded-full border border-line p-1 dark:border-night-line"
      >
        {(
          [
            { id: 'sales', label: t('account.tabSales') },
            { id: 'orders', label: t('account.tabOrders') },
          ] as Array<{ id: ReportTab; label: string }>
        ).map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={tab === option.id}
            onClick={() => setTab(option.id)}
            className={
              'cta cta-enter min-h-11 rounded-full px-4 text-sm font-semibold ' +
              (tab === option.id
                ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                : 'text-ink-soft hover:text-ink dark:text-cream/90 dark:hover:text-cream')
            }
          >
            {option.label}
          </button>
        ))}
      </div>

      {tab === 'sales' ? <SalesPanel shops={shops} /> : <OrdersPanel shops={shops} />}
    </article>
  );
}

function SalesPanel({ shops }: { shops: Array<{ id: string; name: string }> }) {
  const [range, setRange] = useState<SalesRange>('day');
  const [exportError, setExportError] = useState<string | null>(null);
  const ids = shops.map((shop) => shop.id).join(',');

  const series = useQuery({
    queryKey: allShopsSalesKey(ids, range),
    queryFn: () => fetchShopsSalesSeries(shops, range),
    enabled: shops.length > 0,
  });

  const showSkeleton = useSkeleton(series.isLoading);
  const shownSeries = series.data ?? [];
  const combined = combineSeries(shownSeries);
  // The three top numbers follow the Day/Month/Year choice: today, this month or this year.
  const latest = combined[combined.length - 1] ?? { salesSen: 0, orders: 0 };
  const total = latest.salesSen;
  const orders = latest.orders;
  const average = orders > 0 ? Math.round(total / orders) : 0;
  const best = combined.reduce(
    (top, point) => (point.salesSen > top.salesSen ? point : top),
    combined[0] ?? { key: '', label: '-', orders: 0, salesSen: 0 },
  );
  const period = t(`sales.period.${range}` as TranslationKey);

  const stats = [
    { label: `${t('sales.total')} · ${period}`, value: formatSen(total) },
    { label: `${t('sales.orders')} · ${period}`, value: String(orders) },
    { label: `${t('sales.average')} · ${period}`, value: formatSen(average) },
    {
      label: t('sales.best'),
      value: best.salesSen > 0 ? `${best.label} · ${formatSen(best.salesSen)}` : '-',
    },
  ];

  const download = () => {
    setExportError(null);
    try {
      if (shownSeries.length === 0) return;
      exportSalesCsv(shownSeries, range);
    } catch {
      setExportError(t('sales.exportFailed'));
    }
  };

  if (shops.length === 0) return <Alert>{t('account.reportsEmpty')}</Alert>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-full border border-line p-1 dark:border-night-line">
          {RANGES.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={range === option.key}
              onClick={() => setRange(option.key)}
              className={
                'cta cta-enter min-h-11 rounded-full px-4 text-sm font-semibold ' +
                (range === option.key
                  ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                  : 'text-ink-soft hover:text-ink dark:text-cream/90 dark:hover:text-cream')
              }
            >
              {t(option.label)}
            </button>
          ))}
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={shownSeries.length === 0 || series.isLoading}
          cta="enter"
          onClick={download}
        >
          {t('sales.export')}
        </Button>
      </div>

      {series.isError ? <Alert tone="error">{t('account.salesFailed')}</Alert> : null}
      {exportError ? <Alert tone="error">{exportError}</Alert> : null}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="flex min-w-0 flex-col gap-1 rounded-2xl border border-line bg-cream/60 p-4 dark:border-night-line dark:bg-night-soft"
          >
            <dt className="text-xs font-semibold text-ink-soft dark:text-cream/85">{stat.label}</dt>
            <dd className="money text-2xl break-words">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <div className="rounded-2xl border border-line p-4 dark:border-night-line">
        {showSkeleton || series.isLoading ? (
          <Skeleton className="h-72 w-full rounded-xl" />
        ) : shownSeries.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-soft dark:text-cream/85">
            {t('sales.paidOnly')}
          </p>
        ) : (
          <SalesLineChart key={ids} series={shownSeries} />
        )}
      </div>

      <p className="text-xs text-ink-soft dark:text-cream/85">{t('sales.paidOnly')}</p>
    </div>
  );
}

function OrdersPanel({ shops }: { shops: Array<{ id: string; name: string }> }) {
  const ids = shops.map((shop) => shop.id).join(',');

  const logs = useQuery({
    queryKey: ['account-orders', ids],
    queryFn: () => fetchOrdersForShops(shops),
    enabled: shops.length > 0,
  });

  const showSkeleton = useSkeleton(logs.isLoading);

  if (shops.length === 0) return <Alert>{t('account.reportsEmpty')}</Alert>;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-soft dark:text-cream/90">{t('account.ordersBody')}</p>
      {logs.isError ? <Alert tone="error">{t('account.ordersFailed')}</Alert> : null}

      {showSkeleton || logs.isLoading ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : (logs.data ?? []).length === 0 ? (
        <Alert>{t('account.ordersEmpty')}</Alert>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
            {(logs.data ?? []).map((order) => (
              <li key={order.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <span className="min-w-32 flex-1 text-sm font-semibold">{order.business_name}</span>
                <span className="w-32 text-sm text-ink-soft dark:text-cream/85">
                  {formatKLDate(order.created_at)} · {formatKLTime(order.created_at)}
                </span>
                <span className="w-14 font-semibold">#{order.order_number}</span>
                <span className="w-24 text-sm font-medium">{formatSen(order.total_sen)}</span>
                <span className="w-24 text-sm text-ink-soft dark:text-cream/85">
                  {t(`orders.source.${order.source}` as TranslationKey)}
                </span>
                <span className="w-24 text-sm">
                  {t(`orders.status.${order.status}` as TranslationKey)}
                </span>
                <span
                  className={
                    'text-xs font-medium ' +
                    (order.payment_status === 'paid'
                      ? 'text-leaf dark:text-leaf-soft'
                      : 'text-accent dark:text-accent-soft')
                  }
                >
                  {t(`common.${order.payment_status}` as TranslationKey)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-soft dark:text-cream/85">{t('account.ordersLimit')}</p>
        </>
      )}
    </div>
  );
}
