import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Wordmark } from '@/components/Brand';
import { t } from '@/lib/i18n';
import { applyTheme, readTheme } from '@/lib/theme';

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  // Sign in and sign up have no theme switch, so they always read light.
  // The saved theme comes back when the person leaves this page.
  useEffect(() => {
    const saved = readTheme();
    document.documentElement.classList.remove('dark');
    return () => applyTheme(saved);
  }, []);

  return (
    <div className="flex min-h-full bg-paper dark:bg-night md:flex-row">
      {/* The green side: the stall photo under a green wash, and one line. */}
      <aside className="band relative isolate hidden overflow-hidden p-10 md:flex md:w-[38%] md:shrink-0 md:flex-col md:justify-between">
        <div className="band-photo" aria-hidden="true" />
        <Link to="/" aria-label={t('app.name')} className="cta cta-enter relative z-10 w-fit">
          <Wordmark tone="yellow" className="h-8 w-auto" />
        </Link>
        <div className="relative z-10 flex flex-col gap-4">
          <p className="font-display text-4xl leading-[1.02]">{t('home.title')}</p>
          <p className="max-w-xs text-sm text-cream/85">{t('home.footer')}</p>
        </div>
      </aside>

      <div className="flex flex-1 flex-col">
        {/* No theme switch here: the sign in and sign up pages are a single place. */}
        <header className="flex items-center justify-between gap-3 border-b border-line px-6 py-4 dark:border-night-line md:hidden">
          <Link to="/" aria-label={t('app.name')} className="cta cta-enter w-fit">
            <Wordmark className="h-7 w-auto" />
          </Link>
        </header>

        <div className="flex flex-1 items-center justify-center px-6 py-12">
          <div className="w-full max-w-sm">
            <h1 className="text-3xl">{title}</h1>
            <p className="mt-2 text-sm text-ink-soft dark:text-cream/90">{subtitle}</p>
            <div className="mt-8 flex flex-col gap-4">{children}</div>
            {footer ? (
              <div className="mt-6 text-sm text-ink-soft dark:text-cream/90">{footer}</div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
