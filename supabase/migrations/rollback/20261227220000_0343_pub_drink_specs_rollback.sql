-- This loses the ingredients of every mixed drink a pub wrote down. Each such
-- drink goes back to showing no cost. Deploy the previous app first.
begin;
drop table if exists public.pub_drink_specs;
commit;
