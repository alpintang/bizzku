import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';
import { RiCheckLine, RiSubtractLine } from '@remixicon/react';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { ThemeToggle } from '@/lib/theme-provider';
import { BusinessLogo, Wordmark } from '@/components/Brand';
import { initials, readProfile, saveProfile, uploadAvatar } from '@/lib/account';
import { billingKey, fetchBilling, startCheckout, type PlanCode } from '@/lib/billing';
import { usePaidPlan } from '@/lib/usePlan';
import { formatKLDate } from '@/lib/klTime';
import { t } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PinInput } from '@/components/ui/PinInput';
import { Skeleton, useSkeleton } from '@/components/ui/Skeleton';
import { AccountReports } from '@/components/AccountReports';
import { AccountBusiness } from '@/components/AccountBusiness';

type AccountTab = 'account' | 'business' | 'plans';

/**
 * The account screen lives outside the app, at /account, so the cashier and the
 * kitchen can reach it too. Its own bar holds the way back to the app. The tabs
 * sit at the top centre: Account, Business and Plans.
 */
export default function AccountPage() {
  const { session, business, memberships } = useAuth();
  const user = session?.user ?? null;
  const location = useLocation();
  const paid = usePaidPlan();

  const ownerShops = useMemo(
    () =>
      memberships
        .filter((membership) => membership.status === 'active' && membership.role === 'owner')
        .map((membership) => membership.business),
    [memberships],
  );

  const tab: AccountTab = location.pathname.startsWith('/account/business')
    ? 'business'
    : location.pathname.startsWith('/account/plans') || location.hash === '#plans'
      ? 'plans'
      : 'account';

  const tabs: Array<{ id: AccountTab; to: string; label: string }> = [
    { id: 'account', to: '/account', label: t('account.menuAccount') },
    { id: 'business', to: '/account/business', label: t('account.tabBusiness') },
    ...(ownerShops.length > 0
      ? [{ id: 'plans' as const, to: '/account/plans', label: t('account.plans') }]
      : []),
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-paper dark:bg-night">
      <header className="flex flex-wrap items-center gap-3 bg-brand px-4 py-3 text-cream">
        <Link to="/app" aria-label={business?.name ?? t('app.name')} className="cta cta-enter">
          {business ? (
            <BusinessLogo business={business} paid={paid} />
          ) : (
            <Wordmark tone="yellow" className="h-7 w-auto" />
          )}
        </Link>
        <span className="text-sm font-semibold text-cream/90">{t('account.title')}</span>
        <div className="ms-auto flex items-center gap-3">
          <ThemeToggle />
          <Link
            to="/app"
            className="cta cta-enter inline-flex min-h-11 items-center rounded-full bg-cream px-4 text-sm font-bold text-brand hover:bg-white dark:text-ink"
          >
            {t('account.dashboard')}
          </Link>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-4 py-6">
        <h1 className="sr-only">{t('account.title')}</h1>
        <div
          role="tablist"
          aria-label={t('account.title')}
          className="mx-auto flex w-fit max-w-full flex-wrap justify-center gap-1 rounded-full border border-line p-1 dark:border-night-line"
        >
          {tabs.map((option) => {
            const active = tab === option.id;
            return (
              <Link
                key={option.id}
                to={option.to}
                role="tab"
                aria-selected={active}
                className={
                  'cta cta-enter inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold ' +
                  (active
                    ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                    : 'text-ink-soft hover:text-ink dark:text-cream/90 dark:hover:text-cream')
                }
              >
                {option.label}
              </Link>
            );
          })}
        </div>

        {tab === 'account' ? (
          <section className="flex flex-col gap-4">
            {user ? <ProfileCard email={user.email ?? ''} userId={user.id} /> : null}
            <SecurityCard />
          </section>
        ) : null}

        {tab === 'business' ? (
          <section className="flex flex-col gap-4">
            <AccountBusiness shops={ownerShops} paid={paid} />
            {ownerShops.length > 0 ? <AccountReports shops={ownerShops} /> : null}
          </section>
        ) : null}

        {tab === 'plans' && ownerShops.length > 0 ? (
          <PlansSection businessId={ownerShops[0]!.id} />
        ) : null}
      </main>
    </div>
  );
}

