import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { formatSen } from '@/lib/money';
import { formatKLDate, formatKLTime } from '@/lib/klTime';
import {
  customersKey,
  fetchBusinessCustomers,
  fetchBusinessStaff,
  staffKey,
  type CrmCustomer,
  type CrmStaff,
} from '@/lib/crm';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Skeleton, useSkeleton } from '@/components/ui/Skeleton';
import type { Business } from '@/lib/db.types';
import { ShiftsEditor } from '@/routes/app/ShiftsPage';

const ROLE_KEYS: Record<string, TranslationKey> = {
  owner: 'app.role.owner',
  cashier: 'app.role.cashier',
  kitchen: 'app.role.kitchen',
};

/**
 * The Business tab on /account. It is the CRM panel: every shop the account
 * owns, with its staff, its customers and the way into that shop.
 */
export function AccountBusiness({ shops, paid }: { shops: Business[]; paid: boolean }) {
  if (shops.length === 0) return <Alert>{t('account.reportsEmpty')}</Alert>;

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t('crm.title')}</h2>
        <p className="text-sm text-ink-soft dark:text-cream/90">{t('crm.body')}</p>
      </header>
      {shops.map((shop) => (
        <BusinessCrmCard key={shop.id} shop={shop} paid={paid} />
      ))}
    </section>
  );
}

function BusinessCrmCard({ shop, paid }: { shop: Business; paid: boolean }) {
  const { business, selectBusiness } = useAuth();
  const navigate = useNavigate();
  const [shiftsOpen, setShiftsOpen] = useState(false);
  const current = business?.id === shop.id;

  const open = () => {
    selectBusiness(shop.id);
    void navigate('/app/pos');
  };

  const showLogo = paid && Boolean(shop.logo_url);
  const height = Math.min(96, Math.max(16, shop.logo_size ?? 28));

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-line p-4 dark:border-night-line">
      <header className="flex flex-wrap items-center gap-3">
        {showLogo ? (
          <img
            src={shop.logo_url ?? undefined}
            alt={shop.name}
            style={{ height }}
            className="w-auto max-w-32 shrink-0 object-contain"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-lg font-bold text-cream dark:bg-cream dark:text-ink"
          >
            {shop.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-lg font-semibold">{shop.name}</span>
          <span className="truncate text-xs text-ink-soft dark:text-cream/85">
            /p/{shop.slug} · {t('crm.opened')} {formatKLDate(shop.created_at)}
            {current ? ` · ${t('business.current')}` : ''}
          </span>
        </span>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={open}>
            {t('crm.open')}
          </Button>
          <Link
            to="/app/settings"
            onClick={() => selectBusiness(shop.id)}
            className="cta cta-enter inline-flex min-h-12 items-center rounded-full border border-line px-5 text-base font-semibold hover:border-ink dark:border-night-line dark:hover:border-cream/60"
          >
            {t('crm.settings')}
          </Link>
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          aria-expanded={shiftsOpen}
          onClick={() => setShiftsOpen((openShifts) => !openShifts)}
        >
          {shiftsOpen ? t('crm.shiftsHide') : t('crm.shiftsEdit')}
        </Button>
      </div>

      {shiftsOpen ? (
        <div className="rounded-xl border border-line p-3 dark:border-night-line">
          <ShiftsEditor businessId={shop.id} />
        </div>
      ) : null}

      <StaffList businessId={shop.id} />
      <CustomerList businessId={shop.id} />
    </article>
  );
}

function StaffList({ businessId }: { businessId: string }) {
  const staff = useQuery({
    queryKey: staffKey(businessId),
    queryFn: () => fetchBusinessStaff(businessId),
  });
  const showSkeleton = useSkeleton(staff.isLoading);

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-bold">{t('crm.staff')}</h3>
      {staff.isError ? <Alert tone="error">{t('crm.loadFailed')}</Alert> : null}
      {showSkeleton || staff.isLoading ? (
        <Skeleton className="h-14 w-full rounded-xl" />
      ) : (staff.data ?? []).length === 0 ? (
        <p className="text-sm text-ink-soft dark:text-cream/85">{t('crm.staffEmpty')}</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {(staff.data ?? []).map((member: CrmStaff, index: number) => {
            const shown = member.name || member.email || member.user_id || '-';
            return (
              <li
                key={`${member.user_id ?? member.email ?? index}`}
                className="flex min-w-0 items-center gap-2 rounded-xl border border-line px-3 py-2 dark:border-night-line"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{shown}</span>
                  {member.name && member.email ? (
                    <span className="truncate text-xs text-ink-soft dark:text-cream/80">
                      {member.email}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs font-semibold dark:border-night-line">
                  {t(ROLE_KEYS[member.role] ?? 'app.role.cashier')}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function CustomerList({ businessId }: { businessId: string }) {
  const customers = useQuery({
    queryKey: customersKey(businessId),
    queryFn: () => fetchBusinessCustomers(businessId),
  });
  const showSkeleton = useSkeleton(customers.isLoading);

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-bold">{t('crm.customers')}</h3>
      {customers.isError ? <Alert tone="error">{t('crm.loadFailed')}</Alert> : null}
      {showSkeleton || customers.isLoading ? (
        <Skeleton className="h-20 w-full rounded-xl" />
      ) : (customers.data ?? []).length === 0 ? (
        <p className="text-sm text-ink-soft dark:text-cream/85">{t('crm.customersEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-start text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-soft dark:border-night-line dark:text-cream/85">
                <th className="py-1.5 pe-3 text-start font-semibold">{t('crm.customer')}</th>
                <th className="py-1.5 pe-3 text-start font-semibold">{t('crm.phone')}</th>
                <th className="py-1.5 pe-3 text-end font-semibold">{t('crm.orders')}</th>
                <th className="py-1.5 pe-3 text-end font-semibold">{t('crm.spent')}</th>
                <th className="py-1.5 text-start font-semibold">{t('crm.last')}</th>
              </tr>
            </thead>
            <tbody>
              {(customers.data ?? []).map((customer: CrmCustomer) => (
                <tr
                  key={customer.key}
                  className="border-b border-line last:border-b-0 dark:border-night-line"
                >
                  <td className="py-2 pe-3 font-medium">{customer.name || t('crm.none')}</td>
                  <td className="py-2 pe-3 text-ink-soft dark:text-cream/85">
                    {customer.phone || t('crm.noPhone')}
                  </td>
                  <td className="money py-2 pe-3 text-end">{customer.orders}</td>
                  <td className="money py-2 pe-3 text-end">{formatSen(customer.paidSen)}</td>
                  <td className="py-2 text-ink-soft dark:text-cream/85">
                    {formatKLDate(customer.lastAt)} · {formatKLTime(customer.lastAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
