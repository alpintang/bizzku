import { createClient } from '@supabase/supabase-js';
import { env } from './env';

/**
 * Browser client. Only the publishable key is used, and Row Level Security
 * decides what this client may read or write.
 */
export const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
  },
});
