import { supabase } from './supabase';
import type { TableReservation } from './db.types';

export const reservationsKey = (businessId: string) => ['reservations', businessId] as const;

export interface ReservationInput {
  name: string;
  phone: string;
  date: string;
  time: string;
  partySize: number;
  note: string | null;
}

export async function fetchReservations(businessId: string): Promise<TableReservation[]> {
  const { data, error } = await supabase
    .from('table_reservations')
    .select('*')
    .eq('business_id', businessId)
    .order('reserved_date', { ascending: true })
    .order('reserved_time', { ascending: true })
    .returns<TableReservation[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Staff entry: a table booked by phone or at the door. */
export async function addReservation(
  businessId: string,
  input: ReservationInput,
): Promise<void> {
  const { error } = await supabase.from('table_reservations').insert({
    business_id: businessId,
    customer_name: input.name.trim(),
    customer_phone: input.phone.trim(),
    reserved_date: input.date,
    reserved_time: input.time,
    party_size: input.partySize,
    note: input.note,
    status: 'confirmed',
  });
  if (error) throw new Error(error.message);
}

export async function setReservationStatus(
  reservationId: string,
  status: TableReservation['status'],
): Promise<void> {
  const { error } = await supabase
    .from('table_reservations')
    .update({ status })
    .eq('id', reservationId);
  if (error) throw new Error(error.message);
}

/** Customer booking through the public /p/<slug> page. */
export async function createReservationPublic(
  slug: string,
  input: ReservationInput,
): Promise<void> {
  const result = await supabase.rpc('create_reservation', {
    p_slug: slug,
    p_name: input.name.trim(),
    p_phone: input.phone.trim(),
    p_date: input.date,
    p_time: input.time,
    p_party_size: input.partySize,
    p_note: input.note,
  });
  if (result.error) throw new Error(result.error.message);
}
