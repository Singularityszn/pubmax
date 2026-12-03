# Launch screens

The screen table for the September 2026 relaunch (issue #1354). One row per
route a visitor can reach from the phone chrome or a shared link. Each row
names the kicker, the heading, the primary action and the secondary actions,
in the order the `Screen` primitive renders them
(`components/ui/screen.tsx`). The route audits in
`__tests__/launchRoutes.d.test.tsx` include states that withhold a primary action.

Rules the table obeys:

<a id="social-action-order"></a>

- Each page paints at most one primary action.
- The [homepage Pal action](../../README.md#features) requires sign-in.
  Other public routes show value before sign-in, except Messages. On Messages the
  body a signed-out reader meets IS the sign-in boundary, so there is no value
  left to paint and the door is the first kept action; the boundary under it
  then prints its line alone rather than repeating the same link. On the
  Social posts tab a stranger reads the London lane (captain decision 7,
  1 November 2026), and every action on it (post, cheer, comment) needs an
  account. The head keeps "Sign in" for signed-out visitors, including when
  the lane is empty or paused. With the Friends launch enabled, the Posts
  body shows a featured upcoming open crawl when available, then the latest
  pint prices. These public sections render before hydration while the session
  is unresolved. Without a featured crawl, the invitation keeps its `/crawls`
  link during pending, successful and failed reads. A confirmed empty list says
  no joinable crawls are available this week. Failed reads show an unavailable
  notice. A preview rollback response hides both the invitation and any
  prefetched featured table. These display rules also apply to resolved
  accounts and while Social is frozen. A confirmed-empty feed is
  hidden when it has no continuation cursor. Loading, errors and pagination
  remain visible. First and returning visits use the same display.
  The price section keeps a public browse link when rows are missing or
  unavailable. The [identity rule](../rules/lib-identity-accounts-and-sessions.md#a-stranger-reads-the-london-lane-and-nothing-in-it-describes-the-reader)
  owns the public data contract. Each lane card prints
  one quiet "Sign in to cheer or comment" link where its cheer row sits, never
  a filled control. While the lane is paused (`PUBMAX_SOCIAL_FREEZE=social`),
  its slot shows the sign-in boundary below the public sections. The rule
  stands unchanged wherever the body answers with something a stranger can use:
  `/social?tab=discover` paints "Open the map", and so does the
  invite-only rollback. Fences: `__tests__/launchRoutes.b.test.tsx` and
  `e2e/design-taste-wave-1.spec.ts`.
- The primary is a verb. It is the thing a first-time visitor does inside 60
  seconds (the release metric).
- Kickers are sentence case and name the surface or the city. The brand word
  PUBMAXX keeps its capitals.
- British English, no em dashes, no exclamation marks.
- A route that is a list (Out, Social, Messages) keeps its primary in the
  head. Its empty state uses `EmptyState` with at most one quiet way onward,
  except the Social public sections described above.
- A FORM SCREEN PAINTS NO HEAD PRIMARY (captain, 7 September 2026). Its one
  painted control is the form's own submit, beside the field it submits,
  carrying `data-primary-action` itself, so `Screen`'s `primary` is omitted.
  `/login` painted "Send the link" above the email field with the form's own
  disabled submit under it, and `/pal/chat` painted "Send" above the
  transcript while the composer's Ask circle was the submit: two doors for one
  action, and the painted one was the far one.
- Routes another track owns (Map canvas, nav) are listed so the table is
  complete; the design track sends those owners a note rather than editing.
- A ROUTE THE ROUTER REDIRECTS IS NOT A SCREEN. `next.config.mjs` permanently
  308s `/discover`, `/drinks` and `/feed` to `/social`, so they render no
  document and have no primary action to count. They held full rows here until
  17 September 2026, and the surface audit reported coverage for all three
  because two launch-route tests rendered page components no reader can reach.
  Where a redirected address used to land is recorded under the table rather
  than as a row, and `__tests__/coreUiAudit.test.ts` fails on a row whose route
  the router redirects.

| Route | Kicker | Heading | Primary action | Secondary |
|---|---|---|---|---|
| `/` | See the [landing guide](../../README.md#features) | See the same guide | See the same guide | See the same guide |
| `/map` and `/map/[city]` | London (the city name) | (no heading: the map is the surface) | [Arrival card actions and visibility](../rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival) | See the same policy |
| `/near` | Near you | Cheapest pints within a short walk. | Find my pint | Pick a patch |
| `/today` | Today in London | What's on across London today. | Find my pint | Open the map |
| `/tonight` | Tonight in London | What's on across London tonight. (or: What's on near you tonight.) | Open the map | Find my pint |
| `/social` | Social | Pubs and pints (Discover tab), otherwise Plans, photos and people | Post (a verified account), or the [signed-out action order](#social-action-order) | Find your lot |
| `/plan` | See the [crawl planner guide](../../README.md#features) | See the same guide | See the same guide | See the same guide |
| `/plan/[id]` | Your plan | (the plan's own name) | Send to the crew | Open the map |
| `/pal` | Your Pub Pal | Plan your night with Pub Pal | Meet your Pub Pal | Back to the map |
| `/pal/chat` | Your Pub Pal | (the Pal's name) | the composer's own submit (Ask), beside the field; the head paints none | Back to your Pub Pal |
| `/u/you` and `/u/[handle]` with a loaded profile ([other states](../../README.md#features)) | You (or the handle) | (the display name) | Edit profile (owner) or Follow (visitor) | Share |
| `/login` | Sign in | Welcome back (a returning session), Make an account (the New here door), or Sign in or create your account (a first visit, which may not be greeted as a return: `lib/loginPageFraming.ts`) | the email form's own submit (Email me a sign-in link), beside the field; the head paints none while the form is on screen | Use a password |
| `/places` | Places | [`PLACES_TITLE`](../../lib/places.ts) | Open London | Want your city next? Tell us. (the UK map is a link in the section under the head) |
| `/pubs` | Pubs | Pub chains in London (the count rides in the lede) | Open the map | Find my pint |
| `/borough` | London | London, by the area you drink in. | Open the map | Find my pint, Browse pubs by station |
| `/borough/[slug]` | (the borough) | Pubs in (the borough). | Open the map here | Find my pint |
| `/crawls` | Crawls | Pub stories mapped into walks. | Start a crawl | Open the map |
| `/crawls/[slug]` | Crawl | (the crawl's own name) | Start this crawl | Open the map |
| `/drink/[slug]` | (the drink) | (the brand) prices across London. | Open the map | Find my pint |
| `/historic` | Historic pubs | London's historic pubs. | Open the map | Start a crawl |
| `/historic/[slug]` | Historic pub | (the pub's own name) | Open on the map when the record has a venue ID, otherwise Open the map. The [meetup pilot](../../README.md#historic-meetup) has no primary action in the head. | Plan a night here when the head can open the venue on the map |
| `/pint-index` | Pint Index | London pint prices, month by month. | Open the map | Download the CSV |
| `/pint-index/[month]` | Pint Index | London pint prices, (month). | Open the map | Download the CSV |
| `/rounds` | Rounds | Who bought the last round. | the start form's own submit (Start a round), no head primary | Open a round code |
| `/add-a-pub` | Add a pub | Know a pub we're missing? | the form's own send (Send it for a check), no head primary; an account is asked for at the send | Back to the map (after a send) |
| `/messages` | (none) | Messages | New message (signed in); Sign in (signed out) | (none) |
| `/activity` | Your people | Activity | Open the map when a handle is available. Without a handle, the head paints none. A signed-out empty state links to Sign in. A signed-in one asks for the setup dialog and has no action. | Find your lot |
| `/moment` | Moment | Save a Moment. | Save this Moment | Back |
| `/about` | About | (the founder line) | Open the map | Contact |
| `/founders` | Founding members | The first hundred. | Open the map | Find your lot |
| `/contributors` | Contributors | Contributor record. | Drop a pint | Open the map |
| `/privacy` and `/terms` | Small print | How PUBMAXX handles your data. / The deal in plain English. | (none: a legal page has no action) | Contact |

Headings printed in parentheses are the route's own data and are not copy.
Routes that already carry the right heading keep it; the audit changes the
kicker, the action hierarchy and the decoration, not the sentence.

## Retired addresses

Four addresses the table used to hold rows for. The router answers each with a
permanent redirect, so they are here rather than in the table: a reader who
follows an old link still lands somewhere sensible, and nothing in this file
claims a screen behind them.

| Address | Where the router sends it | What answers instead |
|---|---|---|
| `/discover` | `/social?tab=discover` | the public Pubs and pints tab of `/social` |
| `/drinks` | `/social?tab=discover` | the same tab |
| `/feed` | `/social` | the posts tab of `/social` |
| `/out` | `/tonight` (the proxy's 308, 16 Oct 2026) | `/tonight`, which carries tomorrow and the weekend, open plans and the Drink Wall |
