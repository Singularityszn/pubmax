-- 0330: a password mutation spends one server-issued proof.
-- Captain applies. Agents ship SQL only.
--
-- A browser session can call GoTrue's user endpoint directly. The old account
-- flow checked the current password in one request, discarded that password
-- grant, then changed the password with the original browser session. A copied
-- session could skip the check and turn temporary access into a password.
--
-- The proof below is minted only through a service-role RPC. It is bound to the
-- auth user, the GoTrue session retained after the change, and one mutation id.
-- A deferred trigger checks it after GoTrue writes both the hash and the
-- metadata, before the transaction commits. Direct GoTrue calls, proof
-- replay, another account, another session and another mutation all fail.

begin;

create table pubmax_private.account_password_change_proofs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  session_id uuid,
  purpose text not null check (purpose in ('account', 'recovery', 'operator')),
  proof_hash text not null check (proof_hash ~ '^[a-f0-9]{64}$'),
  mutation_id uuid not null,
  expires_at timestamptz not null,
  check ((purpose = 'operator') = (session_id is null))
);

comment on table pubmax_private.account_password_change_proofs is
  'Short-lived, single-use authority for one password hash update. No API role can read or write it directly.';

alter table pubmax_private.account_password_change_proofs enable row level security;
revoke all on table pubmax_private.account_password_change_proofs from public, anon, authenticated, service_role;
create index account_password_change_proofs_expiry_idx
  on pubmax_private.account_password_change_proofs (expires_at);

create function public.authorize_account_password_change(
  p_user_id uuid,
  p_session_id uuid,
  p_purpose text,
  p_mutation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proof text;
begin
  if p_user_id is null
    or p_mutation_id is null
    or p_purpose not in ('account', 'recovery', 'operator')
    or ((p_purpose = 'operator') <> (p_session_id is null))
  then
    raise exception 'Invalid password change authority.' using errcode = '22023';
  end if;

  if p_purpose <> 'operator' and not exists (
    select 1
    from auth.sessions session
    where session.id = p_session_id
      and session.user_id = p_user_id
      and (session.not_after is null or session.not_after > pg_catalog.clock_timestamp())
  ) then
    raise exception 'Password change session is not active.' using errcode = '42501';
  end if;

  v_proof := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');

  delete from pubmax_private.account_password_change_proofs proof
  where proof.expires_at < pg_catalog.clock_timestamp();

  insert into pubmax_private.account_password_change_proofs (
    user_id,
    session_id,
    purpose,
    proof_hash,
    mutation_id,
    expires_at
  ) values (
    p_user_id,
    p_session_id,
    p_purpose,
    pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(v_proof, 'UTF8'), 'sha256'),
      'hex'
    ),
    p_mutation_id,
    pg_catalog.clock_timestamp() + interval '1 minute'
  )
  on conflict (user_id) do update set
    session_id = excluded.session_id,
    purpose = excluded.purpose,
    proof_hash = excluded.proof_hash,
    mutation_id = excluded.mutation_id,
    expires_at = excluded.expires_at;

  return pg_catalog.jsonb_build_object(
    'proof', v_proof,
    'sessionId', p_session_id,
    'purpose', p_purpose,
    'mutationId', p_mutation_id
  );
end;
$$;

comment on function public.authorize_account_password_change(uuid, uuid, text, uuid) is
  'Mints one short-lived password mutation proof. Account and recovery proofs require the retained active session; operator proofs are for the service-role QA seed only.';

revoke all on function public.authorize_account_password_change(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.authorize_account_password_change(uuid, uuid, text, uuid) to service_role;

create function pubmax_private.guard_account_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_marker jsonb;
  v_proof text;
  v_session_id uuid;
  v_purpose text;
  v_mutation_id uuid;
  v_consumed uuid;
begin
  -- GoTrue can write the password and metadata in separate statements.
  -- NEW only contains the row as it was at the password statement.
  select coalesce(
    u.raw_app_meta_data -> 'pubmax_password_change',
    u.raw_user_meta_data -> 'pubmax_password_change'
  ) into v_marker
  from auth.users u
  where u.id = new.id;

  v_proof := v_marker ->> 'proof';
  v_purpose := v_marker ->> 'purpose';

  begin
    v_session_id := nullif(v_marker ->> 'sessionId', '')::uuid;
    v_mutation_id := (v_marker ->> 'mutationId')::uuid;
  exception when invalid_text_representation then
    raise exception 'Password change requires fresh proof.' using errcode = '42501';
  end;

  if v_proof is null
    or v_proof !~ '^[a-f0-9]{64}$'
    or v_purpose not in ('account', 'recovery', 'operator')
    or ((v_purpose = 'operator') <> (v_session_id is null))
  then
    raise exception 'Password change requires fresh proof.' using errcode = '42501';
  end if;

  delete from pubmax_private.account_password_change_proofs proof
  where proof.user_id = new.id
    and proof.session_id is not distinct from v_session_id
    and proof.purpose = v_purpose
    and proof.mutation_id = v_mutation_id
    and proof.proof_hash = pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(v_proof, 'UTF8'), 'sha256'),
      'hex'
    )
    and proof.expires_at >= pg_catalog.clock_timestamp()
    and (
      proof.purpose = 'operator'
      or exists (
        select 1
        from auth.sessions session
        where session.id = proof.session_id
          and session.user_id = proof.user_id
          and (session.not_after is null or session.not_after > pg_catalog.clock_timestamp())
      )
    )
  returning proof.user_id into v_consumed;

  if v_consumed is null then
    raise exception 'Password change requires fresh proof.' using errcode = '42501';
  end if;

  update auth.users
  set raw_app_meta_data = raw_app_meta_data - 'pubmax_password_change',
      raw_user_meta_data = raw_user_meta_data - 'pubmax_password_change'
  where id = new.id;
  return null;
end;
$$;

comment on function pubmax_private.guard_account_password_change() is
  'Consumes the one-use proof before a password change commits and removes its transient metadata marker.';

revoke all on function pubmax_private.guard_account_password_change() from public, anon, authenticated, service_role;

drop trigger if exists guard_account_password_change on auth.users;
create constraint trigger guard_account_password_change
  after update of encrypted_password on auth.users
  deferrable initially deferred
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password)
  execute function pubmax_private.guard_account_password_change();

commit;
