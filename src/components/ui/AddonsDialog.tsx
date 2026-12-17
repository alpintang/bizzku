import { useState } from 'react';
import { formatSen } from '@/lib/money';
import { t } from '@/lib/i18n';
import { Button } from './Button';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';

/** The database stops a line at five add-ons. */
const MAX_PICKS = 5;

/**
 * The pop-up that opens when a customer taps a dish with add-ons.
 * The customer picks the add-ons, sees the new unit price, then adds the dish.
 * Prices still come from the database when the order is placed.
 */
interface Option {
  id: string;
  name: string;
  price_delta_sen: number;
}

export function AddonsDialog<Opt extends Option>({
  itemName,
  basePriceSen,
  options,
  onCancel,
  onConfirm,
}: {
  itemName: string;
  basePriceSen: number;
  options: Opt[];
  onCancel: () => void;
  onConfirm: (picked: Opt[]) => void;
}) {
  const [pickedIds, setPickedIds] = useState<string[]>([]);

  const picked = options.filter((option) => pickedIds.includes(option.id));
  const unitPrice = picked.reduce((sum, option) => sum + option.price_delta_sen, basePriceSen);
  const full = pickedIds.length >= MAX_PICKS;

  const toggle = (id: string) => {
    setPickedIds((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : current.length >= MAX_PICKS
          ? current
          : [...current, id],
    );
  };

  return (
    <Modal isOpen onOpenChange={(open) => (!open ? onCancel() : undefined)} aria-label={itemName}>
      <ModalHeader
        title={itemName}
        description={options.length === 0 ? t('addons.none') : t('addons.pick')}
      />
      <ModalBody>
        {options.length === 0 ? (
          <p className="text-sm text-ink-soft dark:text-cream/90">{t('addons.noneBody')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {options.map((option) => {
              const on = pickedIds.includes(option.id);
              const locked = !on && full;
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={locked}
                    className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border px-3 text-left text-base disabled:opacity-50 ${
                      on
                        ? 'border-ink bg-cream-deep text-ink dark:border-cream dark:bg-night-line dark:text-cream'
                        : 'border-border-button-default bg-cream text-ink dark:text-cream'
                    }`}
                    onClick={() => toggle(option.id)}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`flex size-5 items-center justify-center rounded border text-xs ${
                          on
                            ? 'border-ink bg-ink text-cream dark:border-cream dark:bg-cream dark:text-ink'
                            : 'border-border-button-default'
                        }`}
                        aria-hidden="true"
                      >
                        {on ? '✓' : ''}
                      </span>
                      {option.name}
                    </span>
                    {option.price_delta_sen !== 0 ? (
                      <span className="text-sm text-text-secondary">
                        {option.price_delta_sen > 0 ? '+' : ''}
                        {formatSen(option.price_delta_sen)}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex items-baseline justify-between text-base font-semibold">
          <span>{t('addons.each')}</span>
          <span className="money">{formatSen(unitPrice)}</span>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" cta="cancel" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="button" cta="add" onClick={() => onConfirm(picked)}>
          {t('addons.add')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
