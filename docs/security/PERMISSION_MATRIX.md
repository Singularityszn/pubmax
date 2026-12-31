# Permission matrix

What each actor may do with a private Plan, a Social Crew, a private
conversation and its attachment, a private Moment and its upload object, a
photo tag, a save, a private league, a price observation and its confirmation,
a timed deal and its reports, moderator actions, account deletion and the data export. The core permission suite is
`__tests__/permissionMatrixEffective.test.ts` (run by `npm run test:rls`): it
boots PostgreSQL 16 plus PostgREST, applies every migration in production
order, and checks API access and table access where a browser JWT could reach
the table. Message-alert checks live in `__tests__/messageNotificationRoute.test.ts` and
`__tests__/messageNotifications.test.ts`.
Change a policy and change this file in the same commit.

## Hosted outings

Only the service role can call `outing_store`. The route verifies the caller. Each date has its own guest IDs.

| Operation | Owner | Confirmed guest | Other accounts | Signed out |
| --- | --- | --- | --- | --- |
| Read or write private tables or call the store directly | Denied | Denied | Denied | Denied |
| Read the meeting point | Yes | Own date | Denied | Denied |
| Request places | Already on list | Own party | Public or current invitation | Denied |
| Manage parties | Yes | Co-host only | Denied | Denied |
| Grant or revoke roles | Yes | Denied | Denied | Denied |
| Check people in | Yes | Co-host or door staff | Denied | Denied |
| Read calendar feed | Public dates | Public dates | Public dates | Public dates |
| Read club page and public history | Public dates | Public dates | Public dates | Public dates |
| Invite or remove another publisher | Own calendar | Denied | Denied | Denied |
| Share dates on another calendar | By invitation | By invitation | Denied | Denied |
| Schedule or cancel an in-app notice | Yes | Co-host only | Denied | Denied |
| Open or close an album | Yes | Denied | Denied | Denied |
| Add and read private photos | Open album | Open album on own date | Denied | Denied |
| Show a photo on an invitation | Only with the contributor's consent | Denied | Denied | Denied |
| Read a published photo | Yes | Yes | Public date or current invitation | Denied |
| Withdraw permission to share | Own photos | Own photos | Denied | Denied |
| Remove a photo | Any on own date | Own photos | Denied | Denied |
| Preview, import or export subscribers | Current owner only | Denied | Denied | Denied |
| Confirm a newsletter | Approved owner only | Denied | Denied | Denied |
| Stop newsletters | Recipient link only | Recipient link only | Recipient link only | Recipient link only |

The server returns the permitted JPEGs in a non-cacheable event response. It never returns a Storage URL.
Closing the album, cancelling the date or losing a confirmed place removes the affected photos.
Making a private date public clears sharing permission. Each date holds up to eight photos.
Only the service role can access `outing_album_files`. Cleanup retries detached files and abandoned uploads through the Storage API.

Only the service role can call `organiser_audience`. An opt-out removes the address, name and source. A hash blocks future imports for this organiser.
An event registration, a calendar subscription and a co-host role give no mailing permission.

An invitation to publish grants no roster access. Only the invited account can share its public dates.
Removing that permission removes the dates from the club feed. Deleting the source registration or expiring the date removes the permission.
The server checks Social blocks in both directions before forming or restoring a group. No reply contains the block list.
An in-app reminder applies once per date revision. Only confirmed parties who still opt in receive it.
The existing cleanup worker writes the reminder and clears the schedule in one transaction. A failed write leaves it due.

The account owns its answers, preferences and attendance. A guest can erase their record even after check-in.
An erased guest's occupied seats count anonymously until the date expires. Deleting a host removes their dates and follows.
The server stops serving a date 30 days after its finish or earlier cancellation. The social cleanup job removes expired dates.
Following a calendar lasts until unfollow, account removal or cleanup of the last date.

## Pub areas and tonight's Plans

| Operation | That pub's verified operator | Any other account | Anonymous | Service role |
| --- | --- | --- | --- | --- |
| Read a pub's areas | Own pub, by route | Denied | Sign-in required | Allowed |
| Name or remove an area | Own pub, by route | Denied | Sign-in required | `add_venue_area`, delete |
| Set an area free, held or full | Own pub, by route, from the state and revision seen | Denied | Sign-in required | `set_venue_area_state` only |
| Read tonight's Plans with a stop at a pub | Own pub: a head count, a start time and the stop number | Denied | Sign-in required | Allowed |
| Keep an area for a table request, or let it go | Own pub, by route, on a request it expects and from the area seen | Denied | Sign-in required | `hold_table_request` |
| Read whether a pub accepts requests | Yes | Yes | Yes | `table_service` and verified claim |
| Read or cancel a guest request | Own guest request only | Own guest request only | Denied | Session-bound requester |
| Accept requests, confirm a table, or seat a walk-in | Own pub, by route | Denied | Sign-in required | `table_service` only |
| Read or write `venue_areas` directly | Denied | Denied | Denied | Select and delete |

Migration 0349 keeps opt-ins and walk-ins private. The public response includes only whether the pub takes requests. Signed-in guests also see their own replies without contact details. Only a verified operator can see the queue or turn requests on.
The opt-in ends when the claim that enabled requests loses verification. Each operator reply must match the revision that the operator saw.
Only the table service can access the private retry record. A closed request leaves an opaque retry ID and expiry without guest contact details.
For an open request, a digest binds the attempt to the original recipients. Delivery checks the verified recipients again before sending.
Expired retry records are cleared on the next keyed attempt.

Migration 0336 gives browser roles no grant on `venue_areas` or its two functions. An account with a claim nobody has approved is any other account. The Plan read carries no name, handle, Plan id, link or other stop. `helpers/venueAreaPermissionCases.ts` extends the effective matrix at the route and database doors. `venueAreasMigrationEffective.test.ts` checks the transition, the races, the limit and the rollback. Migration 0339 adds the area a pub keeps for a table request. Browser roles hold no grant on `hold_table_request`, and `tableRequestsMigrationEffective.test.ts` checks its rule, its race and its rollback.

## Account activity days

| Operation | Owner | Other signed-in account | Anonymous | Service role |
| --- | --- | --- | --- | --- |
| Read or write activity rows directly | Denied | Denied | Denied | Allowed |
| Record an activity signal | Verified own account | Verified own account | Denied | Allowed |
| Read aggregate activity metrics | Admin gate | Admin gate | Admin gate | Allowed |
| Export own activity days | Allowed | Own account only | Denied | Allowed |
| Read the `analytics_export` warehouse views | Denied | Denied | Denied | Denied |

The server verifies the account before recording a signal. The activity table and RPCs deny browser roles. `pubmax_private.account_activity_start` holds only the first counted day and denies direct access, including to the service role. The PostgreSQL migration proof checks the grants, deletion and rollback.
Only `posthog_reader` reads `analytics_export` (migration 0323). It holds no other grant, membership or default privilege, and the migration refuses to commit if it can read any other table.

## Pub daily counts

| Operation | Any signed-in account | Anonymous | Service role |
| --- | --- | --- | --- |
| Read the counts directly | Denied | Denied | Allowed |
| Add one through `/api/events` | Allowed | Allowed | Allowed |
| Write a row or call the RPC directly | Denied | Denied | RPC only |

A row holds a pub, a London day, a signal and a total (migration 0325). It holds no account, visitor, address or device. `venueDailyCountsMigrationEffective.test.ts` checks the route, the grants, the retention and the rollback.

## Pub visits and rewards

| Operation | The guest | That pub's verified operator | Any other account or anonymous | Service role |
| --- | --- | --- | --- | --- |
| Read what a pub gives | Allowed by route | Allowed by route | Allowed by route | Allowed |
| Read a guest's visits | Own total only | One total, when the guest shows a code | Denied | Allowed |
| Make a code | Own only, by route | Denied at their own pub | Denied | Insert or replace |
| Confirm a visit or give a reward | Denied | By route, with a live code | Denied | `use_pub_visit_code` only |
| Add or remove a reward | Denied | Own pub, by route | Denied | Allowed |

Migration 0327 gives browser roles no grant on its four tables. The operator never sees who a guest is. Visits, codes and rewards given leave with the account. `pubRewardsMigrationEffective.test.ts` checks the rules, the races and the rollback.

## Plan meeting times

| Action | Host seat | Signed-in invite holder with a handle | Signed-out invite holder | Invalid link |
| --- | --- | --- | --- | --- |
| Read times and counts | Yes | Yes, plus own choice | Yes | No |
| Open or confirm a vote | Yes | No | No | No |
| Cancel an unchanged future repeat with no guests, replies, chat shares or polls | Yes, for an account-bound seat | No | No | No |
| Add, change or remove a choice | No | Own choice only | No | No |
| Read another account’s choice or query the tables directly | No | No | No | No |

