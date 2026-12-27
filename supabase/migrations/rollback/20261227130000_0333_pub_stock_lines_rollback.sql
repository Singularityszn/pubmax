-- Rollback for 0333. This removes every pub's stock list and its counts.
begin;

drop function if exists public.add_pub_stock_lines(text, text[], text[], text, jsonb, integer);
drop table if exists public.pub_stock_lines;

commit;
