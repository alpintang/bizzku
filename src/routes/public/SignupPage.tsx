import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthLayout } from './AuthLayout';
import { SocialAuthButtons, SocialDivider } from './SocialAuthButtons';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PasswordChecklist } from '@/components/ui/PasswordChecklist';
import { passwordSchema } from '@/lib/password';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { t } from '@/lib/i18n';

const SignupSchema = z.object({
  email: z.email(),
  password: passwordSchema,
});

type SignupValues = z.infer<typeof SignupSchema>;

export default function SignupPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [verifySent, setVerifySent] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useForm<SignupValues>({ resolver: zodResolver(SignupSchema) });
  const password = useWatch({ control: form.control, name: 'password' }) ?? '';

  const onSubmit = form.handleSubmit(async (values) => {
    setBusy(true);
    setError(null);
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: values.email,
      password: values.password,
      options: {
        // A business is created or joined on the setup page after sign-in.
        emailRedirectTo: `${env.VITE_APP_ORIGIN}/login`,
      },
    });
    setBusy(false);

    if (signUpError) {
      setError(signUpError.message);
      return;
    }
    if (!data.session) {
      setVerifySent(true);
      return;
    }
    void navigate('/app/setup');
  });

  return (
    <AuthLayout
      title={t('auth.signupTitle')}
      subtitle={t('auth.signupSubtitle')}
      footer={
        <Link
          className="cta cta-enter block text-center font-semibold text-primary dark:text-cream"
          to="/login"
        >
          {t('auth.haveBusiness')}
        </Link>
      }
    >
      {verifySent ? <Alert tone="success">{t('auth.verifyEmail')}</Alert> : null}

      <SocialAuthButtons onError={(message) => setError(message || null)} disabled={busy} />
      <SocialDivider />

      <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)} noValidate>
        <Field
          label={t('common.email')}
          type="email"
          autoComplete="email"
          {...form.register('email')}
          error={form.formState.errors.email?.message}
        />
        <Field
          label={t('common.password')}
          type="password"
          autoComplete="new-password"
          {...form.register('password')}
          error={form.formState.errors.password?.message}
        />
        <PasswordChecklist value={password} />
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button
          type="submit"
          loading={busy}
          cta="add"
          className="dark:bg-cream dark:text-ink dark:hover:bg-cream-deep"
        >
          {t('auth.signupTitle')}
        </Button>
      </form>
    </AuthLayout>
  );
}
