import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import {
  couponsKey,
  createCoupon,
  deleteCoupon,
  fetchCoupons,
  setCouponActive,
} from '@/lib/coupons';
import { formatSen, parseRinggitToSen } from '@/lib/money';
import { formatKLDate } from '@/lib/klTime';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import { usePinGate } from '@/components/application/pin-gate';
import type { Coupon } from '@/lib/db.types';

type CouponKind = 'percent' | 'fixed';

export default function CouponsPage() {
  const { business } = useAuth();
  const { guard } = usePinGate();
  const queryClient = useQueryClient();
  const businessId = business?.id ?? '';

  const { data: coupons = [], isLoading } = useQuery({
    queryKey: couponsKey(businessId),
    queryFn: () => fetchCoupons(businessId),
    enabled: Boolean(businessId),
  });

  const [code, setCode] = useState('');
  const [kind, setKind] = useState<CouponKind>('percent');
  const [value, setValue] = useState('');
  const [minSpend, setMinSpend] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const showSkeleton = useSkeleton(isLoading);

  if (!business) return null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: couponsKey(businessId) });

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,30}$/.test(cleanCode)) {
      setError(t('coupons.invalid'));
      return;
    }
    let amount: number | null;
    if (kind === 'percent') {
      amount = Number(value);
      if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
        setError(t('coupons.invalid'));
        return;
      }
    } else {
      amount = parseRinggitToSen(value);
      if (amount === null || amount <= 0) {
        setError(t('coupons.invalid'));
        return;
      }
    }
    const minSpendSen = minSpend.trim() === '' ? 0 : parseRinggitToSen(minSpend);
    if (minSpendSen === null) {
      setError(t('coupons.invalid'));
      return;
    }
    const uses = maxUses.trim() === '' ? null : Math.floor(Number(maxUses));
    if (uses !== null && (!Number.isFinite(uses) || uses < 1)) {
      setError(t('coupons.invalid'));
      return;
    }

    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await createCoupon({
        businessId,
        code: cleanCode,
        kind,
        value: amount,
        minSpendSen,
        maxUses: uses,
        expiresAt: expires ? new Date(`${expires}T23:59:59+08:00`).toISOString() : null,
      });
      setCode('');
      setValue('');
      setMinSpend('');
      setMaxUses('');
      setExpires('');
      setDone(t('coupons.added'));
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('coupons.failed'));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (coupon: Coupon) => {
    setError(null);
    setDone(null);
    try {
      await setCouponActive(coupon.id, !coupon.is_active);
      setDone(t('coupons.updated'));
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('coupons.failed'));
    }
  };

  const remove = async (coupon: Coupon) => {
    if (!window.confirm(t('coupons.deleteConfirm'))) return;
    setError(null);
    setDone(null);
    try {
      await deleteCoupon(coupon.id);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('coupons.failed'));
    }
  };

  return (
    <section className="flex w-full max-w-4xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('coupons.title')}</h1>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('coupons.body')}</p>
      </header>

      {done ? <Alert tone="success">{done}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <form
        className="grid gap-3 rounded-2xl border border-line p-4 dark:border-night-line sm:grid-cols-2"
        onSubmit={(event) => guard(() => void add(event))}
      >
        <Field
          label={t('coupons.code')}
          placeholder={t('coupons.codePlaceholder')}
          value={code}
          maxLength={30}
          autoComplete="off"
          onChange={(event) => setCode(event.target.value.toUpperCase())}
        />
        <SelectMenu
          label={t('coupons.kind')}
          value={kind}
          onChange={(next) => setKind(next as CouponKind)}
          options={[
            { value: 'percent', label: t('coupons.kindPercent') },
            { value: 'fixed', label: t('coupons.kindFixed') },
          ]}
        />
        <Field
          label={kind === 'percent' ? t('coupons.percent') : t('coupons.fixed')}
          value={value}
          inputMode="decimal"
          autoComplete="off"
          onChange={(event) => setValue(event.target.value)}
        />
        <Field
          label={t('coupons.minSpend')}
          value={minSpend}
          inputMode="decimal"
          autoComplete="off"
          onChange={(event) => setMinSpend(event.target.value)}
        />
        <Field
          label={t('coupons.maxUses')}
          value={maxUses}
          inputMode="numeric"
          autoComplete="off"
          onChange={(event) => setMaxUses(event.target.value)}
        />
        <Field
          label={t('coupons.expires')}
          type="date"
          value={expires}
          onChange={(event) => setExpires(event.target.value)}
        />
        <div className="sm:col-span-2">
          <Button
            type="submit"
            loading={busy}
            disabled={!code.trim() || !value.trim()}
            cta="add"
          >
            {t('coupons.add')}
          </Button>
        </div>
      </form>

      {showSkeleton ? (
        <SkeletonRows rows={3} />
      ) : coupons.length === 0 ? (
        <Alert>{t('coupons.empty')}</Alert>
      ) : (
        <ul className="flex flex-col gap-2">
          {coupons.map((coupon) => {
            const expired = coupon.expires_at ? new Date(coupon.expires_at) <= new Date() : false;
            const usedUp =
              coupon.max_uses !== null && coupon.used_count >= coupon.max_uses;
            return (
              <li
                key={coupon.id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft"
              >
                <div className="flex min-w-40 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-base font-bold">{coupon.code}</span>
                    <span
                      className={
                        'rounded-full px-2 py-0.5 text-xs font-semibold ' +
                        (coupon.is_active && !expired && !usedUp
                          ? 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft'
                          : 'bg-cream-deep text-ink-soft dark:bg-night dark:text-cream/80')
                      }
                    >
                      {coupon.is_active && !expired && !usedUp
                        ? t('coupons.active')
                        : expired
                          ? t('coupons.expired')
                          : t('coupons.inactive')}
                    </span>
                  </span>
                  <span className="text-sm text-ink-soft dark:text-cream/85">
                    {coupon.kind === 'percent'
                      ? `${coupon.value}% ${t('coupons.off')}`
                      : `${formatSen(coupon.value)} ${t('coupons.off')}`}
                    {coupon.min_spend_sen > 0
                      ? ` · min ${formatSen(coupon.min_spend_sen)}`
                      : ''}
                    {` · ${coupon.used_count} ${t('coupons.used')}${
                      coupon.max_uses !== null
                        ? ` ${t('coupons.of')} ${coupon.max_uses}`
                        : ''
                    }`}
                    {coupon.expires_at
                      ? ` · ${formatKLDate(coupon.expires_at)}`
                      : ''}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="cta cta-enter min-h-11 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink dark:border-night-line dark:hover:border-cream/50"
                    onClick={() => guard(() => void toggle(coupon))}
                  >
                    {coupon.is_active ? t('coupons.turnOff') : t('coupons.turnOn')}
                  </button>
                  <button
                    type="button"
                    className="cta cta-cancel min-h-11 rounded-full border border-accent bg-accent-soft px-4 text-sm font-semibold text-accent-deep hover:bg-accent hover:text-cream dark:border-accent dark:bg-accent/20 dark:text-accent-soft"
                    onClick={() => guard(() => void remove(coupon))}
                  >
                    {t('coupons.delete')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
