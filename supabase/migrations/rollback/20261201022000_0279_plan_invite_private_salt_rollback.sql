-- Restores the previous digest format and removes the private salt.
begin;

lock table public.plan_invites in access exclusive mode;

update public.plan_invites invite
set token_hash = backup.digest
from pubmax_private.plan_invite_rollback_digests backup
where invite.id = backup.invite_id;

drop function public.plan_invite_id_for_digest(uuid,text);
drop function public.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz);
drop function public.consume_plan_invite_atomic(uuid,text,timestamptz);
drop function public.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz);
drop function public.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text);
drop function public.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz);

alter function pubmax_private.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz) set schema public;
alter function pubmax_private.consume_plan_invite_atomic(uuid,text,timestamptz) set schema public;
alter function pubmax_private.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz) set schema public;
alter function pubmax_private.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text) set schema public;
alter function pubmax_private.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz) set schema public;

grant execute on function
  public.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz),
  public.consume_plan_invite_atomic(uuid,text,timestamptz),
  public.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz),
  public.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text),
  public.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz)
to service_role;

drop function pubmax_private.plan_invite_storage_hash(text);
drop table pubmax_private.plan_invite_rollback_digests;
drop table pubmax_private.plan_invite_salt;

commit;
