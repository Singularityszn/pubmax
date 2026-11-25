-- Removes Plan alert consent and ownership links. Public registrations stay.
begin;

drop function public.plan_push_targets(uuid);
alter table public.push_tokens drop column owner_session_id, drop column owner_profile_id;

commit;
