import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { useAccountPlan } from '@/lib/usePlan';
import { supabase } from '@/lib/supabase';
import {
  fetchMenu,
  menuKey,
  MENU_PHOTO_MAX_BYTES,
  MENU_PHOTO_TYPES,
  uploadMenuPhoto,
} from '@/lib/menu';
import {
  aiImportKey,
  fetchAiImportRemaining,
  readMenuPhoto,
  type ImportedMenuItem,
} from '@/lib/preorder';
import { formatSen, parseRinggitToSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { MenuImage } from '@/components/ui/MenuImage';
import { Switch } from '@/components/base/switch/switch';
import { AlertDialog, Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import type { ItemOption, MenuCategory, MenuItem, MenuTab, StockItem } from '@/lib/db.types';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import { usePinGate } from '@/components/application/pin-gate';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { ColorPicker } from '@/components/ui/ColorPicker';
import { TabsManager, UniversalAddons } from './MenuExtras';

const inputClass =
  'min-h-12 w-full rounded-xl border border-border-button-default bg-background-tertiary-default px-4 text-base text-text-primary dark:text-primary-soft placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export default function MenuPage() {
  const { business } = useAuth();
  const { guard } = usePinGate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const businessId = business?.id ?? '';

  const { data, isLoading } = useQuery({
    queryKey: menuKey(businessId),
    queryFn: () => fetchMenu(businessId),
    enabled: Boolean(businessId),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: menuKey(businessId) });

  const mutate = useMutation({
    mutationFn: async (run: () => Promise<void>) => {
      setError(null);
      await run();
    },
    onSuccess: () => void refresh(),
    onError: (caught: Error) => setError(caught.message),
  });

  const showSkeleton = useSkeleton(isLoading);

  if (!business) return null;

  if (showSkeleton) {
    return (
      <div className="flex w-full max-w-5xl flex-col gap-4">
        <SkeletonRows rows={4} />
      </div>
    );
  }

  if (!data) return null;

  return (
    <section className="flex w-full max-w-5xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('menu.title')}</h1>
      </header>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <ImportCard
        businessId={business.id}
        categories={data.categories}
        onError={setError}
        onImported={() => void refresh()}
      />

      <TabsManager
        businessId={business.id}
        tabs={data.tabs}
        onError={setError}
        onChanged={() => void refresh()}
      />

      <UniversalAddons
        businessId={business.id}
        categories={data.categories}
        items={data.items}
        options={data.options.filter((option) => option.menu_item_id === null && option.is_active)}
        onError={setError}
        onChanged={() => void refresh()}
      />

      <AddCategoryForm
        tabs={data.tabs}
        onAdd={(name, tabId) =>
          guard(() => {
            mutate.mutate(async () => {
              const { error: insertError } = await supabase.from('menu_categories').insert({
                business_id: business.id,
                name,
                tab_id: tabId || null,
              });
              if (insertError) throw new Error(insertError.message);
            });
          })
        }
      />

      {data.categories.length === 0 ? (
        <Alert>{t('menu.noCategories')}</Alert>
      ) : (
        <div className="flex flex-col gap-6">
          {data.categories.map((category) => (
            <CategoryBlock
              key={category.id}
              businessId={business.id}
              category={category}
              allCategories={data.categories}
              tabs={data.tabs}
              stockItems={data.stockItems}
              items={data.items.filter((item) => item.category_id === category.id)}
              options={data.options}
              onError={setError}
              onChanged={() => void refresh()}
            />
          ))}

          {data.items.some((item) => item.category_id === null) ? (
            <CategoryBlock
              businessId={business.id}
              category={{
                id: '',
                business_id: business.id,
                tab_id: null,
                name: t('menu.noCategory'),
                sort_order: 0,
                is_active: true,
                created_at: '',
              }}
              allCategories={data.categories}
              tabs={data.tabs}
              stockItems={data.stockItems}
              items={data.items.filter((item) => item.category_id === null)}
              options={data.options}
              onError={setError}
              onChanged={() => void refresh()}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

/**
 * Reads a photo of a printed menu on the server, then adds the rows the owner
 * keeps. The plan limit is checked by the database before Gemini runs.
 */
function ImportCard({
  businessId,
  categories,
  onError,
  onImported,
}: {
  businessId: string;
  categories: MenuCategory[];
  onError: (message: string) => void;
  onImported: () => void;
}) {
  const queryClient = useQueryClient();
  const { guard } = usePinGate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ImportedMenuItem[] | null>(null);
  const [waiting, setWaiting] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const remaining = useQuery({
    queryKey: aiImportKey(businessId),
    queryFn: () => fetchAiImportRemaining(businessId),
  });

  // The photo waits here until the owner confirms, because the AI call uses quota.
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDone(false);
    setWaiting(file);
  };

  const read = async () => {
    if (!waiting) return;
    const file = waiting;

    setReading(true);
    setDone(false);
    try {
      const base64 = await fileToBase64(file);
      const result = await readMenuPhoto(businessId, base64, file.type);
      setRows(result.items);
      setWaiting(null);
      await queryClient.invalidateQueries({ queryKey: aiImportKey(businessId) });
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : t('menu.importFailed'));
    } finally {
      setReading(false);
    }
  };

  const add = async () => {
    if (!rows || rows.length === 0) return;
    setSaving(true);
    try {
      const byName = new Map(
        categories.map((category) => [category.name.trim().toLowerCase(), category.id]),
      );

      for (const row of rows) {
        const key = row.category.trim().toLowerCase();
        if (byName.has(key)) continue;
        const { data, error } = await supabase
          .from('menu_categories')
          .insert({ business_id: businessId, name: row.category })
          .select('id')
          .single();
        if (error) throw new Error(error.message);
        const created = data as { id: string } | null;
        if (!created) throw new Error('The category did not save.');
        byName.set(key, created.id);
      }

      const { error } = await supabase.from('menu_items').insert(
        rows.map((row) => ({
          business_id: businessId,
          category_id: byName.get(row.category.trim().toLowerCase()) ?? null,
          name: row.name,
          description: row.description,
          price_sen: row.price_sen,
          is_active: true,
        })),
      );
      if (error) throw new Error(error.message);

      setRows(null);
      setDone(true);
      onImported();
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : t('menu.importFailed'));
    } finally {
      setSaving(false);
    }
  };

  const left = remaining.data;
  const usedUp = left === 0;

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{t('menu.import')}</h2>
        {typeof left === 'number' ? (
          <span className="text-xs text-ink-soft dark:text-cream/85">
            {left} {t('menu.importLeft')}
          </span>
        ) : null}
      </header>
      <p className="text-sm text-ink-soft dark:text-cream/90">{t('menu.importBody')}</p>

      {done ? <Alert tone="success">{t('menu.importDone')}</Alert> : null}
      {usedUp ? <Alert>{t('menu.importNoLeft')}</Alert> : null}

      <div>
        <Button
          type="button"
          variant="secondary"
          loading={reading}
          disabled={usedUp || waiting !== null}
          onClick={() => fileInput.current?.click()}
        >
          {reading ? t('menu.importReading') : t('menu.importChoose')}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="hidden"
          onChange={choose}
        />
      </div>

      {waiting ? (
        <div className="flex flex-col gap-2 rounded-xl border border-line p-3 dark:border-night-line">
          <h3 className="text-sm font-semibold">{t('menu.importConfirmTitle')}</h3>
          <p className="text-sm text-ink-soft dark:text-cream/90">
            {t('menu.importConfirmBody')}
            {typeof left === 'number' ? ` (${left} ${t('menu.importLeft')})` : null}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              loading={reading}
              cta="enter"
              onClick={() => guard(() => void read())}
            >
              {t('menu.importConfirm')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={reading}
              onClick={() => setWaiting(null)}
            >
              {t('menu.importCancel')}
            </Button>
          </div>
        </div>
      ) : null}

      {rows ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t('menu.importPreview')}</h3>
          <ul className="flex flex-col divide-y divide-line dark:divide-night-line">
            {rows.map((row, index) => (
              <li key={`${row.name}-${index}`} className="flex items-center gap-2 py-2 text-sm">
                <span className="flex-1">
                  <span className="font-medium">{row.name}</span>
                  <span className="text-ink-soft dark:text-cream/85"> · {row.category}</span>
                </span>
                <span className="text-ink-soft dark:text-cream/90">{formatSen(row.price_sen)}</span>
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary dark:text-primary-soft"
                  onClick={() => setRows(rows.filter((_, at) => at !== index))}
                >
                  {t('menu.importRemove')}
                </button>
              </li>
            ))}
          </ul>
          <Button type="button" loading={saving} cta="add" onClick={() => guard(() => void add())}>
            {t('menu.importAdd')}
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      resolve(typeof result === 'string' ? result : '');
    };
    reader.onerror = () => reject(new Error('The photo could not be opened.'));
    reader.readAsDataURL(file);
  });
}

function AddCategoryForm({
  tabs,
  onAdd,
}: {
  tabs: MenuTab[];
  onAdd: (name: string, tabId: string) => void;
}) {
  const [name, setName] = useState('');
  const [tabId, setTabId] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onAdd(trimmed, tabId);
    setName('');
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <div className="min-w-56 flex-1">
        <Field
          label={t('menu.categories')}
          placeholder={t('menu.categoryNamePlaceholder')}
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {tabs.length > 0 ? (
        <SelectMenu
          label={t('menu.tab')}
          className="w-56"
          value={tabId}
          onChange={setTabId}
          options={[
            { value: '', label: t('menu.noTab') },
            ...tabs.map((tab) => ({ value: tab.id, label: tab.name })),
          ]}
        />
      ) : null}
      <Button type="submit" variant="secondary" disabled={!name.trim()} cta="add">
        {t('menu.addCategory')}
      </Button>
    </form>
  );
}

interface CategoryBlockProps {
  businessId: string;
  category: MenuCategory;
  allCategories: MenuCategory[];
  tabs: MenuTab[];
  stockItems: StockItem[];
  items: MenuItem[];
  options: ItemOption[];
  onChanged: () => void;
  onError: (message: string) => void;
}

function CategoryBlock({
  businessId,
  category,
  allCategories,
  tabs,
  stockItems,
  items,
  options,
  onChanged,
  onError,
}: CategoryBlockProps) {
  const { guard } = usePinGate();
  const [adding, setAdding] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(category.name);
  const [editTabId, setEditTabId] = useState(category.tab_id ?? '');
  const [editColor, setEditColor] = useState<string | null>(category.color ?? null);
  const [savingName, setSavingName] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const run = async (work: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await work;
    if (error) {
      onError(error.message);
      return;
    }
    onChanged();
  };

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSavingName(true);
    await run(
      supabase
        .from('menu_categories')
        .update({ name: trimmed, tab_id: editTabId || null, color: editColor })
        .eq('id', category.id)
        .eq('business_id', businessId),
    );
    setSavingName(false);
    setEditingName(false);
  };

  const isPlaceholder = category.id === '';

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-wrap items-center gap-2">
        {category.color ? (
          <span
            aria-hidden="true"
            className="size-5 shrink-0 rounded-full border border-ink/20 dark:border-cream/30"
            style={{ backgroundColor: category.color }}
          />
        ) : null}
        <h2 className="text-lg font-semibold">{category.name}</h2>
        <span className="text-sm text-ink-soft dark:text-cream/85">{items.length}</span>
        {!isPlaceholder ? (
          <div className="ms-auto flex gap-2">
            <button
              type="button"
              className="cta cta-enter inline-flex min-h-11 items-center px-1 text-sm text-ink-soft underline-offset-4 hover:underline dark:text-cream/90"
              onClick={() =>
                guard(() => {
                  setName(category.name);
                  setEditTabId(category.tab_id ?? '');
                  setEditColor(category.color ?? null);
                  setEditingName(true);
                })
              }
            >
              {t('common.edit')}
            </button>
            <button
              type="button"
              className="cta cta-enter inline-flex min-h-11 items-center px-1 text-sm text-ink-soft underline-offset-4 hover:underline dark:text-cream/90"
              onClick={() =>
                guard(() =>
                  run(
                    supabase
                      .from('menu_categories')
                      .update({ is_active: !category.is_active })
                      .eq('id', category.id)
                      .eq('business_id', businessId),
                  ),
                )
              }
            >
              {category.is_active ? t('menu.hide') : t('menu.show')}
            </button>
            <button
              type="button"
              className="cta cta-cancel min-h-11 rounded-full border border-accent bg-accent-soft px-4 text-sm font-semibold text-accent-deep hover:bg-accent hover:text-cream dark:border-accent dark:bg-accent/20 dark:text-accent-soft"
              onClick={() => guard(() => setConfirmingDelete(true))}
            >
              {t('menu.delete')}
            </button>
          </div>
        ) : null}
      </header>

      {confirmingDelete ? (
        <AlertDialog
          isOpen
          onOpenChange={(open) => (!open ? setConfirmingDelete(false) : undefined)}
          title={t('menu.deleteCategoryTitle')}
          description={`${category.name} — ${t('menu.deleteConfirm')}`}
          confirmLabel={t('menu.delete')}
          cancelLabel={t('common.cancel')}
          onConfirm={async () => {
            const { error } = await supabase
              .from('menu_categories')
              .delete()
              .eq('id', category.id)
              .eq('business_id', businessId);
            if (error) {
              onError(error.message);
              throw error;
            }
            onChanged();
          }}
        />
      ) : null}

      {editingName ? (
        <Modal
          isOpen
          size="sm"
          onOpenChange={(open) => (!open && !savingName ? setEditingName(false) : undefined)}
          aria-label={t('menu.editCategory')}
        >
          <form onSubmit={(event) => void rename(event)} className="flex min-h-0 flex-col gap-2">
            <ModalHeader title={t('menu.editCategory')} />
            <ModalBody>
              <div className="flex flex-col gap-3">
                <Field
                  label={t('menu.categoryName')}
                  value={name}
                  maxLength={60}
                  autoFocus
                  onChange={(event) => setName(event.target.value)}
                />
                {tabs.length > 0 ? (
                  <SelectMenu
                    label={t('menu.tab')}
                    value={editTabId}
                    onChange={setEditTabId}
                    options={[
                      { value: '', label: t('menu.noTab') },
                      ...tabs.map((tab) => ({ value: tab.id, label: tab.name })),
                    ]}
                  />
                ) : null}
                <ColorPicker
                  label={t('menu.categoryColour')}
                  hint={t('menu.categoryColourHint')}
                  value={editColor}
                  onChange={setEditColor}
                />
              </div>
            </ModalBody>
            <ModalFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={savingName}
                cta="cancel"
                onClick={() => {
                  setName(category.name);
                  setEditingName(false);
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" loading={savingName} cta="save">
                {t('common.save')}
              </Button>
            </ModalFooter>
          </form>
        </Modal>
      ) : null}

      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <ItemRow
            key={item.id}
            businessId={businessId}
            item={item}
            allCategories={allCategories}
            tabs={tabs}
            stockItems={stockItems}
            options={options.filter((option) => option.menu_item_id === item.id)}
            onChanged={onChanged}
            onError={onError}
          />
        ))}
        {items.length === 0 ? (
          <li className="text-sm text-ink-soft dark:text-cream/85">{t('menu.noItems')}</li>
        ) : null}
      </ul>

      {adding ? (
        <ItemEditor
          businessId={businessId}
          categories={allCategories}
          tabs={tabs}
          stockItems={stockItems}
          categoryId={category.id || null}
          onDone={(changed) => {
            setAdding(false);
            if (changed) onChanged();
          }}
          onError={onError}
        />
      ) : (
        <div>
          <Button variant="secondary" cta="add" onClick={() => guard(() => setAdding(true))}>
            {t('menu.newItem')}
          </Button>
        </div>
      )}
    </section>
  );
}

