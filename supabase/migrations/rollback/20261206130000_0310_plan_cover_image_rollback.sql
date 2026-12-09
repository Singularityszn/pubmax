-- COST: every Plan loses its cover. The photo objects stay in the private
-- bucket under plan-covers/ and nothing names them afterwards. Before you run
-- this, read the keys (select cover_object_key from public.plans where
-- cover_object_key is not null) and remove those objects through the Storage
-- API. Plans, stops, seats and arrivals are preserved.
begin;
drop function if exists public.set_plan_cover(uuid,text,text);
alter table public.plans drop column if exists cover_object_key;
commit;
