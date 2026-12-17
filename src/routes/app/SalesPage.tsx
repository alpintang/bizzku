import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import {
  allShopsSalesKey,
  combineSeries,
  exportSalesCsv,
  fetchShopsSalesSeries,
  type SalesRange,
} from '@/lib/salesReport';
import { formatSen } from '@/lib/money';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { SalesLineChart } from '@/components/SalesLineChart';
import { Skeleton, useSkeleton } from '@/components/ui/Skeleton';

const RANGES: Array<{ key: SalesRange; label: TranslationKey }> = [
  { key: 'day', label: 'sales.byDay' },
  { key: 'month', label: 'sales.byMonth' },
  { key: 'year', label: 'sales.byYear' },
];

/** Sales for the business open now. Other businesses live under Account. */
export default function SalesPage() {
  const { business } = useAuth();
  const [range, setRange] = useState<SalesRange>('day');
  const [exportError, setExportError] = useState<string | null>(null);

  const shops = business ? [{ id: business.id, name: business.name }] : [];
  const series = useQuery({
    queryKey: allShopsSalesKey(business?.id ?? '', range),
    queryFn: () => fetchShopsSalesSeries(shops, range),
    enabled: Boolean(business),
  });

  const showSkeleton = useSkeleton(series.isLoading);

  if (!business) return null;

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

  return (
    <section className="flex w-full max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl">{t('sales.title')}</h1>
          <p className="text-sm text-ink-soft dark:text-cream/85">{t('sales.shopsSummary')}</p>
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
      </header>

      {series.isError ? <Alert tone="error">{t('sales.failed')}</Alert> : null}
      {exportError ? <Alert tone="error">{exportError}</Alert> : null}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="flex flex-col gap-1 rounded-2xl border border-line bg-cream/60 p-4 dark:border-night-line dark:bg-night-soft"
          >
            <dt className="text-xs font-semibold text-ink-soft dark:text-cream/85">{stat.label}</dt>
            <dd className="money text-2xl whitespace-nowrap">{stat.value}</dd>
          </div>
        ))}
      </dl>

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

      <div className="rounded-2xl border border-line p-4 dark:border-night-line">
        {showSkeleton || series.isLoading ? (
          <Skeleton className="h-72 w-full rounded-xl" />
        ) : shownSeries.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-soft dark:text-cream/85">
            {t('sales.paidOnly')}
          </p>
        ) : (
          <SalesLineChart key={business.id} series={shownSeries} />
        )}
      </div>

      <p className="text-xs text-ink-soft dark:text-cream/85">{t('sales.paidOnly')}</p>
    </section>
  );
}
