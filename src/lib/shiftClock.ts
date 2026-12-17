import { supabase } from './supabase';
import type { ShiftClock } from './db.types';

export const shiftClockKey = (businessId: string) => ['shift-clock', businessId] as const;

export async function fetchShiftClock(businessId: string): Promise<ShiftClock[]> {
  const { data, error } = await supabase
    .from('shift_clock')
    .select('*')
    .eq('business_id', businessId)
    .order('clock_in_at', { ascending: false })
    .limit(50)
    .returns<ShiftClock[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function clockIn(
  businessId: string,
  userId: string,
  shiftId: string | null,
): Promise<void> {
  const { error } = await supabase.from('shift_clock').insert({
    business_id: businessId,
    user_id: userId,
    shift_id: shiftId,
  });
  if (error) throw new Error(error.message);
}

export async function clockOut(id: string): Promise<void> {
  const { error } = await supabase
    .from('shift_clock')
    .update({ clock_out_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message);
}
