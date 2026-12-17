import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { fetchPublicOrder, publicOrderKey, type PublicOrder } from '@/lib/publicOrder';
import { startOrderCheckout } from '@/lib/tableOrder';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime } from '@/lib/klTime';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import type { OrderStatus } from '@/lib/db.types';
import { usePageTitle } from '@/lib/pageTitle';

const STEPS: Array<{ status: OrderStatus; label: TranslationKey }> = [
  { status: 'new', label: 'status.step.new' },
  { status: 'preparing', label: 'status.step.preparing' },
  { status: 'ready', label: 'status.step.ready' },
  { status: 'completed', label: 'status.step.completed' },
];

const STEP_INDEX: Record<string, number> = {
  new: 0,
  preparing: 1,
  ready: 2,
  completed: 3,
};

export default function OrderStatusPage() {
  const { orderToken = '' } = useParams<{ orderToken: string }>();

  const { data, isLoading, isError } = useQuery({
    queryKey: publicOrderKey(orderToken),
    queryFn: () => fetchPublicOrder(orderToken),
    enabled: orderToken.length > 0,
    // The customer does not sign in, so this page polls instead of listening.
    // Background polling keeps the page current while it sits in another tab.
    refetchInterval: 5_000,
    refetchIntervalInBackground: true,
  });

  usePageTitle(data?.business_name);

  return (
    <main className="mx-auto flex min-h-full w-full max-w-md flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t('status.title')}</h1>

      {isLoading ? (
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('common.loading')}</p>
      ) : isError ? (
        <Alert tone="error">{t('error.generic')}</Alert>
      ) : !data ? (
        <Alert>{t('status.notFound')}</Alert>
      ) : (
        <OrderCard order={data} token={orderToken} />
      )}
    </main>
  );
}

function OrderCard({ order, token }: { order: PublicOrder; token: string }) {
  const currentStep = STEP_INDEX[order.status] ?? -1;
  const held = order.status === 'awaiting_payment';
  const cancelled = order.status === 'cancelled';
  const [payerName, setPayerName] = useState('');
  const [payerEmail, setPayerEmail] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const pay = async () => {
    setPaying(true);
    setPayError(null);
    try {
      const url = await startOrderCheckout(token, payerName, payerEmail);
      window.location.assign(url);
    } catch (caught) {
      setPayError(caught instanceof Error ? caught.message : t('status.payFailed'));
      setPaying(false);
    }
  };

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <span className="text-sm text-ink-soft dark:text-cream/90">{order.business_name}</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-bold">#{order.order_number}</span>
          <span className="text-sm text-ink-soft dark:text-cream/85">
            {formatKLTime(order.created_at)}
          </span>
        </div>
        <span className="text-xs text-ink-soft dark:text-cream/85">
          {t(`orders.source.${order.source}` as TranslationKey)}
          {order.table_label ? ` · ${order.table_label}` : ''}
        </span>
        {order.pickup_at ? (
          <span className="text-sm font-medium">
            {t('orders.pickupAt')} {formatKLDate(order.pickup_at)} · {formatKLTime(order.pickup_at)}
          </span>
        ) : null}
      </header>

      {cancelled ? (
        <Alert tone="error">
          {order.cancel_reason?.includes('timed out')
            ? t('status.cancelledTimeout')
            : t('status.cancelled')}
        </Alert>
      ) : null}
      {held && order.online_payment ? (
        <div className="flex flex-col gap-2">
          <Alert>{t('status.payHint')}</Alert>
          {payError ? <Alert tone="error">{payError}</Alert> : null}
          <input
            className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            placeholder={t('table.name')}
            value={payerName}
            maxLength={100}
            onChange={(event) => setPayerName(event.target.value)}
          />
          <input
            className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            placeholder={t('table.email')}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={payerEmail}
            maxLength={120}
            onChange={(event) => setPayerEmail(event.target.value)}
          />
          <Button type="button" loading={paying} cta="pay" onClick={() => void pay()}>
            {t('status.payNow')}
          </Button>
        </div>
      ) : null}
      {held && !order.online_payment ? <Alert>{t('status.waitingPayment')}</Alert> : null}

      {!cancelled && !held ? (
        <ol className="flex flex-col gap-2" aria-label={t('status.title')}>
          {STEPS.map((step, index) => {
            const done = index <= currentStep;
            return (
              <li key={step.status} className="flex items-center gap-3">
                <span
                  aria-hidden
                  className={
                    'flex size-6 shrink-0 items-center justify-center rounded-full text-xs ' +
                    (done
                      ? 'bg-accent text-cream'
                      : 'border border-line text-ink-soft dark:text-cream/90 dark:border-night-line dark:text-cream/85')
                  }
                >
                  {done ? '✓' : index + 1}
                </span>
                <span
                  className={
                    'text-sm ' +
                    (index === currentStep
                      ? 'font-semibold'
                      : done
                        ? 'text-ink-soft dark:text-cream/90'
                        : 'text-ink-soft dark:text-cream/90/70 dark:text-cream/75')
                  }
                >
                  {t(step.label)}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
          {t('status.yourOrder')}
        </h2>
        <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
          {order.items.map((item, index) => (
            <li key={`${item.name}-${index}`} className="flex gap-3 py-2 text-sm">
              <span className="font-semibold">{item.quantity}×</span>
              <div className="flex-1">
                <div>
                  {item.name}
                  {item.options.length > 0
                    ? ` (${item.options.map((option) => option.name).join(', ')})`
                    : ''}
                </div>
              </div>
              <span>{formatSen(item.price_sen * item.quantity)}</span>
            </li>
          ))}
        </ul>
      </section>

      {order.note ? (
        <p className="rounded-lg bg-cream-deep px-3 py-2 text-sm dark:bg-night-soft">
          {t('status.note')}: {order.note}
        </p>
      ) : null}

      <div className="flex items-center justify-between border-t border-line pt-3 dark:border-night-line">
        <span className="font-medium">{t('status.total')}</span>
        <span className="text-lg font-semibold">{formatSen(order.total_sen)}</span>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span
          className={
            'rounded-full px-3 py-1 text-xs font-medium ' +
            (order.payment_status === 'paid'
              ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
              : 'bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft')
          }
        >
          {t(`common.${order.payment_status}` as TranslationKey)}
        </span>
      </div>
    </article>
  );
}
