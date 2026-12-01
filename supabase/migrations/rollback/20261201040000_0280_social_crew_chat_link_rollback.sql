-- Rollback removes saved chat links and their edit revisions.
drop function if exists public.set_social_crew_chat_link(uuid, uuid, uuid, text, integer);
drop function if exists public.read_social_crew_chat_link(uuid, uuid, uuid);
alter table public.social_crews drop column if exists chat_link_revision, drop column if exists chat_link;
