import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { previewPublicCoupon } from '@/lib/coupons';
import { discountOf, totalsOf, type AppliedCoupon } from '@/lib/pricing';
import {
  fetchTableMenu,
  optionApplies,
  startOrderCheckout,
  submitTableOrder,
  tableMenuKey,
  type PlacedOrder,
  type TableMenuItem,
  type TableMenuOption,
  type TableOrderLineInput,
} from '@/lib/tableOrder';
import { formatSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { AddonsDialog } from '@/components/ui/AddonsDialog';
import { MenuImage } from '@/components/ui/MenuImage';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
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
 * The page a customer opens from the QR on the table. No account, no app.
 * Every price and the total are decided by the database again when the order
 * is placed; this screen only builds the request.
 */
export default function TableOrderPage() {
  const { tableToken = '' } = useParams<{ tableToken: string }>();

  const {
    data: menu,
    isLoading,
    isError,
  } = useQuery({
    queryKey: tableMenuKey(tableToken),
    queryFn: () => fetchTableMenu(tableToken),
    enabled: tableToken.length > 0,
    staleTime: 60_000,
  });

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [payerName, setPayerName] = useState('');
  const [payerEmail, setPayerEmail] = useState('');
  const [paying, setPaying] = useState(false);
  const [placedMode, setPlacedMode] = useState<'online' | 'counter' | null>(null);
  const [picker, setPicker] = useState<{
    item: TableMenuItem;
    options: TableMenuOption[];
  } | null>(null);
  // On a phone the cart lives in a sheet behind a bar at the bottom.
  const [cartOpen, setCartOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);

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
  const total = totals.totalSen;
  const couponApplies = appliedCoupon !== null && totals.subtotalSen >= appliedCoupon.minSpendSen;

  usePageTitle(menu?.business_name);

  const showSkeleton = useSkeleton(isLoading);

  if (showSkeleton) {
    return (
      <main className="mx-auto w-full max-w-md p-4">
        <SkeletonRows rows={4} />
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
        <Alert>{t('table.closed')}</Alert>
      </main>
    );
  }

  const addLine = (item: TableMenuItem, options: TableMenuOption[]) => {
    setPlaced(null);
    setError(null);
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

  // Every dish opens the picker, so the customer confirms before it joins the cart.
  const choose = (item: TableMenuItem, itemOptions: TableMenuOption[]) => {
    setPlaced(null);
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
        tableToken,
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

  const send = async (mode: 'online' | 'counter') => {
    if (cart.length === 0 || sending) return;
    setSending(true);
    setError(null);
    setPaymentOpen(false);

    const lines: TableOrderLineInput[] = cart.map((line) => ({
      menu_item_id: line.item.id,
      quantity: line.quantity,
      option_ids: line.options.map((option) => option.id),
    }));

    try {
      const order = await submitTableOrder(
        tableToken,
        lines,
        note.trim() || null,
        requestId.current,
        couponApplies ? (appliedCoupon?.code ?? null) : null,
      );
      setPlaced(order);
      setPlacedMode(mode);
      setCart([]);
      setNote('');
      setAppliedCoupon(null);
      setCouponError(null);
      requestId.current = crypto.randomUUID();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('table.failed'));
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
    <main className="mx-auto flex min-h-full w-full max-w-md flex-col gap-4 p-4 pb-28 lg:max-w-5xl lg:pb-4">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-ink-soft dark:text-cream/90">{menu.business_name}</span>
          <h1 className="text-2xl font-semibold">{menu.table_label}</h1>
        </div>
        <PoweredByBizzku />
      </header>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {placed ? (
        <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
          <Alert tone="success">{t('table.sent')}</Alert>
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-ink-soft dark:text-cream/90">
              {t('status.orderNumber')}
            </span>
            <span className="text-2xl font-bold">#{placed.order_number}</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-sm">{t('status.total')}</span>
            <span className="text-lg font-semibold">{formatSen(placed.total_sen)}</span>
          </div>

          {menu.online_payment && placedMode === 'online' ? (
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
          ) : (
            <Alert>{t('table.payCounter')}</Alert>
          )}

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
              setPlacedMode(null);
              setError(null);
            }}
          >
            {t('table.orderAgain')}
          </Button>
        </article>
      ) : (
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
          <div className="flex flex-col gap-4">
            {menu.categories.map((category) => {
              const items = menu.items.filter((item) => item.category_id === category.id);
              if (items.length === 0) return null;
              return (
                <section key={category.id} className="flex flex-col gap-2">
                  <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
                    {category.name}
                  </h2>
                  <MenuList items={items} options={menu.options} onPick={choose} cart={cart} />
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
                  onPick={choose}
                  cart={cart}
                />
              </section>
            ) : null}

            {menu.items.length === 0 ? <Alert>{t('table.noMenu')}</Alert> : null}
          </div>

          <aside className="hidden lg:sticky lg:top-4 lg:flex lg:flex-col">
            <section className="flex w-full flex-col gap-3 rounded-2xl border border-line bg-cream/60 p-4 dark:border-night-line dark:bg-night-soft">
              <h2 className="text-lg font-semibold">{t('table.yourOrder')}</h2>

              {cart.length === 0 ? (
                <p className="text-sm text-ink-soft dark:text-cream/90">{t('table.emptyCart')}</p>
              ) : (
                <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
                  {cart.map((line) => (
                    <li key={line.key} className="flex items-center gap-2 py-2">
                      <div className="flex-1">
                        <div className="text-sm font-medium">{lineLabel(line)}</div>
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

              <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
                {t('table.note')}
                <input
                  className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  value={note}
                  maxLength={200}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>

              <CouponBox
                couponInput={couponInput}
                onCouponInput={setCouponInput}
                onApply={() => void applyCoupon()}
                appliedCoupon={couponApplies ? appliedCoupon : null}
                subtotalSen={totals.subtotalSen}
                couponError={couponError}
                onRemove={() => {
                  setAppliedCoupon(null);
                  setCouponError(null);
                }}
              />

              <TotalsBlock totals={totals} taxEnabled={taxEnabled} />

              <Button
                type="button"
                disabled={cart.length === 0}
                loading={sending}
                cta="pay"
                onClick={() => setPaymentOpen(true)}
              >
                {t('table.paymentOption')}
              </Button>
              {menu.online_payment ? (
                <p className="text-center text-xs text-ink-soft dark:text-cream/85">
                  {t('table.onlineHint')}
                </p>
              ) : (
                <p className="text-center text-xs text-ink-soft dark:text-cream/85">
                  {t('table.counterHint')}
                </p>
              )}
            </section>
          </aside>
        </div>
      )}

      {!placed && cart.length > 0 ? (
        <>
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-cream p-3 dark:border-night-line dark:bg-night-soft lg:hidden">
            <div className="mx-auto flex w-full max-w-md items-center gap-3">
              <div className="flex flex-col">
                <span className="text-xs text-ink-soft dark:text-cream/85">
                  {cart.reduce((count, line) => count + line.quantity, 0)} {t('table.items')}
                </span>
                <span className="money text-lg">{formatSen(total)}</span>
              </div>
              <Button
                className="ml-auto"
                type="button"
                cta="enter"
                onClick={() => setCartOpen(true)}
              >
                {t('table.viewCart')}
              </Button>
            </div>
          </div>

          <Modal
            isOpen={cartOpen}
            onOpenChange={(open) => (open ? undefined : setCartOpen(false))}
            aria-label={t('table.yourOrder')}
          >
            <ModalHeader title={t('table.yourOrder')} />
            <ModalBody>
              <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
                {cart.map((line) => (
                  <li key={line.key} className="flex items-center gap-2 py-2">
                    <div className="flex-1">
                      <div className="text-sm font-medium">{lineLabel(line)}</div>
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
              <CouponBox
                couponInput={couponInput}
                onCouponInput={setCouponInput}
                onApply={() => void applyCoupon()}
                appliedCoupon={couponApplies ? appliedCoupon : null}
                subtotalSen={totals.subtotalSen}
                couponError={couponError}
                onRemove={() => {
                  setAppliedCoupon(null);
                  setCouponError(null);
                }}
              />
              <TotalsBlock totals={totals} taxEnabled={taxEnabled} />
            </ModalBody>
            <ModalFooter>
              <Button
                type="button"
                variant="secondary"
                cta="cancel"
                onClick={() => setCartOpen(false)}
              >
                {t('table.keepLooking')}
              </Button>
              <Button
                type="button"
                disabled={cart.length === 0}
                loading={sending}
                cta="pay"
                onClick={() => {
                  setCartOpen(false);
                  setPaymentOpen(true);
                }}
              >
                {t('table.paymentOption')}
              </Button>
            </ModalFooter>
          </Modal>
        </>
      ) : null}

      {picker ? (
        <AddonsDialog
          itemName={picker.item.name}
          basePriceSen={picker.item.price_sen}
          options={picker.options}
          onCancel={() => setPicker(null)}
          onConfirm={(picked) => {
            addLine(picker.item, picked);
            setPicker(null);
          }}
        />
      ) : null}

      {paymentOpen ? (
        <TablePaymentDialog
          onlinePayment={menu.online_payment}
          totalSen={total}
          sending={sending}
          onClose={() => setPaymentOpen(false)}
          onChoose={(mode) => void send(mode)}
        />
      ) : null}
    </main>
  );
}

function CouponBox({
  couponInput,
  onCouponInput,
  onApply,
  appliedCoupon,
  subtotalSen,
  couponError,
  onRemove,
}: {
  couponInput: string;
  onCouponInput: (value: string) => void;
  onApply: () => void;
  appliedCoupon: AppliedCoupon | null;
  subtotalSen: number;
  couponError: string | null;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {appliedCoupon ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2 text-sm dark:border-night-line dark:bg-night-soft">
          <span className="font-semibold">{appliedCoupon.code}</span>
          <span className="font-semibold text-leaf dark:text-leaf-soft">
            −{formatSen(discountOf(appliedCoupon, subtotalSen))}
          </span>
          <button
            type="button"
            className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-accent underline-offset-4 hover:underline dark:text-accent-soft"
            onClick={onRemove}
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
              onChange={(event) => onCouponInput(event.target.value.toUpperCase())}
            />
          </label>
          <Button
            type="button"
            variant="secondary"
            disabled={!couponInput.trim()}
            onClick={onApply}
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
  );
}

function TotalsBlock({
  totals,
  taxEnabled,
}: {
  totals: { subtotalSen: number; discountSen: number; taxSen: number; totalSen: number };
  taxEnabled: boolean;
}) {
  return (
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
  );
}

function TablePaymentDialog({
  onlinePayment,
  totalSen,
  sending,
  onClose,
  onChoose,
}: {
  onlinePayment: boolean;
  totalSen: number;
  sending: boolean;
  onClose: () => void;
  onChoose: (mode: 'online' | 'counter') => void;
}) {
  const [tab, setTab] = useState<'online' | 'counter'>(onlinePayment ? 'online' : 'counter');
  return (
    <Modal
      isOpen
      isDismissable={!sending}
      onOpenChange={(open) => {
        if (!open && !sending) onClose();
      }}
      aria-label={t('table.paymentTitle')}
    >
      <ModalHeader
        title={t('table.paymentTitle')}
        description={`${t('table.yourOrder')} · ${formatSen(totalSen)}`}
      />
      <ModalBody>
        <Tabs selectedKey={tab} onSelectionChange={(key) => setTab(key as 'online' | 'counter')}>
          <TabList aria-label={t('table.paymentTitle')}>
            {onlinePayment ? <Tab id="online">{t('table.onlinePayment')}</Tab> : null}
            <Tab id="counter">{t('table.payAtCounter')}</Tab>
          </TabList>

          {onlinePayment ? (
            <TabPanel id="online">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-text-secondary">{t('status.payHint')}</p>
                <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                  <Button type="button" variant="secondary" disabled={sending} onClick={onClose}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    type="button"
                    cta="pay"
                    loading={sending}
                    onClick={() => onChoose('online')}
                  >
                    {t('status.payNow')}
                  </Button>
                </div>
              </div>
            </TabPanel>
          ) : null}

          <TabPanel id="counter">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-text-secondary">{t('table.payCounter')}</p>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" disabled={sending} onClick={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant={onlinePayment ? 'secondary' : 'primary'}
                  loading={sending}
                  onClick={() => onChoose('counter')}
                >
                  {t('table.payAtCounter')}
                </Button>
              </div>
            </div>
          </TabPanel>
        </Tabs>
      </ModalBody>
    </Modal>
  );
}

function lineLabel(line: CartEntry): string {
  if (line.options.length === 0) return line.item.name;
  return `${line.item.name} + ${line.options.map((option) => option.name).join(', ')}`;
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
