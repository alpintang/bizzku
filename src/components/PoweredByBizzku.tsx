import { Link } from 'react-router-dom';
import { Wordmark } from '@/components/Brand';

/** A quiet link back to the landing page for customer-facing screens. */
export function PoweredByBizzku() {
  return (
    <Link
      to="/"
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line bg-cream/70 px-3 text-xs font-medium text-ink-soft transition-colors hover:border-ink hover:text-ink dark:border-night-line dark:bg-night-soft dark:text-cream/85 dark:hover:border-cream/50 dark:hover:text-cream"
    >
      <span>Powered by</span>
      <Wordmark className="h-3.5 w-auto" />
    </Link>
  );
}
