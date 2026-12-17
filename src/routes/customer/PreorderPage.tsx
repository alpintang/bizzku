import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { previewPublicCoupon } from '@/lib/coupons';
import { discountOf, totalsOf, type AppliedCoupon } from '@/lib/pricing';
import { createReservationPublic } from '@/lib/reservations';
import { klDateKey } from '@/lib/klTime';
import {
  fetchPickupSlots,
  fetchPublicMenu,
  pickupSlotsKey,
  publicMenuKey,
  submitPickupOrder,
  type PickupOrder,
} from '@/lib/preorder';
import {
  optionApplies,
  startOrderCheckout,
  type TableMenuItem,
  type TableMenuOption,
  type TableOrderLineInput,
} from '@/lib/tableOrder';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime } from '@/lib/klTime';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { Button } from '@/components/ui/Button';
import { AddonsDialog } from '@/components/ui/AddonsDialog';
import { MenuImage } from '@/components/ui/MenuImage';
import { Modal, ModalBody, ModalHeader } from '@/components/base/modal/modal';
import { Tab, TabList, TabPanel, Tabs } from '@/components/base/tabs/tabs';
import { usePageTitle } from '@/lib/pageTitle';
import { PoweredByBizzku } from '@/components/PoweredByBizzku';

interface CartEntry {
  key: string;
  item: TableMenuItem;
  options: TableMenuOption[];
  quantity: number;
}

/** One basket line per dish and add-on set. */
function lineKey(itemId: string, options: TableMenuOption[]): string {
  const ids = options.map((option) => option.id);
  return ids.length === 0 ? `${itemId}:` : `${itemId}:${ids.join(',')}`;
}

function unitPrice(item: TableMenuItem, options: TableMenuOption[]): number {
  return options.reduce((sum, option) => sum + option.price_delta_sen, item.price_sen);
}

/**
 * The pickup page at /p/:slug. No account, no app. The database reads every
 * price again and keeps the order held until the online payment is done, so the
 * kitchen never starts food that nobody paid for.
 */
