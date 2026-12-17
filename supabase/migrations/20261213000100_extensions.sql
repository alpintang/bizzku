-- Phase 1 · extensions used across the schema.
create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;
create extension if not exists pgtap with schema extensions;

-- Asia/Kuala_Lumpur is the display and business-day timezone.
-- Postgres already knows this zone; the helper is in 0003_functions.sql.
