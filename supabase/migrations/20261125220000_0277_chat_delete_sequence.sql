begin;

lock table public.messages in access exclusive mode;
lock table public.conversation_deletions in access exclusive mode;

create table pubmax_private.message_visibility_counters (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  last_sequence bigint not null
);
revoke all on table pubmax_private.message_visibility_counters from public, anon, authenticated, service_role;
alter table public.messages add column visibility_sequence bigint;
with ordered as (
  select id, row_number() over (partition by conversation_id order by created_at, id) as seq
  from public.messages
)
update public.messages m set visibility_sequence = ordered.seq
from ordered where m.id = ordered.id;
insert into pubmax_private.message_visibility_counters (conversation_id, last_sequence)
select conversation_id, max(visibility_sequence) from public.messages group by conversation_id;
alter table public.messages alter column visibility_sequence set default 0;
alter table public.messages alter column visibility_sequence set not null;
alter table public.messages add column visibility_sequence_text text
  generated always as (visibility_sequence::text) stored;
create unique index messages_conversation_visibility_idx on public.messages (conversation_id, visibility_sequence desc);

alter table public.conversation_deletions add column deleted_sequence bigint not null default 0;
update public.conversation_deletions d set deleted_sequence = coalesce((
  select max(m.visibility_sequence) from public.messages m
  where m.conversation_id = d.conversation_id and m.created_at <= d.deleted_at
), 0);
alter table public.conversation_deletions add column deleted_sequence_text text
  generated always as (deleted_sequence::text) stored;

create function public.assign_message_visibility_sequence() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into pubmax_private.message_visibility_counters (conversation_id, last_sequence)
    values (new.conversation_id, 1)
    on conflict (conversation_id) do update
      set last_sequence = pubmax_private.message_visibility_counters.last_sequence + 1
    returning last_sequence into new.visibility_sequence;
  return new;
end;
$$;
revoke all on function public.assign_message_visibility_sequence() from public, anon, authenticated, service_role;
create trigger zz_messages_visibility_sequence before insert on public.messages
for each row execute function public.assign_message_visibility_sequence();

create table pubmax_private.conversation_message_reads (
  conversation_id uuid references public.conversations(id) on delete cascade,
  handle text not null,
  seen_sequences int8multirange not null,
  primary key (conversation_id, handle)
);
revoke all on table pubmax_private.conversation_message_reads from public, anon, authenticated, service_role;

create function public.record_conversation_message_page(p_conversation_id uuid, p_handle text, p_first_id uuid, p_last_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  first_sequence bigint;
  last_sequence bigint;
begin
  select visibility_sequence into first_sequence from public.messages
    where conversation_id = p_conversation_id and id = p_first_id;
  select visibility_sequence into last_sequence from public.messages
    where conversation_id = p_conversation_id and id = p_last_id;
  if first_sequence is null or last_sequence is null or first_sequence > last_sequence then return; end if;
  insert into pubmax_private.conversation_message_reads (conversation_id, handle, seen_sequences)
    values (p_conversation_id, p_handle, pg_catalog.int8multirange(pg_catalog.int8range(first_sequence, last_sequence, '[]')))
  on conflict (conversation_id, handle) do update
    set seen_sequences = pubmax_private.conversation_message_reads.seen_sequences + excluded.seen_sequences
    where not (pubmax_private.conversation_message_reads.seen_sequences @> excluded.seen_sequences);
end;
$$;
revoke all on function public.record_conversation_message_page(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_conversation_message_page(uuid, text, uuid, uuid) to service_role;

-- Older callers cannot safely choose a timestamp boundary after this migration.
revoke execute on function public.delete_conversation_for_viewer(uuid, text, timestamptz) from service_role;
create function public.delete_conversation_through_message(p_conversation_id uuid, p_handle text, p_message_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  boundary bigint := 0;
  boundary_at timestamptz := pg_catalog.now();
  lowest_unseen_sequence bigint;
begin
  if p_message_id is not null then
    select visibility_sequence, created_at into boundary, boundary_at
      from public.messages where conversation_id = p_conversation_id and id = p_message_id;
    if not found then return false; end if;
  end if;
  select min(m.visibility_sequence) into lowest_unseen_sequence
    from public.messages m
    left join public.conversation_deletions d on d.conversation_id = m.conversation_id and d.handle = p_handle
    left join pubmax_private.conversation_message_reads r on r.conversation_id = m.conversation_id and r.handle = p_handle
    where m.conversation_id = p_conversation_id
      and m.visibility_sequence > coalesce(d.deleted_sequence, 0)
      and m.visibility_sequence <= boundary
      and not coalesce(r.seen_sequences @> m.visibility_sequence, false);
  if lowest_unseen_sequence is not null then return false; end if;
  insert into public.conversation_deletions (conversation_id, handle, deleted_at, deleted_sequence)
    values (p_conversation_id, p_handle, boundary_at, boundary)
  on conflict (conversation_id, handle) do update
    set deleted_sequence = greatest(public.conversation_deletions.deleted_sequence, excluded.deleted_sequence),
        deleted_at = greatest(public.conversation_deletions.deleted_at, excluded.deleted_at);
  return true;
end;
$$;
revoke all on function public.delete_conversation_through_message(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.delete_conversation_through_message(uuid, text, uuid) to service_role;
commit;
