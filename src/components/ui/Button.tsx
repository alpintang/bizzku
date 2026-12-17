import type { ButtonHTMLAttributes } from 'react';
import { Button as AstryxButton } from '@astryxdesign/core/Button';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

/** The motion fits the action: add pops, send rises, pay rings, save settles, sign in steps, cancel shakes on press. */
export type Cta = 'add' | 'send' | 'pay' | 'save' | 'enter' | 'cancel';

const VARIANT = {
  primary: 'primary',
  secondary: 'secondary',
  ghost: 'ghost',
  danger: 'destructive',
} as const;

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  loading?: boolean;
  cta?: Cta;
}

/**
 * The app button, drawn by the Astryx design system.
 * Keeps the app's names (variant, loading, cta) and the 48px touch target
 * that the cashier and kitchen screens need.
 */
export function Button({ variant = 'primary', loading, cta, children, ...rest }: Props) {
  const label = typeof children === 'string' ? children : '';
  const { className, ...native } = rest;
  const extra = className ?? '';

  return (
    <AstryxButton
      {...native}
      label={label}
      variant={VARIANT[variant]}
      isLoading={loading}
      className={`cta min-h-12 rounded-full px-5 text-base font-semibold ${cta ? `cta-${cta}` : ''} ${extra}`}
    >
      {children}
    </AstryxButton>
  );
}
