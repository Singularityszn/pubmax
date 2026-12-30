-- An operator invites one account to work at one pub. Losing the claim ends
-- its grants. Staff never become operators or enter a pub's list of writers.
begin;

create table public.pub_staff (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.venue_operators(id) on delete cascade,
  keeper_id uuid not null references auth.users(id) on delete cascade,
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  account_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('manager', 'bartender')),
  accepted boolean not null default false,
  unique (venue_id, account_id)
);
create index pub_staff_claim_idx on public.pub_staff (claim_id);
create index pub_staff_account_idx on public.pub_staff (account_id);
create index pub_staff_keeper_idx on public.pub_staff (keeper_id);
alter table public.pub_staff enable row level security;
create policy pub_staff_client_deny on public.pub_staff as restrictive
  for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_staff from public, anon, authenticated, service_role;
grant select on public.pub_staff to service_role;

-- A new canonical claim can supersede an alias without updating it.
-- Serialize publication of the new row with use of the old claim, and
-- retire obsolete grants so the new operator can invite the member again.
create function pubmax_private.retire_alias_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.account_id = new.account_id and old.venue_id = new.venue_id then return new; end if;
    -- An update already owns the claim row. Do not wait in reverse lock order.
    if not pg_try_advisory_xact_lock(hashtextextended(new.account_id, 34801)) then
      raise exception 'Operator claim in use' using errcode='40001';
    end if;
  else
    perform pg_advisory_xact_lock(hashtextextended(new.account_id, 34801));
  end if;
  delete from public.pub_staff s where s.venue_id = new.venue_id
    and s.keeper_id::text = new.account_id and s.claim_id <> new.id;
  return new;
end $$;
revoke all on function pubmax_private.retire_alias_staff() from public, anon, authenticated, service_role;
create trigger pub_staff_new_claim after insert or update of account_id, venue_id on public.venue_operators
  for each row execute function pubmax_private.retire_alias_staff();

-- Take claims in a consistent order before a grant. A canonical claim wins
-- even when an older venue id still has a verified row.
create function pubmax_private.shift_claim(p_venues text[], p_account uuid)
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended(p_account::text, 34801));
  select case when c.verification_state = 'verified' then c.id end into v_id
  from public.venue_operators c where c.account_id=p_account::text and c.venue_id=any(p_venues)
  order by array_position(p_venues, c.venue_id) limit 1 for share;
  return v_id;
end $$;
revoke all on function pubmax_private.shift_claim(text[],uuid) from public, anon, authenticated;

create function public.manage_pub_staff(p_venues text[], p_actor uuid, p_action text, p_id uuid,
  p_account uuid default null, p_role text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  v_claim uuid;
begin
  if p_actor is null or p_venues[1] is null or p_id is null then return false; end if;
  if p_action = 'invite' then
    if pubmax_private.shift_claim(p_venues, p_actor) is distinct from p_id or
       p_account is null or p_account = p_actor or
       pubmax_private.shift_claim(p_venues, p_account) is not null then return false; end if;
    insert into public.pub_staff(claim_id, venue_id, account_id, role)
      values(p_id, p_venues[1], p_account, p_role) on conflict do nothing;
  elsif p_action = 'remove' then
    if pubmax_private.shift_claim(p_venues, p_actor) is null then return false; end if;
    delete from public.pub_staff where id=p_id and venue_id=p_venues[1];
  elsif p_action = 'leave' then
    delete from public.pub_staff where id=p_id and venue_id=p_venues[1] and account_id=p_actor;
  elsif p_action = 'accept' then
    select keeper_id, claim_id into v_owner, v_claim from public.pub_staff
      where id=p_id and venue_id=p_venues[1] and account_id=p_actor;
    if not found or pubmax_private.shift_claim(p_venues, v_owner) is distinct from v_claim then return false; end if;
    update public.pub_staff set accepted=true
      where id=p_id and venue_id=p_venues[1] and account_id=p_actor and claim_id=v_claim;
  else
    return false;
  end if;
  return found;
end $$;
revoke all on function public.manage_pub_staff(text[],uuid,text,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.manage_pub_staff(text[],uuid,text,uuid,uuid,text) to service_role;


create function public.guard_pub_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'venue_operators' then
    delete from public.pub_staff where claim_id = old.id;
    return new;
  end if;
  select account_id::uuid into new.keeper_id from public.venue_operators where id = new.claim_id and verification_state = 'verified'
    and account_id <> new.account_id::text for share;
  if not found then raise exception 'No verified operator' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.venue_id, 348));
  if (select count(*) from public.pub_staff where venue_id = new.venue_id) >= 60 then
    raise exception 'Staff limit reached' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger pub_staff_invitation before insert on public.pub_staff
  for each row execute function public.guard_pub_staff();
