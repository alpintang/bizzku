import {
  Button as AriaButton,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
} from 'react-aria-components';
import { RiCheckLine } from '@remixicon/react';
import {
  MENU_ITEM,
  MENU_ITEM_COMPACT,
  MENU_ITEM_INTERACTIVE,
  MENU_POPOVER_COMPACT,
  MENU_POPOVER_SURFACE,
} from '@/components/base/dropdown/menu-styles';
import { ChevronDownSmall } from '@/components/foundations/icons/chevrons';
import { cx } from '@/utils/cx';

export interface SelectMenuOption {
  value: string;
  label: string;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: SelectMenuOption[];
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
}

/**
 * The same custom dropdown as the business switcher. Used on every screen so
 * no native select boxes appear inside the app.
 */
export function SelectMenu({
  value,
  onChange,
  options,
  label,
  ariaLabel,
  placeholder,
  disabled,
  className,
  triggerClassName,
  menuClassName,
}: Props) {
  const selected = options.find((option) => option.value === value);
  const name = ariaLabel ?? label ?? '';

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      {label ? (
        <span className="text-sm font-semibold text-text-secondary">{label}</span>
      ) : null}
      <MenuTrigger>
        <AriaButton
          aria-label={name || undefined}
          isDisabled={disabled}
          className={cx(
            'cta cta-enter inline-flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-full border border-border-button-default bg-background-primary-default px-4 text-start text-sm font-semibold text-text-primary outline-none hover:border-border-button-hover hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-not-allowed disabled:opacity-50',
            triggerClassName,
          )}
        >
          <span className={cx('truncate', !selected && 'text-text-placeholder')}>
            {selected?.label ?? placeholder ?? name}
          </span>
          <ChevronDownSmall className="size-4 shrink-0 text-text-secondary" />
        </AriaButton>
        <Popover
          placement="bottom start"
          offset={6}
          className={cx(
            MENU_POPOVER_SURFACE,
            MENU_POPOVER_COMPACT,
            'w-max max-w-[min(20rem,calc(100vw-2rem))] min-w-(--trigger-width)',
            menuClassName,
          )}
        >
          <Menu
            className="flex max-h-72 w-full flex-col gap-1 overflow-y-auto outline-none"
            aria-label={name || undefined}
          >
            {options.map((option) => (
              <MenuItem
                key={option.value}
                id={option.value}
                textValue={option.label}
                className={cx(MENU_ITEM, MENU_ITEM_COMPACT, MENU_ITEM_INTERACTIVE)}
                onAction={() => {
                  if (option.value !== value) onChange(option.value);
                }}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate text-body-medium text-text-primary">
                    {option.label}
                  </span>
                  {option.value === value ? (
                    <RiCheckLine className="ml-auto size-4 shrink-0 text-text-primary" />
                  ) : null}
                </span>
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      </MenuTrigger>
    </div>
  );
}
