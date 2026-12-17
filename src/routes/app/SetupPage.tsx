import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthLayout } from '@/routes/public/AuthLayout';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { useAuth } from '@/auth/AuthProvider';
import { createBusiness } from '@/lib/businesses';
import { supabase } from '@/lib/supabase';
import { t } from '@/lib/i18n';

const SetupSchema = z.object({
  businessName: z.string().trim().min(2, 'Enter your business name.').max(80),
});

type Step = 'choice' | 'create' | 'join';

/** Shown once after email confirmation when the account has no business yet. */
export default function SetupPage() {
  const { business, refresh, selectBusiness } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('choice');

  if (business) return <Navigate to="/app/pos" replace />;

  return (
    <AuthLayout title={t('setup.title')} subtitle={t('setup.body')}>
      {step === 'choice' ? (
        <div className="flex flex-col gap-3">
          <Button type="button" cta="add" onClick={() => setStep('create')}>
            {t('setup.create')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setStep('join')}>
            {t('setup.join')}
          </Button>
        </div>
      ) : null}

      {step === 'create' ? (
        <CreateForm
          onBack={() => setStep('choice')}
          onDone={async () => {
            await refresh();
            void navigate('/app/pos');
          }}
        />
      ) : null}

      {step === 'join' ? (
        <JoinForm
          onBack={() => setStep('choice')}
          onJoined={async (businessId) => {
            await refresh();
            selectBusiness(businessId);
            void navigate('/app/pos');
          }}
        />
      ) : null}
    </AuthLayout>
  );
}

function CreateForm({ onBack, onDone }: { onBack: () => void; onDone: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useForm<z.infer<typeof SetupSchema>>({ resolver: zodResolver(SetupSchema) });

  const onSubmit = form.handleSubmit(async (values) => {
    setBusy(true);
    setError(null);
    try {
      await createBusiness(values.businessName);
      await onDone();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : t('business.addFailed');
      if (/28000|out of date|JWT/i.test(message)) {
        await supabase.auth.signOut();
        void navigateToLogin();
        return;
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)} noValidate>
      <Field
        label={t('business.addName')}
        placeholder={t('business.addPlaceholder')}
        autoComplete="organization"
        {...form.register('businessName')}
        error={form.formState.errors.businessName?.message}
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onBack}>
          {t('setup.back')}
        </Button>
        <Button type="submit" loading={busy} cta="add" className="flex-1">
          {t('setup.create')}
        </Button>
      </div>
    </form>
  );
}

function navigateToLogin() {
  window.location.assign('/login');
}

function JoinForm({
  onBack,
  onJoined,
}: {
  onBack: () => void;
  onJoined: (businessId: string) => Promise<void> | void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingFor, setPendingFor] = useState<string | null>(null);

  const submit = async () => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    setPendingFor(null);
    const response = await supabase.rpc('join_business_by_code', { p_code: trimmed });
    setBusy(false);
    if (response.error) {
      setError(response.error.message || t('business.joinFailed'));
      return;
    }
    const result = response.data as {
      business_id: string;
      business_name: string;
      status: 'active' | 'pending';
    } | null;
    if (!result) {
      setError(t('business.joinFailed'));
      return;
    }
    if (result.status === 'active') {
      await onJoined(result.business_id);
    } else {
      setPendingFor(result.business_name);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {pendingFor ? (
        <Alert tone="success">{`${t('business.joinPending')} (${pendingFor})`}</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Field
        label={t('business.joinCode')}
        value={code}
        maxLength={10}
        autoComplete="off"
        placeholder="ABCD2345"
        onChange={(event) => setCode(event.target.value.toUpperCase())}
      />
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onBack}>
          {t('setup.back')}
        </Button>
        <Button type="submit" loading={busy} disabled={!code.trim()} cta="enter" className="flex-1">
          {t('business.join')}
        </Button>
      </div>
    </form>
  );
}
