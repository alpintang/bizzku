import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { t } from '@/lib/i18n';

/** What the app shows when a screen fails, so the page never goes blank. */
export function ErrorFallback() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-cream px-6 text-center dark:bg-night">
      <h1 className="text-xl font-semibold text-ink dark:text-cream">{t('error.generic')}</h1>
      <p className="max-w-sm text-sm text-ink-soft dark:text-cream/85">{t('error.crashed')}</p>
      <Button type="button" cta="enter" onClick={() => window.location.reload()}>
        {t('error.reload')}
      </Button>
    </main>
  );
}

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

/** Catches render errors in any screen and shows a reload message instead. */
export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App render failed', error, info);
  }

  override render() {
    if (this.state.failed) return <ErrorFallback />;
    return this.props.children;
  }
}
