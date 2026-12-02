-- Drops RSVP Activity history. The replies and Plan push preferences remain.
begin;

drop function public.plan_push_account_web_targets(uuid);
drop function public.save_plan_invite_rsvp_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer);

delete from public.notifications where kind in ('rsvp_going', 'rsvp_maybe', 'rsvp_declined');
alter table public.notifications
  drop constraint notifications_kind_chk,
  add constraint notifications_kind_chk check (kind in (
    'follow', 'reaction', 'comment', 'crawl_save', 'crew_join_request', 'crew_join_accepted'
  ));

commit;
