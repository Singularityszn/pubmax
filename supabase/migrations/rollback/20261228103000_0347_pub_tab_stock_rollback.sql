-- Rollback for 0347. Tab changes go back to `change_pub_tab` and book no stock. It removes no tab and no stock move,
-- and it changes no column: it drops the function and the index that the function read by. The app needs no rollback first: when it cannot find `change_pub_tab_stock` it calls
-- `change_pub_tab`.
--
-- A drink that went on a tab before this rollback and comes off after it puts nothing back, in the app or by this
-- file. Count the lines the open tabs poured from.
begin;

drop function if exists public.change_pub_tab_stock(text[], uuid[], uuid, uuid, integer, text, jsonb, uuid, jsonb);
drop index if exists public.pub_stock_moves_tab_key_idx;

commit;
