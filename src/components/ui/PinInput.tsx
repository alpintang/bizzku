import { useId, useRef, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from 'react';
import { t } from '@/lib/i18n';

const LENGTH = 6;

interface PinInputProps {
  /** The digits typed so far, without spaces. Always a prefix, never a gap. */
  value: string;
  onChange: (value: string) => void;
  /** Visible label above the boxes. The group is always named for screen readers. */
  label?: string;
  disabled?: boolean;
  /** Draws the boxes in the error colour. */
  invalid?: boolean;
  /**
   * Hides typed digits behind a dot. Use it when the PIN is checked, not when
   * the user sets a new PIN and must read it back.
   */
  mask?: boolean;
  autoFocus?: boolean;
  /** Runs on Enter, so the form or dialog can submit. */
  onEnter?: () => void;
}

/**
 * Six single-digit boxes for a 6-digit PIN. A digit moves the caret to the next
 * box, Backspace clears the box and steps back, the arrow keys move between
 * boxes, and a pasted code fills them from the start.
 */
export function PinInput({
  value,
  onChange,
  label,
  disabled,
  invalid,
  mask,
  autoFocus,
  onEnter,
}: PinInputProps) {
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  const groupId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const digits = value.replace(/\D/g, '').slice(0, LENGTH);

  const focus = (index: number) => {
    const box = boxes.current[Math.max(0, Math.min(LENGTH - 1, index))];
    box?.focus();
    box?.select();
  };

  /** Puts typed digits at `index`, then moves on. Keeps the value gapless. */
  const write = (index: number, text: string) => {
    const typed = text.replace(/\D/g, '');
    if (!typed) return;
    const start = Math.min(index, digits.length);
    const next = (digits.slice(0, start) + typed + digits.slice(start + typed.length)).slice(
      0,
      LENGTH,
    );
    onChange(next);
    focus(Math.min(start + typed.length, LENGTH - 1));
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onEnter?.();
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focus(index - 1);
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focus(index + 1);
      return;
    }
    if (event.key !== 'Backspace' || disabled) return;

    event.preventDefault();
    if (index < digits.length) {
      // Clear this box and pull the later digits back one place.
      onChange(digits.slice(0, index) + digits.slice(index + 1));
      focus(index);
      return;
    }
    if (digits.length > 0) {
      onChange(digits.slice(0, -1));
      focus(digits.length - 1);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    event.preventDefault();
    write(0, event.clipboardData.getData('text'));
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5">
      {label ? <span className="text-sm font-semibold text-text-secondary">{label}</span> : null}
      {/* A six-column grid keeps the boxes inside any card, phone to desktop. */}
      <div
        role="group"
        aria-label={label ?? t('business.lockTitle')}
        className="grid w-full grid-cols-6 gap-1.5 sm:gap-2"
      >
        {Array.from({ length: LENGTH }, (_, index) => (
          <input
            key={index}
            ref={(element) => {
              boxes.current[index] = element;
            }}
            value={digits[index] ?? ''}
            onChange={(event) => write(index, event.target.value)}
            onKeyDown={(event) => onKeyDown(index, event)}
            onPaste={onPaste}
            onFocus={(event) => event.target.select()}
            disabled={disabled}
            autoFocus={autoFocus && index === 0}
            type="text"
            inputMode="numeric"
            autoComplete="new-password"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            name={`dapurly-${groupId}-${index}`}
            style={mask ? ({ WebkitTextSecurity: 'disc' } as CSSProperties) : undefined}
            data-lpignore="true"
            data-1p-ignore="true"
            data-bwignore="true"
            data-protonpass-ignore="true"
            data-form-type="other"
            aria-label={`${t('business.pinDigit')} ${index + 1}`}
            aria-invalid={invalid || undefined}
            className={
              'h-12 w-full min-w-0 rounded-xl border bg-background-tertiary-default text-center text-xl font-semibold tabular-nums text-text-primary transition-colors outline-none placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 sm:h-14 sm:text-2xl ' +
              (invalid ? 'border-border-error-default' : 'border-border-button-default')
            }
          />
        ))}
      </div>
    </div>
  );
}
