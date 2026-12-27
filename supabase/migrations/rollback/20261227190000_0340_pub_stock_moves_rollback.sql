-- Rollback for 0340. This removes every pub's record of deliveries, waste,
-- sales and corrections. Each line keeps its last count in `pub_stock_lines`,
-- so a pub then holds what it last counted.
--
-- ROLL BACK 0342 FIRST. Its `move_pub_supplier_order` writes to this table,
-- so with 0340 rolled back alone every receive raises "relation does not exist".
begin;

drop function if exists public.pub_stock_moved(text[], uuid[]);
drop function if exists public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb);
drop function if exists public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer, bigint, boolean);
drop table if exists public.pub_stock_moves;
alter table public.pub_stock_lines drop column if exists counted_seq;

commit;
