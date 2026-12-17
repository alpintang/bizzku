import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';

export type LiveState = 'connecting' | 'live' | 'offline';

/**
 * One private Realtime channel per business. Every order change that the
 * database RLS allows this user to see invalidates the order queries.
 *
 * The subscribe callback runs again after a dropped connection, so a client
 * that comes back also refetches and catches up on missed orders.
 */
export function useBusinessChannel(businessId: string | null): LiveState {
  const queryClient = useQueryClient();
  const [state, setState] = useState<LiveState>(businessId ? 'connecting' : 'offline');

  useEffect(() => {
    if (!businessId) return;

    const refetch = () => {
      void queryClient.invalidateQueries({ queryKey: ['orders', businessId] });
    };

    const channel = supabase
      .channel(`business:${businessId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `business_id=eq.${businessId}` },
        refetch,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'order_items',
          filter: `business_id=eq.${businessId}`,
        },
        refetch,
      )
      .subscribe((status) => {
        // The status is a string enum. String() keeps the comparison plain.
        const name = String(status);
        if (name === 'SUBSCRIBED') {
          setState('live');
          refetch();
          return;
        }
        if (name === 'CHANNEL_ERROR' || name === 'TIMED_OUT' || name === 'CLOSED') {
          setState('offline');
          return;
        }
        setState('connecting');
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [businessId, queryClient]);

  return state;
}
