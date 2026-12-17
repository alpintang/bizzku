import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { fetchOpenOrders, ordersKey, setOrderStatus, type OrderWithItems } from '@/lib/orders';
import { useBusinessChannel } from '@/lib/realtime';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime } from '@/lib/klTime';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import type { OrderStatus } from '@/lib/db.types';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';

const COLUMNS: Array<{ status: OrderStatus; label: TranslationKey }> = [
  { status: 'new', label: 'kitchen.new' },
  { status: 'preparing', label: 'kitchen.preparing' },
  { status: 'ready', label: 'kitchen.ready' },
];

const NEXT: Partial<Record<OrderStatus, { status: OrderStatus; label: TranslationKey }>> = {
  new: { status: 'preparing', label: 'kitchen.start' },
  preparing: { status: 'ready', label: 'kitchen.markReady' },
  ready: { status: 'completed', label: 'kitchen.complete' },
};

export default function KitchenPage() {
  const { business } = useAuth();
  const queryClient = useQueryClient();
  const businessId = business?.id ?? '';
  const live = useBusinessChannel(businessId || null);
  // The ticket that just changed column, so it can settle into its new place.
  const [movedId, setMovedId] = useState<string | null>(null);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ordersKey(businessId),
    queryFn: () => fetchOpenOrders(businessId),
    enabled: Boolean(businessId),
    // The channel is the fast path. This poll is the safety net for a missed
    // event or a dropped socket.
    refetchInterval: 30_000,
  });

  const showSkeleton = useSkeleton(isLoading);

  const move = useMutation({
    mutationFn: ({ orderId, status }: { orderId: string; status: OrderStatus }) =>
      setOrderStatus(businessId, orderId, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ordersKey(businessId) }),
  });

  useEffect(() => {
    if (!movedId) return;
    const timer = window.setTimeout(() => setMovedId(null), 900);
    return () => window.clearTimeout(timer);
  }, [movedId]);

  if (!business) return null;

  return (
    <section className="kitchen-board flex h-full min-h-0 flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{t('kitchen.title')}</h1>
        <span
          className={
            'rounded-full px-3 py-1 text-xs font-medium ' +
            (live === 'live'
              ? 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft'
              : live === 'connecting'
                ? 'bg-cream-deep text-ink-soft dark:bg-night-soft dark:text-cream/90'
                : 'bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft')
          }
        >
          {live === 'live'
            ? t('kitchen.live')
            : live === 'connecting'
              ? t('kitchen.connecting')
              : t('kitchen.offline')}
        </span>
      </header>

      {live === 'offline' ? <Alert tone="error">{t('kitchen.offline')}</Alert> : null}
      {move.isError ? <Alert tone="error">{t('kitchen.failed')}</Alert> : null}

      {showSkeleton ? (
        <SkeletonRows rows={3} />
      ) : orders.length === 0 ? (
        <div className="compartment flex flex-col gap-2 p-6">
          <p className="text-lg font-bold">{t('kitchen.empty')}</p>
          <p className="text-sm text-ink-soft dark:text-cream/90">{t('kitchen.emptyBody')}</p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-3">
          {COLUMNS.map((column) => {
            const columnOrders = orders.filter((order) => order.status === column.status);
            return (
              <div
                key={column.status}
                className="flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain pr-1"
              >
                <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
                  {t(column.label)} ({columnOrders.length})
                </h2>
                {columnOrders.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    busy={move.isPending}
                    justMoved={movedId === order.id}
                    onAdvance={() => {
                      const next = NEXT[order.status];
                      if (next) {
                        setMovedId(order.id);
                        move.mutate({ orderId: order.id, status: next.status });
                      }
                    }}
                  />
                ))}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function waitingMinutes(createdAt: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60_000));
}

function OrderCard({
  order,
  busy,
  justMoved,
  onAdvance,
}: {
  order: OrderWithItems;
  busy: boolean;
  justMoved?: boolean;
  onAdvance: () => void;
}) {
  const next = NEXT[order.status];
  const label = NEXT[order.status]?.label;
  const [leaving, setLeaving] = useState(false);

  // Let the ticket lift off the old column before it changes status.
  const advance = () => {
    if (leaving) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onAdvance();
      return;
    }
    setLeaving(true);
    window.setTimeout(onAdvance, 220);
  };

  return (
    <article
      className={
        'flex flex-col gap-2 rounded-2xl border border-line p-3 dark:border-night-line ' +
        (leaving ? 'ticket-leaving' : justMoved ? 'ticket-entering' : '')
      }
    >
      <header className="flex items-baseline gap-2">
        <span className="text-2xl font-bold">#{order.order_number}</span>
        <span className="text-sm text-ink-soft dark:text-cream/90">
          {t(`orders.source.${order.source}` as TranslationKey)}
        </span>
        <span className="ml-auto text-sm text-ink-soft dark:text-cream/85">
          {formatKLTime(order.created_at)}
        </span>
      </header>

      <p className="text-xs text-ink-soft dark:text-cream/85">
        {waitingMinutes(order.created_at)} min {t('kitchen.waiting')}
      </p>

      {order.pickup_at ? (
        <p className="rounded-lg bg-accent-soft px-2 py-1 text-sm font-medium text-accent-deep dark:bg-accent/20 dark:text-accent-soft">
          {t('orders.pickupAt')} {formatKLDate(order.pickup_at)} · {formatKLTime(order.pickup_at)}
        </p>
      ) : null}

      <ul className="flex flex-col gap-1">
        {order.order_items.map((item) => (
          <li key={item.id} className="flex gap-2 text-sm">
            <span className="font-semibold">{item.quantity}×</span>
            <span>
              {item.name}
              {item.options.length > 0
                ? ` (${item.options.map((option) => option.name).join(', ')})`
                : ''}
            </span>
          </li>
        ))}
      </ul>

      {order.note ? (
        <p className="rounded-lg bg-cream-deep px-2 py-1 text-sm dark:bg-night-soft">
          {order.note}
        </p>
      ) : null}

      <div className="flex items-center justify-between">
        <span className="text-sm text-ink-soft dark:text-cream/85">
          {formatSen(order.total_sen)}
        </span>
        {next && label ? (
          <Button variant="secondary" cta="send" disabled={busy || leaving} onClick={advance}>
            {t(label)}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
