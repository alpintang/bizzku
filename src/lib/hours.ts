import { supabase } from './supabase';

/** One weekday of the business's operation hours. Minutes count from midnight. */
export interface DayHours {
  weekday: number;
  isOpen: boolean;
  openMinute: number;
  closeMinute: number;
}

interface HoursRow {
  weekday: number;
  is_open: boolean;
  open_minute: number;
  close_minute: number;
}

export const DEFAULT_OPEN_MINUTE = 9 * 60;
export const DEFAULT_CLOSE_MINUTE = 21 * 60;

/** Used until the owner saves their own hours. */
export const DEFAULT_HOURS: DayHours[] = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  isOpen: true,
  openMinute: DEFAULT_OPEN_MINUTE,
  closeMinute: DEFAULT_CLOSE_MINUTE,
}));

export const hoursKey = (businessId: string) => ['business-hours', businessId] as const;

/** Always returns seven days, so the page can render without null checks. */
export async function fetchBusinessHours(businessId: string): Promise<DayHours[]> {
  const { data, error } = await supabase
    .from('business_hours')
    .select('weekday, is_open, open_minute, close_minute')
    .eq('business_id', businessId)
    .returns<HoursRow[]>();
  if (error) throw new Error(error.message);

  const saved = new Map((data ?? []).map((row) => [row.weekday, row]));
  return DEFAULT_HOURS.map((day) => {
    const row = saved.get(day.weekday);
    if (!row) return day;
    return {
      weekday: day.weekday,
      isOpen: row.is_open,
      openMinute: row.open_minute,
      closeMinute: row.close_minute,
    };
  });
}

export async function saveBusinessHours(businessId: string, days: DayHours[]): Promise<void> {
  const rows = days.map((day) => ({
    business_id: businessId,
    weekday: day.weekday,
    is_open: day.isOpen,
    open_minute: day.openMinute,
    close_minute: day.closeMinute,
  }));
  const { error } = await supabase
    .from('business_hours')
    .upsert(rows, { onConflict: 'business_id,weekday' });
  if (error) throw new Error(error.message);
}

/** The days the shop is open, in week order. */
export function openDays(days: DayHours[]): DayHours[] {
  return days.filter((day) => day.isOpen);
}

/** The first opening time and the last closing time across the open days. */
export function hoursWindow(days: DayHours[]): { start: number; end: number } | null {
  const open = openDays(days);
  if (open.length === 0) return null;
  return {
    start: Math.min(...open.map((day) => day.openMinute)),
    end: Math.max(...open.map((day) => day.closeMinute)),
  };
}