/** The picture, the name and the email on the account. */
function ProfileCard({ email, userId }: { email: string; userId: string }) {
  const { session } = useAuth();
  const profile = readProfile(session?.user ?? null);
  const [name, setName] = useState(profile.name);
  // When the saved name changes (after a save), the box follows it.
  const [shown, setShown] = useState(profile.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  if (profile.name !== shown) {
    setShown(profile.name);
    setName(profile.name);
  }

  const avatarUrl = profile.avatarUrl;

  const saveName = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveProfile({ name });
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const pickPicture = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const url = await uploadAvatar(file, userId);
      await saveProfile({ avatarUrl: url });
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.photoFailed'));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const removePicture = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveProfile({ avatarUrl: null });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.photoFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('account.profile')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('account.profileBody')}</p>
      </header>

      {saved ? <Alert tone="success">{t('account.saved')}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="flex flex-wrap items-center gap-4">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt=""
            width={72}
            height={72}
            className="h-18 w-18 rounded-full border border-line object-cover dark:border-night-line"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-18 w-18 items-center justify-center rounded-full bg-brand text-xl font-bold text-cream dark:bg-cream dark:text-ink"
          >
            {initials(name, email)}
          </span>
        )}
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => void pickPicture(event.target.files?.[0])}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            {avatarUrl ? t('account.changePhoto') : t('account.addPhoto')}
          </Button>
          {avatarUrl ? (
            <button
              type="button"
              disabled={busy}
              className="cta cta-enter inline-flex min-h-11 items-center px-1 text-sm font-semibold text-ink-soft underline-offset-4 hover:underline disabled:opacity-50 dark:text-cream/85"
              onClick={() => void removePicture()}
            >
              {t('account.removePhoto')}
            </button>
          ) : null}
        </div>
      </div>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void saveName();
        }}
      >
        <div className="min-w-56 flex-1">
          <Field
            label={t('account.name')}
            value={name}
            maxLength={60}
            autoComplete="name"
            placeholder={email}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button type="submit" loading={busy} cta="save" disabled={name.trim() === profile.name}>
          {t('common.save')}
        </Button>
      </form>
      <p className="text-xs text-ink-soft dark:text-cream/85">{email}</p>
    </article>
  );
}

