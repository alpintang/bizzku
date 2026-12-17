import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router-dom';
import { RiSearchLine } from '@remixicon/react';
import { Modal, ModalBody } from '@/components/base/modal/modal';
import { preloadRoute } from '@/routes/chunks';
import { t } from '@/lib/i18n';
import { cx } from '@/utils/cx';

type IconComponent = ComponentType<{
  className?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

export interface QuickSearchItem {
  to: string;
  label: string;
  group: string;
  icon: IconComponent;
  pro?: boolean;
  keywords?: string[];
}

interface QuickSearchProps {
  items: QuickSearchItem[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Spotlight-style search over the app screens, settings and options. */
export function QuickSearch({ items, isOpen, onOpenChange }: QuickSearchProps) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.label} ${item.group} ${(item.keywords ?? []).join(' ')}`
        .toLowerCase()
        .includes(needle),
    );
  }, [items, query]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    const option = document.getElementById(`quick-search-option-${active}`);
    option?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const close = (open: boolean) => {
    if (!open) {
      setQuery('');
      setActive(0);
    }
    onOpenChange(open);
  };

  const go = (item: QuickSearchItem) => {
    close(false);
    void navigate(item.to);
  };

  return (
    <Modal isOpen={isOpen} onOpenChange={close} size="md" aria-label={t('app.searchTitle')}>
      <div className="px-4">
        <div className="flex items-center gap-2.5 rounded-xl border border-border-button-default bg-background-tertiary-default px-3 focus-within:border-border-focus-ring">
          <RiSearchLine
            className="size-5 shrink-0 text-foreground-icon-secondary"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            placeholder={t('app.searchPlaceholder')}
            aria-label={t('app.searchPlaceholder')}
            role="combobox"
            aria-expanded="true"
            aria-controls="quick-search-results"
            aria-activedescendant={results[active] ? `quick-search-option-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="min-h-12 w-full bg-transparent text-base text-text-primary outline-none placeholder:text-text-placeholder"
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((index) => Math.min(index + 1, Math.max(0, results.length - 1)));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((index) => Math.max(0, index - 1));
              } else if (event.key === 'Enter') {
                const target = results[active];
                if (target) {
                  event.preventDefault();
                  go(target);
                }
              }
            }}
          />
          <kbd className="hidden shrink-0 rounded-md border border-separator-border px-1.5 py-0.5 text-[10px] font-semibold text-text-tertiary sm:inline">
            Esc
          </kbd>
        </div>
      </div>

      <ModalBody className="max-h-[min(55vh,22rem)] p-2">
        {results.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-text-tertiary">{t('app.searchEmpty')}</p>
        ) : (
          <div id="quick-search-results" role="listbox" aria-label={t('app.searchTitle')}>
            {results.map((item, index) => {
              const Icon = item.icon;
              const selected = index === active;
              return (
                <button
                  key={item.to}
                  id={`quick-search-option-${index}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onPointerEnter={() => {
                    setActive(index);
                    void preloadRoute(item.to);
                  }}
                  onMouseMove={() => {
                    if (!selected) setActive(index);
                  }}
                  onClick={() => go(item)}
                  className={cx(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                    selected
                      ? 'bg-background-secondary-default text-text-primary'
                      : 'text-text-secondary',
                  )}
                >
                  <Icon
                    className={cx(
                      'size-5 shrink-0',
                      selected ? 'text-text-primary' : 'text-foreground-icon-secondary',
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-text-primary">
                      {item.label}
                    </span>
                    <span className="block text-xs text-text-tertiary">{item.group}</span>
                  </span>
                  {item.pro ? (
                    <span className="rounded-full bg-sun px-1.5 py-0.5 text-[10px] leading-none font-bold text-ink">
                      {t('app.planPaid')}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </ModalBody>
    </Modal>
  );
}
