-- Removes story records, views and reports. Remove their private storage objects before rollback.
begin;
drop function public.social_stories_for_cleanup(integer);
drop function public.review_social_story(uuid, text);
drop function public.social_stories_for_review();
drop function public.read_social_story_viewers(uuid, uuid);
drop function public.act_on_social_story(uuid, uuid, text);
drop function public.complete_social_story_upload(uuid, uuid, text);
drop function public.read_social_stories(uuid, uuid);
drop table public.social_story_activity;
drop table public.social_stories;
commit;
