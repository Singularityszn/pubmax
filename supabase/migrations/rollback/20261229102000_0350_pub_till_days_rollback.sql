-- Drops daily reports, reconciliation, tab pour history and till-only deductions.
-- Physical counts and tab stock moves remain. Reimporting needs the original
-- exports. Existing tab servings will have unknown costs after a reapply.
begin;
drop function if exists public.record_till_round(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb,uuid);
drop function if exists public.save_pub_till_day(text,text[],uuid[],uuid,date,jsonb,jsonb,uuid[],text);
drop function if exists public.pub_till_cost_version(text[],uuid[],date);
drop trigger if exists pub_till_waste_change on public.pub_stock_moves;
drop function if exists pubmax_private.till_waste_change();
drop trigger if exists pub_till_cost_change on public.pub_cost_lines;
drop trigger if exists pub_till_cost_change on public.pub_cost_settings;
drop trigger if exists pub_till_cost_change on public.pub_drink_costs;
drop trigger if exists pub_till_cost_change on public.pub_drink_specs;
drop trigger if exists pub_till_team_change on public.venue_operators;
drop function if exists pubmax_private.till_team_change();
drop trigger if exists pub_till_lost_tab on public.pub_tabs;
drop function if exists public.pub_till_lost_tab();
drop function if exists public.pub_till_tabs_match(text[],date,uuid[]);
drop function if exists public.pub_till_waste_unknown(text[],uuid[],date);
drop table if exists pubmax_private.pub_till_start;
drop function if exists public.pub_till_pours(uuid[]);
drop trigger if exists pub_till_sale on public.pub_stock_moves;
drop trigger if exists pub_till_rounds on public.pub_tabs;
drop function if exists public.pub_till_record_sale();
drop function if exists public.pub_till_remember_rounds();
alter table if exists public.pub_tabs drop column if exists till_rounds;
drop function if exists public.pub_till_differences(uuid[],timestamptz,timestamptz);
delete from public.pub_stock_moves where kind = 'sale' and key like 'till:%';
drop trigger if exists pub_till_waste_gap on public.pub_stock_lines;
drop function if exists public.pub_till_record_waste_gap();
drop table if exists public.pub_till_days, public.pub_till_saved_days, public.pub_till_waste_gaps;
commit;
