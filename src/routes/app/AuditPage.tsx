import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { auditKey, fetchAuditLog, fetchSalesSummary, type AuditRow } from '@/lib/audit';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime, klDateKey } from '@/lib/klTime';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';

const ACTION_KEYS: Record<string, TranslationKey> = {
  'order.created': 'audit.a.orderCreated',
  'order.status_changed': 'audit.a.orderStatus',
  'order.cancelled': 'audit.a.orderCancelled',
  'order.payment_changed': 'audit.a.orderPayment',
  'menu.item.created': 'audit.a.menuCreated',
  'menu.item.updated': 'audit.a.menuUpdated',
  'menu.item.deleted': 'audit.a.menuDeleted',
  'business.created': 'audit.a.businessCreated',
  'membership.added': 'audit.a.membership',
  'membership.changed': 'audit.a.membership',
  'membership.removed': 'audit.a.membership',
  'gateway.secret_changed': 'audit.a.gateway',
};

export default function AuditPage() {
  const { business } = useAuth();
  const businessId = business?.id ?? '';
  const today = klDateKey();
  const [day, setDay] = useState(today);

  const sales = useQuery({
    queryKey: [...auditKey(businessId, day), 'sales'],
    queryFn: () => fetchSalesSummary(businessId, day),
    enabled: Boolean(businessId),
  });

  const rows = useQuery({
    queryKey: auditKey(businessId, day),
    queryFn: () => fetchAuditLog(businessId, day),
    enabled: Boolean(businessId),
  });

  const showRowsSkeleton = useSkeleton(rows.isLoading);

  if (!business) return null;

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('audit.title')}</h1>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
          {t('audit.day')}
          <input
            type="date"
            className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            value={day}
            max={today}
            onChange={(event) => setDay(event.target.value || today)}
          />
        </label>
        {day !== today ? (
          <Button type="button" variant="secondary" onClick={() => setDay(today)}>
            {t('audit.today')}
          </Button>
        ) : null}
        <span className="ml-auto text-sm text-ink-soft dark:text-cream/85">
          {formatKLDate(day)}
        </span>
      </div>

      <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
        <h2 className="text-lg font-semibold">{t('audit.sales')}</h2>

        {sales.isError ? <Alert tone="error">{t('audit.failed')}</Alert> : null}

        {sales.data ? (
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat label={t('audit.orders')} value={String(sales.data.orderCount)} />
            <Stat label={t('audit.gross')} value={formatSen(sales.data.grossSen)} />
            <Stat label={t('audit.paid')} value={formatSen(sales.data.paidSen)} />
            <Stat label={t('audit.cash')} value={formatSen(sales.data.cashSen)} />
            <Stat label={t('audit.online')} value={formatSen(sales.data.onlineSen)} />
            <Stat label={t('audit.refunded')} value={formatSen(sales.data.refundedSen)} />
            <Stat
              label={t('audit.cancelled')}
              value={`${sales.data.cancelledCount} · ${formatSen(sales.data.cancelledSen)}`}
            />
          </dl>
        ) : (
          <SkeletonRows rows={2} />
        )}
      </article>

      <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
        <h2 className="text-lg font-semibold">{t('audit.actions')}</h2>

        {rows.isError ? <Alert tone="error">{t('audit.failed')}</Alert> : null}

        {showRowsSkeleton ? (
          <SkeletonRows rows={6} />
        ) : (rows.data ?? []).length === 0 ? (
          <Alert>{t('audit.empty')}</Alert>
        ) : (
          <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
            {(rows.data ?? []).map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm"
              >
                <span className="w-16 text-ink-soft dark:text-cream/85">
                  {formatKLTime(row.created_at)}
                </span>
                <span className="font-medium">{actionLabel(row.action)}</span>
                <span className="text-ink-soft dark:text-cream/90">{detailText(row)}</span>
                <span className="ml-auto text-xs text-ink-soft dark:text-cream/85">
                  {t('audit.by')} {actorText(row)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </article>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-ink-soft dark:text-cream/85">{label}</dt>
      <dd className="text-base font-semibold">{value}</dd>
    </div>
  );
}

function actionLabel(action: string): string {
  return t(ACTION_KEYS[action] ?? 'audit.a.other');
}

function actorText(row: AuditRow): string {
  const email = typeof row.details.actor_email === 'string' ? row.details.actor_email : null;
  if (email) return email;
  if (row.actor_role) return row.actor_role;
  return t('audit.system');
}

/** A short, human line about the change. */
function detailText(row: AuditRow): string {
  const details = row.details;
  const number = typeof details.order_number === 'number' ? `#${details.order_number}` : '';
  const from = typeof details.from === 'string' ? details.from : null;
  const to = typeof details.to === 'string' ? details.to : null;
  const name = typeof details.name === 'string' ? details.name : null;
  const reason = typeof details.reason === 'string' ? details.reason : null;
  const total = typeof details.total_sen === 'number' ? formatSen(details.total_sen) : null;

  if (row.action === 'order.created') {
    return [number, total].filter(Boolean).join(' · ');
  }
  if (row.action === 'order.status_changed' || row.action === 'order.cancelled') {
    return [number, from && to ? `${from} → ${to}` : null, reason ? `“${reason}”` : null]
      .filter(Boolean)
      .join(' · ');
  }
  if (row.action === 'order.payment_changed') {
    return [number, from && to ? `${from} → ${to}` : null, total].filter(Boolean).join(' · ');
  }
  if (row.action.startsWith('menu.item.')) {
    const price = typeof details.price_sen === 'number' ? formatSen(details.price_sen) : null;
    return [name, price].filter(Boolean).join(' · ');
  }
  if (row.target_type === 'business') return '';
  return '';
}
