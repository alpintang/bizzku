-- Phase 2 · live order feed.
-- The cashier, kitchen and order screens subscribe to one private channel per
-- business. Postgres row changes reach a client only when the orders RLS
-- policy already allows that client to read the row.

-- Postgres Changes needs the tables in the realtime publication.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'order_items'
  ) then
    alter publication supabase_realtime add table public.order_items;
  end if;
end
$$;

-- 'business:<uuid>' -> the uuid. Anything else -> null, so a malformed topic
-- never raises during a policy check.
create or replace function public.topic_business_id(p_topic text)
returns uuid
language plpgsql
immutable
as $$
declare
  v_part text := split_part(coalesce(p_topic, ''), ':', 2);
begin
  if v_part ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return v_part::uuid;
  end if;
  return null;
end;
$$;

comment on function public.topic_business_id(text) is
  'Parses a realtime channel topic of the form business:<uuid>. Null when the topic is not one.';

grant execute on function public.topic_business_id(text) to authenticated;

-- Row Level Security is already on for realtime.messages. Do not run
-- ALTER TABLE there: the postgres role does not own the table and the
-- statement aborts the whole migration.

-- Join a channel only for a business where this user is active staff.
create policy realtime_business_select on realtime.messages
  for select to authenticated
  using (
    public.has_role(
      public.topic_business_id((select realtime.topic())),
      array['owner', 'cashier', 'kitchen']
    )
  );

-- Sending is not used by phase 2, but a staff member may use the same channel
-- for client-to-client messages later.
create policy realtime_business_insert on realtime.messages
  for insert to authenticated
  with check (
    public.has_role(
      public.topic_business_id((select realtime.topic())),
      array['owner', 'cashier', 'kitchen']
    )
  );
