# Map load timing in the field

`map_load_timing` is one browser SDK event per map visit. It reports how long real
visitors wait for pins, so the owner's p99 time-to-pins comes from the field and not
only from the local rig in `docs/PERFORMANCE_BUDGETS.md`.

- **Shape and sanitizer:** `lib/mapLoadTimingEvent.ts`. `before_send`
  (`sanitizePosthogEvent` in `lib/posthogClient.ts`) rebuilds it from that closed shape.
- **Reporter:** `lib/mapLoadTiming.ts`, started per map route entry by
  `components/map/useMapLoadTiming.ts`.
- **Transport:** the PostHog browser SDK through the first-party `/ingest` proxy. It
  needs no new vendor and adds no request before the pins paint.
- **Consent:** the shared gate in `lib/analytics.ts`, Do-Not-Track included. Every
  figure below is over CONSENTED visitors only.
- **Fence:** `__tests__/mapLoadTiming.test.ts`.

## Outcomes

Each visit ends in exactly one outcome.

| `outcome` | When |
| --- | --- |
| `painted` | A priced pin first painted (`pubmax:priced-pin-painted`). |
| `timeout` | The pins had not painted 30 s (`MAP_LOAD_TIMEOUT_MS`) after the map's first render. |
| `abandoned` | The page was hidden for good (`pagehide`, sent by beacon) or the map unmounted before the pins painted or timed out. An exit before the SDK loads waits in memory only and is lost if the page leaves first. |

## Properties

New rows carry `timing_version = 2`. Milestones, `mount_ms` and `elapsed_ms`
measure milliseconds from map entry intent. A cold entry starts at navigation
zero. An in-app entry starts at Next.js `onRouterTransitionStart`. Query-only
changes and component remounts on that entry do not create another load.
`entry_type` is `document` or `route`. `entry_start_ms` keeps the entry's point
on the document clock. `document_first_mount_ms` keeps the first map mount on
that document clock. Existing `pubmax:*` performance marks stay unchanged.
Legacy rows without `timing_version` use the document clock. Do not combine them.

Milestone fields are optional. A missing field means no matching mark exists for
this visit when the outcome occurs. It does not mean zero milliseconds.
The sanitizer accepts finite numbers from 0 through 86,400,000 and rounds them
to integers. It drops negative, oversized, non-finite, and non-number values.

| Property | Meaning |
| --- | --- |
| `map_chunk_ready_ms` | `pubmax:map-chunk-ready`: the loaded map chunk reached the `PubMap` mount effect. |
| `slim_venues_ready_ms` | `pubmax:slim-venues-ready`: the map received its slim venue data, including restored data. |
| `map_style_load_ms` | `pubmax:map-style-load`: MapLibre reached `style.load` with the style structure ready. |
| `map_icons_ready_ms` | `pubmax:map-icons-ready`: the scene registered its map icon images. |
| `pubs_source_loaded_ms` | `pubmax:pubs-source-loaded`: the `pubs` source reported loaded after venue data became ready. |
| `map_constructed_ms`, `scene_built_ms`, `first_pins_ms`, `pins_visible_ms` | The milestones. `pins_visible_ms` is present only on `painted`. |
| `mount_ms` | Time from entry intent until the map first rendered. |
| `elapsed_ms` | When the outcome was recorded. |
| `landed_on_map` | This entry is the initial document entry. Soft returns remain false. |
| `nav_type` | `navigate`, `reload`, `back_forward`, `prerender` or `unknown`. |
| `sw_controlled` | A service worker controlled the page when the map rendered. |
| `returning_visit` | This browser had painted first pins before. |
| `hidden_before_pins` | The tab was hidden at some point before the outcome. Background tabs do not paint, so exclude these from the tail. |
| `device_class` | `phone` (under 600 px), `tablet` (under 1024 px) or `desktop`, by viewport width. |
| `mobile` | `userAgentData.mobile`, or a coarse pointer where that is missing. |
| `viewport_width`, `viewport_height` | Integer CSS pixels. |
| `effective_type`, `save_data` | Network Information API values, `unknown` where it is missing. |
| `device_memory`, `hardware_concurrency` | Present only where the browser exposes them. |
| `venue_count` | The venues the map held when the outcome was recorded. |
| `surface` | The coarse pageview surface (for example `/map`), or `other`. |

## Use the stages to locate delays

Version 2 milestones use the entry clock. Do not subtract `mount_ms` to measure
the whole arrival wait. Compare production visits with
the same device class and visibility conditions.

- A late `map_chunk_ready_ms` points to work before the map component mounts,
  including code download, evaluation, and scheduling. This mark does not isolate
  network download time.
- A late `slim_venues_ready_ms` points to venue data readiness. Restored data and
  newly loaded data use the same mark.
- The gap between `map_constructed_ms` and `map_style_load_ms` helps locate
  delays before the map style becomes ready.
- `map_icons_ready_ms` separates icon registration from the later scene and
  source milestones.
- `pubs_source_loaded_ms` identifies when the venue source becomes ready.
  The gap before `pins_visible_ms` helps locate delays after source readiness,
  including the pin reveal and paint work.

Stages can overlap. These timestamps do not form a serial list of durations.
A missing mark cannot establish which stage caused a delay.
Use measured changes in time-to-pins to assess speed.

## Saved query: p50, p95 and p99 by device class

HogQL. Run it through `POST /api/projects/:project_id/query/` with
`{"query": {"kind": "HogQLQuery", "query": "<the SQL below>"}}`, or save it as a SQL
insight.

```sql
SELECT
    properties.device_class AS device_class,
    count() AS visits,
    round(countIf(properties.outcome = 'timeout') / count(), 4) AS timeout_rate,
    round(countIf(properties.outcome = 'abandoned') / count(), 4) AS abandoned_rate,
    quantileIf(0.50)(ttp_ms, properties.outcome != 'abandoned') AS p50_ms,
    quantileIf(0.95)(ttp_ms, properties.outcome != 'abandoned') AS p95_ms,
    quantileIf(0.99)(ttp_ms, properties.outcome != 'abandoned') AS p99_ms
FROM (
    SELECT
        properties,
        if(properties.outcome = 'painted',
           toFloat(properties.priced_pin_painted_ms),
           toFloat(properties.elapsed_ms)) AS ttp_ms
    FROM events
    WHERE event = 'map_load_timing'
      AND timestamp >= now() - INTERVAL 7 DAY
      AND properties.environment = 'production'
      AND properties.timing_version = 2
      AND toString(properties.landed_on_map) = 'true'
      AND toString(properties.hidden_before_pins) = 'false'
)
GROUP BY device_class
ORDER BY device_class
```

Four things about the query that are easy to get wrong.

- **A timeout is in the percentile, not left out.** It counts at its `elapsed_ms`,
  which is a floor of about 30 s, so a p99 near 30,000 ms means the slowest visits
  never painted. Leaving timeouts out would hide exactly the tail this event exists
  to show.
- **Abandoned visits are a rate, not a time.** The visitor left before the pins, so
  how long the pins would have taken is unknown. They stay in `visits` and
  `abandoned_rate` and are kept out of the percentiles only. A rising rate with steady
  percentiles is still a slower map.
- **Early exits can be missing.** A visitor who leaves before the SDK loads
  cannot send that exit later. The pending row stays in memory only. No
  stored event can join a later day's visitor estimate, so the rate is a floor.
- **Cold landings only.** `landed_on_map` keeps visits whose document opened on the
  map. For in-app arrivals, use `entry_type = 'route'` and read `ttp_ms` directly.
  Split further by `nav_type`, `sw_controlled` or `effective_type` with the same
  `GROUP BY`.
