import { passwordRules } from '@/lib/password';
import { t } from '@/lib/i18n';

/**
 * Live list of the password rules, each marked as met or not met. It tells the
 * user what is still missing before they press the button.
 */
export function PasswordChecklist({ value }: { value: string }) {
  const rules = passwordRules(value);
  return (
    <ul className="flex flex-col gap-1" aria-live="polite">
      {rules.map((rule) => (
        <li
          key={rule.key}
          className={
            'text-xs font-semibold ' +
            (rule.ok ? 'text-ink dark:text-cream' : 'text-ink-soft dark:text-cream/70')
          }
        >
          <span aria-hidden="true">{rule.ok ? '✓' : '○'}</span>{' '}
          <span className="sr-only">{rule.ok ? t('auth.ruleMet') : t('auth.ruleMissing')}</span>
          {t(rule.key)}
        </li>
      ))}
    </ul>
  );
}
