import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { fetchMenu, menuKey } from '@/lib/menu';
import { useAccountPlan } from '@/lib/usePlan';
import { supabase } from '@/lib/supabase';
import { formatSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { MenuImage } from '@/components/ui/MenuImage';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import type { MenuItem, StockItem } from '@/lib/db.types';

const inputClass =
  'min-h-11 w-28 rounded-xl border border-border-button-default bg-background-primary-default px-3 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

type Tab = 'items' | 'stocks';

/** Stock on hand for menu items, and stock items with custom units. */
export default function InventoryPage() {
  const { business, role } = useAuth();
  const businessId = business?.id ?? '';
  const [tab, setTab] = useState<Tab>('items');

  const { data: plan, isLoading: planLoading } = useAccountPlan();
  const paid = Boolean(plan?.paid_until && new Date(plan.paid_until) > new Date());

  const { data, isLoading } = useQuery({
    queryKey: menuKey(businessId),
    queryFn: () => fetchMenu(businessId),
    enabled: Boolean(businessId) && paid,
  });

  const showSkeleton = useSkeleton(isLoading || planLoading);

  if (!business) return null;

  if (showSkeleton) return <SkeletonRows rows={4} />;

  if (!paid) {
    return (
      <section className="flex max-w-xl flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t('inventory.title')}</h1>
        <Alert>{t('inventory.proOnly')}</Alert>
        <Link
          to="/account/plans"
          className="text-sm font-semibold text-primary underline-offset-4 hover:underline dark:text-primary-soft"
        >
          {t('plans.seePlans')}
        </Link>
      </section>
    );
  }

  const canEdit = role === 'owner';

  return (
    <section className="flex w-full max-w-4xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('inventory.title')}</h1>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('inventory.body')}</p>
      </header>

      <div className="flex flex-wrap gap-1 rounded-full border border-line p-1 dark:border-night-line">
        {(
          [
            { id: 'items', label: t('inventory.tabItems') },
            { id: 'stocks', label: t('inventory.tabStocks') },
          ] as Array<{ id: Tab; label: string }>
        ).map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={tab === option.id}
            onClick={() => setTab(option.id)}
            className={
              'cta cta-enter min-h-11 rounded-full px-4 text-sm font-semibold ' +
              (tab === option.id
                ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                : 'text-ink-soft hover:text-ink dark:text-cream/90 dark:hover:text-cream')
            }
          >
            {option.label}
          </button>
        ))}
      </div>

      {showSkeleton ? (
        <SkeletonRows rows={4} />
      ) : tab === 'items' ? (
        <ItemsTab
          businessId={businessId}
          items={data?.items ?? []}
          categories={data?.categories ?? []}
          canEdit={canEdit}
        />
      ) : (
        <StocksTab businessId={businessId} stockItems={data?.stockItems ?? []} canEdit={canEdit} />
      )}
    </section>
  );
}

