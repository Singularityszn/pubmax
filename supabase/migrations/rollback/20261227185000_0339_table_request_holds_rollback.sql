-- This loses which area a pub kept for each table request. The requests and
-- the areas stay. Deploy the previous app first.
begin;
drop function if exists public.hold_table_request(uuid, text[], uuid, uuid);
drop index if exists public.table_requests_area_idx;
alter table public.table_requests drop column if exists area_id;
commit;
