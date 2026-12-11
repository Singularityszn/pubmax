-- Removes every invite and acceptance receipt. Existing follows remain ordinary follows.
begin;
drop function public.write_add_link_invite(uuid,text,text,text);
drop trigger zz_add_link_block_lock on public.social_blocks;
drop function public._lock_add_link_block();
drop function public._lock_add_link_pair(uuid,uuid);
drop table public.add_link_accepts;
drop table public.add_link_invites;
commit;
