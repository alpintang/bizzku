import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import {
  adminKey,
  adminListBusinesses,
  adminListPaidPlans,
  adminPlansKey,
  adminSetBusinessStatus,
  adminSetPaidUntil,
  extendByMonths,
  isPlatformAdmin,
  type AdminBusiness,
} from '@/lib/admin';
import { supabase } from '@/lib/supabase';
import { formatKLDate } from '@/lib/klTime';
import { formatSen } from '@/lib/money';
import { t, type TranslationKey } from '@/lib/i18n';
import { Wordmark } from '@/components/Brand';
import { ThemeToggle } from '@/lib/theme-provider';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { MfaGate } from '@/components/MfaGate';
import { Skeleton, SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import { SalesLineChart } from '@/components/SalesLineChart';
import {
  combineSeries,
  exportSalesCsv,
  fetchPlatformSalesSeries,
  platformSalesKey,
  type SalesRange,
} from '@/lib/salesReport';

type SortKey = 'name' | 'owner' | 'status' | 'plan' | 'paid' | 'orders' | 'sales';

/** One column the table can sort on. */
function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  sort: { key: SortKey; dir: 'asc' | 'desc' };
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = sort.key === sortKey;
  return (
    <th
      className={'p-3 font-bold ' + (align === 'right' ? 'text-right' : 'text-left')}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={
          'inline-flex min-h-11 items-center gap-1 transition-colors hover:text-brand dark:hover:text-cream ' +
          (active ? 'text-brand dark:text-cream' : '')
        }
      >
        {label}
        <span aria-hidden="true" className="text-xs">
          {active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

/** Every business, added up: the money only. Plans have their own tab. */
function PlatformSales() {
  const [range, setRange] = useState<SalesRange>('day');

  const series = useQuery({
    queryKey: platformSalesKey(range),
    queryFn: () => fetchPlatformSalesSeries(range),
  });

  const showSkeleton = useSkeleton(series.isLoading);

  const shops = series.data ?? [];
  const points = combineSeries(shops);
  // The three top numbers follow the Day/Month/Year choice: today, this month or this year.
  const latest = points[points.length - 1] ?? { salesSen: 0, orders: 0 };
  const total = latest.salesSen;
  const orders = latest.orders;
  const average = orders > 0 ? Math.round(total / orders) : 0;
  const period = t(`sales.period.${range}` as TranslationKey);

  const stats = [
    { label: `${t('sales.total')} · ${period}`, value: formatSen(total) },
    { label: `${t('sales.orders')} · ${period}`, value: String(orders) },
    { label: `${t('sales.average')} · ${period}`, value: formatSen(average) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg">{t('admin.tabSales')}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={shops.length === 0 || series.isLoading}
            cta="enter"
            onClick={() => exportSalesCsv(shops, range)}
          >
            {t('sales.export')}
          </Button>
          <div className="flex gap-1 rounded-full border border-line p-1 dark:border-night-line">
            {(
              [
                { key: 'day', label: t('sales.byDay') },
                { key: 'month', label: t('sales.byMonth') },
                { key: 'year', label: t('sales.byYear') },
              ] as Array<{ key: SalesRange; label: string }>
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                aria-pressed={range === option.key}
                onClick={() => setRange(option.key)}
                className={
                  'cta cta-enter min-h-11 rounded-full px-4 text-sm font-semibold ' +
                  (range === option.key
                    ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                    : 'text-ink-soft hover:text-ink dark:text-cream/90 dark:hover:text-cream')
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {series.isError ? <Alert tone="error">{t('sales.failed')}</Alert> : null}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="flex flex-col gap-1 rounded-2xl border border-line bg-cream/60 p-4 dark:border-night-line dark:bg-night-soft"
          >
            <dt className="text-xs font-semibold text-ink-soft dark:text-cream/85">{stat.label}</dt>
            <dd className="money text-lg leading-tight break-words text-ink xl:text-xl dark:text-cream">
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="rounded-2xl border border-line p-4 dark:border-night-line">
        {showSkeleton || series.isLoading ? (
          <Skeleton className="h-72 w-full rounded-xl" />
        ) : shops.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-soft dark:text-cream/85">
            {t('sales.paidOnly')}
          </p>
        ) : (
          <SalesLineChart series={shops} />
        )}
      </div>

      <p className="text-xs text-ink-soft dark:text-cream/85">{t('sales.paidOnly')}</p>
    </div>
  );
}

/**
 * Paying accounts. Pro sits on the account, so one person who runs three shops
 * appears once here, not three times.
 */
function PlansPanel() {
  const plans = useQuery({ queryKey: adminPlansKey, queryFn: adminListPaidPlans });
  const showSkeleton = useSkeleton(plans.isLoading);
  const rows = plans.data ?? [];
  const paid = rows.filter((row) => row.plan === 'paid');
  const money = rows.reduce((sum, row) => sum + row.total_paid_sen, 0);

  const stats = [
    { label: t('admin.paidAccounts'), value: String(paid.length) },
    { label: t('admin.planAccountsAll'), value: String(rows.length) },
    { label: t('admin.totalPaid'), value: formatSen(money) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg">{t('admin.tabPlans')}</h2>
        <p className="text-xs text-ink-soft dark:text-cream/85">{t('admin.plansHint')}</p>
      </div>

      {plans.isError ? <Alert tone="error">{t('admin.failed')}</Alert> : null}

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="flex min-w-0 flex-col gap-1 rounded-2xl border border-line bg-cream/60 p-4 dark:border-night-line dark:bg-night-soft"
          >
            <dt className="text-xs font-semibold text-ink-soft dark:text-cream/85">{stat.label}</dt>
            <dd className="money text-lg leading-tight break-words text-ink xl:text-xl dark:text-cream">
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>

      {showSkeleton ? (
        <SkeletonRows rows={4} />
      ) : rows.length === 0 ? (
        <Alert>{t('admin.plansEmpty')}</Alert>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line dark:border-night-line">
          <table className="w-full min-w-3xl border-collapse text-sm">
            <thead>
              <tr className="bg-cream-deep dark:bg-night-soft">
                <th className="p-3 text-left font-bold">{t('admin.account')}</th>
                <th className="p-3 text-left font-bold">{t('admin.plan')}</th>
                <th className="p-3 text-left font-bold">{t('admin.paidUntil')}</th>
                <th className="p-3 text-right font-bold">{t('admin.shops')}</th>
                <th className="p-3 text-right font-bold">{t('admin.invoicesPaid')}</th>
                <th className="p-3 text-right font-bold">{t('admin.totalPaid')}</th>
                <th className="p-3 text-left font-bold">{t('admin.lastPaid')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.user_id}
                  className="border-t border-line hover:bg-cream-deep/50 dark:border-night-line dark:hover:bg-night-soft"
                >
                  <td className="p-3">
                    <div className="font-bold">{row.display_name ?? row.email ?? '-'}</div>
                    <div className="text-xs text-ink-soft dark:text-cream/85">{row.email}</div>
                  </td>
                  <td className="p-3">
                    <span
                      className={
                        'rounded-full px-2.5 py-1 text-xs font-semibold ' +
                        (row.plan === 'paid'
                          ? 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft'
                          : 'bg-cream-deep text-ink-soft dark:bg-night dark:text-cream/85')
                      }
                    >
                      {row.plan === 'paid' ? t('billing.pro') : t('plans.free')}
                    </span>
                  </td>
                  <td className="whitespace-nowrap p-3 text-ink-soft dark:text-cream/90">
                    {row.paid_until ? formatKLDate(row.paid_until) : '-'}
                  </td>
                  <td className="money p-3 text-right">{row.businesses}</td>
                  <td className="money p-3 text-right">{row.invoices_paid}</td>
                  <td className="money p-3 text-right whitespace-nowrap">
                    {formatSen(row.total_paid_sen)}
                  </td>
                  <td className="whitespace-nowrap p-3 text-ink-soft dark:text-cream/90">
                    {row.last_paid_at ? formatKLDate(row.last_paid_at) : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The business list, once the session is past both steps. */
function Console({ businesses }: { businesses: AdminBusiness[] }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'businesses' | 'sales' | 'plans'>('businesses');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({
    key: 'name',
    dir: 'asc',
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: adminKey });
    void queryClient.invalidateQueries({ queryKey: adminPlansKey });
  };

  const extend = useMutation({
    mutationFn: ({ business, months }: { business: AdminBusiness; months: number }) =>
      adminSetPaidUntil(business.business_id, extendByMonths(business.paid_until, months)),
    onSuccess: refresh,
    onError: (caught: Error) => setError(caught.message || t('admin.failed')),
  });

  const setStatus = useMutation({
    mutationFn: ({
      business,
      status,
    }: {
      business: AdminBusiness;
      status: 'active' | 'suspended';
    }) => adminSetBusinessStatus(business.business_id, status),
    onSuccess: refresh,
    onError: (caught: Error) => setError(caught.message || t('admin.failed')),
  });

  const counts = useMemo(
    () => ({
      total: businesses.length,
      active: businesses.filter((business) => business.status === 'active').length,
      suspended: businesses.filter((business) => business.status === 'suspended').length,
      orders: businesses.reduce((sum, business) => sum + business.orders_today, 0),
      sales: businesses.reduce((sum, business) => sum + business.sales_today_sen, 0),
    }),
    [businesses],
  );

  const toggleSort = (key: SortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'orders' || key === 'sales' ? 'desc' : 'asc' },
    );
  };

  const sorted = useMemo(() => {
    const value = (business: AdminBusiness): string | number => {
      switch (sort.key) {
        case 'name':
          return business.name.toLowerCase();
        case 'owner':
          return (business.owner_email ?? '').toLowerCase();
        case 'status':
          return business.status;
        case 'plan':
          return business.plan;
        case 'paid':
          return business.paid_until ? new Date(business.paid_until).getTime() : 0;
        case 'orders':
          return business.orders_today;
        case 'sales':
          return business.sales_today_sen;
      }
    };

    return [...businesses].sort((left, right) => {
      const a = value(left);
      const b = value(right);
      const order = typeof a === 'string' ? a.localeCompare(String(b)) : Number(a) - Number(b);
      return sort.dir === 'asc' ? order : -order;
    });
  }, [businesses, sort]);

  const needle = search.trim().toLowerCase();
  const shown = needle
    ? sorted.filter((business) =>
        [business.name, business.slug, business.owner_email ?? '']
          .join(' ')
          .toLowerCase()
          .includes(needle),
      )
    : sorted;

  const stats = [
    { label: t('admin.statBusinesses'), value: counts.total },
    { label: t('admin.statActive'), value: counts.active },
    { label: t('admin.statSuspended'), value: counts.suspended },
    { label: t('admin.statOrders'), value: counts.orders },
    { label: t('admin.statSales'), value: formatSen(counts.sales) },
  ];

  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="card-lift flex min-w-0 flex-col gap-1 rounded-2xl border border-line bg-cream/60 p-4 dark:border-night-line dark:bg-night-soft"
          >
            <dt className="text-xs font-semibold text-ink-soft dark:text-cream/85">{stat.label}</dt>
            <dd className="money text-lg leading-tight break-words text-ink sm:text-xl dark:text-cream">
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>

      <div
        role="tablist"
        className="flex w-fit gap-1 rounded-full border border-line p-1 dark:border-night-line"
      >
        {(
          [
            { key: 'businesses', label: t('admin.businesses') },
            { key: 'sales', label: t('admin.tabSales') },
            { key: 'plans', label: t('admin.tabPlans') },
          ] as Array<{ key: 'businesses' | 'sales' | 'plans'; label: string }>
        ).map((option) => (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={tab === option.key}
            onClick={() => setTab(option.key)}
            className={
              'cta cta-enter min-h-11 rounded-full px-4 text-sm font-semibold ' +
              (tab === option.key
                ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                : 'text-ink-soft hover:text-ink dark:text-cream/90 dark:hover:text-cream')
            }
          >
            {option.label}
          </button>
        ))}
      </div>

      {tab === 'sales' ? <PlatformSales /> : null}
      {tab === 'plans' ? <PlansPanel /> : null}

      {tab === 'businesses' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg">{t('admin.businesses')}</h2>
            <label className="flex min-w-64 flex-1 flex-col gap-1.5 sm:max-w-sm">
              <span className="text-xs font-semibold text-ink-soft dark:text-cream/85">
                {t('admin.search')}
              </span>
              <input
                className="min-h-11 w-full rounded-xl border border-border-button-default bg-background-primary-default px-3 text-sm text-text-primary placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          </div>

          {shown.length === 0 ? (
            <Alert>{t('admin.noMatch')}</Alert>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-line dark:border-night-line">
              <table className="w-full min-w-4xl border-collapse text-sm">
                <thead>
                  <tr className="bg-cream-deep dark:bg-night-soft">
                    <SortHeader
                      label={t('common.businessName')}
                      sortKey="name"
                      sort={sort}
                      onSort={toggleSort}
                    />
                    <SortHeader
                      label={t('admin.owner')}
                      sortKey="owner"
                      sort={sort}
                      onSort={toggleSort}
                    />
                    <SortHeader
                      label={t('orders.status')}
                      sortKey="status"
                      sort={sort}
                      onSort={toggleSort}
                    />
                    <SortHeader
                      label={t('admin.plan')}
                      sortKey="plan"
                      sort={sort}
                      onSort={toggleSort}
                    />
                    <SortHeader
                      label={t('admin.paidUntil')}
                      sortKey="paid"
                      sort={sort}
                      onSort={toggleSort}
                    />
                    <SortHeader
                      label={t('admin.ordersToday')}
                      sortKey="orders"
                      sort={sort}
                      onSort={toggleSort}
                      align="right"
                    />
                    <SortHeader
                      label={t('admin.salesToday')}
                      sortKey="sales"
                      sort={sort}
                      onSort={toggleSort}
                      align="right"
                    />
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((business) => {
                    const active = business.status === 'active';
                    return (
                      <tr
                        key={business.business_id}
                        className="border-t border-line transition-colors hover:bg-cream-deep/50 dark:border-night-line dark:hover:bg-night-soft"
                      >
                        <td className="p-3">
                          <div className="font-bold">{business.name}</div>
                          <div className="text-xs text-ink-soft dark:text-cream/85">
                            {business.slug}
                          </div>
                        </td>
                        <td className="p-3 text-xs text-ink-soft dark:text-cream/90">
                          {business.owner_email ?? '-'}
                        </td>
                        <td className="p-3">
                          <span
                            className={
                              'rounded-full px-2.5 py-1 text-xs font-semibold ' +
                              (active
                                ? 'bg-leaf-soft text-leaf dark:bg-leaf/25 dark:text-leaf-soft'
                                : 'bg-accent-soft text-accent-deep dark:bg-accent/20 dark:text-accent-soft')
                            }
                          >
                            {active ? t('admin.statusActive') : t('admin.statusSuspended')}
                          </span>
                        </td>
                        <td className="p-3 font-semibold whitespace-nowrap">{business.plan}</td>
                        <td className="whitespace-nowrap p-3 text-ink-soft dark:text-cream/90">
                          {business.paid_until ? formatKLDate(business.paid_until) : '-'}
                        </td>
                        <td className="p-3 text-right money">{business.orders_today}</td>
                        <td className="whitespace-nowrap p-3 text-right money">
                          {formatSen(business.sales_today_sen)}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap justify-end gap-2">
                            <button
                              type="button"
                              className="cta cta-save min-h-11 rounded-full border border-line px-3 text-xs font-semibold hover:border-ink disabled:opacity-40 dark:border-night-line dark:hover:border-cream/50"
                              disabled={extend.isPending}
                              onClick={() => extend.mutate({ business, months: 1 })}
                            >
                              {t('admin.extendMonth')}
                            </button>
                            <button
                              type="button"
                              className="cta cta-save min-h-11 rounded-full border border-line px-3 text-xs font-semibold hover:border-ink disabled:opacity-40 dark:border-night-line dark:hover:border-cream/50"
                              disabled={extend.isPending}
                              onClick={() => extend.mutate({ business, months: 12 })}
                            >
                              {t('admin.extendYear')}
                            </button>
                            <button
                              type="button"
                              className={
                                'cta min-h-11 rounded-full px-3 text-xs font-semibold disabled:opacity-40 ' +
                                (active
                                  ? 'cta-cancel border border-accent bg-accent-soft text-accent-deep hover:bg-accent hover:text-cream dark:border-accent dark:bg-accent/20 dark:text-accent-soft'
                                  : 'cta-add bg-leaf text-cream hover:bg-leaf/90')
                              }
                              disabled={setStatus.isPending}
                              onClick={() =>
                                setStatus.mutate({
                                  business,
                                  status: active ? 'suspended' : 'active',
                                })
                              }
                            >
                              {active ? t('admin.suspend') : t('admin.reactivate')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </>
  );
}

/** Email and password, the first step for staff. The code step follows. */
function StaffSignIn() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setBusy(false);
    if (signInError) {
      setError(signInError.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['platform-admin'] });
    await queryClient.invalidateQueries({ queryKey: ['assurance-level'] });
  };

  return (
    <form
      className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-line bg-cream/60 p-6 dark:border-night-line dark:bg-night-soft"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-xl">{t('admin.signInTitle')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('admin.signInBody')}</p>
      </div>
      <Field
        label={t('common.email')}
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <Field
        label={t('common.password')}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" loading={busy} cta="enter" disabled={!email.trim() || !password}>
        {t('admin.signIn')}
      </Button>
    </form>
  );
}

export default function AdminPage() {
  const { session, loading } = useAuth();
  const queryClient = useQueryClient();

  const admin = useQuery({
    queryKey: ['platform-admin'],
    queryFn: isPlatformAdmin,
    enabled: Boolean(session),
  });

  const assurance = useQuery({
    queryKey: ['assurance-level'],
    queryFn: async () => {
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      return data?.currentLevel ?? 'aal1';
    },
    enabled: Boolean(session),
  });

  const businesses = useQuery({
    queryKey: adminKey,
    queryFn: adminListBusinesses,
    enabled: admin.data === true && assurance.data === 'aal2',
  });

  const showSkeleton = useSkeleton(businesses.isLoading);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: adminKey });
    void queryClient.invalidateQueries({ queryKey: ['assurance-level'] });
    void queryClient.invalidateQueries({ queryKey: ['platform-admin'] });
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    queryClient.clear();
  };

  const email = session?.user.email ?? '';

  return (
    <div className="flex min-h-full flex-col bg-paper dark:bg-night">
      <header className="flex flex-wrap items-center gap-3 bg-brand px-6 py-4 text-cream">
        <Wordmark tone="yellow" className="h-7 w-auto" />
        <span className="text-sm font-semibold text-cream/90">{t('nav.admin')}</span>
        <div className="ml-auto flex items-center gap-3">
          {email ? <span className="hidden text-sm text-cream/85 sm:inline">{email}</span> : null}
          <ThemeToggle />
          {session ? (
            <button
              type="button"
              onClick={() => void signOut()}
              className="cta cta-enter inline-flex min-h-11 items-center px-1 text-sm font-semibold text-cream hover:text-cream/80"
            >
              {t('admin.signOut')}
            </button>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-8">
        <h1 className="text-3xl">{t('nav.admin')}</h1>

        {loading ? (
          <SkeletonRows rows={2} />
        ) : !session ? (
          <StaffSignIn />
        ) : admin.isLoading ? (
          <SkeletonRows rows={2} />
        ) : admin.data !== true ? (
          <Alert>{t('admin.notStaff')}</Alert>
        ) : assurance.data !== 'aal2' ? (
          <div className="flex flex-col items-center gap-3">
            <h2 className="text-lg">{t('admin.mfaStep')}</h2>
            <MfaGate onVerified={refresh} />
          </div>
        ) : showSkeleton || businesses.isLoading ? (
          <SkeletonRows rows={5} />
        ) : (
          <Console businesses={businesses.data ?? []} />
        )}
      </main>

      <footer className="border-t border-line px-6 py-3 text-xs text-ink-soft dark:border-night-line dark:text-cream/80">
        <Link
          to="/"
          className="font-semibold text-ink underline-offset-4 hover:underline dark:text-cream"
        >
          Bizzku
        </Link>{' '}
        - {t('nav.admin')}
      </footer>
    </div>
  );
}
