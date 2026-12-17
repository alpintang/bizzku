-- Table grants for the API roles.
--
-- Sign-in worked, but reading any table failed with "permission denied",
-- so the app found no business and sent every user to /app/setup.
-- Row level security still decides which rows each role may touch.

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete
  on all tables in schema public
  to anon, authenticated, service_role;

grant usage, select
  on all sequences in schema public
  to anon, authenticated, service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated, service_role;

alter default privileges in schema public
  grant usage, select on sequences to anon, authenticated, service_role;
