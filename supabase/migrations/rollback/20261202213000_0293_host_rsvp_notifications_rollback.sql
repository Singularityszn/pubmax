-- Removes the host RSVP reply and push target reads. Replies and Plan push preferences remain.
begin;

drop function public.plan_push_account_web_targets(uuid);
drop function public.save_plan_invite_rsvp_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer);

commit;
