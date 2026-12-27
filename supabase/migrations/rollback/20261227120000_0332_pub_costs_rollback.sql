-- This loses every supplier cost a pub confirmed, every link from a drink to
-- its cost and each pub's waste setting. Deploy the previous app first.
begin;
drop table if exists public.pub_cost_settings;
drop table if exists public.pub_drink_costs;
drop table if exists public.pub_cost_lines;
commit;