interface ItemRowProps {
  businessId: string;
  item: MenuItem;
  allCategories: MenuCategory[];
  tabs: MenuTab[];
  stockItems: StockItem[];
  options: ItemOption[];
  onChanged: () => void;
  onError: (message: string) => void;
}

function ItemRow({
  businessId,
  item,
  allCategories,
  tabs,
  stockItems,
  options,
  onChanged,
  onError,
}: ItemRowProps) {
  const { guard } = usePinGate();
  const [editing, setEditing] = useState(false);

  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const remove = async () => {
    const { error } = await supabase
      .from('menu_items')
      .delete()
      .eq('id', item.id)
      .eq('business_id', businessId);
    if (error) {
      onError(error.message);
      throw error;
    }
    onChanged();
  };

  return (
    <li>
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-paper px-3 py-2 dark:bg-night-soft">
        <MenuImage url={item.image_url} alt={item.name} className="size-10" />
        <span className={item.is_active ? 'font-medium' : 'font-medium line-through opacity-80'}>
          {item.name}
        </span>
        <span className="text-sm text-ink-soft dark:text-cream/90">
          {formatSen(item.price_sen)}
        </span>
        {options.length > 0 ? (
          <span className="text-xs text-ink-soft dark:text-cream/85">
            {options.map((option) => option.name).join(' · ')}
          </span>
        ) : null}
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            className="cta cta-enter inline-flex min-h-11 items-center px-1 text-sm text-ink-soft dark:text-cream/90 underline-offset-4 hover:underline dark:text-cream/90"
            onClick={() => guard(() => setEditing(true))}
          >
            {t('common.edit')}
          </button>
          <button
            type="button"
            className="cta cta-cancel min-h-11 rounded-full border border-accent bg-accent-soft px-4 text-sm font-semibold text-accent-deep hover:bg-accent hover:text-cream dark:border-accent dark:bg-accent/20 dark:text-accent-soft"
            onClick={() => guard(() => setConfirmingDelete(true))}
          >
            {t('menu.delete')}
          </button>
        </div>
      </div>

      {confirmingDelete ? (
        <AlertDialog
          isOpen
          onOpenChange={(open) => (!open ? setConfirmingDelete(false) : undefined)}
          title={t('menu.deleteTitle')}
          description={`${item.name} — ${t('menu.deleteConfirm')}`}
          confirmLabel={t('menu.delete')}
          cancelLabel={t('common.cancel')}
          onConfirm={remove}
        />
      ) : null}

      {editing ? (
        <ItemEditor
          businessId={businessId}
          categories={allCategories}
          tabs={tabs}
          stockItems={stockItems}
          categoryId={item.category_id}
          item={item}
          options={options}
          onDone={(changed) => {
            setEditing(false);
            if (changed) onChanged();
          }}
          onError={onError}
        />
      ) : null}
    </li>
  );
}

