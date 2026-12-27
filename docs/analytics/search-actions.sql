WITH traffic AS (
    SELECT toDate(timestamp) AS visit_day, distinct_id, timestamp AS seen_at,
           event AS action, properties.$pathname AS surface, properties.resumed AS resumed, properties.kind AS draft_kind,
           properties.step AS plan_step, properties.surface AS action_surface, properties.to AS destination,
           CASE
               WHEN lower(coalesce(properties.utm_medium, '')) NOT IN ('', 'organic', 'organic_search', 'organic-search', 'referral') THEN ''
               WHEN properties.$referrer IN ('https://www.google.co.uk', 'https://google.co.uk', 'https://www.google.com', 'https://google.com', 'https://www.bing.com', 'https://bing.com', 'https://duckduckgo.com', 'https://search.yahoo.com', 'https://search.brave.com', 'https://www.ecosia.org', 'https://ecosia.org') THEN 'Search'
               WHEN properties.$referrer IN ('https://chatgpt.com', 'https://chat.openai.com', 'https://perplexity.ai', 'https://www.perplexity.ai', 'https://gemini.google.com', 'https://claude.ai', 'https://copilot.microsoft.com') THEN 'Answer engine'
               WHEN coalesce(properties.$referrer, '') IN ('', '$direct') AND lower(coalesce(properties.utm_source, '')) = 'chatgpt.com' THEN 'ChatGPT tag only'
               ELSE ''
           END AS source_kind,
           min(if(event = '$pageview', timestamp, NULL)) OVER (PARTITION BY toDate(timestamp), distinct_id) AS landed_at
    FROM events
    WHERE {filters}
      AND timestamp < toStartOfDay(now())
      AND properties.environment = 'production' AND properties.schema_version = 3
      AND coalesce(properties.$lib,'') != 'pubmaxx-server' AND distinct_id NOT IN ('', '$posthog_cookieless')
      AND coalesce(properties.$virt_is_bot, false) = false
), visits AS (
  SELECT visit_day, distinct_id,
    maxIf(source_kind, action='$pageview' AND seen_at=landed_at) AS source,
    maxIf(surface, action='$pageview' AND seen_at=landed_at) AS entry,
    min(landed_at) AS first_at,
    min(if(action IN ('guide_pub_clicked','pub_menu_clicked','pub_directions_clicked','pub_plan_clicked','venue_accepted') AND seen_at>landed_at,seen_at,NULL)) AS useful_at,
    countIf(action='guide_pub_clicked' AND seen_at>landed_at) AS guide,
    countIf(action='booking_click' AND seen_at>landed_at) AS bookings,
    countIf(action='pub_menu_clicked' AND seen_at>landed_at) AS menu,
    countIf(action='pub_price_list_clicked' AND seen_at>landed_at) AS price_list,
    countIf(action='pub_map_clicked' AND seen_at>landed_at) AS pub_map,
    countIf(action='pub_directions_clicked' AND seen_at>landed_at) AS directions,
    countIf(action='pub_plan_clicked' AND seen_at>landed_at) AS add_click,
    countIf(action='plan_pub_loaded' AND seen_at>landed_at) AS loads,
    countIf(action='plan_pub_added' AND seen_at>landed_at) AS adds,
    countIf(action='plan_pub_load_failed' AND seen_at>landed_at) AS failures,
    countIf(seen_at>landed_at AND (
        action IN ('pub_plan_clicked', 'map_pin_plan_selected', 'creator_list_plan_started', 'plan_one_tap', 'plan_night_added')
        OR (action='planning_handoff_opened' AND destination='plan')
        OR (action='stop_added' AND action_surface='plan')
        OR (action='plan_step' AND plan_step IN ('manual', 'generate', 'save'))
    )) AS plan_actions,
    countIf(action='plan_step' AND plan_step='save' AND seen_at>landed_at) AS submits,
    countIf(action='plan_step' AND plan_step='save_blocked' AND seen_at>landed_at) AS blocked,
    countIf(action='plan_step' AND plan_step='save_failed' AND seen_at>landed_at) AS failed,
    countIf(action='plan_created' AND surface='/plan' AND seen_at>landed_at) AS creations,
    min(if(action='plan_sign_in_shown' AND seen_at>landed_at,seen_at,NULL)) AS prompt_at,
    max(if(action='sign_in_initiated' AND seen_at>landed_at,seen_at,NULL)) AS attempt_at,
    countIf(action='draft_recovered' AND draft_kind='plan' AND seen_at>landed_at) AS recovered,
    countIf(action='plan_saved' AND seen_at>landed_at) AS saves,
    countIf(action='plan_saved' AND resumed=true AND seen_at>landed_at) AS saved_on_return
  FROM traffic GROUP BY visit_day, distinct_id
  HAVING countIf(action='$pageview' AND seen_at=landed_at)=1
)
SELECT visit_day, source, entry, count() AS arrivals, countIf(useful_at IS NOT NULL) AS useful_days,
  round(100.0*countIf(useful_at IS NOT NULL)/count(),1) AS useful_pct,
  countIf(useful_at <= first_at + INTERVAL 60 SECOND) AS useful_within_60s,
  countIf(bookings>0) AS booking_click_days,
  countIf(guide>0) AS named_guide_pub, countIf(menu>0) AS menu_days,
  countIf(price_list>0) AS price_list_days, countIf(pub_map>0) AS pub_map_days,
  countIf(directions>0) AS directions_days, countIf(add_click>0) AS add_click_days,
  countIf(loads>0) AS pub_load_days, countIf(adds>0) AS linked_stop_days, countIf(failures>0) AS load_failure_days,
  countIf(plan_actions>0) AS plan_action_days, countIf(submits>0) AS save_submit_days,
  countIf(blocked>0) AS save_blocked_days, countIf(failed>0) AS save_failed_days,
  countIf(creations>0) AS created_in_plan_days,
  countIf(prompt_at IS NOT NULL) AS prompt_days, countIf(attempt_at>prompt_at) AS attempted_after_prompt,
  countIf(recovered>0) AS draft_recovered_days, countIf(saves>0) AS saved_plan_days,
  countIf(saved_on_return>0) AS resumed_save_days
FROM visits
WHERE source != '' AND entry IN ('/', '/crawls', '/plan', '/map', '/map/[city]', '/guides', '/pint-index', '/pint-index/[month]', '/pubs', '/pubs/[id]', '/area/[slug]', '/area/[slug]/drink/[brand]', '/drink/[slug]', '/borough', '/borough/[slug]', '/borough/[slug]/drink/[brand]', '/stations', '/stations/[slug]', '/stations/[slug]/drink/[brand]', '/historic', '/historic/[slug]', '/landmark/[id]', '/places', '/places/[city]', '/places/[city]/drink/[brand]', '/routes/[slug]', '/time-machine', '/spoons-value', '/price-pulse', '/how-we-estimate', '/pub-crawl-cost')
GROUP BY visit_day, source, entry
ORDER BY visit_day DESC, arrivals DESC, entry
LIMIT 5000
