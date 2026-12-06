-- L = the leaver (a...), S = a stayer (b...), T = a third person (c...).
insert into auth.users (id) values
  ('a0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000001'),
  ('c0000000-0000-4000-8000-000000000001');
insert into public.profiles (id, user_id, handle, display_name, bio, founding_member_number) values
  ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'leaver305', 'Lee Leaver', 'bio', 7),
  ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'stayer305', 'Sam Stayer', 'bio', 8),
  ('c0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'third305', 'Tia Third', 'bio', 9);
insert into public.profile_handle_aliases (profile_id, handle, is_current, retired_at) values
  ('a0000000-0000-4000-8000-000000000002', 'leaver305', true, null),
  ('b0000000-0000-4000-8000-000000000002', 'stayer305', true, null);

-- Account and profile lanes keyed on the auth user.
insert into public.adult_self_assertions (user_id) values ('a0000000-0000-4000-8000-000000000001');
insert into public.private_account_identities (user_id, date_of_birth) values ('a0000000-0000-4000-8000-000000000001', '1990-01-01');
insert into pubmax_private.account_password_set (user_id) values ('a0000000-0000-4000-8000-000000000001');
insert into pubmax_private.founding_member_renumber_0190 (profile_id, old_number) values ('a0000000-0000-4000-8000-000000000002', 70);
insert into pubmax_private.price_point_writes (profile_id, venue_id, written_at, price_pennies, refresh_bonus)
  values ('a0000000-0000-4000-8000-000000000002', 'venue-1', now(), 500, false);
insert into public.diary_entries (owner_user_id, venue_id, venue_name, visited_on) values ('a0000000-0000-4000-8000-000000000001', 'venue-1', 'The Pub', '2026-11-01');
insert into public.external_social_accounts (owner_id, provider, mode, account_kind, refresh_status, upstream_revocation_state)
  values ('a0000000-0000-4000-8000-000000000001', 'x', 'manual', 'personal', 'not_applicable', 'not_applicable');
insert into public.social_oauth_states (nonce_hash, owner_id, provider, redirect_uri, code_verifier, expires_at)
  values (repeat('a', 64), 'a0000000-0000-4000-8000-000000000001', 'x', 'https://x.test/cb', 'secret-verifier', now() + interval '1 hour');
insert into public.message_notification_preferences (user_id) values ('a0000000-0000-4000-8000-000000000001');
insert into public.message_push_subscriptions (endpoint_hash, user_id, session_id, token)
  values (repeat('b', 64), 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'push-token-secret');
insert into public.plan_push_owners (token_hash, token, platform, user_id, session_id, sequence)
  values (repeat('c', 64), 'plan-push-secret', 'ios', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 1);
insert into public.plan_push_session_generations (token_hash, session_id, user_id, generation)
  values (repeat('c', 64), 'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1);
insert into public.nearby_visits (user_id, venue_id) values ('a0000000-0000-4000-8000-000000000001', 'venue-1');
insert into public.night_profiles (owner_id) values ('a0000000-0000-4000-8000-000000000001');
insert into public.price_alert_preferences (user_id, area, threshold_pence, token) values ('a0000000-0000-4000-8000-000000000001', 'soho', 500, 'alert-token');
insert into public.price_alert_claims (user_id, event_id, area, alert_day) values ('a0000000-0000-4000-8000-000000000001', 'event-1', 'soho', '2026-12-01');
insert into public.price_trust_events (id, evidence_fingerprint, venue_id, category, observation_ids) values ('d0000000-0000-4000-8000-000000000002', 'fp-1', 'venue-1', 'beer', array['o1']);
insert into public.price_trust_credits (user_id, trust_event_id) values ('a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002');
insert into public.pub_list_night_drafts (id, owner_user_id, venue_ids, source_url, source_platform, source_handle) values ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', array['venue-1'], 'https://tiktok.test/x', 'tiktok', 'leaver305');
insert into public.pub_pals (id, owner_id, name, appearance, personality, voice) values ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'Pal', '{}', '{}', '{}');
insert into public.pub_pal_tool_turns (owner_id, conversation_id, payload, expires_at) values ('a0000000-0000-4000-8000-000000000001', 'conv_abcdefgh', '{}', now() + interval '1 day');
insert into public.pub_pal_voice_grants (id, owner_id, usage_month, prepaid_minutes) values ('d0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '2026-12-01', 5);
insert into public.pub_pal_voice_usage (owner_id, usage_month) values ('a0000000-0000-4000-8000-000000000001', '2026-12-01');
insert into public.table_requests (requester_user_id, venue_id, requester_name, party_size, requested_date, requested_time, contact_kind, contact_value)
  values ('a0000000-0000-4000-8000-000000000001', 'venue-1', 'Lee', 6, '2026-12-20', '19:00', 'email', 'lee@example.test');
insert into public.venue_corrections (owner_user_id, venue_id, kind) values ('a0000000-0000-4000-8000-000000000001', 'venue-1', 'hours');
insert into public.venue_submissions (id, owner_user_id, name, address) values ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'New Pub', '1 High St');
insert into public.venue_submission_files (submission_id, owner_user_id, object_key, kind, content_type, byte_size, sha256)
  values ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001',
          'venue-submissions/a0000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000006/a.jpg', 'image', 'image/jpeg', 10, repeat('d', 64));

