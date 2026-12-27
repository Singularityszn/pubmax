-- Rollback for 0333. This removes every pub's stock list and its counts.
begin;

drop table if exists public.pub_stock_lines;

commit;
