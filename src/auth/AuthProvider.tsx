import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { Business, Membership, MembershipRole } from '@/lib/db.types';

export interface MembershipWithBusiness extends Membership {
  business: Business;
}

interface AuthContextValue {
  session: Session | null;
  loading: boolean;
  /** True when the account has two-step sign-in on and this session is at aal1. */
  mfaRequired: boolean;
  memberships: MembershipWithBusiness[];
  business: Business | null;
  role: MembershipRole | null;
  selectBusiness: (businessId: string) => void;
  /** True for one second after the active business changes. */
  switchingBusiness: boolean;
  refresh: () => Promise<void>;
}

const BUSINESS_KEY = 'dapurly.business_id';

const AuthContext = createContext<AuthContextValue | null>(null);

async function loadMemberships(userId: string): Promise<MembershipWithBusiness[]> {
  const { data, error } = await supabase
    .from('memberships')
    .select(
      '*, businesses(id, name, slug, logo_url, logo_size, status, ui_theme, category_layout, tax_enabled, static_qr_url, created_at)',
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .returns<Array<Membership & { businesses: Business | null }>>();

  if (error) throw new Error(error.message);

  return (data ?? [])
    .filter((row): row is Membership & { businesses: Business } => row.businesses !== null)
    .map((row) => {
      const { businesses, ...membership } = row;
      return { ...membership, business: businesses };
    })
    .sort((a, b) => a.business.name.localeCompare(b.business.name));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<MembershipWithBusiness[]>([]);
  const [businessId, setBusinessId] = useState<string | null>(() =>
    localStorage.getItem(BUSINESS_KEY),
  );
  const [loading, setLoading] = useState(true);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [switchingBusiness, setSwitchingBusiness] = useState(false);
  const switchTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (switchTimer.current) window.clearTimeout(switchTimer.current);
    },
    [],
  );

  // A session with a verified authenticator stays at aal1 until a code is given.
  const readAssurance = useCallback(async () => {
    try {
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      return Boolean(data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2');
    } catch {
      return false;
    }
  }, []);

  const refresh = useCallback(async () => {
    const {
      data: { session: current },
    } = await supabase.auth.getSession();
    setSession(current);
    if (!current) {
      setMemberships([]);
      setMfaRequired(false);
      setLoading(false);
      return;
    }

    setMfaRequired(await readAssurance());

    try {
      // Links any invite rows that match this account, then reads the result.
      await supabase.rpc('claim_pending_memberships');
      setMemberships(await loadMemberships(current.user.id));
    } catch {
      setMemberships([]);
    } finally {
      setLoading(false);
    }
  }, [readAssurance]);

  useEffect(() => {
    // onAuthStateChange emits INITIAL_SESSION right after subscribing, so the
    // first load arrives through the same path as later changes.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, currentSession) => {
      if (event === 'SIGNED_OUT' || !currentSession) {
        setMemberships([]);
        setSession(null);
        setMfaRequired(false);
        setLoading(false);
        return;
      }
      setSession(currentSession);
      void refresh();
    });
    return () => subscription.unsubscribe();
  }, [refresh]);

  const selectBusiness = useCallback((id: string) => {
    const previous = localStorage.getItem(BUSINESS_KEY);
    localStorage.setItem(BUSINESS_KEY, id);
    setBusinessId(id);
    // A branch switch shows the skeleton for one second, so the change reads
    // as a fresh load instead of a jump.
    if (previous && previous !== id) {
      setSwitchingBusiness(true);
      if (switchTimer.current) window.clearTimeout(switchTimer.current);
      switchTimer.current = window.setTimeout(() => setSwitchingBusiness(false), 1000);
    }
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const active = memberships.find((m) => m.business.id === businessId) ?? memberships[0] ?? null;
    return {
      session,
      loading,
      mfaRequired,
      memberships,
      business: active?.business ?? null,
      role: active?.role ?? null,
      selectBusiness,
      switchingBusiness,
      refresh,
    };
  }, [
    session,
    loading,
    mfaRequired,
    memberships,
    businessId,
    selectBusiness,
    switchingBusiness,
    refresh,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
