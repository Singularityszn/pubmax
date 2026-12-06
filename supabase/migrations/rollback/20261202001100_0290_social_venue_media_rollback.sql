-- Removes the pub media reader and index. Existing posts and media remain intact.
begin;

drop function if exists public.read_social_venue_posts(uuid,text,integer);
drop index if exists public.social_posts_exact_venue_feed_idx;

commit;
