import { lazy } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import RootShell from '@/routes/RootShell';
import { chunks } from '@/routes/chunks';
import { RequireAuth, RequireRole } from '@/auth/RequireAuth';
import AppLayout from '@/routes/app/AppLayout';
import { ErrorFallback } from '@/components/AppErrorBoundary';

// Each route is its own chunk. A customer on /t/:token never downloads the
// cashier, kitchen, settings or admin code. The map lives in chunks.ts so the
// splash can preload the first screen.
const LandingPage = lazy(chunks.landing);
const LoginPage = lazy(chunks.login);
const SignupPage = lazy(chunks.signup);
const ResetPasswordPage = lazy(chunks.resetPassword);
const SetupPage = lazy(chunks.setup);
const PosPage = lazy(chunks.pos);
const KitchenPage = lazy(chunks.kitchen);
const OrdersPage = lazy(chunks.orders);
const ReservationsPage = lazy(chunks.reservations);
const CouponsPage = lazy(chunks.coupons);
const MenuPage = lazy(chunks.menu);
const TablesPage = lazy(chunks.tables);
const AuditPage = lazy(chunks.audit);
const SalesPage = lazy(chunks.sales);
const ShiftsPage = lazy(chunks.shifts);
const InventoryPage = lazy(chunks.inventory);
const AccountPage = lazy(chunks.account);
const SettingsPage = lazy(chunks.settings);
const AdminPage = lazy(chunks.admin);
const NotFoundPage = lazy(chunks.notFound);
const TableOrderPage = lazy(chunks.tableOrder);
const PreorderPage = lazy(chunks.preorder);
const OrderStatusPage = lazy(chunks.orderStatus);

export const router = createBrowserRouter([
  {
    element: <RootShell />,
    errorElement: <ErrorFallback />,
    children: [
      { index: true, element: <LandingPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'signup', element: <SignupPage /> },
      { path: 'reset-password', element: <ResetPasswordPage /> },
      {
        path: 'app',
        element: (
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <Navigate to="/app/pos" replace /> },
          {
            path: 'pos',
            element: (
              <RequireRole roles={['owner', 'cashier']}>
                <PosPage />
              </RequireRole>
            ),
          },
          {
            path: 'kitchen',
            element: (
              <RequireRole roles={['owner', 'cashier', 'kitchen']}>
                <KitchenPage />
              </RequireRole>
            ),
          },
          {
            path: 'orders',
            element: (
              <RequireRole roles={['owner', 'cashier']}>
                <OrdersPage />
              </RequireRole>
            ),
          },
          {
            path: 'reservations',
            element: (
              <RequireRole roles={['owner', 'cashier']}>
                <ReservationsPage />
              </RequireRole>
            ),
          },
          {
            path: 'shifts',
            element: <ShiftsPage />,
          },
          {
            path: 'inventory',
            element: (
              <RequireRole roles={['owner', 'cashier']}>
                <InventoryPage />
              </RequireRole>
            ),
          },
          {
            path: 'menu',
            element: (
              <RequireRole roles={['owner']}>
                <MenuPage />
              </RequireRole>
            ),
          },
          {
            path: 'tables',
            element: (
              <RequireRole roles={['owner']}>
                <TablesPage />
              </RequireRole>
            ),
          },
          {
            path: 'coupons',
            element: (
              <RequireRole roles={['owner']}>
                <CouponsPage />
              </RequireRole>
            ),
          },
          {
            path: 'audit',
            element: (
              <RequireRole roles={['owner']}>
                <AuditPage />
              </RequireRole>
            ),
          },
          {
            path: 'sales',
            element: <SalesPage />,
          },
          { path: 'plans', element: <Navigate to="/account#plans" replace /> },
          { path: 'account', element: <Navigate to="/account" replace /> },
          {
            path: 'settings',
            element: (
              <RequireRole roles={['owner']}>
                <SettingsPage />
              </RequireRole>
            ),
          },
        ],
      },
      {
        path: 'app/setup',
        element: (
          <RequireAuth>
            <SetupPage />
          </RequireAuth>
        ),
      },
      {
        path: 'account',
        element: (
          <RequireAuth>
            <AccountPage />
          </RequireAuth>
        ),
      },
      {
        path: 'account/business',
        element: (
          <RequireAuth>
            <AccountPage />
          </RequireAuth>
        ),
      },
      {
        path: 'account/plans',
        element: (
          <RequireAuth>
            <AccountPage />
          </RequireAuth>
        ),
      },
      { path: 't/:tableToken', element: <TableOrderPage /> },
      { path: 'p/:businessSlug', element: <PreorderPage /> },
      { path: 'o/:orderToken', element: <OrderStatusPage /> },
      { path: 'admin', element: <AdminPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
