-- This rollback permanently deletes every stored pub count. They cannot be rebuilt.
begin;
do $$ begin
  if to_regprocedure('cron.unschedule(bigint)') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'pubmax-prune-venue-daily-counts';
  end if;
end $$;
drop function public.record_venue_daily_count(text, text);
drop table public.venue_daily_counts;
commit;
