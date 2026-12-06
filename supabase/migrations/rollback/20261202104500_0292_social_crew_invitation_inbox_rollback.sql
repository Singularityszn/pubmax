-- Removes the inbox read. Invitations and decisions remain recorded.
begin;
drop function if exists public.read_social_crew_pending_invitations(uuid, uuid, uuid);
commit;
