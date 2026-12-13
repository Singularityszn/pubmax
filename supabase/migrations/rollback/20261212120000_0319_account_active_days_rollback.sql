-- This rollback permanently deletes the stored account activity days.
begin;
do $$ begin
  if to_regprocedure('cron.unschedule(bigint)') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'pubmax-prune-account-active-days';
  end if;
end $$;
drop trigger n_account_activity_before_archive on auth.users;
drop function pubmax_private.delete_account_activity_before_archive();
drop function public.account_activity_metrics();
drop function public.record_account_active_day(uuid, text, text, text);
drop table public.account_active_days;
drop table pubmax_private.account_activity_start;
commit;
