import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RiDraggable } from '@remixicon/react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { useAccountPlan } from '@/lib/usePlan';
import { t, type TranslationKey } from '@/lib/i18n';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { SkeletonRows, useSkeleton } from '@/components/ui/Skeleton';
import {
  DEFAULT_HOURS,
  fetchBusinessHours,
  hoursKey,
  hoursWindow,
  openDays,
  saveBusinessHours,
  type DayHours,
} from '@/lib/hours';
import { formatKLDate, formatKLTime, klDateKey } from '@/lib/klTime';
import { clockIn, clockOut, fetchShiftClock, shiftClockKey } from '@/lib/shiftClock';
import type { Shift, ShiftClock } from '@/lib/db.types';

const STEP = 30;
const SLOT_HEIGHT = 28;
const DEFAULT_MINUTES = 120;

const WEEKDAYS: Array<{ value: number; key: TranslationKey }> = [
  { value: 0, key: 'shifts.mon' },
  { value: 1, key: 'shifts.tue' },
  { value: 2, key: 'shifts.wed' },
  { value: 3, key: 'shifts.thu' },
  { value: 4, key: 'shifts.fri' },
  { value: 5, key: 'shifts.sat' },
  { value: 6, key: 'shifts.sun' },
];

interface StaffMember {
  userId: string;
  name: string;
  email: string;
  role: string;
  isOwner: boolean;
}

interface StaffRow {
  user_id: string | null;
  email: string | null;
  name: string | null;
  role: string;
  invited_email: string | null;
}

/** A shift in the table. New shifts use an id that starts with "new:". */
interface DraftShift {
  id: string;
  user_id: string;
  weekday: number;
  start_minute: number;
  end_minute: number;
}

function toDraft(shift: Shift): DraftShift {
  return {
    id: shift.id,
    user_id: shift.user_id,
    weekday: shift.weekday,
    start_minute: shift.start_minute,
    end_minute: shift.end_minute,
  };
}

function shiftSignature(rows: DraftShift[]): string {
  return rows
    .map((row) => `${row.id}:${row.user_id}:${row.weekday}:${row.start_minute}:${row.end_minute}`)
    .join('|');
}

function draftDirty(draft: DraftShift[], saved: Shift[]): boolean {
  if (draft.length !== saved.length) return true;
  return draft.some((item) => {
    if (item.id.startsWith('new:')) return true;
    const row = saved.find((shift) => shift.id === item.id);
    return (
      !row ||
      row.user_id !== item.user_id ||
      row.weekday !== item.weekday ||
      row.start_minute !== item.start_minute ||
      row.end_minute !== item.end_minute
    );
  });
}

