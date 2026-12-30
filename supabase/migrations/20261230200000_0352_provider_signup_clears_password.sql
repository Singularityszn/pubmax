-- 0352: a provider sign-up can clear a password without a proof.
-- Captain applies. Agents ship SQL only.
--
-- 0330 asks for a proof whenever encrypted_password changes. GoTrue sets it to
-- null in the transaction that creates a Google, Apple or Microsoft account, so
-- 0330 rolled back every new provider sign-up.
--
-- Only the clear is allowed. Setting any password still spends a proof, also in
-- a transaction that cleared it first, because the trigger fires per update.

begin;

create or replace function pubmax_private.guard_account_password_change()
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
  -- GoTrue clears the password when a Google, Apple or Microsoft identity joins
  -- an unconfirmed account, which includes every new one. No password is no key.
  if coalesce(new.encrypted_password, '') = '' then
    return null;
  end if;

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

commit;
