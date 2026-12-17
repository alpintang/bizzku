import type { ReactNode } from 'react';

type Tone = 'info' | 'error' | 'success';

const tones: Record<Tone, string> = {
  info: 'border-line bg-cream-deep text-ink dark:text-cream dark:border-night-line dark:bg-night-soft dark:text-cream',
  error: 'border-accent/40 bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft',
  success:
    'border-leaf/40 bg-leaf-soft text-leaf dark:border-leaf/40 dark:bg-leaf/20 dark:text-leaf-soft',
};

export function Alert({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-2xl border px-4 py-3 text-sm ${tones[tone]}`}
    >
      {children}
    </div>
  );
}
