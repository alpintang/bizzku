import { supabase } from './supabase';
import type { DiningTable } from './db.types';

export const tablesKey = (businessId: string) => ['tables', businessId] as const;

export async function fetchTables(businessId: string): Promise<DiningTable[]> {
  const { data, error } = await supabase
    .from('tables')
    .select('*')
    .eq('business_id', businessId)
    .order('label')
    .returns<DiningTable[]>();
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function createTable(businessId: string, label: string): Promise<void> {
  const { error } = await supabase.from('tables').insert({
    business_id: businessId,
    label: label.trim(),
  });
  if (error) throw new Error(error.message);
}

export async function setTableActive(tableId: string, isActive: boolean): Promise<void> {
  const { error } = await supabase.from('tables').update({ is_active: isActive }).eq('id', tableId);
  if (error) throw new Error(error.message);
}

/** A new token makes every printed code for this table stop working. */
export async function rotateTableToken(tableId: string): Promise<void> {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const { error } = await supabase
    .from('tables')
    .update({ token, token_rotated_at: new Date().toISOString() })
    .eq('id', tableId);
  if (error) throw new Error(error.message);
}

export async function deleteTable(tableId: string): Promise<void> {
  const { error } = await supabase.from('tables').delete().eq('id', tableId);
  if (error) throw new Error(error.message);
}

export function tableOrderUrl(token: string): string {
  return `${window.location.origin}/t/${token}`;
}
