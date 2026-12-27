-- Drops all unconfirmed votes and confirmation markers. Chosen Plan times stay saved.
begin;
drop trigger refuse_cancelled_plan_reply on public.plan_invite_rsvps;
drop function pubmax_private.guard_cancelled_invite_reply();
drop function public.cancel_repeat_plan(uuid,uuid,text,text,timestamptz,text[],text);
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname='pubmax-prune-plan-time-votes';
end $$;
drop trigger plan_change_retires_time_vote on public.plans;
drop trigger plan_departure_retires_time_vote on public.plan_crew_members;
drop function pubmax_private.retire_plan_time_vote();
drop function public.plan_time_vote_atomic(uuid,uuid,text,text,uuid,text,timestamptz[],integer,timestamptz);
drop table pubmax_private.plan_time_ballots;
drop table pubmax_private.plan_time_polls;
commit;
