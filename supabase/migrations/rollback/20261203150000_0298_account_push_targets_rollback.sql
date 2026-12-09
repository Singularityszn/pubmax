begin;

drop function if exists public.claim_plan_start_alert(uuid, text, text, timestamptz);
drop table if exists public.plan_start_alerts;
drop function if exists public.plan_push_permitted_targets(uuid, uuid[]);
drop function if exists public.account_push_targets(uuid[]);

commit;
