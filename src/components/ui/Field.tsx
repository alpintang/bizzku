import { useId, type InputHTMLAttributes } from 'react';
import { InputBase } from '@/components/base/input/input';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  error?: string;
  hint?: string;
}

/**
 * A labelled text field. The shell and its focus, hover and invalid states come
 * from BoardUI's Input, which is built on React Aria.
 */
export function Field({ label, error, hint, autoComplete = 'off', ...rest }: Props) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-ink-soft dark:text-cream/90">
        {label}
      </label>
      <InputBase
        id={id}
        autoComplete={autoComplete}
        {...rest}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        fieldClassName="min-h-12 rounded-xl border border-line bg-background-primary-default px-3"
        className="text-base"
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm font-semibold text-accent">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-soft dark:text-cream/90">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
