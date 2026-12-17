import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthLayout } from './AuthLayout';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PasswordChecklist } from '@/components/ui/PasswordChecklist';
import { passwordSchema } from '@/lib/password';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { useAuth } from '@/auth/AuthProvider';
import { t } from '@/lib/i18n';

const EmailSchema = z.object({ email: z.email() });
const PasswordSchema = z.object({
  password: passwordSchema,
});

export default function ResetPasswordPage() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const emailForm = useForm<z.infer<typeof EmailSchema>>({ resolver: zodResolver(EmailSchema) });
  const passwordForm = useForm<z.infer<typeof PasswordSchema>>({
    resolver: zodResolver(PasswordSchema),
  });
  const newPassword = useWatch({ control: passwordForm.control, name: 'password' }) ?? '';

  const requestLink = emailForm.handleSubmit(async ({ email }) => {
    setError(null);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${env.VITE_APP_ORIGIN}/reset-password`,
    });
    if (resetError) {
      setError(resetError.message);
      return;
    }
    setSent(true);
  });

  const savePassword = passwordForm.handleSubmit(async ({ password }) => {
    setError(null);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError(updateError.message);
      return;
    }
    void navigate('/app/pos');
  });

  if (loading) {
    return (
      <AuthLayout title={t('auth.resetTitle')} subtitle={t('common.loading')}>
        <div />
      </AuthLayout>
    );
  }

  if (session) {
    return (
      <AuthLayout title={t('auth.resetTitle')} subtitle={t('auth.resetSubtitle')}>
        <form className="flex flex-col gap-4" onSubmit={(event) => void savePassword(event)}>
          <Field
            label={t('common.password')}
            type="password"
            autoComplete="new-password"
            {...passwordForm.register('password')}
            error={passwordForm.formState.errors.password?.message}
          />
          <PasswordChecklist value={newPassword} />
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Button type="submit" cta="save">
            {t('common.save')}
          </Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('auth.resetTitle')}
      subtitle={t('auth.resetSubtitle')}
      footer={
        <Link className="text-primary dark:text-primary-soft font-semibold" to="/login">
          {t('auth.loginTitle')}
        </Link>
      }
    >
      {sent ? <Alert tone="success">{t('auth.resetSent')}</Alert> : null}
      <form className="flex flex-col gap-4" onSubmit={(event) => void requestLink(event)}>
        <Field
          label={t('common.email')}
          type="email"
          autoComplete="email"
          {...emailForm.register('email')}
          error={emailForm.formState.errors.email?.message}
        />
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button type="submit" cta="enter">
          {t('auth.sendReset')}
        </Button>
      </form>
    </AuthLayout>
  );
}