interface ItemEditorProps {
  businessId: string;
  categories: MenuCategory[];
  tabs: MenuTab[];
  stockItems: StockItem[];
  categoryId: string | null;
  item?: MenuItem;
  options?: ItemOption[];
  onDone: (changed: boolean) => void;
  onError: (message: string) => void;
}

function ItemEditor({
  businessId,
  categories,
  tabs,
  stockItems,
  categoryId,
  item,
  options = [],
  onDone,
  onError,
}: ItemEditorProps) {
  const [name, setName] = useState(item?.name ?? '');
  const [price, setPrice] = useState(item ? (item.price_sen / 100).toFixed(2) : '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [selectedCategory, setSelectedCategory] = useState<string>(categoryId ?? '');
  const [selectedTab, setSelectedTab] = useState<string>(
    categories.find((category) => category.id === categoryId)?.tab_id ?? '',
  );
  const [isActive, setIsActive] = useState(item?.is_active ?? true);
  const [isAlcoholic, setIsAlcoholic] = useState(item?.is_alcoholic ?? false);
  const [imageUrl, setImageUrl] = useState<string | null>(item?.image_url ?? null);
  const [color, setColor] = useState<string | null>(item?.color ?? null);
  const { data: plan } = useAccountPlan();
  const paid = Boolean(plan?.paid_until && new Date(plan.paid_until) > new Date());
  const [trackStock, setTrackStock] = useState(item?.track_stock ?? false);
  const [stock, setStock] = useState(String(item?.stock_quantity ?? 0));
  const [stockItemId, setStockItemId] = useState(item?.stock_item_id ?? '');
  const [stockPerUnit, setStockPerUnit] = useState(String(item?.stock_per_unit ?? 1));
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const pickPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!MENU_PHOTO_TYPES.includes(file.type)) {
      onError(t('menu.photoWrongType'));
      return;
    }
    if (file.size > MENU_PHOTO_MAX_BYTES) {
      onError(t('menu.photoTooBig'));
      return;
    }

    setUploading(true);
    try {
      setImageUrl(await uploadMenuPhoto(businessId, file));
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : t('menu.photoFailed'));
    } finally {
      setUploading(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const priceSen = parseRinggitToSen(price);
    if (!name.trim() || priceSen === null) {
      onError(t('menu.priceInvalid'));
      return;
    }

    setSaving(true);
    const stockQuantity = Math.max(0, Math.floor(Number(stock) || 0));
    const perUnit = Number(stockPerUnit);
    const payload = {
      business_id: businessId,
      category_id: selectedCategory || null,
      name: name.trim(),
      description: description.trim() || null,
      price_sen: priceSen,
      image_url: imageUrl,
      is_active: isActive,
      is_alcoholic: isAlcoholic,
      color,
      track_stock: trackStock,
      stock_quantity: trackStock ? stockQuantity : 0,
      stock_item_id: stockItemId || null,
      stock_per_unit: stockItemId
        ? Math.max(0.01, Number.isFinite(perUnit) && perUnit > 0 ? perUnit : 1)
        : 1,
    };

    const { error } = item
      ? await supabase
          .from('menu_items')
          .update(payload)
          .eq('id', item.id)
          .eq('business_id', businessId)
      : await supabase.from('menu_items').insert(payload);
    setSaving(false);

    if (error) {
      onError(error.message);
      return;
    }
    onDone(true);
  };

  const title = item ? t('menu.editItem') : t('menu.newItem');

  return (
    <Modal
      isOpen
      size="lg"
      onOpenChange={(open) => (!open && !saving ? onDone(false) : undefined)}
      aria-label={title}
    >
      <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col gap-2">
        <ModalHeader title={title} />
        <ModalBody>
          <div className="flex flex-col gap-3">
            <Field
              label={t('menu.itemName')}
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
            <Field
              label={t('menu.price')}
              value={price}
              inputMode="decimal"
              placeholder="6.50"
              onChange={(event) => setPrice(event.target.value)}
            />
            <Field
              label={t('menu.description')}
              value={description}
              maxLength={200}
              onChange={(event) => setDescription(event.target.value)}
            />

            <div className="flex items-center gap-3">
              <MenuImage url={imageUrl} alt={name || t('menu.photo')} className="size-20" />
              <div className="flex flex-col items-start gap-1">
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-line px-3 py-2 text-sm dark:border-night-line">
                  {uploading
                    ? t('common.loading')
                    : imageUrl
                      ? t('menu.photoChange')
                      : t('menu.photoAdd')}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    className="sr-only"
                    disabled={uploading}
                    onChange={(event) => void pickPhoto(event)}
                  />
                </label>
                {imageUrl ? (
                  <button
                    type="button"
                    className="cta cta-cancel inline-flex min-h-11 items-center px-1 text-sm text-accent"
                    onClick={() => setImageUrl(null)}
                  >
                    {t('menu.photoRemove')}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {tabs.length > 0 ? (
                <SelectMenu
                  label={t('menu.tab')}
                  value={selectedTab}
                  onChange={(next) => {
                    setSelectedTab(next);
                    setSelectedCategory('');
                  }}
                  options={[
                    { value: '', label: t('menu.noTab') },
                    ...tabs.map((tab) => ({ value: tab.id, label: tab.name })),
                  ]}
                />
              ) : null}

              {categories.length > 0 ? (
                <SelectMenu
                  label={t('menu.category')}
                  value={selectedCategory}
                  onChange={setSelectedCategory}
                  options={[
                    { value: '', label: t('menu.noCategory') },
                    ...categories
                      .filter((category) => (category.tab_id ?? '') === selectedTab)
                      .map((category) => ({ value: category.id, label: category.name })),
                  ]}
                />
              ) : null}
            </div>

            <ColorPicker
              label={t('menu.colour')}
              hint={t('menu.soldOnPosOnly')}
              value={color}
              onChange={setColor}
            />

            {!paid ? (
              <div className="flex flex-col items-start gap-2 rounded-xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  {t('menu.stock')}
                  <span className="rounded-full bg-sun px-1.5 py-0.5 text-[10px] leading-none font-bold text-ink">
                    {t('app.planPaid')}
                  </span>
                </span>
                <p className="text-xs text-ink-soft dark:text-cream/80">
                  {t('menu.stockProOnly')}
                </p>
                <Link
                  to="/account/plans"
                  className="text-sm font-semibold text-primary underline-offset-4 hover:underline dark:text-primary-soft"
                >
                  {t('plans.seePlans')}
                </Link>
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
                <span className="text-sm font-semibold">{t('menu.stock')}</span>
                <Switch isSelected={trackStock} onChange={setTrackStock} size="md">
                  {t('menu.trackStock')}
                </Switch>
                {trackStock ? (
                  <>
                    <Field
                      label={t('menu.stockQuantity')}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={stock}
                      onChange={(event) => setStock(event.target.value)}
                    />
                    <span className="text-xs text-ink-soft dark:text-cream/80">
                      {t('menu.stockHint')}
                    </span>
                  </>
                ) : null}
                <SelectMenu
                  label={t('menu.linkStock')}
                  value={stockItemId}
                  onChange={setStockItemId}
                  options={[
                    { value: '', label: t('menu.linkStockNone') },
                    ...stockItems.map((stockItem) => ({
                      value: stockItem.id,
                      label: `${stockItem.name} (${stockItem.quantity} ${stockItem.unit})`,
                    })),
                  ]}
                />
                {stockItemId ? (
                  <>
                    <Field
                      label={t('menu.linkStockAmount')}
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      min="0.01"
                      value={stockPerUnit}
                      onChange={(event) => setStockPerUnit(event.target.value)}
                    />
                    <span className="text-xs text-ink-soft dark:text-cream/80">
                      {t('menu.linkStockHint')}
                    </span>
                  </>
                ) : null}
              </div>
            )}

            <div className="flex flex-col gap-1">
              <Switch isSelected={isAlcoholic} onChange={setIsAlcoholic} size="md">
                {t('menu.alcoholic')}
              </Switch>
              <span className="text-xs text-ink-soft dark:text-cream/80">
                {t('menu.alcoholicHint')}
              </span>
            </div>

            <Switch isSelected={isActive} onChange={setIsActive} size="md">
              {t('menu.active')}
            </Switch>

            {item ? (
              <OptionEditor
                businessId={businessId}
                item={item}
                options={options}
                onError={onError}
              />
            ) : null}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button
            type="button"
            variant="secondary"
            cta="cancel"
            disabled={saving}
            onClick={() => onDone(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={saving} cta="save">
            {t('common.save')}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

function OptionEditor({
  businessId,
  item,
  options,
  onError,
}: {
  businessId: string;
  item: MenuItem;
  options: ItemOption[];
  onError: (message: string) => void;
}) {
  const { guard } = usePinGate();
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async () => {
    const delta = extra.trim() === '' ? 0 : parseRinggitToSen(extra);
    if (!name.trim() || delta === null) {
      onError(t('menu.priceInvalid'));
      return;
    }
    setBusy(true);
    const { error } = await supabase.from('item_options').insert({
      business_id: businessId,
      menu_item_id: item.id,
      name: name.trim(),
      price_delta_sen: delta,
    });
    setBusy(false);
    if (error) {
      onError(error.message);
      return;
    }
    setName('');
    setExtra('');
  };

  const remove = async (optionId: string) => {
    const { error } = await supabase
      .from('item_options')
      .delete()
      .eq('id', optionId)
      .eq('business_id', businessId);
    if (error) onError(error.message);
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg bg-paper p-2 dark:bg-night-soft">
      <span className="text-sm font-medium">{t('menu.options')}</span>
      <ul className="flex flex-wrap gap-2">
        {options.map((option) => (
          <li
            key={option.id}
            className="flex items-center gap-1 rounded-full border border-line ps-3 pe-1 py-0.5 text-sm dark:border-night-line"
          >
            {option.name}
            {option.price_delta_sen !== 0 ? ` +${formatSen(option.price_delta_sen)}` : ''}
            <button
              type="button"
              aria-label={`${t('menu.delete')} ${option.name}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-lg leading-none text-accent"
              onClick={() => guard(() => void remove(option.id))}
            >
              ×
            </button>
          </li>
        ))}
        {options.length === 0 ? (
          <li className="text-sm text-ink-soft dark:text-cream/85">{t('menu.noOptions')}</li>
        ) : null}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <input
          className={`${inputClass} min-h-10 flex-1`}
          placeholder={t('menu.options')}
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
        />
        <input
          className={`${inputClass} min-h-10 w-24`}
          placeholder="0.00"
          inputMode="decimal"
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
        />
        <Button
          type="button"
          variant="secondary"
          loading={busy}
          cta="add"
          onClick={() => guard(() => void add())}
        >
          {t('menu.addOption')}
        </Button>
      </div>
    </div>
  );
}
