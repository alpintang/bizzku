-- Operation hours per weekday. The shift table shows only these days and hours,
-- so the owner sets them once and the grid stays short.

create table if not exists public.business_hours (
  business_id  uuid not null references public.businesses (id) on delete cascade,
  weekday      smallint not null check (weekday between 0 and 6),
  is_open      boolean not null default true,
  open_minute  integer not null default 540
    check (open_minute >= 0 and open_minute < 1440),
  close_minute integer not null default 1320
    check (close_minute > open_minute and close_minute <= 1440),
  primary key (business_id, weekday)
);

alter table public.business_hours enable row level security;

drop policy if exists business_hours_select on public.business_hours;
create policy business_hours_select on public.business_hours
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

drop policy if exists business_hours_write_owner on public.business_hours;
create policy business_hours_write_owner on public.business_hours
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));
