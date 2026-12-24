-- This loses every confirmed visit, every guest's points, every reward a pub
-- set and every record of a reward given. Deploy the previous app first.
begin;
drop function if exists public.use_pub_visit_code(text, text[], uuid);
drop table if exists public.pub_visit_codes;
drop table if exists public.pub_reward_uses;
drop table if exists public.pub_visits;
drop table if exists public.pub_rewards;
commit;
