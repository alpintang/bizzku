import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthLayout } from './AuthLayout';
import { SocialAuthButtons, SocialDivider } from './SocialAuthButtons';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { supabase } from '@/lib/supabase';
import { t } from '@/lib/i18n';
import { preloadRoute } from '@/routes/chunks';

const LoginSchema = z.object({
  email: z.email(),
  password: z.string().min(1, t('auth.passwordRequired')),
});

type LoginValues = z.infer<typeof LoginSchema>;

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(
    (location.state as { message?: string } | null)?.message ?? null,
  );
  const [busy, setBusy] = useState(false);
  const form = useForm<LoginValues>({ resolver: zodResolver(LoginSchema) });

  // Load the cashier screen while the user types, so signing in is not a wait.
  useEffect(() => {
    void preloadRoute('/app/pos');
  }, []);

  const onSubmit = form.handleSubmit(async (values) => {
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: values.email,
      password: values.password,
    });
    setBusy(false);
    if (signInError) {
      setError(
        signInError.message === 'Invalid login credentials'
          ? t('error.invalidCredentials')
          : signInError.message,
      );
      return;
    }
    void navigate('/app/pos');
  });

  return (
    <AuthLayout
      title={t('auth.loginTitle')}
      subtitle={t('auth.loginSubtitle')}
      footer={
        <Link
          className="cta cta-add font-semibold text-primary dark:text-primary-soft"
          to="/signup"
        >
          {t('auth.signupTitle')}
        </Link>
      }
    >
      <SocialAuthButtons onError={(message) => setError(message || null)} />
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
          autoComplete="current-password"
          {...form.register('password')}
          error={form.formState.errors.password?.message}
        />
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button type="submit" loading={busy} cta="enter">
          {t('auth.loginTitle')}
        </Button>
      </form>

      <Link
        className="text-sm text-primary dark:text-primary-soft font-semibold"
        to="/reset-password"
      >
        {t('auth.forgot')}
      </Link>
    </AuthLayout>
  );
}