function minuteLabel(minutes: number): string {
  const hh = Math.floor(minutes / 60) % 24;
  const mm = minutes % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function inputToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/** Assign lane positions to overlapping shifts so cards inside one day stay readable. */
function layoutDay(shifts: DraftShift[]): Array<{ shift: DraftShift; lane: number; lanes: number }> {
  const sorted = [...shifts].sort(
    (a, b) => a.start_minute - b.start_minute || a.end_minute - b.end_minute,
  );
  const lanes: Array<Array<{ start: number; end: number }>> = [];
  const placed = sorted.map((shift) => {
    let lane = lanes.findIndex((blocks) =>
      blocks.every(
        (block) => !overlap(block.start, block.end, shift.start_minute, shift.end_minute),
      ),
    );
    if (lane === -1) {
      lane = lanes.length;
      lanes.push([]);
    }
    lanes[lane]!.push({ start: shift.start_minute, end: shift.end_minute });
    return { shift, lane };
  });
  const count = Math.max(1, lanes.length);
  return placed.map((entry) => ({ ...entry, lanes: count }));
}

/** Weekly planner: the same schedule repeats every week. */
export default function ShiftsPage() {
  const { business, role } = useAuth();
  if (!business) return null;
  return <ShiftsScreen businessId={business.id} canEdit={role === 'owner'} showHeading />;
}

/** The shift planner for one shop, with or without the page heading. */
export function ShiftsEditor({ businessId }: { businessId: string }) {
  return <ShiftsScreen businessId={businessId} canEdit showHeading={false} />;
}

function ShiftsScreen({
  businessId,
  canEdit,
  showHeading,
}: {
  businessId: string;
  canEdit: boolean;
  showHeading: boolean;
}) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resize, setResize] = useState<{
    id: string;
    weekday: number;
    edge: 'top' | 'bottom';
    start: number;
    end: number;
  } | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    weekday: number;
    start: number;
    end: number;
  } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const { data: plan, isLoading: planLoading } = useAccountPlan();
  const paid = Boolean(plan?.paid_until && new Date(plan.paid_until) > new Date());

  const staffKey = ['shift-staff', businessId] as const;
  const { data: staffRows = [], isLoading: staffLoading } = useQuery({
    queryKey: staffKey,
    queryFn: async () => {
      const result = await supabase.rpc('business_staff', {
        p_business_id: businessId,
      });
      if (result.error) throw new Error(result.error.message);
      return (result.data as StaffRow[] | null) ?? [];
    },
    enabled: Boolean(businessId) && paid,
  });

  const shiftsKey = ['shifts', businessId] as const;
  const { data: shifts = [], isLoading: shiftsLoading } = useQuery({
    queryKey: shiftsKey,
    queryFn: async () => {
      const { data, error: loadError } = await supabase
        .from('shifts')
        .select('*')
        .eq('business_id', businessId)
        .order('weekday')
        .order('start_minute')
        .returns<Shift[]>();
      if (loadError) throw new Error(loadError.message);
      return data ?? [];
    },
    enabled: Boolean(businessId) && paid,
  });

  const { data: savedHours, isLoading: hoursLoading } = useQuery({
    queryKey: hoursKey(businessId),
    queryFn: () => fetchBusinessHours(businessId),
    enabled: Boolean(businessId) && paid,
  });

  const { data: clockRows = [], isLoading: clockLoading } = useQuery({
    queryKey: shiftClockKey(businessId),
    queryFn: () => fetchShiftClock(businessId),
    enabled: Boolean(businessId) && paid,
  });

  const [draft, setDraft] = useState<DraftShift[]>(() => shifts.map(toDraft));
  const [dirty, setDirty] = useState(false);
  const [shownShifts, setShownShifts] = useState(() => shiftSignature(shifts));
  const signedShifts = shiftSignature(shifts);
  if (signedShifts !== shownShifts) {
    setShownShifts(signedShifts);
    if (!dirty) setDraft(shifts.map(toDraft));
  }

  const showSkeleton = useSkeleton(
    staffLoading || shiftsLoading || hoursLoading || clockLoading || planLoading,
  );

  const days = savedHours ?? DEFAULT_HOURS;
  const open = useMemo(() => openDays(days), [days]);
  const view = useMemo(() => hoursWindow(days), [days]);
  const slots = view ? Math.max(1, Math.round((view.end - view.start) / STEP)) : 1;
  const gridHeight = slots * SLOT_HEIGHT;

  const staff: StaffMember[] = useMemo(() => {
    return staffRows
      .filter((row) => row.user_id !== null)
      .map((row) => {
        const isSelf = row.user_id === session?.user.id;
        const email = row.email ?? '';
        const metaName = isSelf
          ? String(
              session?.user.user_metadata?.display_name ??
                session?.user.user_metadata?.full_name ??
                session?.user.user_metadata?.name ??
                '',
            )
          : '';
        const name =
          row.name?.trim() ||
          metaName.trim() ||
          email.split('@')[0] ||
          t(`app.role.${row.role}` as TranslationKey);
        return {
          userId: row.user_id ?? '',
          name,
          email,
          role: row.role,
          isOwner: row.role === 'owner',
        };
      })
      .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.name.localeCompare(b.name));
  }, [staffRows, session]);

  if (showSkeleton) {
    return (
      <section className="flex w-full flex-col gap-4">
        {showHeading ? (
          <header className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{t('shifts.title')}</h1>
            <p className="text-sm text-ink-soft dark:text-cream/90">{t('shifts.body')}</p>
          </header>
        ) : null}
        <SkeletonRows rows={5} />
      </section>
    );
  }

  if (!paid) {
    return (
      <section className="flex max-w-xl flex-col gap-3">
        {showHeading ? (
          <header className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{t('shifts.title')}</h1>
            <p className="text-sm text-ink-soft dark:text-cream/90">{t('shifts.body')}</p>
          </header>
        ) : null}
        <Alert>{t('shifts.proOnly')}</Alert>
        <Link
          to="/account/plans"
          className="text-sm font-semibold text-primary underline-offset-4 hover:underline dark:text-primary-soft"
        >
          {t('plans.seePlans')}
        </Link>
      </section>
    );
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: shiftsKey });

  const dayOf = (weekday: number): DayHours =>
    days.find((day) => day.weekday === weekday) ?? DEFAULT_HOURS[weekday]!;

  /** The shift as it will look after the current drag or resize. */
  const previewOf = (shift: DraftShift): { weekday: number; start: number; end: number } => {
    if (drag && drag.id === shift.id) {
      return { weekday: drag.weekday, start: drag.start, end: drag.end };
    }
    if (resize && resize.id === shift.id) {
      return { weekday: shift.weekday, start: resize.start, end: resize.end };
    }
    return { weekday: shift.weekday, start: shift.start_minute, end: shift.end_minute };
  };

  const overlapsOther = (
    userId: string,
    weekday: number,
    shiftId: string | null,
    start: number,
    end: number,
  ) =>
    draft.some((other) => {
      if (other.user_id !== userId || other.id === shiftId) return false;
      const bounds = previewOf(other);
      if (bounds.weekday !== weekday) return false;
      return overlap(start, end, bounds.start, bounds.end);
    });

  const createShift = (
    userId: string,
    weekday: number,
    start: number,
    minutes = DEFAULT_MINUTES,
  ) => {
    if (!canEdit || busy) return false;
    const day = dayOf(weekday);
    if (!day.isOpen) {
      setError(t('shifts.noOpenDays'));
      return false;
    }
    const snapped = Math.round(start / STEP) * STEP;
    const from = clamp(
      snapped,
      day.openMinute,
      Math.max(day.openMinute, day.closeMinute - minutes),
    );
    const to = from + minutes;
    setError(null);
    setNotice(null);
    if (overlapsOther(userId, weekday, null, from, to)) {
      setError(t('shifts.overlap'));
      return false;
    }
    const next = [
      ...draft,
      {
        id: `new:${crypto.randomUUID()}`,
        user_id: userId,
        weekday,
        start_minute: from,
        end_minute: to,
      },
    ];
    setDraft(next);
    setDirty(draftDirty(next, shifts));
    return true;
  };

  const addNextFree = (userId: string) => {
    for (const day of open) {
      for (let start = day.openMinute; start + DEFAULT_MINUTES <= day.closeMinute; start += STEP) {
        if (!overlapsOther(userId, day.weekday, null, start, start + DEFAULT_MINUTES)) {
          createShift(userId, day.weekday, start);
          return;
        }
      }
    }
    setError(t('shifts.overlap'));
  };

  const removeShift = (id: string) => {
    if (!canEdit || busy) return;
    setError(null);
    setNotice(null);
    const next = draft.filter((item) => item.id !== id);
    setDraft(next);
    setDirty(draftDirty(next, shifts));
  };

  const onDrop = (event: DragEvent<HTMLDivElement>, weekday: number) => {
    if (!canEdit) return;
    event.preventDefault();
    const userId = event.dataTransfer.getData('text/plain');
    if (!userId) return;
    if (!staff.some((member) => member.userId === userId)) return;
    const day = dayOf(weekday);
    if (!day.isOpen) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const rawMinutes = day.openMinute + ratio * (day.closeMinute - day.openMinute);
    createShift(userId, weekday, rawMinutes);
  };

  /** Drag a card to another day or time. The length of the shift stays the same. */
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>, shift: DraftShift) => {
    if (!canEdit || busy) return;
    const grid = gridRef.current;
    if (!grid || open.length === 0 || !view) return;
    event.preventDefault();

    const rect = grid.getBoundingClientRect();
    const columnWidth = rect.width / open.length;
    const span = view.end - view.start;
    const duration = shift.end_minute - shift.start_minute;
    const pointerMinute = view.start + ((event.clientY - rect.top) / rect.height) * span;
    const grab = clamp(pointerMinute - shift.start_minute, 0, duration);
    const origin = { weekday: shift.weekday, start: shift.start_minute };
    let latest = { weekday: shift.weekday, start: shift.start_minute, end: shift.end_minute };

    const move = (moveEvent: PointerEvent) => {
      const index = clamp(
        Math.floor((moveEvent.clientX - rect.left) / columnWidth),
        0,
        open.length - 1,
      );
      const day = open[index]!;
      const minute = view.start + ((moveEvent.clientY - rect.top) / rect.height) * span;
      const snapped = Math.round((minute - grab) / STEP) * STEP;
      const start = clamp(
        snapped,
        day.openMinute,
        Math.max(day.openMinute, day.closeMinute - duration),
      );
      latest = { weekday: day.weekday, start, end: start + duration };
      setDrag({ id: shift.id, ...latest });
    };

    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', onUp);
      setDrag(null);
      if (latest.weekday === origin.weekday && latest.start === origin.start) return;
      if (overlapsOther(shift.user_id, latest.weekday, shift.id, latest.start, latest.end)) {
        setError(t('shifts.overlap'));
        return;
      }
      setError(null);
      setNotice(null);
      const next = draft.map((item) =>
        item.id === shift.id
          ? {
              ...item,
              weekday: latest.weekday,
              start_minute: latest.start,
              end_minute: latest.end,
            }
          : item,
      );
      setDraft(next);
      setDirty(draftDirty(next, shifts));
    };
    const onUp = () => {
      finish();
    };

    setDrag({
      id: shift.id,
      weekday: shift.weekday,
      start: shift.start_minute,
      end: shift.end_minute,
    });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', onUp);
  };

  const startResize = (
    event: ReactPointerEvent<HTMLButtonElement>,
    shift: DraftShift,
    edge: 'top' | 'bottom',
  ) => {
    if (!canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    const day = dayOf(shift.weekday);
    const column = event.currentTarget.closest('[data-shift-column]')?.parentElement;
    const height = (column?.getBoundingClientRect().height ?? gridHeight) || 1;
    const originY = event.clientY;
    const origin = { start: shift.start_minute, end: shift.end_minute };
    const span = view ? view.end - view.start : 24 * 60;
    let latest = { ...origin };

    const move = (moveEvent: PointerEvent) => {
      const deltaMinutes = ((moveEvent.clientY - originY) / height) * span;
      const snapped =
        Math.round(((edge === 'top' ? origin.start : origin.end) + deltaMinutes) / STEP) * STEP;
      if (edge === 'top') {
        latest = {
          start: clamp(snapped, day.openMinute, origin.end - STEP),
          end: origin.end,
        };
      } else {
        latest = {
          start: origin.start,
          end: clamp(snapped, origin.start + STEP, day.closeMinute),
        };
      }
      setResize({ id: shift.id, weekday: shift.weekday, edge, ...latest });
    };

    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', onUp);
      setResize(null);
      if (latest.start === origin.start && latest.end === origin.end) return;
      if (overlapsOther(shift.user_id, shift.weekday, shift.id, latest.start, latest.end)) {
        setError(t('shifts.overlap'));
        return;
      }
      setError(null);
      setNotice(null);
      const next = draft.map((item) =>
        item.id === shift.id
          ? { ...item, start_minute: latest.start, end_minute: latest.end }
          : item,
      );
      setDraft(next);
      setDirty(draftDirty(next, shifts));
    };
    const onUp = () => {
      finish();
    };

    setResize({ id: shift.id, weekday: shift.weekday, edge, ...origin });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', onUp);
  };

  const saveShifts = async () => {
    if (!canEdit || busy || !dirty) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const savedIds = new Set(draft.filter((item) => !item.id.startsWith('new:')).map((item) => item.id));
      const removed = shifts.filter((row) => !savedIds.has(row.id)).map((row) => row.id);
      if (removed.length > 0) {
        const { error: deleteError } = await supabase.from('shifts').delete().in('id', removed);
        if (deleteError) throw new Error(deleteError.message || t('shifts.failed'));
      }
      const added = draft.filter((item) => item.id.startsWith('new:'));
      if (added.length > 0) {
        const { error: insertError } = await supabase.from('shifts').insert(
          added.map((item) => ({
            business_id: businessId,
            user_id: item.user_id,
            weekday: item.weekday,
            start_minute: item.start_minute,
            end_minute: item.end_minute,
            created_by: session?.user.id ?? null,
          })),
        );
        if (insertError) throw new Error(insertError.message || t('shifts.failed'));
      }
      const changed = draft.filter((item) => {
        if (item.id.startsWith('new:')) return false;
        const row = shifts.find((shift) => shift.id === item.id);
        return (
          row &&
          (row.weekday !== item.weekday ||
            row.start_minute !== item.start_minute ||
            row.end_minute !== item.end_minute)
        );
      });
      for (const item of changed) {
        const { error: updateError } = await supabase
          .from('shifts')
          .update({
            weekday: item.weekday,
            start_minute: item.start_minute,
            end_minute: item.end_minute,
          })
          .eq('id', item.id);
        if (updateError) throw new Error(updateError.message || t('shifts.failed'));
      }
      await refresh();
      const fresh = queryClient.getQueryData<Shift[]>(shiftsKey) ?? [];
      setDraft(fresh.map(toDraft));
      setShownShifts(shiftSignature(fresh));
      setDirty(false);
      setNotice(t('shifts.saved'));
    } catch (caught) {
      await refresh();
      const fresh = queryClient.getQueryData<Shift[]>(shiftsKey) ?? [];
      setDraft(fresh.map(toDraft));
      setShownShifts(shiftSignature(fresh));
      setDirty(false);
      setError(caught instanceof Error ? caught.message : t('shifts.failed'));
    } finally {
      setBusy(false);
    }
  };

  const saveHours = async (next: DayHours[]) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await saveBusinessHours(businessId, next);
      await queryClient.invalidateQueries({ queryKey: hoursKey(businessId) });
      setNotice(t('shifts.hoursSaved'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('shifts.hoursFailed'));
    } finally {
      setBusy(false);
    }
  };

  const byDay = (weekday: number) =>
    draft
      .map((shift) => {
        const preview = previewOf(shift);
        return {
          ...shift,
          weekday: preview.weekday,
          start_minute: preview.start,
          end_minute: preview.end,
        };
      })
      .filter((shift) => shift.weekday === weekday);

  const staffName = (userId: string) =>
    staff.find((member) => member.userId === userId)?.name ?? '-';

  // Weekday in the shop's time zone, 0 = Monday.
  const todayWeekday = (new Date(`${klDateKey()}T00:00:00Z`).getUTCDay() + 6) % 7;
  const myShiftToday =
    session
      ? (shifts.find(
          (row) => row.user_id === session.user.id && row.weekday === todayWeekday,
        ) ?? null)
      : null;

  const start = view?.start ?? 0;
  const end = view?.end ?? 24 * 60;

  return (
    <section className="flex w-full flex-col gap-4">
      {showHeading ? (
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t('shifts.title')}</h1>
          <p className="text-sm text-ink-soft dark:text-cream/90">{t('shifts.body')}</p>
        </header>
      ) : null}

      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <ClockCard
        businessId={businessId}
        userId={session?.user.id ?? ''}
        myShift={myShiftToday}
        records={clockRows}
        staff={staff}
      />

      {staff.length === 0 ? (
        <Alert>{t('shifts.empty')}</Alert>
      ) : (
        <>
          {canEdit ? <HoursCard days={days} busy={busy} onSave={saveHours} /> : null}

          {open.length === 0 || !view ? (
            <Alert>{t('shifts.noOpenDays')}</Alert>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-start">
              <div className="flex min-w-0 flex-col gap-3">
              <div className="overflow-hidden rounded-2xl border border-line dark:border-night-line">
                <div className="max-h-[70vh] overflow-auto">
                  <div className="min-w-[40rem]">
                    <div className="sticky top-0 z-20 flex border-b border-line bg-cream-deep dark:border-night-line dark:bg-night-soft">
                      <div className="sticky start-0 z-30 w-16 shrink-0 border-e border-line bg-cream-deep dark:border-night-line dark:bg-night-soft" />
                      <div
                        className="grid flex-1"
                        style={{ gridTemplateColumns: `repeat(${open.length}, minmax(0, 1fr))` }}
                      >
                        {open.map((day) => (
                          <div
                            key={day.weekday}
                            className="border-s border-line px-2 py-1.5 text-center dark:border-night-line"
                          >
                            <span className="block text-sm font-bold">
                              {t(WEEKDAYS[day.weekday]!.key)}
                            </span>
                            <span className="block text-[10px] font-medium text-ink-soft dark:text-cream/75">
                              {minuteLabel(day.openMinute)}–{minuteLabel(day.closeMinute)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex pt-3">
                      <div
                        className="relative sticky start-0 z-10 w-16 shrink-0 border-e border-line bg-paper dark:border-night-line dark:bg-night-soft"
                        style={{ height: gridHeight }}
                      >
                        {Array.from({ length: slots / 2 + 1 }, (_, index) => (
                          <span
                            key={index}
                            className="absolute end-2 -translate-y-1/2 text-[10px] text-ink-soft dark:text-cream/75"
                            style={{ top: index * 2 * SLOT_HEIGHT }}
                          >
                            {minuteLabel(start + index * 60)}
                          </span>
                        ))}
                      </div>

                      <div
                        ref={gridRef}
                        className="relative grid flex-1"
                        style={{
                          gridTemplateColumns: `repeat(${open.length}, minmax(0, 1fr))`,
                          height: gridHeight,
                        }}
                      >
                        {Array.from({ length: slots + 1 }, (_, row) => (
                          <span
                            key={row}
                            aria-hidden="true"
                            className={
                              'pointer-events-none absolute inset-x-0 border-t ' +
                              (row % 2 === 0
                                ? 'border-line/70 dark:border-night-line/70'
                                : 'border-line/30 dark:border-night-line/30')
                            }
                            style={{ top: row * SLOT_HEIGHT }}
                          />
                        ))}

                        {open.map((day) => {
                          const dayShifts = byDay(day.weekday);
                          const laidOut = layoutDay(dayShifts);
                          return (
                            <div
                              key={day.weekday}
                              onDragOver={(event) => {
                                if (canEdit) event.preventDefault();
                              }}
                              onDrop={(event) => onDrop(event, day.weekday)}
                              className="relative border-s border-line dark:border-night-line"
                            >
                              {laidOut.map(({ shift, lane, lanes }) => {
                                const top =
                                  ((clamp(shift.start_minute, start, end) - start) /
                                    (end - start)) *
                                  100;
                                const height =
                                  (Math.max(
                                    STEP,
                                    clamp(shift.end_minute, start, end) -
                                      clamp(shift.start_minute, start, end),
                                  ) /
                                    (end - start)) *
                                  100;
                                const width = 100 / lanes;
                                const lifted = drag?.id === shift.id;
                                return (
                                  <div
                                    key={shift.id}
                                    data-shift-column
                                    onPointerDown={(event) => startDrag(event, shift)}
                                    className={
                                      'absolute z-10 flex touch-none flex-col justify-center overflow-hidden rounded-lg border border-brand bg-brand/90 py-0.5 pe-9 ps-1.5 text-cream shadow-sm dark:border-cream/40 dark:bg-brand ' +
                                      (canEdit ? 'cursor-grab active:cursor-grabbing' : '') +
                                      (lifted ? ' z-30 opacity-90 ring-2 ring-cream' : '')
                                    }
                                    style={{
                                      top: `${top}%`,
                                      height: `${height}%`,
                                      insetInlineStart: `calc(${lane * width}% + 2px)`,
                                      width: `calc(${width}% - 4px)`,
                                    }}
                                  >
                                    <span className="truncate text-[10px] leading-tight font-bold">
                                      {minuteLabel(clamp(shift.start_minute, start, end))}–
                                      {minuteLabel(clamp(shift.end_minute, start, end))}
                                    </span>
                                    <span className="truncate text-[10px] leading-tight text-cream/85">
                                      {staffName(shift.user_id)}
                                    </span>
                                    {canEdit ? (
                                      <>
                                        <button
                                          type="button"
                                          aria-label={`${t('shifts.remove')} ${staffName(shift.user_id)}`}
                                          title={t('shifts.remove')}
                                          onPointerDown={(event) => event.stopPropagation()}
                                          onClick={() => removeShift(shift.id)}
                                          className="absolute end-0.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-cream/25 text-lg leading-none font-bold text-cream hover:bg-cream/45"
                                        >
                                          ×
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Resize shift start"
                                          className="absolute inset-x-0 top-0 flex h-2 cursor-ns-resize items-center justify-center touch-none"
                                          onPointerDown={(event) =>
                                            startResize(event, shift, 'top')
                                          }
                                        >
                                          <span className="h-0.5 w-5 rounded-full bg-cream/70" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Resize shift end"
                                          className="absolute inset-x-0 bottom-0 flex h-2 cursor-ns-resize items-center justify-center touch-none"
                                          onPointerDown={(event) =>
                                            startResize(event, shift, 'bottom')
                                          }
                                        >
                                          <span className="h-0.5 w-5 rounded-full bg-cream/70" />
                                        </button>
                                      </>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              {canEdit ? (
                <div>
                  <Button
                    type="button"
                    loading={busy}
                    cta="save"
                    disabled={!dirty || busy}
                    onClick={() => void saveShifts()}
                  >
                    {t('shifts.save')}
                  </Button>
                </div>
              ) : null}
              </div>

              <aside className="flex flex-col gap-2 rounded-2xl border border-line p-3 dark:border-night-line">
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-base font-semibold">{t('shifts.staff')}</h2>
                  <p className="text-xs text-ink-soft dark:text-cream/80">
                    {t('shifts.staffBody')}
                  </p>
                </div>
                <ul className="flex flex-col gap-2">
                  {staff.map((member) => (
                    <li
                      key={member.userId}
                      draggable={canEdit}
                      onDragStart={(event) => {
                        event.dataTransfer.setData('text/plain', member.userId);
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                      className={
                        'flex items-center gap-2 rounded-xl border border-line bg-paper p-2.5 dark:border-night-line dark:bg-night-soft ' +
                        (canEdit ? 'cursor-grab active:cursor-grabbing' : '')
                      }
                    >
                      <RiDraggable
                        className="size-4 shrink-0 text-ink-soft dark:text-cream/70"
                        aria-hidden="true"
                      />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-semibold">
                          {member.name}
                          {member.isOwner ? (
                            <span className="ms-1.5 rounded-full bg-cream-deep px-2 py-0.5 text-[10px] font-semibold text-ink-soft dark:bg-night dark:text-cream/80">
                              {t('shifts.owner')}
                            </span>
                          ) : null}
                        </span>
                        <span className="truncate text-[11px] text-ink-soft dark:text-cream/75">
                          {member.email || t(`app.role.${member.role}` as TranslationKey)}
                        </span>
                      </div>
                      {canEdit ? (
                        <button
                          type="button"
                          aria-label={`${t('shifts.title')}: ${member.name}`}
                          title={t('shifts.dragHint')}
                          onClick={() => addNextFree(member.userId)}
                          className="cta cta-enter flex size-11 shrink-0 items-center justify-center rounded-full border border-line text-lg leading-none hover:border-ink dark:border-night-line dark:hover:border-cream/50"
                        >
                          +
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-ink-soft dark:text-cream/75">
                  {t('shifts.moveHint')}
                </p>
              </aside>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Clock in and out for the signed-in person, plus recent clock records. */
function ClockCard({
  businessId,
  userId,
  myShift,
  records,
  staff,
}: {
  businessId: string;
  userId: string;
  myShift: Shift | null;
  records: ShiftClock[];
  staff: StaffMember[];
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const openRecord =
    records.find((row) => row.user_id === userId && row.clock_out_at === null) ?? null;

  const act = async (run: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await run();
      await queryClient.invalidateQueries({ queryKey: shiftClockKey(businessId) });
      setNotice(done);
    } catch {
      setError(t('clock.failed'));
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (id: string) => staff.find((member) => member.userId === id)?.name ?? '-';

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-base font-semibold">{t('clock.title')}</h2>
          <p className="text-xs text-ink-soft dark:text-cream/80">
            {myShift
              ? `${t('clock.todayShift')} ${minuteLabel(myShift.start_minute)}–${minuteLabel(myShift.end_minute)}`
              : t('clock.noShift')}
          </p>
        </div>
        {openRecord ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-leaf dark:text-leaf-soft">
              {t('clock.since')} {formatKLTime(openRecord.clock_in_at)}
            </span>
            <Button
              type="button"
              variant="danger"
              loading={busy}
              onClick={() => void act(() => clockOut(openRecord.id), t('clock.outDone'))}
            >
              {t('clock.out')}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            cta="enter"
            loading={busy}
            disabled={!myShift || !userId || busy}
            onClick={() =>
              void act(() => clockIn(businessId, userId, myShift?.id ?? null), t('clock.inDone'))
            }
          >
            {t('clock.in')}
          </Button>
        )}
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {records.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-semibold">{t('clock.records')}</h3>
          <ul className="flex flex-col gap-1.5">
            {records.slice(0, 10).map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 dark:border-night-line"
              >
                <span className="min-w-0 truncate text-sm font-semibold">
                  {nameOf(row.user_id)}
                </span>
                <span className="text-xs text-ink-soft dark:text-cream/80">
                  {formatKLDate(row.clock_in_at)} · {formatKLTime(row.clock_in_at)}–
                  {row.clock_out_at ? formatKLTime(row.clock_out_at) : t('clock.stillIn')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** The days the shop is open, and the hours it serves on each day. */
function HoursCard({
  days,
  busy,
  onSave,
}: {
  days: DayHours[];
  busy: boolean;
  onSave: (next: DayHours[]) => Promise<void>;
}) {
  const [form, setForm] = useState<DayHours[]>(days);
  const [error, setError] = useState<string | null>(null);
  const signature = days
    .map((day) => `${day.weekday}:${day.isOpen}:${day.openMinute}:${day.closeMinute}`)
    .join('|');
  const [shown, setShown] = useState(signature);

  if (signature !== shown) {
    setShown(signature);
    setForm(days);
  }

  const update = (weekday: number, patch: Partial<DayHours>) =>
    setForm((current) =>
      current.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)),
    );

  const submit = () => {
    for (const day of form) {
      if (day.isOpen && day.closeMinute <= day.openMinute) {
        setError(t('shifts.hoursInvalid'));
        return;
      }
    }
    setError(null);
    void onSave(form);
  };

  const timeClass =
    'min-h-11 min-w-0 flex-1 rounded-full border border-line bg-paper px-3 text-sm font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 dark:border-night-line dark:bg-night-soft dark:text-cream';

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line p-4 dark:border-night-line">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-base font-semibold">{t('shifts.hoursTitle')}</h2>
        <p className="text-xs text-ink-soft dark:text-cream/80">{t('shifts.hoursBody')}</p>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="@container">
        <div className="grid gap-2 @4xl:grid-cols-2">
          {form.map((day) => (
            <div
              key={day.weekday}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2 dark:border-night-line"
            >
              <span className="w-24 shrink-0 text-sm font-semibold">
                {t(WEEKDAYS[day.weekday]!.key)}
              </span>
              <button
                type="button"
                aria-pressed={day.isOpen}
                onClick={() => update(day.weekday, { isOpen: !day.isOpen })}
                className={
                  'cta cta-enter min-h-11 shrink-0 rounded-full px-3 text-xs font-bold ' +
                  (day.isOpen
                    ? 'bg-brand text-cream'
                    : 'border border-line text-ink-soft dark:border-night-line dark:text-cream/80')
                }
              >
                {day.isOpen ? t('shifts.open') : t('shifts.closed')}
              </button>
              <div className="flex w-full min-w-0 items-center gap-1 sm:w-auto sm:flex-1">
                <input
                  type="time"
                  aria-label={`${t(WEEKDAYS[day.weekday]!.key)} ${t('shifts.open')}`}
                  value={minuteLabel(day.openMinute)}
                  autoComplete="off"
                  disabled={!day.isOpen}
                  onChange={(event) => {
                    const minutes = inputToMinutes(event.target.value);
                    if (minutes !== null) update(day.weekday, { openMinute: minutes });
                  }}
                  className={timeClass}
                />
                <span aria-hidden="true" className="text-ink-soft dark:text-cream/70">
                  –
                </span>
                <input
                  type="time"
                  aria-label={`${t(WEEKDAYS[day.weekday]!.key)} ${t('shifts.closed')}`}
                  value={minuteLabel(day.closeMinute)}
                  autoComplete="off"
                  disabled={!day.isOpen}
                  onChange={(event) => {
                    const minutes = inputToMinutes(event.target.value);
                    if (minutes !== null) update(day.weekday, { closeMinute: minutes });
                  }}
                  className={timeClass}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <Button type="button" loading={busy} cta="save" onClick={submit}>
          {t('shifts.hoursSave')}
        </Button>
      </div>
    </div>
  );
}
