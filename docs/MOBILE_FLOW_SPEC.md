# Mobile Flow Spec — PUBMAXXING

Mobile-first contract for transitions, map URLs, back-stack behaviour, and state
preservation. Primary navigation labels and destinations are owned by
`components/nav/navigationModel.ts`; `MobileTabBar.tsx` composes phone-only
actions around that model. Do not copy the current tab roster here.

## 1. Primary navigation

The shared navigation model is authoritative for durable destinations, display
labels, and active-path matching. Read the roster and the match sets there;
`/feed`, `/stories`, `/discover`, `/drinks` and `/crawls` are supporting content
matched to one social destination, not alternate names for it.

Reachability rule: every content surface must be reachable in ≤2 taps from a tab.

## 2. Transition table

FROM surface × intent → TO surface, with the exact mechanic. Deep-link params are the
`/map` contract in §3. "Back" = the browser/OS back gesture.

| From | Intent | To | Mechanic | Back |
|------|--------|----|----------|------|
| Discover / drink card | "show me these on the map" | Map (drink lens) | `Link` → `/map?drink=<cat>` (or `food=1&q=<cuisine>`, `cocktails=1`, `crawl=<id>`). A non-beer `drink` PRICES the map by that drink (colour, pin figure, cheapest-area list) rather than narrowing it; the other params still narrow pins + list. | back → Discover, scroll restored |
| Pubs list item | "put this pub on the map" | Map pin | `Link` → `venueMapUrl(id)` = `/map?sel=<id>`. MUST open the venue sheet AND centre the camera on the pin (fly-to). | sheet closes first, then back → Pubs |
| Near / Tonight result | "keep this Venue" | Accepted Map Venue | Explicit Keep action writes PlanningIntent, then opens `sel` with verified `accept=1&src=<source>`. Browsing the result writes nothing. | back → source result |
| Venue sheet (pub) | "make this Stop 1" | Plan | The [action-card rule](rules/components-venue-plan-and-message-surfaces.md#the-venue-sheet-has-one-action-card-and-it-spends-the-sheet-s-one-coral) determines where `Make it Stop 1` appears. The action confirms the local write before opening `/plan`. An accepted arrival keeps its own source; another pub sheet records how it was selected, and `map-search` when nothing named it. Storage failure stays on the Venue and announces the error. | back → Venue |
| Feed story | "see this pub" → "on the map" | Venue → Map | Story pub `Link` → `/map?sel=<venueId>` (same sheet+centre contract as Pubs). | sheet → back → Feed |
| Crawl editorial | "walk this crawl" | Map crawl mode | `Link` → `/map?crawl=<id>` (curated) or `?mode=build&pubs=<ids>`. Map draws the polyline + route panel. | back → Crawls |
| Pint Drop composer | finished / cancelled | back where they were | Composer is a mode of Map (`?log=1`), not a page. Closing clears `log` and returns to the map beneath; if arrived from a tab, the tab's root shows. | closing composer ≠ leaving Map |
| Invite card | "see these stops" | Map | `Open these stops on the map` is unconditional: one stop opens `?sel=`, two or more open the ordered crawl in build mode. A confirmed RSVP is remembered per Plan on the guest's own device and only changes the emphasis. See [`docs/specs/mobile-invite-rsvp-map-handoff.md`](specs/mobile-invite-rsvp-map-handoff.md). | back → invite card |
| Plan link (shared) | "join this plan" | Map of the plan's stops | `/plan/<id>` → join → `/map?pubs=<stops>&mode=build` showing the route. | back → plan detail |
| You | passport / activity / messages | profile sub-screens | Follow the [You and sign-in guide](../README.md#features) for the tab destination. `/activity` and `/messages` use in-tab pushes with back to the tab root. | back within You tab |

The Pint Drop composer is price-first. The selected Venue comes from the sheet,
so the first step shows price quick-add controls, drink, and one `Log it` action.
Photo, story, vibe, visibility, and destination fields stay behind one
`Add a photo or story` disclosure. A recovered draft that contains extra content
opens that disclosure so its content stays visible. Signed-out visitors can enter
the price, but the submit position is the sign-in gate. Account-bound authorship
and the keyless demo handle exception remain unchanged; exact door copy belongs to
`lib/spill.ts`.

After any successful route generation, including describe-first chips and the
concierge path, the route status moves into view and receives focus. Reduced
motion changes the scroll to an immediate jump, not a skipped reveal.

### Venue reveal

Selecting a Venue opens its mobile sheet at the half snap while the map centres
the selected pin. A fresh selection uses a maximum 480 ms entrance overlapped
with the 700 ms camera move. Content is present at its final values from the
first frame; reveal motion uses transform and opacity only.

The same reveal state, trust rules, and timing apply to the desktop side drawer;
its side-drawer spring mirrors the phone sheet's entrance. On phones, the sheet
opens at the half snap with its overshoot. The fresh form staggers the photo,
price provenance, dated occupancy and Tonight signals, and story content in at
most four children, 40 ms apart. Figures stay static: live signals use a dated
rise-in only, with no physics or count-up. A handle press leaves the sheet's
entrance and settling motion running until movement activates a drag. The drag
then takes control from the current presented height. Scroll, another selection,
or Escape interrupts the entrance and settles the sheet. Reduced motion disables
all new reveal motion. The trust-tier choreography, short-form timing, and
browser contract live in
[`lib/venueReveal.ts`](../lib/venueReveal.ts),
[`lib/sheetSnap.ts`](../lib/sheetSnap.ts), and
[`e2e/venue-reveal.spec.ts`](../e2e/venue-reveal.spec.ts).

## 3. The `/map` URL param contract

[`Map URL parameters`](MAP_URL_PARAMS.md) owns parameter meanings, defaults,
round-tripping, and contribution-intent lifetime. Use `venueMapUrl(id)` and
`lib/crawlUrl.ts` for shared links. User-facing price-entry instructions live
in [README Features](../README.md#features).

## 4. Back-stack rules

1. **In-tab pushes DO build history** (list→detail, story→venue, plan→join).
2. Map sheet Back gestures and primary-tab exits follow the [surface navigation contract](rules/components-sheets-chrome-and-navigation.md#no-surface-is-a-dead-end-and-the-way-out-is-one-pattern).
   The [map guide](../README.md#features) owns planner exit and Home destinations.
   Tab-bar visibility and sheet clearance follow the [sheet portal clearance rules](../components/mobile/mobileMapShell.css).
3. **Scroll restoration:** returning to Discover / Pubs / Stories restores the prior
   scroll position (Next default scroll restoration); deep-linking into Map does not
   inherit list scroll.

## 5. State-preservation rules

1. Switching tabs and returning to Map **preserves camera + filters** — the map keeps
   its centre/zoom/pitch and any active `drink`/`band`/`crawl` lens.
2. A **half-written Pint Drop is never silently lost** — leaving the composer keeps its
   draft (venue + text) until explicitly discarded or posted.
3. Filter persistence across sheet history and separate route visits follows
   [History and filter synchronisation](MAP_URL_PARAMS.md#history-and-filter-synchronisation).

## 6. Drift checks

Navigation and feed-destination regressions belong in the shared navigation
model and `e2e/mobile-bottom-nav.spec.ts`. Product gaps belong in the issue
tracker rather than a second implementation inventory here.
