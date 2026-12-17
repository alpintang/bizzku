import { useState, type FormEvent } from 'react';
import { usePinGate } from '@/components/application/pin-gate';
import { supabase } from '@/lib/supabase';
import { formatSen, parseRinggitToSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import type { ItemOption, MenuCategory, MenuItem, MenuTab } from '@/lib/db.types';

const inputClass =
  'min-h-11 w-full rounded-xl border border-border-button-default bg-background-primary-default px-3 text-sm text-text-primary placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/** Menu tabs: optional groups of categories shown at the bottom of the POS. */
export function TabsManager({
  businessId,
  tabs,
  onChanged,
  onError,
}: {
  businessId: string;
  tabs: MenuTab[];
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { guard } = usePinGate();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<MenuTab | null>(null);
  const [editName, setEditName] = useState('');

  const run = async (work: PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true);
    const { error } = await work;
    setBusy(false);
    if (error) {
      onError(error.message);
      return false;
    }
    onChanged();
    return true;
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const order = tabs.reduce((top, tab) => Math.max(top, tab.sort_order), 0) + 1;
    const ok = await run(
      supabase
        .from('menu_tabs')
        .insert({ business_id: businessId, name: trimmed, sort_order: order }),
    );
    if (ok) setName('');
  };

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing || !editName.trim()) return;
    const ok = await run(
      supabase.from('menu_tabs').update({ name: editName.trim() }).eq('id', editing.id),
    );
    if (ok) setEditing(null);
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('menu.tabs')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('menu.tabsBody')}</p>
      </header>

      {tabs.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <li
              key={tab.id}
              className="flex items-center gap-1 rounded-full border border-line ps-3 pe-1 py-0.5 text-sm dark:border-night-line"
            >
              <span className="font-semibold">{tab.name}</span>
              <button
                type="button"
                className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-ink-soft underline-offset-4 hover:underline dark:text-cream/85"
                onClick={() =>
                  guard(() => {
                    setEditing(tab);
                    setEditName(tab.name);
                  })
                }
              >
                {t('common.edit')}
              </button>
              <button
                type="button"
                className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-accent dark:text-accent-soft"
                onClick={() =>
                  guard(() => {
                    if (!window.confirm(t('menu.deleteTabConfirm'))) return;
                    void run(supabase.from('menu_tabs').delete().eq('id', tab.id));
                  })
                }
              >
                {t('menu.deleteTab')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <form onSubmit={(event) => void add(event)} className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Field
            label={t('menu.addTab')}
            placeholder={t('menu.tabNamePlaceholder')}
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={!name.trim() || busy} cta="add">
          {t('menu.addTab')}
        </Button>
      </form>

      {editing ? (
        <Modal
          isOpen
          size="sm"
          onOpenChange={(open) => (!open && !busy ? setEditing(null) : undefined)}
          aria-label={t('menu.editTab')}
        >
          <form onSubmit={(event) => void rename(event)} className="flex min-h-0 flex-col gap-2">
            <ModalHeader title={t('menu.editTab')} />
            <ModalBody>
              <Field
                label={t('menu.tab')}
                value={editName}
                maxLength={60}
                autoFocus
                onChange={(event) => setEditName(event.target.value)}
              />
            </ModalBody>
            <ModalFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" loading={busy} disabled={!editName.trim()} cta="save">
                {t('common.save')}
              </Button>
            </ModalFooter>
          </form>
        </Modal>
      ) : null}
    </article>
  );
}

type AddonScope = 'all' | 'category' | 'item';