export default function PreorderPage() {
  const { businessSlug = '' } = useParams<{ businessSlug: string }>();

  const {
    data: menu,
    isLoading,
    isError,
  } = useQuery({
    queryKey: publicMenuKey(businessSlug),
    queryFn: () => fetchPublicMenu(businessSlug),
    enabled: businessSlug.length > 0,
    staleTime: 60_000,
  });

  usePageTitle(menu?.business_name);

  const open = Boolean(menu?.preorder_enabled && menu.online_payment);

  const { data: slots = [] } = useQuery({
    queryKey: pickupSlotsKey(businessSlug),
    queryFn: () => fetchPickupSlots(businessSlug),
    enabled: open,
    staleTime: 30_000,
  });

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [pickupAt, setPickupAt] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [placed, setPlaced] = useState<PickupOrder | null>(null);
  const [payerName, setPayerName] = useState('');
  const [payerEmail, setPayerEmail] = useState('');
  const [paying, setPaying] = useState(false);
  const [picker, setPicker] = useState<{
    item: TableMenuItem;
    options: TableMenuOption[];
  } | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false);

  // One id per basket, so a double tap or a slow network cannot make two orders.
  const requestId = useRef(crypto.randomUUID());

  const taxEnabled = Boolean(menu?.tax_enabled);
  const totals = useMemo(
    () =>
      totalsOf(
        cart.map((line) => ({
          priceSen: unitPrice(line.item, line.options),
          quantity: line.quantity,
          isAlcoholic: Boolean(line.item.is_alcoholic),
        })),
        { taxEnabled, coupon: appliedCoupon },
      ),
    [cart, taxEnabled, appliedCoupon],
  );
  const couponApplies = appliedCoupon !== null && totals.subtotalSen >= appliedCoupon.minSpendSen;

  if (isLoading) {
    return (
      <main className="mx-auto w-full max-w-md p-4">
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('common.loading')}</p>
      </main>
    );
  }

  if (isError) {
    return (
      <main className="mx-auto w-full max-w-md p-4">
        <Alert tone="error">{t('error.generic')}</Alert>
      </main>
    );
  }

  if (!menu) {
    return (
      <main className="mx-auto w-full max-w-md p-4">
        <Alert>{t('preorder.closed')}</Alert>
      </main>
    );
  }

  const add = (item: TableMenuItem, options: TableMenuOption[]) => {
    setError(null);
    setPickupAt('');
    const key = lineKey(item.id, options);
    setCart((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) {
        return current.map((line) =>
          line.key === key ? { ...line, quantity: Math.min(99, line.quantity + 1) } : line,
        );
      }
      return [...current, { key, item, options, quantity: 1 }];
    });
  };

  // A dish with add-ons opens the picker first. A plain dish goes in at once.
  const choose = (item: TableMenuItem, itemOptions: TableMenuOption[]) => {
    if (itemOptions.length === 0) {
      add(item, []);
      return;
    }
    setError(null);
    setPicker({ item, options: itemOptions });
  };

  const changeQuantity = (key: string, delta: number) => {
    setCart((current) =>
      current
        .map((line) =>
          line.key === key
            ? { ...line, quantity: Math.min(99, Math.max(0, line.quantity + delta)) }
            : line,
        )
        .filter((line) => line.quantity > 0),
    );
  };

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setCouponError(null);
    try {
      const preview = await previewPublicCoupon({
        slug: businessSlug,
        code,
        subtotalSen: totals.subtotalSen,
      });
      if (!preview.valid) {
        setAppliedCoupon(null);
        setCouponError(preview.message ?? t('coupons.invalid'));
        return;
      }
      setAppliedCoupon({
        code: code.toUpperCase(),
        kind: preview.kind ?? 'percent',
        value: preview.value ?? 0,
        minSpendSen: preview.min_spend_sen ?? 0,
      });
      setCouponInput('');
    } catch (caught) {
      setAppliedCoupon(null);
      setCouponError(caught instanceof Error ? caught.message : t('coupons.invalid'));
    }
  };

  const send = async () => {
    if (cart.length === 0 || sending) return;
    if (!pickupAt) {
      setError(t('preorder.pickTime'));
      return;
    }
    if (!name.trim()) {
      setError(t('preorder.nameNeeded'));
      return;
    }

    setSending(true);
    setError(null);

    const lines: TableOrderLineInput[] = cart.map((line) => ({
      menu_item_id: line.item.id,
      quantity: line.quantity,
      option_ids: line.options.map((option) => option.id),
    }));

    try {
      const order = await submitPickupOrder(
        businessSlug,
        lines,
        pickupAt,
        name.trim(),
        phone.trim() || null,
        note.trim() || null,
        requestId.current,
        couponApplies ? (appliedCoupon?.code ?? null) : null,
      );
      setPlaced(order);
      setPayOpen(false);
      setCart([]);
      setNote('');
      setPickupAt('');
      setAppliedCoupon(null);
      setCouponError(null);
      requestId.current = crypto.randomUUID();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('preorder.failed'));
    } finally {
      setSending(false);
    }
  };

  const payOnline = async () => {
    if (!placed || paying) return;
    setPaying(true);
    setError(null);
    try {
      const url = await startOrderCheckout(placed.order_token, payerName, payerEmail);
      window.location.assign(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('status.payFailed'));
      setPaying(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-full w-full max-w-md flex-col gap-4 p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-ink-soft dark:text-cream/90">{menu.business_name}</span>
          <h1 className="text-2xl font-semibold">{t('preorder.title')}</h1>
        </div>
        <PoweredByBizzku />
      </header>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {menu.reservation_enabled ? <ReservationForm slug={businessSlug} /> : null}

      {!open ? <Alert>{t('preorder.closed')}</Alert> : null}

      {placed ? (
        <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
          <Alert tone="success">{t('preorder.sent')}</Alert>
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-ink-soft dark:text-cream/90">
              {t('status.orderNumber')}
            </span>
            <span className="text-2xl font-bold">#{placed.order_number}</span>
          </div>
          {placed.pickup_at ? (
            <div className="flex items-baseline justify-between">
              <span className="text-sm">{t('preorder.pickupTime')}</span>
              <span className="text-sm font-medium">
                {formatKLDate(placed.pickup_at)} · {formatKLTime(placed.pickup_at)}
              </span>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between">
            <span className="text-sm">{t('status.total')}</span>
            <span className="text-lg font-semibold">{formatSen(placed.total_sen)}</span>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm text-ink-soft dark:text-cream/90">{t('status.payHint')}</p>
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
            <Button type="button" loading={paying} cta="pay" onClick={() => void payOnline()}>
              {t('status.payNow')}
            </Button>
          </div>

          <Link
            to={`/o/${placed.order_token}`}
            className="text-center text-sm font-semibold text-primary dark:text-primary-soft underline"
          >
            {t('table.watchStatus')}
          </Link>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPlaced(null);
              setError(null);
            }}
          >
            {t('table.orderAgain')}
          </Button>
        </article>
      ) : open ? (
        <>
          {menu.categories.map((category) => {
            const items = menu.items.filter((item) => item.category_id === category.id);
            if (items.length === 0) return null;
            return (
              <section key={category.id} className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
                  {category.name}
                </h2>
                <MenuList items={items} options={menu.options} cart={cart} onPick={choose} />
              </section>
            );
          })}

          {menu.items.some((item) => item.category_id === null) ? (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
                {t('menu.noCategory')}
              </h2>
              <MenuList
                items={menu.items.filter((item) => item.category_id === null)}
                options={menu.options}
                cart={cart}
                onPick={choose}
              />
            </section>
          ) : null}

          {menu.items.length === 0 ? <Alert>{t('table.noMenu')}</Alert> : null}

          <section className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
            <h2 className="text-lg font-semibold">{t('preorder.yourOrder')}</h2>

            {cart.length === 0 ? (
              <p className="text-sm text-ink-soft dark:text-cream/90">{t('table.emptyCart')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
                {cart.map((line) => (
                  <li key={line.key} className="flex items-center gap-2 py-2">
                    <div className="flex-1">
                      <div className="text-sm font-medium">
                        {line.options.length === 0
                          ? line.item.name
                          : `${line.item.name} + ${line.options.map((option) => option.name).join(', ')}`}
                      </div>
                      <div className="text-xs text-ink-soft dark:text-cream/85">
                        {formatSen(unitPrice(line.item, line.options))} × {line.quantity}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="-"
                        className="size-11 rounded-lg border border-line text-lg dark:border-night-line"
                        onClick={() => changeQuantity(line.key, -1)}
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-sm">{line.quantity}</span>
                      <button
                        type="button"
                        aria-label="+"
                        className="size-11 rounded-lg border border-line text-lg dark:border-night-line"
                        onClick={() => changeQuantity(line.key, 1)}
                      >
                        +
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <SelectMenu
              label={t('preorder.pickupTime')}
              value={pickupAt}
              placeholder={t('preorder.chooseTime')}
              onChange={(next) => {
                setPickupAt(next);
                setError(null);
              }}
              options={slots.map((slot) => ({
                value: slot,
                label: `${formatKLDate(slot)} · ${formatKLTime(slot)}`,
              }))}
            />

            {slots.length === 0 ? <Alert>{t('preorder.noSlots')}</Alert> : null}

            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
              {t('preorder.name')}
              <input
                className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                value={name}
                maxLength={60}
                autoComplete="name"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
              {t('preorder.phone')}
              <input
                className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                value={phone}
                maxLength={20}
                inputMode="tel"
                autoComplete="tel"
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
              {t('table.note')}
              <input
                className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                value={note}
                maxLength={200}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>

            <div className="flex flex-col gap-1.5">
              {couponApplies && appliedCoupon ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2 text-sm dark:border-night-line dark:bg-night-soft">
                  <span className="font-semibold">{appliedCoupon.code}</span>
                  <span className="font-semibold text-leaf dark:text-leaf-soft">
                    −{formatSen(discountOf(appliedCoupon, totals.subtotalSen))}
                  </span>
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-accent underline-offset-4 hover:underline dark:text-accent-soft"
                    onClick={() => {
                      setAppliedCoupon(null);
                      setCouponError(null);
                    }}
                  >
                    {t('table.couponRemove')}
                  </button>
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
                    {t('table.coupon')}
                    <input
                      className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      value={couponInput}
                      maxLength={30}
                      autoComplete="off"
                      onChange={(event) => setCouponInput(event.target.value.toUpperCase())}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!couponInput.trim()}
                    onClick={() => void applyCoupon()}
                  >
                    {t('table.couponApply')}
                  </Button>
                </div>
              )}
              {couponError ? (
                <p role="alert" className="text-sm font-semibold text-accent dark:text-accent-soft">
                  {couponError}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1 text-sm">
              <div className="flex justify-between">
                <span>{t('pos.subtotal')}</span>
                <span>{formatSen(totals.subtotalSen)}</span>
              </div>
              {totals.discountSen > 0 ? (
                <div className="flex justify-between">
                  <span>{t('pos.discount')}</span>
                  <span>−{formatSen(totals.discountSen)}</span>
                </div>
              ) : null}
              {taxEnabled ? (
                <div className="flex justify-between">
                  <span>{t('pos.sst')}</span>
                  <span>{formatSen(totals.taxSen)}</span>
                </div>
              ) : null}
              <div className="flex items-center justify-between text-lg font-semibold">
                <span>{t('status.total')}</span>
                <span>{formatSen(totals.totalSen)}</span>
              </div>
            </div>

            <Button
              type="button"
              disabled={cart.length === 0}
              loading={sending}
              cta="pay"
              onClick={() => {
                if (!pickupAt || !name.trim()) {
                  void send();
                  return;
                }
                setPayOpen(true);
              }}
            >
              {t('table.paymentOption')}
            </Button>
            <p className="text-center text-xs text-ink-soft dark:text-cream/85">
              {t('preorder.payHint')}
            </p>
          </section>
        </>
      ) : null}

      {picker ? (
        <AddonsDialog
          itemName={picker.item.name}
          basePriceSen={picker.item.price_sen}
          options={picker.options}
          onCancel={() => setPicker(null)}
          onConfirm={(picked) => {
            add(picker.item, picked);
            setPicker(null);
          }}
        />
      ) : null}

      {payOpen ? (
        <Modal
          isOpen
          isDismissable={!sending}
          onOpenChange={(open) => {
            if (!open && !sending) setPayOpen(false);
          }}
          aria-label={t('preorder.payTitle')}
        >
          <ModalHeader
            title={t('preorder.payTitle')}
            description={`${t('status.total')} · ${formatSen(totals.totalSen)}`}
          />
          <ModalBody>
            <Tabs selectedKey="online">
              <TabList aria-label={t('preorder.payTitle')}>
                <Tab id="online">{t('table.onlinePayment')}</Tab>
              </TabList>
              <TabPanel id="online">
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-text-secondary">{t('preorder.payBody')}</p>
                  <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={sending}
                      onClick={() => setPayOpen(false)}
                    >
                      {t('common.cancel')}
                    </Button>
                    <Button type="button" cta="pay" loading={sending} onClick={() => void send()}>
                      {t('table.paymentOption')}
                    </Button>
                  </div>
                </div>
              </TabPanel>
            </Tabs>
          </ModalBody>
        </Modal>
      ) : null}
    </main>
  );
}

function ReservationForm({ slug }: { slug: string }) {
  const today = klDateKey();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState(today);
  const [time, setTime] = useState('19:00');
  const [party, setParty] = useState('2');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const inputClass =
    'min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const size = Math.floor(Number(party));
    if (
      !name.trim() ||
      !phone.trim() ||
      !date ||
      !time ||
      !Number.isFinite(size) ||
      size < 1 ||
      size > 50
    ) {
      setError(t('reservations.failed'));
      return;
    }
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await createReservationPublic(slug, {
        name: name.trim(),
        phone: phone.trim(),
        date,
        time,
        partySize: size,
        note: note.trim() || null,
      });
      setDone(true);
      setName('');
      setPhone('');
      setNote('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('reservations.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('public.reserveTitle')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('public.reserveBody')}</p>
      </header>

      {done ? <Alert tone="success">{t('public.reserved')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
            {t('reservations.name')}
            <input
              className={inputClass}
              value={name}
              maxLength={80}
              autoComplete="name"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
            {t('reservations.phone')}
            <input
              className={inputClass}
              value={phone}
              maxLength={20}
              inputMode="tel"
              autoComplete="tel"
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
            {t('reservations.date')}
            <input
              className={inputClass}
              type="date"
              min={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
            {t('reservations.time')}
            <input
              className={inputClass}
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
            {t('reservations.party')}
            <input
              className={inputClass}
              type="number"
              min={1}
              max={50}
              inputMode="numeric"
              value={party}
              onChange={(event) => setParty(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
            {t('reservations.note')}
            <input
              className={inputClass}
              value={note}
              maxLength={200}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        <Button type="submit" loading={busy} disabled={!name.trim() || !phone.trim()} cta="enter">
          {t('public.reserve')}
        </Button>
      </form>
    </section>
  );
}

function MenuList({
  items,
  options,
  cart,
  onPick,
}: {
  items: TableMenuItem[];
  options: TableMenuOption[];
  cart: CartEntry[];
  onPick: (item: TableMenuItem, itemOptions: TableMenuOption[]) => void;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => {
        const itemOptions = options.filter((option) => optionApplies(option, item));
        const count = cart
          .filter((line) => line.item.id === item.id)
          .reduce((sum, line) => sum + line.quantity, 0);
        return (
          <li key={item.id}>
            <button
              type="button"
              className="cta flex w-full items-start justify-between gap-3 rounded-xl border border-line p-3 text-left transition-colors hover:border-primary active:scale-[0.99] dark:border-night-line"
              onClick={() => onPick(item, itemOptions)}
            >
              <span className="flex items-start gap-3">
                <MenuImage url={item.image_url} alt={item.name} className="size-14" />
                <span className="flex flex-col">
                  <span className="font-medium">{item.name}</span>
                  {item.description ? (
                    <span className="text-xs text-ink-soft dark:text-cream/85">
                      {item.description}
                    </span>
                  ) : null}
                  {itemOptions.length > 0 ? (
                    <span className="text-xs font-semibold text-primary dark:text-primary-soft">
                      {t('menu.options')} · {itemOptions.length}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {count > 0 ? (
                  <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-cream">
                    {count}
                  </span>
                ) : null}
                <span className="text-sm text-ink-soft dark:text-cream/90">
                  {formatSen(item.price_sen)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