The service role alone can call the vote function. A vote never counts as an RSVP.
Confirmation removes all individual choices. Replacing the link, changing the route or time, or ending the Plan retires the poll.
Account deletion removes the account’s ballot. Unconfirmed votes expire at the final proposed time or after seven days, whichever comes first.
Reads refuse expired votes immediately. An hourly cleanup removes unused records.

## Pub costs

| Operation | That pub's verified operator | Any other account or anonymous | Service role |
| --- | --- | --- | --- |
| Read the pub's costs and the profit on each drink | Own pub, by route | Denied | Allowed |
| Have an invoice photo read | Own pub, by route. Nothing is saved | Denied | Not applicable |
| Save a confirmed line, link a drink, set a drink's ingredients or set the draught waste | Own pub, by route | Denied | Allowed |
| Remove a line | Own pub, by route | Denied | Allowed |
| Bring cost lines in from the pub's own sheet (`POST /api/business/import`) | Own pub, by route, with every answer in the request | Denied | Not applicable |
| Download the pub's cost lines as a file (`GET /api/business/export`) | Own pub, by route | Denied | Not applicable |
| Read or write the cost tables directly | Denied | Denied | Allowed |

Migration 0332 gives browser roles no grant on its three tables, and migration 0343 gives none on the table of ingredients. Each row records the operator account that wrote it and names no other person. A pub reads a row only while that account is one of its verified operators, so a later operator of the same pub reads none of an earlier operator's costs or ingredients, and a revoke deletes nothing. `written_by` keys to the auth user with ON DELETE CASCADE, so the rows an account wrote leave with that account. A cost never reaches the map, a public page, a public export, analytics or another pub's screen. The pub's verified operator alone can download the pub's own cost lines, and that file holds no account id or name. `businessImportRoutes.test.ts` checks that the export answers everyone else alike and gives a rival nothing. `businessCostsRoutes.test.ts` checks the route answers. `pubCostsMigrationEffective.test.ts` checks the grants, the account deletion and the rollback. The permission matrix checks the change of operator through the route.

## Pub stock

| Operation | That pub's verified operator | Any other account or anonymous | Service role |
| --- | --- | --- | --- |
| Read the pub's stock list and counts | Own pub, by route | Denied | Allowed |
| Add, change or remove a line | Own pub, by route | Denied | Allowed |
| Save a count | Own pub, by route | Denied | Allowed |
| Record a delivery or waste for a line | Own pub, by route | Denied | Allowed |
| Read a line's newest moves | Own pub, by route | Denied | Allowed |
| Bring stock lines and their first counts in from the pub's own sheet (`POST /api/business/import`) | Own pub, by route. A preview saves nothing | Denied | Not applicable |
| Download the stock list or the stock history as a file (`GET /api/business/export`) | Own pub, by route | Denied | Not applicable |
| Read or write the stock table directly | Denied | Denied | Allowed |
| Read the moves table directly | Denied | Denied | Allowed |
| Insert, change or delete a move directly | Denied | Denied | Denied |

Migration 0333 gives browser roles no grant on its table. Each row records the operator account that wrote it, names no other person and holds no supplier contact. A pub reads a row only while that account is one of its verified operators, so a later operator of the same pub reads none of an earlier operator's stock. `written_by` keys to the auth user with ON DELETE CASCADE, so the lines an account wrote leave with that account. The server role cannot insert a row directly: `add_pub_stock_lines` adds lines under one lock for each pub, so two requests at once cannot pass the limit of 150 lines. The service role uses `edit_pub_stock_line` under the same lock to prevent duplicate renames. Count writes match both the row ID and the product and pack key. The app drafts an order and the pub sends it: no route contacts a supplier. `businessStockRoutes.test.ts` checks the route answers. `pubStockMigrationEffective.test.ts` checks the grants and the rollback. The permission matrix checks the change of operator and the limit through the route.

Migration 0344 adds the record of every stock change, `pub_stock_moves`, and gives browser roles no grant on it. A move names a line, the staff account that recorded it and no drinker. The server role reads moves and cannot insert, change or delete one directly: `count_pub_stock_line` saves a count and its move together, once for each attempt key, and `append_pub_stock_moves` adds every other move, only for a line the pub reads.

A move belongs to its line, not to its writer. A pub reads a move while it reads the line, and the line keeps the 0333 rule: the pub reads a line while the account that keeps it is one of its verified operators. So the pub's current staff read the whole record of each stock line that one of them keeps, whoever wrote an entry: each count, delivery, waste and sale, with its note. That includes the entries of a person who no longer runs the pub. A new operator reads none of a line's record only when no keeper of that line still runs the pub. No read gives a screen the account that wrote a move: the route answers a move's kind, amount, order, note and time. A move leaves with its line (ON DELETE CASCADE on `line_id`), and when an edit makes the line another product or pack: a trigger removes the old product's moves in the same transaction, so the record never lists them under the new name. A person who stops running the pub leaves their counts, deliveries, waste and sales in place. A person who deletes their account is taken off each move (`written_by` goes null, ON DELETE SET NULL), and no figure changes. The lines that person keeps leave with the account, with the moves on them.

What a line holds is its last count plus the moves after that count: `onHandTenths` in `lib/pubStock.ts` owns the rule, and the migration proof holds `pub_stock_moved` equal to it. The line holds its own anchor (`counted_seq`), so the figure does not depend on who wrote the count. A move carries a key that names its attempt, and a line books one move for a key, so a delivery sent twice is booked once. A key that starts `order:` is the delivery of that order alone (a table CHECK), and a move typed by hand never takes an `order:` or `tab:` key. A count that names the newest move its screen read is refused when a later move that is not a sale exists, so a tap on an old figure cannot drop a delivery, and a drink on a tab never refuses a manual count. A sheet can only set the first count on a line with no moves, including sales. A sale may be either sign: one above zero is a returned sale. No route books a sale. Every function that adds a move locks the line's row first, so that holds for any list of the pub's ids. A count is saved only with its place in the record: a trigger on `pub_stock_lines` raises on a direct update of a count, so code from before 0344 gets an error and never a wrong figure.

## Pub supplier orders

| Operation | That pub's verified operator | Any other account or anonymous | Service role |
| --- | --- | --- | --- |
| Read the pub's open orders and its newest closed ones | Own pub, by route | Denied | Allowed |
| Save a draft order | Own pub, by route | Denied | Allowed, by function |
| Mark an order sent or cancelled | Own pub, by route | Denied | Allowed, by function |
| Receive an order | Own pub, by route | Denied | Allowed, by function |
| Insert, change or delete an order directly | Denied | Denied | Denied |

Migration 0351 restricts calculated supplier orders to the service role. The database checks the current verified claim, locks open orders and stock lines, and checks the outstanding packs before saving. A saved attempt keeps its original order. A fresh stale request returns 409. Browser roles cannot call the function. The supplier route and stock migration tests cover recounts, duplicate attempts, database permissions and rollback.

Migration 0346 gives browser roles no grant on `pub_supplier_orders`. An order names products, a supplier's name and the operator account that wrote it. It holds no supplier contact and names no drinker, and no route contacts a supplier. A pub reads an order only while its writer is one of its verified operators, and an order leaves with the account that wrote it (ON DELETE CASCADE). The deliveries it added to the stock record belong to their stock lines (0344): a delivery stays while another account keeps its stock line, and leaves with a stock line that the deleted account kept itself. The server role reads orders and cannot write one directly. `pub_orders_for_stock` reads all visible open orders and the newest 20 closed orders in one snapshot. `add_pub_supplier_order` saves a draft under a lock on every id the pub has had, taken in one order, and refuses new drafts with 20 or more visible open orders by default. It refuses an account that is not in the list of the pub's operators, also when that list is null. Each save carries a key for its attempt: the same key sent again answers the same order and saves nothing, also when the stock list has changed since, because the route looks the attempt up before it reads the stock list. The table checks every line of an order (`pub_supplier_order_lines_ok`): its five fields, their lengths and whole packs, so no order holds any other field. `move_pub_supplier_order` is the one way a status changes: it checks the status and the revision the caller read under a row lock, by the same table as `canMoveOrder` in `lib/pubOrders.ts`. Receiving sets `received` and adds one `delivery` move for each line in the same transaction, so an order is received once. It locks the row of each stock line first. When two lines the pub reads hold one product, the delivery goes to the line counted last, and an order that names both lines is refused as one product twice. A change sent again after its own success answers that success and changes nothing. A receive with other amounts answers 409. `businessOrdersRoutes.test.ts` checks the route answers. `pubStockMigrationEffective.test.ts` checks the grants, the guards, the line checks, the table of moves and the rollback. The permission matrix checks the change of operator, one save sent twice at once and two receives at once through the route.

## Pub tabs

| Operation | That pub's verified operator | Any other account or anonymous | Service role |
| --- | --- | --- | --- |
| Read the pub's open tabs, tonight's closed tabs and what it sold | Own pub, by route | Denied | Allowed |
| Open a tab for a place in the pub | Own pub, by route | Denied | By `open_pub_tab` only |
| Add a round, change a quantity, remove a line, close or void a tab | Own pub, by route, at the revision it read | Denied | By `change_pub_tab_stock` or `change_pub_tab` only |
| Read the tabs table directly | Denied | Denied | Allowed |
| Write the tabs table directly | Denied | Denied | Denied |

