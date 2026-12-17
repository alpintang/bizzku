import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { useAccountPlan } from '@/lib/usePlan';
import {
  addReservation,
  fetchReservations,
  reservationsKey,
  setReservationStatus,
} from '@/lib/reservations';
import { formatKLDate, klDateKey } from '@/lib/klTime';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import type { TableReservation } from '@/lib/db.types';

export default function ReservationsPage() {
  const { business } = useAuth();
  const queryClient = useQueryClient();
  const businessId = business?.id ?? '';
  const today = klDateKey();

  const { data: plan, isLoading: planLoading } = useAccountPlan();
  const paid = Boolean(plan?.paid_until && new Date(plan.paid_until) > new Date());

  const { data: reservations = [], isLoading } = useQuery({
    queryKey: reservationsKey(businessId),
    queryFn: () => fetchReservations(businessId),
    enabled: Boolean(businessId) && paid,
  });

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState(today);
  const [time, setTime] = useState('19:00');
  const [party, setParty] = useState('2');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const showSkeleton = useSkeleton(isLoading || planLoading);

  if (!business) return null;

  if (showSkeleton) return <SkeletonRows rows={4} />;

  if (!paid) {
    return (
      <section className="flex max-w-xl flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t('reservations.title')}</h1>
        <Alert>{t('reservations.proOnly')}</Alert>
        <Link
          to="/account/plans"
          className="text-sm font-semibold text-primary underline-offset-4 hover:underline dark:text-primary-soft"
        >
          {t('plans.seePlans')}
        </Link>
      </section>
    );
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: reservationsKey(businessId) });

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const size = Math.floor(Number(party));
    if (!name.trim() || !phone.trim() || !date || !time || !Number.isFinite(size) || size < 1 || size > 50) {
      setError(t('reservations.failed'));
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await addReservation(businessId, {
        name: name.trim(),
        phone: phone.trim(),
        date,
        time,
        partySize: size,
        note: note.trim() || null,
      });
      setName('');
      setPhone('');
      setNote('');
      setDone(t('reservations.saved'));
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('reservations.failed'));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (reservation: TableReservation, status: TableReservation['status']) => {
    setError(null);
    setDone(null);
    try {
      await setReservationStatus(reservation.id, status);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('reservations.failed'));
    }
  };

  return (
    <section className="flex w-full max-w-4xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('reservations.title')}</h1>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('reservations.body')}</p>
      </header>

      {done ? <Alert tone="success">{done}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <form
        className="grid gap-3 rounded-2xl border border-line p-4 dark:border-night-line sm:grid-cols-2"
        onSubmit={(event) => void add(event)}
      >
        <Field
          label={t('reservations.name')}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
        />
        <Field
          label={t('reservations.phone')}
          value={phone}
          maxLength={20}
          inputMode="tel"
          onChange={(event) => setPhone(event.target.value)}
        />
        <Field
          label={t('reservations.date')}
          type="date"
          min={today}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
        <Field
          label={t('reservations.time')}
          type="time"
          value={time}
          onChange={(event) => setTime(event.target.value)}
        />
        <Field
          label={t('reservations.party')}
          type="number"
          min={1}
          max={50}
          inputMode="numeric"
          value={party}
          onChange={(event) => setParty(event.target.value)}
        />
        <Field
          label={t('reservations.note')}
          value={note}
          maxLength={200}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="sm:col-span-2">
          <Button
            type="submit"
            loading={busy}
            disabled={!name.trim() || !phone.trim()}
            cta="add"
          >
            {t('reservations.save')}
          </Button>
        </div>
      </form>

      {reservations.length === 0 ? (
        <Alert>{t('reservations.empty')}</Alert>
      ) : (
        <ul className="flex flex-col gap-2">
          {reservations.map((reservation) => (
            <li
              key={reservation.id}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft"
            >
              <div className="flex min-w-48 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{reservation.customer_name}</span>
                  <span
                    className={
                      'rounded-full px-2 py-0.5 text-xs font-semibold ' +
                      (reservation.status === 'cancelled'
                        ? 'bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft'
                        : reservation.status === 'pending'
                          ? 'bg-cream-deep text-ink dark:bg-night dark:text-cream/85'
                          : 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft')
                    }
                  >
                    {t(`reservations.status.${reservation.status}` as TranslationKey)}
                  </span>
                </span>
                <span className="text-sm text-ink-soft dark:text-cream/85">
                  {formatKLDate(`${reservation.reserved_date}T00:00:00+08:00`)} ·{' '}
                  {reservation.reserved_time.slice(0, 5)} · {reservation.party_size}{' '}
                  {t('reservations.party')}
                </span>
                <span className="text-xs text-ink-soft dark:text-cream/80">
                  {reservation.customer_phone}
                  {reservation.note ? ` · ${reservation.note}` : ''}
                </span>
              </div>
              {reservation.status !== 'cancelled' && reservation.status !== 'seated' ? (
                <div className="flex flex-wrap gap-2">
                  {reservation.status === 'pending' ? (
                    <button
                      type="button"
                      className="cta cta-enter min-h-11 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink dark:border-night-line dark:hover:border-cream/50"
                      onClick={() => void changeStatus(reservation, 'confirmed')}
                    >
                      {t('reservations.confirm')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="cta cta-enter min-h-11 rounded-full bg-leaf px-4 text-sm font-semibold text-cream hover:bg-leaf/90"
                    onClick={() => void changeStatus(reservation, 'seated')}
                  >
                    {t('reservations.seat')}
                  </button>
                  <button
                    type="button"
                    className="cta cta-cancel min-h-11 rounded-full border border-accent bg-accent-soft px-4 text-sm font-semibold text-accent-deep hover:bg-accent hover:text-cream dark:border-accent dark:bg-accent/20 dark:text-accent-soft"
                    onClick={() => void changeStatus(reservation, 'cancelled')}
                  >
                    {t('reservations.cancel')}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
