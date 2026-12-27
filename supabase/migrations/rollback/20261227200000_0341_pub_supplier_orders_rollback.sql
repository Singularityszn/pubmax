-- Rollback for 0341. This removes every pub's supplier orders. The deliveries
-- that received orders added to the stock record stay, so what a pub holds
-- does not change.
begin;

drop function if exists public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb);
drop function if exists public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, integer);
drop table if exists public.pub_supplier_orders;

commit;
