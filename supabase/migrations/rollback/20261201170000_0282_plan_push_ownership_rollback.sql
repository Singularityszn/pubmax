-- This removes all Plan push device bindings and their ordering history.
begin;
drop function if exists public.plan_push_targets(uuid);
drop function if exists public.plan_push_write_owner(text, text, text, uuid, uuid, uuid, bigint, bigint, uuid, uuid, uuid);
drop table if exists public.plan_push_session_generations;
drop table if exists public.plan_push_owners;
drop table if exists public.plan_push_claims;
commit;
