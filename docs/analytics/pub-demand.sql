-- Private Supabase SQL editor. Each row needs five distinct savers or Plan owners.
-- Count one owner per pub, regardless of lists, repeated stops or repeat Plans.
-- Use the map links to inspect the pubs. Do not combine the two populations.
WITH interest AS (
  SELECT venue_id, count(DISTINCT profile_id) AS people, 'saved' AS signal
  FROM public.saved_pubs
  WHERE created_at >= now() - interval '28 days' AND venue_id IS NOT NULL
  GROUP BY venue_id
  HAVING count(DISTINCT profile_id) >= 5
  UNION ALL
  SELECT s.venue_id, count(DISTINCT p.owner_user_id), 'planned'
  FROM public.plan_stops s JOIN public.plans p ON p.id = s.plan_id
  WHERE p.created_at >= now() - interval '28 days' AND s.venue_id IS NOT NULL
  GROUP BY s.venue_id
  HAVING count(DISTINCT p.owner_user_id) >= 5
)
SELECT signal, people, 'https://pubmaxxing.com/map?sel=' || venue_id AS pub_map
FROM interest
WHERE venue_id ~ '^[a-zA-Z0-9_-]{1,96} BY people DESC, signal, venue_id
LIMIT 100
ORDER BY people DESC, signal, venue_id
LIMIT 100;
