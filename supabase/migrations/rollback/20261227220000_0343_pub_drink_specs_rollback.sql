-- This loses the ingredients of every mixed drink a pub wrote down. Each such
-- drink goes back to showing no cost. Deploy the previous app first.
begin;
drop function if exists public.save_pub_drink_spec(text, text[], uuid[], uuid, text, jsonb, integer);
drop table if exists public.pub_drink_specs;
commit;
