import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import {
  cancelOrder,
  fetchOrders,
  isOpen,
  markOrderPaid,
  ordersKey,
  type OrderWithItems,
} from '@/lib/orders';
import { useBusinessChannel } from '@/lib/realtime';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime, klDateKey } from '@/lib/klTime';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/base/badges/chip';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';

const ordersKeyFor = (businessId: string, businessDate: string) =>
  [...ordersKey(businessId), businessDate] as const;

export default function OrdersPage() {
  const { business } = useAuth();
  const queryClient = useQueryClient();
  const businessId = business?.id ?? '';
  const live = useBusinessChannel(businessId || null);

  const today = klDateKey();
  const [businessDate, setBusinessDate] = useState(today);
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null);
  const [viewing, setViewing] = useState<OrderWithItems | null>(null);

  const queryKey = ordersKeyFor(businessId, businessDate);

  const { data: orders = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchOrders(businessId, businessDate),
    enabled: Boolean(businessId),
    refetchInterval: 30_000,
  });

  const showSkeleton = useSkeleton(isLoading);

  const action = useMutation({
    mutationFn: async (work: () => Promise<void>) => work(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ordersKey(businessId) }),
  });

  if (!business) return null;

  const totals = orders.reduce(
    (sum, order) => {
      if (order.status === 'cancelled') return sum;
      sum.all += order.total_sen;
      if (order.payment_status === 'paid') sum.paid += order.total_sen;
      return sum;
    },
    { all: 0, paid: 0 },
  );

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold">{t('orders.title')}</h1>
        <span className="text-sm text-ink-soft dark:text-cream/85">
          {formatKLDate(businessDate)}
        </span>
        <span
          className={
            'rounded-full px-3 py-1 text-xs font-medium ' +
            (live === 'live'
              ? 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft'
              : 'bg-cream-deep text-ink-soft dark:bg-night-soft dark:text-cream/90')
          }
        >
          {live === 'live' ? t('kitchen.live') : t('kitchen.connecting')}
        </span>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
          {t('orders.day')}
          <input
            type="date"
            className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            value={businessDate}
            max={today}
            onChange={(event) => setBusinessDate(event.target.value || today)}
          />
        </label>
        {businessDate !== today ? (
          <Button type="button" variant="secondary" onClick={() => setBusinessDate(today)}>
            {t('orders.today')}
          </Button>
        ) : null}
      </div>

      {action.isError ? <Alert tone="error">{t('orders.failed')}</Alert> : null}

      {showSkeleton ? (
        <SkeletonRows rows={5} />
      ) : orders.length === 0 ? (
        <Alert>{t('orders.empty')}</Alert>
      ) : (
        <>
          <div className="flex flex-wrap gap-4 text-sm">
            <span>
              {t('orders.total')}: <strong>{formatSen(totals.all)}</strong>
            </span>
            <span>
              {t('common.paid')}: <strong>{formatSen(totals.paid)}</strong>
            </span>
          </div>

          <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
            {orders.map((order) => (
              <OrderRow
                key={order.id}
                order={order}
                busy={action.isPending}
                onView={() => setViewing(order)}
                onMarkPaid={() =>
                  action.mutate(() => markOrderPaid(business.id, order, order.total_sen))
                }
                // Cancelling an order is a normal counter task, so the PIN does not hold it.
                onCancel={() => setCancelling(order)}
              />
            ))}
          </ul>
        </>
      )}

      {viewing ? <OrderDialog order={viewing} onClose={() => setViewing(null)} /> : null}

      {cancelling ? (
        <CancelDialog
          order={cancelling}
          busy={action.isPending}
          error={action.isError ? action.error.message : null}
          onClose={() => setCancelling(null)}
          onConfirm={(reason) =>
            action.mutate(async () => {
              await cancelOrder(cancelling.id, reason);
              setCancelling(null);
            })
          }
        />
      ) : null}
    </section>
  );
}

