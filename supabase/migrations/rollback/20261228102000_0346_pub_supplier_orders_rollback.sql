-- Rollback for 0346. This removes every pub's supplier orders. The deliveries
-- that received orders added to the stock record stay, so what a pub holds
-- does not change.
--
-- THIS ONE GOES BEFORE THE 0344 ROLLBACK. `move_pub_supplier_order` writes to
-- the 0344 table, so it must be gone before that table is.
begin;

drop function if exists public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb);
drop function if exists public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, text, integer);
drop function if exists public.pub_orders_for_stock(text[], uuid[], integer);
drop table if exists public.pub_supplier_orders;
drop function if exists public.pub_supplier_order_lines_ok(jsonb);
drop function if exists public.pub_order_packs(jsonb, integer);

commit;
