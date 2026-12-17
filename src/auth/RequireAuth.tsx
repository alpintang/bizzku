import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { PageLoader } from '@/routes/RootShell';
import { MfaChallenge } from '@/components/MfaChallenge';
import type { MembershipRole } from '@/lib/db.types';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, mfaRequired, refresh } = useAuth();
  const location = useLocation();

  if (loading) return <PageLoader />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // Two-step sign-in is on: no screen opens until the code is given.
  if (mfaRequired) return <MfaChallenge onDone={() => void refresh()} />;
  return <>{children}</>;
}

export function RequireRole({ roles, children }: { roles: MembershipRole[]; children: ReactNode }) {
  const { role, loading } = useAuth();
  if (loading) return <PageLoader />;
  if (!role || !roles.includes(role)) {
    // Send each role to a screen it may open, so a blocked route cannot loop.
    const fallback = role === 'kitchen' ? '/app/kitchen' : '/app/pos';
    return <Navigate to={fallback} replace />;
  }
  return <>{children}</>;
}