-- Night memories, moments and a shared Night Story the leaver hosts.
insert into public.night_memories (id, owner_id, title) values ('d0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 'Night');
insert into public.night_moments (id, memory_id, owner_id, kind, caption) values ('d0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 'quote', 'words');
insert into public.night_stories (id, memory_id, host_editor_id, title) values ('d0000000-0000-4000-8000-000000000012', 'd0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 'Story');
insert into public.night_story_contributors (story_id, profile_id, role) values ('d0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001', 'host');
insert into public.night_moment_consents (story_id, moment_id, owner_id) values ('d0000000-0000-4000-8000-000000000012', 'd0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001');
insert into public.night_story_publish_proposals (id, story_id, requested_by, moment_ids, visibility, token_hash, expires_at)
  values ('d0000000-0000-4000-8000-000000000013', 'd0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001', array['d0000000-0000-4000-8000-000000000011'::uuid], 'public', repeat('e', 64), now() + interval '1 day');

-- Kept contributions: prices and reports, under the current handle and an older one.
insert into public.pint_drops (id, venue_id, handle, price_gbp) values
  ('d0000000-0000-4000-8000-000000000020', 'venue-1', 'leaver305', 5.50),
  ('d0000000-0000-4000-8000-000000000021', 'venue-1', 'oldleaver305', 5.60),
  ('d0000000-0000-4000-8000-000000000022', 'venue-1', 'stayer305', 5.70);
insert into public.structured_visit_reports (id, venue_id, handle, visited_at) values
  ('d0000000-0000-4000-8000-000000000023', 'venue-1', 'leaver305', '2026-11-01');
insert into public.weather_recommendations (id, venue_id, condition, reason, contributor_handle, actor_hash) values
  ('d0000000-0000-4000-8000-000000000024', 'venue-1', 'warm', 'great garden', 'leaver305', 'hash-1');
insert into public.community_prices (id, venue_id, drink_category, price_pennies, actor, contributor_handle) values
  ('d0000000-0000-4000-8000-000000000025', 'venue-1', 'beer', 550, 'profile:a0000000-0000-4000-8000-000000000002', 'leaver305');
insert into public.community_price_reports (community_price_id, actor_hash, reason) values ('d0000000-0000-4000-8000-000000000025', 'hash-2', 'wrong');
insert into public.price_confirms (venue_id, price_pennies, actor) values ('venue-1', 550, 'profile:a0000000-0000-4000-8000-000000000002');
insert into public.deal_prices (venue_id, drink_category, drink, measure, measure_label, price_pennies, days, starts_at, ends_at, actor)
  values ('venue-1', 'beer', 'Lager', 'pint', '', 400, array[1,2]::smallint[], '17:00', '19:00', 'profile:a0000000-0000-4000-8000-000000000002');
insert into public.venue_ratings (venue_id, handle, rating) values ('venue-1', 'leaver305', 4);
insert into public.drink_ratings (drink_ref, handle, rating) values ('drink-1', 'leaver305', 4);
-- The same person under the old handle: these keys collide once both handles become one pseudonym.
insert into public.venue_ratings (venue_id, handle, rating, created_at) values ('venue-1', 'oldleaver305', 2, now() - interval '40 days');
insert into public.drink_ratings (drink_ref, handle, rating, created_at) values ('drink-1', 'oldleaver305', 2, now() - interval '40 days');
insert into public.weather_recommendations (id, venue_id, condition, reason, contributor_handle, actor_hash, submitted_at) values
  ('d0000000-0000-4000-8000-00000000002a', 'venue-1', 'warm', 'an older tip', 'oldleaver305', 'hash-3', now() - interval '40 days');
insert into public.structured_visit_reports (id, venue_id, handle, visited_at) values
  ('d0000000-0000-4000-8000-00000000002b', 'venue-1', 'oldleaver305', '2026-11-01');
insert into public.pint_drops (id, venue_id, handle, price_gbp, price_day, created_at) values
  ('d0000000-0000-4000-8000-00000000002c', 'venue-2', 'leaver305', 5.10, '2026-11-02', now()),
  ('d0000000-0000-4000-8000-00000000002d', 'venue-2', 'oldleaver305', 5.20, '2026-11-02', now() - interval '40 days');
insert into public.kitchen_reports (venue_id, state, reporter_user_id) values ('venue-1', 'open', 'a0000000-0000-4000-8000-000000000001');
insert into public.venue_occupancy_reports (id, venue_id, level, reporter_user_id) values ('d0000000-0000-4000-8000-000000000026', 'venue-1', 'full', 'a0000000-0000-4000-8000-000000000001');
insert into public.regular_night_reports (id, venue_id, kind, weekday, photo_key, reporter_user_id, expires_at)
  values ('d0000000-0000-4000-8000-000000000027', 'venue-1', 'quiz', 2,
          'regular-night-boards/d0000000-0000-4000-8000-000000000027/d0000000-0000-4000-8000-000000000027.jpg',
          'a0000000-0000-4000-8000-000000000001', now() + interval '30 days');
insert into public.regular_night_report_still_on (report_id, user_id) values ('d0000000-0000-4000-8000-000000000027', 'a0000000-0000-4000-8000-000000000001');

-- Personal lanes keyed on the profile.
insert into public.check_ins (author_id, handle, expires_at) values ('a0000000-0000-4000-8000-000000000002', 'leaver305', now() + interval '1 hour');
insert into public.crawl_stories (author_id, author_handle, title, slug) values ('a0000000-0000-4000-8000-000000000002', 'leaver305', 'Crawl', 'crawl-305');
insert into public.follows (follower_id, followee_id) values
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002'),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002');
insert into public.saved_pubs (profile_id, venue_id) values ('a0000000-0000-4000-8000-000000000002', 'venue-1');
insert into public.saved_lists (profile_id, name) values ('a0000000-0000-4000-8000-000000000002', 'Faves');
insert into public.saved_list_follows (follower_profile_id, list_owner_profile_id, list_name) values
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'Theirs'),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'Faves');
insert into public.social_blocks (blocker_profile_id, blocked_profile_id) values ('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002');
insert into public.social_mutes (muter_profile_id, muted_profile_id) values ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002');
insert into public.wanteds (owner_actor, venue_kind, venue_id) values ('profile:a0000000-0000-4000-8000-000000000002', 'curated', 'venue-1');
insert into public.step_out_nudge_prefs (owner_actor, enabled, subscription_token) values ('profile:a0000000-0000-4000-8000-000000000002', true, 'nudge-token');
insert into public.pub_presence (handle, venue_id, actor_hash) values ('leaver305', 'venue-1', 'hash-3');
insert into public.notifications (recipient_handle, actor_handle, kind) values ('stayer305', 'leaver305', 'follow'), ('leaver305', 'stayer305', 'follow');
insert into public.social_pub_rankings (author_profile_id, venue_id, band, rank_key) values ('a0000000-0000-4000-8000-000000000002', 'venue-1', 'loved', 1);
insert into public.venue_photos (id, author_actor, author_profile_id, venue_id, object_key, width, height)
  values ('d0000000-0000-4000-8000-000000000030', 'profile:a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'venue-1',
          'venue-photos/venue-1/d0000000-0000-4000-8000-000000000030.jpg', 10, 10);
