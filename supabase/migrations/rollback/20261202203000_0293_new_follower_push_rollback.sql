-- Drops the saved New followers choice. Message alert settings and bindings remain.
begin;

drop function public.new_follower_push_targets(uuid);

alter table public.message_notification_preferences drop column new_followers;

commit;