Migration 0345 gives browser roles no grant on its table. A tab's label is free text of 24 characters or fewer. The screen asks for a table or a place in the pub, and nothing checks the words, so the label holds whatever the pub types. The table has no column for a drinker's name, phone, email or account, and no row holds a payment. Each row records the operator account that opened it and names no other person. A pub reads a row only while that account is one of its verified operators, so two staff share the tabs and a later operator of the same pub reads none of an earlier operator's. `written_by` keys to the auth user with ON DELETE CASCADE, so the tabs an account opened leave with that account. The server role cannot write the table: `open_pub_tab` opens a tab under one lock for each pub, so two requests at once cannot pass the limit of 80 open tabs, and `change_pub_tab` changes a tab only while it is open at the revision the caller read. A caller with an old revision gets 409 and the tab as it stands, and nothing is written. `closed` and `void` are final. Every open and every change carries the key of its attempt, and a key the pub already took answers the saved tab and writes nothing, so a retry never opens a second tab or adds a round twice. The table itself refuses a line that is not exactly a drink, a name, a whole quantity from 1 to 999 and a price from 0 to 50,000 pence, so a line has no key for a drinker's details and holds no unbounded value. A tab id from another pub answers 404, like an id that names nothing. `businessTabsRoutes.test.ts` checks the route answers. `pubTabsMigrationEffective.test.ts` checks the grants, the two functions, the line rule, the repeated attempts, the account deletion and the rollback. The permission matrix checks the change of operator, two rounds at once, an attempt sent twice and the limit through the route.

Migration 0347 adds `change_pub_tab_stock` and gives browser roles no grant on it. It changes a tab as `change_pub_tab` does and books the stock of that change in the same transaction: a sale for each round that goes on, and for each drink that comes off or is voided a returned sale (a sale above zero) of what its own round booked, newest round first. A round from before the stock line's last count, and a round that booked nothing, give nothing back. A tab change that is valid is saved even when its stock cannot be booked, or a stock line stays locked for more than one second: it then stands under its attempt key with no stock move, and a repeat changes nothing. The function locks every stock line it may touch in one statement, by id, and names each line by id in its moves, so it takes no second lock out of order. It adds moves only through `append_pub_stock_moves`, so a move goes only to a stock line the pub reads now, and a later operator's tab takes nothing from an earlier operator's line. A sale goes only to a line that is the pour's product and pack when the change is written. A put-back is read from the moves the tab booked on a line, so a line that was removed, or that became another product and lost its moves (0344), gets nothing and the tab still changes. A move records the staff account that made the tab change, a product and the tab's id. It names no drinker and no payment. A caller that is not one of the accounts that run the pub changes nothing. A close and a read book nothing. `pubTabStockMigrationEffective.test.ts` checks the grants, a count between the pour and the close, the repeated attempts, the put-backs round by round, a stock line that became another product, two tabs at one instant, a stock line that stays locked, a failing stock record and both rollback orders. The permission matrix checks the sale, its writer, the put-back and the state before 0347 through the route.

## Pub day book

| Operation | That pub's verified operator | Any other account or anonymous | Service role |
| --- | --- | --- | --- |
| Read one trading day of the pub in totals | Own pub, by route, today or an earlier day | Denied | Allowed |

The day book is a read. It adds no table, no column and no function, and it writes nothing. `GET /api/business/day` answers one pub's trading day, from 05:00 to 05:00 on the London clock: what the closed tabs took, the open tabs as a count and a value, the voided tabs as a count, the drinks sold, the day's stock moves, the table requests as counts and the nights the pub put on. It answers totals only. No part holds a drinker, a member of staff, an account or a tab's label. Each part is read through the store that owns its rows, so each keeps that store's rule: the tabs are the ones an account that runs the pub now opened (0345), and the stock moves are the ones on a stock line the pub reads now (0333, 0344). A later operator of the same pub reads zeros for an earlier operator's tabs and stock. The table requests and the nights are the pub's, as on the Tonight screen. Each part answers by itself: a part whose table is not there yet, or whose read failed, says so and the other parts still answer, and no part answers a zero it did not read. Each read has a stated bound (3,000 tabs, 150 stock lines, 10,000 moves), and a day past a bound is a part that failed, never a total over part of the rows. "Needs you" holds only counts of rows the pub can open: table requests with no answer, tabs left open from an earlier day, and counted stock lines below par. `dayBook.test.ts` checks the day's edges on both clock-change days and each total. `businessDayRoute.test.ts` checks the route answers, each part failing by itself and the change of operator. The permission matrix checks her day's money, an earlier day and the later operator through the route on PostgreSQL.

## Mutual add links

The owner creates and revokes invite capabilities through the existing follow route. Bulk revocation needs no token. A recipient can accept a live capability unless either account blocks the other. Private owners can consent through a capability. An own link opens management. Self-follow remains prohibited.

| Operation | Owner | Mate or stranger | Blocked account | Anonymous |
| --- | --- | --- | --- | --- |
| Create or revoke the owner's invites | Allowed | Denied | Denied | Denied |
| Accept a live invite | No self-follow | Allowed | Generic unavailable | Sign-in required |
| Read or write invite tables directly | Denied | Denied | Denied | Denied |
| Execute invite RPC directly | Denied | Denied | Denied | Denied |

The service-mediated route holds the RPC grant. `helpers/addLinkInvitePermissionCases.ts` extends the existing effective matrix at the route and database doors. `addLinkInviteMigrationEffective.test.ts` holds atomicity, expiry, cap, replay, deletion and rollback proofs. These authored proofs need an authorized PostgreSQL run.

**Why the route door carries the weight.** Astra's delta audit (6 September
2026, F07) read the Supabase advisor and reported `rls_enabled_no_policy` on a
set of tables that are service-mediated by design, the Social Crew family among
them. A table with RLS on and no policy is refused to every browser role, which
is the strongest table answer there is; what it does not say is whether the
route in front of it gates correctly, because the route holds the service-role
key and RLS never runs for it. The answer to that advisory is not a policy. It
is this file, asserted per role, per resource, with reads and writes separated.

**Default-deny tables (migration 0068, unchanged by 0159).** These tables carry
RLS plus an explicit `*_client_deny` policy for `anon` and `authenticated`
(`using (false)`), with grants revoked from browser roles. Reads and writes go
through `/api/*` on the service-role path only; the matrix cells below are the
proof, not a second policy. The closed list is:
`plan_invites`, `plan_constraints`, `plan_route_proposals`, `plan_votes`,
`plan_vote_requests`, `plan_vibe_votes`, `plan_vibe_vote_requests`,
`plan_actions`, `plan_completions`, `rounds`, `round_members`, `round_stops`,
`round_spends`, `round_price_line_charges`, `community_price_reports`,
`pint_drop_reports`, `pint_drop_reactions`, `pint_drop_comments`,
`crawl_story_stops`, `rate_limits`, `push_tokens`, `social_oauth_states`,
`analytics_event_receipts`, `email_subscribers`, `feed_freshness`,
`weather_snapshots`, `weather_recommendations`, `area_demand`, `walk_route_legs`,
`venue_operators`, `operator_proposals`, `referral_invite_codes`,
`referral_erasure_blocks`, `referral_edges`, `referral_qualification_events`,
`pro_feature_unlock_ledger`, `drink_ratings`, `venue_ratings`, `price_confirms`,
and `night_signal_claims` (SELECT re-opened with an explicit approved-claim
predicate). `pub_presence` is service-mediated for writes; browser SELECT, when
granted, is the single non-expired read rule from 0159. Catalogue tables
`drinks` and `pub_heritage` are not on this list. `crawl_stories` is not on it
either: since 0178 browser roles hold no grant on it, and its read policy
admits `public` rows only, so an unlisted crawl's slug never lists.
`payday_pint_pending` and `payday_pint_subscribers` are service-role only.
Browser roles cannot read or write either table, or call `confirm_payday_pint`
or `unsubscribe_payday_pint` (migration 0252). The weekly delivery claim,
request preparation and settlement RPCs are also service-role only (migration 0268).
`nudge_job_cursors` and `night_signal_broadcasts`, including their claim and
progress or settlement RPCs, are service-role only (migrations 0270 and 0271).

`operator_facts` (0217) is a public read by design: anon and authenticated
hold SELECT on the public columns of a published row only (`withdrawn_at is
null`), never `account_id`, `proposal_id` or `withdrawn_at`, and no browser
write. The moderator branch of `/api/operator-proposals` calls
`public.decide_operator_proposal(text, text, text)` (0235) through the service role.
Only `service_role` can execute that function. `PUBLIC`, `anon` and
`authenticated` have no execute grant.