/** Add-ons that apply to all items, one category, or one specific item. */
export function UniversalAddons({
  businessId,
  categories,
  items,
  options,
  onChanged,
  onError,
}: {
  businessId: string;
  categories: MenuCategory[];
  items: MenuItem[];
  options: ItemOption[];
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { guard } = usePinGate();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [scope, setScope] = useState<AddonScope>('all');
  const [categoryId, setCategoryId] = useState('');
  const [itemId, setItemId] = useState('');
  const [busy, setBusy] = useState(false);

  const scopeOptions: Array<{ id: AddonScope; label: string }> = [
    { id: 'all', label: t('menu.universalAll') },
    { id: 'category', label: t('menu.universalCategory') },
    { id: 'item', label: t('menu.universalItem') },
  ];

  const labelFor = (option: ItemOption): string => {
    if (option.menu_item_id) {
      const item = items.find((row) => row.id === option.menu_item_id);
      return item ? item.name : t('menu.universalItem');
    }
    if (option.category_id) {
      const category = categories.find((row) => row.id === option.category_id);
      return category ? category.name : t('menu.universalCategory');
    }
    return t('menu.universalAll');
  };

  const add = async () => {
    const delta = price.trim() === '' ? 0 : parseRinggitToSen(price);
    if (!name.trim() || delta === null) {
      onError(t('menu.priceInvalid'));
      return;
    }
    if (scope === 'category' && !categoryId) return;
    if (scope === 'item' && !itemId) return;

    setBusy(true);
    const { error } = await supabase.from('item_options').insert({
      business_id: businessId,
      menu_item_id: scope === 'item' ? itemId : null,
      category_id: scope === 'category' ? categoryId : null,
      name: name.trim(),
      price_delta_sen: delta,
      sort_order: 100,
    });
    setBusy(false);
    if (error) {
      onError(error.message);
      return;
    }
    setName('');
    setPrice('');
    onChanged();
  };

  const remove = async (id: string) => {
    const { error } = await supabase
      .from('item_options')
      .update({ is_active: false })
      .eq('id', id)
      .eq('business_id', businessId);
    if (error) onError(error.message);
    else onChanged();
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('menu.universal')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('menu.universalBody')}</p>
      </header>

      {options.length === 0 ? (
        <p className="text-sm text-ink-soft dark:text-cream/85">{t('menu.noUniversal')}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {options.map((option) => (
            <li
              key={option.id}
              className="flex items-center gap-1 rounded-full border border-line ps-3 pe-1 py-0.5 text-sm dark:border-night-line"
            >
              <span className="font-medium">{option.name}</span>
              {option.price_delta_sen !== 0 ? (
                <span className="text-ink-soft dark:text-cream/80">
                  +{formatSen(option.price_delta_sen)}
                </span>
              ) : null}
              <span className="rounded-full bg-paper px-2 py-0.5 text-xs text-ink-soft dark:bg-night dark:text-cream/80">
                {labelFor(option)}
              </span>
              <button
                type="button"
                aria-label={`${t('menu.delete')} ${option.name}`}
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-lg leading-none text-accent dark:text-accent-soft"
                onClick={() => guard(() => void remove(option.id))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <input
          className={`${inputClass} min-w-40 flex-1`}
          placeholder={t('menu.addonName')}
          value={name}
          maxLength={60}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
        <input
          className={`${inputClass} w-24`}
          placeholder="0.00"
          inputMode="decimal"
          autoComplete="off"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
        <SelectMenu
          ariaLabel={t('menu.universalTarget')}
          className="w-44"
          value={scope}
          onChange={(next) => setScope(next as AddonScope)}
          options={scopeOptions.map((option) => ({ value: option.id, label: option.label }))}
        />
        {scope === 'category' ? (
          <SelectMenu
            ariaLabel={t('menu.category')}
            className="w-44"
            value={categoryId}
            placeholder={t('menu.category')}
            onChange={setCategoryId}
            options={categories.map((category) => ({ value: category.id, label: category.name }))}
          />
        ) : null}
        {scope === 'item' ? (
          <SelectMenu
            ariaLabel={t('menu.itemName')}
            className="w-52"
            value={itemId}
            placeholder={t('menu.itemName')}
            onChange={setItemId}
            options={items.map((item) => ({ value: item.id, label: item.name }))}
          />
        ) : null}
        <Button
          type="button"
          variant="secondary"
          loading={busy}
          cta="add"
          disabled={
            !name.trim() || (scope === 'category' && !categoryId) || (scope === 'item' && !itemId)
          }
          onClick={() => guard(() => void add())}
        >
          {t('menu.addOption')}
        </Button>
      </div>
    </article>
  );
}
