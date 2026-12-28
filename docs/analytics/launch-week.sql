SELECT
  day,
  countIf(pages > 0) AS visitors,
  countIf(sheets > 0 AND pages > 0) AS visitors_opening_a_pub,
  countIf(sheets > 0 AND pages = 0) AS unmatched_sheet_readers,
  sum(created) AS plan_creations,
  sum(locks) AS crawl_locks,
  sum(copies) AS invite_copies,
  sum(saves) AS plan_saves,
  sum(views) AS guest_page_views,
  sum(replies) AS rsvps
FROM (
  SELECT
    toDate(toTimeZone(timestamp, 'Europe/London')) AS day,
    distinct_id,
    countIf(event = '$pageview' AND coalesce(properties.$lib, '') != 'pubmaxx-server') AS pages,
    countIf(event = 'venue_sheet_opened') AS sheets,
    countIf(event = 'plan_created') AS created,
    countIf(event = 'crawl_locked') AS locks,
    countIf(event = 'plan_invite_link_copied') AS copies,
    countIf(event = 'plan_saved') AS saves,
    countIf(event = 'invite_page_viewed') AS views,
    countIf(event = 'invite_rsvp_submitted') AS replies
  FROM events
  WHERE {filters}
    AND properties.environment = 'production'
    AND properties.schema_version = 3
    AND properties.$virt_traffic_type = 'Regular'
    AND event IN ('$pageview', 'venue_sheet_opened', 'plan_created', 'crawl_locked',
                  'plan_invite_link_copied', 'plan_saved', 'invite_page_viewed', 'invite_rsvp_submitted')
  GROUP BY day, distinct_id
)
GROUP BY day
ORDER BY day DESC
