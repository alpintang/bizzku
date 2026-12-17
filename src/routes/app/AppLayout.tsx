import { useEffect, useState } from 'react';
import {
  RiArchiveLine,
  RiCalendarCheckLine,
  RiCoupon3Line,
  RiFileList3Line,
  RiFileSearchLine,
  RiFireLine,
  RiLineChartLine,
  RiBankCardLine,
  RiDeleteBinLine,
  RiImageLine,
  RiLayoutGridLine,
  RiListUnordered,
  RiLockPasswordLine,
  RiMenuLine,
  RiPaletteLine,
  RiPercentLine,
  RiQrCodeLine,
  RiRestaurantLine,
  RiStore2Line,
  RiUserAddLine,
  RiSearchLine,
  RiSettings3Line,
  RiShoppingCart2Line,
  RiTableLine,
  RiTimeLine,
} from '@remixicon/react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { ThemeToggle } from '@/lib/theme-provider';
import { useAccountPlan, usePaidPlan } from '@/lib/usePlan';
import { BusinessLogo } from '@/components/Brand';
import { BusinessSwitcher } from '@/components/application/business-switcher';
import { UI_THEMES } from '@/lib/uiSettings';
import { PinGateProvider } from '@/components/application/pin-gate';
import { AccountMenu } from '@/components/application/account-menu';
import { QuickSearch } from '@/components/application/quick-search';
import { preloadRoute } from '@/routes/chunks';
import { Skeleton, SkeletonRows, SkeletonTiles } from '@/components/ui/Skeleton';
import { t, type TranslationKey } from '@/lib/i18n';
import type { MembershipRole } from '@/lib/db.types';

const NAV_KEY = 'dapurly.nav_open';

interface NavItem {
  to: string;
  key: TranslationKey;
  roles: MembershipRole[];
  icon: typeof RiShoppingCart2Line;
  pro?: boolean;
}

interface NavGroup {
  key: TranslationKey;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    key: 'nav.group.pos',
    items: [
      {
        to: '/app/pos',
        key: 'nav.pos',
        roles: ['owner', 'cashier'],
        icon: RiShoppingCart2Line,
      },
      {
        to: '/app/kitchen',
        key: 'nav.kitchen',
        roles: ['owner', 'cashier', 'kitchen'],
        icon: RiFireLine,
      },
      { to: '/app/orders', key: 'nav.orders', roles: ['owner', 'cashier'], icon: RiFileList3Line },
    ],
  },
  {
    key: 'nav.group.staff',
    items: [
      { to: '/app/sales', key: 'nav.sales', roles: ['owner', 'cashier'], icon: RiLineChartLine },
      { to: '/app/tables', key: 'nav.tables', roles: ['owner'], icon: RiTableLine },
      { to: '/app/audit', key: 'nav.audit', roles: ['owner'], icon: RiFileSearchLine },
      {
        to: '/app/reservations',
        key: 'nav.reservations',
        roles: ['owner', 'cashier'],
        icon: RiCalendarCheckLine,
        pro: true,
      },
      {
        to: '/app/shifts',
        key: 'nav.shifts',
        roles: ['owner', 'cashier', 'kitchen'],
        icon: RiTimeLine,
        pro: true,
      },
      {
        to: '/app/inventory',
        key: 'nav.inventory',
        roles: ['owner', 'cashier'],
        icon: RiArchiveLine,
        pro: true,
      },
    ],
  },
  {
    key: 'nav.group.customization',
    items: [
      { to: '/app/menu', key: 'nav.menu', roles: ['owner'], icon: RiRestaurantLine },
      { to: '/app/coupons', key: 'nav.coupons', roles: ['owner'], icon: RiCoupon3Line },
      { to: '/app/settings', key: 'nav.settings', roles: ['owner'], icon: RiSettings3Line },
    ],
  },
];

/** True while the browser says it has a connection. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Pro follows the account, not the shop, so the badge reads the account plan. */
function PlanBadge() {
  const { data, isError } = useAccountPlan();

  if (isError) return null;

  const paid = Boolean(data?.paid_until && new Date(data.paid_until) > new Date());
  return (
    <span
      className={
        'rounded-full px-3 py-1 text-xs font-semibold ' +
        (paid ? 'bg-cream text-brand dark:bg-cream dark:text-ink' : 'bg-cream/20 text-cream')
      }
    >
      {paid ? t('app.planPaid') : t('app.planFree')}
    </span>
  );
}

