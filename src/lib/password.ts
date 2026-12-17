import { z } from 'zod';
import { t, type TranslationKey } from '@/lib/i18n';

// One rule set for the browser and for Supabase Auth. The hosted project uses
// the same numbers, so a password that passes here also passes on the server.
export const PASSWORD_MIN_LENGTH = 10;
// Supabase hashes with bcrypt, which reads at most 72 bytes.
export const PASSWORD_MAX_LENGTH = 72;

export interface PasswordRule {
  key: TranslationKey;
  ok: boolean;
}

export function passwordRules(value: string): PasswordRule[] {
  return [
    { key: 'auth.ruleLength', ok: value.length >= PASSWORD_MIN_LENGTH },
    { key: 'auth.ruleUpper', ok: /[A-Z]/.test(value) },
    { key: 'auth.ruleLower', ok: /[a-z]/.test(value) },
    { key: 'auth.ruleNumber', ok: /[0-9]/.test(value) },
  ];
}

/**
 * A password that meets every rule. The first failed rule becomes the message,
 * so the form shows one clear sentence instead of a list of errors.
 */
export const passwordSchema = z
  .string()
  .max(PASSWORD_MAX_LENGTH, t('auth.ruleMax'))
  .superRefine((value, ctx) => {
    const failed = passwordRules(value).find((rule) => !rule.ok);
    if (failed) {
      ctx.addIssue({ code: 'custom', message: t(failed.key) });
    }
  });
