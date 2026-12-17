import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from './supabase';
import type { Subscription } from './db.types';

export const planKey = (userId: string) => ['subscription', userId] as const;

/** Reads the account plan. Pro follows the account, not the shop. */
export function useAccountPlan() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  return useQuery({
    queryKey: planKey(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('subscriptions')
        .select('user_id, paid_until')
        .eq('user_id', userId)
        .maybeSingle<Subscription>();
      if (error) throw new Error(error.message);
      return data;
    },
    enabled: Boolean(userId),
  });
}

/** True while the account has Pro. False while loading, signed out or on error. */
export function usePaidPlan(): boolean {
  const { data } = useAccountPlan();
  return Boolean(data?.paid_until && new Date(data.paid_until) > new Date());
}
