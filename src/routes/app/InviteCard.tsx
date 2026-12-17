import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { SelectMenu } from '@/components/ui/SelectMenu';
import type { Membership, MembershipRole } from '@/lib/db.types';

interface InviteCode {
  id: string;
  business_id: string;
  code: string;
  role: 'cashier' | 'kitchen';
  auto_approve: boolean;
  is_active: boolean;
  created_at: string;
}

interface BusinessMember extends Membership {
  email?: string | null;
}

function makeCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

/** Invite staff by email, or share a code that joins at once or waits for approval. */
export function InviteCard({ businessId }: { businessId: string }) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const key = ['business-invites', businessId] as const;
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'cashier' | 'kitchen'>('cashier');
  const [mode, setMode] = useState<'auto' | 'approval'>('auto');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const { data } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const [members, codes] = await Promise.all([
        supabase
          .from('memberships')
          .select('*')
          .eq('business_id', businessId)
          .order('created_at')
          .returns<BusinessMember[]>(),
        supabase
          .from('business_invite_codes')
          .select('*')
          .eq('business_id', businessId)
          .eq('is_active', true)
          .order('created_at', { ascending: false })
          .returns<InviteCode[]>(),
      ]);
      if (members.error) throw new Error(members.error.message);
      if (codes.error) throw new Error(codes.error.message);
      return { members: members.data ?? [], code: (codes.data ?? [])[0] ?? null };
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const run = async (tag: string, work: () => Promise<void>, done: string | null) => {
    setBusy(tag);
    setError(null);
    setNotice(null);
    try {
      await work();
      if (done) setNotice(done);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('invite.failed'));
    } finally {
      setBusy(null);
    }
  };

  const inviteEmail = async () => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) return;
    const existing = (data?.members ?? []).find(
      (member) => member.invited_email?.toLowerCase() === trimmed,
    );
    if (existing && existing.status !== 'removed') {
      setError('That email is already on the staff list or waiting.');
      return;
    }
    await run(
      'email',
      async () => {
        if (existing) {
          // A removed person can be invited again on the same row.
          const { error: updateError } = await supabase
            .from('memberships')
            .update({ user_id: null, invited_email: trimmed, role, status: 'invited' })
            .eq('id', existing.id)
            .eq('business_id', businessId);
          if (updateError) throw new Error(updateError.message);
          return;
        }
        const { error: insertError } = await supabase.from('memberships').insert({
          business_id: businessId,
          invited_email: trimmed,
          role,
          status: 'invited',
        });
        if (insertError) throw new Error(insertError.message);
      },
      t('invite.sent'),
    );
    setEmail('');
  };

  const makeInviteCode = async () => {
    await run(
      'code',
      async () => {
        const { error: offError } = await supabase
          .from('business_invite_codes')
          .update({ is_active: false })
          .eq('business_id', businessId)
          .eq('is_active', true);
        if (offError) throw new Error(offError.message);

        const { error: insertError } = await supabase.from('business_invite_codes').insert({
          business_id: businessId,
          code: makeCode(),
          role,
          auto_approve: mode === 'auto',
        });
        if (insertError) throw new Error(insertError.message);
      },
      t('invite.codeCreated'),
    );
    setCopied(false);
  };

  const approve = (member: BusinessMember, status: 'active' | 'removed') =>
    run(
      member.id,
      async () => {
        const { error: updateError } = await supabase
          .from('memberships')
          .update({ status })
          .eq('id', member.id)
          .eq('business_id', businessId);
        if (updateError) throw new Error(updateError.message);
      },
      null,
    );

  const removeMember = (member: BusinessMember) =>
    run(
      member.id,
      async () => {
        const { error: deleteError } = await supabase
          .from('memberships')
          .delete()
          .eq('id', member.id)
          .eq('business_id', businessId);
        if (deleteError) throw new Error(deleteError.message);
      },
      null,
    );

  const members = (data?.members ?? []).filter((member) => member.status !== 'removed');
  const pending = members.filter((member) => member.status === 'pending');
  const active = members.filter((member) => member.status === 'active');
  const invited = members.filter((member) => member.status === 'invited');
  const code = data?.code ?? null;
  const selfEmail = session?.user.email ?? '';

  const copyCode = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.code);
      setCopied(true);
    } catch {
      setError(t('tables.copyFailed'));
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('invite.title')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('invite.body')}</p>
      </header>

      {notice ? <Alert tone="success">{notice}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
        <span className="text-sm font-semibold">{t('invite.email')}</span>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Field
              label={t('invite.email')}
              type="email"
              placeholder={t('invite.emailPlaceholder')}
              value={email}
              autoComplete="off"
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <SelectMenu
            label={t('invite.role')}
            className="w-36"
            value={role}
            onChange={(next) => setRole(next as 'cashier' | 'kitchen')}
            options={[
              { value: 'cashier', label: t('app.role.cashier') },
              { value: 'kitchen', label: t('app.role.kitchen') },
            ]}
          />
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'email'}
            disabled={!email.trim() || !email.includes('@')}
            cta="add"
            onClick={() => void inviteEmail()}
          >
            {t('invite.send')}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-line bg-paper p-3 dark:border-night-line dark:bg-night-soft">
        <span className="text-sm font-semibold">{t('invite.code')}</span>
        <div className="flex flex-wrap items-end gap-2">
          <SelectMenu
            label={t('invite.codeMode')}
            className="w-52"
            value={mode}
            onChange={(next) => setMode(next as 'auto' | 'approval')}
            options={[
              { value: 'auto', label: t('invite.modeAuto') },
              { value: 'approval', label: t('invite.modeApproval') },
            ]}
          />
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'code'}
            cta="add"
            onClick={() => void makeInviteCode()}
          >
            {t('invite.makeCode')}
          </Button>
        </div>
        {code ? (
          <div className="flex flex-wrap items-center gap-3">
            <code className="rounded-lg border border-line bg-cream-deep px-3 py-2 text-lg font-bold tracking-widest dark:border-night-line dark:bg-night">
              {code.code}
            </code>
            <span className="text-xs text-ink-soft dark:text-cream/80">
              {code.role === 'kitchen' ? t('app.role.kitchen') : t('app.role.cashier')} ·{' '}
              {code.auto_approve ? t('invite.modeAuto') : t('invite.modeApproval')}
            </span>
            <button
              type="button"
              className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary underline-offset-4 hover:underline dark:text-primary-soft"
              onClick={() => void copyCode()}
            >
              {copied ? t('invite.copied') : t('invite.copy')}
            </button>
          </div>
        ) : (
          <p className="text-xs text-ink-soft dark:text-cream/80">{t('invite.noCode')}</p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('invite.pending')}</h3>
        {pending.length === 0 ? (
          <p className="text-sm text-ink-soft dark:text-cream/85">{t('invite.pendingEmpty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pending.map((member) => (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2 dark:border-night-line"
              >
                <span className="flex-1 text-sm break-all">
                  {member.invited_email ?? member.user_id}
                </span>
                <span className="text-xs text-ink-soft dark:text-cream/80">
                  {roleLabel(member.role)}
                </span>
                <Button
                  type="button"
                  loading={busy === member.id}
                  cta="save"
                  onClick={() => void approve(member, 'active')}
                >
                  {t('invite.approve')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy === member.id}
                  onClick={() => void approve(member, 'removed')}
                >
                  {t('invite.remove')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t('invite.staff')}</h3>
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line dark:divide-night-line dark:border-night-line">
          {[...active, ...invited].map((member) => {
            const owner = member.role === 'owner';
            const isSelf =
              member.user_id === session?.user.id ||
              (member.invited_email?.toLowerCase() === selfEmail.toLowerCase() && !!selfEmail);
            const shownEmail =
              member.invited_email ?? (isSelf ? selfEmail : (member.user_id ?? '-'));
            return (
              <li key={member.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{shownEmail}</span>
                  <span className="text-xs text-ink-soft dark:text-cream/80">
                    {roleLabel(member.role)}
                    {member.status === 'invited' ? ` · ${t('invite.waiting')}` : ''}
                    {isSelf ? ` · ${t('business.current')}` : ''}
                  </span>
                </span>
                {!owner && (member.status === 'invited' || !isSelf) ? (
                  <button
                    type="button"
                    disabled={busy === member.id}
                    className="inline-flex min-h-11 items-center px-1 text-xs font-semibold text-accent underline-offset-4 hover:underline disabled:opacity-50 dark:text-accent-soft"
                    onClick={() => void removeMember(member)}
                  >
                    {t('invite.remove')}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </article>
  );
}

function roleLabel(role: MembershipRole): string {
  return t(`app.role.${role}` as TranslationKey);
}
