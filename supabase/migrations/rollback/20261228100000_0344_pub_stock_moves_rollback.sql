-- Rollback for 0344. This removes every pub's record of deliveries, waste,
-- sales and corrections. Each line keeps its last count in `pub_stock_lines`,
-- so a pub then holds what it last counted.
--
-- ROLL BACK 0346 FIRST. Its `move_pub_supplier_order` writes to this table,
-- so with 0344 rolled back alone every receive would raise "relation does not
-- exist". This file raises and changes nothing while the orders table is there.
begin;

do $$
begin
  if to_regclass('public.pub_supplier_orders') is not null then
    raise exception 'Roll back 0346 first: supplier orders still write to the stock record.';
  end if;
end $$;

drop function if exists public.pub_stock_moved(text[], uuid[]);
drop function if exists public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb);
drop function if exists public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, text, integer, bigint, boolean, text);
drop trigger if exists pub_stock_lines_key_changed on public.pub_stock_lines;
drop function if exists public.pub_stock_line_key_changed();
drop table if exists public.pub_stock_moves;
drop trigger if exists pub_stock_lines_count_guard on public.pub_stock_lines;
drop function if exists public.pub_stock_line_count_guard();
alter table public.pub_stock_lines drop column if exists counted_seq;

commit;