/** A code from an authenticator app, turned on and off here. */
function SecurityCard() {
  const queryClient = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const factors = useQuery({
    queryKey: ['mfa-factors'],
    queryFn: async () => {
      const { data, error: listError } = await supabase.auth.mfa.listFactors();
      if (listError) throw new Error(listError.message);
      return data.totp.filter((factor) => factor.status === 'verified');
    },
  });

  const on = (factors.data ?? []).length > 0;

  const start = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Bizzku',
      });
      if (enrollError) throw new Error(enrollError.message);
      setFactorId(data.id);
      setQr(data.totp.qr_code);
      setSecret(data.totp.secret);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.mfaFailed'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!factorId || code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
        factorId,
      });
      if (challengeError) throw new Error(challengeError.message);
      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challenge.id,
        code,
      });
      if (verifyError) throw new Error(verifyError.message);
      setQr(null);
      setSecret(null);
      setFactorId(null);
      setCode('');
      setSaved(t('account.mfaOnNow'));
      await factors.refetch();
      await queryClient.invalidateQueries({ queryKey: ['assurance-level'] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.mfaFailed'));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!window.confirm(t('account.mfaOffConfirm'))) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      for (const factor of factors.data ?? []) {
        const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
        if (removeError) throw new Error(removeError.message);
      }
      setSaved(t('account.mfaOffNow'));
      await factors.refetch();
      await queryClient.invalidateQueries({ queryKey: ['assurance-level'] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.mfaFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('account.security')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('account.securityBody')}</p>
      </header>

      {saved ? <Alert tone="success">{saved}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {factors.isError ? <Alert tone="error">{t('account.mfaFailed')}</Alert> : null}
      <Alert>{on ? t('account.mfaOn') : t('account.mfaOff')}</Alert>

      {qr ? (
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="rounded-xl border border-line bg-white p-3 dark:border-night-line">
            <img src={qr} alt={t('account.mfaScan')} className="h-40 w-40" />
          </div>
          <p className="text-sm text-ink-soft dark:text-cream/90">{t('account.mfaScan')}</p>
          {secret ? (
            <p className="text-xs text-ink-soft dark:text-cream/85">
              {t('account.mfaSecret')}{' '}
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
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              type="button"
              loading={busy}
              cta="enter"
              disabled={code.length !== 6}
              onClick={() => void verify()}
            >
              {t('admin.mfaVerify')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setQr(null);
                setSecret(null);
                setFactorId(null);
                setCode('');
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : on ? (
        <div>
          <Button type="button" variant="secondary" loading={busy} onClick={() => void turnOff()}>
            {t('account.mfaTurnOff')}
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" loading={busy} cta="add" onClick={() => void start()}>
            {t('account.mfaTurnOn')}
          </Button>
        </div>
      )}
    </article>
  );
}

/** "RM 19": whole ringgit reads without cents. */
function ringgit(amountSen: number): string {
  const value = amountSen / 100;
  const text = Number.isInteger(value) ? String(value) : value.toFixed(2);
  return `RM ${text}`;
}

const HEAD_COLUMNS =
  'grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)] sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]';

/** One fact, and what each plan gives for it. */
function Row({ label, free, pro }: { label: string; free: ReactNode; pro: ReactNode }) {
  return (
    <div
      className={`grid ${HEAD_COLUMNS} items-stretch border-t border-line dark:border-night-line`}
    >
      <span className="flex items-center p-3.5 text-sm font-semibold sm:p-4 sm:text-base">
        {label}
      </span>
      <span className="flex items-center justify-center p-3.5 text-center text-sm text-ink-soft sm:p-4 sm:text-base dark:text-cream/80">
        {free}
      </span>
      <span className="flex items-center justify-center bg-cream/60 p-3.5 text-center text-sm font-bold text-brand sm:p-4 sm:text-base dark:bg-night-soft dark:text-sun">
        {pro}
      </span>
    </div>
  );
}

/** A band that names what the rows under it have in common. */
function Group({ label }: { label: string }) {
  return (
    <p className="border-t border-line bg-cream-deep px-3.5 py-2.5 text-xs font-bold dark:border-night-line dark:bg-night-soft sm:px-4 sm:text-sm">
      {label}
    </p>
  );
}

function Tick({ on }: { on: boolean }) {
  return on ? (
    <RiCheckLine className="mx-auto size-5 text-leaf dark:text-sun" aria-label={t('plans.yes')} />
  ) : (
    <RiSubtractLine
      className="mx-auto size-5 text-ink-soft/70 dark:text-cream/50"
      aria-label={t('plans.no')}
    />
  );
}

/**
 * The plan table. Pro belongs to your account, so the table reads the account
 * and covers every shop you own. The payment is your own, so no PIN is asked.
 */
function PlansSection({ businessId }: { businessId: string }) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const userId = session?.user.id ?? '';
  const [busy, setBusy] = useState<PlanCode | null>(null);
  const [period, setPeriod] = useState<PlanCode>('monthly');
  const [error, setError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const returned = params.get('payment') === 'return';

  const { data, isLoading } = useQuery({
    queryKey: billingKey(userId),
    queryFn: () => fetchBilling(userId),
    enabled: Boolean(userId),
    // After Bayarcash sends the payer back, the callback may still be landing.
    refetchInterval: returned ? 3_000 : false,
  });

  const showSkeleton = useSkeleton(isLoading);
  const plansRef = useRef<HTMLElement>(null);

  // The header menu links to #plans, so the table must come into view.
  useEffect(() => {
    if (window.location.hash === '#plans') plansRef.current?.scrollIntoView({ block: 'start' });
  }, []);

  if (!businessId) return null;

  const pay = async (code: PlanCode) => {
    setBusy(code);
    setError(null);
    try {
      const url = await startCheckout(businessId, code);
      window.location.assign(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('billing.failed'));
      setBusy(null);
      await queryClient.invalidateQueries({ queryKey: billingKey(userId) });
    }
  };

  const paid = data?.plan === 'paid';
  const monthly = data?.prices.find((price) => price.code === 'monthly');
  const yearly = data?.prices.find((price) => price.code === 'yearly');
  const monthlyPrice = monthly ? ringgit(monthly.amount_sen) : 'RM 39';
  const yearlyPrice = yearly ? ringgit(yearly.amount_sen) : 'RM 390';
  const proPrice = period === 'monthly' ? monthlyPrice : yearlyPrice;
  const freeFeatures = [
    t('plans.rowCounter'),
    t('plans.rowKitchen'),
    t('plans.rowStatus'),
    t('plans.rowCash'),
    t('plans.rowLogs'),
    `${t('plans.rowImport')}: ${t('plans.importFree')}`,
    t('plans.rowAccount'),
    `${t('plans.rowBranches')}: ${t('plans.branchesFree')}`,
  ];
  const proFeatures = [
    `${t('plans.rowBranches')}: ${t('plans.branchesPro')}`,
    t('plans.rowInventory'),
    `${t('plans.rowImport')}: ${t('plans.importPro')}`,
    t('plans.rowTable'),
    t('plans.rowOnline'),
    t('plans.rowPickup'),
    t('plans.rowReservations'),
    t('plans.rowShifts'),
    t('plans.rowBranding'),
  ];

  return (
    <section id="plans" ref={plansRef} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Heading level={2} className="text-2xl font-extrabold sm:text-3xl">
          {t('account.plans')}
        </Heading>
        <Text as="p" color="secondary">
          {t('plans.subtitle')}
        </Text>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {data?.lastInvoice?.status === 'pending' ? <Alert>{t('billing.pending')}</Alert> : null}

      {showSkeleton ? (
        <Skeleton className="h-[32rem] w-full rounded-3xl" />
      ) : (
        <>
          <div className="plans-grid grid gap-4 md:grid-cols-2">
            <Card
              padding={5}
              className="plan-card flex flex-col gap-4 rounded-3xl border border-border-button-default bg-background-primary-default"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Heading level={3} className="text-xl font-extrabold sm:text-2xl">
                  {t('plans.free')}
                </Heading>
                {!paid ? (
                  <Badge variant="neutral" label={t('plans.currentFree')} />
                ) : null}
              </div>
              <div className="flex flex-col gap-1">
                <p className="money text-4xl leading-none">RM 0</p>
                <Text as="p" color="secondary" className="text-sm">
                  {t('plans.freeNote')}
                </Text>
              </div>
              <Text as="p" color="secondary" className="text-sm">
                {t('plans.freeBody')}
              </Text>
              <ul className="flex flex-col gap-2 text-sm">
                {freeFeatures.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <RiCheckLine className="mt-0.5 size-4 shrink-0 text-leaf dark:text-sun" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </Card>

            <Card
              padding={5}
              className="plan-card flex flex-col gap-4 rounded-3xl border-2 border-brand bg-background-primary-default"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Heading level={3} className="text-xl font-extrabold sm:text-2xl">
                    {t('plans.pro')}
                  </Heading>
                  <Badge variant="yellow" label={t('plans.bestValue')} className="text-ink" />
                </div>
                {paid && data?.paidUntil ? (
                  <Badge variant="info" label={t('plans.currentPro')} />
                ) : null}
              </div>
              <div className="flex flex-col gap-1">
                <p className="money text-4xl leading-none whitespace-nowrap">
                  {proPrice}{' '}
                  <span className="text-sm font-semibold text-ink-soft dark:text-cream/80">
                    {period === 'monthly' ? t('plans.aMonth') : t('plans.perYearShort')}
                  </span>
                </p>
                <Text as="p" color="secondary" className="text-sm first-letter:uppercase">
                  {period === 'monthly'
                    ? `${t('plans.or')} ${yearlyPrice} ${t('plans.perYearShort')}, ${t('plans.save')}`
                    : t('plans.save')}
                </Text>
                {paid && data?.paidUntil ? (
                  <Text as="p" color="secondary" className="text-xs">
                    {t('plans.paidUntil')} {formatKLDate(data.paidUntil)}
                  </Text>
                ) : null}
              </div>
              <SegmentedControl
                value={period}
                onChange={(value) => setPeriod(value as PlanCode)}
                label={t('plans.currentPlan')}
                layout="fill"
                className="w-full"
              >
                <SegmentedControlItem
                  value="monthly"
                  label={t('plans.payMonthly')}
                  className="min-h-11"
                />
                <SegmentedControlItem
                  value="yearly"
                  label={t('plans.payYearly')}
                  className="min-h-11"
                />
              </SegmentedControl>
              <Button
                type="button"
                cta="pay"
                loading={busy !== null}
                disabled={busy !== null}
                onClick={() => void pay(period)}
                className="w-full"
              >
                {`${t('billing.pay')} ${proPrice}`}
              </Button>
              <Text as="p" color="secondary" className="text-sm font-semibold">
                {t('plans.proIncludes')}
              </Text>
              <ul className="flex flex-col gap-2 text-sm">
                {proFeatures.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <RiCheckLine className="mt-0.5 size-4 shrink-0 text-leaf dark:text-sun" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Card
            padding={0}
            className="overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default"
          >
            <div className="p-4 sm:p-6">
              <Heading level={3} className="text-base font-bold sm:text-lg">
                {t('plans.compare')}
              </Heading>
            </div>
            <div className={`grid ${HEAD_COLUMNS} border-t border-line dark:border-night-line`}>
              <span />
              <span className="flex items-center justify-center p-3 text-center text-xs font-bold tracking-wide uppercase text-ink-soft sm:p-4 sm:text-sm dark:text-cream/80">
                {t('plans.free')}
              </span>
              <span className="flex items-center justify-center bg-cream/60 p-3 text-center text-xs font-bold tracking-wide uppercase text-brand sm:p-4 sm:text-sm dark:bg-night-soft dark:text-sun">
                {t('plans.pro')}
              </span>
            </div>

            <Group label={t('plans.inBoth')} />
            <Row label={t('plans.rowCounter')} free={<Tick on />} pro={<Tick on />} />
            <Row label={t('plans.rowKitchen')} free={<Tick on />} pro={<Tick on />} />
            <Row label={t('plans.rowStatus')} free={<Tick on />} pro={<Tick on />} />
            <Row label={t('plans.rowCash')} free={<Tick on />} pro={<Tick on />} />
            <Row label={t('plans.rowLogs')} free={<Tick on />} pro={<Tick on />} />
            <Row label={t('plans.rowAccount')} free={<Tick on />} pro={<Tick on />} />
            <Row
              label={t('plans.rowImport')}
              free={t('plans.importFree')}
              pro={t('plans.importPro')}
            />
            <Row
              label={t('plans.rowBranches')}
              free={t('plans.branchesFree')}
              pro={t('plans.branchesPro')}
            />
            <Group label={t('plans.onlyInPro')} />
            <Row label={t('plans.rowInventory')} free={<Tick on={false} />} pro={<Tick on />} />
            <Row label={t('plans.rowTable')} free={<Tick on={false} />} pro={<Tick on />} />
            <Row label={t('plans.rowOnline')} free={<Tick on={false} />} pro={<Tick on />} />
            <Row label={t('plans.rowPickup')} free={<Tick on={false} />} pro={<Tick on />} />
            <Row label={t('plans.rowReservations')} free={<Tick on={false} />} pro={<Tick on />} />
            <Row label={t('plans.rowShifts')} free={<Tick on={false} />} pro={<Tick on />} />
            <Row label={t('plans.rowBranding')} free={<Tick on={false} />} pro={<Tick on />} />

            <p className="border-t border-line px-3.5 py-3 text-xs text-ink-soft dark:border-night-line dark:text-cream/80 sm:px-4">
              {t('pricing.noLimits')} {t('plans.gateway')}
            </p>
          </Card>
        </>
      )}
    </section>
  );
}