function CancelDialog({
  order,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  order: OrderWithItems;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason: string | null) => void;
}) {
  const [reason, setReason] = useState('');

  return (
    <Modal
      isOpen
      role="alertdialog"
      isDismissable={!busy}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      aria-label={t('orders.cancelTitle')}
    >
      <ModalHeader
        title={`${t('orders.cancelTitle')} #${order.order_number}`}
        description={t('orders.confirmCancel')}
        tone="danger"
      />
      <ModalBody>
        <div className="flex flex-col gap-3">
          {order.payment_status === 'paid' ? (
            <Alert>
              {t('orders.refundCash')} {formatSen(order.total_sen)}
            </Alert>
          ) : null}

          {error ? <Alert tone="error">{error}</Alert> : null}

          <input
            className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            placeholder={t('orders.cancelReason')}
            value={reason}
            maxLength={200}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button
          type="button"
          variant="danger"
          loading={busy}
          cta="cancel"
          onClick={() => onConfirm(reason.trim() || null)}
        >
          {t('orders.cancelConfirm')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function OrderDialog({ order, onClose }: { order: OrderWithItems; onClose: () => void }) {
  const discount = order.discount_sen ?? 0;
  const tax = order.tax_sen ?? 0;
  const subtotal = order.total_sen + discount - tax;
  return (
    <Modal
      isOpen
      size="lg"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-label={t('orders.viewTitle')}
    >
      <ModalHeader
        title={`${t('orders.viewTitle')} #${order.order_number}`}
        description={`${t(`orders.source.${order.source}` as TranslationKey)} · ${formatKLTime(order.created_at)}`}
      />
      <ModalBody>
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
            {order.order_items.map((item) => (
              <li key={item.id} className="flex gap-3 py-2 text-sm">
                <span className="font-semibold">{item.quantity}×</span>
                <div className="flex-1">
                  <div>{item.name}</div>
                  {item.options.length > 0 ? (
                    <div className="text-xs text-ink-soft dark:text-cream/85">
                      {item.options.map((option) => option.name).join(', ')}
                    </div>
                  ) : null}
                </div>
                <span>{formatSen(item.price_sen * item.quantity)}</span>
              </li>
            ))}
          </ul>

          {order.note ? (
            <p className="rounded-lg bg-cream-deep px-3 py-2 text-sm dark:bg-night-soft">
              {order.note}
            </p>
          ) : null}

          <div className="flex flex-col gap-1 border-t border-line pt-3 text-sm dark:border-night-line">
            <div className="flex justify-between">
              <span>{t('orders.subtotal')}</span>
              <span>{formatSen(subtotal)}</span>
            </div>
            {discount > 0 ? (
              <div className="flex justify-between">
                <span>
                  {t('orders.discount')}
                  {order.coupon_code ? ` (${order.coupon_code})` : ''}
                </span>
                <span>−{formatSen(discount)}</span>
              </div>
            ) : null}
            {tax > 0 ? (
              <div className="flex justify-between">
                <span>{t('orders.sst')}</span>
                <span>{formatSen(tax)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-base font-semibold text-text-primary">
              <span>{t('orders.total')}</span>
              <span>{formatSen(order.total_sen)}</span>
            </div>
          </div>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('common.close')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function OrderRow({
  order,
  busy,
  onView,
  onMarkPaid,
  onCancel,
}: {
  order: OrderWithItems;
  busy: boolean;
  onView: () => void;
  onMarkPaid: () => void;
  onCancel: () => void;
}) {
  const itemCount = order.order_items.reduce((sum, item) => sum + item.quantity, 0);
  const cancelled = order.status === 'cancelled';

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
      <span className="w-12 font-semibold">#{order.order_number}</span>
      <span className="w-16 text-sm text-ink-soft dark:text-cream/85">
        {formatKLTime(order.created_at)}
      </span>
      <span className="w-20 text-sm">{t(`orders.source.${order.source}` as TranslationKey)}</span>
      <span className="w-24 text-sm text-ink-soft dark:text-cream/85">
        {itemCount} {t('orders.items')}
      </span>
      <span className={'w-24 text-sm font-medium ' + (cancelled ? 'line-through opacity-80' : '')}>
        {formatSen(order.total_sen)}
      </span>
      <Chip color={statusColor(order.status)} variant="caption">
        {t(`orders.status.${order.status}` as TranslationKey)}
      </Chip>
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
      {order.pickup_at ? (
        <span className="text-xs text-ink-soft dark:text-cream/85">
          {t('orders.pickupAt')} {formatKLDate(order.pickup_at)} · {formatKLTime(order.pickup_at)}
        </span>
      ) : null}

      <span className="ml-auto flex flex-wrap gap-2">
        <button
          type="button"
          className="cta cta-enter min-h-11 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink dark:border-night-line dark:hover:border-cream/50"
          onClick={onView}
        >
          {t('orders.view')}
        </button>
        {!cancelled && (isOpen(order.status) || order.payment_status === 'unpaid') ? (
          <button
            type="button"
            className="cta cta-cancel min-h-11 rounded-full border border-accent bg-accent-soft px-4 text-sm font-semibold text-accent-deep hover:bg-accent hover:text-cream disabled:opacity-40 dark:border-accent dark:bg-accent/20 dark:text-accent-soft"
            disabled={busy}
            onClick={onCancel}
          >
            {t('orders.cancel')}
          </button>
        ) : null}
        {order.payment_status === 'unpaid' && !cancelled ? (
          <button
            type="button"
            className="cta cta-pay min-h-11 rounded-full bg-leaf px-4 text-sm font-semibold text-cream hover:bg-leaf/90 disabled:opacity-40"
            disabled={busy}
            onClick={onMarkPaid}
          >
            {t('orders.markPaid')}
          </button>
        ) : null}
      </span>
    </li>
  );
}

/** Chip colour for each order status. Green is live work, red is cancelled. */
function statusColor(status: OrderWithItems['status']): 'lime' | 'blue' | 'rose' | 'neutral' {
  if (status === 'cancelled') return 'rose';
  if (status === 'completed') return 'neutral';
  if (status === 'new') return 'blue';
  return 'lime';
}
