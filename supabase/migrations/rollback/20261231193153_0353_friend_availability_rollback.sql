-- Disable PUBMAX_FRIEND_AVAILABILITY first. Rollback erases every shared date and audience.
begin;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'pubmax-prune-friend-availability';
end $$;
drop trigger retire_departed_availability on public.profiles;
drop trigger retire_blocked_availability on public.social_blocks;
drop function pubmax_private.retire_friend_availability();
drop function public.replace_friend_availability(uuid, uuid, uuid[], date[], text);
drop function public.friend_availability_for(uuid);
drop table pubmax_private.friend_availability;
commit;
