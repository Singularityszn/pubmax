-- Drops online activity and every saved visibility choice. Apply application rollback first.

begin;

drop trigger if exists aaa_message_online_delete on auth.users;
drop function if exists pubmax_private.delete_message_online_before_archive();
drop function if exists public.message_online_read(uuid);
drop index if exists public.message_online_sent_idx;
drop function if exists public.message_online_beat(uuid);
drop function if exists public.message_online_set_visible(uuid, boolean);
drop table if exists public.message_online_status;

commit;
