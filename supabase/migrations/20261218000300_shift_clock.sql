-- Clock in and clock out for staff shifts. A staff member can have one open
-- clock record per shop at a time. Owners can read every record in the shop;
-- other staff read only their own.

create table if not exists public.shift_clock (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  shift_id     uuid references public.shifts (id) on delete set null,
  clock_in_at  timestamptz not null default now(),
  clock_out_at timestamptz,
  created_at   timestamptz not null default now(),
  check (clock_out_at is null or clock_out_at >= clock_in_at)
);

create index if not exists shift_clock_business_idx
  on public.shift_clock (business_id, clock_in_at desc);

create index if not exists shift_clock_user_idx
  on public.shift_clock (user_id, clock_in_at desc);

-- One open record for each person in each shop.
create unique index if not exists shift_clock_open_idx
  on public.shift_clock (business_id, user_id)
  where clock_out_at is null;

alter table public.shift_clock enable row level security;

drop policy if exists shift_clock_select on public.shift_clock;
create policy shift_clock_select on public.shift_clock
  for select to authenticated
  using (
    (
      user_id = auth.uid()
      and public.has_role(business_id, array['owner', 'cashier', 'kitchen'])
    )
    or public.has_role(business_id, array['owner'])
  );

drop policy if exists shift_clock_insert on public.shift_clock;
create policy shift_clock_insert on public.shift_clock
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.has_role(business_id, array['owner', 'cashier', 'kitchen'])
    and public.business_plan(business_id) = 'paid'
    and (
      shift_id is null
      or exists (
        select 1 from public.shifts s
        where s.id = shift_id
          and s.business_id = shift_clock.business_id
          and s.user_id = auth.uid()
      )
    )
  );

drop policy if exists shift_clock_update on public.shift_clock;
create policy shift_clock_update on public.shift_clock
  for update to authenticated
  using (
    user_id = auth.uid()
    and public.has_role(business_id, array['owner', 'cashier', 'kitchen'])
  )
  with check (
    user_id = auth.uid()
    and public.has_role(business_id, array['owner', 'cashier', 'kitchen'])
  );
