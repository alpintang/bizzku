import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RiArrowLeftLine, RiShoppingCart2Line } from '@remixicon/react';
import { useAuth } from '@/auth/AuthProvider';
import { fetchMenu, menuKey } from '@/lib/menu';
import { createOrder, type CartLine, type CounterPayment } from '@/lib/orders';
import { previewCoupon } from '@/lib/coupons';
import { discountOf, totalsOf, type AppliedCoupon } from '@/lib/pricing';
import { orderStatusUrl } from '@/lib/publicOrder';
import { QrCode } from '@/components/QrCode';
import { formatSen, parseRinggitToSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { AddonsDialog } from '@/components/ui/AddonsDialog';
import { MenuImage } from '@/components/ui/MenuImage';
import { Modal, ModalBody, ModalHeader } from '@/components/base/modal/modal';
import { Tab, TabList, TabPanel, Tabs } from '@/components/base/tabs/tabs';
import type { ItemOption, MenuCategory, MenuItem } from '@/lib/db.types';
import { Skeleton, SkeletonTiles, useSkeleton } from '@/components/ui/Skeleton';
import { usePageTitle } from '@/lib/pageTitle';

interface CartEntry extends CartLine {
  key: string;
}

interface OrderSnapshot {
  number: number;
  token: string;
  paid: boolean;
}

const ITEM_GRID = 'grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';

export default function PosPage() {
  const { business, session } = useAuth();
  const queryClient = useQueryClient();
  const businessId = business?.id ?? '';

  const { data: menu, isLoading: menuLoading } = useQuery({
    queryKey: menuKey(businessId),
    queryFn: () => fetchMenu(businessId),
    enabled: Boolean(businessId),
  });

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [lastOrder, setLastOrder] = useState<OrderSnapshot | null>(null);
  const [picker, setPicker] = useState<{ item: MenuItem; options: ItemOption[] } | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  // Phones keep the menu on the whole screen and open the order in a sheet.
  const [cartOpen, setCartOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('all');
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const pending = useRef<{ cartKey: string; id: string } | null>(null);

  usePageTitle(business?.name);

  const taxEnabled = Boolean(business?.tax_enabled);
  const totals = useMemo(
    () =>
      totalsOf(
        cart.map((line) => ({
          priceSen: line.priceSen,
          quantity: line.quantity,
          isAlcoholic: line.isAlcoholic,
        })),
        { taxEnabled, coupon: appliedCoupon },
      ),
    [cart, taxEnabled, appliedCoupon],
  );
  const total = totals.totalSen;
  const count = useMemo(() => cart.reduce((sum, line) => sum + line.quantity, 0), [cart]);
  const skeleton = useSkeleton(menuLoading);

  if (!business || !session) return null;

  const tabs = menu?.tabs ?? [];
  const categories = menu?.categories.filter((category) => category.is_active) ?? [];
  const items = menu?.items.filter((item) => item.is_active) ?? [];
  const layout = business.category_layout ?? 'list';
  const stockById = new Map((menu?.stockItems ?? []).map((stock) => [stock.id, stock]));
  // Available portions for one item. Null means the item does not track stock.
  const stockFor = (item: MenuItem): number | null => {
    if (item.stock_item_id) {
      const stock = stockById.get(item.stock_item_id);
      const perUnit = item.stock_per_unit && item.stock_per_unit > 0 ? item.stock_per_unit : 1;
      return Math.max(0, Math.floor(Number(stock?.quantity ?? 0) / perUnit));
    }
    return item.track_stock ? item.stock_quantity : null;
  };
  // A stale tab choice (after a delete) falls back to All.
  const selectedTab =
    activeTab === 'all' || tabs.some((tab) => tab.id === activeTab) ? activeTab : 'all';
  const shownCategories =
    selectedTab === 'all'
      ? categories
      : categories.filter((category) => category.tab_id === selectedTab);

  // An option belongs to the item, its category, or every item.
  const optionsFor = (item: MenuItem): ItemOption[] =>
    (menu?.options ?? []).filter(
      (option) =>
        option.is_active &&
        (option.menu_item_id === item.id ||
          (option.menu_item_id === null &&
            (option.category_id === null || option.category_id === item.category_id))),
    );

  const chooseTab = (id: string) => {
    setActiveTab(id);
    setOpenCategory(null);
  };

  // One basket line per dish and add-on set, so different add-ons stay apart.
  const addLine = (item: MenuItem, picked: ItemOption[]) => {
    const key = `${item.id}:${picked.map((option) => option.id).join(',')}`;
    setLastOrder(null);
    setError(null);
    const available = stockFor(item);
    if (available !== null) {
      const wanted =
        cart
          .filter((line) => line.menuItemId === item.id)
          .reduce((sum, line) => sum + line.quantity, 0) + 1;
      if (wanted > available) {
        setError(t('pos.stockNotEnough'));
        return;
      }
    }
    setCart((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) {
        return current.map((line) =>
          line.key === key ? { ...line, quantity: Math.min(99, line.quantity + 1) } : line,
        );
      }
      const name =
        picked.length === 0
          ? item.name
          : `${item.name} + ${picked.map((option) => option.name).join(', ')}`;
      return [
        ...current,
        {
          key,
          menuItemId: item.id,
          name,
          priceSen: picked.reduce((sum, option) => sum + option.price_delta_sen, item.price_sen),
          quantity: 1,
          options: picked.map((option) => ({
            name: option.name,
            price_delta_sen: option.price_delta_sen,
          })),
          note: null,
          isAlcoholic: Boolean(item.is_alcoholic),
        },
      ];
    });
  };

  // A dish with add-ons opens the pop-up first. A plain dish goes in at once.
  const choose = (item: MenuItem) => {
    const available = stockFor(item);
    if (available !== null && available <= 0) return;
    setLastOrder(null);
    setPicker({ item, options: optionsFor(item) });
  };

  const changeQuantity = (key: string, delta: number) => {
    if (delta > 0) {
      const line = cart.find((row) => row.key === key);
      const item = items.find((row) => row.id === line?.menuItemId);
      if (item) {
        const available = stockFor(item);
        if (available !== null) {
          const wanted =
            cart
              .filter((row) => row.menuItemId === item.id)
              .reduce((sum, row) => sum + row.quantity, 0) + 1;
          if (wanted > available) {
            setError(t('pos.stockNotEnough'));
            return;
          }
        }
      }
    }
    setError(null);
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
      const preview = await previewCoupon(business.id, code, totals.subtotalSen);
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

  const send = async (payment: CounterPayment) => {
    if (cart.length === 0 || sending) return;
    setError(null);
    setSending(true);

    const cartKey = JSON.stringify(cart.map((line) => [line.key, line.quantity]));
    if (pending.current?.cartKey !== cartKey) {
      pending.current = { cartKey, id: crypto.randomUUID() };
    }

    try {
      const order = await createOrder(
        {
          businessId: business.id,
          createdBy: session.user.id,
          lines: cart,
          note: note.trim() || null,
          payment,
          couponCode: couponApplies ? appliedCoupon?.code ?? null : null,
        },
        pending.current.id,
      );
      setCart([]);
      setNote('');
      setAppliedCoupon(null);
      setCouponInput('');
      setCouponError(null);
      setPayOpen(false);
      setLastOrder({ number: order.order_number, token: order.public_token, paid: payment !== 'later' });
      pending.current = null;
      void queryClient.invalidateQueries({ queryKey: menuKey(business.id) });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('pos.failed'));
    } finally {
      setSending(false);
    }
  };

  const couponApplies =
    appliedCoupon !== null && totals.subtotalSen >= appliedCoupon.minSpendSen;

  const orderPanel = (
    <OrderPanel
      cart={cart}
      note={note}
      onNote={setNote}
      totals={totals}
      taxEnabled={taxEnabled}
      couponInput={couponInput}
      onCouponInput={setCouponInput}
      onApplyCoupon={() => void applyCoupon()}
      appliedCoupon={couponApplies ? appliedCoupon : null}
      couponError={couponError}
      onRemoveCoupon={() => {
        setAppliedCoupon(null);
        setCouponError(null);
      }}
      error={error}
      lastOrder={lastOrder}
      sending={sending}
      onQuantity={changeQuantity}
      onTakePayment={() => {
        setCartOpen(false);
        setPayOpen(true);
      }}
      onClear={() => {
        setCart([]);
        setAppliedCoupon(null);
        setCouponError(null);
      }}
      onNewOrder={() => {
        setLastOrder(null);
        pending.current = null;
      }}
    />
  );

  if (skeleton) {
    return (
      <div className="flex flex-1 flex-col gap-4">
        <Skeleton className="h-8 w-40" />
        <SkeletonTiles tiles={8} />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t('pos.title')}</h1>
        <Alert>{t('pos.noMenu')}</Alert>
      </section>
    );
  }

  const renderCategory = (category: MenuCategory) => {
    const categoryItems = items.filter((item) => item.category_id === category.id);
    if (categoryItems.length === 0) return null;
    return (
      <div key={category.id} className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-soft dark:text-cream/85">
          {category.color ? (
            <span
              aria-hidden="true"
              className="size-3.5 shrink-0 rounded-full"
              style={{ backgroundColor: category.color }}
            />
          ) : null}
          {category.name}
        </h2>
        <div className={ITEM_GRID}>
          {categoryItems.map((item) => (
            <MenuItemTile
              key={item.id}
              item={item}
              available={stockFor(item)}
              optionCount={optionsFor(item).length}
              onPick={() => choose(item)}
            />
          ))}
        </div>
      </div>
    );
  };

  const uncategorised = items.filter((item) => item.category_id === null);
  const opened =
    layout === 'boxes' ? categories.find((category) => category.id === openCategory) : null;
  const visibleCategories = categories.filter((category) =>
    items.some((item) => item.category_id === category.id),
  );
  const boxCategories = visibleCategories.filter(
    (category) => selectedTab === 'all' || category.tab_id === selectedTab,
  );
  const showUncategorised = layout === 'list' ? true : selectedTab === 'all';

  return (
    <section className="flex h-full min-h-0 flex-col gap-4 lg:flex-row">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain pe-1">
        <h1 className="text-2xl font-semibold">{t('pos.title')}</h1>

        {layout === 'boxes' && !opened ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {boxCategories.map((category) => {
                const countInCategory = items.filter(
                  (item) => item.category_id === category.id,
                ).length;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => setOpenCategory(category.id)}
                    style={
                      category.color
                        ? {
                            backgroundColor: `${category.color}1f`,
                            borderColor: category.color,
                          }
                        : undefined
                    }
                    className="cta cta-enter relative flex min-h-28 flex-col justify-between gap-2 overflow-hidden rounded-2xl border border-line bg-paper p-4 text-start hover:border-ink dark:border-night-line dark:bg-night-soft dark:hover:border-cream/50"
                  >
                    {category.color ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 start-0 w-1.5"
                        style={{ backgroundColor: category.color }}
                      />
                    ) : null}
                    <span className="text-lg font-bold leading-tight">{category.name}</span>
                    <span className="text-xs font-semibold text-ink-soft dark:text-cream/80">
                      {countInCategory} {t('table.items')}
                    </span>
                  </button>
                );
              })}
            </div>
            {showUncategorised && uncategorised.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
                  {t('menu.noCategory')}
                </h2>
                <div className={ITEM_GRID}>
                  {uncategorised.map((item) => (
                    <MenuItemTile
                      key={item.id}
                      item={item}
                      available={stockFor(item)}
                      optionCount={optionsFor(item).length}
                      onPick={() => choose(item)}
                    />
                  ))}
                </div>
              </div>
            ) : null}
            {boxCategories.length === 0 && (!showUncategorised || uncategorised.length === 0) ? (
              <p className="text-sm text-ink-soft dark:text-cream/85">{t('pos.noMenu')}</p>
            ) : null}
          </div>
        ) : null}

        {layout === 'boxes' && opened ? (
          <div className="flex flex-col gap-3">
            <div>
              <button
                type="button"
                onClick={() => setOpenCategory(null)}
                className="cta cta-enter inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-semibold hover:border-ink dark:border-night-line dark:hover:border-cream/50"
              >
                <RiArrowLeftLine className="size-4 rtl:-scale-x-100" aria-hidden="true" />
                {t('pos.backToCategories')}
              </button>
            </div>
            {renderCategory(opened)}
          </div>
        ) : null}

        {layout === 'list' ? (
          <>
            {shownCategories.map((category) => renderCategory(category))}
            {uncategorised.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold text-ink-soft dark:text-cream/85">
                  {t('menu.noCategory')}
                </h2>
                <div className={ITEM_GRID}>
                  {uncategorised.map((item) => (
                    <MenuItemTile
                      key={item.id}
                      item={item}
                      available={stockFor(item)}
                      optionCount={optionsFor(item).length}
                      onPick={() => choose(item)}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {/* Tabs sit at the bottom of the menu. Shown only when the owner made tabs. */}
        {tabs.length > 0 ? (
          <div className="sticky bottom-0 z-10 -mx-1 mt-auto flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-paper/95 p-2 dark:border-night-line dark:bg-night/95">
            {[{ id: 'all', name: t('pos.all') }, ...tabs].map((tab) => {
              const active = selectedTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseTab(tab.id)}
                  className={
                    'cta cta-enter min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ' +
                    (active
                      ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                      : 'text-ink-soft hover:bg-cream-deep hover:text-ink dark:text-cream/90 dark:hover:bg-night-line dark:hover:text-cream')
                  }
                >
                  {tab.name}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <aside className="hidden w-full shrink-0 flex-col gap-3 overflow-y-auto rounded-2xl border border-line bg-cream-deep/40 p-4 lg:flex lg:max-h-full lg:w-[23rem] dark:border-night-line dark:bg-night-soft overscroll-contain">
        <h2 className="text-lg font-semibold">{t('pos.order')}</h2>
        {orderPanel}
      </aside>

      {/* Phones: the menu has the screen, and this bar holds the cart. */}
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-cream-deep/40 p-2 lg:hidden dark:border-night-line dark:bg-night-soft">
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          aria-label={`${t('pos.order')}: ${count} ${t('table.items')}`}
          className="cta cta-enter relative flex size-12 shrink-0 items-center justify-center rounded-full bg-brand text-cream"
        >
          <RiShoppingCart2Line className="size-6" aria-hidden="true" />
          {count > 0 ? (
            <span className="absolute -end-1 -top-1 min-w-5 rounded-full bg-accent px-1 text-center text-xs font-bold text-cream">
              {count}
            </span>
          ) : null}
        </button>
        <div className="flex min-w-0 flex-col">
          <span className="text-xs text-ink-soft dark:text-cream/85">
            {count} {t('table.items')}
          </span>
          <span className="money text-lg">{formatSen(total)}</span>
        </div>
        <Button className="ms-auto" type="button" cta="enter" onClick={() => setCartOpen(true)}>
          {t('table.viewCart')}
        </Button>
      </div>

      <Modal
        isOpen={cartOpen}
        onOpenChange={(next) => (next ? undefined : setCartOpen(false))}
        aria-label={t('pos.order')}
      >
        <ModalHeader title={t('pos.order')} />
        <ModalBody>{orderPanel}</ModalBody>
      </Modal>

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

      {payOpen ? (
        <PaymentDialog
          businessName={business.name}
          staticQrUrl={business.static_qr_url ?? null}
          totalSen={totals.totalSen}
          sending={sending}
          onClose={() => setPayOpen(false)}
          onConfirm={(method) => void send(method)}
        />
      ) : null}
    </section>
  );
}

/** The basket, the note, the coupon and the way to take payment. Used at the
 *  side and in the phone sheet, so both show the same thing. */
function OrderPanel({
  cart,
  note,
  onNote,
  totals,
  taxEnabled,
  couponInput,
  onCouponInput,
  onApplyCoupon,
  appliedCoupon,
  couponError,
  onRemoveCoupon,
  error,
  lastOrder,
  sending,
  onQuantity,
  onTakePayment,
  onClear,
  onNewOrder,
}: {
  cart: CartEntry[];
  note: string;
  onNote: (value: string) => void;
  totals: { subtotalSen: number; discountSen: number; taxSen: number; totalSen: number };
  taxEnabled: boolean;
  couponInput: string;
  onCouponInput: (value: string) => void;
  onApplyCoupon: () => void;
  appliedCoupon: AppliedCoupon | null;
  couponError: string | null;
  onRemoveCoupon: () => void;
  error: string | null;
  lastOrder: OrderSnapshot | null;
  sending: boolean;
  onQuantity: (key: string, delta: number) => void;
  onTakePayment: () => void;
  onClear: () => void;
  onNewOrder: () => void;
}) {
  const inputClass =
    'min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {lastOrder ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-line p-3 dark:border-night-line">
          <Alert tone="success">
            {lastOrder.paid ? t('pos.sent') : t('pos.sentPayLater')}
          </Alert>
          <span className="text-sm">
            {t('pos.receipt')}: <strong>{lastOrder.number}</strong>
          </span>
          <QrCode value={orderStatusUrl(lastOrder.token)} label={t('pos.qrLabel')} size={140} />
          <code className="break-all text-center text-[11px] text-ink-soft dark:text-cream/80">
            {orderStatusUrl(lastOrder.token)}
          </code>
          <Button type="button" className="w-full" onClick={onNewOrder}>
            {t('pos.newOrder')}
          </Button>
        </div>
      ) : null}

      {cart.length === 0 ? (
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('pos.emptyCart')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
          {cart.map((line) => (
            <li key={line.key} className="flex items-center gap-2 py-2">
              <div className="flex-1">
                <div className="text-sm font-medium">{line.name}</div>
                <div className="text-xs text-ink-soft dark:text-cream/85">
                  {formatSen(line.priceSen)} × {line.quantity}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="-"
                  className="cta cta-enter size-11 rounded-lg border border-line text-lg dark:border-night-line"
                  onClick={() => onQuantity(line.key, -1)}
                >
                  −
                </button>
                <span className="w-6 text-center text-sm">{line.quantity}</span>
                <button
                  type="button"
                  aria-label="+"
                  className="cta cta-enter size-11 rounded-lg border border-line text-lg dark:border-night-line"
                  onClick={() => onQuantity(line.key, 1)}
                >
                  +
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <label className="flex flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
        {t('pos.note')}
        <input
          className={inputClass}
          value={note}
          maxLength={200}
          onChange={(event) => onNote(event.target.value)}
        />
      </label>

      <div className="flex flex-col gap-1.5">
        {appliedCoupon ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper px-3 py-2 text-sm dark:border-night-line dark:bg-night-soft">
            <span className="font-semibold">{appliedCoupon.code}</span>
            <span className="font-semibold text-leaf dark:text-leaf-soft">
              −{formatSen(discountOf(appliedCoupon, totals.subtotalSen))}
            </span>
            <button
              type="button"
              className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-accent underline-offset-4 hover:underline dark:text-accent-soft"
              onClick={onRemoveCoupon}
            >
              {t('pos.couponRemove')}
            </button>
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium text-ink-soft dark:text-cream/90">
              {t('pos.coupon')}
              <input
                className={inputClass}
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
              onClick={onApplyCoupon}
            >
              {t('pos.couponApply')}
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
          <span>{t('pos.total')}</span>
          <span>{formatSen(totals.totalSen)}</span>
        </div>
      </div>

      <div className="flex gap-2">
        <Button
          className="flex-1"
          disabled={cart.length === 0}
          loading={sending}
          cta="pay"
          onClick={onTakePayment}
        >
          {t('pos.takePayment')}
        </Button>
        <Button
          variant="danger"
          cta="cancel"
          disabled={cart.length === 0 || sending}
          onClick={onClear}
        >
          {t('pos.cancel')}
        </Button>
      </div>
    </>
  );
}

/** Payment choices for the cashier: cash (with change), static QR, or pay later. */
function PaymentDialog({
  businessName,
  staticQrUrl,
  totalSen,
  sending,
  onClose,
  onConfirm,
}: {
  businessName: string;
  staticQrUrl: string | null;
  totalSen: number;
  sending: boolean;
  onClose: () => void;
  onConfirm: (method: CounterPayment) => void;
}) {
  const [tab, setTab] = useState<'cash' | 'qr' | 'later'>('cash');
  const [cashInput, setCashInput] = useState('');
  const tenderedSen = parseRinggitToSen(cashInput);
  const changeSen = tenderedSen === null ? null : tenderedSen - totalSen;

  return (
    <Modal
      isOpen
      isDismissable={!sending}
      onOpenChange={(open) => {
        if (!open && !sending) onClose();
      }}
      aria-label={t('pos.paymentTitle')}
    >
      <ModalHeader
        title={t('pos.paymentTitle')}
        description={`${businessName} · ${formatSen(totalSen)}`}
      />
      <ModalBody>
        <Tabs
          selectedKey={tab}
          onSelectionChange={(key) => setTab(key as 'cash' | 'qr' | 'later')}
        >
          <TabList aria-label={t('pos.paymentTitle')}>
            <Tab id="cash">{t('pos.paymentCash')}</Tab>
            <Tab id="qr">{t('pos.paymentQr')}</Tab>
            <Tab id="later">{t('pos.payLater')}</Tab>
          </TabList>

          <TabPanel id="cash">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-text-secondary">{t('pos.cashBody')}</p>
              <div className="flex items-center justify-between text-lg font-semibold">
                <span>{t('pos.total')}</span>
                <span>{formatSen(totalSen)}</span>
              </div>
              <label className="flex flex-col gap-1.5 text-body-medium text-text-secondary">
                {t('pos.amountPaid')}
                <input
                  className="min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  value={cashInput}
                  autoFocus
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  onChange={(event) => setCashInput(event.target.value)}
                />
              </label>
              {tenderedSen !== null && changeSen !== null ? (
                changeSen < 0 ? (
                  <Alert tone="error">{t('pos.notEnough')}</Alert>
                ) : (
                  <div className="flex items-center justify-between text-base font-semibold">
                    <span>{t('pos.change')}</span>
                    <span>{formatSen(changeSen)}</span>
                  </div>
                )
              ) : null}
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" disabled={sending} onClick={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  loading={sending}
                  disabled={tenderedSen === null || changeSen === null || changeSen < 0}
                  cta="pay"
                  onClick={() => onConfirm('cash')}
                >
                  {t('pos.confirmCash')}
                </Button>
              </div>
            </div>
          </TabPanel>

          <TabPanel id="qr">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-text-secondary">{t('pos.qrBody')}</p>
              {staticQrUrl ? (
                <div className="flex flex-col items-center gap-2">
                  <img
                    src={staticQrUrl}
                    alt={t('pos.qrTitle')}
                    className="h-auto w-full max-w-72 rounded-2xl border border-line bg-background-primary-default object-contain p-2 dark:border-night-line"
                  />
                  <span className="text-lg font-semibold">{formatSen(totalSen)}</span>
                </div>
              ) : (
                <Alert>{t('pos.noQr')}</Alert>
              )}
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" disabled={sending} onClick={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  loading={sending}
                  disabled={!staticQrUrl}
                  cta="pay"
                  onClick={() => onConfirm('qr')}
                >
                  {t('pos.qrConfirm')}
                </Button>
              </div>
            </div>
          </TabPanel>

          <TabPanel id="later">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-text-secondary">{t('pos.payLaterBody')}</p>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" disabled={sending} onClick={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  loading={sending}
                  cta="pay"
                  onClick={() => onConfirm('later')}
                >
                  {t('pos.payLater')}
                </Button>
              </div>
            </div>
          </TabPanel>
        </Tabs>
      </ModalBody>
    </Modal>
  );
}

function MenuItemTile({
  item,
  available,
  optionCount,
  onPick,
}: {
  item: MenuItem;
  available: number | null;
  optionCount: number;
  onPick: () => void;
}) {
  const out = available !== null && available <= 0;
  const low = available !== null && available > 0 && available <= 5;
  return (
    <button
      type="button"
      disabled={out}
      aria-disabled={out}
      style={
        item.color ? { backgroundColor: `${item.color}26`, borderColor: item.color } : undefined
      }
      className={
        'cta cta-add relative flex min-h-24 flex-col justify-between gap-3 overflow-hidden rounded-2xl border border-line bg-cream/70 p-3 text-left hover:border-ink disabled:cursor-not-allowed disabled:opacity-55 dark:border-night-line dark:bg-night-soft dark:hover:border-cream/40'
      }
      onClick={onPick}
    >
      {item.color ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 start-0 w-1.5"
          style={{ backgroundColor: item.color }}
        />
      ) : null}
      {item.image_url ? (
        <MenuImage url={item.image_url} alt={item.name} className="h-20 w-full" />
      ) : null}
      <span className="text-base font-bold leading-tight">{item.name}</span>
      <span className="flex w-full items-end justify-between gap-2">
        <span className="text-xs font-semibold text-accent dark:text-accent-soft">
          {out
            ? t('pos.soldOut')
            : available !== null
              ? `${available} ${t('pos.left')}`
              : optionCount > 0
                ? `${t('menu.options')} · ${optionCount}`
                : ''}
        </span>
        <span className="money ml-auto rounded-full bg-ink px-2.5 py-1 text-xs text-cream dark:bg-cream dark:text-ink">
          {formatSen(item.price_sen)}
        </span>
      </span>
      {low && !out ? (
        <span className="sr-only">
          {t('inventory.low')}: {available}
        </span>
      ) : null}
    </button>
  );
}
