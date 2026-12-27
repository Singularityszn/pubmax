-- Event totals by day, not people or an ordered funnel. Keep days with only page views.
SELECT toDate(timestamp) AS day,
  countIf(event = '$pageview') AS page_views,
  countIf(event = 'guide_pub_clicked') AS guide_taps,
  countIf(event = 'pub_plan_clicked') AS plan_taps,
  countIf(event = 'plan_step' AND properties.step IN ('manual', 'generate')) AS deliberate_steps,
  countIf(event = 'plan_step' AND properties.step = 'handoff_generate') AS automatic_requests,
  countIf(event = 'plan_generated') AS routes_generated,
  countIf(event = 'plan_step' AND properties.step = 'save') AS save_attempts,
  countIf(event = 'plan_step' AND properties.step = 'save_resumed') AS resumed_attempts,
  countIf(event = 'plan_step' AND properties.step IN ('save_blocked', 'save_failed')) AS save_problems,
  countIf(event = 'plan_saved') AS saves,
  countIf(event = 'plan_draft_saved') AS verified_drafts,
  countIf(event = 'plan_accepted') AS verified_routes,
  countIf(event = 'plan_invite_sent' AND properties.channel != 'copy') AS share_actions,
  countIf(event = 'plan_invite_link_copied' OR (event = 'plan_invite_sent' AND properties.channel = 'copy')) AS copies,
  countIf(event = 'invite_page_viewed') AS invite_views,
  countIf(event = 'invite_rsvp_submitted') AS non_declined_rsvp_submissions,
  countIf(event = 'crew_committed') AS verified_group_nights,
  countIf(event = 'plan_completed') AS verified_endings,
  countIf(event = 'plan_completed' AND properties.crewNight = true) AS verified_group_endings
FROM events
WHERE {filters}
  AND timestamp < toStartOfDay(now())
  AND properties.environment = 'production' AND properties.schema_version = 3
  AND properties.$virt_traffic_type = 'Regular'
  AND coalesce(properties.$lib, '') != 'pubmaxx-server'
GROUP BY day
ORDER BY day DESC
