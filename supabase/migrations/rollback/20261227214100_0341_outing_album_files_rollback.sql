-- Removes album file tracking. Close albums and drain Storage cleanup first or the bytes would be orphaned.
do $$
begin
  if exists (select from public.outing_album_files) then raise exception 'Drain outing album files first'; end if;
end $$;
drop trigger track_outing_photos on pubmax_private.outing_guests;
drop function pubmax_private.track_outing_photos();
drop table public.outing_album_files;