export default function AppLayout() {
  const { business, role, memberships, loading, switchingBusiness } = useAuth();
  const paid = usePaidPlan();
  const online = useOnline();
  const { pathname } = useLocation();
  // The cashier keeps its own scroll columns; every other screen scrolls in main.
  const isCashier = pathname.startsWith('/app/pos');
  // The side menu can be put away; the choice stays on this device.
  const [navOpen, setNavOpen] = useState(() =>
    window.localStorage.getItem(NAV_KEY) === 'false' ? false : true,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const uiTheme = business?.ui_theme ?? 'dapurly';

  // The app theme belongs to the whole document, so portals share it too.
  useEffect(() => {
    document.documentElement.dataset.uiTheme = uiTheme;
    return () => {
      delete document.documentElement.dataset.uiTheme;
    };
  }, [uiTheme]);

  // The app shell is one screen. Lock the page so the footer never scrolls.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  if (loading) return null;
  if (!business || !role) {
    return memberships.length === 0 ? <Navigate to="/app/setup" replace /> : null;
  }

  const groups = NAV_GROUPS.map((group) => ({
    key: group.key,
    // Free items first; every Pro item sits together at the bottom.
    items: group.items
      .filter((item) => item.roles.includes(role))
      .sort((a, b) => Number(Boolean(a.pro)) - Number(Boolean(b.pro))),
  })).filter((group) => group.items.length > 0);

  const screenItems = groups.flatMap((group) =>
    group.items.map((item) => ({
      to: item.to,
      label: t(item.key),
      group: t(group.key),
      icon: item.icon,
      pro: item.pro,
    })),
  );

  // Each settings card and option opens Settings and scrolls to its card.
  const settingGroups: Array<{
    id: string;
    label: string;
    icon: typeof RiSettings3Line;
    keywords: string[];
    pro?: boolean;
  }> = [
    {
      id: 'business',
      label: t('business.rename'),
      icon: RiStore2Line,
      keywords: ['rename', 'shop', 'name'],
    },
    {
      id: 'appearance',
      label: t('settings.appearance'),
      icon: RiPaletteLine,
      keywords: ['theme', 'minimal', 'liquid glass', 'layout', 'list', 'boxes', 'colour'],
    },
    {
      id: 'invite',
      label: t('invite.title'),
      icon: RiUserAddLine,
      keywords: ['staff', 'team', 'invite', 'code'],
    },
    {
      id: 'pin',
      label: t('business.pin'),
      icon: RiLockPasswordLine,
      keywords: ['pin', 'lock', 'security'],
    },
    {
      id: 'tax',
      label: t('settings.taxes'),
      icon: RiPercentLine,
      keywords: ['sst', 'tax', 'taxes', 'turn on sst'],
    },
    {
      id: 'static-qr',
      label: t('settings.staticQr'),
      icon: RiQrCodeLine,
      keywords: ['duitnow', 'qr', 'payment'],
    },
    {
      id: 'logo',
      label: t('settings.logo'),
      icon: RiImageLine,
      keywords: ['logo', 'brand'],
      pro: true,
    },
    {
      id: 'gateway',
      label: t('gateway.title'),
      icon: RiBankCardLine,
      keywords: ['bayarcash', 'payment', 'online payment', 'keys'],
      pro: true,
    },
    {
      id: 'preorder',
      label: t('preorder.settings'),
      icon: RiCalendarCheckLine,
      keywords: ['pickup', 'pre-order', 'preorder', 'take pickup orders'],
      pro: true,
    },
    {
      id: 'danger',
      label: t('business.dangerTitle'),
      icon: RiDeleteBinLine,
      keywords: ['delete', 'danger', 'remove business'],
    },
  ];

  const optionItems: Array<{
    id: string;
    label: string;
    icon: typeof RiSettings3Line;
    keywords: string[];
    pro?: boolean;
  }> = [
    { id: 'appearance', label: `Theme: ${UI_THEMES[0]!.name}`, icon: RiPaletteLine, keywords: ['theme', 'bizzku'] },
    { id: 'appearance', label: `Theme: ${UI_THEMES[1]!.name}`, icon: RiPaletteLine, keywords: ['theme', 'minimal'] },
    { id: 'appearance', label: `Theme: ${UI_THEMES[2]!.name}`, icon: RiPaletteLine, keywords: ['theme', 'liquid glass'] },
    { id: 'appearance', label: `${t('settings.layout')}: ${t('settings.layoutList')}`, icon: RiListUnordered, keywords: ['layout', 'list'] },
    { id: 'appearance', label: `${t('settings.layout')}: ${t('settings.layoutBoxes')}`, icon: RiLayoutGridLine, keywords: ['layout', 'boxes'] },
    { id: 'tax', label: t('settings.taxEnable'), icon: RiPercentLine, keywords: ['sst', 'tax'] },
    { id: 'preorder', label: t('preorder.enable'), icon: RiCalendarCheckLine, keywords: ['pickup', 'preorder'], pro: true },
  ];

  const settingsGroup = t('nav.settings');
  const settingsItems =
    role === 'owner'
      ? [
          ...settingGroups.map((item) => ({
            to: `/app/settings?focus=${item.id}`,
            label: item.label,
            group: settingsGroup,
            icon: item.icon,
            pro: item.pro,
            keywords: item.keywords,
          })),
          ...optionItems.map((item) => ({
            to: `/app/settings?focus=${item.id}`,
            label: item.label,
            group: settingsGroup,
            icon: item.icon,
            pro: item.pro,
            keywords: item.keywords,
          })),
        ]
      : [];

  const searchItems = [...screenItems, ...settingsItems];

  const toggleNav = () => {
    const next = !navOpen;
    setNavOpen(next);
    window.localStorage.setItem(NAV_KEY, next ? 'true' : 'false');
  };

  return (
    <PinGateProvider businessId={business.id}>
      <div className="flex h-dvh w-full flex-col overflow-hidden">
        <header className="header-glass flex flex-wrap items-center gap-3 bg-brand px-4 py-3 text-cream">
          <button
            type="button"
            aria-pressed={navOpen}
            aria-label={navOpen ? t('app.hideNav') : t('app.showNav')}
            title={navOpen ? t('app.hideNav') : t('app.showNav')}
            onClick={toggleNav}
            className="cta cta-enter flex size-11 items-center justify-center rounded-full text-cream hover:bg-cream/15"
          >
            <RiMenuLine className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link to="/app/pos" aria-label={business.name} className="cta cta-enter">
            <BusinessLogo business={business} paid={paid} />
          </Link>
          <PlanBadge />
          <BusinessSwitcher />
          <div className="ms-auto" />
          <ThemeToggle />
          <AccountMenu />
        </header>

        {!online ? (
          <div role="status" className="bg-ink px-4 py-2 text-center text-sm text-cream">
            {t('app.offline')}
          </div>
        ) : null}

        {business.status === 'suspended' ? (
          <div role="alert" className="bg-accent px-4 py-2 text-center text-sm text-cream">
            This business is suspended. You can read your data but cannot add new records.
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {navOpen ? (
            <nav
              aria-label={t('app.menu')}
              className="flex shrink-0 gap-3 overflow-x-auto border-b border-line bg-cream-deep/60 p-2 md:w-56 md:flex-col md:gap-4 md:overflow-y-auto md:border-b-0 md:border-r dark:border-night-line dark:bg-night-soft"
            >
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="cta cta-enter flex min-h-12 shrink-0 items-center gap-2 rounded-full border border-line bg-cream px-4 text-sm font-semibold text-ink-soft hover:border-ink hover:text-ink md:w-full dark:border-night-line dark:bg-night dark:text-cream/90 dark:hover:border-cream/50 dark:hover:text-cream"
              >
                <RiSearchLine className="size-5 shrink-0" aria-hidden="true" />
                <span>{t('app.search')}</span>
              </button>
              {groups.map((group) => (
                <div key={group.key} className="flex shrink-0 flex-row gap-1 md:flex-col md:gap-1">
                  <span className="hidden px-4 pb-1 text-[11px] font-bold tracking-wide text-ink-soft uppercase md:block dark:text-cream/70">
                    {t(group.key)}
                  </span>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onPointerEnter={() => void preloadRoute(item.to)}
                        onFocus={() => void preloadRoute(item.to)}
                        className={({ isActive }) =>
                          'cta cta-enter flex min-h-12 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold ' +
                          (isActive
                            ? 'bg-ink text-cream dark:bg-cream dark:text-ink'
                            : 'text-ink-soft hover:bg-cream-deep hover:text-ink dark:text-cream/90 dark:hover:bg-night-line dark:hover:text-cream')
                        }
                      >
                        <Icon className="size-5 shrink-0" aria-hidden="true" />
                        <span>{t(item.key)}</span>
                        {item.pro ? (
                          <span className="ms-auto rounded-full bg-sun px-1.5 py-0.5 text-[10px] leading-none font-bold text-ink">
                            {t('app.planPaid')}
                          </span>
                        ) : null}
                      </NavLink>
                    );
                  })}
                </div>
              ))}
            </nav>
          ) : null}
          <main
            className={
              isCashier
                ? 'flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain p-4'
                : 'min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 md:p-6'
            }
          >
            {switchingBusiness ? (
              <div role="status" aria-busy="true" className="flex w-full max-w-5xl flex-col gap-4">
                <span className="sr-only">{t('common.loading')}</span>
                <Skeleton className="h-8 w-40" />
                <SkeletonTiles tiles={6} />
                <SkeletonRows rows={3} />
              </div>
            ) : (
              <Outlet />
            )}
          </main>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-paper px-4 py-2 text-xs text-ink-soft dark:border-night-line dark:bg-night dark:text-cream/80">
          <span>
            <Link
              to="/"
              className="font-semibold text-ink underline-offset-4 hover:underline dark:text-cream"
            >
              {t('app.name')}
            </Link>{' '}
            · {business.name}
          </span>
          <span>{t(`app.role.${role}` as TranslationKey)}</span>
        </footer>

        <QuickSearch items={searchItems} isOpen={searchOpen} onOpenChange={setSearchOpen} />
      </div>
    </PinGateProvider>
  );
}
