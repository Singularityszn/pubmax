-- Rollback for 0340. This removes every pub's record of deliveries, waste,
-- sales and corrections. Each line keeps its last count in `pub_stock_lines`,
-- so a pub then holds what it last counted.
begin;

drop function if exists public.pub_stock_moved(text[], uuid[]);
drop function if exists public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb);
drop function if exists public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer);
drop table if exists public.pub_stock_moves;

commit;