insert into public.profile_cover_photos (id, profile_id, position, generation, object_key)
  values ('d0000000-0000-4000-8000-000000000031', 'a0000000-0000-4000-8000-000000000002', 1, 'd0000000-0000-4000-8000-000000000032',
          'covers/a0000000-0000-4000-8000-000000000002/d0000000-0000-4000-8000-000000000032/cover.jpg');
insert into public.private_social_staff_roles (id, profile_id, display_name, role) values ('f0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'Lee', 'product_staff');

-- Social: the leaver's posts with media, the stayer's post, and interactions both ways.
insert into public.social_post_media (id, generation, owner_profile_id, object_key, sha256, width, height, byte_size)
  values ('d0000000-0000-4000-8000-000000000040', 'd0000000-0000-4000-8000-000000000041', 'a0000000-0000-4000-8000-000000000002',
          'social/d0000000-0000-4000-8000-000000000040/d0000000-0000-4000-8000-000000000041/image.jpg', repeat('f', 64), 10, 10, 100);
insert into public.social_posts (id, author_profile_id, author_handle, kind, visibility, comment_policy, body, photo_media_id, photo_alt_text, moderated_at) values
  ('d0000000-0000-4000-8000-000000000042', 'a0000000-0000-4000-8000-000000000002', 'leaver305', 'standard', 'public', 'open', 'my post', 'd0000000-0000-4000-8000-000000000040', 'alt', now()),
  ('d0000000-0000-4000-8000-000000000043', 'b0000000-0000-4000-8000-000000000002', 'stayer305', 'standard', 'public', 'open', 'their post', null, null, now());
insert into public.social_post_media_uploads (media_id, generation, owner_profile_id, object_key, sha256, width, height, byte_size)
  values ('d0000000-0000-4000-8000-000000000044', 'd0000000-0000-4000-8000-000000000045', 'a0000000-0000-4000-8000-000000000002',
          'social/d0000000-0000-4000-8000-000000000044/d0000000-0000-4000-8000-000000000045/image.jpg', repeat('f', 64), 10, 10, 100);
insert into public.social_post_extra_photos (media_id, post_id, owner_profile_id, position, object_key, sha256, width, height, byte_size, alt_text)
  values ('d0000000-0000-4000-8000-000000000046', 'd0000000-0000-4000-8000-000000000042', 'a0000000-0000-4000-8000-000000000002', 2,
          'social-extra/d0000000-0000-4000-8000-000000000046/image.jpg', repeat('f', 64), 10, 10, 100, 'alt');
insert into public.social_video_uploads (id, owner_profile_id, object_key, content_type, declared_bytes)
  values ('d0000000-0000-4000-8000-000000000047', 'a0000000-0000-4000-8000-000000000002', 'social-video/d0000000-0000-4000-8000-000000000047/video.mp4', 'video/mp4', 100);
insert into public.social_posts (id, author_profile_id, author_handle, kind, visibility, comment_policy, body, moderated_at)
  values ('d0000000-0000-4000-8000-00000000004b', 'a0000000-0000-4000-8000-000000000002', 'leaver305', 'standard', 'public', 'open', 'video post', now());
insert into public.social_post_videos (post_id, author_profile_id, upload_id, object_key, content_type, byte_size, reviewed_at)
  values ('d0000000-0000-4000-8000-00000000004b', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000047',
          'social-video/d0000000-0000-4000-8000-000000000047/video.mp4', 'video/mp4', 100, now());
insert into public.social_post_create_requests (author_profile_id, idempotency_key, request_digest, post_id)
  values ('a0000000-0000-4000-8000-000000000002', 'create-key-000000001', repeat('1', 64), 'd0000000-0000-4000-8000-000000000042');
insert into public.social_post_remove_requests (author_profile_id, idempotency_key, post_id)
  values ('a0000000-0000-4000-8000-000000000002', 'remove-key-000000001', 'd0000000-0000-4000-8000-000000000043');
insert into public.social_post_reviews (post_id, author_profile_id, rating) values ('d0000000-0000-4000-8000-000000000042', 'a0000000-0000-4000-8000-000000000002', 4);
insert into public.social_post_edit_audit (post_id, actor_profile_id, from_mutation_version, to_mutation_version, changed_fields, previous_digest, next_digest) values
  ('d0000000-0000-4000-8000-000000000042', 'a0000000-0000-4000-8000-000000000002', 0, 1, array['body'], repeat('2', 64), repeat('3', 64)),
  ('d0000000-0000-4000-8000-000000000043', 'a0000000-0000-4000-8000-000000000002', 0, 1, array['body'], repeat('2', 64), repeat('3', 64));
insert into public.social_post_tag_proposals (id, post_id, media_id, author_profile_id, target_profile_id) values
  ('d0000000-0000-4000-8000-000000000048', 'd0000000-0000-4000-8000-000000000042', 'd0000000-0000-4000-8000-000000000040', 'a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000049', 'd0000000-0000-4000-8000-000000000043', null, 'b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-00000000004a', 'd0000000-0000-4000-8000-000000000043', null, 'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002');
insert into public.social_post_tag_events (proposal_id, actor_profile_id, action) values
  ('d0000000-0000-4000-8000-000000000048', 'a0000000-0000-4000-8000-000000000002', 'propose'),
  ('d0000000-0000-4000-8000-00000000004a', 'a0000000-0000-4000-8000-000000000002', 'audience_change');
insert into public.social_cheers (post_id, actor_profile_id) values
  ('d0000000-0000-4000-8000-000000000043', 'a0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000042', 'b0000000-0000-4000-8000-000000000002');
insert into public.social_saves (post_id, actor_profile_id) values ('d0000000-0000-4000-8000-000000000043', 'a0000000-0000-4000-8000-000000000002');
insert into public.social_reposts (post_id, actor_profile_id, actor_handle) values ('d0000000-0000-4000-8000-000000000043', 'a0000000-0000-4000-8000-000000000002', 'leaver305');
insert into public.social_comments (id, post_id, author_profile_id, author_handle, body, idempotency_key_hash, payload_digest) values
  ('d0000000-0000-4000-8000-000000000050', 'd0000000-0000-4000-8000-000000000043', 'a0000000-0000-4000-8000-000000000002', 'leaver305', 'my comment', repeat('4', 64), repeat('4', 64)),
  ('d0000000-0000-4000-8000-000000000051', 'd0000000-0000-4000-8000-000000000043', 'b0000000-0000-4000-8000-000000000002', 'stayer305', 'their comment', repeat('5', 64), repeat('5', 64));
insert into public.social_quotes (id, source_post_id, author_profile_id, author_handle, body, visibility, idempotency_key_hash, payload_digest)
  values ('d0000000-0000-4000-8000-000000000052', 'd0000000-0000-4000-8000-000000000043', 'a0000000-0000-4000-8000-000000000002', 'leaver305', 'my quote', 'public', repeat('6', 64), repeat('6', 64));
insert into public.social_notifications (recipient_profile_id, actor_profile_id, kind, source_post_id) values
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'cheer', 'd0000000-0000-4000-8000-000000000043'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'cheer', 'd0000000-0000-4000-8000-000000000042');
insert into public.social_stories (id, author_profile_id, kind, request_digest) values ('d0000000-0000-4000-8000-000000000053', 'a0000000-0000-4000-8000-000000000002', 'photo', repeat('7', 64));
insert into public.social_stories (id, author_profile_id, kind, request_digest) values ('d0000000-0000-4000-8000-000000000054', 'b0000000-0000-4000-8000-000000000002', 'photo', repeat('8', 64));
insert into public.social_story_activity (story_id, viewer_profile_id) values ('d0000000-0000-4000-8000-000000000054', 'a0000000-0000-4000-8000-000000000002');
insert into public.pint_drop_with_tags (drop_id, tagger_profile_id, tagger_handle, target_profile_id, target_handle) values
  ('d0000000-0000-4000-8000-000000000022', 'b0000000-0000-4000-8000-000000000002', 'stayer305', 'a0000000-0000-4000-8000-000000000002', 'leaver305');

