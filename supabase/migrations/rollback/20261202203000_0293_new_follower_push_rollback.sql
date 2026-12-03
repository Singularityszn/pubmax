-- Removes follower delivery targeting. Message alert settings and bindings remain.
begin;

drop function public.new_follower_push_targets(uuid);

commit;
