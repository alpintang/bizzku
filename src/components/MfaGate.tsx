import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { PinInput } from '@/components/ui/PinInput';

/**
 * Second factor for platform admins. The database checks `aal2` in the token,
 * so this screen must raise the session to that level before admin calls work.
 */
export function MfaGate({ onVerified }: { onVerified: () => void }) {
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { data, error: listError } = await supabase.auth.mfa.listFactors();
      if (!alive) return;
      if (listError) {
        setError(listError.message);
        return;
      }

      const verified = data.totp.find((factor) => factor.status === 'verified');
      if (verified) {
        setFactorId(verified.id);
        return;
      }

      const { data: enrolled, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Bizzku admin',
      });
      if (!alive) return;
      if (enrollError) {
        setError(enrollError.message);
        return;
      }
      setFactorId(enrolled.id);
      setQr(enrolled.totp.qr_code);
      setSecret(enrolled.totp.secret);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const verify = async () => {
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error) {
      setError(challenge.error.message);
      setBusy(false);
      return;
    }
    const result = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code: code.trim(),
    });
    setBusy(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    await supabase.auth.refreshSession();
    onVerified();
  };

  return (
    <article className="card-lift mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-line bg-cream/60 p-6 text-center dark:border-night-line dark:bg-night-soft">
      <h2 className="text-lg font-semibold">{t('admin.mfaTitle')}</h2>
      <p className="text-sm text-ink-soft dark:text-cream/90">{t('admin.mfaBody')}</p>

      {qr ? (
        <div className="rounded-xl border border-line bg-white p-3">
          <img src={qr} alt="Authenticator QR code" className="h-40 w-40" />
        </div>
      ) : null}
      {secret ? (
        <p className="text-xs text-ink-soft dark:text-cream/85">
          {t('admin.mfaSecret')}{' '}
          <code className="break-all rounded bg-cream-deep px-1.5 py-0.5 font-mono text-ink dark:bg-night dark:text-cream">
            {secret}
          </code>
        </p>
      ) : null}

      <PinInput
        label={t('admin.mfaCode')}
        value={code}
        onChange={setCode}
        autoFocus
        invalid={Boolean(error)}
        disabled={busy}
        onEnter={() => void verify()}
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        type="button"
        loading={busy}
        cta="enter"
        disabled={code.length !== 6}
        onClick={() => void verify()}
      >
        {t('admin.mfaVerify')}
      </Button>
    </article>
  );
}
