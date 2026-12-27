WITH visits AS (
    SELECT toDate(timestamp) AS visit_day, distinct_id, timestamp AS seen_at,
           event AS action, properties.$pathname AS page,
           properties.$referring_domain AS referrer, properties.surface AS surface, properties.step AS step,
           min(if(event = 'plan_pub_added', timestamp, NULL))
               OVER (PARTITION BY toDate(timestamp), distinct_id) AS added_at
    FROM events
    WHERE {filters} AND timestamp < toStartOfDay(now())
      AND properties.environment = 'production' AND properties.schema_version = 3
      AND properties.$virt_traffic_type = 'Regular'
      AND coalesce(properties.$lib, '') != 'pubmaxx-server'
      AND distinct_id NOT IN ('', '$posthog_cookieless')
), arrivals AS (
    SELECT visit_day, distinct_id,
           countIf(action = '$pageview') AS page_views,
           countIf(action = '$pageview' AND page = '/plan'
               AND referrer IN ('www.google.com', 'www.google.co.uk', 'www.bing.com')) AS search_entries,
           countIf(action = 'plan_pub_loaded') AS linked,
           countIf(action IN ('pub_plan_clicked', 'planning_handoff_opened')
               AND seen_at BETWEEN added_at - INTERVAL 30 MINUTE AND added_at) AS entries,
           countIf((action IN ('plan_saved', 'plan_created', 'plan_one_tap')
               OR (action = 'plan_step' AND step IN ('manual', 'generate', 'save'))
               OR (action = 'stop_added' AND surface = 'plan'))
               AND seen_at BETWEEN added_at AND added_at + INTERVAL 30 MINUTE) AS edits,
           countIf(action NOT IN ('$pageview', '$web_vitals', 'plan_pub_loaded', 'plan_pub_added')) AS other_events
    FROM visits
    WHERE added_at IS NOT NULL
    GROUP BY visit_day, distinct_id
)
SELECT CASE
           WHEN entries > 0 OR edits > 0 THEN 'Recorded Plan action'
           WHEN page_views = 1 AND search_entries = 1 AND linked = 1 AND other_events = 0 THEN 'Search link only, possible automation'
           ELSE 'Unconfirmed arrival'
       END AS activity,
       count() AS visitor_days
FROM arrivals
GROUP BY activity
ORDER BY visitor_days DESC
