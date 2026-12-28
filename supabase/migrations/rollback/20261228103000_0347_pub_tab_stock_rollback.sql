-- Rollback for 0347. Tab changes go back to `change_pub_tab` and book no stock. It removes no tab and no stock move
-- that three decimals can hold. The app needs no rollback first: when it cannot find `change_pub_tab_stock` it calls
-- `change_pub_tab`.
--
-- WHAT IT COSTS. The record of stock moves goes back to three decimals of a tenth. Each sale and each put-back of a
-- tab is rounded there, so a line's figure can move by up to 0.0005 of a tenth for each tab move after its last count.
-- A tab move smaller than that would round to nothing, which the table refuses, so it is removed. The next count of a
-- line sets its figure right.
--
-- A drink that went on a tab before this rollback and comes off after it puts nothing back, in the app or by this
-- file. Count the lines the open tabs poured from.
begin;

drop function if exists public.change_pub_tab_stock(text[], uuid[], uuid, uuid, integer, text, jsonb, uuid, jsonb);
do $$
begin
  if to_regclass('public.pub_stock_moves') is not null then
    delete from public.pub_stock_moves where kind <> 'count' and round(tenths, 3) = 0;
    alter table public.pub_stock_moves alter column tenths type numeric(8, 3);
  end if;
end $$;

commit;
