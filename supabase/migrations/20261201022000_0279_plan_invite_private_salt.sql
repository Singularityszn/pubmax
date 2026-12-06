begin;

lock table public.plan_invites in access exclusive mode;

create table pubmax_private.plan_invite_salt (
  singleton boolean primary key default true check (singleton),
  salt bytea not null
);
insert into pubmax_private.plan_invite_salt (salt) values (extensions.gen_random_bytes(32));

-- Preserve the pre-migration digest for rollback. Only the database owner
-- can read it, including for links created after this migration.
create table pubmax_private.plan_invite_rollback_digests (
  invite_id uuid primary key references public.plan_invites(id) on delete cascade,
  digest text not null
);
alter table pubmax_private.plan_invite_salt enable row level security;
alter table pubmax_private.plan_invite_rollback_digests enable row level security;
revoke all on pubmax_private.plan_invite_salt, pubmax_private.plan_invite_rollback_digests
  from public, anon, authenticated, service_role;

create function pubmax_private.plan_invite_storage_hash(digest text)
returns text language sql stable strict security invoker set search_path = '' as $$
  select encode(extensions.hmac(convert_to(digest, 'UTF8'), salt, 'sha256'), 'hex')
  from pubmax_private.plan_invite_salt;
$$;
revoke all on function pubmax_private.plan_invite_storage_hash(text) from public, anon, authenticated, service_role;

insert into pubmax_private.plan_invite_rollback_digests (invite_id, digest)
select id, token_hash from public.plan_invites;

update public.plan_invites set token_hash = pubmax_private.plan_invite_storage_hash(token_hash);

alter function public.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz) set schema pubmax_private;
alter function public.consume_plan_invite_atomic(uuid,text,timestamptz) set schema pubmax_private;
alter function public.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz) set schema pubmax_private;
alter function public.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text) set schema pubmax_private;
alter function public.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz) set schema pubmax_private;

revoke all on function
  pubmax_private.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz),
  pubmax_private.consume_plan_invite_atomic(uuid,text,timestamptz),
  pubmax_private.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz),
  pubmax_private.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text),
  pubmax_private.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz)
from public, anon, authenticated, service_role;

create function public.create_plan_invite_atomic(
  p_plan_id uuid, p_invite_id uuid, p_created_by_member_id uuid, p_token_hash text,
  p_idempotency_key text, p_created_at timestamptz, p_expires_at timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  result := pubmax_private.create_plan_invite_atomic(
    p_plan_id, p_invite_id, p_created_by_member_id, pubmax_private.plan_invite_storage_hash(p_token_hash),
    p_idempotency_key, p_created_at, p_expires_at
  );
  if result->>'code' = 'created' then
    insert into pubmax_private.plan_invite_rollback_digests (invite_id, digest) values (p_invite_id, p_token_hash);
  end if;
  return result #- '{row,token_hash}';
end;
$$;

create function public.consume_plan_invite_atomic(p_plan_id uuid, p_token_hash text, p_redeemed_at timestamptz)
returns jsonb language sql security definer set search_path = '' as $$
  select pubmax_private.consume_plan_invite_atomic(
    p_plan_id, pubmax_private.plan_invite_storage_hash(p_token_hash), p_redeemed_at
  ) #- '{row,token_hash}';
$$;

create function public.redeem_plan_invite_atomic(
  p_plan_id uuid, p_invite_token_hash text, p_member_id uuid, p_member_name text,
  p_member_token_hash text, p_joined_at timestamptz
) returns text language sql security definer set search_path = '' as $$
  select pubmax_private.redeem_plan_invite_atomic(
    p_plan_id, pubmax_private.plan_invite_storage_hash(p_invite_token_hash),
    p_member_id, p_member_name, p_member_token_hash, p_joined_at
  );
$$;

-- The account-bound join calls this function with the original digest. Its
-- request fingerprints and existing idempotency keys therefore stay valid.
create function public.redeem_plan_invite_idempotent_atomic(
  p_plan_id uuid, p_invite_token_hash text, p_member_id uuid, p_member_name text,
  p_member_token_hash text, p_joined_at timestamptz, p_idempotency_key_hash text, p_request_hash text
) returns text language sql security definer set search_path = '' as $$
  select pubmax_private.redeem_plan_invite_idempotent_atomic(
    p_plan_id, pubmax_private.plan_invite_storage_hash(p_invite_token_hash),
    p_member_id, p_member_name, p_member_token_hash, p_joined_at, p_idempotency_key_hash, p_request_hash
  );
$$;

create function public.upgrade_plan_member_invite_atomic(
  p_plan_id uuid, p_invite_token_hash text, p_member_token_hash text, p_redeemed_at timestamptz
) returns text language sql security definer set search_path = '' as $$
  select pubmax_private.upgrade_plan_member_invite_atomic(
    p_plan_id, pubmax_private.plan_invite_storage_hash(p_invite_token_hash), p_member_token_hash, p_redeemed_at
  );
$$;

create function public.plan_invite_id_for_digest(p_plan_id uuid, p_token_hash text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.plan_invites
  where plan_id = p_plan_id and token_hash = pubmax_private.plan_invite_storage_hash(p_token_hash);
$$;

revoke all on function
  public.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz),
  public.consume_plan_invite_atomic(uuid,text,timestamptz),
  public.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz),
  public.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text),
  public.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz),
  public.plan_invite_id_for_digest(uuid,text)
from public, anon, authenticated;
grant execute on function
  public.create_plan_invite_atomic(uuid,uuid,uuid,text,text,timestamptz,timestamptz),
  public.consume_plan_invite_atomic(uuid,text,timestamptz),
  public.redeem_plan_invite_atomic(uuid,text,uuid,text,text,timestamptz),
  public.redeem_plan_invite_idempotent_atomic(uuid,text,uuid,text,text,timestamptz,text,text),
  public.upgrade_plan_member_invite_atomic(uuid,text,text,timestamptz),
  public.plan_invite_id_for_digest(uuid,text)
to service_role;

commit;
