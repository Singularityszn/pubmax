-- Rollback for 0345. This removes every pub's tabs and what they sold.
begin;

drop function if exists public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb, uuid);
drop function if exists public.open_pub_tab(text, text[], uuid[], uuid, text, integer, uuid);
drop table if exists public.pub_tabs;
drop function if exists public.pub_tab_lines_valid(jsonb);

commit;
