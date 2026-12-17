import { Link } from 'react-router-dom';
import { t } from '@/lib/i18n';

export default function NotFoundPage() {
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-2xl font-semibold">404</h1>
      <p className="text-sm text-ink-soft dark:text-cream/90">This page does not exist.</p>
      <Link className="min-h-12 rounded-xl bg-accent px-5 py-3 font-medium text-cream" to="/">
        {t('app.name')}
      </Link>
    </div>
  );
}
