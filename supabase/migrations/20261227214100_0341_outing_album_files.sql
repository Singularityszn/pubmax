-- Reserve a file before upload. Only the guest write can keep it beyond the upload window.
create table public.outing_album_files (
  id uuid primary key,
  owner_id uuid references auth.users(id) on delete set null,
  delete_after timestamptz default (now() + interval '1 hour')
);
create index outing_album_owner on public.outing_album_files(owner_id);
create index outing_album_cleanup on public.outing_album_files(delete_after) where delete_after is not null;
alter table public.outing_album_files enable row level security;
revoke all on public.outing_album_files from public, anon, authenticated, service_role;
grant select, delete, insert (id, owner_id) on public.outing_album_files to service_role;

-- Guest deletion also runs for account and date cascades. The Storage API owns the bytes.
create function pubmax_private.track_outing_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  prior uuid[] := '{}';
  current_ids uuid[] := '{}';
  added uuid;
begin
  if tg_op <> 'INSERT' then
    prior := array(select (p->>'id')::uuid from jsonb_array_elements(old.payload #> '{activity,photos}') p);
  end if;
  if tg_op <> 'DELETE' then
    current_ids := array(select (p->>'id')::uuid from jsonb_array_elements(new.payload #> '{activity,photos}') p);
    foreach added in array current_ids loop
      if not (added = any(prior)) then
        update public.outing_album_files set delete_after = null
          where id = added and owner_id = new.user_id and delete_after > clock_timestamp() + interval '1 minute';
        if not found then raise exception 'Missing outing upload'; end if;
      end if;
    end loop;
  end if;
  if cardinality(prior) > 0 then
    update public.outing_album_files set delete_after = now() where id = any(prior) and not (id = any(current_ids));
  end if;
  return null;
end $$;
revoke all on function pubmax_private.track_outing_photos() from public, anon, authenticated;
create trigger track_outing_photos after insert or update of payload or delete on pubmax_private.outing_guests
  for each row execute function pubmax_private.track_outing_photos();
