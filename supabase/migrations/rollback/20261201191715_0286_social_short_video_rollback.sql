begin;

drop function public.create_social_short_video_post(
  uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric
);

-- Keep existing clips addressable and satisfy the original caption constraint.
update public.social_posts set body = 'Video'
  where has_video and body = '' and photo_media_id is null;
alter table public.social_posts drop constraint social_posts_video_photo_exclusive;
alter table public.social_posts drop constraint social_posts_content_check;
alter table public.social_posts drop column has_video;
alter table public.social_posts add constraint social_posts_content_check
  check (body <> '' or photo_media_id is not null);
alter table public.social_video_uploads drop column source_cleanup_due;

commit;
