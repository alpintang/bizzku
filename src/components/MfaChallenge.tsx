import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { PinInput } from '@/components/ui/PinInput';
import { ThemeToggle } from '@/lib/theme-provider';
import { Wordmark } from '@/components/Brand';

/**
 * The second step at sign-in. It shows when the account has two-step sign-in
 * on and this session is still at the password level (aal1). The code raises
 * the session to aal2, which the database asks for.
 */
export function MfaChallenge({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const factors = await supabase.auth.mfa.listFactors();
      if (factors.error) throw new Error(factors.error.message);
      const factor = factors.data.totp.find((item) => item.status === 'verified');
      if (!factor) throw new Error(t('auth.mfaNotFound'));

      const challenge = await supabase.auth.mfa.challenge({ factorId: factor.id });
      if (challenge.error) throw new Error(challenge.error.message);

      const result = await supabase.auth.mfa.verify({
        factorId: factor.id,
        challengeId: challenge.data.id,
        code: code.trim(),
      });
      if (result.error) throw new Error(result.error.message);

      await supabase.auth.refreshSession();
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('auth.mfaFailed'));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-paper dark:bg-night">
      <header className="flex items-center gap-3 bg-brand px-4 py-3 text-cream">
        <Link to="/" aria-label={t('app.name')}>
          <Wordmark tone="yellow" className="h-7 w-auto" />
        </Link>
        <div className="ms-auto">
          <ThemeToggle />
        </div>
      </header>

      <main className="flex flex-1 items-start justify-center px-4 py-10">
        <form
          className="card-lift flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-line bg-cream/60 p-6 text-center dark:border-night-line dark:bg-night-soft"
          onSubmit={(event) => {
            event.preventDefault();
            void verify();
          }}
        >
          <h1 className="text-lg font-semibold">{t('auth.mfaTitle')}</h1>
          <p className="text-sm text-ink-soft dark:text-cream/90">{t('auth.mfaBody')}</p>

          <PinInput
            label={t('auth.mfaCode')}
            value={code}
            onChange={setCode}
            autoFocus
            invalid={Boolean(error)}
            disabled={busy}
            onEnter={() => void verify()}
          />
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Button type="submit" loading={busy} cta="enter" disabled={code.length !== 6}>
            {t('auth.mfaVerify')}
          </Button>
          <button
            type="button"
            className="cta cta-enter inline-flex min-h-11 items-center justify-center px-2 text-sm font-semibold text-accent"
            onClick={() => void supabase.auth.signOut()}
          >
            {t('auth.mfaSignOut')}
          </button>
        </form>
      </main>
    </div>
  );
}
