-- Phase 3 fix · a token for a deleted user gets a clear error, not a raw
-- foreign key failure.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

select set_config(
  'request.jwt.claims',
  '{"sub":"deadbeef-0000-4000-8000-000000000000","role":"authenticated"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.create_business('Late Shop')$$,
  '28000',
  NULL,
  'A token for a deleted user is refused with 28000'
);

select is(
  (select count(*)::int from public.businesses),
  0,
  'The refused call created no business'
);

reset role;
select * from finish();
rollback;