**Three rules every denied cell is held to.** A refusal answers the honest
status. It discloses no protected value, asserted over the whole serialized
body rather than over the fields a reader remembered to check. And it has no
side effect, asserted as a truth read of the row it was aimed at, taken either
side of the attempt. A resource id that names nothing must answer exactly as
one that belongs to somebody else, or the refusal is an existence oracle.

Timed-deal reads expose prices, hours, conditions and report dates, never contributor
identities or report actor hashes. Hidden and expired rows do not appear in public
reads. Staff see hidden and reported rows without identities. Reports do not change
the price record. The [timed-deal API contract](../WRITE_SURFACE_CERTIFICATION.md#timed-deal-api)
owns report identity and deduplication.
The timed-deal cells use real routes, PostgreSQL and PostgREST in the core suite.

## Actors and doors

| Actor | How it reaches the app |
| --- | --- |
| anonymous | no bearer, or the anon key alone |
| owner (alice) | her Supabase access token; owns everything private below |
| invited participant (bob) | holds a pending Crew invitation, then a seat, then is removed |
| unrelated user (dave) | a signed-in account with no relationship to anything here |
| blocked user (carol) | a mutual follower of the owner whom the owner has blocked |
| legacy guest (device RSVP) | a Plan seat with a capability token and no account behind it |
| capability | a Plan member token or invite token, which is not an identity |
| staff (moderator) | the `ADMIN_TOKEN` credential through a header or admin session, never account ownership |

Carol differs from Bob by the block alone: both are mutual followers of the
owner, so a cell that refuses Carol is measuring the block rather than a
missing follow.

Two doors. The API route runs through the service-role client and gates in
code. The table is what a browser JWT can read through PostgREST, gated by RLS.
The service role never reaches a client path.

## Cells

Allowed means the actor gets the private data or the write lands. Denied means
the honest refusal for that route (401, 403, 400 or 409) and no change.

| Cell | anonymous | user B | user A | capability |
| --- | --- | --- | --- | --- |
| Public venue evidence (`/api/venue/[id]`, visible drops and prices) | allowed | allowed | allowed | n/a |
| Private availability (`GET`, `PUT /api/check-ins?scope=availability`) | 401 | A’s current dates and area only if A selected B and they remain mutual, unblocked and unmuted | own audience, dates, area and withdrawal | denied |
| Availability table and RPCs (`friend_availability`, `friend_availability_for`, `replace_friend_availability`) | denied | denied | denied | service role through the RPCs only |
| Listing answers (`GET`, `PUT /api/listing-rsvps`) | 401 | own status, total going count, and mutual unblocked mates going only | same | denied |
| Listing night (`GET /api/listing-rsvps?night=…`) | 401 | own Plan replies and visible Crew decisions only, with own arrival for active members | same | denied |
| Listing answers at the table (`listing_rsvps`) | denied | denied | denied | denied |
| Listing database RPCs (`listing_going_counts`, `read_listing_rsvps`) | denied | denied | denied | denied |
| Read A's Plan (`GET /api/plans/[id]`, getin, recap) | preview only | preview only | preview only with a bare account bearer | host or guest member token: member state |
| A's claimed seat cookie or token on a shared device (every `/api/plans/[id]` route that takes a seat) | member writes 401 `PLAN_SIGN_IN_REQUIRED`, reads the preview | answered exactly as a wrong seat token: the preview, or the route's own 403 or 404. Open it up is 404 and the Crew write refuses the seat at the table. A recap save is 403 | the seat's powers, signed in by the read credential or the route's own bearer | an unclaimed seat from before Plans needed an account acts for whoever holds it |
| List the account's crawls (`GET /api/plans`) | denied (401) | B's hosted and joined non-terminal Plans only, with their stops | A's hosted and joined non-terminal Plans only, with their stops | n/a: a member token lists nothing |
| Read A's Plan at the table (`plans`, `plan_stops`, `plan_crew_members`) | denied | no rows | own rows | seat bound to an account: rows while the seat is live |
| The seat token column (`plan_crew_members.token_hash`) | denied | denied | denied | denied |
| Edit A's Plan (`PATCH` stops, invite rotate, presence) | denied | denied | denied with a bare bearer | saving the route, deciding a proposal, rotating the link, removing an RSVP and completing the night: host token only (403 for a guest); vote, propose, add a need and check in: host or guest member token |
| Shortlist invite and votes | invite preview only, vote API denied | current invite and claimed handle required | same as user B | one vote per account, confirmed links refuse votes |
| Shortlist confirmation and organiser view | denied | denied | denied with a bare bearer | live host token only. Browser roles cannot read or write shortlist rows |
| Plan writes at the table | denied | denied | denied | denied |
| Plan cover photo read (`GET /api/plans/[id]/cover`) | denied (403): an unknown Plan answers the same | denied with a bare bearer | denied with a bare bearer | a live host or guest member token, or the Plan's current invite token |
| Plan cover photo write (`POST` and `DELETE /api/plans/[id]/cover`, `set_plan_cover`) | denied | denied | denied with a bare bearer | the host's live member token only. A guest seat is denied and nothing moves |
| The cover column or function at the table (`plans.cover_object_key`, `set_plan_cover`) | denied | denied | denied | browser roles denied: the service role only |
| Plan beacon and mystery reads (`GET /api/plans/[id]/beacon`, `presentation`) | denied | denied with a bare bearer | denied with a bare bearer | live collaboration-authorised member token only |
| Plan beacon PUT/DELETE and mystery PUT | denied | denied with a bare bearer | denied with a bare bearer | host only, with current route checks |
| Plan beacon and mystery tables or RPCs | denied | denied | denied | browser roles denied, service-mediated routes only |
| Crew live location read (`GET /api/plans/[id]/live-location`) | denied | denied with a bare bearer | denied with a bare bearer | live collaboration-authorised member token, or `?via=crew` with the verified account of an active Open Crew seat: the other sharing members' latest fix, during the night only |
| Crew live location PUT/DELETE | denied | denied with a bare bearer | denied with a bare bearer | its own position only; PUT requires the read authority above; DELETE permits a current seat to stop even when collaboration or account eligibility prevents reads; Stop revokes uploads across clients until a new tap after Stop; a stopped share or a share outside the night is 409 |
| Crew live location tables or RPC (`plan_live_locations`, `plan_live_location_stops`, `plan_live_location`) | denied | denied | denied | browser roles denied, service-mediated route only |
| Read A's crew Pals (`GET /api/plans/[id]/pals`, "Crew Pals") | preview only | preview only | preview only with a bare account bearer | host or guest member token: the Pals of the OTHER members whose owners set `pub_pals.crew_visible` and did not hide them, by Pal name and look only, never an account id, seat id or handle |
| Another member's Pal at the table (`pub_pals`, including `crew_visible`) | denied | no rows | own row only | n/a |
| Invite acceptance (`POST /api/plans/[id]/join`, a Going RSVP at `POST /api/invite/[token]/rsvp`) | denied: sign-in and a handle are required | one seat per account, spent invite refused | n/a | the host's current invite token: ONE guest capability, a seat that may vote, propose, add a need and check in, never edit; a rotated token lets nobody new in |
| Decline a public Plan invite | denied: sign-in and a handle are required | may change the reply bound to their seat | n/a | a decline revokes the guest seat. The public list omits declined replies. Only the service role can read the RSVP table or call the write function. |
| Plan RSVP host push | n/a | n/a | n/a | a reply that becomes Going (new, or changed from Maybe or Declined) sends one alert per Plan in three minutes to the account linked to the host seat, on its browser and phone Plan alert registrations with active sessions, and on its message alert devices unless the account turned Plan alerts off. A phone alert shows only the Plan name. Maybe and Declined replies, including Going changed to either, send nothing. |
| Removed member | n/a | preview at the route and no rows at the table, immediately | n/a | revoked token: preview, presence and live location refused, and their shared position deleted |
| Unfurler (`/api/plan-card`) | PNG from the preview only | same | same | same |
| List Night Memories (`GET /api/night-memories`) | 401 | own only | own only | n/a |
| A's Moments (`GET /api/night-memories/[id]/moments`) | 401 | empty list | own rows | n/a |
| A Story contributor's Moment in A's Memory, listed by A (`GET /api/night-memories/[id]/moments`) | n/a | n/a | absent: the list holds A's own Moments only, with no caption and no signed photo URL for the contributor's | n/a |
| Add a Moment to A's Memory | 401 | denied | allowed | n/a |
| Describe A's photo Moment (`PATCH alt-text`) | 401 | 403 | allowed | n/a |
| `night_moments` at the table | denied | no rows, no writes | own rows, no writes | n/a |
| `night_stories` source text at the table, including published public Stories | denied | no rows, including accepted editors | host rows only, no writes | service role reads all rows |
| Story contributors and publication proposals at the table | denied | own contributor row or requested proposal only | host reads all rows for the Story | no browser writes |
| Story Moment links at the table | denied | no rows | host rows only | no browser writes |
| Published public or unlisted Story through the application reader | redacted public fields | redacted public fields for non-members | host retains source text | private drafts stay private |
| A's upload object (`storage.objects` and the bucket paths) | invisible | invisible | invisible; only a server-minted signed URL serves it | n/a |
| Read latest logged drink (`GET /api/pint-drops?ownLatestDrink=1`) | 401 | own drink only | own drink only | n/a |
| Find local offers (`GET /api/vibes/offers`) | public, visible reports for one named area or city and one day in the next week | same | same | n/a |
| Read timed deals (`GET /api/deal-prices?venueId=…`) | visible, unexpired deals only | same | same | n/a |
| Submit or correct a timed deal (`POST /api/deal-prices`) | 401 | verified contributor, own actor only | verified contributor, own actor only | a Plan token is 401 |
| Report a timed deal (`POST /api/deal-prices`, `action: report`) | allowed | same | same | no account authority required |
| Review timed deals (`GET /api/admin/deal-prices`) | 403 | 403 | 403, including the contributor | `ADMIN_TOKEN` only |
| Hide, restore or keep a timed deal (`POST /api/admin/deal-prices`) | 403 | 403 | 403, including the contributor | `ADMIN_TOKEN` and current revision required. Stale and missing rows both return 409 without a change. |
| Timed-deal tables (`deal_prices`, `deal_price_reports`, 0254) | no reads or writes | no reads or writes | no reads or writes | service role only, with RLS enabled |
| Timed-deal RPCs (`report_deal_price`, `moderate_deal_price`, `list_deals_for_review`) | denied | denied | denied | service role only. `PUBLIC` has no execute grant. |
| Price snapshot archive (`price_snapshots`, `price_snapshot_rows`, 0307) | no reads or writes | no reads or writes | no reads or writes | service role reads, inserts and deletes only, with RLS enabled. No role updates a stored snapshot. |
| Log a price (`POST /api/price-submit`, `POST /api/pint-drops`) | 401 | allowed under own actor | allowed under own actor | n/a |
| Confirmation | 401, no row; anon and authenticated inserts refused at the table | a matching figure confirms and `pintTrust` becomes `confirmed` | a different figure does not confirm and `pintTrust` stays `disputed` | n/a |
| Edit own price observation | n/a | newer-wins under own actor | newer-wins under own actor | n/a |
| Edit another's price row at the table | denied | denied | denied | n/a |
| Hidden rows and `actor` or `hidden_at` columns at the table | denied | denied | denied | n/a |
| Pint Drop and structured visit rows at the table, including an anonymous author's handle and moderator notes | denied | denied | denied | n/a |
| `community_prices.contributor_handle` at the table | denied | denied | denied | n/a |
| Price award ledger and write records at the table | denied | denied | denied | denied. Price and moderation triggers write the ledger. |
| Price award RPCs (`read_price_points`, `price_points_earned`) | denied | denied | denied | service role only |
| Read Social reports or flagged DMs, resolve a report, review a DM, suspend or reinstate (`/api/admin/social-safety`) | 403 | 403 | 403 | Both an admin credential (`ADMIN_TOKEN` header or admin session) and an active moderator staff role are required. Suspension and reinstatement require a reason. Each state change writes its audit row in the same transaction. |
| View a flagged DM attachment (`POST /api/admin/social-safety`, `view_message_evidence`) | 403 | 403 | 403 | Moderator access only. Reported content remains available after an unsend. Each read covers one flagged message and records an audit row. Photo URLs expire after 180 seconds. |
| View reported content (`POST /api/admin/social-safety`, `view_report_evidence`) | 403 | 403 | 403 | Moderator access only. Only the post, comment or quote named by an open report is available. Evidence includes its full text and, for posts, the primary photo, every carousel photo and video. Parent threads and other items by the author are excluded. Every read writes an audit row. Media URLs expire after 180 seconds. |
| Remove reported Social content (`POST /api/admin/social-safety`, `remove_reported_content`) | 403 | 403 | 403 | An active named moderator can hide the post, comment or quote named by an open report. The same transaction records the decision and closes the report. |
| `social_report_evidence_audit` at the table | denied | denied | denied | RLS on with no policy or browser grant; service role can only select and insert |
| `message_flag_reviews`, `message_flag_evidence_audit`, `social_account_moderation_audit` at the table | denied | denied | denied | RLS is on with no policy or browser grant. The service role can only select and insert. |
| Moderator confirm, restore, review lanes, hide a price | 403 | 403 | 403 | `ADMIN_TOKEN` only |
| Delete account (`DELETE /api/account`) | 401 | own account only, whatever the body names | own account only | n/a |
| Export account data (`GET /api/account/export`) | 401 | own account only, whatever the query names | own account only | not an identity: 401 |
| Read A's PUBLIC profile card (`GET /api/profiles/[handle]`) | allowed | allowed | allowed | n/a |
| Read A's PRIVATE profile card | limited card | full for a mate, limited for anybody else | full: she owns it | n/a |
| Read A's points breakdown (`GET /api/profiles/[handle]/points`) | 403 | 403 | own breakdown only | n/a |
| Read A's follow lists (`GET /api/profiles/[handle]/followers`, `following`, `lot`) | 401 | verified Social account with a claimed handle | same | n/a |
| Read the starter packs (`GET /api/starter-packs`) | 401 | verified Social account with a claimed handle | same | n/a |
| Read pub-tagged Social media (`GET /api/social/posts?venue=…`) | 401 | readable media only when the exact pub tag is visible to the reader | same restrictions | verified Social access required |
| Call `read_social_venue_posts` directly | denied | denied | denied | service role only ([0290](../../supabase/migrations/20261202001100_0290_social_venue_media.sql)). The function applies post audience, exact-venue access, blocks, mutes and media approval. |
| Set who can see A's profile (`PATCH` `visibility`) | denied | 403, and the stored choice does not move | allowed | n/a |
| A's `profiles` row at the table, the choice included | denied | no rows | own row, without the reporter's text, the reporter hashes or the moderator's note (0265) | n/a |
| Write A's `profiles` row at the table (handle, founding number, avatar moderation, report count, moderator note, or delete) | denied | denied | denied | n/a |
| Insert an ownerless `profiles` row at the table | denied | denied | denied | n/a |

Migration `0216` limits raw Story reads to the host for every publication state.
It retains the authenticated SELECT grant because contributor, proposal and Moment-link policies query the Story table.
The service role continues to read source rows for the application projection.
Story departure retention follows the [account-deletion rule](../rules/app-auth-and-account-routes.md#an-account-leaves-in-two-phases-the-storage-api-owns-the-bytes-the-trigger-owns-).
The `0216` rollback restores raw public Story reads for unrelated authenticated accounts, including retained names.
It changes no source text or grants.
`accountDeletionStoryRedactionEffective.test.ts` checks deletion, public redaction, raw reads and rollback over every migration.

Crew attendance uses service-only entry points for attestation, member reads,
reporting, moderator reads and corrections, own-account export, and bounded
cleanup. Direct table grants remain revoked for the service role as well as
browser roles. Moderator reads and decisions require an active independent
staff role. Every unexpired record shown to an ordinary guest belongs to that
guest. A block does not prevent the guest from reporting their own mark.
Host marking still refuses a blocked target. Expired records are absent from
application reads and exports before cleanup. The central effective suite
holds the table and RPC grant cells. The attendance effective suite holds the
actor, membership, window, revision and moderation decisions.

## Cells added for the wider roles

The column here is the ROLE rather than the account, because these resources
are where the roles differ. Denied is the honest refusal plus no disclosure and
no side effect, as above.

| Cell | anonymous | unrelated | blocked | invited (pending) | member | removed member | owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Raise a Crew over a Plan (`POST /api/social/crews`) | denied | denied, Plan untouched | n/a | n/a | n/a | n/a | host seat only |
| Read an unlisted Crew (`GET /api/social/crews/[crewId]`) | denied | preview with the current share token | denied | preview for the named invitee | active membership, no mutual follow required | denied, immediately | allowed |
| Read pending Crew invitations (`GET /api/notifications`) | no invitation data | no invitation data | no invitation data | own eligible invitations with verified Social access, including with a pending or declined join request | no invitation for a Crew already joined | no invitation data | no invitation for own Crew |
| Preview a crawl (`GET .../public`) | public crawl or current share token | same as anonymous | denied | same as anonymous | same as anonymous | denied | allowed |
| Request to join (`POST .../join-requests`) | denied | allowed if requests are open and the crawl is visible | denied | allowed if requests are open | already a member | denied | already the host |
| Read and decide on join requests (`GET .../join-requests`, `PATCH .../join-requests/[id]`) | denied | denied | denied | denied | co-host only | denied | allowed |
| Set join request intake and capacity (`PATCH /api/social/crews/[crewId]`) | denied | denied | denied | denied | denied | denied | current authority revision required |
| Set own open-crawl arrival (`POST .../arrival`) | denied | denied | denied | denied | own seat during the night only | denied | own seat only, excluded from guest receipts |
| Invite to a Crew | denied | denied | may not be invited | denied | co-host only | denied | allowed |
| Spend an invitation (`PATCH .../invitations/[id]`) | denied | denied, invitation stays pending | denied | allowed, once | n/a | spent invitation is not a way back | n/a |
| Change a Crew's visibility, remove a member | denied | denied | denied | denied | denied | denied | allowed |
| Read the group chat link (`GET /api/social/crews/[crewId]`) | denied | denied | denied | denied | active Crew members, including co-hosts | denied immediately | allowed |
| Set or remove the group chat link (`PATCH /api/social/crews/[crewId]`) | denied | denied | denied | denied | denied | denied | current link revision required for changes |
| Group chat link RPCs at the database | denied | denied | denied | denied | denied | denied | Only the service role can call the read and write functions. |
| Read the host's meeting note (`GET /api/social/crews/[crewId]`) | denied | denied | denied | denied | active Crew members, including co-hosts | denied immediately | allowed |
| Set or remove the meeting note (`PATCH /api/social/crews/[crewId]`) | denied | denied | denied | denied | denied | denied | current note revision required for changes |
| Meeting note RPCs at the database | denied | denied | denied | denied | denied | denied | Only the service role can call the read and write functions. |
| Crew tables and Crew RPCs at the table | denied | denied | denied | denied | denied | denied | denied |
| Removal correction ledger (`social_crew_removal_corrections`, 0245) and direct correction RPC | denied | denied | denied | denied | denied | denied | denied. The service role may call the correction and select/insert the append-only ledger, but may not update/delete it. |
| Departure sweep (`release_departed_social_crew_places`, 0246) called directly | denied | denied | denied | denied | denied | denied | denied. Only the service role runs the sweep. No API role may call the internal per-crew step. |
| Crew block cases (`social_crew_block_cases`, 0248) and their moderator calls (`read_social_crew_block_cases_admin`, `decide_social_crew_block_case_admin`, `purge_expired_social_crew_block_cases`) at the database | denied | denied | denied | denied | denied | denied | Denied. RLS is on with no policy. No role reads the table, the service role included. Only the service role runs the three calls. No role runs their internal functions, `_social_crew_block_case_blockers` included. |
| Read Crew attendance (`GET .../attendance`) | denied | denied | own unexpired mark while still active | denied | own unexpired mark | denied | markable guest list, also for a co-host |
| Record Crew attendance (`POST .../attendance`) | denied | denied | denied for a blocked target | denied | denied | denied | owner or co-host, eligible active guests only, during the night |
| Report an attendance mark (`POST .../attendance/report`) | denied | denied | own current unexpired mark while still active | denied | own current unexpired mark | denied | own current mark only, if one exists |
| `social_crew_attendance`, `social_crew_attendance_reports` at the table | denied | denied | denied | denied | denied | denied | denied, including direct service-role access |
| Attendance RPCs called directly by a browser role | denied | denied | denied | denied | denied | denied | denied |
| Private see-again (`GET .../see-again`) | 401 | 404, same as unknown Crew | neutral, no outcome | 404 | own choices and same-context mutual only, with active accounts and current host attendance | 404 | 404, no host reader |
| Private friendship choice (`POST .../see-again`) | 401 | neutral acknowledgement, no write | same neutral acknowledgement | same | explicit friendship consent, guarded window and pair transaction | same neutral acknowledgement | same neutral acknowledgement, no host choice |
| See-again tables (`social_crew_see_again_pairs`, `social_crew_see_again_choices`) | denied | denied | denied | denied | denied | denied | denied, including direct service-role access |
| See-again RPCs called directly | denied | denied | denied | denied | denied | denied | denied. Only the service role calls the guarded read/write, own export and bounded expiry functions. No moderator choice reader exists. |
| Cancel one Crew occurrence (`cancel_social_crew_occurrence_admin`) and read its audit | denied | denied | denied | denied | denied | denied | Service-only RPC with an active independent moderator, reviewed revision/status and reason. Service role may read the audit but cannot insert, update or delete it directly. No app route exists. |
| Read a conversation (`GET /api/messages/[id]`) | 401 | own empty thread; naming a participant is refused | same as unrelated | n/a | n/a | n/a | allowed to both participants |
| Send into a conversation | denied | denied, thread does not grow | denied | n/a | n/a | n/a | allowed |
| Message alert preferences (`/api/message-notifications`) | 401 | own preferences only | own preferences only | n/a | own preferences only | n/a | A thread mute requires current membership. An asserted user id never selects the owner. |
| Message online status (`POST /api/message-online`) | 401 | own setting and eligible online contacts | own setting and eligible online contacts | n/a | own setting and eligible online contacts | n/a | The server checks both people exchanged live messages after either chat deletion, blocks, account status and both privacy choices. No raw activity time leaves the server. |
| `message_online_status` and online-status RPCs at the database | denied | denied | denied | n/a | denied | denied | Service role only. Account deletion removes the row before the account archive is written. |
| Plan alert settings (`GET /api/push-tokens`, `PATCH /api/push-tokens` with `{ optOut }`) | 401 | own setting only | own setting only | n/a | own setting only | n/a | A verified bearer with a session id is required. The server derives the account. An asserted user id never selects the owner. The answer holds the opt-out only. |
| Release a message device (`DELETE /api/message-notifications`) | denied without the complete device secret and binding session id | same | same | device secret and binding session id only | same | same | A browser subscription or platform-prefixed native token releases only its exact stored session binding. It returns no account data. |
| Resolve a notification preview (`PUT /api/message-notifications`) | no preview | live verified device session and exact subscription secret | same | current device binding only | same | same | Browser subscriptions only. Native tokens are refused. The auth.sessions row, device session, recipient and delivery claim must match. Current consent, membership, message state, blocks and mutes are checked again. Transport payloads contain no private preview text. |
| `message_notification_preferences`, `message_push_subscriptions`, `message_notification_mutes`, `message_notification_claims` at the table | denied | denied | denied | n/a | denied | denied | Service role only. Consent starts disabled. Account deletion removes subscriptions, preferences, mutes and claims. |
| Follower delivery targets (`new_follower_push_targets`, 0293) at the database | denied | denied | denied | n/a | denied | denied | Service role only. Delivery rules are in the [push runbook](../WEB_PUSH.md#follower-alerts). |
| Plan and Crew push targets (`account_push_targets`, `claim_plan_start_alert`, `plan_start_alerts`, 0298) at the database | denied | denied | denied | n/a | denied | denied | Service role only. Delivery rules are in the [push runbook](../WEB_PUSH.md#plan-alerts). |
| Price alert preferences (`/api/price-alert`) | 401 | own preference only | own preference only | n/a | own preference only | n/a | The server derives the account. The response never includes the subscription secret. |
| `price_alert_preferences`, `price_alert_claims`, `price_alert_listing_seen`, `price_alert_snapshot_jobs` and the price alert RPCs at the database | denied | denied | denied | n/a | denied | denied | Service role only. Account deletion removes preferences and claims. |
| `conversations`, `messages` at the table | denied | no rows | no rows | n/a | n/a | n/a | Participant rows, SELECT only. Browser reads exclude unsent message rows (0230). No browser role reads who reported a message (`messages.flagged_by`, 0257). |
| Unsend a message (`action: "unsend"`) | denied | denied, message unchanged | denied | n/a | sender only | denied | Sender only. Other participants are refused. |
| Delete a chat for yourself (`action: "delete"`) | denied | denied, no mark written | denied | n/a | own inbox only | denied | allowed, for the caller's own inbox only |
| Leave a group (`action: "leave"`) | denied | denied | denied | n/a | allowed | repeated leave succeeds without restoring membership | Allowed. Direct conversations cannot be left. |
| Change group details or read a group photo (`/api/messages/[id]`) | denied | no group details | no group details | n/a | allowed while a member | no group details | Live members only. Writes require an eligible account. The photo reader serves only the current generation. |
| Group photo generation and details events at the table | denied | no rows | no rows | n/a | read only | no rows | Live members may read. Only the service role can call `update_group_chat_details`. |
| `conversation_deletions`, `record_conversation_message_page` and `delete_conversation_through_message` at the database | denied | denied | denied | n/a | denied | denied | Denied. Service role only. |
| `pubmax_private.message_visibility_counters` and `pubmax_private.conversation_message_reads` at the table | denied | denied | denied | n/a | denied | denied | Denied, including direct service-role access. Security-definer functions manage these tables. |
| Legacy `delete_conversation_for_viewer` at the database after migration `0277` | denied | denied | denied | n/a | denied | denied | Denied, including service-role execution. |
| A message photo (`GET .../photo/[messageId]`) | denied | denied | denied | n/a | n/a | n/a | Participant only. Unsent photos are refused. |
| A reported message's attachment | gone from the thread and from the serving door, for its own participants |||||||
| Photo tag inbox (`GET /api/social/tags`) | 401 | own lane only | own lane only | n/a | n/a | n/a | own lane only |
| Read a Wanted (`GET /api/wanted`) | 401 | own list only | own list only | n/a | n/a | n/a | own list only |
| Read, log, correct or remove a Diary entry (`GET`, `POST /api/diary` with `action: "update"` or `"delete"`) | 401 | own entries only; a body owner is ignored | own entries only | n/a | n/a | n/a | own entries only |
| `diary_entries` at the table | denied | no rows | no rows | n/a | n/a | n/a | own rows, SELECT only; a write is refused at the grant (0174) |
| Add a pub, or read the pubs you added (`POST`, `GET /api/venue-submissions`) | 401 | own submissions only; a body owner is ignored | own submissions only | n/a | n/a | n/a | own submissions only |
| Attach a menu file (`POST /api/venue-submissions`, multipart) | 401 | 404 on another account's submission | 404 on another account's submission | n/a | n/a | n/a | own pending submission, up to three files |
| `venue_submissions`, `venue_submission_files` at the table | denied | denied | denied | n/a | n/a | n/a | denied: no browser grant, service role only (0189) |
| Decide a submission, read the queue (`/api/admin/venue-submissions`) | 403 | 403 | 403 | 403 | 403 | 403 | 403; `ADMIN_TOKEN` only |
| Send a "That's wrong" note (`POST /api/venue-corrections`) | 401 | written as their OWN note; a body owner is ignored | written as their own note | n/a | n/a | n/a | own note; nobody reads it back but staff |
| `venue_corrections` at the table | denied | denied | denied | n/a | n/a | n/a | denied: no browser grant, service role only (0203) |
| Read the corrections queue, resolve or dismiss (`/api/admin/venue-corrections`) | 403 | 403 | 403 | 403 | 403 | 403 | 403; `ADMIN_TOKEN` only, and the queue names no reporter |
| `regular_night_reports`, `regular_night_report_still_on` at the table | denied | denied | denied | n/a | n/a | n/a | denied: no browser grant, service role only (0206) |
| Read a saved-pub list (`GET /api/saved-pubs`) | public by design |||||||
| Set or toggle a saved pub, or create a list (`POST /api/saved-pubs`) | 403 on a claimed handle, 404 on a handle with no profile row | 409 if the supplied handle differs from the linked handle. Neither list changes. ||||| allowed |
| Resume a bookmark (`ensureSaved`) or use the pub page shortcut (`wantToVisit`) | denied | 409 on a different handle. Neither list changes. ||||| adds once to the selected list or to Want to Visit respectively |
| Carry the first-run "Been here" taps (`POST /api/saved-pubs` with `action: "carryBeenHere"`) | 401, after the 403 and 404 above | adds to their OWN "Been here" list, never the named one; adds only, never toggles, never another list ||||| adds to their own "Been here" list |
| `saved_pubs` at the table | denied | no rows, and a write is refused at the grant (0172) ||||| own rows, SELECT only; a write is refused at the grant |
| A legacy device RSVP (capability, no account) | reads the Plan it is a seat on; may not collaborate; names nobody at the inbox, the Wanted list, the export or deletion |||||||

## Nearby Been proof (migration 0240)

| Cell | anonymous | another account | owner |
| --- | --- | --- | --- |
| Nearby check-in (`POST /api/saved-pubs`, `action: nearbyCheckIn`) | denied | writes only its own proof | allowed with a fresh, accurate fix within 200 metres |
| Read, insert, update or delete `nearby_visits` directly | denied | denied | denied |

The server discards precise coordinates after checking proximity. It keeps only
the account, canonical venue and first check-in time. Its insert is idempotent.
The service role cannot update proof. Account deletion removes the records.

## Private leagues (migration 0239)

These cells use Alice as the owner, Bob as a member, and Dave as an unrelated
signed-in user. Every allowed route requires a verified Social account.

| Cell | anonymous | owner (Alice) | member (Bob) | unrelated user (Dave) |
| --- | --- | --- | --- | --- |
| List leagues (`GET /api/leagues`) | 401 | own memberships only, without codes | own memberships only, without codes | own memberships only, empty for this league |
| Create (`POST /api/leagues`) | 401 | creates for the caller | creates for the caller | creates for the caller, ignoring asserted owner fields |
| Read the board (`GET /api/leagues/[id]`) | 401 | allowed | allowed | 404 |
| Join by code (`POST /api/leagues/join`) | 401 | existing membership, no duplicate | existing membership, no duplicate | joins with the current code |
| Leave (`POST /api/leagues/[id]/leave`) | 401 | 409, must delete instead | removes only the caller's membership | 404 |
| Delete (`DELETE /api/leagues/[id]`) | 401 | deletes the league and its memberships | 404 | 404 |
| New code (`POST /api/leagues/[id]/code`) | 401 | allowed, old code stops working | 404 | 404 |
| Invite a mate (`GET`, `POST /api/leagues/[id]/invite`) | 401 | lists eligible mates and sends a direct message | same as owner | 404 |
| Read or write `leagues` and `league_members` directly | denied | denied | denied | denied |
| Call `create_league` or `join_league` directly | denied | denied | denied | denied |

The board includes the current invite code for members, but never account or
profile IDs. An unknown or rotated code answers 404 without changing membership.
An unknown league ID answers exactly like an inaccessible league ID for each
denied route. After leaving, a former member loses reads and all league actions.

Invitations require a mutual mate with no block or mute in either direction.
The send checks this again, even after the picker listed the recipient.
A refused recipient answers 400 without creating a conversation or message.
Every denied cell returns only its error envelope, discloses no private league
data, and leaves league, membership, conversation, and message records unchanged.
Both tables have RLS enabled and no browser grants. The service role alone can
read or write them and execute the two league functions.

## Findings from the first run

1. **A removed Plan member kept table-level SELECT** on the Plan, its stops
   and its crew through PostgREST for as long as the revoked seat still carried
   the account id. Migration `0070` moved every RLS helper into
   `pubmax_private` and the three Plan policies read
   `pubmax_private.rls_is_plan_participant`; migration `0124` then re-declared
   the helper with the `membership_revoked_at` check in `public`, a second
   function no policy calls. The API door was closed. Migration `0144` writes
   the check into the helper the policies read and drops the stray copy, which
   was also an exposed RPC in the public schema (the live isolated project
   answered `POST /rest/v1/rpc/rls_is_plan_participant` to the anon key).
   The `0124` rollback used to recreate that public copy as SECURITY DEFINER,
   although no copy existed before `0124`; it now drops it and leaves the
   `pubmax_private` helper (0075's body, with its legacy-only guard) untouched.
2. **Plan writes require member authority.** The matrix asserts 400 or 403
   for a foreign legacy Plan write. After request parsing and rate limiting, a
   presence request without member authority answers 401 `PLAN_PRESENCE_REQUIRED`.
   This includes the page's HttpOnly marker without its cookie.
   With a valid status on an existing legacy Plan, a foreign member token answers
   403 `PLAN_PRESENCE_FORBIDDEN`.
   These responses let a mounted Plan distinguish missing access from refused access.
   The [crew-status contract](../API_CONTRACTS_THE_LOCAL.md#crew-status) owns the restrictions for social crew Plans and ended Plans.
3. **Account deletion takes the bearer alone.** The audit's expected policy
   names a reauthenticated owner; the route deletes the account the verified
   bearer names and reads no target from the body. Recorded as a policy
   question, not changed here.
4. **No data export route exists.** Superseded: `GET /api/account/export`
   shipped afterwards and is now a cell, gated on the caller's own bearer.

## Findings from the wider run (6 September 2026)

1. **Nothing in the wider matrix was a hole.** Every role and resource above
   answered as the design says it should, including the block, the removed
   member, the spent invitation and the service-only Crew RPCs. Four cells were
   written wrong on the first pass and the code was right; each is now recorded
   as the behaviour it actually has, because a matrix that asserts the wrong
   thing is worse than no matrix.
2. **The signed-in account determines the owner.** `resolveMessageHandle`
   prefers the linked handle. A bookmark or list creation from a previous
   account must not move to the current account. A mismatched handle returns
   409 before either list changes. With `wanted`, repeated saves or removals
   keep the same choice. The first-run Been here import adds
   only to the signed-in account. An anonymous caller cannot save to a claimed
   handle. Messages and notifications require the caller to own the handle
   (`requireAccountOwner` in `lib/profileOwnership.ts`), so a caller naming a
   different handle still sees only their own inbox.
3. **`conversations` and `messages` are no longer deny-all.** Migration 0019
   created them RLS-on with no policy and says so in its own comment; 0066 then
   granted SELECT to `authenticated` behind two participant policies. The
   [matrix](#cells-added-for-the-wider-roles) records current access and its exceptions.
4. **An owner policy filters a statement, it does not error it.** A stranger's
   `update` on somebody's saves succeeded against zero rows. A table cell must
   therefore assert that nothing MOVED rather than that the statement failed.
   Since `0172` no browser role holds a write grant on `saved_pubs`, so the
   same `update` is refused at the grant, for the owner too, and the cell
   asserts the refusal as well as that nothing moved.

## The private profile card (migration 0154)

The account-privacy wave adds one visible account choice, so the matrix grew
four cells rather than a second table. Three things about them.

**The limited card is deliberately not a 404.** A private account answers its
handle, its display name, its face and its founding mark to everybody, and
withholds the bio, the city, the favourite drink, the interests, the workplace,
the cover rotation and the linked socials. That is the IG shape and it is the
useful one: a friend at the table has to know whose profile they reached before
they can add them, and the handle, name and face are already published for every
claimed account through the follow lists and the people directory. So the cell
asserts "recognisable and nothing withheld" rather than indistinguishability,
and a private account is knowable as a private account on purpose.

**A price is not covered, and the setting says so.** A Pint Drop is evidence
about a pub and stays public under the standing rule that we keep the prices, so
the choice governs the owner-authored profile card and nothing in a price lane.
`ACCOUNT_VISIBILITY_COPY.pricesStay` prints that beside the control.

**What these cells do NOT measure is the Social block, and that is named rather
than left to be found.** Carol is a mutual follower Alice has blocked, so by the
follow graph she is a mate and the projection seam answers her the full card. The
block lives in the Social product-account graph keyed on profile ids
(`social_blocks`, `lib/socialInteractionStore.ts`), a different identity space
from the follow-handle graph the seam reads, and it does not hide a PUBLIC
profile card from a blocked account either, so this wave neither opens that door
nor closes it. Folding the block into the seam is its own slice with its own
cells; asserting Carol's current answer here would write the gap down as intent.
A Social mute (`social_mutes`, migration `0188`) is narrower still: it moves only
the muter's own post lanes, and no browser role holds the table or its two
functions.

### Social comments

Only the service role can read the comment rows or execute the comment RPCs.
The route requires a verified Social account. The post audience and blocks
govern comment reads and replies. A reply also requires a visible, approved
root comment on the same post. A comment's author can remove it. Removing a
root also hides its replies. See `__tests__/socialCommentThreadsMigrationEffective.test.ts`.

### Social stories

Only the service role can read or change the story and activity tables or call
their functions. Story routes require a verified Social account. A follower or
current crew mate can read a public profile's approved stories. A private profile
requires a mutual follow. Blocks, the viewer's mutes and hides, and expiry also
apply to media requests. Only the author reads the viewer list or deletes a story.
Only moderators review reported stories. The story reply uses the
existing messaging gates. See `__tests__/socialStoriesMigrationEffective.test.ts`.

## The URL allow-list

`__tests__/harvestUrlAllowList.test.ts` owns the other half of F07, the half
that is not about accounts: a URL this repository decides to FETCH is
caller-influenced input reaching a server-side request. Menu URLs come from
`harvest_venue_overlays.menu_url`, a pub's OSM `website` tag, or a link on a
page a crawl already read, and the same predicate gates every URL-taking
Context.dev call, where a passing URL also spends credit.

Three gaps were measured and closed in `isHarvestableOperatorUrl`:

1. **A subdomain of a refused host was harvestable.** `tobycarvery.co.uk` was
   refused and `menu.tobycarvery.co.uk` was not, so every refused estate had a
   way back in that the table still claimed to hold shut. A refusal is about an
   operator, so it now matches on a label boundary. A look-alike domain that
   merely contains a refused name is a different operator and is unaffected.
2. **Our own network was harvestable.** `localhost`, `127.0.0.1`, the private
   ranges and `169.254.169.254` all passed, which is a server-side request to
   our own infrastructure in the name of a pub.
3. **Credentials in a URL passed through**, and they are sent to whatever the
   URL names.

The [harvest redirect contract](../rules/scripts-harvest-and-source-permission.md#a-url-we-decide-to-fetch-is-somebody-else-s-string-and-the-allow-list-is-asked-a)
owns redirect permission checks and the final response check.

## Password paths, for the leaked-password setting

F07's other half is a Supabase dashboard toggle the captain owns
(https://supabase.com/docs/guides/auth/password-security).
The [password route contract](../rules/app-auth-and-account-routes.md#a-password-is-created-behind-a-session-and-only-ever-spent-without-one)
owns creation, changes, sign-in and recovery.

Every password this product stores is written by `auth.updateUser`, which is
where Supabase's HIBP check runs. Turning leaked-password protection on therefore
covers all password-writing paths and costs the sign-in path nothing: an existing
password is not re-checked at sign-in, so nobody is locked out by the change.

## Live check, isolated project

Read-only probe on the isolated `pubmax-pentest` project (2026-09-05), with the
anon key and the two seeded accounts' own sessions: the private Moment object
answered `NoSuchKey` on the public, authenticated and plain object paths and an
empty list on the bucket for anonymous, owner and stranger alike, and no client
could mint a signed URL for it. `night_moments` answered the owner's rows alone.

## Imported Planned Night drafts

The signed-in import endpoint stores matched pub IDs, optional source credit and the save date.
It stores no pasted text or creator descriptions.

| Actor | API read or resume | Table read | Browser table write |
| --- | --- | --- | --- |
| Owner | Own drafts | Own drafts | Refused |
| Other account | Own drafts only, another owner's ID returns 404 | No other owner's rows | Refused |
| Anonymous | 401 | Refused | Refused |

The service role writes after the API checks the account and resolves the pub IDs again.
Account deletion cascades to these drafts. The account export includes the owner's drafts.
Migration 0195 and its rollback leave existing plans and pub records unchanged.

Private see-again uses the [Social account gate](../rules/lib-identity-accounts-and-sessions.md#everybody-who-joins-is-taken-to-be-an-adult-on-one-recorded-tap). SQL checks both
accounts again under the Crew, auth, participant-account and stable unordered pair
locks. The participant roster is alphabetical. Reads recheck current membership,
attendance revision, blocks, mutes, account access and expiry.
Writes never return mutual results. Only the two eligible people can read a mutual
outcome. Hosts and moderators have no choice reader. Social freeze denies new
choices while authorised reads, withdrawal, reporting and deletion remain open.
The own-data export includes only the caller's unexpired directional records,
with one common choice deadline and no outcome-derived fields. A separate
authorised projection exports only currently visible connections. Only visible
mutual connections can outlive that deadline. Dismissal removes the connection
and keeps a short terminal marker only until choices close. Deletion
removes pair access and records synchronously, without waiting for the expiry job.

## Pub staff

An invitation goes to the account that holds the exact handle. The account accepts in Business.
Removing a staff member or revoking or deleting the granting operator ends their access. A later invitation needs a new acceptance.
The server can read the roster but can change it only through `manage_pub_staff`. That function locks the current claim when an operator invites or removes a member or a member accepts. Shift writes recheck the grant and the effective operator claim across venue aliases.
Private service records stay with the operator. A stock move keeps the staff account that made it.

| Action | Verified operator | Manager | Bartender | Pending, removed or other account |
| --- | --- | --- | --- | --- |
| Invite staff, read the roster or remove access | Yes | No | No | No |
| Respond to an invitation or leave a team | Own invitation | Own role | Own role | Own invitation only |
| Open and serve tabs, read the listed drink, serving and selling price | Yes | Yes | Yes | No |
| Read or submit the pub's price corrections | Yes | No | No | No |
| Read and save counts | Yes | Yes | No | No |
| Read suppliers, orders, costs, closed tabs, contacts or takings | Yes | No | No | No |
| Use a browser role to read or write staff rows or run shift functions | No | No | No | No |

The route checks are in `businessTabsRoutes.test.ts`. The database proof is in `pubStaffMigrationEffective.test.ts`.


### Till reports and drinks profit

The import and day routes check the verified operator of the requested pub. Staff grants give no access to these figures.
Migration 0350 denies browser roles access to all its tables and functions. The service role reads reports written by
current operators and saves a final report through `save_pub_till_day`. The database locks and rechecks the operator’s effective claim
before reserving the day. One transaction stores the matched drink totals
and takes any additional pours from eligible stock lines after checking the sales and returns on the closed tabs.
A pub can save one report per day, even across a change of operator. The report keeps that day’s cost and waste
figures. A late import adjusts the expected stock at a later count without changing the actual count.
The pub keeps no till file, customer details or receipt reference.
When a stock line with recorded waste is removed or renamed, a marker retains only the venue and trading day.
This keeps the waste figure unknown across a change of operator without retaining the amount or the keeper’s identity.
A tab keeps the booked products and quantities for its remaining servings, even when a stock line changes or disappears.
Older servings without this record have unknown costs. An import never deducts them again.
Deleting the account removes its tabs and reports. Anonymous waste markers remain. The anonymous day lock keeps only the venue, date and
usage by stock line already covered by a count. Only the save function writes it. The differences function reads it to
reconcile later counts. Existing stock changes stay with the stock line. The permission matrix checks
the change of operator. `pubTillMigrationEffective.test.ts` covers grants, concurrent writes and rollback.
