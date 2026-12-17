/**
 * Every page is its own chunk. The router makes its lazy components from this
 * map, and RootShell calls `preloadRoute` for the first screen, so the splash
 * can wait for that chunk. Without it the splash closed first and the page
 * fallback pulsed a second time.
 */
export const chunks = {
  landing: () => import('@/routes/public/LandingPage'),
  login: () => import('@/routes/public/LoginPage'),
  signup: () => import('@/routes/public/SignupPage'),
  resetPassword: () => import('@/routes/public/ResetPasswordPage'),
  setup: () => import('@/routes/app/SetupPage'),
  pos: () => import('@/routes/app/PosPage'),
  kitchen: () => import('@/routes/app/KitchenPage'),
  orders: () => import('@/routes/app/OrdersPage'),
  reservations: () => import('@/routes/app/ReservationsPage'),
  coupons: () => import('@/routes/app/CouponsPage'),
  menu: () => import('@/routes/app/MenuPage'),
  tables: () => import('@/routes/app/TablesPage'),
  audit: () => import('@/routes/app/AuditPage'),
  sales: () => import('@/routes/app/SalesPage'),
  shifts: () => import('@/routes/app/ShiftsPage'),
  inventory: () => import('@/routes/app/InventoryPage'),
  account: () => import('@/routes/AccountPage'),
  settings: () => import('@/routes/app/SettingsPage'),
  admin: () => import('@/routes/admin/AdminPage'),
  notFound: () => import('@/routes/NotFoundPage'),
  tableOrder: () => import('@/routes/customer/TableOrderPage'),
  preorder: () => import('@/routes/customer/PreorderPage'),
  orderStatus: () => import('@/routes/customer/OrderStatusPage'),
};

const byPath: Array<[RegExp, () => Promise<unknown>]> = [
  [/^\/$/, chunks.landing],
  [/^\/login\/?$/, chunks.login],
  [/^\/signup\/?$/, chunks.signup],
  [/^\/reset-password\/?$/, chunks.resetPassword],
  [/^\/app\/?$/, chunks.pos],
  [/^\/app\/setup/, chunks.setup],
  [/^\/app\/pos/, chunks.pos],
  [/^\/app\/kitchen/, chunks.kitchen],
  [/^\/app\/orders/, chunks.orders],
  [/^\/app\/reservations/, chunks.reservations],
  [/^\/app\/coupons/, chunks.coupons],
  [/^\/app\/menu/, chunks.menu],
  [/^\/app\/tables/, chunks.tables],
  [/^\/app\/audit/, chunks.audit],
  [/^\/app\/sales/, chunks.sales],
  [/^\/app\/shifts/, chunks.shifts],
  [/^\/app\/inventory/, chunks.inventory],
  [/^\/app\/plans/, chunks.account],
  [/^\/app\/account/, chunks.account],
  [/^\/account/, chunks.account],
  [/^\/app\/settings/, chunks.settings],
  [/^\/admin/, chunks.admin],
  [/^\/t\//, chunks.tableOrder],
  [/^\/p\//, chunks.preorder],
  [/^\/o\//, chunks.orderStatus],
];

/** Fetches the chunk for a path. Any failure is left to the Suspense fallback. */
export function preloadRoute(pathname: string): Promise<unknown> {
  const hit = byPath.find(([pattern]) => pattern.test(pathname));
  return hit ? hit[1]() : Promise.resolve();
}

const appChunks = [
  chunks.pos,
  chunks.kitchen,
  chunks.orders,
  chunks.reservations,
  chunks.coupons,
  chunks.sales,
  chunks.shifts,
  chunks.inventory,
  chunks.menu,
  chunks.tables,
  chunks.audit,
  chunks.account,
  chunks.settings,
];

let prefetchStarted = false;

/**
 * Fetches the other app screens while the browser is idle, so the first tap on
 * a nav link paints at once instead of showing the page loader again.
 */
export function prefetchAppChunks(): void {
  if (prefetchStarted) return;
  prefetchStarted = true;

  const start = () => {
    for (const load of appChunks) void load().catch(() => undefined);
  };

  const idle = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  };

  if (idle.requestIdleCallback) idle.requestIdleCallback(start, { timeout: 2_000 });
  else window.setTimeout(start, 500);
}
