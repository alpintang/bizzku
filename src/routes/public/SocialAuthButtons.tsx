import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { t } from '@/lib/i18n';

/** The four-colour Google G, drawn so it stays sharp at any size. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59A14.5 14.5 0 0 1 9.77 24c0-1.6.28-3.14.76-4.59l-7.97-6.19A23.94 23.94 0 0 0 0 24c0 3.88.93 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** The Apple mark, one solid shape. */
function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path
        fill="currentColor"
        d="M16.36 12.76c.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.71-3.19-1.73-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.87-.76-1.47.02-2.83.86-3.59 2.17-1.53 2.66-.39 6.6 1.1 8.76.73 1.06 1.6 2.25 2.74 2.2 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.08 2.65-2.14.83-1.22 1.17-2.41 1.19-2.47-.03-.01-2.28-.88-2.3-3.5zM14.2 6.06c.6-.73 1.01-1.75.9-2.76-.87.04-1.93.58-2.56 1.31-.56.64-1.05 1.68-.92 2.67.97.08 1.97-.49 2.58-1.22z"
      />
    </svg>
  );
}

// Social sign-in is hidden for now. Apple needs a paid Apple Developer Program
// account, and Google is not configured in Supabase yet. Flip this to true to
// show both buttons; APPLE_ENABLED controls Apple alone.
const SOCIAL_ENABLED = false;
const APPLE_ENABLED = false;

const BUTTON_CLASS =
  'cta cta-enter inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-line bg-background-primary-default px-4 text-sm font-bold text-ink transition-colors hover:border-ink dark:border-night-line dark:bg-night-soft dark:text-cream dark:hover:border-cream/60';

/**
 * Sign-in with Google or Apple. The app sends every new account to
 * /app/pos; an account with no business lands on /app/setup, where the
 * Business Name box asks for a name.
 */
export function SocialAuthButtons({
  onError,
  disabled = false,
}: {
  onError?: (message: string) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState<'google' | 'apple' | null>(null);

  if (!SOCIAL_ENABLED) return null;

  const signInWith = async (provider: 'google' | 'apple') => {
    setBusy(provider);
    onError?.('');
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${env.VITE_APP_ORIGIN}/app/pos` },
    });
    setBusy(null);
    if (error) onError?.(error.message);
  };

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={() => void signInWith('google')}
        className={BUTTON_CLASS}
        disabled={disabled || busy !== null}
      >
        <GoogleMark />
        {t('auth.google')}
      </button>
      {APPLE_ENABLED ? (
        <button
          type="button"
          onClick={() => void signInWith('apple')}
          className={BUTTON_CLASS}
          disabled={disabled || busy !== null}
        >
          <AppleMark />
          {t('auth.apple')}
        </button>
      ) : null}
    </div>
  );
}

/** The thin line with "or" in the middle, between provider and email forms. */
export function SocialDivider() {
  if (!SOCIAL_ENABLED) return null;
  return (
    <div className="flex items-center gap-3 text-xs font-semibold text-ink-soft dark:text-cream/80">
      <span className="h-px flex-1 bg-line dark:bg-night-line" />
      {t('auth.or')}
      <span className="h-px flex-1 bg-line dark:bg-night-line" />
    </div>
  );
}
