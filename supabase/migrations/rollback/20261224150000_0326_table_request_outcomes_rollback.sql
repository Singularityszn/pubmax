-- This loses every answer a pub gave to a table request and every record of
-- whether a group came. The requests themselves stay. Deploy the previous app
-- first, because the business page reads these columns.
begin;
drop function if exists public.answer_table_request(uuid, text[], text, text);
drop index if exists public.table_requests_came_idx;
alter table public.table_requests
  drop constraint if exists table_requests_outcome_check,
  drop constraint if exists table_requests_outcome_stamp_check,
  drop column if exists outcome,
  drop column if exists outcome_at;
commit;