function ItemsTab({
  businessId,
  items,
  categories,
  canEdit,
}: {
  businessId: string;
  items: MenuItem[];
  categories: Array<{ id: string; name: string }>;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');

  const tracked = items.filter((item) => item.track_stock);
  const needle = search.trim().toLowerCase();
  const shown = needle
    ? tracked.filter((item) => item.name.toLowerCase().includes(needle))
    : tracked;
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));

  if (tracked.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
        <Alert>{t('inventory.empty')}</Alert>
        {canEdit ? (
          <Link
            to="/app/menu"
            className="cta cta-enter inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-semibold hover:border-ink dark:border-night-line dark:hover:border-cream/50"
          >
            {t('nav.menu')}
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <label className="flex max-w-sm flex-col gap-1.5">
        <span className="text-xs font-semibold text-ink-soft dark:text-cream/85">
          {t('inventory.search')}
        </span>
        <input
          className="min-h-11 w-full rounded-xl border border-border-button-default bg-background-primary-default px-3 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          value={search}
          autoComplete="off"
          inputMode="search"
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>

      {shown.length === 0 ? (
        <Alert>{t('inventory.empty')}</Alert>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((item) => (
            <StockRow
              key={`${item.id}-${item.stock_quantity}`}
              item={item}
              category={item.category_id ? (categoryNames.get(item.category_id) ?? '') : ''}
              canEdit={canEdit}
              onSaved={() => void queryClient.invalidateQueries({ queryKey: menuKey(businessId) })}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function StockRow({
  item,
  category,
  canEdit,
  onSaved,
}: {
  item: MenuItem;
  category: string;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(String(item.stock_quantity));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const out = item.stock_quantity <= 0;
  const low = !out && item.stock_quantity <= 5;

  const save = async () => {
    const quantity = Math.max(0, Math.min(999999, Math.floor(Number(value) || 0)));
    setBusy(true);
    setError(null);
    setSaved(false);
    const { error: updateError } = await supabase
      .from('menu_items')
      .update({ stock_quantity: quantity })
      .eq('id', item.id)
      .eq('business_id', item.business_id);
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setValue(String(quantity));
    setSaved(true);
    onSaved();
  };

  return (
    <li className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
      <MenuImage url={item.image_url} alt={item.name} className="size-12" />
      <div className="flex min-w-40 flex-1 flex-col gap-0.5">
        <span className="font-semibold">{item.name}</span>
        <span className="text-xs text-ink-soft dark:text-cream/80">
          {category ? `${category} · ` : ''}
          {formatSen(item.price_sen)}
        </span>
        {error ? <span className="text-xs text-accent dark:text-accent-soft">{error}</span> : null}
      </div>
      <span
        className={
          'rounded-full px-2.5 py-1 text-xs font-semibold ' +
          (out
            ? 'bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft'
            : low
              ? 'bg-cream-deep text-ink'
              : 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft')
        }
      >
        {out ? t('inventory.out') : low ? t('inventory.low') : t('inventory.ok')}
      </span>
      {canEdit ? (
        <>
          <input
            className={inputClass}
            type="number"
            inputMode="numeric"
            min={0}
            aria-label={`${t('inventory.stock')}: ${item.name}`}
            value={value}
            autoComplete="off"
            onChange={(event) => {
              setValue(event.target.value);
              setSaved(false);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            loading={busy}
            disabled={Number(value) === item.stock_quantity}
            cta="save"
            onClick={() => void save()}
          >
            {t('common.save')}
          </Button>
        </>
      ) : (
        <span className="money text-lg">{item.stock_quantity}</span>
      )}
      {saved ? (
        <span className="text-xs font-semibold text-leaf dark:text-leaf-soft">
          {t('inventory.saved')}
        </span>
      ) : null}
    </li>
  );
}

function StocksTab({
  businessId,
  stockItems,
  canEdit,
}: {
  businessId: string;
  stockItems: StockItem[];
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [quantity, setQuantity] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: menuKey(businessId) });

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUnit = unit.trim();
    const amount = Number(quantity);
    if (!trimmedName || !trimmedUnit || !Number.isFinite(amount) || amount < 0) {
      setError(t('inventory.invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error: insertError } = await supabase.from('stock_items').insert({
      business_id: businessId,
      name: trimmedName,
      unit: trimmedUnit,
      quantity: Math.round(amount * 100) / 100,
    });
    setBusy(false);
    if (insertError) {
      setError(insertError.message || t('inventory.failed'));
      return;
    }
    setName('');
    setUnit('');
    setQuantity('0');
    setNotice(t('inventory.stockAdded'));
    await refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-soft dark:text-cream/85">{t('inventory.stocksBody')}</p>

      {notice ? <Alert tone="success">{notice}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      {canEdit ? (
        <form
          className="grid gap-3 rounded-2xl border border-line p-4 dark:border-night-line sm:grid-cols-2"
          onSubmit={(event) => void add(event)}
        >
          <Field
            label={t('inventory.stockName')}
            placeholder={t('inventory.stockNamePlaceholder')}
            value={name}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
          <Field
            label={t('inventory.stockUnit')}
            placeholder={t('inventory.stockUnitPlaceholder')}
            value={unit}
            maxLength={40}
            autoComplete="off"
            onChange={(event) => setUnit(event.target.value)}
          />
          <Field
            label={t('inventory.stockQuantity')}
            type="number"
            inputMode="decimal"
            step="0.5"
            min="0"
            value={quantity}
            autoComplete="off"
            onChange={(event) => setQuantity(event.target.value)}
          />
          <div className="flex items-end">
            <Button
              type="submit"
              variant="secondary"
              loading={busy}
              disabled={!name.trim() || !unit.trim()}
              cta="add"
            >
              {t('inventory.stockAdd')}
            </Button>
          </div>
        </form>
      ) : null}

      {stockItems.length === 0 ? (
        <Alert>{t('inventory.stocksEmpty')}</Alert>
      ) : (
        <ul className="flex flex-col gap-2">
          {stockItems.map((item) => (
            <StockItemRow
              key={`${item.id}-${item.quantity}-${item.unit}-${item.name}`}
              item={item}
              canEdit={canEdit}
              onChanged={() => void refresh()}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function StockItemRow({
  item,
  canEdit,
  onChanged,
}: {
  item: StockItem;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [quantity, setQuantity] = useState(String(item.quantity));
  const [unit, setUnit] = useState(item.unit);
  const [name, setName] = useState(item.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const low = Number(item.quantity) <= 2;
  const out = Number(item.quantity) <= 0;

  const save = async () => {
    const amount = Number(quantity);
    if (!name.trim() || !unit.trim() || !Number.isFinite(amount) || amount < 0) {
      setError(t('inventory.invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    const { error: updateError } = await supabase
      .from('stock_items')
      .update({
        name: name.trim(),
        unit: unit.trim(),
        quantity: Math.round(amount * 100) / 100,
      })
      .eq('id', item.id)
      .eq('business_id', item.business_id);
    setBusy(false);
    if (updateError) {
      setError(updateError.message || t('inventory.failed'));
      return;
    }
    setSaved(true);
    onChanged();
  };

  const remove = async () => {
    if (!window.confirm(t('inventory.stockDeleteConfirm'))) return;
    setBusy(true);
    setError(null);
    const { error: deleteError } = await supabase
      .from('stock_items')
      .delete()
      .eq('id', item.id)
      .eq('business_id', item.business_id);
    setBusy(false);
    if (deleteError) {
      setError(deleteError.message || t('inventory.failed'));
      return;
    }
    onChanged();
  };

  if (!canEdit) {
    return (
      <li className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
        <span className="flex-1 font-semibold">{item.name}</span>
        <span className="money text-lg">
          {item.quantity} {item.unit}
        </span>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-end gap-2 rounded-2xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
      <div className="min-w-36 flex-1">
        <Field
          label={t('inventory.stockName')}
          value={name}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setSaved(false);
          }}
        />
      </div>
      <div className="w-24">
        <Field
          label={t('inventory.stockQuantity')}
          type="number"
          inputMode="decimal"
          step="0.5"
          min="0"
          value={quantity}
          autoComplete="off"
          onChange={(event) => {
            setQuantity(event.target.value);
            setSaved(false);
          }}
        />
      </div>
      <div className="w-28">
        <Field
          label={t('inventory.stockUnit')}
          value={unit}
          maxLength={40}
          autoComplete="off"
          onChange={(event) => {
            setUnit(event.target.value);
            setSaved(false);
          }}
        />
      </div>
      <span
        className={
          'min-h-11 rounded-full px-2.5 py-1 text-xs font-semibold leading-9 ' +
          (out
            ? 'bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft'
            : low
              ? 'bg-cream-deep text-ink'
              : 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft')
        }
      >
        {out ? t('inventory.out') : low ? t('inventory.low') : t('inventory.ok')}
      </span>
      <Button
        type="button"
        variant="secondary"
        loading={busy}
        cta="save"
        onClick={() => void save()}
      >
        {t('common.save')}
      </Button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void remove()}
        className="cta cta-cancel min-h-11 rounded-full border border-accent bg-accent-soft px-3 text-sm font-semibold text-accent-deep hover:bg-accent hover:text-cream disabled:opacity-50 dark:border-accent dark:bg-accent/20 dark:text-accent-soft"
      >
        {t('inventory.stockDelete')}
      </button>
      {error ? (
        <span className="w-full text-xs text-accent dark:text-accent-soft">{error}</span>
      ) : null}
      {saved ? (
        <span className="w-full text-xs font-semibold text-leaf dark:text-leaf-soft">
          {t('inventory.saved')}
        </span>
      ) : null}
    </li>
  );
}