-- Moderation evidence: a report they filed, a report about them, illegal-content evidence, a lifecycle event.
insert into public.social_content_reports (id, reporter_profile_id, content_kind, content_id, reason) values
  ('d0000000-0000-4000-8000-000000000060', 'a0000000-0000-4000-8000-000000000002', 'post', 'd0000000-0000-4000-8000-000000000043', 'spam'),
  ('d0000000-0000-4000-8000-000000000061', 'b0000000-0000-4000-8000-000000000002', 'post', 'd0000000-0000-4000-8000-000000000042', 'harassment');
insert into public.private_social_staff_roles (id, profile_id, display_name, role) values ('f0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'Mod', 'moderator');
insert into public.profile_cover_illegal_evidence (cover_id, profile_id, object_key, decision_category, decided_by, report_count, report_actors)
  values ('d0000000-0000-4000-8000-000000000062', 'a0000000-0000-4000-8000-000000000002', 'evidence/x.jpg', 'terrorism', 'f0000000-0000-4000-8000-000000000001', 1, array['x']);
insert into public.social_post_media_lifecycle_events (media_id, post_id, actor_profile_id, action, retention_expires_at)
  values ('d0000000-0000-4000-8000-000000000040', 'd0000000-0000-4000-8000-000000000042', 'a0000000-0000-4000-8000-000000000002', 'detached', now() + interval '90 days');

-- Social product accounts and their audit.
insert into public.private_social_accounts (id, clerk_user_id, profile_id, supabase_user_id) values
  ('e0000000-0000-4000-8000-000000000001', 'clerk_l', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001'),
  ('e0000000-0000-4000-8000-000000000002', 'clerk_s', 'b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001');
insert into public.private_social_account_audit (product_account_id, action) values ('e0000000-0000-4000-8000-000000000001', 'migration_bound');
insert into public.social_account_moderation_audit (social_account_id, profile_handle, action, reason, staff_display_name)
  values ('e0000000-0000-4000-8000-000000000001', 'leaver305', 'suspend', 'spam run', 'Mod');
insert into public.referral_erasure_blocks (user_id_hash) values (repeat('9', 64));

-- Leagues: one shared with the stayer, one alone.
insert into public.leagues (id, name, owner_user_id, invite_code) values
  ('d0000000-0000-4000-8000-000000000070', 'Shared', 'a0000000-0000-4000-8000-000000000001', 'ABCDEFGH'),
  ('d0000000-0000-4000-8000-000000000071', 'Alone', 'a0000000-0000-4000-8000-000000000001', 'ABCDEFGJ');
insert into public.league_members (league_id, user_id, profile_id) values
  ('d0000000-0000-4000-8000-000000000070', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000070', 'b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002');

-- Plans: P1 they run with the stayer, P2 they run alone, P3 the stayer runs with them.
insert into public.plans (id, title, start_time, owner_user_id, invite_token, night_context) values
  ('d0000000-0000-4000-8000-000000000080', 'Shared plan', now() + interval '1 day', 'a0000000-0000-4000-8000-000000000001', repeat('a', 32), '{"note":"private words"}'),
  ('d0000000-0000-4000-8000-000000000081', 'Solo plan', now() + interval '1 day', 'a0000000-0000-4000-8000-000000000001', repeat('b', 32), null),
  ('d0000000-0000-4000-8000-000000000082', 'Their plan', now() + interval '1 day', 'b0000000-0000-4000-8000-000000000001', repeat('c', 32), null);
insert into public.plan_stops (plan_id, venue_id, venue_name, position)
  values ('d0000000-0000-4000-8000-000000000080', 'venue-1', 'The Pub', 0);
insert into public.plan_crew_members (id, plan_id, name, token_hash, user_id, usual_drink, social_account_id) values
  ('d0000000-0000-4000-8000-000000000083', 'd0000000-0000-4000-8000-000000000080', 'Lee', repeat('1', 64), 'a0000000-0000-4000-8000-000000000001', 'beer', null),
  ('d0000000-0000-4000-8000-000000000084', 'd0000000-0000-4000-8000-000000000080', 'Sam', repeat('2', 64), 'b0000000-0000-4000-8000-000000000001', null, null),
  ('d0000000-0000-4000-8000-000000000085', 'd0000000-0000-4000-8000-000000000081', 'Lee', repeat('3', 64), 'a0000000-0000-4000-8000-000000000001', null, null),
  ('d0000000-0000-4000-8000-000000000086', 'd0000000-0000-4000-8000-000000000082', 'Sam', repeat('4', 64), 'b0000000-0000-4000-8000-000000000001', null, 'e0000000-0000-4000-8000-000000000002'),
  ('d0000000-0000-4000-8000-000000000087', 'd0000000-0000-4000-8000-000000000082', 'Lee', repeat('5', 64), 'a0000000-0000-4000-8000-000000000001', 'wine', 'e0000000-0000-4000-8000-000000000001');
insert into public.plan_account_join_requests (plan_id, key_hash, request_hash, user_id, member_id)
  values ('d0000000-0000-4000-8000-000000000082', repeat('6', 64), repeat('7', 64), 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000087');

insert into public.plan_constraints (id, plan_id, member_id, kind, value, priority, idempotency_key, created_at) values
  ('d0000000-0000-4000-8000-0000000000c0', 'd0000000-0000-4000-8000-000000000080', 'd0000000-0000-4000-8000-000000000083', 'other', 'private constraint', 'required', 'constraint', now()),
  ('d0000000-0000-4000-8000-0000000000c3', 'd0000000-0000-4000-8000-000000000080', 'd0000000-0000-4000-8000-000000000084', 'other', 'stayer constraint', 'preference', 'stayer-constraint', now());
update public.plan_constraints set resolved_by_member_id = 'd0000000-0000-4000-8000-000000000083', resolution_evidence = '{"note":"private evidence"}' where id = 'd0000000-0000-4000-8000-0000000000c3';
insert into public.plan_route_proposals (id, plan_id, proposed_by_member_id, expected_route_revision, stops, reason, idempotency_key, created_at) values
  ('d0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-000000000080', 'd0000000-0000-4000-8000-000000000083', 1, '[{"venueId":"venue-1","venueName":"private stop","position":0}]', 'private reason', 'proposal', now());
insert into public.plan_route_proposals (id, plan_id, proposed_by_member_id, expected_route_revision, stops, reason, idempotency_key, created_at) values
  ('d0000000-0000-4000-8000-0000000000c4', 'd0000000-0000-4000-8000-000000000080', 'd0000000-0000-4000-8000-000000000084', 1, '[{"venueId":"venue-1","venueName":"The Pub","position":0}]', 'stayer reason', 'stayer-proposal', now());
insert into public.plan_votes (id, plan_id, proposal_id, member_id, value, idempotency_key, created_at) values
  ('d0000000-0000-4000-8000-0000000000c2', 'd0000000-0000-4000-8000-000000000080', 'd0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-000000000084', 'approve', 'vote', now());

-- A crew on the stayer's plan that the leaver belongs to.
insert into public.social_crews (id, plan_id, owner_account_id) values ('d0000000-0000-4000-8000-000000000090', 'd0000000-0000-4000-8000-000000000082', 'e0000000-0000-4000-8000-000000000002');
insert into public.social_crew_members (crew_id, social_account_id, plan_member_id, role) values
  ('d0000000-0000-4000-8000-000000000090', 'e0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000086', 'owner'),
  ('d0000000-0000-4000-8000-000000000090', 'e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000087', 'member');

-- Messages: a DM with the stayer and a group, with a photo, a poll, a reported message and a vote.
insert into public.conversations (id, kind, handle_a, handle_b) values ('d0000000-0000-4000-8000-0000000000a0', 'direct', 'leaver305', 'stayer305');
insert into public.conversations (id, kind, handle_a, handle_b) values ('d0000000-0000-4000-8000-0000000000a7', 'direct', 'oldleaver305', 'stayer305');
insert into public.conversations (id, kind, title, created_by_handle) values ('d0000000-0000-4000-8000-0000000000a1', 'group', 'Crew', 'leaver305');
insert into public.conversation_members (conversation_id, handle, role) values
  ('d0000000-0000-4000-8000-0000000000a1', 'leaver305', 'owner'),
  ('d0000000-0000-4000-8000-0000000000a1', 'stayer305', 'member'),
  ('d0000000-0000-4000-8000-0000000000a1', 'oldleaver305', 'member');
insert into public.messages (id, conversation_id, sender_handle, sender_user_id, body) values
  ('d0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-0000000000a0', 'leaver305', 'a0000000-0000-4000-8000-000000000001', 'hello from lee'),
  ('d0000000-0000-4000-8000-0000000000a3', 'd0000000-0000-4000-8000-0000000000a0', 'stayer305', 'b0000000-0000-4000-8000-000000000001', 'hello back');
insert into public.messages (id, conversation_id, sender_handle, sender_user_id, body, attachment_kind, attachment_object_key, attachment_width, attachment_height) values
  ('d0000000-0000-4000-8000-0000000000a4', 'd0000000-0000-4000-8000-0000000000a1', 'leaver305', 'a0000000-0000-4000-8000-000000000001', '', 'photo',
   'messages/d0000000-0000-4000-8000-0000000000a1/d0000000-0000-4000-8000-0000000000a4.jpg', 10, 10);
insert into public.messages (id, conversation_id, sender_handle, sender_user_id, body, attachment_kind, attachment_poll_question, attachment_poll_options) values
  ('d0000000-0000-4000-8000-0000000000a5', 'd0000000-0000-4000-8000-0000000000a1', 'stayer305', 'b0000000-0000-4000-8000-000000000001', '', 'poll', 'Where?', '["a","b"]');
insert into public.messages (id, conversation_id, sender_handle, sender_user_id, body, flagged_at, flagged_by) values
  ('d0000000-0000-4000-8000-0000000000a6', 'd0000000-0000-4000-8000-0000000000a0', 'leaver305', 'a0000000-0000-4000-8000-000000000001', 'reported words', now(), 'stayer305');
insert into public.message_poll_votes (message_id, voter_handle, option_index) values ('d0000000-0000-4000-8000-0000000000a5', 'leaver305', 0);
insert into public.conversation_deletions (conversation_id, handle) values ('d0000000-0000-4000-8000-0000000000a0', 'leaver305');
insert into public.message_notification_mutes (user_id, conversation_id) values ('a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-0000000000a1');
insert into public.message_notification_claims (user_id, message_id) values ('a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-0000000000a3');

-- A round with the stayer that the leaver paid into.
insert into public.rounds (id, code, title, created_by_handle) values ('d0000000-0000-4000-8000-0000000000b0', 'RND305', 'Round', 'leaver305');
insert into public.round_members (round_id, handle) values ('d0000000-0000-4000-8000-0000000000b0', 'leaver305'), ('d0000000-0000-4000-8000-0000000000b0', 'stayer305'), ('d0000000-0000-4000-8000-0000000000b0', 'oldleaver305');
insert into public.round_spends (id, round_id, client_ref, payer_handle, recorded_by_handle, venue_id, venue_name, total_pence, promotion_actor)
  values ('d0000000-0000-4000-8000-0000000000b3', 'd0000000-0000-4000-8000-0000000000b0', 'ref-1', 'leaver305', 'leaver305', 'venue-1', 'The Pub', 1200, 'profile:a0000000-0000-4000-8000-000000000002');
insert into public.round_price_line_charges (spend_id, line_index, actor) values ('d0000000-0000-4000-8000-0000000000b3', 0, 'profile:a0000000-0000-4000-8000-000000000002');

insert into public.rounds (id, code, title, created_by_handle) values ('d0000000-0000-4000-8000-0000000000b1', 'SOLO305', 'Solo', 'leaver305');
insert into public.round_members (round_id, handle) values ('d0000000-0000-4000-8000-0000000000b1', 'oldleaver305');
insert into public.round_stops (round_id, venue_id, venue_name, added_by_handle) values ('d0000000-0000-4000-8000-0000000000b1', 'venue-1', 'The Pub', 'leaver305');
insert into public.round_spends (id, round_id, client_ref, payer_handle, recorded_by_handle, venue_id, venue_name, total_pence) values ('d0000000-0000-4000-8000-0000000000b2', 'd0000000-0000-4000-8000-0000000000b1', 'solo', 'leaver305', 'leaver305', 'venue-1', 'The Pub', 1200);
insert into public.round_price_line_charges (spend_id, line_index, actor) values ('d0000000-0000-4000-8000-0000000000b2', 0, 'profile:a0000000-0000-4000-8000-000000000002');

-- Crew records about the leaver.
insert into public.social_crew_attendance (crew_id, subject_account_id, subject_user_id, revision, state, actor_kind, attester_account_id, expires_at)
  values ('d0000000-0000-4000-8000-000000000090', 'e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1, 'attended', 'host', 'e0000000-0000-4000-8000-000000000002', now() + interval '30 days');
insert into public.social_crew_removal_corrections (crew_id, subject_user_id, member_id, social_account_id, reason, staff_role_id, staff_display_name)
  select 'd0000000-0000-4000-8000-000000000090', 'a0000000-0000-4000-8000-000000000001', m.id, 'e0000000-0000-4000-8000-000000000001', 'mistake', 'f0000000-0000-4000-8000-000000000001', 'Mod'
    from public.social_crew_members m where m.social_account_id = 'e0000000-0000-4000-8000-000000000001';
insert into public.social_crew_see_again_pairs (crew_id, context, low_account_id, high_account_id, low_user_id, high_user_id, low_attendance_revision, high_attendance_revision, state, choice_expires_at, expires_at)
  values ('d0000000-0000-4000-8000-000000000090', 'friendship', 'e0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002',
          'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 1, 1, 'open', '2027-01-01', '2027-01-01');
insert into public.private_social_crew_write_receipts (actor_account_id, operation, idempotency_key, payload_digest, response, subject_user_id, expires_at)
  values ('e0000000-0000-4000-8000-000000000002', 'attendance:mark', 'receipt-key-0000001', repeat('a', 64), '{}', 'a0000000-0000-4000-8000-000000000001', now() + interval '1 day');
insert into public.kitchen_reports (venue_id, state, reporter_user_id, confirmed_by, confirmed_at)
  values ('venue-2', 'open', 'b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', now());

insert into public.profile_handle_aliases (profile_id, handle, is_current, retired_at) values ('a0000000-0000-4000-8000-000000000002', 'oldleaver305', false, now() - interval '30 days');

-- An account deleted before 0306, as the ledger remembers it.
insert into public.account_retention_ledger (account_user_id, retired_handle, retired_display_name, retired_handles, night_story_ids)
  values ('f0000000-0000-4000-8000-000000000001', 'gone_before_0306', 'Gone Before', '{gone_before_0306}', '{d0000000-0000-4000-8000-000000000012}');
