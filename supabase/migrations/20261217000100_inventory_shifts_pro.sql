-- Inventory (stock on menu items and stock items) and the shift planner are
-- Pro features. The rule is checked in the database as well as in the app.

-- Stock items may be added, changed or removed only while the shop is on Pro.
drop policy if exists stock_items_write on public.stock_items;
create policy stock_items_write on public.stock_items
  for all to authenticated
  using (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  )
  with check (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  );

-- Shifts may be added, changed or removed only while the shop is on Pro.
drop policy if exists shifts_write_owner on public.shifts;
create policy shifts_write_owner on public.shifts
  for all to authenticated
  using (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  )
  with check (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  );

-- Stock tracking fields on a menu item may be switched on only on Pro.
-- Orders still lower the stock numbers when the plan lapses.
create or replace function public.menu_items_stock_pro_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (
       tg_op = 'INSERT'
       and (new.track_stock or new.stock_item_id is not null)
     )
     or (
       tg_op = 'UPDATE'
       and (
         new.track_stock is distinct from old.track_stock
         or new.stock_item_id is distinct from old.stock_item_id
         or new.stock_per_unit is distinct from old.stock_per_unit
       )
       and (new.track_stock or new.stock_item_id is not null)
     )
     then
    if public.business_plan(new.business_id) <> 'paid' then
      raise exception 'Inventory is a Pro feature. Go Pro to track stock.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists menu_items_stock_pro_guard on public.menu_items;
create trigger menu_items_stock_pro_guard
  before insert on public.menu_items
  for each row execute function public.menu_items_stock_pro_guard();

drop trigger if exists menu_items_stock_pro_guard_update on public.menu_items;
create trigger menu_items_stock_pro_guard_update
  before update of track_stock, stock_quantity, stock_item_id, stock_per_unit
  on public.menu_items
  for each row execute function public.menu_items_stock_pro_guard();

revoke all on function public.menu_items_stock_pro_guard() from public, anon, authenticated;