create trigger pub_staff_end after update on public.venue_operators
  for each row when (new.verification_state <> 'verified' or new.account_id <> old.account_id or new.venue_id <> old.venue_id)
  execute function public.guard_pub_staff();

-- A tab belongs to its operator even after a member of staff leaves. A stock
-- move already carries the personal attribution, with ON DELETE SET NULL.
create function public.pub_staff_move_author() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.written_by := coalesce(nullif(current_setting('pubmaxx.shift_actor', true), '')::uuid, new.written_by);
  return new;
end $$;
create trigger pub_staff_move_author before insert on public.pub_stock_moves
  for each row execute function public.pub_staff_move_author();

-- Recheck the exact grant at write time. Taking the grant and the claim FOR
-- SHARE orders removal against a write already in flight. A new invitation
-- has a different id and cannot revive a stale write.
create function public.work_pub_shift(p_grant uuid, p_actor uuid, p_venue_ids text[], p_writers uuid[], p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  keeper uuid;
  staff_role text;
  opened public.pub_tabs;
  previous_actor text;
  answer jsonb;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended(a.id::text, 34801))
    from unnest(p_writers) a(id) order by a.id;
  perform 1 from public.venue_operators c where c.venue_id = any(p_venue_ids) order by c.id for share;
  select array_agg(o.account_id::uuid) into p_writers from (
    select distinct on (c.account_id) c.account_id, c.verification_state
    from public.venue_operators c where c.venue_id = any(p_venue_ids) and c.account_id::uuid = any(p_writers)
    order by c.account_id, array_position(p_venue_ids, c.venue_id)
  ) o where o.verification_state = 'verified';
  select c.account_id::uuid, s.role into keeper, staff_role
    from public.pub_staff s join public.venue_operators c on c.id = s.claim_id
    where s.id = p_grant and s.account_id = p_actor and s.accepted and s.venue_id = p_venue_ids[1]
      and c.id = pubmax_private.shift_claim(p_venue_ids, s.keeper_id) and c.verification_state = 'verified' and c.account_id::uuid = any(p_writers)
    for share of c, s;
  if not found then raise exception 'No current shift' using errcode = '42501'; end if;
  if p_action = 'open' then
    select * into opened from public.open_pub_tab(p_venue_ids[1], p_venue_ids, p_writers, keeper,
      p_input->>'p_label', (p_input->>'p_max')::integer, (p_input->>'p_key')::uuid);
    if not found then return null; end if;
    return to_jsonb(opened);
  end if;

  -- Supabase rejects a custom SET clause on the function. Scope the actor
  -- to this write so the next move in the transaction keeps its own author.
  previous_actor := current_setting('pubmaxx.shift_actor', true);
  perform set_config('pubmaxx.shift_actor', p_actor::text, true);
  if p_action = 'change' then
    answer := public.change_pub_tab_stock(p_venue_ids, p_writers, keeper,
      (p_input->>'p_id')::uuid, (p_input->>'p_revision')::integer, p_input->>'p_status', p_input->'p_lines',
      (p_input->>'p_key')::uuid, p_input->'p_pours');
  elsif p_action = 'count' and staff_role = 'manager' then
    answer := to_jsonb(public.count_pub_stock_line(p_venue_ids[1], p_venue_ids, p_writers, keeper,
      (p_input->>'p_line_id')::uuid, p_input->>'p_line_key', (p_input->>'p_tenths')::integer,
      (p_input->>'p_seen')::bigint, false, p_input->>'p_key'));
  else
    raise exception 'Not on this shift' using errcode = '42501';
  end if;
  perform set_config('pubmaxx.shift_actor', coalesce(previous_actor, ''), true);
  return answer;
end $$;

revoke all on function public.guard_pub_staff(), public.pub_staff_move_author(),
  public.work_pub_shift(uuid, uuid, text[], uuid[], text, jsonb) from public, anon, authenticated;
grant execute on function public.work_pub_shift(uuid, uuid, text[], uuid[], text, jsonb) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_staff from posthog_reader;
    revoke all on function pubmax_private.retire_alias_staff() from posthog_reader;
    revoke all on function public.manage_pub_staff(text[],uuid,text,uuid,uuid,text),
      pubmax_private.shift_claim(text[],uuid) from posthog_reader;
    revoke all on function public.guard_pub_staff(), public.pub_staff_move_author(),
      public.work_pub_shift(uuid, uuid, text[], uuid[], text, jsonb) from posthog_reader;
  end if;
end $$;

commit;
