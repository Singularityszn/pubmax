begin;
drop function public.save_plan_account_invite_reply(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer,uuid);
drop function public.redeem_plan_account_invite_seat_atomic(uuid,text,uuid,text,text,timestamptz,text,text,uuid,text,text);
drop function public.join_plan_account_seat_atomic(uuid,uuid,text,text,timestamptz,boolean,text,text,uuid,text,text);
drop function pubmax_private.reconcile_account_invite_seat(uuid,uuid,text,timestamptz);
drop table public.plan_account_join_requests;
commit;
