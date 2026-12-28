-- Rollback for 0345. This removes every pub's tabs and what they sold.
-- The function of 0347 changes a tab through `change_pub_tab`, so it goes too, with the index it reads by. Then 0347
-- applies again after 0345 with or without its own rollback. The stock moves that tabs booked stay.
begin;

drop function if exists public.change_pub_tab_stock(text[], uuid[], uuid, uuid, integer, text, jsonb, uuid, jsonb);
drop index if exists public.pub_stock_moves_tab_key_idx;
drop function if exists public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb, uuid);
drop function if exists public.open_pub_tab(text, text[], uuid[], uuid, text, integer, uuid);
drop table if exists public.pub_tabs;
drop function if exists public.pub_tab_lines_valid(jsonb);

commit;
